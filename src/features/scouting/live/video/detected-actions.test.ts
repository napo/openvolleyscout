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
    expect(buildDetectedActionList([10, 20], []).every((entry) => !entry.serve)).toBe(true);
  });
});
