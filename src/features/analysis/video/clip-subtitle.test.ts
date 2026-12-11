// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { readableSubtitle } from './clip-subtitle';

describe('clip subtitle', () => {
  it('writes team - athlete #number - skill - evaluation [DataVolley code]', () => {
    expect(readableSubtitle({
      teamName: 'Marzola', playerName: 'Rossi', jerseyNumber: 7, skillLabel: 'Serve', evaluation: '#', code: '*07SM#~~~4B',
    })).toBe('Marzola - Rossi #7 - Serve - # [*07SM#~~~4B]');
  });
  it('leaves out what is missing', () => {
    expect(readableSubtitle({ teamName: 'Marzola', skillLabel: 'Attack', code: '*$$AH~' })).toBe('Marzola - Attack [*$$AH~]');
    expect(readableSubtitle({ teamName: 'C9', jerseyNumber: 12, skillLabel: 'Dig', evaluation: '+', code: '*12D~+' })).toBe('C9 - #12 - Dig - + [*12D~+]');
  });
})
