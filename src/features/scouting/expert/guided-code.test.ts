// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { BallTouch } from '@src/domain/touch/types';
import { applyGuidedFields, guidedFieldsOfTouch, guidedOptions } from './guided-code';

const attack = { id: 't', setNumber: 1, rallyNumber: 1, sequenceNumber: 1, teamSide: 'home', skill: 'attack', playerId: 'h5', evaluation: '+', startZoneCode: '4', endZoneCode: '7', createdAt: 0 } as BallTouch;

describe('guided code window', () => {
  it('offers only the boxes that fit the skill', () => {
    expect(guidedOptions('serve').ballTypes).toEqual(['H', 'M', 'Q']);
    expect(guidedOptions('serve').blockers).toBe(false);
    expect(guidedOptions('attack')).toMatchObject({ action: 'combination', blockers: true });
    expect(guidedOptions('attack').subtypes).toEqual(['H', 'P', 'T']);
    expect(guidedOptions('set')).toMatchObject({ action: 'setterCall', ballTypes: [], blockers: false });
    expect(guidedOptions('dig').ballTypes).toEqual([]);
  });

  it('reads and writes the boxes of a touch', () => {
    const fields = guidedFieldsOfTouch(attack);
    expect(fields).toMatchObject({ playerId: 'h5', evaluation: '+', startZone: '4', endZone: '7' });
    const next = applyGuidedFields(attack, { ...fields, endSubzone: 'B', skillTypeCode: 'Q', actionCode: 'x5', attackSubtype: 'P', numBlockers: 2, evaluation: '#' });
    expect(next).toMatchObject({ endZoneCode: '7B', skillTypeCode: 'Q', combinationCode: 'X5', attackSubtype: 'P', numBlockers: 2, evaluation: '#' });
  });

  it('clears an empty box and keeps a setter call out of an attack', () => {
    const next = applyGuidedFields({ ...attack, combinationCode: 'X5', attackSubtype: 'H' }, { startZone: undefined, endZone: undefined, actionCode: 'K1' });
    expect(next.combinationCode).toBeUndefined();
    expect(next.attackSubtype).toBeUndefined();
    expect(next.startZoneCode).toBeUndefined();
    expect(next.endZoneCode).toBeUndefined();
    const set = applyGuidedFields({ ...attack, skill: 'set' }, { actionCode: 'k1' });
    expect(set.setterCallCode).toBe('K1');
  });
});
