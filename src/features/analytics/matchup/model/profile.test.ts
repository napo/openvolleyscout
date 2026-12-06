// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { makeIndicators } from '../../../scouting/model/indicators';
import type { SkillStats } from '../../../scouting/model/match-stats';
import { pRally } from './engine';
import {
  buildTeamProfile,
  labelOfDeviation,
  referenceCpOf,
  reliabilityOf,
  shrunkRate,
  weakReceptionRotations,
} from './profile';
import type {
  AttackPhase,
  EfficiencyFns,
  EvaluationSymbol,
  MatchupAction,
  MatchupPlayers,
  MatchupSkill,
  RoleGroup,
  RotationIndex,
  SkillCounts,
  TeamRally,
} from './types';
import { createMatchupParams } from './types';

// The app's real formulas (DataVolley / ov1 defaults): the module only receives them.
const indicators = makeIndicators();
const asStats = (counts: SkillCounts): SkillStats => ({ ...counts, positive: 0, perfect: 0, errors: 0, points: 0, neutral: 0 });
const efficiency: EfficiencyFns = {
  serve: (counts) => indicators.serveEfficiency(asStats(counts)),
  receive: (counts) => indicators.receptionEfficiency(asStats(counts)),
  attack: (counts) => indicators.attackEfficiency(asStats(counts)),
  block: (counts) => indicators.blockEfficiency(asStats(counts)),
};

const M = 0.6;
const params = createMatchupParams({ referenceCp: M, efficiency });

let rallyCounter = 0;
function rally(rotation: RotationIndex, serving: boolean, won: boolean, extra: Partial<TeamRally> = {}): TeamRally {
  rallyCounter += 1;
  return { matchId: 'm1', setNumber: 1, rallyNumber: rallyCounter, rotation, serving, won, actions: [], ...extra };
}

/** `count` rallies of one rotation and side, the first `wins` of them won. */
function rallies(rotation: RotationIndex, serving: boolean, count: number, wins: number, extra: Partial<TeamRally> = {}): TeamRally[] {
  return Array.from({ length: count }, (_, index) => rally(rotation, serving, index < wins, extra));
}

const action = (skill: MatchupSkill, evaluation?: EvaluationSymbol, playerKey?: string, attackPhase?: AttackPhase): MatchupAction => ({
  skill,
  ...(evaluation ? { evaluation } : {}),
  ...(playerKey ? { playerKey } : {}),
  ...(attackPhase ? { attackPhase } : {}),
});

/** One action per symbol of `evaluations` ("##=-" = four actions). */
const actions = (skill: MatchupSkill, evaluations: string, playerKey?: string, attackPhase?: AttackPhase): MatchupAction[] =>
  [...evaluations].map((symbol) => action(skill, symbol as EvaluationSymbol, playerKey, attackPhase));

const player = (key: string, role: RoleGroup | null = null) => ({ key, jersey: key, role });
const NO_PLAYERS: MatchupPlayers = {};

