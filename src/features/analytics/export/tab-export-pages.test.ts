// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { keepsHeadingWithBlock } from './tab-export';

describe('keepsHeadingWithBlock', () => {
  it('keeps a short heading on the page of the block below it', () => {
    expect(keepsHeadingWithBlock(0, 100, 1100, 1000)).toBe(true);
  });
  it('breaks the page when real content stands above, or the block is far too tall', () => {
    expect(keepsHeadingWithBlock(0, 600, 1100, 1000)).toBe(false);
    expect(keepsHeadingWithBlock(0, 100, 2000, 1000)).toBe(false);
  });
});
