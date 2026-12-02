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
  it('counts the pace from where a continued pass started', () => {
    // Continuing from 50%: a tenth more in 60 s means five more minutes for the other 40%... 0.5 left at 0.1 per minute.
    expect(analysisSecondsLeft(0.6, start, start + 60_000, 0.5)).toBe(240);
    // Almost nothing done since the start of the pass: not enough to tell.
    expect(analysisSecondsLeft(0.51, start, start + 60_000, 0.5)).toBeNull();
  });
  it('writes a time as minutes and seconds, with hours when there are some', () => {
    expect(formatClock(75)).toBe('1:15');
    expect(formatClock(9)).toBe('0:09');
    expect(formatClock(4000)).toBe('1:06:40');
    expect(formatClock(-3)).toBe('0:00');
  });
});
