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

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Only a usable court: four numbers pairs inside the picture, covering a visible area. */
export function normalizeCourt(raw: unknown): CourtCorners | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const points: CourtPoint[] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 2 || !entry.every((value) => typeof value === 'number' && Number.isFinite(value))) return null;
    points.push([clamp01(entry[0]), clamp01(entry[1])]);
  }
  const area = polygonArea(points as unknown as CourtCorners);
  return area >= 0.02 ? (points as unknown as CourtCorners) : null;
}

/** Area as a share of the picture (shoelace formula). */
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
