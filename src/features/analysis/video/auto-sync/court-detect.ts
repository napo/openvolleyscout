// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A first guess of the playing court on one picture of the match video, from the lines painted on the
 * floor. The colour of the floor changes from gym to gym, but the court is always a rectangle bounded by
 * light lines, so the search looks for four lines that make the best quadrilateral: two across the
 * picture (the end lines) and two going into it (the side lines), each as long and as bright as the
 * lines really are. It is only a guess: the person checks it before the search starts (see `CourtPicker`).
 */
import { polygonArea, type CourtCorners, type CourtPoint } from './court';

/** Width the picture is looked at: enough for the lines, small enough to be quick. */
export const COURT_DETECT_WIDTH = 320;

interface Line {
  /** Normal form: x*cos(theta) + y*sin(theta) = rho, in pixels of the small picture. */
  theta: number;
  rho: number;
  votes: number;
}

export interface DetectedCourt {
  court: CourtCorners;
  /** 0..1: how well the four lines fit the lines of the picture. A low one is shown as a plain guess. */
  confidence: number;
}

/** Below this the guess is not offered as "recognised". */
export const MIN_COURT_CONFIDENCE = 0.35;

const THETA_STEPS = 180;
const LINES_PER_GROUP = 10;

/** Light thin lines: pixels brighter than both sides at a short distance, across or along the picture. */
function lineMask(gray: Uint8Array, width: number, height: number): Uint8Array {
  const ridge = new Uint8Array(width * height);
  const distance = Math.max(2, Math.round(width / 100));
  const values: number[] = [];
  for (let y = distance; y < height - distance; y += 1) {
    for (let x = distance; x < width - distance; x += 1) {
      const at = y * width + x;
      const centre = gray[at];
      const across = centre - Math.max(gray[at - distance], gray[at + distance]);
      const along = centre - Math.max(gray[at - distance * width], gray[at + distance * width]);
      const value = Math.max(across, along, 0);
      ridge[at] = Math.min(255, value);
      if (value > 0) values.push(value);
    }
  }
  if (values.length === 0) return new Uint8Array(width * height);
  values.sort((a, b) => a - b);
  // The strongest few per cent of the lines, never the noise of a flat picture.
  const threshold = Math.max(18, values[Math.floor(values.length * 0.94)]);
  const mask = new Uint8Array(width * height);
  for (let at = 0; at < ridge.length; at += 1) if (ridge[at] >= threshold) mask[at] = 1;
  return mask;
}

/** The strongest straight lines of the mask (Hough), apart from each other. */
function houghLines(mask: Uint8Array, width: number, height: number): Line[] {
  const maxRho = Math.ceil(Math.hypot(width, height));
  const rhoSize = maxRho * 2 + 1;
  const accumulator = new Uint16Array(THETA_STEPS * rhoSize);
  const cos = new Float32Array(THETA_STEPS);
  const sin = new Float32Array(THETA_STEPS);
  for (let step = 0; step < THETA_STEPS; step += 1) {
    cos[step] = Math.cos((step * Math.PI) / THETA_STEPS);
    sin[step] = Math.sin((step * Math.PI) / THETA_STEPS);
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      for (let step = 0; step < THETA_STEPS; step += 1) {
        accumulator[step * rhoSize + Math.round(x * cos[step] + y * sin[step]) + maxRho] += 1;
      }
    }
  }
  const lines: Line[] = [];
  const taken = new Uint8Array(accumulator.length);
  const minVotes = Math.max(12, Math.round(width * 0.12));
  for (let pick = 0; pick < LINES_PER_GROUP * 3; pick += 1) {
    let best = 0;
    let bestAt = -1;
    for (let at = 0; at < accumulator.length; at += 1) {
      if (!taken[at] && accumulator[at] > best) { best = accumulator[at]; bestAt = at; }
    }
    if (bestAt < 0 || best < minVotes) break;
    const step = Math.floor(bestAt / rhoSize);
    const rho = (bestAt % rhoSize) - maxRho;
    lines.push({ theta: (step * Math.PI) / THETA_STEPS, rho, votes: best });
    // Lines close in angle and distance are the same line seen a little thicker.
    for (let dTheta = -4; dTheta <= 4; dTheta += 1) {
      for (let dRho = -Math.max(3, Math.round(width / 60)); dRho <= Math.max(3, Math.round(width / 60)); dRho += 1) {
        const s = (step + dTheta + THETA_STEPS) % THETA_STEPS;
        const r = rho + dRho + maxRho;
        if (r >= 0 && r < rhoSize) taken[s * rhoSize + r] = 1;
      }
    }
  }
  return lines;
}

const isAcross = (line: Line) => {
  // Direction of the line is perpendicular to its normal: a normal close to vertical = a line across the picture.
  const normalAngle = (line.theta * 180) / Math.PI;
  return Math.abs(normalAngle - 90) <= 40;
};

