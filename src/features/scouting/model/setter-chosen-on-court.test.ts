// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { MatchEvent } from '@src/domain/events/types';
import type { StartingLineup } from '@src/domain/lineup/types';
import { PlayerRole } from '@src/domain/systems/types';
import { resolvePlayerTagRole } from '../tagging/tag-suggestion';
import { replayLiveMatchFromEvents } from './replay';

// A team with two setters: S1 sets, S10 (a setter on the roster) plays opposite. The opposite O2
// comes in for S1 and the scout says S10 is the new setter.
const R = PlayerRole;
const ROLES = [R.SETTER, R.OUTSIDE_HITTER_1, R.MIDDLE_BLOCKER_2, R.OPPOSITE, R.OUTSIDE_HITTER_2, R.MIDDLE_BLOCKER_1];

const lineup = (teamSide: 'home' | 'away', ids: string[]): StartingLineup => ({
  teamSide, setterPlayerId: ids[0], liberoPlayerIds: [], displaySide: teamSide === 'home' ? 'right' : 'left',
  slots: ids.map((playerId, index) => ({ courtPosition: (index + 1) as 1, playerId, tacticalRole: ROLES[index] })),
});

const setStarted: MatchEvent = {
  id: 'set', type: 'set_started', setNumber: 1, createdAt: 1, servingTeam: 'home',
  homeLineup: lineup('home', ['hS', 'hA', 'hB', 'hC', 'hD', 'hE']),
  awayLineup: lineup('away', ['S1', 'H1', 'M1', 'S10', 'H2', 'M2']),
} as never;
const sub = (playerOutId: string, playerInId: string): MatchEvent => ({
  id: `sub-${playerOutId}`, type: 'substitution_made', createdAt: 2, setNumber: 1, rallyNumber: 1, teamSide: 'away',
  playerOutId, playerInId, canReenterOnlyForPlayerId: playerOutId, hasReentered: false,
} as never);
const setterAssigned = (setterPlayerId: string): MatchEvent => ({
  id: `setter-${setterPlayerId}`, type: 'setter_assigned', createdAt: 3, setNumber: 1, teamSide: 'away', setterPlayerId,
} as never);

const rolesOf = (events: MatchEvent[], roster: Record<string, string> = {}) => {
  const live = replayLiveMatchFromEvents('m', [setStarted, ...events], (id) => roster[id])!;
  const away = live.awayActiveLineup!;
  return {
    setter: away.setterPlayerId,
    roles: Object.fromEntries(away.slots.map((slot) => [slot.playerId, slot.tacticalRole])),
    lineup: away,
  };
};

const EXPECTED = { O2: R.OPPOSITE, H1: R.OUTSIDE_HITTER_1, M1: R.MIDDLE_BLOCKER_2, S10: R.SETTER, H2: R.OUTSIDE_HITTER_2, M2: R.MIDDLE_BLOCKER_1 };

describe('new setter chosen among the players already on court', () => {
  it('the chosen player becomes the setter and the substitute takes their role (no roster roles)', () => {
    const result = rolesOf([sub('S1', 'O2'), setterAssigned('S10')]);
    expect(result.setter).toBe('S10');
    expect(result.roles).toEqual(EXPECTED);
  });

  it('the same when the roster says S10 is a setter and O2 an opposite (the setter is found by itself)', () => {
    const roster = { S1: 'setter', S10: 'setter', O2: 'opposite' };
    const afterSub = rolesOf([sub('S1', 'O2')], roster);
    expect(afterSub.setter).toBe('S10');
    expect(afterSub.roles).toEqual(EXPECTED);
    const confirmed = rolesOf([sub('S1', 'O2'), setterAssigned('S10')], roster);
    expect(confirmed.roles).toEqual(EXPECTED);
  });

  it('the Tag pad badges show one setter and one opposite', () => {
    const roster: Record<string, string> = { S1: 'setter', S10: 'setter', O2: 'opposite' };
    const { lineup: away } = rolesOf([sub('S1', 'O2'), setterAssigned('S10')], roster);
    const badge = (id: string) => resolvePlayerTagRole(away, { id, role: roster[id] as never, isLibero: false }, 'en').role;
    expect(badge('S10')).toBe('setter');
    expect(badge('O2')).toBe('opposite');
  });

  it('undo (dropping the setter choice) brings back the stand-in setter', () => {
    const result = rolesOf([sub('S1', 'O2')]);
    expect(result.setter).toBe('O2');
    expect(result.roles.O2).toBe(R.SETTER);
    expect(result.roles.S10).toBe(R.OPPOSITE);
  });

  it('choosing the incoming player keeps every role as before', () => {
    const result = rolesOf([sub('S1', 'O2'), setterAssigned('O2')]);
    expect(result.setter).toBe('O2');
    expect(result.roles).toEqual({ ...EXPECTED, O2: R.SETTER, S10: R.OPPOSITE });
  });

  it('choosing an outside hitter: the substitute takes the outside hitter role', () => {
    const result = rolesOf([sub('S1', 'O2'), setterAssigned('H1')]);
    expect(result.setter).toBe('H1');
    expect(result.roles.H1).toBe(R.SETTER);
    expect(result.roles.O2).toBe(R.OUTSIDE_HITTER_1);
    expect(result.roles.S10).toBe(R.OPPOSITE);
    expect(Object.values(result.roles).filter((role) => role === R.SETTER)).toHaveLength(1);
  });
});
