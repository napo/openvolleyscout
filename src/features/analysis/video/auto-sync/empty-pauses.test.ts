import { describe, expect, it } from 'vitest';
import { emptySecondsForCandidates, findEmptyPauses, PEOPLE_SAMPLE_RATE } from './empty-pauses';

const RATE = PEOPLE_SAMPLE_RATE;

/** A series of people counts: `level` people, except `gaps` (from, to in seconds, count) where there are fewer. */
function series(seconds: number, level: number, gaps: Array<[number, number, number]> = []): Float32Array {
  const out = new Float32Array(seconds * RATE).fill(level);
  for (const [from, to, count] of gaps) out.fill(count, from * RATE, to * RATE);
  return out;
}

describe('findEmptyPauses', () => {
  it('finds a time-out: the court well below the usual number of people for long enough', () => {
    const pauses = findEmptyPauses(series(600, 11, [[200, 240, 3]]));
    expect(pauses).toHaveLength(1);
    expect(Math.abs(pauses[0].start - 200)).toBeLessThan(1.5);
    expect(Math.abs(pauses[0].end - 240)).toBeLessThan(1.5);
  });
  it('does not count a stop shorter than fifteen seconds (a ball being fetched, a substitution)', () => {
    expect(findEmptyPauses(series(600, 11, [[200, 210, 2]]))).toEqual([]);
  });
  it('does not count a drop that is not deep enough', () => {
    expect(findEmptyPauses(series(600, 11, [[200, 260, 7]]))).toEqual([]);
  });
  it('joins the pieces of a long break when someone walks through the court', () => {
    const pauses = findEmptyPauses(series(900, 11, [[300, 400, 2], [410, 480, 2], [495, 540, 2]]));
    expect(pauses).toHaveLength(1);
    expect(Math.abs(pauses[0].start - 300)).toBeLessThan(1.5);
    expect(Math.abs(pauses[0].end - 540)).toBeLessThan(1.5);
  });
  it('keeps two pauses apart when much play separates them', () => {
    expect(findEmptyPauses(series(900, 11, [[200, 240, 2], [400, 440, 2]]))).toHaveLength(2);
  });
  it('gives times in the seconds of the video when the pass started late', () => {
    const [pause] = findEmptyPauses(series(600, 11, [[200, 240, 3]]), 1000);
    expect(Math.abs(pause.start - 1200)).toBeLessThan(1.5);
  });
  it('says nothing when the camera sees almost nobody at any time', () => {
    expect(findEmptyPauses(series(600, 1.5, [[200, 240, 0]]))).toEqual([]);
    expect(findEmptyPauses(new Float32Array(0))).toEqual([]);
  });
  it('is not fooled by a long break lowering the usual level', () => {
    const pauses = findEmptyPauses(series(1500, 11, [[400, 640, 2]]));
    expect(pauses).toHaveLength(1);
    expect(pauses[0].end - pauses[0].start).toBeGreaterThan(230);
  });
});

describe('emptySecondsForCandidates', () => {
  it('gives each pause to the candidate where the movement comes back just after it ends', () => {
    const empty = emptySecondsForCandidates([100, 241.5, 400], [{ start: 200, end: 240 }]);
    expect(empty).toEqual([-1, 40, -1]);
  });
  it('gives a pause to one candidate only, the closest', () => {
    const empty = emptySecondsForCandidates([241, 244], [{ start: 200, end: 240 }]);
    expect(empty).toEqual([40, -1]);
  });
  it('ignores candidates too far from the end of the pause', () => {
    expect(emptySecondsForCandidates([260], [{ start: 200, end: 240 }])).toEqual([-1]);
    expect(emptySecondsForCandidates([230], [{ start: 200, end: 240 }])).toEqual([-1]);
  });
});