function cross(a: Line, b: Line): CourtPoint | null {
  const det = Math.cos(a.theta) * Math.sin(b.theta) - Math.sin(a.theta) * Math.cos(b.theta);
  if (Math.abs(det) < 0.05) return null;
  const x = (a.rho * Math.sin(b.theta) - b.rho * Math.sin(a.theta)) / det;
  const y = (b.rho * Math.cos(a.theta) - a.rho * Math.cos(b.theta)) / det;
  return [x, y];
}

/** Share of the points of a segment that fall on (or next to) a line pixel; null when little of it is in the picture. */
function support(mask: Uint8Array, width: number, height: number, from: CourtPoint, to: CourtPoint): number | null {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const samples = Math.max(8, Math.round(length / 2));
  let inside = 0;
  let hit = 0;
  for (let index = 0; index <= samples; index += 1) {
    const x = Math.round(from[0] + ((to[0] - from[0]) * index) / samples);
    const y = Math.round(from[1] + ((to[1] - from[1]) * index) / samples);
    if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
    inside += 1;
    let found = false;
    for (let dy = -1; dy <= 1 && !found; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (mask[(y + dy) * width + x + dx]) { found = true; break; }
    if (found) hit += 1;
  }
  return inside >= (samples + 1) * 0.4 ? hit / inside : null;
}

function isConvex(points: readonly CourtPoint[]): boolean {
  let sign = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [x1, y1] = points[index];
    const [x2, y2] = points[(index + 1) % points.length];
    const [x3, y3] = points[(index + 2) % points.length];
    const turn = (x2 - x1) * (y3 - y2) - (y2 - y1) * (x3 - x2);
    if (Math.abs(turn) < 1e-6) return false;
    if (sign === 0) sign = Math.sign(turn); else if (Math.sign(turn) !== sign) return false;
  }
  return true;
}

/**
 * The court on a small grey picture (row after row, `width` x `height`), or null when no four lines make
 * a believable one. Corners come back as a share of the picture, in the order top left, top right,
 * bottom right, bottom left.
 */
export function detectCourt(gray: Uint8Array, width: number, height: number): DetectedCourt | null {
  if (width < 32 || height < 18 || gray.length < width * height) return null;
  const mask = lineMask(gray, width, height);
  const lines = houghLines(mask, width, height);
  const across = lines.filter(isAcross).slice(0, LINES_PER_GROUP);
  const going = lines.filter((line) => !isAcross(line)).slice(0, LINES_PER_GROUP);
  let best: { score: number; corners: CourtPoint[] } | null = null;
  for (let a = 0; a < across.length; a += 1) {
    for (let b = a + 1; b < across.length; b += 1) {
      for (let c = 0; c < going.length; c += 1) {
        for (let d = c + 1; d < going.length; d += 1) {
          const top = across[a].rho / Math.max(0.2, Math.sin(across[a].theta)) < across[b].rho / Math.max(0.2, Math.sin(across[b].theta)) ? across[a] : across[b];
          const bottom = top === across[a] ? across[b] : across[a];
          const leftFirst = (going[c].rho - height / 2 * Math.sin(going[c].theta)) / Math.cos(going[c].theta) < (going[d].rho - height / 2 * Math.sin(going[d].theta)) / Math.cos(going[d].theta);
          const left = leftFirst ? going[c] : going[d];
          const right = leftFirst ? going[d] : going[c];
          const tl = cross(top, left);
          const tr = cross(top, right);
          const br = cross(bottom, right);
          const bl = cross(bottom, left);
          if (!tl || !tr || !br || !bl) continue;
          const corners = [tl, tr, br, bl];
          if (!isConvex(corners)) continue;
          // The court may be cut by the edge of the picture a little, never far outside it.
          if (corners.some(([x, y]) => x < -width * 0.15 || x > width * 1.15 || y < -height * 0.15 || y > height * 1.15)) continue;
          const area = polygonArea(corners.map(([x, y]) => [x / width, y / height] as CourtPoint) as unknown as CourtCorners);
          if (area < 0.06 || area > 0.92) continue;
          const edges = [[tl, tr], [tr, br], [br, bl], [bl, tl]] as const;
          const shares = edges.map(([from, to]) => support(mask, width, height, from, to));
          if (shares.some((share) => share === null)) continue;
          const values = shares as number[];
          const score = (values.reduce((sum, value) => sum * value, 1)) ** 0.25 * Math.min(1, 0.5 + area);
          if (!best || score > best.score) best = { score, corners };
        }
      }
    }
  }
  if (!best) return null;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const court = best.corners.map(([x, y]) => [clamp(x / width), clamp(y / height)] as CourtPoint) as unknown as CourtCorners;
  return { court, confidence: Math.min(1, best.score) };
}
