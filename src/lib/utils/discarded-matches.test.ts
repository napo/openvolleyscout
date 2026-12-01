import { describe, expect, it } from 'vitest';
import { discardMatch, isMatchDiscarded } from './discarded-matches';

describe('discarded matches', () => {
  it('remembers only the matches thrown away', () => {
    discardMatch('gone');
    expect(isMatchDiscarded('gone')).toBe(true);
    expect(isMatchDiscarded('kept')).toBe(false);
  });
});
