// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Finds the times the teams have left the court (a time-out, the break between two sets) from the
 * number of people on the court in each picture (see `court-people.ts`).
 *
 * The court is never really empty (the referee, a coach, someone stretching stay), so "empty" means
 * well below the usual number of people: under `EMPTY_SHARE` of the level seen around that moment.
 * Pieces of such a stretch closer than `BRIDGE_SECONDS` are one pause (a person walking through the
 * court during a long break must not cut it in two), and a stretch shorter than `MIN_SECONDS` is only
 * a ball being fetched or a substitution.
 *
 * Measured on three match videos (two gyms, 5 to 7 thousand seconds each): every time-out and every
 * break between sets was found, in the right order, and nothing else.
 */

/** Pictures per second of the series (the same as the movement series). */
export const PEOPLE_SAMPLE_RATE = 4;
/** "Empty" = fewer people than this share of the usual level. */
const EMPTY_SHARE = 0.5;
/** The usual level is the median over this many seconds around each moment (long, so a break does not lower it). */
const LEVEL_SECONDS = 1200;
/** Below this the camera does not see people at all and nothing can be said. */
const MIN_LEVEL = 3;
/** The count is averaged over this many seconds. */
const SMOOTH_SECONDS = 2;
const MIN_SECONDS = 15;
const BRIDGE_SECONDS = 20;

export interface EmptyPause {
  /** Seconds of the video. */
  start: number;
  end: number;
}

function movingAverage(values: Float32Array, size: number): Float32Array {
  const out = new Float32Array(values.length);
  const half = Math.floor(size / 2);
  let sum = 0;
  let from = 0;
  let to = 0;
  for (let index = 0; index < values.length; index += 1) {
    const wantFrom = Math.max(0, index - half);
    const wantTo = Math.min(values.length, index - half + size);
    while (to < wantTo) { sum += values[to]; to += 1; }
    while (from < wantFrom) { sum -= values[from]; from += 1; }
    out[index] = sum / Math.max(1, to - from);
  }
  return out;
}

/** Median of a window around each position, computed once per ten seconds. */
function usualLevel(values: Float32Array, rate: number): Float32Array {
  const step = 10 * rate;
  const half = Math.floor((LEVEL_SECONDS * rate) / 2);
  const out = new Float32Array(values.length);
  for (let start = 0; start < values.length; start += step) {
    const window = Array.from(values.subarray(Math.max(0, start - half), Math.min(values.length, start + half + 1))).sort((x, y) => x - y);
    out.fill(window[Math.floor(window.length / 2)] ?? 0, start, Math.min(values.length, start + step));
  }
  return out;
}

/** The pauses of the series (one value per picture), in seconds of the video, in time order. */
export function findEmptyPauses(people: Float32Array, startSeconds = 0, rate = PEOPLE_SAMPLE_RATE): EmptyPause[] {
  if (people.length === 0) return [];
  const smooth = movingAverage(people, Math.max(1, Math.round(SMOOTH_SECONDS * rate)));
  const level = usualLevel(smooth, rate);
  const pieces: Array<[number, number]> = [];
  let from = -1;
  for (let index = 0; index <= smooth.length; index += 1) {
    const low = index < smooth.length && level[index] >= MIN_LEVEL && smooth[index] < EMPTY_SHARE * level[index];
    if (low && from < 0) from = index;
    if (!low && from >= 0) { pieces.push([from, index]); from = -1; }
  }
  const joined: Array<[number, number]> = [];
  for (const piece of pieces) {
    const last = joined[joined.length - 1];
    if (last && (piece[0] - last[1]) / rate <= BRIDGE_SECONDS) last[1] = piece[1];
    else joined.push([...piece]);
  }
  return joined
    .filter(([a, b]) => (b - a) / rate >= MIN_SECONDS)
    .map(([a, b]) => ({ start: startSeconds + a / rate, end: startSeconds + b / rate }));
}

/**
 * How long the court was empty before each candidate (seconds, -1 for none). The movement of the
 * picture is back to normal a moment after the first people are back, so a candidate belongs to the
 * pause that ended up to `BEFORE` seconds before it or `AFTER` seconds after it; each pause goes to
 * the closest candidate only.
 */
export function emptySecondsForCandidates(candidateSeconds: readonly number[], pauses: readonly EmptyPause[]): number[] {
  const BEFORE = 8;
  const AFTER = 3;
  const out = candidateSeconds.map(() => -1);
  for (const pause of pauses) {
    let best = -1;
    candidateSeconds.forEach((seconds, index) => {
      if (seconds < pause.end - AFTER || seconds > pause.end + BEFORE) return;
      if (best === -1 || Math.abs(seconds - pause.end) < Math.abs(candidateSeconds[best] - pause.end)) best = index;
    });
    if (best !== -1 && out[best] < pause.end - pause.start) out[best] = pause.end - pause.start;
  }
  return out;
}
