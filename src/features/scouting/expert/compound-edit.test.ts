// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { MatchEvent } from '@src/domain/events/types';
import type { BallTouch } from '@src/domain/touch/types';
import { propagateCompoundEdit } from './compound-edit';

function touch(partial: Partial<BallTouch> & Pick<BallTouch, 'skill' | 'teamSide' | 'sequenceNumber'>): MatchEvent {
  return {
    type: 'touch_recorded',
    touch: { id: `t${partial.sequenceNumber}`, setNumber: 1, rallyNumber: 1, createdAt: 0, ...partial } as BallTouch,
  } as MatchEvent;
}
const of = (log: MatchEvent[], i: number) => (log[i] as Extract<MatchEvent, { type: 'touch_recorded' }>).touch;

describe('propagateCompoundEdit', () => {
  const serveReceive = (): MatchEvent[] => [
    touch({ skill: 'serve', teamSide: 'home', sequenceNumber: 1, evaluation: '-', skillTypeCode: 'H', startZoneCode: '1', endZoneCode: '1' }),
    touch({ skill: 'receive', teamSide: 'away', sequenceNumber: 2, evaluation: '+', skillTypeCode: 'H', startZoneCode: '1', endZoneCode: '1' }),
  ];

  it('serve SH- edited to SQ+ turns the reception into RQ-', () => {
    const log = serveReceive();
    const before = of(log, 0);
    const after = { ...before, skillTypeCode: 'Q', evaluation: '+' as const };
    const next = propagateCompoundEdit(log.map((e, i) => (i === 0 ? { ...e, touch: after } as MatchEvent : e)), 0, before, after);
    expect(of(next, 1)).toMatchObject({ skillTypeCode: 'Q', evaluation: '-' });
  });

  it('a new serve direction 11 -> 15 gives the reception the same direction', () => {
    const log = serveReceive();
    const before = of(log, 0);
    const after = { ...before, endZoneCode: '5' };
    const next = propagateCompoundEdit(log, 0, before, after);
    expect(of(next, 1)).toMatchObject({ startZoneCode: '1', endZoneCode: '5' });
  });

  it('editing the reception updates the serve with the compound table', () => {
    const log = serveReceive();
    const before = of(log, 1);
    const after = { ...before, evaluation: '=' as const };
    expect(of(propagateCompoundEdit(log, 1, before, after), 0).evaluation).toBe('#');
  });

  it('attack effect drives the opponent block and dig', () => {
    const withBlock: MatchEvent[] = [
      touch({ skill: 'attack', teamSide: 'home', sequenceNumber: 1, evaluation: '+' }),
      touch({ skill: 'block', teamSide: 'away', sequenceNumber: 2, evaluation: '-' }),
    ];
    const b = of(withBlock, 0);
    expect(of(propagateCompoundEdit(withBlock, 0, b, { ...b, evaluation: '#' }), 1).evaluation).toBe('=');
    const withDig: MatchEvent[] = [
      touch({ skill: 'attack', teamSide: 'home', sequenceNumber: 1, evaluation: '+' }),
      touch({ skill: 'dig', teamSide: 'away', sequenceNumber: 2, evaluation: '-' }),
    ];
    const d = of(withDig, 0);
    expect(of(propagateCompoundEdit(withDig, 0, d, { ...d, evaluation: '-' }), 1).evaluation).toBe('#');
  });

  it('leaves the tied touch alone when the table has no pair or no neighbour fits', () => {
    const log = serveReceive();
    const before = of(log, 0);
    const error = propagateCompoundEdit(log, 0, before, { ...before, evaluation: '=' });
    expect(of(error, 1).evaluation).toBe('+');
    const alone: MatchEvent[] = [touch({ skill: 'attack', teamSide: 'home', sequenceNumber: 1, evaluation: '+' })];
    expect(propagateCompoundEdit(alone, 0, of(alone, 0), { ...of(alone, 0), evaluation: '#' })).toEqual(alone);
  });

  it('a new attack combination gives the set before it the ball type of the combination', () => {
    const log: MatchEvent[] = [
      touch({ skill: 'set', teamSide: 'home', sequenceNumber: 1, evaluation: '+', skillTypeCode: 'T', setType: 'T', setterCallCode: 'K7' }),
      touch({ skill: 'attack', teamSide: 'home', sequenceNumber: 2, evaluation: '+', combinationCode: 'X5' }),
    ];
    const before = of(log, 1);
    const after = { ...before, combinationCode: 'X6' };
    const tables = { attackCombinations: [{ code: 'X6', ballType: 'Q', rawFields: [] }] };
    const next = propagateCompoundEdit(log, 1, before, after, tables);
    expect(of(next, 0)).toMatchObject({ skillTypeCode: 'Q', setType: 'Q', setterCallCode: 'K7' });
    expect(propagateCompoundEdit(log, 1, before, after, { attackCombinations: [] })).toEqual(log);
  });
});
