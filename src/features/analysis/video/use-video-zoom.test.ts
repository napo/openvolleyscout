// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { MAX_VIDEO_ZOOM, NO_ZOOM, clampZoom, zoomAround } from './use-video-zoom';

describe('video zoom', () => {
  it('never zooms out below 1x and goes back to the centre there', () => {
    expect(clampZoom({ scale: 0.5, x: 30, y: 20 }, 400, 300)).toEqual(NO_ZOOM);
    expect(zoomAround({ scale: 2, x: 50, y: 10 }, 1, 0, 0, 400, 300)).toEqual(NO_ZOOM);
  });

  it('keeps the picture covering the frame', () => {
    expect(clampZoom({ scale: 2, x: 999, y: -999 }, 400, 300)).toEqual({ scale: 2, x: 200, y: -150 });
    expect(clampZoom({ scale: 99, x: 0, y: 0 }, 400, 300).scale).toBe(MAX_VIDEO_ZOOM);
  });

  it('zooms around the pointer: the point under it stays still', () => {
    const before = { scale: 1, x: 0, y: 0 };
    const after = zoomAround(before, 2, 100, 50, 400, 300);
    // A point of the picture at p maps to centre + shift + scale * p: the pointer (100, 50) was on p = (100, 50).
    expect(after.x + after.scale * 100).toBeCloseTo(100);
    expect(after.y + after.scale * 50).toBeCloseTo(50);
  });
});
