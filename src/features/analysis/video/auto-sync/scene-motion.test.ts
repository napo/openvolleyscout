import { describe, expect, it } from 'vitest';
import {
  adjacentActionSeconds,
  MOTION_SAMPLE_RATE,
  SCENE_CONTEXT_SECONDS,
  SERVE_MARK_LAG_SECONDS,
  createSceneAccumulator,
  findSceneCandidates,
  mergeSceneCandidates,
  motionRatio,
  motionSeries,
  nearestCandidate,
  resumeStartSeconds,
  snapServeSeconds,
} from './scene-motion';

/** A series: `busy` movement with still pauses of `pause` seconds starting at the given seconds. */
function seriesWithPauses(seconds: number, pauses: Array<{ at: number; pause: number }>): Float32Array {
  const out = new Float32Array(seconds * MOTION_SAMPLE_RATE).fill(2);
  for (const { at, pause } of pauses) out.fill(0.3, at * MOTION_SAMPLE_RATE, (at + pause) * MOTION_SAMPLE_RATE);
  return out;
}

describe('scene motion', () => {
  it('does not take a stop shorter than two seconds for a pause between rallies (a hug, a ball fetched)', () => {
    const short = seriesWithPauses(400, [{ at: 100, pause: 1.5 }, { at: 200, pause: 3 }]);
    const found = findSceneCandidates(motionRatio(short));
    expect(found).toHaveLength(1);
    expect(found[0].seconds).toBeGreaterThan(200);
  });

  it('measures how much each picture differs from the next', () => {
    const still = new Uint8Array(4).fill(10);
    const moved = new Uint8Array([10, 10, 20, 30]);
    expect(Array.from(motionSeries([still, still, moved]))).toEqual([0, 7.5]);
    expect(motionSeries([still]).length).toBe(0);
  });

  it('finds where the picture goes back to normal after a pause, and ignores short stops', () => {
    const series = seriesWithPauses(300, [{ at: 60, pause: 8 }, { at: 120, pause: 1 }, { at: 200, pause: 6 }]);
    const found = findSceneCandidates(motionRatio(series));
    expect(found).toHaveLength(2);
    expect(found[0].seconds).toBeGreaterThan(67);
    expect(found[0].seconds).toBeLessThan(70);
    expect(found[1].seconds).toBeGreaterThan(205);
    expect(found[1].seconds).toBeLessThan(208);
    expect(found[0].quietSeconds).toBeGreaterThanOrEqual(6);
  });

  it('follows a slow change of the usual level instead of one fixed limit', () => {
    // Movement halves in the second half of the video: pauses are still found in both halves.
    const series = seriesWithPauses(400, [{ at: 60, pause: 8 }, { at: 300, pause: 8 }]).map((value, index) => (index > 200 * MOTION_SAMPLE_RATE ? value / 2 : value));
    const found = findSceneCandidates(motionRatio(series));
    expect(found.map((entry) => Math.round(entry.seconds / 100))).toEqual([1, 3]);
  });

  it('gives nothing for a video that never stops', () => {
    expect(findSceneCandidates(motionRatio(new Float32Array(2000).fill(2)))).toEqual([]);
  });

  it('picks the candidate close to a tap, looking mostly before it', () => {
    const times = [10, 40, 70, 100];
    expect(nearestCandidate(times, 41.2)).toBe(40);
    expect(nearestCandidate(times, 38.5)).toBe(40); // a tap a little early still finds the next one
    expect(nearestCandidate(times, 46)).toBe(null); // too late after the candidate
    expect(nearestCandidate(times, 55)).toBe(null);
    expect(nearestCandidate([], 5)).toBe(null);
  });

  it('puts a snapped serve on its candidate plus the usual lag and leaves other taps alone', () => {
    expect(snapServeSeconds([40], 41.2)).toEqual({ seconds: 40 + SERVE_MARK_LAG_SECONDS, snapped: true });
    expect(snapServeSeconds([40], 55)).toEqual({ seconds: 55, snapped: false });
  });

  it('gives the same candidates whether the pass is done at once or built up step by step', () => {
    const series = seriesWithPauses(500, [{ at: 60, pause: 8 }, { at: 220, pause: 6 }, { at: 400, pause: 7 }]);
    const whole = findSceneCandidates(motionRatio(series)).map((entry) => entry.seconds);
    const built = createSceneAccumulator(0);
    series.forEach((value) => built.push(value));
    expect(built.candidates().map((entry) => entry.seconds)).toEqual(whole);
    expect(built.analysedUntil()).toBe(500);
  });

  it('says how long the court stood empty before a candidate when the people on it were counted', () => {
    const series = seriesWithPauses(500, [{ at: 60, pause: 8 }, { at: 220, pause: 6 }, { at: 400, pause: 7 }]);
    const built = createSceneAccumulator(0);
    // Eleven people on the court, except between 180 and 224 seconds (a time-out: the movement comes back just after).
    series.forEach((value, index) => built.push(value, index >= 180 * MOTION_SAMPLE_RATE && index < 224 * MOTION_SAMPLE_RATE ? 2 : 11));
    const found = built.candidates();
    const near = found.find((entry) => entry.seconds > 205 && entry.seconds < 235);
    expect(near?.emptySeconds).toBeGreaterThan(40);
    expect(near?.emptySeconds).toBeLessThan(46);
    expect(found.filter((entry) => (entry.emptySeconds ?? -1) > 0)).toHaveLength(1);
  });

  it('leaves the pauses out when the people on the court were not counted', () => {
    const built = createSceneAccumulator(0);
    seriesWithPauses(300, [{ at: 60, pause: 8 }]).forEach((value) => built.push(value));
    expect(built.candidates().every((entry) => entry.emptySeconds === undefined)).toBe(true);
  });

  it('only trusts the candidates that are far enough from where the pass stopped', () => {
    const series = seriesWithPauses(500, [{ at: 60, pause: 8 }, { at: 220, pause: 6 }, { at: 400, pause: 7 }]);
    const partial = createSceneAccumulator(0);
    series.slice(0, 450 * MOTION_SAMPLE_RATE).forEach((value) => partial.push(value));
    expect(partial.reliableUntil()).toBe(450 - SCENE_CONTEXT_SECONDS);
    const trusted = partial.partialCandidates().map((entry) => Math.round(entry.seconds));
    expect(trusted).toEqual([69, 227]);
    expect(partial.candidates().length).toBeGreaterThan(trusted.length);
  });

  it('continues a stopped pass: the new candidates are in seconds of the video and the two parts join without a gap or a double', () => {
    const series = seriesWithPauses(600, [{ at: 60, pause: 8 }, { at: 220, pause: 6 }, { at: 330, pause: 6 }, { at: 400, pause: 7 }, { at: 520, pause: 6 }]);
    const reference = findSceneCandidates(motionRatio(series)).map((entry) => entry.seconds);
    // First pass stopped after 350 s; it keeps what is trusted.
    const first = createSceneAccumulator(0);
    series.slice(0, 350 * MOTION_SAMPLE_RATE).forEach((value) => first.push(value));
    const keptUntil = first.reliableUntil();
    const earlier = first.partialCandidates().map((entry) => entry.seconds);
    // The second pass starts a little before, to have the usual level around its first candidates.
    const from = resumeStartSeconds(keptUntil);
    expect(from).toBe(keptUntil - 150);
    const second = createSceneAccumulator(from);
    series.slice(from * MOTION_SAMPLE_RATE).forEach((value) => second.push(value));
    const merged = mergeSceneCandidates(earlier, second.candidates().map((entry) => entry.seconds), from);
    expect(merged.map(Math.round)).toEqual(reference.map(Math.round));
    expect(new Set(merged.map((entry) => Math.round(entry))).size).toBe(merged.length);
  });

  it('does not join anything for a pass that starts at the beginning', () => {
    expect(mergeSceneCandidates([10, 20], [30], 0)).toEqual([30]);
    expect(resumeStartSeconds(60)).toBe(0);
  });
});

describe('adjacentActionSeconds', () => {
  const actions = [30, 60, 90];
  it('goes to the next action, a lead before its serve', () => {
    expect(adjacentActionSeconds(actions, 0, 'next')).toBe(28);
    expect(adjacentActionSeconds(actions, 28, 'next')).toBe(58);
    expect(adjacentActionSeconds(actions, 100, 'next')).toBeNull();
  });
  it('goes to the previous action, and a second press moves on', () => {
    expect(adjacentActionSeconds(actions, 70, 'previous')).toBe(58);
    expect(adjacentActionSeconds(actions, 58, 'previous')).toBe(28);
    expect(adjacentActionSeconds(actions, 10, 'previous')).toBeNull();
  });
});
