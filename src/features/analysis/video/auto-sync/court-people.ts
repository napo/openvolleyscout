// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Estimates how many people stand on the court in a picture of the match video.
 *
 * The picture is compared with the empty floor (learned while the video goes by: a slow running
 * median, so players who come and go fade out of it), the pixels that differ are grouped into
 * blobs, and each blob whose feet are on the court counts for its area divided by the area one
 * person has at that distance from the camera. This is NOT a person detector: it is only good enough
 * to tell a full court (about ten people, as the bench and the referee are not counted) from a court
 * the teams have left (a time-out or the break between sets), see `empty-pauses.ts`.
 *
 * Works on grey pictures of `PEOPLE_FRAME_WIDTH` x `PEOPLE_FRAME_HEIGHT`, the same on the web and on
 * the desktop.
 */
import type { CourtCorners } from './court';

export const PEOPLE_FRAME_WIDTH = 320;
export const PEOPLE_FRAME_HEIGHT = 180;
export const PEOPLE_FRAME_BYTES = PEOPLE_FRAME_WIDTH * PEOPLE_FRAME_HEIGHT;

/** A pixel counts as "not the floor" when it differs from the learned floor by more than this (grey levels). */
const FLOOR_DIFFERENCE = 22;
/** Smaller blobs are noise (pixels). */
const MIN_BLOB_AREA = 12;
/** One person is about this share of the court width tall, seen at the row of the feet. */
const PERSON_HEIGHT_OF_COURT_WIDTH = 0.17;
/** The area of a person compared with the square of their height. */
const PERSON_AREA_OF_HEIGHT_SQUARED = 0.16;
/** The floor is learned from one picture every this many seconds. */
const FLOOR_SAMPLE_SECONDS = 7;
/** While the floor is still being learned it moves by this many grey levels per sample, then by one. */
const FLOOR_FAST_STEP = 4;
const FLOOR_FAST_SAMPLES = 30;
/** The court, grown by this share on each side, is searched for people (their bodies reach past the lines). */
const SEARCH_GROWTH = 0.12;
/** ... and this many rows above it, for the height of a body. */
const BODY_ROWS = 60;
/** Feet must stand inside the court shrunk by this share on every side (people waiting at the line are not on the court). */
const FEET_MARGIN = 0.025;

type Matrix = number[];

/** The homography taking the unit square (corner 0 -> 0,0; 1 -> 1,0; 2 -> 1,1; 3 -> 0,1) onto the four points. */
function squareToPoints(points: ReadonlyArray<readonly [number, number]>): Matrix | null {
  const square = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const a: number[][] = [];
  const b: number[] = [];
  for (let index = 0; index < 4; index += 1) {
    const [x, y] = square[index];
    const [u, v] = points[index];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  // Gaussian elimination with partial pivoting.
  for (let column = 0; column < 8; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < 8; row += 1) if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
    if (Math.abs(a[pivot][column]) < 1e-12) return null;
    [a[column], a[pivot]] = [a[pivot], a[column]];
    [b[column], b[pivot]] = [b[pivot], b[column]];
    for (let row = column + 1; row < 8; row += 1) {
      const factor = a[row][column] / a[column][column];
      for (let k = column; k < 8; k += 1) a[row][k] -= factor * a[column][k];
      b[row] -= factor * b[column];
    }
  }
  const h = new Array<number>(8).fill(0);
  for (let row = 7; row >= 0; row -= 1) {
    let sum = b[row];
    for (let k = row + 1; k < 8; k += 1) sum -= a[row][k] * h[k];
    h[row] = sum / a[row][row];
  }
  return [...h, 1];
}

function invert3(m: Matrix): Matrix | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) return null;
  return [
    (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
    (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
  ];
}

const apply = (m: Matrix, x: number, y: number): [number, number] => {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
};

function fillPolygon(points: ReadonlyArray<readonly [number, number]>, width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let hit = false;
      for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
        const [xi, yi] = points[index];
        const [xj, yj] = points[previous];
        if ((yi > y + 0.5) !== (yj > y + 0.5) && x + 0.5 < ((xj - xi) * (y + 0.5 - yi)) / (yj - yi) + xi) hit = !hit;
      }
      if (hit) mask[y * width + x] = 1;
    }
  }
  return mask;
}

export interface PeopleMeter {
  /** Estimated number of people on the court in this picture; `seconds` is the time of the picture in the video. */
  measure(frame: Uint8Array, seconds: number): number;
}

