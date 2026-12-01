import { describe, expect, it } from 'vitest';
import { analysisMinutesLeft } from './SceneAnalysisControls';

describe('analysis time left', () => {
  const start = 1_000_000;
  it('says nothing before there is enough done to tell', () => {
    expect(analysisMinutesLeft(0.01, start, start + 60_000)).toBeNull();
    expect(analysisMinutesLeft(0.2, start, start + 5_000)).toBeNull();
    expect(analysisMinutesLeft(0.2, null, start + 60_000)).toBeNull();
  });
  it('estimates the minutes left from the pace so far, never less than one', () => {
    // A fifth done in 60 s: four more minutes.
    expect(analysisMinutesLeft(0.2, start, start + 60_000)).toBe(4);
    expect(analysisMinutesLeft(0.99, start, start + 60_000)).toBe(1);
  });
});
