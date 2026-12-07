// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { en } from '@src/i18n/locales/en';
import { createMatchupText, type MatchupTranslate } from './matchup-text';
import { courtRotationLabels, phaseAria, phaseTip } from './phase-tip';
import type { MatchupPhase } from '../model/incastro';

const t: MatchupTranslate = (key, params) => {
  const raw = (en as Record<string, string>)[key] ?? key;
  return raw.replace(/{{\s*(\w+)\s*}}/g, (_all, name: string) => String(params?.[name] ?? ''));
};
const text = createMatchupText(t, 'en', { names: { A: 'Alfa', B: 'Beta' } });

const phase = {
  titleParams: { aPhase: 'BP', aName: 'Alfa', bName: 'Beta', aSetterPosition: 5, bSetterPosition: 2 },
  level: { tone: 'positive', level: 2, lowReliability: false },
  successA: 51.6,
  reliability: { level: 'high', rallies: 20 },
  sides: { A: { setterPosition: 5 }, B: { setterPosition: 2 } },
} as unknown as MatchupPhase;

describe('phaseTip', () => {
  it('says the phase, the level with the value and the reliability in three lines', () => {
    const lines = phaseTip(phase, text).split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('P5 Alfa serves - P2 Beta receives');
    expect(lines[1]).toBe('Goes better - Out of 100 rallies of this phase, Alfa wins about 52.');
    expect(lines[2]).toBe('A safe estimate (based on 20 rallies).');
  });

  it('has no sign and no em-dash, and the accessible name is the same text on one line', () => {
    const tip = phaseTip(phase, text);
    expect(tip).not.toMatch(/[+=]/);
    expect(tip).not.toContain(String.fromCharCode(0x2014));
    expect(phaseAria(phase, text)).toBe(tip.replace(/\.?\n/g, '. '));
  });

  it('writes the rotation tags of the court with the position of the setter', () => {
    const labels = courtRotationLabels(phase, { A: 'Alfa', B: 'Beta' }, text);
    expect(labels.rotations).toEqual({ A: 'P5', B: 'P2' });
    expect(labels.rotationTips.A).toBe('Alfa: rotation P5 (the setter is in position 5)');
  });
});
