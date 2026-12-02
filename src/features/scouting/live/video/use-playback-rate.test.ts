import { describe, expect, it } from 'vitest';
import { stepPlaybackRate } from './VideoTransportBar';

describe('stepPlaybackRate', () => {
  it('moves through the speeds, including 0.75, and stops at the ends', () => {
    expect(stepPlaybackRate(1, -1)).toBe(0.75);
    expect(stepPlaybackRate(0.75, -1)).toBe(0.5);
    expect(stepPlaybackRate(0.5, -1)).toBe(0.5);
    expect(stepPlaybackRate(1, 1)).toBe(1.5);
    expect(stepPlaybackRate(2, 1)).toBe(2);
  });
});
