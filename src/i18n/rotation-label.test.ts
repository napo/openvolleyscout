// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { en } from './locales/en';
import { it as it_ } from './locales/it';
import { rotationLabel, rotationLetter, type RotationLabelT } from './rotation-label';

const translator = (dictionary: Record<string, string>): RotationLabelT => (key, params) => dictionary[key].replace('{{n}}', String(params.n));

describe('rotationLabel', () => {
  it('writes Z1..Z6 in English and P1..P6 in Italian', () => {
    expect([1, 2, 3, 4, 5, 6].map((n) => rotationLabel(translator(en as Record<string, string>), n))).toEqual(['Z1', 'Z2', 'Z3', 'Z4', 'Z5', 'Z6']);
    expect([1, 2, 3, 4, 5, 6].map((n) => rotationLabel(translator(it_ as Record<string, string>), n))).toEqual(['P1', 'P2', 'P3', 'P4', 'P5', 'P6']);
  });

  it('gives just the letter for column headers', () => {
    expect(rotationLetter(translator(en as Record<string, string>))).toBe('Z');
    expect(rotationLetter(translator(it_ as Record<string, string>))).toBe('P');
  });
});
