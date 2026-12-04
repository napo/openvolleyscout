// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Finds the moments a rally may start in a match video from how much the picture moves.
 *
 * Between two rallies the players stand almost still waiting for the serve, so the movement of the
 * whole picture drops to a fraction of its usual level and goes back up when the serve is played.
 * That drop and rise is a "candidate": many are not serves (time-outs, huddles, changes of court), so
 * a candidate only helps to place a tap that is already close, it never decides alone.
 *
 * Works on small grey pictures (see `frame-sampler.ts`), the same on the web and on the desktop.
 */
import { emptySecondsForCandidates, findEmptyPauses } from './empty-pauses';

/** Pictures per second the series is built from. */
export const MOTION_SAMPLE_RATE = 4;
/** Size of the grey pictures the series is built from. */
export const MOTION_FRAME_WIDTH = 64;
export const MOTION_FRAME_HEIGHT = 36;
export const MOTION_FRAME_BYTES = MOTION_FRAME_WIDTH * MOTION_FRAME_HEIGHT;

/** Movement below this share of the usual level counts as "standing still". */
const QUIET_RATIO = 0.7;
/** Standing still for less than this many seconds is not a pause between rallies. */
const MIN_QUIET_SECONDS = 1.5;
/** Movement back to this share of the usual level ends the pause. */
const RISE_RATIO = 0.9;
/** The usual level is the median over this many seconds around each moment. */
const BASELINE_SECONDS = 180;

/**
 * A human's serve mark falls about half a second after the rise in movement (measured on two
 * matches: median 0.4 and 0.6 s), so a point placed on a candidate is moved by this much.
 */
export const SERVE_MARK_LAG_SECONDS = 0.5;

/** Mean absolute difference between each picture and the next one (one value per step). */
export function motionSeries(frames: readonly Uint8Array[]): Float32Array {
  const out = new Float32Array(Math.max(0, frames.length - 1));
  for (let index = 0; index < out.length; index += 1) {
    const a = frames[index];
    const b = frames[index + 1];
    let sum = 0;
    for (let pixel = 0; pixel < a.length; pixel += 1) sum += Math.abs(a[pixel] - b[pixel]);
    out[index] = sum / a.length;
  }
  return out;
}

/** Mean of `size` values around each position (edges use what exists). */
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

/** Median of a window around each position, computed once per second and shared by its samples. */
function rollingMedian(values: Float32Array, windowSeconds: number, rate: number): Float32Array {
  const step = rate;
  const half = Math.floor((windowSeconds * rate) / 2);
  const out = new Float32Array(values.length);
  for (let start = 0; start < values.length; start += step) {
    const from = Math.max(0, start - half);
    const to = Math.min(values.length, start + half + 1);
    const window = Array.from(values.subarray(from, to)).sort((x, y) => x - y);
    const median = window[Math.floor(window.length / 2)] ?? 0;
    out.fill(median, start, Math.min(values.length, start + step));
  }
  return out;
}

/** Movement of the picture over a second, as a multiple of its usual level around that moment. */
export function motionRatio(series: Float32Array, rate = MOTION_SAMPLE_RATE): Float32Array {
  const smooth = movingAverage(series, rate);
  const base = rollingMedian(smooth, BASELINE_SECONDS, rate);
  return smooth.map((value, index) => value / Math.max(base[index], 1e-3));
}

export interface SceneCandidate {
  /** Where the movement is back to normal after the pause, in seconds of the video. */
  seconds: number;
  /** How long the picture stood still before, in seconds. */
  quietSeconds: number;
  /** How long the court stood empty just before (a time-out, the break between sets); absent when the people on the court were not counted. */
  emptySeconds?: number;
}

/** The pauses of the picture and where each one ends, in time order. */
export function findSceneCandidates(ratio: Float32Array, rate = MOTION_SAMPLE_RATE): SceneCandidate[] {
  const found = new Map<number, SceneCandidate>();
  let index = 0;
  while (index < ratio.length) {
    if (ratio[index] >= QUIET_RATIO) { index += 1; continue; }
    let end = index;
    while (end < ratio.length && ratio[end] < QUIET_RATIO) end += 1;
    const quietSeconds = (end - index) / rate;
    if (quietSeconds >= MIN_QUIET_SECONDS) {
      let rise = end;
      while (rise < ratio.length && ratio[rise] < RISE_RATIO) rise += 1;
      found.set(rise, { seconds: rise / rate, quietSeconds });
    }
    index = end;
  }
  return [...found.values()].sort((left, right) => left.seconds - right.seconds);
}

/** Candidates straight from the small grey pictures. */
export function sceneCandidatesFromFrames(frames: readonly Uint8Array[], rate = MOTION_SAMPLE_RATE): SceneCandidate[] {
  return findSceneCandidates(motionRatio(motionSeries(frames), rate), rate);
}

/**
 * The candidate a serve tapped at `tapSeconds` belongs to: the nearest one from `before` seconds
 * earlier (the scout reacts after the serve) to `after` seconds later. Null when none is close.
 */
