// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { otherCodesOf, readableSubtitle } from './clip-subtitle';

describe('clip subtitle', () => {
  it('writes team - athlete #number - skill - evaluation [other codes]', () => {
    expect(readableSubtitle({
      teamName: 'Marzola', playerName: 'Rossi', jerseyNumber: 7, skillLabel: 'Serve', evaluation: '#', code: '*07SM#~~~4B',
    })).toBe('Marzola - Rossi #7 - Serve - # [M~~~4B]');
  });
  it('leaves out what is missing', () => {
    expect(readableSubtitle({ teamName: 'Marzola', skillLabel: 'Attack', code: '*$$AH~' })).toBe('Marzola - Attack [H]');
    expect(readableSubtitle({ teamName: 'C9', jerseyNumber: 12, skillLabel: 'Dig', evaluation: '+', code: '*12D~+' })).toBe('C9 - #12 - Dig - +');
  });
  it('reads nothing from a code made only of placeholders', () => {
    expect(otherCodesOf('*07S~#')).toBe('');
    expect(otherCodesOf('*07SQ-')).toBe('Q');
  });
});
