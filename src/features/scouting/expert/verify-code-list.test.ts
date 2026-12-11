// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { MatchEvent } from '@src/domain/events/types';
import type { BallTouch } from '@src/domain/touch/types';
import { verifyCodeList } from './verify-code-list';

let seq = 0;
const touch = (rally: number, partial: Partial<BallTouch> & Pick<BallTouch, 'skill' | 'teamSide'>): MatchEvent => {
  seq += 1;
  return { id: `e${seq}`, type: 'touch_recorded', createdAt: 0, touch: { id: `t${seq}`, setNumber: 1, rallyNumber: rally, sequenceNumber: seq, createdAt: 0, ...partial } as BallTouch };
};
const point = (rally: number, teamSide: 'home' | 'away'): MatchEvent => {
  seq += 1;
  return { id: `p${seq}`, type: 'point_awarded', createdAt: 0, setNumber: 1, rallyNumber: rally, teamSide } as MatchEvent;
};

describe('verifyCodeList', () => {
  it('finds nothing in a consistent rally', () => {
    const log = [
      touch(1, { skill: 'serve', teamSide: 'home', evaluation: '-', skillTypeCode: 'H' }),
      touch(1, { skill: 'receive', teamSide: 'away', evaluation: '+', skillTypeCode: 'H' }),
      touch(1, { skill: 'attack', teamSide: 'away', evaluation: '#' }),
      point(1, 'away'),
      touch(2, { skill: 'serve', teamSide: 'away', evaluation: '+' }),
    ];
    expect(verifyCodeList(log)).toEqual([]);
  });

  it('reports a reception, a ball type and a block that do not match their pair', () => {
    const log = [
      touch(1, { skill: 'serve', teamSide: 'home', evaluation: '-', skillTypeCode: 'H' }),
      touch(1, { skill: 'receive', teamSide: 'away', evaluation: '=', skillTypeCode: 'Q' }),
      touch(2, { skill: 'attack', teamSide: 'home', evaluation: '#' }),
      touch(2, { skill: 'block', teamSide: 'away', evaluation: '+' }),
    ];
    const kinds = verifyCodeList(log).map((issue) => issue.kind);
    expect(kinds).toContain('serve_receive_effect');
    expect(kinds).toContain('serve_receive_ball_type');
    expect(kinds).toContain('attack_block_effect');
  });

  it('reports a point given to the wrong team and a serve by the team that lost it', () => {
    const log = [
      touch(1, { skill: 'attack', teamSide: 'home', evaluation: '#' }),
      point(1, 'away'),
      touch(2, { skill: 'serve', teamSide: 'home', evaluation: '+' }),
    ];
    const issues = verifyCodeList(log);
    expect(issues.map((issue) => issue.kind)).toEqual(expect.arrayContaining(['point_wrong_team', 'server_not_winner']));
    expect(issues.find((issue) => issue.kind === 'point_wrong_team')).toMatchObject({ found: 'ap', expected: '*p' });
  });
});