export function nearestCandidate(
  candidates: readonly number[],
  tapSeconds: number,
  before = 4,
  after = 1.5,
): number | null {
  let best: number | null = null;
  for (const seconds of candidates) {
    if (seconds < tapSeconds - before) continue;
    if (seconds > tapSeconds + after) break;
    if (best === null || Math.abs(seconds - tapSeconds) < Math.abs(best - tapSeconds)) best = seconds;
  }
  return best;
}

/** Where a serve tapped at `tapSeconds` is placed: on its candidate (plus the usual lag) or where it was tapped. */
export function snapServeSeconds(candidates: readonly number[], tapSeconds: number): { seconds: number; snapped: boolean } {
  const candidate = nearestCandidate(candidates, tapSeconds);
  if (candidate === null) return { seconds: tapSeconds, snapped: false };
  return { seconds: candidate + SERVE_MARK_LAG_SECONDS, snapped: true };
}

/** Candidates this close to the end of what was analysed (or to the start of a resumed pass) lack the usual level around them. */
export const SCENE_CONTEXT_SECONDS = 100;
/** A resumed pass starts this far before the end of what is reliable, to have the level around its first candidates. */
const RESUME_REWIND_SECONDS = 150;

/** Where a pass that continues an earlier one starts (0 when there is nothing reliable yet). */
export function resumeStartSeconds(reliableUntilSeconds: number): number {
  return Math.max(0, reliableUntilSeconds - RESUME_REWIND_SECONDS);
}

/** The candidates of an earlier pass up to where a resumed pass takes over, then those of the resumed pass. */
export function mergeSceneCandidates<T extends number | { seconds: number }>(earlier: readonly T[], resumed: readonly T[], resumedFromSeconds: number): T[] {
  if (resumedFromSeconds <= 0) return [...resumed];
  const handOver = resumedFromSeconds + SCENE_CONTEXT_SECONDS;
  const at = (entry: T) => (typeof entry === 'number' ? entry : entry.seconds);
  return [...earlier.filter((entry) => at(entry) < handOver), ...resumed.filter((entry) => at(entry) >= handOver)];
}

/**
 * Collects the movement of a video pass step by step, so the candidates found so far can be used
 * while the pass goes on (or after it is stopped): `candidates()` are in seconds of the video.
 */
export function createSceneAccumulator(startSeconds = 0, rate = MOTION_SAMPLE_RATE) {
  const steps: number[] = [];
  /** People counted on the court at each step (empty, or as long as `steps`, when the court is known). */
  const people: number[] = [];
  const all = (): SceneCandidate[] => {
    const found = findSceneCandidates(motionRatio(Float32Array.from(steps), rate), rate)
      .map((entry) => ({ ...entry, seconds: entry.seconds + startSeconds }));
    if (people.length === 0 || people.length !== steps.length) return found;
    const empty = emptySecondsForCandidates(found.map((entry) => entry.seconds), findEmptyPauses(Float32Array.from(people), startSeconds, rate));
    return found.map((entry, index) => ({ ...entry, emptySeconds: empty[index] }));
  };
  return {
    push(step: number, peopleOnCourt?: number) {
      steps.push(step);
      if (peopleOnCourt !== undefined) people.push(peopleOnCourt);
    },
    /** A picture the decoder did not give: the last movement stands in for it. */
    repeatLast() {
      if (steps.length === 0) return;
      steps.push(steps[steps.length - 1]);
      if (people.length > 0) people.push(people[people.length - 1]);
    },
    get length() { return steps.length; },
    /** Up to where the video has been looked at. */
    analysedUntil: () => startSeconds + steps.length / rate,
    /** Up to where the candidates can be trusted while the pass is not finished. */
    reliableUntil: () => Math.max(startSeconds, startSeconds + steps.length / rate - SCENE_CONTEXT_SECONDS),
    /** All candidates of a finished pass. */
    candidates: all,
    /** Only the trusted ones of a pass still going on. */
    partialCandidates() {
      const limit = Math.max(startSeconds, startSeconds + steps.length / rate - SCENE_CONTEXT_SECONDS);
      return all().filter((entry) => entry.seconds <= limit);
    },
  };
}

/** The jump to an action starts this far before the serve, to see the players getting ready. */
export const ACTION_JUMP_LEAD_SECONDS = 2;

/**
 * Where "next action" / "previous action" goes from `currentSeconds`, or null when there is none.
 * A jump lands `ACTION_JUMP_LEAD_SECONDS` before the candidate; the margins make a second press
 * move on to the following action instead of staying where the first one landed.
 */
export function adjacentActionSeconds(
  candidates: readonly number[],
  currentSeconds: number,
  direction: 'next' | 'previous',
): number | null {
  const targets = candidates.map((seconds) => Math.max(0, seconds - ACTION_JUMP_LEAD_SECONDS));
  if (direction === 'next') return targets.find((target) => target > currentSeconds + 0.5) ?? null;
  for (let index = targets.length - 1; index >= 0; index -= 1) {
    if (targets[index] < currentSeconds - 1.5) return targets[index];
  }
  return null;
}
