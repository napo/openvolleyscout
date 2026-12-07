// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { attackerChoicesOf, courtPlayersOf, defaultRequestFor, nextConstraintId, serverChoicesOf } from './criteria-requests';
import { attackerStatsOf, defaultAttackerKey, defaultServerKey, serverStatsOf } from './player-stats';
import type { TeamProfile } from './profile';

const rotation = (index: number, server: { playerKey: string; serves: number; efficiency: number | null; meetsMinimum: boolean } | null, attackers: Array<{ playerKey: string; attacks: number; efficiency: number | null }>) => ({
  rotation: index, server, attackers: attackers.map((entry) => ({ ...entry, share: 0 })),
});

const profile = {
  rotations: [
    rotation(0, { playerKey: 'p1', serves: 20, efficiency: 0.1, meetsMinimum: true }, [{ playerKey: 'o1', attacks: 30, efficiency: 0.2 }, { playerKey: 'o2', attacks: 2, efficiency: 0.9 }]),
    rotation(1, { playerKey: 'p2', serves: 30, efficiency: 0.3, meetsMinimum: true }, [{ playerKey: 'o1', attacks: 10, efficiency: 0.4 }]),
    rotation(2, { playerKey: 'p3', serves: 3, efficiency: null, meetsMinimum: false }, []),
    rotation(3, { playerKey: 'p2', serves: 10, efficiency: 0.1, meetsMinimum: true }, []),
  ],
  players: {
    p1: { key: 'p1', jersey: '1', role: 'setter' }, p2: { key: 'p2', jersey: '2', role: 'outside' }, p3: { key: 'p3', jersey: '3', role: 'middle' },
    o1: { key: 'o1', jersey: '4', role: 'opposite' }, o2: { key: 'o2', jersey: '5', role: 'middle' }, l: { key: 'l', jersey: '9', role: 'libero' },
  },
} as unknown as TeamProfile;

describe('player stats', () => {
  it('sorts the servers by efficiency, weighting by the serves, athletes with no data last', () => {
    const list = serverStatsOf(profile);
    expect(list.map((entry) => entry.playerKey)).toEqual(['p2', 'p1', 'p3']);
    expect(list[0].efficiency).toBeCloseTo((0.3 * 30 + 0.1 * 10) / 40);
    expect(list[0].n).toBe(40);
    expect(list[2].efficiency).toBeNull();
    expect(defaultServerKey(profile)).toBe('p2');
  });

  it('suggests an attacker with enough attacks, not one with a few lucky ones', () => {
    expect(attackerStatsOf(profile).map((entry) => entry.playerKey)).toEqual(['o2', 'o1']);
    expect(defaultAttackerKey(profile)).toBe('o1');
  });
});

describe('criteria requests', () => {
  it('lists the athletes with figures first, then the other athletes of the court (no libero)', () => {
    expect(attackerChoicesOf(profile).map((entry) => entry.playerKey)).toEqual(['o2', 'o1', 'p3', 'p2', 'p1']);
    expect(serverChoicesOf(profile)[0].stats?.n).toBe(40);
    expect(courtPlayersOf(profile).map((player) => player.key)).toEqual(['p3', 'o2', 'o1', 'p2', 'p1']);
  });

  it('starts each criterion with the best athlete already picked', () => {
    expect(defaultRequestFor('server', { A: profile, B: profile }, [])).toMatchObject({ kind: 'seekServer', myServerKey: 'p2', against: { weakestN: 2 } });
    expect(defaultRequestFor('opponent', { A: profile, B: profile }, [])).toMatchObject({ kind: 'avoidServer', theirServerKey: 'p2' });
    expect(defaultRequestFor('pairings', { A: profile, B: profile }, [])).toMatchObject({ kind: 'attack', role: 'attacker', myPlayerKey: 'o1' });
    expect(defaultRequestFor('receive', { A: profile, B: profile }, [])).toBeNull();
  });

  it('gives a free id', () => {
    expect(nextConstraintId([{ id: 'request-2', priority: 1, kind: 'seekServer', against: { weakestN: 1 } }])).toBe('request-3');
  });
});