describe('shrinkage', () => {
  it('with no rallies at all every rotation equals the reference: m in CP, 1 - m in BP', () => {
    const profile = buildTeamProfile([], NO_PLAYERS, params);
    expect(profile.rotations).toHaveLength(6);
    expect(profile.teamCp).toBeNull();
    expect(profile.teamBp).toBeNull();
    expect(profile.totalRallies).toBe(0);
    for (const rotation of profile.rotations) {
      expect(rotation.cp).toBe(M);
      expect(rotation.bp).toBe(1 - M);
      expect(rotation.cpRaw).toBeNull();
      expect(rotation.bpRaw).toBeNull();
      expect(rotation.rallies).toBe(0);
    }
  });

  it('a team with no rallies is an average team for the engine', () => {
    const profile = buildTeamProfile([], NO_PLAYERS, params);
    expect(pRally(profile, profile, 0, 3, false, M)).toBeCloseTo(M, 10);
    expect(pRally(profile, profile, 0, 3, true, M)).toBeCloseTo(1 - M, 10);
  });

  it('hand-computed example: k = 10 towards the team own average', () => {
    // P1: 4 side-outs of 10, P6: 8 of 10 -> team CP 12/20 = 0.6.
    // P1: 3 break points of 10, P6: 5 of 10 -> team BP 8/20 = 0.4.
    const profile = buildTeamProfile(
      [
        ...rallies(0, false, 10, 4),
        ...rallies(1, false, 10, 8),
        ...rallies(0, true, 10, 3),
        ...rallies(1, true, 10, 5),
      ],
      NO_PLAYERS,
      createMatchupParams({ referenceCp: 0.9, efficiency }),
    );
    expect(profile.teamCp).toBeCloseTo(0.6, 12);
    expect(profile.teamBp).toBeCloseTo(0.4, 12);
    expect(profile.cpAverage).toBeCloseTo(0.6, 12);
    expect(profile.bpAverage).toBeCloseTo(0.4, 12);
    expect(profile.totalRallies).toBe(40);
    const [p1, p6, p5] = profile.rotations;
    expect(p1.cpRaw).toBeCloseTo(0.4, 12);
    expect(p1.cp).toBeCloseTo((4 + 10 * 0.6) / 20, 12); // 0.5
    expect(p6.cp).toBeCloseTo((8 + 10 * 0.6) / 20, 12); // 0.7
    expect(p1.bp).toBeCloseTo((3 + 10 * 0.4) / 20, 12); // 0.35
    expect(p6.bp).toBeCloseTo((5 + 10 * 0.4) / 20, 12); // 0.45
    expect(p1.rallies).toBe(20);
    expect(p1.cpRallies).toBe(10);
    expect(p1.cpWins).toBe(4);
    expect(p1.bpRallies).toBe(10);
    expect(p1.bpWins).toBe(3);
    // A rotation never played takes the team average, not the reference of the context.
    expect(p5.cp).toBeCloseTo(0.6, 12);
    expect(p5.bp).toBeCloseTo(0.4, 12);
    expect(p5.cpRaw).toBeNull();
  });

  it('exposes the shrunk rates as rot, the shape the engine reads', () => {
    const profile = buildTeamProfile([...rallies(0, false, 10, 4), ...rallies(1, false, 10, 8)], NO_PLAYERS, params);
    expect(profile.rot).toHaveLength(6);
    profile.rot.forEach((rates, index) => {
      expect(rates.cp).toBe(profile.rotations[index].cp);
      expect(rates.bp).toBe(profile.rotations[index].bp);
    });
  });

  it('large samples approach the raw value', () => {
    const profile = buildTeamProfile([...rallies(0, false, 1000, 300), ...rallies(1, false, 1000, 700)], NO_PLAYERS, params);
    expect(profile.rotations[0].cp).toBeCloseTo((300 + 10 * 0.5) / 1010, 12);
    expect(Math.abs(profile.rotations[0].cp - 0.3)).toBeLessThan(0.005);
    expect(Math.abs(profile.rotations[1].cp - 0.7)).toBeLessThan(0.005);
  });

  it('a side with no rallies falls back to the reference on that side only', () => {
    const profile = buildTeamProfile(rallies(2, false, 10, 5), NO_PLAYERS, params);
    expect(profile.teamCp).toBeCloseTo(0.5, 12);
    expect(profile.teamBp).toBeNull();
    expect(profile.bpAverage).toBeCloseTo(1 - M, 12);
    expect(profile.rotations[2].bp).toBeCloseTo(1 - M, 12);
    expect(profile.rotations[2].cp).toBeCloseTo(0.5, 12);
  });

  it('shrunkRate: no rallies gives the average, k = 0 the raw rate', () => {
    expect(shrunkRate(0, 0, 0.62, 10)).toBe(0.62);
    expect(shrunkRate(0, 0, 0.62, 0)).toBe(0.62);
    expect(shrunkRate(3, 4, 0.62, 0)).toBe(0.75);
    expect(shrunkRate(3, 4, 0.5, 4)).toBeCloseTo(5 / 8, 12);
  });

  it('ignores rallies with a rotation outside 0..5', () => {
    const profile = buildTeamProfile([rally(7 as RotationIndex, false, true), rally(0, false, true)], NO_PLAYERS, params);
    expect(profile.totalRallies).toBe(1);
  });
});

