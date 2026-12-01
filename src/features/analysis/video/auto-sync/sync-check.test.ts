import { describe, expect, it } from 'vitest';
import { checkSyncAgainstCandidates, nextCandidateAfter } from './sync-check';

describe('sync check', () => {
  const candidates = [10, 40, 70, 100, 130];
  it('confirms the serves with a detected action close by and lists the others', () => {
    const result = checkSyncAgainstCandidates([10.5, 41, null, 85, 131], candidates);
    expect(result).toEqual({ checked: 4, confirmed: 3, unconfirmed: [3] });
  });
  it('catches a drift that grows along the match', () => {
    const drifting = [10.5, 43.5, 77, 110, 143];
    const result = checkSyncAgainstCandidates(drifting, candidates);
    expect(result.unconfirmed).toEqual([2, 3, 4]);
  });
  it('has nothing to say without detected actions or timed serves', () => {
    expect(checkSyncAgainstCandidates([5, 6], [])).toEqual({ checked: 2, confirmed: 0, unconfirmed: [0, 1] });
    expect(checkSyncAgainstCandidates([null], candidates)).toEqual({ checked: 0, confirmed: 0, unconfirmed: [] });
  });
  it('steps to the next detected action', () => {
    expect(nextCandidateAfter(candidates, 0)).toBe(10);
    expect(nextCandidateAfter(candidates, 10)).toBe(40);
    expect(nextCandidateAfter(candidates, 130)).toBeNull();
  });
  it('leaves out the serves of the part of the video that was not analysed', () => {
    const result = checkSyncAgainstCandidates([10.5, 41, 85, 131], candidates, undefined, 100);
    expect(result).toEqual({ checked: 3, confirmed: 2, unconfirmed: [2] });
  });
});
