// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isUserBusy } from './user-activity';

describe('isUserBusy', () => {
  it('is not busy without any input, and busy right after one', () => {
    expect(isUserBusy(Date.now() + 10_000)).toBe(false);
    window.dispatchEvent(new Event('pointerdown'));
    expect(isUserBusy()).toBe(true);
    expect(isUserBusy(Date.now() + 5000)).toBe(false);
  });
});