describe('labels', () => {
  // Team CP 0.6 and BP 0.4 as in the hand-computed example; threshold 0.05, minimum 6 rallies.
  const base = [
    ...rallies(0, false, 10, 4), // cp 0.5 -> -0.10
    ...rallies(1, false, 10, 8), // cp 0.7 -> +0.10
    ...rallies(0, true, 10, 3), // bp 0.35 -> -0.05
    ...rallies(1, true, 10, 5), // bp 0.45 -> +0.05
  ];

  it('strong and weak against the team own average', () => {
    const profile = buildTeamProfile(base, NO_PLAYERS, params);
    const [p1, p6, p5] = profile.rotations;
    expect(p1.cpDeviation).toBeCloseTo(-0.1, 12);
    expect(p1.label.cp).toBe('weak');
    expect(p6.label.cp).toBe('strong');
    // Exactly on the threshold counts (>= and <=), also with floating point noise.
    expect(p1.bpDeviation).toBeCloseTo(-0.05, 12);
    expect(p1.label.bp).toBe('weak');
    expect(p6.label.bp).toBe('strong');
    expect(p1.label.overall).toBe('weak');
    expect(p6.label.overall).toBe('strong');
    // Never played: neutral everywhere.
    expect(p5.label).toEqual({ cp: 'neutral', bp: 'neutral', overall: 'neutral' });
  });

  it('a higher threshold turns the same deviations neutral', () => {
    const profile = buildTeamProfile(base, NO_PLAYERS, createMatchupParams({ referenceCp: M, efficiency, labelThreshold: 0.12 }));
    expect(profile.rotations[0].label).toEqual({ cp: 'neutral', bp: 'neutral', overall: 'neutral' });
    expect(profile.rotations[1].label).toEqual({ cp: 'neutral', bp: 'neutral', overall: 'neutral' });
  });

  it('below the minimum number of rallies the label is neutral whatever the deviation', () => {
    const data = [
      ...rallies(0, false, 30, 24),
      ...rallies(0, true, 30, 6),
      ...rallies(3, false, 5, 0), // 5 received, none won: clearly below average, but only 5 rallies
      ...rallies(3, true, 5, 5),
    ];
    const profile = buildTeamProfile(data, NO_PLAYERS, params);
    const p4 = profile.rotations[3];
    expect(p4.cpDeviation).toBeLessThan(-params.labelThreshold);
    expect(p4.bpDeviation).toBeGreaterThan(params.labelThreshold);
    expect(p4.label).toEqual({ cp: 'neutral', bp: 'neutral', overall: 'neutral' });

    const lower = createMatchupParams({ referenceCp: M, efficiency, minRalliesForLabel: 5 });
    const labelled = buildTeamProfile(data, NO_PLAYERS, lower).rotations[3];
    expect(labelled.label.cp).toBe('weak');
    expect(labelled.label.bp).toBe('strong');
  });

  it('overall reads the mean of the two deviations, and needs one side with enough rallies', () => {
    const data = [
      ...rallies(0, false, 10, 4), // cp -0.10
      ...rallies(1, false, 10, 8), // cp +0.10
      ...rallies(0, true, 10, 5), // bp +0.05
      ...rallies(1, true, 10, 3), // bp -0.05
      ...rallies(2, false, 3, 0), // too few on both sides
      ...rallies(2, true, 3, 0),
    ];
    const profile = buildTeamProfile(data, NO_PLAYERS, params);
    const p1 = profile.rotations[0];
    expect(p1.label.cp).toBe('weak');
    expect(p1.label.bp).toBe('strong');
    // The mean of the two deviations is about -0.02: neutral.
    expect(Math.abs((p1.cpDeviation + p1.bpDeviation) / 2)).toBeLessThan(params.labelThreshold);
    expect(p1.label.overall).toBe('neutral');
    expect(profile.rotations[2].label.overall).toBe('neutral');
  });

  it('overall is labelled when only one side has enough rallies', () => {
    const data = [...rallies(0, false, 40, 32), ...rallies(4, false, 20, 2), ...rallies(4, true, 2, 1), ...rallies(0, true, 40, 16)];
    const p3 = buildTeamProfile(data, NO_PLAYERS, params).rotations[4];
    expect(p3.label.cp).toBe('weak');
    expect(p3.label.bp).toBe('neutral');
    expect(p3.label.overall).toBe('weak');
  });

  it('labelOfDeviation', () => {
    expect(labelOfDeviation(0.05, 0.05)).toBe('strong');
    expect(labelOfDeviation(-0.05, 0.05)).toBe('weak');
    expect(labelOfDeviation(0.049, 0.05)).toBe('neutral');
    expect(labelOfDeviation(-0.049, 0.05)).toBe('neutral');
  });
});

describe('reliability', () => {
  it('counts the rallies of both sides against params.reliability', () => {
    const profile = buildTeamProfile(
      [...rallies(0, false, 4, 2), ...rallies(0, true, 3, 1), ...rallies(1, false, 4, 2), ...rallies(1, true, 4, 1), ...rallies(2, false, 20, 10)],
      NO_PLAYERS,
      params,
    );
    expect(profile.rotations[0].reliability).toBe('low'); // 7
    expect(profile.rotations[1].reliability).toBe('medium'); // 8
    expect(profile.rotations[2].reliability).toBe('high'); // 20
    expect(profile.rotations[3].reliability).toBe('low'); // 0
  });

  it('reliabilityOf', () => {
    expect(reliabilityOf(7, params)).toBe('low');
    expect(reliabilityOf(8, params)).toBe('medium');
    expect(reliabilityOf(19, params)).toBe('medium');
    expect(reliabilityOf(20, params)).toBe('high');
  });
});

