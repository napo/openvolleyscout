// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A first guess of the playing court on one picture of the match video, from the lines painted on the
 * floor. The colour of the lines and of the floor changes from gym to gym (white, red or black lines on
 * wood, rubber or linoleum), but the court is always a rectangle bounded by lines, so the search looks
 * for the four lines that make the best quadrilateral, each as long and as clear as the lines really
 * are. The camera may cut the court (the corners can fall outside the picture). It is only a guess: the person checks it before the search starts (see `CourtPicker`).
 */
import { COURT_MARGIN, type CourtCorners, type CourtPoint } from './court';

/** Width the picture is looked at: enough for the lines, small enough to be quick. */
export const COURT_DETECT_WIDTH = 640;

interface Line {
  /** Mean colour of the pixels the line goes through (red, green, blue), null when it crosses too few marks. */
  colour?: readonly [number, number, number] | null;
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
export const MIN_COURT_CONFIDENCE = 0.12;

const THETA_STEPS = 180;
/** Where the floor starts, as a share of the height from the top: the commonest colour below it is the floor's. */
const FLOOR_FROM = 0.4;
/** Colour distance (of 441) from the floor above which a pixel can be a line, and below which a pixel next to it is floor. */
const LINE_AWAY_FROM_FLOOR = 40;
const FLOOR_LIKE = 40;
/** Lines kept from the search: the four of the court are among the strongest. */
const MAX_LINES = 20;
/** Colour distance (of 441) between the lines of a court that halves the score of a guess. */
const COLOUR_TOLERANCE = 60;
/** The shorter of two facing sides is at least this share of the longer one. */
const MIN_FACING_RATIO = 0.2;
/** Sine of the least turn at a corner (about 11 degrees). */
const MIN_CORNER_SINE = 0.2;

/** The colour most of the floor has: the commonest colour (coarsely counted) in the lower part of the picture, where the floor is. */
function floorColour(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): readonly [number, number, number] {
  const counts = new Map<number, { count: number; r: number; g: number; b: number }>();
  for (let y = Math.floor(height * FLOOR_FROM); y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const key = (rgba[at] >> 4) * 256 + (rgba[at + 1] >> 4) * 16 + (rgba[at + 2] >> 4);
      const entry = counts.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
      entry.count += 1; entry.r += rgba[at]; entry.g += rgba[at + 1]; entry.b += rgba[at + 2];
      counts.set(key, entry);
    }
  }
  let best = { count: 0, r: 128, g: 128, b: 128 };
  for (const entry of counts.values()) if (entry.count > best.count) best = entry;
  return [best.r / Math.max(1, best.count), best.g / Math.max(1, best.count), best.b / Math.max(1, best.count)];
}

/**
 * Thin lines of any colour on the floor: a pixel of another colour than the floor with floor on both of
 * its sides (across or along the picture). Edges of walls, nets and benches have other things at their
 * sides, so they do not count, and neither does a flat floor.
 */
function lineMask(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
  const distance = Math.max(2, Math.round(width / 110));
  const floor = floorColour(rgba, width, height);
  const away = (at: number) => Math.hypot(rgba[at * 4] - floor[0], rgba[at * 4 + 1] - floor[1], rgba[at * 4 + 2] - floor[2]);
  const mask = new Uint8Array(width * height);
  for (let y = distance; y < height - distance; y += 1) {
    for (let x = distance; x < width - distance; x += 1) {
      const at = y * width + x;
      if (away(at) < LINE_AWAY_FROM_FLOOR) continue;
      const across = Math.max(away(at - distance), away(at + distance)) < FLOOR_LIKE;
      const along = Math.max(away(at - distance * width), away(at + distance * width)) < FLOOR_LIKE;
      if (across || along) mask[at] = 1;
    }
  }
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
  const minVotes = Math.max(12, Math.round(width * 0.07));
  const rhoReach = Math.max(3, Math.round(width / 60));
  for (let pick = 0; pick < MAX_LINES; pick += 1) {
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
      for (let dRho = -rhoReach; dRho <= rhoReach; dRho += 1) {
        const s = (step + dTheta + THETA_STEPS) % THETA_STEPS;
        const r = rho + dRho + maxRho;
        if (r >= 0 && r < rhoSize) taken[s * rhoSize + r] = 1;
      }
    }
  }
  return lines;
}

/** The colour of a line: the mean of the pixels it goes through that are marked as line (null when too few). */
function lineColour(line: Line, mask: Uint8Array, rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): readonly [number, number, number] | null {
  const cos = Math.cos(line.theta);
  const sin = Math.sin(line.theta);
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  const reach = Math.ceil(Math.hypot(width, height));
  for (let step = -reach; step <= reach; step += 1) {
    const x = Math.round(line.rho * cos - step * sin);
    const y = Math.round(line.rho * sin + step * cos);
    if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1 || !mask[y * width + x]) continue;
    const at = (y * width + x) * 4;
    r += rgba[at]; g += rgba[at + 1]; b += rgba[at + 2];
    count += 1;
  }
  return count >= 10 ? [r / count, g / count, b / count] : null;
}

function colourSpread(lines: readonly Line[]): number {
  let widest = 0;
  for (let first = 0; first < lines.length; first += 1) {
    for (let second = first + 1; second < lines.length; second += 1) {
      const a = lines[first].colour as readonly number[];
      const b = lines[second].colour as readonly number[];
      widest = Math.max(widest, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
  }
  return widest;
}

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
    if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) continue;
    inside += 1;
    let found = false;
    for (let dy = -2; dy <= 2 && !found; dy += 1) for (let dx = -2; dx <= 2; dx += 1) if (mask[(y + dy) * width + x + dx]) { found = true; break; }
    if (found) hit += 1;
  }
  return inside >= Math.max(10, (samples + 1) * 0.25) ? hit / inside : null;
}

