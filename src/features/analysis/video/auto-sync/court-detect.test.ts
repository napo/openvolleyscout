import { describe, expect, it } from 'vitest';
import { detectCourt, MIN_COURT_CONFIDENCE } from './court-detect';

const W = 640;
const H = 360;

/** A wooden floor with a quadrilateral of lines of one colour (and other lines inside), plus a little noise. */
function picture(corners: Array<[number, number]>, extra: Array<[[number, number], [number, number]]> = [], line: [number, number, number] = [235, 235, 235]): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  let seed = 7;
  for (let at = 0; at < W * H; at += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const noise = seed % 9;
    rgba[at * 4] = 200 + noise; rgba[at * 4 + 1] = 165 + noise; rgba[at * 4 + 2] = 120 + noise; rgba[at * 4 + 3] = 255;
  }
  const segment = (from: [number, number], to: [number, number]) => {
    const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * 2);
    for (let index = 0; index <= steps; index += 1) {
      const x = Math.round(from[0] + ((to[0] - from[0]) * index) / steps);
      const y = Math.round(from[1] + ((to[1] - from[1]) * index) / steps);
      for (let dx = 0; dx <= 1; dx += 1) for (let dy = 0; dy <= 1; dy += 1) {
        if (x + dx < 0 || x + dx >= W || y + dy < 0 || y + dy >= H) continue;
        const at = ((y + dy) * W + x + dx) * 4;
        rgba[at] = line[0]; rgba[at + 1] = line[1]; rgba[at + 2] = line[2];
      }
    }
  };
  corners.forEach((corner, index) => segment(corner, corners[(index + 1) % corners.length]));
  extra.forEach(([from, to]) => segment(from, to));
  return rgba;
}

describe('court detection', () => {
  it('finds a court drawn with light lines, seen in perspective', () => {
    const drawn: Array<[number, number]> = [[220, 140], [430, 140], [580, 320], [60, 320]];
    const found = detectCourt(picture(drawn), W, H);
    expect(found).not.toBeNull();
    expect(found!.confidence).toBeGreaterThan(MIN_COURT_CONFIDENCE);
    found!.court.forEach(([x, y], index) => {
      expect(Math.abs(x * W - drawn[index][0])).toBeLessThan(16);
      expect(Math.abs(y * H - drawn[index][1])).toBeLessThan(16);
    });
  });
  it('keeps the outer lines when there are inner ones too (attack line, net)', () => {
    const drawn: Array<[number, number]> = [[220, 140], [430, 140], [580, 320], [60, 320]];
    const found = detectCourt(picture(drawn, [[[170, 200], [480, 200]], [[200, 160], [452, 160]]]), W, H);
    expect(found).not.toBeNull();
    expect(found!.court[0][1] * H).toBeLessThan(150);
    expect(found!.court[3][1] * H).toBeGreaterThan(300);
  });
  it('finds red lines on a light floor, and a court cut by the edge of the picture', () => {
    // The near corners fall outside the picture on both sides, as when the camera is close to the end line.
    const drawn: Array<[number, number]> = [[260, 150], [450, 150], [740, 330], [-100, 330]];
    const found = detectCourt(picture(drawn, [], [190, 60, 60]), W, H);
    expect(found).not.toBeNull();
    expect(found!.court[0][1] * H).toBeLessThan(165);
    expect(found!.court[2][0]).toBeGreaterThan(1);
    expect(found!.court[3][0]).toBeLessThan(0);
  });
  it('gives nothing for a picture without lines', () => {
    expect(detectCourt(picture([]), W, H)).toBeNull();
    expect(detectCourt(new Uint8Array(16), 4, 4)).toBeNull();
  });
});