describe('supporting indicators', () => {
  const data = [
    rally(0, false, true, { actions: [...actions('receive', '#+!'), ...actions('attack', '#', 'a', 'side_out')] }),
    rally(0, false, false, { actions: [...actions('receive', '-='), action('receive'), ...actions('attack', '=/', 'a', 'transition')] }),
    rally(0, true, true, { actions: [...actions('serve', '#/-='), ...actions('block', '#+#'), action('block'), ...actions('attack', '#-')] }),
    rally(3, true, false, { actions: [...actions('serve', '='), ...actions('block', '#')] }),
  ];
  const profile = buildTeamProfile(data, NO_PLAYERS, params);
  const p1 = profile.rotations[0];

  it('counts the actions in the rotation of their rally and applies the real formulas', () => {
    // Reception: (# +) / total = 2 of 6; the one with no evaluation counts in the total only.
    expect(p1.reception.n).toBe(6);
    expect(p1.reception.counts).toEqual({ total: 6, hash: 1, plus: 1, exclamation: 1, minus: 1, slash: 0, equal: 1 });
    expect(p1.reception.efficiency).toBeCloseTo(2 / 6, 12);
    // Serve: (# + ! /) / total = 2 of 4.
    expect(p1.serve.n).toBe(4);
    expect(p1.serve.efficiency).toBeCloseTo(2 / 4, 12);
    // Block: 2 points; efficiency ((# +) - (/ =)) / total = 3 of 4.
    expect(p1.blockPoints).toBe(2);
    expect(p1.block.n).toBe(4);
    expect(p1.block.efficiency).toBeCloseTo(3 / 4, 12);
    expect(profile.rotations[3].blockPoints).toBe(1);
    expect(profile.rotations[3].serve.efficiency).toBe(0);
  });

  it('splits the attacks by phase; an attack with no phase is in neither split', () => {
    expect(p1.attackSideOut.n).toBe(1);
    expect(p1.attackSideOut.efficiency).toBe(1);
    expect(p1.attackTransition.n).toBe(2);
    expect(p1.attackTransition.efficiency).toBe(-1);
    // All five attacks: (# - (/ =)) / total = (2 - 2) / 5.
    expect(p1.attack.n).toBe(5);
    expect(p1.attack.efficiency).toBe(0);
  });

  it('no touches: n 0 and efficiency null', () => {
    const empty = profile.rotations[1];
    expect(empty.reception).toEqual({ n: 0, efficiency: null, counts: { total: 0, hash: 0, plus: 0, exclamation: 0, minus: 0, slash: 0, equal: 0 } });
    expect(empty.attackSideOut.efficiency).toBeNull();
    expect(empty.blockPoints).toBe(0);
  });

  it('sums the rotations in teamSkills', () => {
    expect(profile.teamSkills.serve.n).toBe(5);
    expect(profile.teamSkills.serve.efficiency).toBeCloseTo(2 / 5, 12);
    expect(profile.teamSkills.blockPoints).toBe(3);
    expect(profile.teamSkills.reception.n).toBe(6);
  });
});

describe('top attacker', () => {
  // P1: a 10 attacks (6 #, 1 =, 3 -) -> 0.5; b 9 attacks all # -> 1.0; c 12 attacks (4 #, 2 /, 6 -) -> 1/6;
  // one attack with no player. 32 attacks of the team.
  const data = [
    rally(0, false, true, {
      actions: [
        ...actions('attack', '######=---', 'a', 'side_out'),
        ...actions('attack', '#########', 'b', 'transition'),
        ...actions('attack', '####//------', 'c'),
        ...actions('attack', '#'),
      ],
    }),
    // Another rotation: its attacks must not leak into P1.
    rally(1, false, true, { actions: actions('attack', '####################', 'b') }),
  ];

  it('is the attacker with the highest efficiency among those with the minimum of attacks', () => {
    const p1 = buildTeamProfile(data, NO_PLAYERS, params).rotations[0];
    expect(p1.attack.n).toBe(32);
    expect(p1.topAttacker).toEqual({ playerKey: 'a', attacks: 10, efficiency: 0.5, share: 10 / 32 });
  });

  it('respects the configured minimum', () => {
    const lower = createMatchupParams({ referenceCp: M, efficiency, minAttacks: 9 });
    expect(buildTeamProfile(data, NO_PLAYERS, lower).rotations[0].topAttacker).toEqual({ playerKey: 'b', attacks: 9, efficiency: 1, share: 9 / 32 });
    const higher = createMatchupParams({ referenceCp: M, efficiency, minAttacks: 13 });
    expect(buildTeamProfile(data, NO_PLAYERS, higher).rotations[0].topAttacker).toBeNull();
  });

  it('lists every attacker with a key, most attacks first', () => {
    const p1 = buildTeamProfile(data, NO_PLAYERS, params).rotations[0];
    expect(p1.attackers.map((attacker) => [attacker.playerKey, attacker.attacks])).toEqual([['c', 12], ['a', 10], ['b', 9]]);
    expect(p1.attackers[0].efficiency).toBeCloseTo(2 / 12, 12);
    expect(p1.attackers.reduce((sum, attacker) => sum + attacker.share, 0)).toBeCloseTo(31 / 32, 12);
  });

  it('same efficiency: the attacker with more attacks', () => {
    const tied = [rally(2, false, true, { actions: [...actions('attack', '#####-----', 'x'), ...actions('attack', '######------', 'y')] })];
    expect(buildTeamProfile(tied, NO_PLAYERS, params).rotations[2].topAttacker?.playerKey).toBe('y');
  });

  it('no top attacker in a rotation with no attacks', () => {
    expect(buildTeamProfile(data, NO_PLAYERS, params).rotations[4].topAttacker).toBeNull();
  });
});

