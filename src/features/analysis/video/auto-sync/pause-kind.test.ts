import { describe, expect, it } from 'vitest';
import { suggestPauseKind, suggestPauseKindFromEmpty } from './pause-kind';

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

describe('what a pause may be, from the time the court stood empty', () => {
  it('knows a time-out (30 seconds) from 15 to 60 seconds off the court', () => {
    expect(suggestPauseKindFromEmpty(15)).toBe('timeout');
    expect(suggestPauseKindFromEmpty(41)).toBe('timeout');
    expect(suggestPauseKindFromEmpty(60)).toBe('timeout');
    expect(suggestPauseKindFromEmpty(14)).toBeNull();
    expect(suggestPauseKindFromEmpty(61)).toBeNull();
    expect(suggestPauseKindFromEmpty(100)).toBeNull();
  });
  it('knows the break between two sets (about three minutes) from 140 to 260 seconds', () => {
    expect(suggestPauseKindFromEmpty(154)).toBe('setBreak');
    expect(suggestPauseKindFromEmpty(244)).toBe('setBreak');
    expect(suggestPauseKindFromEmpty(139)).toBeNull();
    expect(suggestPauseKindFromEmpty(261)).toBeNull();
  });
  it('says nothing for what is not known', () => {
    expect(suggestPauseKindFromEmpty(undefined)).toBeNull();
    expect(suggestPauseKindFromEmpty(-1)).toBeNull();
    expect(suggestPauseKindFromEmpty(Number.NaN)).toBeNull();
  });
});
