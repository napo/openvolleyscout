import { describe, expect, it } from 'vitest';
import { detectCourt, MIN_COURT_CONFIDENCE } from './court-detect';

const W = 320;
const H = 180;

/** A grey floor with a quadrilateral of white lines (and a second, fainter line inside), plus a little noise. */
function picture(corners: Array<[number, number]>, extra: Array<[[number, number], [number, number]]> = []): Uint8Array {
  const gray = new Uint8Array(W * H);
  let seed = 7;
  for (let at = 0; at < gray.length; at += 1) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; gray[at] = 90 + (seed % 9); }
  const segment = (from: [number, number], to: [number, number]) => {
    const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * 2);
    for (let index = 0; index <= steps; index += 1) {
      const x = Math.round(from[0] + ((to[0] - from[0]) * index) / steps);
      const y = Math.round(from[1] + ((to[1] - from[1]) * index) / steps);
      for (let dx = 0; dx <= 1; dx += 1) for (let dy = 0; dy <= 1; dy += 1) if (x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H) gray[(y + dy) * W + x + dx] = 235;
    }
  };
  corners.forEach((corner, index) => segment(corner, corners[(index + 1) % corners.length]));
  extra.forEach(([from, to]) => segment(from, to));
  return gray;
}

describe('court detection', () => {
  it('finds a court drawn with light lines, seen in perspective', () => {
    const drawn: Array<[number, number]> = [[110, 70], [215, 70], [290, 160], [30, 160]];
    const found = detectCourt(picture(drawn), W, H);
    expect(found).not.toBeNull();
    expect(found!.confidence).toBeGreaterThan(MIN_COURT_CONFIDENCE);
    found!.court.forEach(([x, y], index) => {
      expect(Math.abs(x * W - drawn[index][0])).toBeLessThan(8);
      expect(Math.abs(y * H - drawn[index][1])).toBeLessThan(8);
    });
  });
  it('keeps the outer lines when there are inner ones too (attack line, net)', () => {
    const drawn: Array<[number, number]> = [[110, 70], [215, 70], [290, 160], [30, 160]];
    const found = detectCourt(picture(drawn, [[[85, 100], [240, 100]], [[100, 80], [226, 80]]]), W, H);
    expect(found).not.toBeNull();
    expect(found!.court[0][1] * H).toBeLessThan(75);
    expect(found!.court[3][1] * H).toBeGreaterThan(150);
  });
  it('gives nothing for a picture without lines', () => {
    expect(detectCourt(picture([]), W, H)).toBeNull();
    expect(detectCourt(new Uint8Array(10), 4, 4)).toBeNull();
  });
});