describe('front rows and usual lineup', () => {
  // Positions 1..6. Front row = positions 2, 3, 4. The libero L plays in the back row.
  const base = ['1', '7', '11', '3', 'L', '6'];
  const withSub = ['1', '7', '11', '9', '5', '6']; // 9 in for 3 at position 4, no libero on court
  const players: MatchupPlayers = { L: player('L', 'libero') };

  const data = [
    rally(0, false, true, { lineup: base }),
    rally(0, false, false, { lineup: base }),
    rally(0, true, true, { lineup: withSub }),
    rally(0, true, false, { lineup: ['1', '7', null, '3', 'L', '6'] }), // unknown front row player: skipped
    rally(0, true, false), // no lineup: skipped
    rally(1, false, true, { lineup: ['6', '1', '7', '11', '3', 'L'] }),
  ];
  const profile = buildTeamProfile(data, players, params);

  it('gives the frequency of each recorded front row, most frequent first, keys sorted', () => {
    expect(profile.rotations[0].frontRows).toEqual([
      { playerKeys: ['11', '3', '7'], frequency: 66.7, rallies: 2 },
      { playerKeys: ['11', '7', '9'], frequency: 33.3, rallies: 1 },
    ]);
    expect(profile.rotations[1].frontRows).toEqual([{ playerKeys: ['1', '11', '7'], frequency: 100, rallies: 1 }]);
    expect(profile.rotations[2].frontRows).toEqual([]);
  });

  it('never counts the libero in a front row', () => {
    for (const rotation of profile.rotations) {
      for (const frontRow of rotation.frontRows) expect(frontRow.playerKeys).not.toContain('L');
    }
  });

  it('usual lineup: the most frequent lineup with six known positions, libero where the file records it', () => {
    expect(profile.rotations[0].usualLineup).toEqual({ slots: base, frequency: 66.7, rallies: 2 });
    expect(profile.rotations[1].usualLineup?.slots[5]).toBe('L');
    expect(profile.rotations[2].usualLineup).toBeNull();
  });

  it('falls back to a partly known lineup only when no full one exists', () => {
    const partial = ['1', null, '11', '3', null, '6'];
    const partly = buildTeamProfile([rally(4, false, true, { lineup: partial }), rally(4, true, true, { lineup: partial })], NO_PLAYERS, params);
    expect(partly.rotations[4].usualLineup).toEqual({ slots: partial, frequency: 100, rallies: 2 });
    expect(partly.rotations[4].frontRows).toEqual([]);
    expect(partly.hasLineupData).toBe(true);
  });

  it('takes the usual lineup among those with the most frequent front row, whatever the back row does', () => {
    // 100 rallies of P1. Front row 7-11-3 in 60 of them, over three back rows (two liberos, a back-row
    // substitute); front row 8-11-3 in 40, always with the same back row: the most frequent single lineup.
    const usualFront = (five: string, six: string) => ['1', '7', '11', '3', five, six];
    const otherFront = ['1', '8', '11', '3', '5', 'L'];
    const mixed = buildTeamProfile(
      [
        ...rallies(0, false, 20, 10, { lineup: usualFront('5', 'L') }),
        ...rallies(0, false, 20, 10, { lineup: usualFront('5', 'L2') }),
        ...rallies(0, true, 20, 10, { lineup: usualFront('15', 'L') }),
        ...rallies(0, true, 40, 20, { lineup: otherFront }),
      ],
      players,
      params,
    );
    const p1 = mixed.rotations[0];
    expect(p1.frontRows.map((frontRow) => [frontRow.playerKeys, frontRow.frequency])).toEqual([
      [['11', '3', '7'], 60],
      [['11', '3', '8'], 40],
    ]);
    // Same count for the three lineups of the usual front row: the lower key.
    expect(p1.usualLineup).toEqual({ slots: usualFront('15', 'L'), frequency: 20, rallies: 20 });
    expect(p1.usualLineup?.slots.slice(1, 4)).toEqual(['7', '11', '3']);
    // Served and received rallies apart: the same front row, each with its own back row.
    expect(p1.usualLineupServing).toEqual({ slots: usualFront('15', 'L'), frequency: 33.3, rallies: 20 });
    expect(p1.usualLineupReceiving).toEqual({ slots: usualFront('5', 'L'), frequency: 50, rallies: 20 });
  });

  it('the most frequent front row counts also when it is seen only in lineups with an unknown back-row player', () => {
    // 100 rallies of P1. Front row 7-11-3 in 60, always with position 6 unknown; front row 8-11-3 in 40, six known.
    const partlyKnown = ['1', '7', '11', '3', '5', null];
    const otherFront = ['1', '8', '11', '3', '5', 'L'];
    const p1 = buildTeamProfile(
      [
        ...rallies(0, false, 30, 15, { lineup: partlyKnown }),
        ...rallies(0, true, 30, 15, { lineup: partlyKnown }),
        ...rallies(0, false, 20, 10, { lineup: otherFront }),
        ...rallies(0, true, 20, 10, { lineup: otherFront }),
      ],
      players,
      params,
    ).rotations[0];
    expect(p1.frontRows).toEqual([
      { playerKeys: ['11', '3', '7'], frequency: 60, rallies: 60 },
      { playerKeys: ['11', '3', '8'], frequency: 40, rallies: 40 },
    ]);
    // The six with the usual front row, unknown place included: 60 of the 100 rallies with a lineup.
    expect(p1.usualLineup).toEqual({ slots: partlyKnown, frequency: 60, rallies: 60 });
    expect(p1.usualLineupServing).toEqual({ slots: partlyKnown, frequency: 60, rallies: 60 });
    expect(p1.usualLineupReceiving).toEqual({ slots: partlyKnown, frequency: 60, rallies: 60 });
  });

  it('a fully known six with the usual front row is preferred to a more frequent partly known one', () => {
    // Front row 7-11-3 in 60 rallies: 55 with position 6 unknown, 5 received with the second libero there.
    const partlyKnown = ['1', '7', '11', '3', '5', null];
    const fullyKnown = ['1', '7', '11', '3', '5', 'L2'];
    const otherFront = ['1', '8', '11', '3', '5', 'L'];
    const p1 = buildTeamProfile(
      [
        ...rallies(0, true, 55, 20, { lineup: partlyKnown }),
        ...rallies(0, false, 5, 3, { lineup: fullyKnown }),
        ...rallies(0, true, 40, 20, { lineup: otherFront }),
      ],
      players,
      params,
    ).rotations[0];
    expect(p1.frontRows.map((frontRow) => [frontRow.playerKeys, frontRow.rallies])).toEqual([[['11', '3', '7'], 60], [['11', '3', '8'], 40]]);
    // 5 of the 45 rallies with six known positions.
    expect(p1.usualLineup).toEqual({ slots: fullyKnown, frequency: 11.1, rallies: 5 });
    // The served rallies have no full six with the usual front row: the usual lineup of the rotation, not the other front row.
    expect(p1.usualLineupServing).toEqual(p1.usualLineup);
    expect(p1.usualLineupReceiving).toEqual({ slots: fullyKnown, frequency: 100, rallies: 5 });
  });

  it('among partly known lineups, the one with the usual front row wins over a more frequent one with no front row known', () => {
    const frontKnown = ['1', '7', '11', '3', null, '6'];
    const frontUnknown = ['1', null, '11', '3', 'L', '6'];
    const p3 = buildTeamProfile(
      [...rallies(4, false, 3, 2, { lineup: frontKnown }), ...rallies(4, true, 5, 2, { lineup: frontUnknown })],
      players,
      params,
    ).rotations[4];
    expect(p3.frontRows).toEqual([{ playerKeys: ['11', '3', '7'], frequency: 100, rallies: 3 }]);
    // 3 of the 8 rallies with a lineup.
    expect(p3.usualLineup).toEqual({ slots: frontKnown, frequency: 37.5, rallies: 3 });
    // No front row known anywhere: the most frequent partly known lineup.
    const none = buildTeamProfile(
      [...rallies(4, false, 3, 2, { lineup: ['1', '7', null, '3', '5', '6'] }), ...rallies(4, true, 5, 2, { lineup: frontUnknown })],
      players,
      params,
    ).rotations[4];
    expect(none.frontRows).toEqual([]);
    expect(none.usualLineup).toEqual({ slots: frontUnknown, frequency: 62.5, rallies: 5 });
  });

  it('keeps a usual lineup for the served and for the received rallies: the libero is in only when the team receives', () => {
    // P5: the middle 6 serves, so the libero is off court in the 11 served rallies and in position 1 in the 9 received.
    const serving = ['6', '9', '7', '3', '1', '11'];
    const receiving = ['L', '9', '7', '3', '1', '11'];
    const p5 = buildTeamProfile(
      [...rallies(2, true, 11, 5, { lineup: serving }), ...rallies(2, false, 9, 5, { lineup: receiving })],
      players,
      params,
    ).rotations[2];
    expect(p5.usualLineup).toEqual({ slots: serving, frequency: 55, rallies: 11 });
    expect(p5.usualLineupServing).toEqual({ slots: serving, frequency: 100, rallies: 11 });
    expect(p5.usualLineupReceiving).toEqual({ slots: receiving, frequency: 100, rallies: 9 });
  });

  it('a side with no lineup of its own falls back to the usual lineup of the rotation', () => {
    expect(profile.rotations[1].usualLineupServing).toEqual(profile.rotations[1].usualLineup);
    expect(profile.rotations[1].usualLineupReceiving?.slots[5]).toBe('L');
    expect(profile.rotations[2].usualLineupServing).toBeNull();
    expect(profile.rotations[2].usualLineupReceiving).toBeNull();
    // Received rallies only with another front row: the usual front row of the rotation wins, from the served ones.
    const split = buildTeamProfile(
      [...rallies(3, true, 6, 3, { lineup: base }), ...rallies(3, false, 4, 2, { lineup: withSub })],
      players,
      params,
    ).rotations[3];
    expect(split.usualLineupReceiving).toEqual(split.usualLineup);
    expect(split.usualLineup?.slots).toEqual(base);
  });

  it('a lineup of unknown players only is no lineup', () => {
    const unknown = buildTeamProfile([rally(0, false, true, { lineup: [null, null, null, null, null, null] })], NO_PLAYERS, params);
    expect(unknown.rotations[0].usualLineup).toBeNull();
    expect(unknown.hasLineupData).toBe(false);
    expect(unknown.hasPlayerData).toBe(false);
  });
});