/** A meter for this court (the four corners as a share of the picture, see `court.ts`), or null when the drawing is not usable. */
export function createPeopleMeter(court: CourtCorners): PeopleMeter | null {
  const width = PEOPLE_FRAME_WIDTH;
  const height = PEOPLE_FRAME_HEIGHT;
  const corners = court.map(([x, y]) => [x * width, y * height] as const);
  const toPicture = squareToPoints(corners);
  const toCourt = toPicture && invert3(toPicture);
  if (!toPicture || !toCourt) return null;

  const grown = ([[-SEARCH_GROWTH, -SEARCH_GROWTH], [1 + SEARCH_GROWTH, -SEARCH_GROWTH], [1 + SEARCH_GROWTH, 1 + SEARCH_GROWTH], [-SEARCH_GROWTH, 1 + SEARCH_GROWTH]] as const)
    .map(([x, y]) => apply(toPicture, x, y));
  const area = fillPolygon(grown, width, height);
  const search = new Uint8Array(width * height);
  let top = height;
  let bottom = -1;
  let left = width;
  let right = -1;
  for (let x = 0; x < width; x += 1) {
    let first = -1;
    let last = -1;
    for (let y = 0; y < height; y += 1) if (area[y * width + x]) { if (first < 0) first = y; last = y; }
    if (first < 0) continue;
    for (let y = Math.max(0, first - BODY_ROWS); y <= last; y += 1) search[y * width + x] = 1;
    top = Math.min(top, Math.max(0, first - BODY_ROWS)); bottom = Math.max(bottom, last);
    left = Math.min(left, x); right = Math.max(right, x);
  }
  if (bottom < 0) return null;

  // Width of the court at each picture row (a person is a share of it tall at that distance).
  const courtWidth = new Float32Array(height);
  {
    const rows = court.map(([, y]) => y * height);
    const farRow = Math.min(...rows);
    const nearRow = Math.max(...rows);
    const widthAt = (row: number) => {
      const xs: number[] = [];
      for (let index = 0; index < 4; index += 1) {
        const [x1, y1] = corners[index];
        const [x2, y2] = corners[(index + 1) % 4];
        if ((y1 > row) !== (y2 > row)) xs.push(x1 + ((row - y1) * (x2 - x1)) / (y2 - y1));
      }
      return xs.length >= 2 ? Math.max(...xs) - Math.min(...xs) : 0;
    };
    for (let y = 0; y < height; y += 1) courtWidth[y] = widthAt(Math.min(Math.max(y, farRow + 0.5), nearRow - 0.5));
  }

  const blurred = new Float32Array(width * height);
  const floor = new Float32Array(width * height);
  const mask = new Uint8Array(width * height);
  const scratch = new Uint8Array(width * height);
  const labels = new Int32Array(width * height);
  const stack = new Int32Array(width * height);
  const pixels = new Int32Array(width * height);
  let haveFloor = false;
  let samples = 0;
  let lastSample = -Infinity;
  const x0 = Math.max(1, left);
  const x1 = Math.min(width - 2, right);
  const y0 = Math.max(1, top);
  const y1 = Math.min(height - 2, bottom);

  const box = (frame: Uint8Array) => {
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const at = y * width + x;
        blurred[at] = (frame[at - width - 1] + frame[at - width] + frame[at - width + 1] + frame[at - 1] + frame[at] + frame[at + 1] + frame[at + width - 1] + frame[at + width] + frame[at + width + 1]) / 9;
      }
    }
  };
  // 4-neighbour erosion / dilation of `mask` into `scratch`, then copied back.
  const morph = (erode: boolean) => {
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const at = y * width + x;
        const around = mask[at] + mask[at - 1] + mask[at + 1] + mask[at - width] + mask[at + width];
        scratch[at] = erode ? (around === 5 ? 1 : 0) : (around > 0 ? 1 : 0);
      }
    }
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) mask[y * width + x] = scratch[y * width + x];
  };

  return {
    measure(frame, seconds) {
      box(frame);
      if (!haveFloor) {
        floor.set(blurred);
        haveFloor = true;
        lastSample = seconds;
        samples = 1;
      } else if (seconds - lastSample >= FLOOR_SAMPLE_SECONDS) {
        lastSample = seconds;
        const step = samples < FLOOR_FAST_SAMPLES ? FLOOR_FAST_STEP : 1;
        samples += 1;
        for (let y = y0; y <= y1; y += 1) {
          for (let x = x0; x <= x1; x += 1) {
            const at = y * width + x;
            const difference = blurred[at] - floor[at];
            if (difference > 0) floor[at] += Math.min(step, difference);
            else if (difference < 0) floor[at] -= Math.min(step, -difference);
          }
        }
      }
      mask.fill(0);
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const at = y * width + x;
          if (search[at] && Math.abs(blurred[at] - floor[at]) > FLOOR_DIFFERENCE) mask[at] = 1;
        }
      }
      // Opening removes specks, closing joins the parts of one body.
      morph(true); morph(false);
      morph(false); morph(false); morph(true); morph(true);

      labels.fill(0);
      let people = 0;
      let label = 0;
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const start = y * width + x;
          if (!mask[start] || labels[start]) continue;
          label += 1;
          let top = 0;
          let count = 0;
          let lowest = -1;
          stack[top++] = start;
          labels[start] = label;
          while (top > 0) {
            const at = stack[--top];
            pixels[count++] = at;
            const row = (at / width) | 0;
            if (row > lowest) lowest = row;
            const column = at - row * width;
            if (column > 0 && mask[at - 1] && !labels[at - 1]) { labels[at - 1] = label; stack[top++] = at - 1; }
            if (column < width - 1 && mask[at + 1] && !labels[at + 1]) { labels[at + 1] = label; stack[top++] = at + 1; }
            if (row > 0 && mask[at - width] && !labels[at - width]) { labels[at - width] = label; stack[top++] = at - width; }
            if (row < height - 1 && mask[at + width] && !labels[at + width]) { labels[at + width] = label; stack[top++] = at + width; }
          }
          if (count < MIN_BLOB_AREA) continue;
          let sumX = 0;
          let nX = 0;
          for (let index = 0; index < count; index += 1) {
            const at = pixels[index];
            const row = (at / width) | 0;
            if (row >= lowest - 2) { sumX += at - row * width; nX += 1; }
          }
          const [u, v] = apply(toCourt, sumX / nX, lowest);
          if (u < FEET_MARGIN || u > 1 - FEET_MARGIN || v < FEET_MARGIN || v > 1 - FEET_MARGIN) continue;
          const personHeight = Math.max(PERSON_HEIGHT_OF_COURT_WIDTH * courtWidth[Math.min(height - 1, lowest)], 8);
          people += count / Math.max(PERSON_AREA_OF_HEIGHT_SQUARED * personHeight * personHeight, 6);
        }
      }
      return people;
    },
  };
}