function isConvex(points: readonly CourtPoint[]): boolean {
  let sign = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [x1, y1] = points[index];
    const [x2, y2] = points[(index + 1) % points.length];
    const [x3, y3] = points[(index + 2) % points.length];
    const turn = (x2 - x1) * (y3 - y2) - (y2 - y1) * (x3 - x2);
    // A corner that is almost a straight angle is two copies of the same line, not a corner.
    if (Math.abs(turn) < MIN_CORNER_SINE * Math.hypot(x2 - x1, y2 - y1) * Math.hypot(x3 - x2, y3 - y2)) return false;
    if (sign === 0) sign = Math.sign(turn); else if (Math.sign(turn) !== sign) return false;
  }
  return true;
}

function insideQuad(points: readonly CourtPoint[], x: number, y: number): boolean {
  let hit = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
    const [xi, yi] = points[index];
    const [xj, yj] = points[previous];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Share of the picture the quadrilateral covers (the part outside the picture does not count). */
function coverage(points: readonly CourtPoint[], width: number, height: number): number {
  let inside = 0;
  for (let gy = 0; gy < 18; gy += 1) for (let gx = 0; gx < 32; gx += 1) if (insideQuad(points, ((gx + 0.5) / 32) * width, ((gy + 0.5) / 18) * height)) inside += 1;
  return inside / (32 * 18);
}

/** Corners in the order top left, top right, bottom right, bottom left. */
function inReadingOrder(points: readonly CourtPoint[]): CourtPoint[] {
  const byHeight = [...points].sort((a, b) => a[1] - b[1]);
  const top = byHeight.slice(0, 2).sort((a, b) => a[0] - b[0]);
  const bottom = byHeight.slice(2).sort((a, b) => b[0] - a[0]);
  return [top[0], top[1], bottom[0], bottom[1]];
}

/**
 * The court on a picture (`width` x `height` pixels, RGBA as a canvas gives them), or null when no four
 * lines make a believable one. Corners come back as a share of the picture (they may fall a little
 * outside it when the camera cuts the court), in the order top left, top right, bottom right, bottom left.
 */
export function detectCourt(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): DetectedCourt | null {
  if (width < 32 || height < 18 || rgba.length < width * height * 4) return null;
  const mask = lineMask(rgba, width, height);
  // The four lines of a court are painted in the same colour: lines of another colour (walls, nets, benches) do not fit.
  const lines = houghLines(mask, width, height)
    .map((line) => ({ ...line, colour: lineColour(line, mask, rgba, width, height) }))
    .filter((line) => line.colour !== null);
  let best: { score: number; corners: CourtPoint[] } | null = null;
  // Every set of four lines, each way of choosing which two face each other.
  for (let a = 0; a < lines.length; a += 1) {
    for (let b = a + 1; b < lines.length; b += 1) {
      for (let c = b + 1; c < lines.length; c += 1) {
        for (let d = c + 1; d < lines.length; d += 1) {
          const set = [lines[a], lines[b], lines[c], lines[d]];
          for (const [p, q, r, s] of [[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2]]) {
            // Lines p and q face each other, r and s too: the corners go around p-r, r-q, q-s, s-p.
            const ring = [cross(set[p], set[r]), cross(set[r], set[q]), cross(set[q], set[s]), cross(set[s], set[p])];
            if (ring.some((corner) => corner === null)) continue;
            const corners = ring as CourtPoint[];
            if (!isConvex(corners)) continue;
            // The court may be cut by the edge of the picture, but a corner can only be placed so far outside it.
            if (corners.some(([x, y]) => x < -width * COURT_MARGIN || x > width * (1 + COURT_MARGIN) || y < -height * COURT_MARGIN || y > height * (1 + COURT_MARGIN))) continue;
            // Seen in perspective a rectangle's facing sides differ in length, but not by much more than a few times.
            const side = (from: CourtPoint, to: CourtPoint) => Math.hypot(to[0] - from[0], to[1] - from[1]);
            const [first, second, third, fourth] = [side(corners[0], corners[1]), side(corners[1], corners[2]), side(corners[2], corners[3]), side(corners[3], corners[0])];
            if (Math.min(first, third) < MIN_FACING_RATIO * Math.max(first, third) || Math.min(second, fourth) < MIN_FACING_RATIO * Math.max(second, fourth)) continue;
            const share = coverage(corners, width, height);
            if (share < 0.08 || share > 0.97) continue;
            const edges = [[corners[0], corners[1]], [corners[1], corners[2]], [corners[2], corners[3]], [corners[3], corners[0]]] as const;
            const spread = colourSpread(set);
            const shares = edges.map(([from, to]) => support(mask, width, height, from, to));
            if (shares.some((value) => value === null)) continue;
            const score = ((shares as number[]).reduce((product, value) => product * value, 1)) ** 0.25 * Math.min(1, share * 1.6) / (1 + (spread / COLOUR_TOLERANCE) ** 2);
            if (!best || score > best.score) best = { score, corners };
          }
        }
      }
    }
  }
  if (!best) return null;
  const court = inReadingOrder(best.corners).map(([x, y]) => [x / width, y / height] as CourtPoint) as unknown as CourtCorners;
  return { court, confidence: Math.min(1, best.score) };
}
