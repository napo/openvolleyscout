import { describe, expect, it } from 'vitest';
import { courtKey, courtMask, DEFAULT_COURT, meanDifference, normalizeCourt, polygonArea } from './court';
import { MOTION_FRAME_BYTES, MOTION_FRAME_HEIGHT, MOTION_FRAME_WIDTH } from './scene-motion';

describe('court', () => {
  it('accepts four corners inside the picture and refuses anything else', () => {
    expect(normalizeCourt(DEFAULT_COURT)).not.toBeNull();
    expect(normalizeCourt([[0, 0], [1, 0], [1, 1]])).toBeNull();
    expect(normalizeCourt([[0, 0], [0, 0], [0, 0], [0, 0]])).toBeNull();
    expect(normalizeCourt('x')).toBeNull();
    expect(normalizeCourt([[-1, 0.5], [2, 0.5], [2, 1], [-1, 1]])?.[0]).toEqual([0, 0.5]);
  });
  it('measures the area of the court as a share of the picture', () => {
    expect(polygonArea([[0, 0], [1, 0], [1, 1], [0, 1]])).toBeCloseTo(1);
    expect(polygonArea([[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]])).toBeCloseTo(0.25);
  });
  it('marks the pixels inside the court', () => {
    const mask = courtMask([[0.5, 0], [1, 0], [1, 1], [0.5, 1]]);
    const at = (x: number, y: number) => mask[y * MOTION_FRAME_WIDTH + x];
    expect(at(MOTION_FRAME_WIDTH - 2, 10)).toBe(1);
    expect(at(2, 10)).toBe(0);
    const share = mask.reduce((n, value) => n + value, 0) / MOTION_FRAME_BYTES;
    expect(share).toBeGreaterThan(0.45);
    expect(share).toBeLessThan(0.55);
  });
  it('counts the movement only inside the court', () => {
    const before = new Uint8Array(MOTION_FRAME_BYTES);
    const after = new Uint8Array(MOTION_FRAME_BYTES);
    // Everything in the left half changes (a crowd), nothing in the right half.
    for (let y = 0; y < MOTION_FRAME_HEIGHT; y += 1) for (let x = 0; x < MOTION_FRAME_WIDTH / 2; x += 1) after[y * MOTION_FRAME_WIDTH + x] = 100;
    const rightHalf = courtMask([[0.5, 0], [1, 0], [1, 1], [0.5, 1]]);
    expect(meanDifference(after, before)).toBeCloseTo(50, 0);
    expect(meanDifference(after, before, rightHalf)).toBe(0);
    expect(meanDifference(after, before, new Uint8Array(MOTION_FRAME_BYTES))).toBeCloseTo(50, 0);
  });
  it('tells two courts apart', () => {
    expect(courtKey(DEFAULT_COURT)).not.toBe('');
    expect(courtKey(null)).toBe('');
    expect(courtKey(DEFAULT_COURT)).toBe(courtKey(DEFAULT_COURT));
  });
});
