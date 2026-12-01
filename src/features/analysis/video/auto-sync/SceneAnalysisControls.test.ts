import { describe, expect, it } from 'vitest';
import { analysisSecondsLeft, formatClock } from './SceneAnalysisControls';

describe('analysis time', () => {
  const start = 1_000_000;
  it('says nothing before there is enough done to tell', () => {
    expect(analysisSecondsLeft(0.005, start, start + 60_000)).toBeNull();
    expect(analysisSecondsLeft(0.2, start, start + 5_000)).toBeNull();
    expect(analysisSecondsLeft(0.2, null, start + 60_000)).toBeNull();
  });
  it('estimates the seconds left from the pace so far, never less than one', () => {
    // A fifth done in 60 s: four more minutes.
    expect(analysisSecondsLeft(0.2, start, start + 60_000)).toBe(240);
    expect(analysisSecondsLeft(0.999, start, start + 60_000)).toBe(1);
  });
  it('writes a time as minutes and seconds, with hours when there are some', () => {
    expect(formatClock(75)).toBe('1:15');
    expect(formatClock(9)).toBe('0:09');
    expect(formatClock(4000)).toBe('1:06:40');
    expect(formatClock(-3)).toBe('0:00');
  });
});
