// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The playing court as drawn on a frame of the match video: four corners, as a share of the picture
 * (0..1, from the top left). The movement is then measured only inside it, so spectators, the bench and
 * the referee do not count. The camera is fixed, so the court is drawn once for each video.
 */
import { MOTION_FRAME_BYTES, MOTION_FRAME_HEIGHT, MOTION_FRAME_WIDTH } from './scene-motion';

export type CourtPoint = readonly [number, number];
/** Four corners in order around the court (any start, either direction). */
export type CourtCorners = readonly [CourtPoint, CourtPoint, CourtPoint, CourtPoint];

/** A first guess to start from: the lower middle of the picture, where a fixed camera at one end usually sees the floor. */
export const DEFAULT_COURT: CourtCorners = [[0.28, 0.58], [0.76, 0.58], [1, 0.95], [0, 0.95]];

/** How far outside the picture a corner can be placed: a camera often cuts the court, whose corners then fall beyond the frame. */
export const COURT_MARGIN = 0.2;

const clampCorner = (value: number) => Math.min(1 + COURT_MARGIN, Math.max(-COURT_MARGIN, value));

/** Only a usable court: four numbers pairs inside the picture, covering a visible area. */
export function normalizeCourt(raw: unknown): CourtCorners | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const points: CourtPoint[] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 2 || !entry.every((value) => typeof value === 'number' && Number.isFinite(value))) return null;
    points.push([clampCorner(entry[0]), clampCorner(entry[1])]);
  }
  const area = polygonArea(points as unknown as CourtCorners);
  return area >= 0.02 ? (points as unknown as CourtCorners) : null;
}

/** Area as a share of the picture (shoelace formula; the part outside the picture counts too). */
export function polygonArea(points: CourtCorners): number {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [x1, y1] = points[index];
    const [x2, y2] = points[(index + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

function inside(points: CourtCorners, x: number, y: number): boolean {
  let hit = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
    const [xi, yi] = points[index];
    const [xj, yj] = points[previous];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** The pixels of the small grey pictures that fall inside the court (1) or not (0). */
export function courtMask(court: CourtCorners, width = MOTION_FRAME_WIDTH, height = MOTION_FRAME_HEIGHT): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (inside(court, (x + 0.5) / width, (y + 0.5) / height)) mask[y * width + x] = 1;
    }
  }
  return mask;
}

/** Mean absolute difference between two small grey pictures, over the court only when a mask is given. */
export function meanDifference(current: Uint8Array, previous: Uint8Array, mask?: Uint8Array): number {
  let sum = 0;
  let count = 0;
  if (mask && mask.length === current.length) {
    for (let pixel = 0; pixel < current.length; pixel += 1) {
      if (!mask[pixel]) continue;
      sum += Math.abs(current[pixel] - previous[pixel]);
      count += 1;
    }
    // A court too small to hold a pixel measures the whole picture.
    if (count > 0) return sum / count;
    sum = 0;
  }
  for (let pixel = 0; pixel < current.length; pixel += 1) sum += Math.abs(current[pixel] - previous[pixel]);
  return sum / (current.length || MOTION_FRAME_BYTES);
}

/** A short text for the court, to tell whether a saved result was made with the same one. */
export function courtKey(court: CourtCorners | null | undefined): string {
  return court ? court.map(([x, y]) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`).join(';') : '';
}

type Line = { point: CourtPoint; dx: number; dy: number };

const lineThrough = (a: CourtPoint, b: CourtPoint): Line => ({ point: a, dx: b[0] - a[0], dy: b[1] - a[1] });

/** Where two lines cross, or null when they are parallel (or nearly). */
function crossing(first: Line, second: Line): CourtPoint | null {
  const det = first.dx * second.dy - first.dy * second.dx;
  if (Math.abs(det) < 1e-9) return null;
  const t = ((second.point[0] - first.point[0]) * second.dy - (second.point[1] - first.point[1]) * second.dx) / det;
  return [first.point[0] + t * first.dx, first.point[1] + t * first.dy];
}

/**
 * Where the net falls on the picture. The court is a rectangle with the net across its middle, so seen
 * in perspective the net goes through the crossing of the two diagonals and meets the two sides it is
 * not parallel to. `across` = the net is parallel to the first and third side of the drawing (a camera
 * behind one end line sees it that way); otherwise to the second and fourth. Null for a drawing that is not a usable quadrilateral.
 */
export function netLine(court: CourtCorners, across = true): readonly [CourtPoint, CourtPoint] | null {
  const [c0, c1, c2, c3] = across ? court : ([court[1], court[2], court[3], court[0]] as const);
  const middle = crossing(lineThrough(c0, c2), lineThrough(c1, c3));
  if (!middle) return null;
  const vanishing = crossing(lineThrough(c0, c1), lineThrough(c3, c2));
  const direction: Line = vanishing
    ? { point: middle, dx: vanishing[0] - middle[0], dy: vanishing[1] - middle[1] }
    : { point: middle, dx: c1[0] - c0[0], dy: c1[1] - c0[1] };
  const start = crossing(direction, lineThrough(c3, c0));
  const end = crossing(direction, lineThrough(c1, c2));
  return start && end ? [start, end] : null;
}
