import { describe, expect, it } from 'vitest';
import { getSetVideoDurationMillis } from './set-video-duration';
import type { MatchEvent } from './types';

const touch = (setNumber: number, videoTimeSeconds?: number) => ({ id: `t${Math.random()}`, type: 'touch_recorded', createdAt: 1, touch: { setNumber, videoTimeSeconds } }) as unknown as MatchEvent;
const point = (setNumber: number, videoTimeSeconds?: number) => ({ id: `p${Math.random()}`, type: 'point_awarded', createdAt: 1, setNumber, rallyNumber: 1, teamSide: 'home', videoTimeSeconds }) as unknown as MatchEvent;

describe('getSetVideoDurationMillis', () => {
  it('runs from the first to the last video position of the set only', () => {
    const events = [touch(1, 100), point(1, 130), touch(1, 1500), point(1, 1530), touch(2, 1700), point(2, 3000)];
    expect(getSetVideoDurationMillis(events, 1)).toBe(1430_000);
    expect(getSetVideoDurationMillis(events, 2)).toBe(1300_000);
  });
  it('is null without video positions or with almost no span', () => {
    expect(getSetVideoDurationMillis([touch(1), point(1)], 1)).toBeNull();
    expect(getSetVideoDurationMillis([touch(1, 10), point(1, 20)], 1)).toBeNull();
  });
});
