// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { applyVideoSequence, moveInVideoSequence } from './video-sequence';

const entries = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
const idOf = (entry: { id: string }) => entry.id;

describe('the sequence chosen by hand', () => {
  it('puts the actions in the chosen order and the others at the end in their order', () => {
    expect(applyVideoSequence(entries, ['c', 'a'], idOf).map(idOf)).toEqual(['c', 'a', 'b', 'd']);
    expect(applyVideoSequence(entries, null, idOf).map(idOf)).toEqual(['a', 'b', 'c', 'd']);
    expect(applyVideoSequence(entries, ['x', 'd'], idOf).map(idOf)).toEqual(['d', 'a', 'b', 'c']);
  });
  it('moves one action up or down, or to the edge, from what is shown', () => {
    const shown = ['a', 'b', 'c', 'd'];
    expect(moveInVideoSequence(shown, 'c', -1)).toEqual(['a', 'c', 'b', 'd']);
    expect(moveInVideoSequence(shown, 'b', 1)).toEqual(['a', 'c', 'b', 'd']);
    expect(moveInVideoSequence(shown, 'd', -1, true)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveInVideoSequence(shown, 'a', -1)).toBeNull();
    expect(moveInVideoSequence(shown, 'd', 1)).toBeNull();
    expect(moveInVideoSequence(shown, 'z', 1)).toBeNull();
  });
});
