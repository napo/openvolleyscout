import { describe, expect, it } from 'vitest';
import { suggestPauseKind } from './pause-kind';

describe('what a pause may be', () => {
  it('knows a time-out by about 30 seconds, with a margin of 10 before and 15 after', () => {
    expect(suggestPauseKind(30)).toBe('timeout');
    expect(suggestPauseKind(20)).toBe('timeout');
    expect(suggestPauseKind(45)).toBe('timeout');
    expect(suggestPauseKind(19)).toBeNull();
    expect(suggestPauseKind(46)).toBeNull();
  });
  it('knows the break between two sets by about three minutes, with a margin of 15 before and 20 after', () => {
    expect(suggestPauseKind(180)).toBe('setBreak');
    expect(suggestPauseKind(165)).toBe('setBreak');
    expect(suggestPauseKind(200)).toBe('setBreak');
    expect(suggestPauseKind(164)).toBeNull();
    expect(suggestPauseKind(201)).toBeNull();
  });
  it('does not name the usual pause between rallies or what it cannot tell (an injury, a minute of silence)', () => {
    expect(suggestPauseKind(8)).toBeNull();
    expect(suggestPauseKind(90)).toBeNull();
    expect(suggestPauseKind(400)).toBeNull();
    expect(suggestPauseKind(undefined)).toBeNull();
    expect(suggestPauseKind(-1)).toBeNull();
  });
});
