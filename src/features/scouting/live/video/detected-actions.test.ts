import { describe, expect, it } from 'vitest';
import { buildDetectedActionList } from './detected-actions';

const serve = (videoSeconds: number, code: string) => ({ videoSeconds, code, setNumber: 1, rallyNumber: 1 });

describe('buildDetectedActionList', () => {
  it('pairs each action with the serve tapped just after it', () => {
    const list = buildDetectedActionList([30, 60, 90], [serve(31, '*05SQ+'), serve(91, 'a07SM-')]);
    expect(list.map((entry) => entry.serve?.code)).toEqual(['*05SQ+', undefined, 'a07SM-']);
  });
  it('keeps the closest serve when two fall on the same action', () => {
    const list = buildDetectedActionList([30], [serve(33, 'far'), serve(30.5, 'near')]);
    expect(list[0].serve?.code).toBe('near');
  });
  it('leaves every action empty when nothing is scouted', () => {
    expect(buildDetectedActionList([10, 20], []).every((entry) => !entry.serve && !entry.pause)).toBe(true);
  });
  it('suggests a time-out or the end of a set from how long the picture stood still', () => {
    const list = buildDetectedActionList([30, 60, 200], [], [6, 28, 170]);
    expect(list.map((entry) => entry.pause)).toEqual([undefined, { kind: 'timeout', confirmed: false }, { kind: 'setBreak', confirmed: false }]);
  });
  it('shows a recorded time-out or end of set as confirmed, on the longest pause between its neighbours', () => {
    const list = buildDetectedActionList([30, 60, 90, 200], [], [6, 28, 8, 170], [
      { kind: 'timeout', after: 40, before: 62 },
      { kind: 'setBreak', after: 95, before: 205 },
    ]);
    expect(list.map((entry) => entry.pause)).toEqual([undefined, { kind: 'timeout', confirmed: true }, undefined, { kind: 'setBreak', confirmed: true }]);
  });
  it('does not suggest what is unknown (a result saved by an earlier version)', () => {
    expect(buildDetectedActionList([30, 60], []).every((entry) => !entry.pause)).toBe(true);
  });
  it('names a pause from the time the court stood empty when the people on it were counted, not from the stillness', () => {
    // 28 s of stillness is no longer enough for a time-out: the teams did not leave the court.
    const list = buildDetectedActionList([30, 60, 200, 300], [], [6, 28, 12, 9], [], [-1, 41, 154, 8]);
    expect(list.map((entry) => entry.pause)).toEqual([undefined, { kind: 'timeout', confirmed: false }, { kind: 'setBreak', confirmed: false }, undefined]);
    expect(list[1].emptySeconds).toBe(41);
    expect(list[0].emptySeconds).toBeUndefined();
  });
  it('puts a recorded time-out on the longest time off the court between its neighbours', () => {
    const list = buildDetectedActionList([30, 60, 90], [], [30, 5, 5], [{ kind: 'timeout', after: 20, before: 95 }], [-1, 38, -1]);
    expect(list.map((entry) => entry.pause?.kind)).toEqual([undefined, 'timeout', undefined]);
  });
});