describe('server', () => {
  const players: MatchupPlayers = { L: player('L', 'libero'), s1: player('s1', 'middle'), s2: player('s2', 'outside') };
  const serving = (zoneOne: string) => [zoneOne, 'p2', 'p3', 'p4', 'p5', 'p6'];

  const data = [
    rally(0, true, true, { lineup: serving('s1'), actions: actions('serve', '#', 's1') }),
    rally(0, true, false, { lineup: serving('s1'), actions: actions('serve', '-', 's1') }),
    rally(0, true, false, { lineup: serving('s1'), actions: actions('serve', '=', 's1') }),
    rally(0, true, true, { lineup: serving('s2'), actions: actions('serve', '#', 's2') }),
    // Receiving in the same rotation the libero stands in zone 1 for the middle.
    ...rallies(0, false, 6, 3, { lineup: serving('L') }),
  ];

  it('is the most frequent zone-1 player of the rallies the team serves', () => {
    const server = buildTeamProfile(data, players, params).rotations[0].server;
    expect(server).toEqual({ playerKey: 's1', serves: 3, efficiency: null, meetsMinimum: false });
  });

  it('gives the efficiency only from the minimum number of serves', () => {
    const lower = createMatchupParams({ referenceCp: M, efficiency, minServes: 3 });
    const server = buildTeamProfile(data, players, lower).rotations[0].server;
    expect(server?.meetsMinimum).toBe(true);
    // Serve efficiency (# + ! /) / total: one of three.
    expect(server?.efficiency).toBeCloseTo(1 / 3, 12);
  });

  it('counts only the serves of the rotation', () => {
    const other = [...data, rally(1, true, true, { lineup: serving('p9'), actions: actions('serve', '#####', 's1') })];
    expect(buildTeamProfile(other, players, params).rotations[0].server?.serves).toBe(3);
  });

  it('falls back to zone 1 of any rally of the rotation, never a libero', () => {
    const onlyReceiving = [...rallies(2, false, 3, 1, { lineup: serving('s2') }), ...rallies(2, false, 5, 1, { lineup: serving('L') })];
    expect(buildTeamProfile(onlyReceiving, players, params).rotations[2].server).toEqual({
      playerKey: 's2',
      serves: 0,
      efficiency: null,
      meetsMinimum: false,
    });
    const onlyLibero = rallies(2, false, 5, 1, { lineup: serving('L') });
    expect(buildTeamProfile(onlyLibero, players, params).rotations[2].server).toBeNull();
  });

  it('without lineups reads who is recorded serving', () => {
    const noLineup = [
      rally(5, true, true, { actions: actions('serve', '#', 's2') }),
      rally(5, true, true, { actions: actions('serve', '+', 's2') }),
      rally(5, true, false, { actions: actions('serve', '=', 's1') }),
    ];
    const lower = createMatchupParams({ referenceCp: M, efficiency, minServes: 2 });
    const profile = buildTeamProfile(noLineup, players, lower);
    expect(profile.rotations[5].server).toEqual({ playerKey: 's2', serves: 2, efficiency: 1, meetsMinimum: true });
    expect(profile.hasPlayerData).toBe(true);
    expect(profile.hasLineupData).toBe(false);
  });

  it('is null in a rotation with no rallies', () => {
    expect(buildTeamProfile(data, players, params).rotations[3].server).toBeNull();
  });
});

