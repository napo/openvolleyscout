import { describe, expect, it } from 'vitest';
import { clampToViewport, placePanel } from './actions-panel-placement';

const viewport = { width: 1200, height: 800 };
const size = { width: 300, height: 400 };

describe('placing the list of detected actions', () => {
  it('goes beside the video when there is room, on the side that has it', () => {
    const right = placePanel(viewport, size, { x: 20, y: 20, width: 500, height: 300 });
    expect(right.x).toBeGreaterThanOrEqual(520);
    const left = placePanel(viewport, size, { x: 700, y: 20, width: 480, height: 300 });
    expect(left.x + size.width).toBeLessThanOrEqual(700);
  });
  it('goes under the video when there is no room at the sides', () => {
    const below = placePanel({ width: 600, height: 900 }, size, { x: 10, y: 10, width: 580, height: 300 });
    expect(below.y).toBeGreaterThanOrEqual(310);
  });
  it('goes to a corner when nothing fits and stays inside the window', () => {
    const put = placePanel({ width: 400, height: 300 }, size, { x: 0, y: 0, width: 400, height: 300 });
    expect(put.x).toBeGreaterThanOrEqual(0);
    expect(put.y).toBeGreaterThanOrEqual(0);
  });
  it('clamps a dragged box to the window', () => {
    expect(clampToViewport({ ...size, x: -50, y: 900 }, viewport)).toEqual({ ...size, x: 0, y: 400 });
  });
});
