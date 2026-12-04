import { describe, expect, it } from 'vitest';
import type { CourtCorners } from './court';
import { createPeopleMeter, PEOPLE_FRAME_BYTES, PEOPLE_FRAME_HEIGHT, PEOPLE_FRAME_WIDTH } from './court-people';

// A court seen from behind one end line, as in the match videos.
const COURT: CourtCorners = [[0.26, 0.52], [0.72, 0.52], [1.08, 0.94], [-0.06, 0.94]];

function floor(value = 150): Uint8Array {
  return new Uint8Array(PEOPLE_FRAME_BYTES).fill(value);
}

/** Paints a dark standing figure whose feet are at (x, y) of the 320x180 picture. */
function person(frame: Uint8Array, x: number, y: number, width: number, height: number, value = 40): void {
  for (let row = y - height; row < y; row += 1) {
    for (let column = x - Math.floor(width / 2); column < x + Math.ceil(width / 2); column += 1) {
      if (row >= 0 && row < PEOPLE_FRAME_HEIGHT && column >= 0 && column < PEOPLE_FRAME_WIDTH) frame[row * PEOPLE_FRAME_WIDTH + column] = value;
    }
  }
}

describe('createPeopleMeter', () => {
  it('refuses a drawing that is not a usable court', () => {
    expect(createPeopleMeter([[0, 0], [0, 0], [0, 0], [0, 0]])).toBeNull();
  });
  it('counts nobody on an empty floor', () => {
    const meter = createPeopleMeter(COURT)!;
    for (let step = 0; step < 6; step += 1) expect(meter.measure(floor(), step * 0.25)).toBe(0);
  });
  it('counts about one person for one figure standing on the court, and about six for six', () => {
    const meter = createPeopleMeter(COURT)!;
    meter.measure(floor(), 0);
    const one = floor();
    person(one, 160, 150, 14, 36);
    const six = floor();
    for (const [x, y] of [[110, 150], [160, 150], [215, 150], [120, 125], [165, 125], [210, 125]]) person(six, x, y, 14, 34);
    expect(meter.measure(one, 0.25)).toBeGreaterThan(0.6);
    expect(meter.measure(one, 0.5)).toBeLessThan(1.8);
    expect(meter.measure(six, 0.75)).toBeGreaterThan(3.5);
    expect(meter.measure(six, 1)).toBeLessThan(9);
  });
  it('does not count someone whose feet are outside the court', () => {
    const meter = createPeopleMeter(COURT)!;
    meter.measure(floor(), 0);
    const outside = floor();
    person(outside, 8, 150, 14, 36);
    person(outside, 160, 60, 10, 20);
    expect(meter.measure(outside, 0.25)).toBe(0);
  });
  it('forgets a person who stays long enough, as the floor is learned slowly', () => {
    const meter = createPeopleMeter(COURT)!;
    meter.measure(floor(), 0);
    const standing = floor();
    person(standing, 160, 150, 14, 36);
    const first = meter.measure(standing, 0.25);
    expect(first).toBeGreaterThan(0.6);
    // Ten minutes later the same person has become part of the floor.
    let last = first;
    for (let second = 8; second < 600; second += 8) last = meter.measure(standing, second);
    expect(last).toBeLessThan(first);
  });
});