describe('weakReceptionRotations', () => {
  // Ten received rallies per rotation: side-outs won and positive receptions (# or +) of ten.
  const sideOuts = [7, 3, 5, 6, 8, 9];
  const positive = [6, 2, 9, 3, 8, 5];
  const build = (skipReceptionOf: number | null) =>
    buildTeamProfile(
      sideOuts.flatMap((wins, index) => {
        const rotation = index as RotationIndex;
        const list = rallies(rotation, false, 10, wins);
        if (index === skipReceptionOf) return list;
        return list.map((entry, n) => ({ ...entry, actions: actions('receive', n < positive[index] ? '#' : '-') }));
      }),
      NO_PLAYERS,
      params,
    );

  it('orders by the mean rank of reception efficiency and adjusted CP, ties broken by CP', () => {
    // CP ranks (1 = lowest): r1 1, r2 2, r3 3, r0 4, r4 5, r5 6.
    // Reception ranks:       r1 1, r3 2, r5 3, r0 4, r4 5, r2 6.
    // Scores: r1 1, r3 2.5, r0 4, r2 4, r5 4.5, r4 5 -> r2 before r0 for the lower CP.
    const profile = build(null);
    const weak = weakReceptionRotations(profile, params);
    expect(weak.map((entry) => entry.rotation)).toEqual([1, 3, 2, 0, 5, 4]);
    expect(weak.map((entry) => entry.score)).toEqual([1, 2.5, 4, 4, 4.5, 5]);
    expect(weak[0].receptionEfficiency).toBeCloseTo(0.2, 12);
    expect(weak[0].receptions).toBe(10);
    expect(weak[0].cp).toBe(profile.rotations[1].cp);
    expect(weak[0].reliability).toBe('medium');
  });

  it('a rotation with no reception data ranks by CP only', () => {
    // r5 has no receptions. Reception ranks among the others: r1 1, r3 2, r0 3, r4 4, r2 5.
    // Scores: r1 1, r3 2.5, r0 3.5, r2 3.5, r4 4.5, r5 6 (its CP rank).
    const weak = weakReceptionRotations(build(5), params);
    expect(weak.map((entry) => entry.rotation)).toEqual([1, 3, 2, 0, 4, 5]);
    expect(weak[5].receptionEfficiency).toBeNull();
    expect(weak[5].receptions).toBe(0);
    expect(weak[5].score).toBe(6);
  });

  it('with no reception recorded at all it is the CP order', () => {
    const profile = buildTeamProfile(
      sideOuts.flatMap((wins, index) => rallies(index as RotationIndex, false, 10, wins)),
      NO_PLAYERS,
      params,
    );
    expect(weakReceptionRotations(profile, params).map((entry) => entry.rotation)).toEqual([1, 2, 3, 0, 4, 5]);
  });

  it('a rotation that never received is listed last, never among the weak ones', () => {
    // P6 (index 1) receives badly and sides out 2 times out of 10; P5, P3 and P2 do better; P1 and P4 never received.
    const received: Array<[RotationIndex, number, number]> = [[1, 2, 0], [2, 7, 5], [4, 7, 6], [5, 8, 8]];
    const profile = buildTeamProfile(
      received.flatMap(([rotation, wins, good]) =>
        rallies(rotation, false, 10, wins).map((entry, n) => ({ ...entry, actions: actions('receive', n < good ? '#' : '-') }))),
      NO_PLAYERS,
      params,
    );
    // The two rotations with no rally have the team average as their rate: a middle value, by construction.
    expect(profile.rotations[0].cp).toBeCloseTo(profile.cpAverage, 12);
    expect(profile.rotations[0].cp).toBeGreaterThan(profile.rotations[1].cp);
    expect(profile.rotations[0].cp).toBeLessThan(profile.rotations[5].cp);
    const weak = weakReceptionRotations(profile, params);
    // CP ranks among the four that received: r1 1, r2 and r4 2.5, r5 4. Reception ranks: r1 1, r2 2, r4 3, r5 4.
    expect(weak.map((entry) => [entry.rotation, entry.cpRallies, entry.score])).toEqual([
      [1, 10, 1],
      [2, 10, 2.25],
      [4, 10, 2.75],
      [5, 10, 4],
      [0, 0, 5],
      [3, 0, 5],
    ]);
    expect(weak[4].receptionEfficiency).toBeNull();
    expect(weak[4].reliability).toBe('low');
  });

  it('always returns the six rotations, also with no rallies', () => {
    const weak = weakReceptionRotations(buildTeamProfile([], NO_PLAYERS, params), params);
    expect(weak.map((entry) => entry.rotation)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(new Set(weak.map((entry) => entry.score)).size).toBe(1);
    expect(weak.every((entry) => entry.cpRallies === 0)).toBe(true);
  });
});

describe('referenceCpOf', () => {
  it('pools the side-out rate over several lists', () => {
    const first = [...rallies(0, false, 10, 7), ...rallies(0, true, 10, 9)];
    const second = [...rallies(3, false, 30, 15)];
    expect(referenceCpOf(first)).toBeCloseTo(0.7, 12);
    expect(referenceCpOf(first, second)).toBeCloseTo(22 / 40, 12);
  });

  it('is null with no received rally', () => {
    expect(referenceCpOf()).toBeNull();
    expect(referenceCpOf([], [])).toBeNull();
    expect(referenceCpOf(rallies(0, true, 5, 2))).toBeNull();
  });
});

describe('a team with no player data', () => {
  const data = [
    rally(0, false, true, { actions: [...actions('receive', '#'), ...actions('attack', '#', undefined, 'side_out')] }),
    rally(0, true, false, { actions: [...actions('serve', '-'), action('attack', '=', '', 'transition')] }),
    ...rallies(0, false, 12, 6, { actions: actions('attack', '#') }),
  ];
  const profile = buildTeamProfile(data, NO_PLAYERS, createMatchupParams({ referenceCp: M, efficiency, minAttacks: 1, minServes: 1 }));

  it('has no per-player output and invents none', () => {
    expect(profile.hasPlayerData).toBe(false);
    expect(profile.hasLineupData).toBe(false);
    for (const rotation of profile.rotations) {
      expect(rotation.topAttacker).toBeNull();
      expect(rotation.attackers).toEqual([]);
      expect(rotation.frontRows).toEqual([]);
      expect(rotation.usualLineup).toBeNull();
      expect(rotation.server).toBeNull();
    }
  });

  it('still has the rates and the team indicators', () => {
    const p1 = profile.rotations[0];
    expect(p1.cpRallies).toBe(13);
    expect(p1.cpRaw).toBeCloseTo(7 / 13, 12);
    expect(p1.reception.efficiency).toBe(1);
    expect(p1.attack.n).toBe(14);
    expect(p1.attackSideOut.n).toBe(1);
    expect(p1.attackTransition.n).toBe(1);
    expect(p1.serve.efficiency).toBe(0);
  });

  it('keeps the players it was given', () => {
    const players: MatchupPlayers = { a: player('a', 'setter') };
    expect(buildTeamProfile([], players, params).players).toBe(players);
  });
});
