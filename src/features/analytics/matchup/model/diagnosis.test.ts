// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { makeIndicators } from '../../../scouting/model/indicators';
import type { SkillStats } from '../../../scouting/model/match-stats';
import { evaluateStarts, type Constraint, type StartEvaluation } from './constraints';
import {
  DEFAULT_MIN_DELTA_POINTS,
  DIAGNOSIS_MESSAGE_KEYS,
  buildRecommendation,
  buildTeamDiagnosis,
  dangerousServersOf,
  diagnosisMessageParamNames,
  proposeAvoidConstraints,
  sufferingReceptionRotationsOf,
  type Recommendation,
} from './diagnosis';
import type { MatchupPhase } from './incastro';
import { buildTeamProfile, type TeamProfile } from './profile';
import {
  ROTATION_INDEXES,
  ROTATION_SETTER_POSITIONS,
  createMatchupParams,
  type CourtPos,
  type EfficiencyFns,
  type EvaluationSymbol,
  type MatchupAction,
  type MatchupMessage,
  type MatchupParams,
  type MatchupPlayers,
  type RoleGroup,
  type RotationIndex,
  type SkillCounts,
  type TeamRally,
} from './types';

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
// Default parameters (k = 10): what the app uses for a history of matches.
const params: MatchupParams = createMatchupParams({ referenceCp: M, efficiency });
// k = 0: the rates of the rotations are exactly the ones written in the fixtures.
const exact: MatchupParams = createMatchupParams({ referenceCp: M, efficiency, shrinkageK: 0 });

// A 5-1 team. Court positions 1..6 when the setter is in 1 (rotation index 0): setter, outside,
// middle, opposite, outside, middle. In rotation index r position p holds the player who started in p + r.
const BASE_ORDER = ['S', 'OH1', 'MB2', 'OPP', 'OH2', 'MB1'] as const;
type Tag = (typeof BASE_ORDER)[number];
const ROLE_OF: Record<Tag, RoleGroup> = { S: 'setter', OH1: 'outside', MB2: 'middle', OPP: 'opposite', OH2: 'outside', MB1: 'middle' };
const JERSEY_OF: Record<Tag, string> = { S: '1', OH1: '7', MB2: '12', OPP: '9', OH2: '11', MB1: '5' };
const tagAt = (rotation: RotationIndex, position: CourtPos): Tag => BASE_ORDER[(position - 1 + rotation) % 6];
const lineupOf = (prefix: string, rotation: RotationIndex): string[] =>
  ([1, 2, 3, 4, 5, 6] as CourtPos[]).map((position) => `${prefix}${tagAt(rotation, position)}`);
/** The server of a rotation: the player in position 1. */
const serverOf = (prefix: string, rotation: RotationIndex): string => lineupOf(prefix, rotation)[0];

function playersOf(prefix: string): MatchupPlayers {
  const players: Record<string, MatchupPlayers[string]> = {};
  for (const tag of BASE_ORDER) players[`${prefix}${tag}`] = { key: `${prefix}${tag}`, jersey: JERSEY_OF[tag], role: ROLE_OF[tag] };
  return players;
}

/** Wins and rallies of one side of a rotation. */
type Tally = readonly [wins: number, rallies: number];

interface TeamSpec {
  prefix: string;
  /** Received rallies of each rotation as [side-outs won, rallies]; a rate (0..1) means that share of `rallies`. */
  cp?: ReadonlyArray<Tally | number>;
  /** Served rallies of each rotation as [break points won, rallies]. */
  bp?: ReadonlyArray<Tally | number>;
  /** Rallies of each side of each rotation when cp / bp give a rate (default 20). */
  rallies?: number;
  /** False: a team not scouted by player (no lineup, no player keys). */
  byPlayer?: boolean;
  /** False: rallies with no recorded touch at all. */
  touches?: boolean;
  /** Evaluations of the receptions / serves of a rotation, repeated over its rallies (default "#-"). */
  reception?: (rotation: RotationIndex) => string;
  serve?: (rotation: RotationIndex) => string;
  /** Attacks of a rotation: player tag and one evaluation for each attack. */
  attacks?: (rotation: RotationIndex) => Array<{ tag: Tag; evaluations: string }>;
}

function tallyOf(value: Tally | number | undefined, rallies: number, fallback: number): Tally {
  if (Array.isArray(value)) return value as Tally;
  return [Math.round(((value as number | undefined) ?? fallback) * rallies), rallies];
}

function teamRallies(spec: TeamSpec): TeamRally[] {
  const rallies: TeamRally[] = [];
  const count = spec.rallies ?? 20;
  const byPlayer = spec.byPlayer ?? true;
  let rallyNumber = 0;
  for (const rotation of ROTATION_INDEXES) {
    const lineup = byPlayer ? lineupOf(spec.prefix, rotation) : undefined;
    const attacks: MatchupAction[] = (spec.attacks?.(rotation) ?? []).flatMap((entry) =>
      [...entry.evaluations].map((evaluation): MatchupAction => ({
        skill: 'attack',
        playerKey: byPlayer ? `${spec.prefix}${entry.tag}` : undefined,
        evaluation: evaluation as EvaluationSymbol,
        attackPhase: 'side_out',
      })));
    for (const serving of [false, true]) {
      const [wins, total] = tallyOf(serving ? spec.bp?.[rotation] : spec.cp?.[rotation], count, serving ? 1 - M : M);
      const pattern = (serving ? spec.serve?.(rotation) : spec.reception?.(rotation)) ?? '#-';
      for (let index = 0; index < total; index += 1) {
        rallyNumber += 1;
        const actions: MatchupAction[] = spec.touches === false ? [] : [{
          skill: serving ? 'serve' : 'receive',
          playerKey: serving && lineup ? lineup[0] : undefined,
          evaluation: pattern[index % pattern.length] as EvaluationSymbol,
        }];
        // Every attack of the rotation is hung on its first received rally.
        if (!serving && index === 0 && spec.touches !== false) actions.push(...attacks);
        rallies.push({ matchId: 'm1', setNumber: 1, rallyNumber, rotation, serving, won: index < wins, lineup, actions });
      }
    }
  }
  return rallies;
}

function team(spec: TeamSpec, teamParams: MatchupParams = params): TeamProfile {
  return buildTeamProfile(teamRallies(spec), spec.byPlayer === false ? {} : playersOf(spec.prefix), teamParams);
}

const keysOf = (messages: readonly MatchupMessage[]): string[] => messages.map((message) => message.key);
const find = (messages: readonly MatchupMessage[], key: string): MatchupMessage | undefined => messages.find((message) => message.key === key);
const P = (rotation: RotationIndex): CourtPos => ROTATION_SETTER_POSITIONS[rotation];

function starts(
  A: TeamProfile,
  B: TeamProfile,
  options: { rb0?: RotationIndex; aServesFirst?: boolean; constraints?: Constraint[]; params?: MatchupParams } = {},
): StartEvaluation[] {
  return evaluateStarts({
    A,
    B,
    rb0: options.rb0 ?? 0,
    aServesFirst: options.aServesFirst ?? false,
    constraints: options.constraints ?? [],
    params: options.params ?? exact,
  });
}

function recommend(
  A: TeamProfile,
  B: TeamProfile,
  options: Parameters<typeof starts>[2] & { significance?: { minDeltaPoints?: number; minRallies?: number } } = {},
): { evaluations: StartEvaluation[]; result: Recommendation } {
  const evaluations = starts(A, B, options);
  return {
    evaluations,
    result: buildRecommendation({ evaluations, params: options.params ?? exact, significance: options.significance, profileA: A, profileB: B }),
  };
}

/** Every message is in the catalogue, with exactly the params the catalogue lists. */
function expectCatalogued(messages: readonly MatchupMessage[]): void {
  for (const message of messages) {
    const names = diagnosisMessageParamNames(message.key);
    expect(names, message.key).not.toBeNull();
    expect(Object.keys(message.params).sort(), message.key).toEqual([...(names ?? [])].sort());
    for (const value of Object.values(message.params)) {
      expect(['string', 'number']).toContain(typeof value);
      if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
    }
  }
}

describe('catalogue of the diagnosis messages', () => {
  it('lists keys under matchup.diagnosis with distinct param names, and no key is a prefix of another', () => {
    const keys = Object.keys(DIAGNOSIS_MESSAGE_KEYS);
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) {
      expect(key.startsWith('matchup.diagnosis.')).toBe(true);
      const names = diagnosisMessageParamNames(key) ?? [];
      expect(names.length).toBeGreaterThan(0);
      expect(new Set(names).size).toBe(names.length);
      // A translation file nests the keys: a key cannot also be the parent of another one.
      expect(keys.some((other) => other.startsWith(`${key}.`))).toBe(false);
    }
    expect(keys).toContain('matchup.diagnosis.notSignificant');
    expect(diagnosisMessageParamNames('matchup.phase.cp.above')).toBeNull();
    expect(diagnosisMessageParamNames('toString')).toBeNull();
  });
});

// Team B of the examples, with the default shrinkage (k = 10):
//  - P3 (index 4) sides out 8 times out of 21 (38.1%) and receives badly; the other rotations 13 out of 20;
//  - P1 (index 0) wins 12 serving rallies out of 20 (60%), the others 8 out of 20; its server (the setter) never misses;
//  - in P4 (index 3) the outside #7 attacks 12 balls out of 16 with 10 points, one attack kept in play, one error.
const B_SPEC: TeamSpec = {
  prefix: 'b',
  cp: [[13, 20], [13, 20], [13, 20], [13, 20], [8, 21], [13, 20]],
  bp: [[12, 20], [8, 20], [8, 20], [8, 20], [8, 20], [8, 20]],
  reception: (rotation) => (rotation === 4 ? '-' : '#-'),
  serve: (rotation) => (rotation === 0 ? '#+' : '#-'),
  attacks: (rotation) => (rotation === 3 ? [{ tag: 'OH1', evaluations: '##########-=' }, { tag: 'OPP', evaluations: '##--' }] : []),
};

describe('buildTeamDiagnosis', () => {
  const B = team(B_SPEC);
  const diagnosis = buildTeamDiagnosis('B', B, params);

  it('writes the weak rotation with its raw side-out rate and its sample', () => {
    // Raw 8 / 21 = 38.1%; the adjusted rate (8 + 10 * 0.603) / 31 = 45.3% is what makes the label weak.
    expect(B.rotations[4].cp).toBeCloseTo((8 + 10 * (73 / 121)) / 31, 12);
    expect(diagnosis.weaknesses).toEqual([
      { key: 'matchup.diagnosis.weakRotationCp', tone: 'con', params: { team: 'B', setterPosition: 3, cp: 38.1, teamCp: 60.3, rallies: 21 } },
    ]);
  });

  it('writes the strong rotation with its raw break-point rate, then the strong point in attack', () => {
    expect(diagnosis.strengths).toEqual([
      { key: 'matchup.diagnosis.strongRotationBp', tone: 'pro', params: { team: 'B', setterPosition: 1, bp: 60, teamBp: 43.3, rallies: 20 } },
      {
        key: 'matchup.diagnosis.topAttacker',
        tone: 'pro',
        params: { team: 'B', setterPosition: 4, attackerKey: 'bOH1', attackerJersey: '7', efficiency: 75, share: 75, attacks: 12 },
      },
    ]);
  });

  it('names the most dangerous server with his rotation and the efficiency of the real formula', () => {
    // Serve efficiency (ov1): 20 winning serves out of 20 for the setter; the team (20 + 50) / 120 = 58.3%.
    expect(diagnosis.dangerousServers).toEqual([
      {
        key: 'matchup.diagnosis.dangerousServer',
        tone: 'pro',
        params: { team: 'B', setterPosition: 1, serverKey: 'bS', serverJersey: '1', efficiency: 100, teamEfficiency: 58.3, serves: 20 },
      },
    ]);
    expect(B.rotations[0].server?.playerKey).toBe(serverOf('b', 0));
  });

  it('names the rotation that suffers in reception, with CP and reception efficiency', () => {
    // Reception efficiency (ov1): 0 out of 21 in P3; the team 50 / 121 = 41.3%.
    expect(diagnosis.weakReception).toEqual([
      {
        key: 'matchup.diagnosis.weakReceptionRotationEfficiency',
        tone: 'con',
        params: {
          team: 'B', setterPosition: 3, cp: 38.1, teamCp: 60.3, rallies: 21, rank: 1,
          receptionEfficiency: 0, teamReceptionEfficiency: 41.3, receptions: 21,
        },
      },
    ]);
    expect(diagnosis.reliableEnough).toBe(true);
  });

  it('uses only catalogued keys and params, and the team given', () => {
    const all = [...diagnosis.strengths, ...diagnosis.weaknesses, ...diagnosis.dangerousServers, ...diagnosis.weakReception];
    expectCatalogued(all);
    expect(all.every((message) => message.params.team === 'B')).toBe(true);
    const asA = buildTeamDiagnosis('A', B, params);
    expect(asA.weaknesses[0].params.team).toBe('A');
    expect(buildTeamDiagnosis('B', B, params)).toEqual(diagnosis);
  });

  it('orders the rotations by their distance from the team average, then in rotation order', () => {
    // P3 (index 4) is farther from the team than P6 (index 1), although it comes later in rotation order.
    const A = team({ prefix: 'a', cp: [[24, 40], [9, 20], [24, 40], [24, 40], [6, 20], [24, 40]] });
    const result = buildTeamDiagnosis('A', A, params);
    expect(result.weaknesses.map((message) => [message.key, message.params.setterPosition, message.params.cp])).toEqual([
      ['matchup.diagnosis.weakRotationCp', 3, 30],
      ['matchup.diagnosis.weakRotationCp', 6, 45],
    ]);
    expect(result.weakReception.map((message) => [message.params.setterPosition, message.params.rank])).toEqual([[3, 1], [6, 2]]);
    expect(result.strengths).toEqual([]);
    // Same distance: rotation order. Two rotations with the same numbers, P5 (index 2) before P2 (index 5).
    // They pull the whole team under the reference (54% against 60%): the team sentence comes first.
    const twins = team({ prefix: 'a', cp: [[24, 40], [24, 40], [6, 20], [24, 40], [24, 40], [6, 20]] });
    expect(buildTeamDiagnosis('A', twins, params).weaknesses.map((message) => [message.key, message.params.setterPosition ?? null])).toEqual([
      ['matchup.diagnosis.teamCpBelow', null],
      ['matchup.diagnosis.weakRotationCp', 5],
      ['matchup.diagnosis.weakRotationCp', 2],
    ]);
    expect(buildTeamDiagnosis('A', A, params, { maxWeakReception: 1 }).weakReception).toHaveLength(1);
  });

  it('compares the team with the reference of the context: CP against m, BP against 1 - m', () => {
    const strongWeak = team({ prefix: 'a', cp: [0.75, 0.75, 0.75, 0.75, 0.75, 0.75], bp: [0.25, 0.25, 0.25, 0.25, 0.25, 0.25] });
    const result = buildTeamDiagnosis('A', strongWeak, params);
    expect(result.strengths).toEqual([
      { key: 'matchup.diagnosis.teamCpAbove', tone: 'pro', params: { team: 'A', cp: 75, reference: 60, rallies: 120 } },
    ]);
    expect(result.weaknesses).toEqual([
      { key: 'matchup.diagnosis.teamBpBelow', tone: 'con', params: { team: 'A', bp: 25, reference: 40, rallies: 120 } },
    ]);
    const weakStrong = team({ prefix: 'a', cp: [0.45, 0.45, 0.45, 0.45, 0.45, 0.45], bp: [0.55, 0.55, 0.55, 0.55, 0.55, 0.55] });
    expect(keysOf(buildTeamDiagnosis('A', weakStrong, params).strengths)).toEqual(['matchup.diagnosis.teamBpAbove']);
    expect(keysOf(buildTeamDiagnosis('A', weakStrong, params).weaknesses)).toEqual(['matchup.diagnosis.teamCpBelow']);
    // An average team has nothing to say.
    const average = buildTeamDiagnosis('A', team({ prefix: 'a' }), params);
    expect(average).toEqual({ strengths: [], weaknesses: [], dangerousServers: [], weakReception: [], reliableEnough: true });
  });

  it('says nothing about the team as a whole under six times the minimum rallies of a label', () => {
    // 30 side-outs out of 36 received rallies (83.3% against a reference of 60%): the sample is just enough.
    const enough = team({ prefix: 'a', cp: [[5, 6], [5, 6], [5, 6], [5, 6], [5, 6], [5, 6]] });
    expect(buildTeamDiagnosis('A', enough, params).strengths).toEqual([
      { key: 'matchup.diagnosis.teamCpAbove', tone: 'pro', params: { team: 'A', cp: 83.3, reference: 60, rallies: 36 } },
    ]);
    // One rally less (29 out of 35, 82.9%): no sentence, whatever the distance from the reference.
    const short = team({ prefix: 'a', cp: [[5, 6], [5, 6], [5, 6], [5, 6], [5, 6], [4, 5]] });
    expect(short.teamCp).toBeCloseTo(29 / 35, 12);
    expect(buildTeamDiagnosis('A', short, params).strengths).toEqual([]);
    // The same on the serving side: 36 served rallies against 35.
    const servingEnough = team({ prefix: 'a', bp: [[1, 6], [1, 6], [1, 6], [1, 6], [1, 6], [1, 6]] });
    expect(keysOf(buildTeamDiagnosis('A', servingEnough, params).weaknesses)).toEqual(['matchup.diagnosis.teamBpBelow']);
    const servingShort = team({ prefix: 'a', bp: [[1, 6], [1, 6], [1, 6], [1, 6], [1, 6], [1, 5]] });
    expect(buildTeamDiagnosis('A', servingShort, params).weaknesses).toEqual([]);
  });

  it('lists the servers above their team, best first, and marks the ones above by the threshold', () => {
    // P1: 20 / 20. P4: 13 / 20 = 65%, above the team (73 / 120 = 60.8%) by less than the threshold. The others 50%.
    const servers = team({ prefix: 'b', serve: (rotation) => (rotation === 0 ? '#+' : rotation === 3 ? '#############-------' : '#-') });
    expect(dangerousServersOf(servers, params).map((server) => [server.rotation, server.playerKey, server.label, server.serves])).toEqual([
      [0, 'bS', 'strong', 20],
      [3, 'bOPP', 'neutral', 20],
    ]);
    const result = buildTeamDiagnosis('B', servers, params);
    expect(result.dangerousServers.map((message) => [message.params.serverKey, message.params.setterPosition, message.params.efficiency, message.tone])).toEqual([
      ['bS', 1, 100, 'pro'],
      ['bOPP', 4, 65, 'info'],
    ]);
    expect(buildTeamDiagnosis('B', servers, params, { maxDangerousServers: 1 }).dangerousServers).toHaveLength(1);
  });
});

describe('buildTeamDiagnosis: missing data', () => {
  it('a team not scouted by player has no server and no attacker sentence, the rotations stay', () => {
    const anonymous = team({ ...B_SPEC, byPlayer: false });
    expect(anonymous.hasPlayerData).toBe(false);
    const result = buildTeamDiagnosis('B', anonymous, params);
    expect(result.dangerousServers).toEqual([]);
    expect(keysOf(result.strengths)).toEqual(['matchup.diagnosis.strongRotationBp']);
    expect(keysOf(result.weaknesses)).toEqual(['matchup.diagnosis.weakRotationCp']);
    expect(keysOf(result.weakReception)).toEqual(['matchup.diagnosis.weakReceptionRotationEfficiency']);
    expect(dangerousServersOf(anonymous, params)).toEqual([]);
  });

  it('with no recorded touch the weak reception sentence carries the side-out rate alone', () => {
    const pointsOnly = team({ ...B_SPEC, touches: false });
    const result = buildTeamDiagnosis('B', pointsOnly, params);
    expect(result.weakReception).toEqual([
      { key: 'matchup.diagnosis.weakReceptionRotation', tone: 'con', params: { team: 'B', setterPosition: 3, cp: 38.1, teamCp: 60.3, rallies: 21, rank: 1 } },
    ]);
    // The server is known from the lineup, but has no recorded serve: no efficiency, no sentence.
    expect(pointsOnly.rotations[0].server?.playerKey).toBe('bS');
    expect(result.dangerousServers).toEqual([]);
    expect(keysOf(result.strengths)).toEqual(['matchup.diagnosis.strongRotationBp']);
    expectCatalogued(result.weakReception);
  });

  it('under the minimum serves and the minimum attacks nobody is named', () => {
    const few = team({ ...B_SPEC, cp: undefined, bp: undefined, rallies: 7, attacks: () => [{ tag: 'OH1', evaluations: '#########' }] });
    const result = buildTeamDiagnosis('B', few, params);
    expect(few.rotations[0].server?.serves).toBe(7);
    expect(result.dangerousServers).toEqual([]);
    expect(keysOf(result.strengths)).not.toContain('matchup.diagnosis.topAttacker');
  });

  it('small samples give no sentence and are flagged as not reliable enough', () => {
    // Three rallies for each side of each rotation: P3 never sides out, but the label stays neutral, and the
    // 18 serving rallies of the team (33.3% won against a reference of 40%) are too few for a team sentence.
    const small = team({ prefix: 'b', rallies: 3, cp: [[2, 3], [2, 3], [2, 3], [2, 3], [0, 3], [2, 3]] });
    expect(small.rotations[4].cpRaw).toBe(0);
    expect(small.teamBp).toBeCloseTo(1 / 3, 12);
    expect(buildTeamDiagnosis('B', small, params)).toEqual({
      strengths: [], weaknesses: [], dangerousServers: [], weakReception: [], reliableEnough: false,
    });
    expect(sufferingReceptionRotationsOf(small, params)).toEqual([]);
    const empty = buildTeamProfile([], {}, params);
    expect(buildTeamDiagnosis('A', empty, params)).toEqual({
      strengths: [], weaknesses: [], dangerousServers: [], weakReception: [], reliableEnough: false,
    });
  });
});

describe('proposeAvoidConstraints', () => {
  // A: P3 (index 4) and P6 (index 1) suffer in reception, P3 more. B: the setter (P1) and the opposite (P4) serve well.
  const A = team({ prefix: 'a', cp: [[24, 40], [9, 20], [24, 40], [24, 40], [6, 20], [24, 40]] });
  const B = team({ prefix: 'b', serve: (rotation) => (rotation === 0 ? '#+' : rotation === 3 ? '##-' : '#-') });

  it('proposes to keep each dangerous server away from the weak reception rotations, weakest first', () => {
    expect(sufferingReceptionRotationsOf(A, params).map((entry) => entry.rotation)).toEqual([4, 1]);
    const proposals = proposeAvoidConstraints({ A, B, params });
    expect(proposals).toEqual([
      {
        constraint: { kind: 'avoidServer', id: 'avoid-server-bS', priority: 1, theirServerKey: 'bS', against: { rotations: [4, 1] } },
        reason: {
          key: 'matchup.diagnosis.proposal.avoidServer',
          tone: 'info',
          params: {
            serverKey: 'bS', serverJersey: '1', serverSetterPosition: 1, serverEfficiency: 100, teamServeEfficiency: 61.7, serves: 20,
            rotations: 2, setterPositions: '3,6', weakestSetterPosition: 3, weakestCp: 30,
          },
        },
        accepted: 'proposed',
      },
      {
        constraint: { kind: 'avoidServer', id: 'avoid-server-bOPP', priority: 2, theirServerKey: 'bOPP', against: { rotations: [4, 1] } },
        reason: {
          key: 'matchup.diagnosis.proposal.avoidServer',
          tone: 'info',
          params: {
            serverKey: 'bOPP', serverJersey: '9', serverSetterPosition: 4, serverEfficiency: 70, teamServeEfficiency: 61.7, serves: 20,
            rotations: 2, setterPositions: '3,6', weakestSetterPosition: 3, weakestCp: 30,
          },
        },
        accepted: 'proposed',
      },
    ]);
    expectCatalogued(proposals.map((proposal) => proposal.reason));
  });

  it('honours the limits', () => {
    const one = proposeAvoidConstraints({ A, B, params, maxProposals: 1, maxWeakRotations: 1 });
    expect(one.map((proposal) => proposal.constraint)).toEqual([
      { kind: 'avoidServer', id: 'avoid-server-bS', priority: 1, theirServerKey: 'bS', against: { rotations: [4] } },
    ]);
    expect(one[0].reason.params).toMatchObject({ rotations: 1, setterPositions: '3' });
    expect(proposeAvoidConstraints({ A, B, params, maxProposals: 0 })).toEqual([]);
  });

  it('gives constraints that evaluateStarts can measure as they are', () => {
    const constraints = proposeAvoidConstraints({ A, B, params }).map((proposal) => proposal.constraint);
    const evaluations = evaluateStarts({ A, B, rb0: 0, aServesFirst: false, constraints, params });
    for (const evaluation of evaluations) {
      expect(evaluation.constraints.map((result) => [result.measure.resolved, result.measure.serverKey, result.measure.goal])).toEqual([
        [true, 'bS', 'minimize'],
        [true, 'bOPP', 'minimize'],
      ]);
      expect(evaluation.constraints[0].measure.targetRotations).toEqual([1, 4]);
    }
    // The server of P1 of B meets only one rotation of A in a set: some starts keep him away from both weak ones.
    expect(evaluations.some((evaluation) => evaluation.constraints[0].measure.n === 0)).toBe(true);
    expect(evaluations.some((evaluation) => evaluation.constraints[0].measure.n > 0)).toBe(true);
  });

  it('proposes nothing without a dangerous server or without a rotation that suffers', () => {
    const average = team({ prefix: 'b' });
    expect(proposeAvoidConstraints({ A, B: average, params })).toEqual([]);
    expect(proposeAvoidConstraints({ A: team({ prefix: 'a' }), B, params })).toEqual([]);
    // B not scouted by player: the server cannot be named.
    expect(proposeAvoidConstraints({ A, B: team({ prefix: 'b', byPlayer: false, serve: (rotation) => (rotation === 0 ? '#+' : '#-') }), params })).toEqual([]);
    // A server above his team, but by less than the threshold, is listed in the diagnosis and not proposed.
    const slightly = team({ prefix: 'b', serve: (rotation) => (rotation === 0 ? '#+' : rotation === 3 ? '#############-------' : '#-') });
    expect(dangerousServersOf(slightly, params).map((server) => [server.playerKey, server.label])).toEqual([['bS', 'strong'], ['bOPP', 'neutral']]);
    expect(proposeAvoidConstraints({ A, B: slightly, params, maxProposals: 6 }).map((proposal) => proposal.constraint.theirServerKey)).toEqual(['bS']);
  });
});

// The matchup of the recommendation tests, rates exactly as written (k = 0):
//  - A: P5 (index 2) sides out 25% and receives badly; in P2 (index 5) it wins 70% of its serving rallies, with its
//    best server (the middle #5); the outside #7 is the strong point of P4, the opposite #9 of the other rotations;
//  - B: P1 (index 0) sides out 35% and receives badly; P4 (index 3) wins 75% of its serving rallies, server the opposite #9.
const A_RICH: TeamSpec = {
  prefix: 'a',
  cp: [0.7, 0.7, 0.25, 0.7, 0.7, 0.7],
  bp: [0.4, 0.4, 0.4, 0.4, 0.4, 0.7],
  reception: (rotation) => (rotation === 2 ? '-' : '#-'),
  serve: (rotation) => (rotation === 5 ? '#+' : '#-'),
  attacks: (rotation) => (rotation === 3 ? [{ tag: 'OH1', evaluations: '##########--' }] : [{ tag: 'OPP', evaluations: '#####-----' }]),
};
const B_RICH: TeamSpec = {
  prefix: 'b',
  cp: [0.35, 0.65, 0.65, 0.65, 0.65, 0.65],
  bp: [0.3, 0.3, 0.3, 0.75, 0.3, 0.3],
  reception: (rotation) => (rotation === 0 ? '-' : '#-'),
  serve: (rotation) => (rotation === 3 ? '#+' : '#-'),
};

const byWinProb = (evaluations: readonly StartEvaluation[]): StartEvaluation[] =>
  [...evaluations].sort((a, b) => b.winProbA - a.winProbA);
const tenths = (winProbA: number): number => Math.round(winProbA * 1000);
const startOf = (evaluations: readonly StartEvaluation[], setterPosition: string | number): StartEvaluation =>
  evaluations.find((evaluation) => evaluation.setterPosition === setterPosition)!;
const rotationOfP = (setterPosition: string | number): RotationIndex => ROTATION_SETTER_POSITIONS.indexOf(setterPosition as CourtPos) as RotationIndex;

/**
 * Checks a reason against the two analyses it compares: every number it carries must be readable
 * in them. Returns the key, so a test can also assert which reasons were given.
 */
function verifyReason(reason: MatchupMessage, evaluations: readonly StartEvaluation[], A: TeamProfile, B: TeamProfile): string {
  const r = reason.params;
  const subject = startOf(evaluations, r.start);
  const other = startOf(evaluations, r.otherStart);
  expect(subject).toBeDefined();
  expect(other).toBeDefined();
  expect(subject.ra0).not.toBe(other.ra0);
  const phaseOf = (evaluation: StartEvaluation, rotation: RotationIndex, serving: boolean) =>
    evaluation.analysis.phases.find((phase) => phase.ra === rotation && phase.aServes === serving)!;

  switch (reason.key) {
    case 'matchup.diagnosis.reason.winProbability': {
      expect(r.winProbability).toBe(tenths(subject.winProbA) / 10);
      expect(r.otherWinProbability).toBe(tenths(other.winProbA) / 10);
      expect(r.deltaPoints).toBe((tenths(subject.winProbA) - tenths(other.winProbA)) / 10);
      expect(reason.tone).toBe(Number(r.deltaPoints) > 0 ? 'pro' : Number(r.deltaPoints) < 0 ? 'con' : 'info');
      break;
    }
    case 'matchup.diagnosis.reason.constraint.attacker':
    case 'matchup.diagnosis.reason.constraint.blocker':
    case 'matchup.diagnosis.reason.constraint.avoidServer':
    case 'matchup.diagnosis.reason.constraint.seekServer': {
      const mine = subject.constraints.find((result) => result.constraint.id === r.constraintId)!;
      const theirs = other.constraints.find((result) => result.constraint.id === r.constraintId)!;
      expect(r.n).toBe(mine.measure.n);
      expect(r.otherN).toBe(theirs.measure.n);
      expect(r.priority).toBe(mine.constraint.priority);
      if (mine.measure.goal === 'maximize') expect(Number(r.n)).toBeGreaterThan(Number(r.otherN));
      else expect(Number(r.n)).toBeLessThan(Number(r.otherN));
      expect(reason.tone).toBe('pro');
      break;
    }
    case 'matchup.diagnosis.reason.weakReceptionServer': {
      const rotation = rotationOfP(r.setterPosition);
      const mine = subject.analysis.serverTable.B.find((row) => row.againstRotation === rotation)!;
      const theirs = other.analysis.serverTable.B.find((row) => row.againstRotation === rotation)!;
      expect(r.cp).toBe(Math.round((A.rotations[rotation].cpRaw ?? NaN) * 1000) / 10);
      expect([r.serverKey, r.serverSetterPosition]).toEqual([mine.serverKey, P(mine.ownRotation)]);
      expect([r.otherServerKey, r.otherServerSetterPosition]).toEqual([theirs.serverKey, P(theirs.ownRotation)]);
      expect(r.serverEfficiency).toBe(Math.round((mine.serverEfficiency ?? NaN) * 1000) / 10);
      expect(r.otherServerEfficiency).toBe(Math.round((theirs.serverEfficiency ?? NaN) * 1000) / 10);
      expect(Number(r.serverEfficiency)).toBeLessThan(Number(r.otherServerEfficiency));
      expect(r.serverJersey).toBe(B.players[String(r.serverKey)].jersey);
      expect(r.n).toBe(Math.round(mine.visits));
      break;
    }
    case 'matchup.diagnosis.reason.bestServerTarget': {
      const rotation = rotationOfP(r.serverSetterPosition);
      expect(A.rotations[rotation].server?.playerKey).toBe(r.serverKey);
      const mine = subject.analysis.serverTable.A.find((row) => row.ownRotation === rotation)!;
      const theirs = other.analysis.serverTable.A.find((row) => row.ownRotation === rotation)!;
      expect([r.againstSetterPosition, r.againstCp]).toEqual([P(mine.againstRotation), Math.round(mine.againstCp * 1000) / 10]);
      expect([r.otherAgainstSetterPosition, r.otherAgainstCp]).toEqual([P(theirs.againstRotation), Math.round(theirs.againstCp * 1000) / 10]);
      expect(Number(r.againstCp)).toBeLessThan(Number(r.otherAgainstCp));
      expect(r.n).toBe(Math.round(mine.visits));
      break;
    }
    case 'matchup.diagnosis.reason.attackerVsSetter': {
      const visits = (evaluation: StartEvaluation): number => evaluation.analysis.keyEncounters
        .filter((encounter) => encounter.kind === 'attackerVsBlocker' && encounter.team === 'A'
          && encounter.attackerKey === r.attackerKey && encounter.blockerRole === 'setter')
        .reduce((sum, encounter) => sum + encounter.visits, 0);
      expect(r.n).toBe(Math.round(visits(subject)));
      expect(r.otherN).toBe(Math.round(visits(other)));
      expect(Number(r.n)).toBeGreaterThan(Number(r.otherN));
      break;
    }
    case 'matchup.diagnosis.reason.weakRotationPhase':
    case 'matchup.diagnosis.reason.phaseGain': {
      const rotation = rotationOfP(r.setterPosition);
      const serving = reason.key === 'matchup.diagnosis.reason.phaseGain' && r.side === 'bp';
      const mine = phaseOf(subject, rotation, serving);
      const theirs = phaseOf(other, rotation, serving);
      expect([r.opponentSetterPosition, r.success, r.n]).toEqual([P(mine.rb), mine.successA, Math.round(mine.visits)]);
      expect([r.otherOpponentSetterPosition, r.otherSuccess, r.otherN]).toEqual([P(theirs.rb), theirs.successA, Math.round(theirs.visits)]);
      // The phase is worth more expected rallies above the baseline in the start of the reason.
      const margin = (phase: typeof mine): number => (phase.visits * (phase.successA - phase.baseline)) / 100;
      expect(margin(mine)).toBeGreaterThan(margin(theirs));
      break;
    }
    case 'matchup.diagnosis.reason.phaseBalance': {
      const count = (evaluation: StartEvaluation, outcome: string): number =>
        evaluation.analysis.phases.filter((phase) => phase.outcome === outcome).length;
      expect([r.positivePhases, r.negativePhases]).toEqual([count(subject, 'positive'), count(subject, 'negative')]);
      expect([r.otherPositivePhases, r.otherNegativePhases]).toEqual([count(other, 'positive'), count(other, 'negative')]);
      break;
    }
    default:
      throw new Error(`unexpected reason ${reason.key}`);
  }
  return reason.key;
}

function verifyRecommendation(result: Recommendation, evaluations: readonly StartEvaluation[], A: TeamProfile, B: TeamProfile): void {
  const { recommended, alternative } = result;
  expect(recommended).not.toBeNull();
  expect(alternative).not.toBeNull();
  if (!recommended || !alternative) return;
  for (const side of [recommended, alternative]) {
    expect(side.reasons.length).toBeGreaterThanOrEqual(2);
    expect(side.reasons.length).toBeLessThanOrEqual(3);
    expect(side.reasons[0].key).toBe('matchup.diagnosis.reason.winProbability');
    expect(new Set(keysOf(side.reasons)).size).toBe(side.reasons.length);
    expect(side.winProbA).toBe(evaluations.find((evaluation) => evaluation.ra0 === side.ra0)!.winProbA);
    for (const reason of side.reasons) verifyReason(reason, evaluations, A, B);
  }
  // The reasons of each side compare it with the other one.
  expect(recommended.reasons.every((reason) => reason.params.start === P(recommended.ra0) && reason.params.otherStart === P(alternative.ra0))).toBe(true);
  expect(alternative.reasons.every((reason) => reason.params.start === P(alternative.ra0) && reason.params.otherStart === P(recommended.ra0))).toBe(true);
  // The recommended start has the highest win probability; the alternative is never above it.
  expect(tenths(recommended.winProbA)).toBe(Math.max(...evaluations.map((evaluation) => tenths(evaluation.winProbA))));
  expect(alternative.deltaPoints).toBeLessThanOrEqual(0);
  expect(alternative.deltaPoints).toBe((tenths(alternative.winProbA) - tenths(recommended.winProbA)) / 10);
  expect(alternative.reasons[0].params.deltaPoints).toBe(alternative.deltaPoints);
  expect(recommended.reasons[0].params.deltaPoints).toBe(0 - alternative.deltaPoints);
  expectCatalogued([...recommended.reasons, ...alternative.reasons, ...result.messages]);
  // One sentence about the best start, and "by a hair" only with a lead below the threshold: the one of notSignificant.
  const headlines = result.messages.filter((message) =>
    ['matchup.diagnosis.recommended', 'matchup.diagnosis.bestByAHair', 'matchup.diagnosis.bestSmallSample'].includes(message.key));
  expect(headlines).toHaveLength(1);
  expect(headlines[0].params.start).toBe(P(recommended.ra0));
  const notSignificant = find(result.messages, 'matchup.diagnosis.notSignificant');
  expect(headlines[0].key === 'matchup.diagnosis.recommended').toBe(result.kind === 'clear');
  if (headlines[0].key === 'matchup.diagnosis.bestByAHair') {
    expect(Number(headlines[0].params.deltaPoints)).toBeLessThan(Number(notSignificant?.params.thresholdPoints));
    expect(headlines[0].params.deltaPoints).toBe(notSignificant?.params.deltaPoints);
    expect(['smallDifference', 'both']).toContain(notSignificant?.params.reason);
  } else {
    expect(headlines[0].params.otherStart).toBe(P(alternative.ra0));
    expect(headlines[0].params.deltaPoints).toBe(0 - alternative.deltaPoints);
    if (headlines[0].key === 'matchup.diagnosis.bestSmallSample') expect(notSignificant?.params.reason).toBe('smallSample');
  }
}

/** A copy of an evaluation with some fields replaced: for the cases the fixtures do not produce by themselves. */
const crafted = (evaluation: StartEvaluation, change: Partial<StartEvaluation>): StartEvaluation => ({ ...evaluation, ...change });

/** A copy of an evaluation with some of its phases changed. */
function withPhases(evaluation: StartEvaluation, change: (phase: MatchupPhase) => Partial<MatchupPhase>): StartEvaluation {
  return {
    ...evaluation,
    analysis: { ...evaluation.analysis, phases: evaluation.analysis.phases.map((phase) => ({ ...phase, ...change(phase) })) },
  };
}

describe('buildRecommendation: a clear best start', () => {
  const A = team(A_RICH, exact);
  const B = team(B_RICH, exact);

  it('recommends the start with the highest win probability and the second one as the alternative', () => {
    for (const aServesFirst of [false, true]) {
      const { evaluations, result } = recommend(A, B, { aServesFirst });
      const [best, second] = byWinProb(evaluations);
      expect((best.winProbA - second.winProbA) * 100).toBeGreaterThan(DEFAULT_MIN_DELTA_POINTS);
      expect(result.kind).toBe('clear');
      expect(result.recommended?.ra0).toBe(best.ra0);
      expect(result.alternative?.ra0).toBe(second.ra0);
      expect(result.alternative?.deltaPoints).toBeLessThan(0);
      verifyRecommendation(result, evaluations, A, B);
      expect(keysOf(result.messages)).toEqual(['matchup.diagnosis.recommended', 'matchup.diagnosis.alternative', 'matchup.diagnosis.spread']);
      expect(find(result.messages, 'matchup.diagnosis.recommended')).toEqual({
        key: 'matchup.diagnosis.recommended',
        tone: 'pro',
        params: {
          start: P(best.ra0),
          winProbability: tenths(best.winProbA) / 10,
          otherStart: P(second.ra0),
          deltaPoints: (tenths(best.winProbA) - tenths(second.winProbA)) / 10,
        },
      });
      expect(find(result.messages, 'matchup.diagnosis.alternative')?.params).toEqual({
        start: P(second.ra0),
        winProbability: tenths(second.winProbA) / 10,
        otherStart: P(best.ra0),
        deltaPoints: result.alternative?.deltaPoints,
      });
      const worst = byWinProb(evaluations)[5];
      expect(find(result.messages, 'matchup.diagnosis.spread')?.params).toEqual({
        bestStart: P(best.ra0),
        bestWinProbability: tenths(best.winProbA) / 10,
        worstStart: P(worst.ra0),
        worstWinProbability: tenths(worst.winProbA) / 10,
        spreadPoints: (tenths(best.winProbA) - tenths(worst.winProbA)) / 10,
        starts: 6,
      });
    }
  });

  it('explains it with the best server of A on the weakest reception rotation of B', () => {
    const { evaluations, result } = recommend(A, B);
    const reason = find(result.recommended?.reasons ?? [], 'matchup.diagnosis.reason.bestServerTarget');
    // The middle #5 serves in P2 of A. In the recommended start he serves against P1 of B (35% side-out).
    expect(reason).toMatchObject({
      tone: 'pro',
      params: { serverKey: 'aMB1', serverJersey: '5', serverSetterPosition: 2, serverEfficiency: 100, againstSetterPosition: 1, againstCp: 35, otherAgainstCp: 65 },
    });
    const recommended = evaluations.find((evaluation) => evaluation.ra0 === result.recommended?.ra0)!;
    expect(recommended.analysis.serverTable.A.find((row) => row.ownRotation === 5)?.againstRotation).toBe(0);
    // The alternative gains something else: more rallies of the outside #7 in front of the setter of B.
    const alternativeKeys = keysOf(result.alternative?.reasons ?? []);
    expect(alternativeKeys).toContain('matchup.diagnosis.reason.attackerVsSetter');
    expect(find(result.alternative?.reasons ?? [], 'matchup.diagnosis.reason.attackerVsSetter')?.params).toMatchObject({ attackerKey: 'aOH1', attackerJersey: '7' });
    expect(alternativeKeys).not.toContain('matchup.diagnosis.reason.bestServerTarget');
  });

  it('explains it with the weak reception rotation of A in front of the weak server of B', () => {
    // A: P5 (index 2) sides out 30%. B: the server of P6 (index 1) always misses and that rotation wins 10% serving.
    const weakA = team({ prefix: 'a', cp: [0.6, 0.6, 0.3, 0.6, 0.6, 0.6], reception: (rotation) => (rotation === 2 ? '-' : '#-') }, exact);
    const weakServerB = team({ prefix: 'b', bp: [0.4, 0.1, 0.4, 0.4, 0.4, 0.4], serve: (rotation) => (rotation === 1 ? '=' : '#-') }, exact);
    for (const aServesFirst of [false, true]) {
      const { evaluations, result } = recommend(weakA, weakServerB, { aServesFirst });
      expect(result.kind).toBe('clear');
      verifyRecommendation(result, evaluations, weakA, weakServerB);
      const reason = find(result.recommended?.reasons ?? [], 'matchup.diagnosis.reason.weakReceptionServer');
      expect(reason).toMatchObject({
        tone: 'pro',
        params: { setterPosition: 5, cp: 30, serverKey: serverOf('b', 1), serverSetterPosition: 6, serverEfficiency: 0, otherServerEfficiency: 50 },
      });
      // In the recommended start the weak server of B really serves against P5 of A.
      const recommended = evaluations.find((evaluation) => evaluation.ra0 === result.recommended?.ra0)!;
      expect(recommended.analysis.serverTable.B.find((row) => row.ownRotation === 1)?.againstRotation).toBe(2);
      // The same phase is not told twice.
      expect(keysOf(result.recommended?.reasons ?? [])).not.toContain('matchup.diagnosis.reason.weakRotationPhase');
    }
  });

  it('works on the rates alone when the teams are not scouted by player', () => {
    const anonymousA = team({ ...A_RICH, byPlayer: false }, exact);
    const anonymousB = team({ ...B_RICH, byPlayer: false }, exact);
    const { evaluations, result } = recommend(anonymousA, anonymousB);
    expect(result.kind).toBe('clear');
    verifyRecommendation(result, evaluations, anonymousA, anonymousB);
    const allowed = [
      'matchup.diagnosis.reason.winProbability',
      'matchup.diagnosis.reason.weakRotationPhase',
      'matchup.diagnosis.reason.phaseGain',
      'matchup.diagnosis.reason.phaseBalance',
    ];
    for (const reason of [...(result.recommended?.reasons ?? []), ...(result.alternative?.reasons ?? [])]) {
      expect(allowed).toContain(reason.key);
      expect(Object.keys(reason.params).some((name) => name.endsWith('Key'))).toBe(false);
    }
    // The same start as with the players: the engine only reads the rates.
    expect(result.recommended?.ra0).toBe(recommend(A, B).result.recommended?.ra0);
  });

  it('names the phase that gains most expected rallies, not the one with the largest change of the success value', () => {
    // Two average teams: every phase is at its baseline. In the first start the CP phase of P6 (index 1) goes from
    // 60 to 90, but it is played once; the CP phase of P4 (index 3) goes from 60 to 66 and is played ten times.
    // Rallies won above the baseline: 1 x 0.30 = 0.3 against 10 x 0.06 = 0.6.
    const evenA = team({ prefix: 'a' }, exact);
    const evenB = team({ prefix: 'b' }, exact);
    const evaluations = starts(evenA, evenB);
    const visitsOf = (phase: MatchupPhase): Partial<MatchupPhase> =>
      (phase.aServes ? {} : phase.ra === 1 ? { visits: 1 } : phase.ra === 3 ? { visits: 10 } : {});
    const subject = crafted(withPhases(evaluations[0], (phase) => (phase.aServes
      ? {}
      : phase.ra === 1 ? { visits: 1, successA: 90 } : phase.ra === 3 ? { visits: 10, successA: 66 } : {})), { winProbA: 0.56 });
    const other = crafted(withPhases(evaluations[1], visitsOf), { winProbA: 0.5 });
    const result = buildRecommendation({ evaluations: [subject, other], params: exact, profileA: evenA, profileB: evenB });
    expect(result.recommended?.ra0).toBe(subject.ra0);
    const otherPhase = other.analysis.phases.find((phase) => phase.ra === 3 && !phase.aServes)!;
    const subjectPhase = subject.analysis.phases.find((phase) => phase.ra === 3 && !phase.aServes)!;
    expect(result.recommended?.reasons.map((reason) => reason.key)).toEqual([
      'matchup.diagnosis.reason.winProbability',
      'matchup.diagnosis.reason.phaseGain',
    ]);
    expect(result.recommended?.reasons[1]).toEqual({
      key: 'matchup.diagnosis.reason.phaseGain',
      tone: 'pro',
      params: {
        start: P(subject.ra0),
        otherStart: P(other.ra0),
        setterPosition: 4,
        side: 'cp',
        opponentSetterPosition: P(subjectPhase.rb),
        success: 66,
        n: 10,
        otherOpponentSetterPosition: P(otherPhase.rb),
        otherSuccess: 60,
        otherN: 10,
      },
    });
    // Seen from the other start nothing gains: the balance of the phases is given instead.
    expect(keysOf(result.alternative?.reasons ?? [])).toEqual(['matchup.diagnosis.reason.winProbability', 'matchup.diagnosis.reason.phaseBalance']);
  });

  it('among several phases that gain, names the one with the largest gain in expected rallies, wherever it comes in the set', () => {
    // Two average teams, start P1 against start P6. Four reception phases of A change in the first start (baseline 60):
    //   P6 (index 1):  2 rallies at 80 -> 2 x 0.20 = 0.40      P5 (index 2): 12 rallies at 67 -> 12 x 0.07 = 0.84
    //   P3 (index 4):  1 rally at 95  -> 1 x 0.35 = 0.35       P2 (index 5): 20 rallies at 63 -> 20 x 0.03 = 0.60
    // P5 gains most: it is neither the first nor the last of the four in the set, has neither the highest success
    // value (P3) nor the most rallies (P2).
    const evenA = team({ prefix: 'a' }, exact);
    const evenB = team({ prefix: 'b' }, exact);
    const evaluations = starts(evenA, evenB);
    expect([evaluations[0].ra0, evaluations[1].ra0]).toEqual([0, 1]);
    const visits: Partial<Record<RotationIndex, number>> = { 1: 2, 2: 12, 4: 1, 5: 20 };
    const success: Partial<Record<RotationIndex, number>> = { 1: 80, 2: 67, 4: 95, 5: 63 };
    const subject = crafted(withPhases(evaluations[0], (phase) => (phase.aServes || visits[phase.ra] === undefined
      ? {}
      : { visits: visits[phase.ra], successA: success[phase.ra] })), { winProbA: 0.56 });
    const other = crafted(withPhases(evaluations[1], (phase) => (phase.aServes || visits[phase.ra] === undefined
      ? {}
      : { visits: visits[phase.ra] })), { winProbA: 0.5 });
    // The reception phases of A come in rotation order from the start: P1, P6, P5, P4, P3, P2.
    expect(subject.analysis.phases.filter((phase) => !phase.aServes).map((phase) => phase.ra)).toEqual([0, 1, 2, 3, 4, 5]);
    const result = buildRecommendation({ evaluations: [subject, other], params: exact, profileA: evenA, profileB: evenB });
    expect(result.recommended?.ra0).toBe(0);
    expect(result.recommended?.reasons.map((reason) => reason.key)).toEqual([
      'matchup.diagnosis.reason.winProbability',
      'matchup.diagnosis.reason.phaseGain',
    ]);
    // Starting from P1, P5 of A receives from P5 of B (two side-outs later for both); starting from P6, from P6 of B.
    expect(result.recommended?.reasons[1]).toEqual({
      key: 'matchup.diagnosis.reason.phaseGain',
      tone: 'pro',
      params: {
        start: 1, otherStart: 6, setterPosition: 5, side: 'cp',
        opponentSetterPosition: 5, success: 67, n: 12,
        otherOpponentSetterPosition: 6, otherSuccess: 60, otherN: 12,
      },
    });
  });

  it('says that the weak reception rotation of A is played less often, and only when it costs at least a quarter of a rally less', () => {
    // A (rates only, no players) sides out 30% in P5 (index 2) and 60% elsewhere; B is an average team, so P5 of A
    // receives at 30 from any rotation of B (baseline 60). In the first start that phase is played 2 times, in the
    // other 8 times: it costs 2 x 0.30 = 0.6 rallies instead of 8 x 0.30 = 2.4. Every other phase is the same in both.
    const weakA = team({ prefix: 'a', cp: [0.6, 0.6, 0.3, 0.6, 0.6, 0.6], byPlayer: false }, exact);
    const evenB = team({ prefix: 'b' }, exact);
    const evaluations = starts(weakA, evenB);
    expect([evaluations[0].ra0, evaluations[1].ra0]).toEqual([0, 1]);
    const isWeakPhase = (phase: MatchupPhase): boolean => phase.ra === 2 && !phase.aServes;
    const withWeakVisits = (evaluation: StartEvaluation, weakVisits: number, winProbA: number): StartEvaluation =>
      crafted(withPhases(evaluation, (phase) => ({ visits: isWeakPhase(phase) ? weakVisits : 5 })), { winProbA });
    const subject = withWeakVisits(evaluations[0], 2, 0.56);
    const other = withWeakVisits(evaluations[1], 8, 0.5);
    expect(subject.analysis.phases.find(isWeakPhase)).toMatchObject({ successA: 30, baseline: 60 });
    expect(other.analysis.phases.find(isWeakPhase)).toMatchObject({ successA: 30, baseline: 60 });

    const result = buildRecommendation({ evaluations: [subject, other], params: exact, profileA: weakA, profileB: evenB });
    expect(result.recommended?.ra0).toBe(0);
    expect(result.recommended?.reasons.map((reason) => reason.key)).toEqual([
      'matchup.diagnosis.reason.winProbability',
      'matchup.diagnosis.reason.weakRotationPhase',
    ]);
    expect(result.recommended?.reasons[1]).toEqual({
      key: 'matchup.diagnosis.reason.weakRotationPhase',
      tone: 'pro',
      params: {
        start: 1, otherStart: 6, setterPosition: 5, cp: 30,
        opponentSetterPosition: 5, success: 30, n: 2,
        otherOpponentSetterPosition: 6, otherSuccess: 30, otherN: 8,
      },
    });
    // The other start plays the weak rotation more: it cannot give that reason, nor any phase that gains.
    expect(keysOf(result.alternative?.reasons ?? [])).toEqual(['matchup.diagnosis.reason.winProbability', 'matchup.diagnosis.reason.phaseBalance']);

    // 2 rallies against 2.6: 0.6 x 0.30 = 0.18 rallies less, under a quarter of a rally. Nothing is said.
    const nearly = buildRecommendation({
      evaluations: [subject, withWeakVisits(evaluations[1], 2.6, 0.5)], params: exact, profileA: weakA, profileB: evenB,
    });
    expect(keysOf(nearly.recommended?.reasons ?? [])).toEqual(['matchup.diagnosis.reason.winProbability', 'matchup.diagnosis.reason.phaseBalance']);
    // 2 rallies against 3: 1 x 0.30 = 0.30 rallies less. Said.
    const enough = buildRecommendation({
      evaluations: [subject, withWeakVisits(evaluations[1], 3, 0.5)], params: exact, profileA: weakA, profileB: evenB,
    });
    expect(find(enough.recommended?.reasons ?? [], 'matchup.diagnosis.reason.weakRotationPhase')?.params).toMatchObject({ n: 2, otherN: 3 });

    // The same number of rallies, but against a rotation of B it handles better (45 instead of 30): 8 x 0.15 = 1.2 rallies less.
    const easier = withPhases(withWeakVisits(evaluations[0], 8, 0.56), (phase) => (isWeakPhase(phase) ? { successA: 45 } : {}));
    const byMatchup = buildRecommendation({ evaluations: [easier, other], params: exact, profileA: weakA, profileB: evenB });
    expect(find(byMatchup.recommended?.reasons ?? [], 'matchup.diagnosis.reason.weakRotationPhase')?.params).toMatchObject({
      setterPosition: 5, cp: 30, success: 45, n: 8, otherSuccess: 30, otherN: 8,
    });
  });

  it('does not depend on the order of the evaluations and is deterministic', () => {
    const { evaluations, result } = recommend(A, B);
    const reversed = buildRecommendation({ evaluations: [...evaluations].reverse(), params: exact, profileA: A, profileB: B });
    expect(reversed).toEqual(result);
    expect(recommend(A, B).result).toEqual(result);
  });
});

describe('buildRecommendation: constraints', () => {
  const A = team(A_RICH, exact);
  const B = team(B_RICH, exact);
  const attack: Constraint = { kind: 'attack', id: 'oh1-vs-setter', priority: 1, myPlayerKey: 'aOH1', theirPlayerKey: 'bS', role: 'attacker' };

  it('never merges a constraint into the choice: the best win probability stays recommended', () => {
    const plain = recommend(A, B);
    const constrained = recommend(A, B, { constraints: [attack] });
    expect(constrained.result.kind).toBe('clear');
    expect(constrained.result.recommended?.ra0).toBe(plain.result.recommended?.ra0);
    expect(constrained.result.recommended?.winProbA).toBe(plain.result.recommended?.winProbA);
  });

  it('takes as alternative a Pareto-optimal start and says what it covers better, at a lower win probability', () => {
    const { evaluations, result } = recommend(A, B, { constraints: [attack] });
    verifyRecommendation(result, evaluations, A, B);
    const recommended = evaluations.find((evaluation) => evaluation.ra0 === result.recommended?.ra0)!;
    const alternative = evaluations.find((evaluation) => evaluation.ra0 === result.alternative?.ra0)!;
    expect(alternative.paretoOptimal).toBe(true);
    // Among the other Pareto-optimal starts, the one with the highest win probability.
    const others = byWinProb(evaluations).filter((evaluation) => evaluation.paretoOptimal && evaluation.ra0 !== recommended.ra0);
    expect(others.length).toBeGreaterThan(0);
    expect(alternative.ra0).toBe(others[0].ra0);
    expect(alternative.constraints[0].measure.n).toBeGreaterThan(recommended.constraints[0].measure.n);
    expect(result.alternative?.deltaPoints).toBeLessThan(0);
    const reason = find(result.alternative?.reasons ?? [], 'matchup.diagnosis.reason.constraint.attacker');
    expect(reason).toEqual({
      key: 'matchup.diagnosis.reason.constraint.attacker',
      tone: 'pro',
      params: {
        start: P(alternative.ra0),
        otherStart: P(recommended.ra0),
        constraintId: 'oh1-vs-setter',
        priority: 1,
        n: alternative.constraints[0].measure.n,
        otherN: recommended.constraints[0].measure.n,
        myKey: 'aOH1',
        myJersey: '7',
        theirKey: 'bS',
        theirJersey: '1',
      },
    });
    // The constraint comes right after the win probability, and the same duel is not repeated by the general rule.
    expect(result.alternative?.reasons[1]).toBe(reason);
    expect(keysOf(result.alternative?.reasons ?? [])).not.toContain('matchup.diagnosis.reason.attackerVsSetter');
    expect(keysOf(result.recommended?.reasons ?? [])).not.toContain('matchup.diagnosis.reason.constraint.attacker');
  });

  it('the alternative is the next Pareto-optimal start, not simply the second one', () => {
    // Six starts where the second by win probability is dominated (the evaluation says so) and the third is not.
    const evaluations = starts(A, B, { constraints: [attack] });
    const winProbabilities = [0.6, 0.57, 0.55, 0.5, 0.45, 0.4];
    const list = evaluations.map((evaluation, index) =>
      crafted(evaluation, { winProbA: winProbabilities[index], paretoOptimal: index === 0 || index === 2 }));
    const result = buildRecommendation({ evaluations: list, params: exact, profileA: A, profileB: B });
    expect(result.kind).toBe('clear');
    expect(result.recommended?.ra0).toBe(list[0].ra0);
    expect(result.alternative?.ra0).toBe(list[2].ra0);
    expect(result.alternative?.deltaPoints).toBe(-5);
    expect(find(result.messages, 'matchup.diagnosis.recommended')?.params).toEqual({
      start: P(list[0].ra0), winProbability: 60, otherStart: P(list[2].ra0), deltaPoints: 5,
    });
    expect(find(result.messages, 'matchup.diagnosis.alternative')?.params).toEqual({
      start: P(list[2].ra0), winProbability: 55, otherStart: P(list[0].ra0), deltaPoints: -5,
    });
    // With no other Pareto-optimal start, it is the second one.
    const alone = list.map((evaluation, index) => crafted(evaluation, { paretoOptimal: index === 0 }));
    expect(buildRecommendation({ evaluations: alone, params: exact, profileA: A, profileB: B }).alternative?.ra0).toBe(list[1].ra0);
  });

  it('the sentence that compares two win chances is neutral when the two whole numbers it shows are the same', () => {
    const evaluations = starts(A, B);
    const winReason = (winProbabilities: number[]) => {
      const list = evaluations.slice(0, 3).map((evaluation, index) => crafted(evaluation, { winProbA: winProbabilities[index], paretoOptimal: index === 0 }));
      const result = buildRecommendation({ evaluations: list, params: exact, profileA: A, profileB: B });
      return { recommended: result.recommended!.reasons[0], alternative: result.alternative!.reasons[0] };
    };
    // 87.4 against 86.6: the coach reads "87 and 87". Not bad news for the alternative, not good news for the best.
    const close = winReason([0.874, 0.866, 0.5]);
    expect(close.alternative).toMatchObject({ key: 'matchup.diagnosis.reason.winProbability', tone: 'info', params: { winProbability: 86.6, otherWinProbability: 87.4 } });
    expect(close.recommended).toMatchObject({ key: 'matchup.diagnosis.reason.winProbability', tone: 'info' });
    // 60 against 55: the numbers shown differ, the tone says which side they favour.
    const apart = winReason([0.6, 0.55, 0.5]);
    expect(apart.alternative.tone).toBe('con');
    expect(apart.recommended.tone).toBe('pro');
  });

  it('never recommends a start that another one equals on the win probability shown and beats on a constraint', () => {
    // Two starts read 37.3%: the one with the higher exact value is dominated (fewer rallies of the constraint).
    const evaluations = starts(A, B, { constraints: [attack] });
    const list = [
      crafted(evaluations[0], { winProbA: 0.37332, paretoOptimal: false }),
      crafted(evaluations[1], { winProbA: 0.37302, paretoOptimal: true }),
      crafted(evaluations[2], { winProbA: 0.3, paretoOptimal: false }),
    ];
    for (const order of [list, [...list].reverse()]) {
      const result = buildRecommendation({ evaluations: order, params: exact, profileA: A, profileB: B });
      expect(result.recommended?.ra0).toBe(list[1].ra0);
      expect(result.alternative?.ra0).toBe(list[0].ra0);
      expect(result.alternative?.deltaPoints).toBe(0);
      expect(find(result.messages, 'matchup.diagnosis.bestByAHair')?.params).toEqual({
        start: P(list[1].ra0), winProbability: 37.3, otherStart: P(list[0].ra0), deltaPoints: 0,
      });
    }
    // Both Pareto-optimal (or both dominated): the exact value decides, as before.
    const equals = list.map((evaluation) => crafted(evaluation, { paretoOptimal: true }));
    expect(buildRecommendation({ evaluations: equals, params: exact, profileA: A, profileB: B }).recommended?.ra0).toBe(list[0].ra0);
  });

  it('reports an accepted avoid proposal as a reason of the start that covers it better', () => {
    const proposals = proposeAvoidConstraints({ A, B, params: exact });
    expect(proposals.map((proposal) => proposal.constraint)).toEqual([
      { kind: 'avoidServer', id: 'avoid-server-bOPP', priority: 1, theirServerKey: 'bOPP', against: { rotations: [2] } },
    ]);
    const evaluations = starts(A, B, { constraints: proposals.map((proposal) => proposal.constraint) });
    // The start that exposes P5 of A to the server of P4 of B, against the best start, which does not.
    const exposed = evaluations.find((evaluation) => evaluation.constraints[0].measure.n > 0)!;
    const best = byWinProb(evaluations)[0];
    expect(best.constraints[0].measure.n).toBe(0);
    const result = buildRecommendation({ evaluations: [best, exposed], params: exact, profileA: A, profileB: B });
    expect(result.recommended?.ra0).toBe(best.ra0);
    const reason = find(result.recommended?.reasons ?? [], 'matchup.diagnosis.reason.constraint.avoidServer');
    expect(reason?.params).toEqual({
      start: P(best.ra0),
      otherStart: P(exposed.ra0),
      constraintId: 'avoid-server-bOPP',
      priority: 1,
      n: 0,
      otherN: exposed.constraints[0].measure.n,
      serverKey: 'bOPP',
      serverJersey: '9',
      rotations: '5',
    });
    expect(result.recommended?.reasons[1]).toBe(reason);
    for (const side of [result.recommended, result.alternative]) {
      for (const message of side?.reasons ?? []) verifyReason(message, evaluations, A, B);
    }
    expect(keysOf(result.alternative?.reasons ?? [])).not.toContain('matchup.diagnosis.reason.constraint.avoidServer');
  });
});

describe('buildRecommendation: differences not significant', () => {
  const A = team(A_RICH, exact);
  const B = team(B_RICH, exact);

  it('two average teams: every start is worth the same', () => {
    const evenA = team({ prefix: 'a' }, exact);
    const evenB = team({ prefix: 'b' }, exact);
    const { evaluations, result } = recommend(evenA, evenB);
    expect(result.kind).toBe('not_significant');
    expect(result.messages[0]).toEqual({
      key: 'matchup.diagnosis.notSignificant',
      tone: 'info',
      params: { reason: 'smallDifference', deltaPoints: 0, thresholdPoints: 1.5, lowRalliesShare: 0, minRallies: 8 },
    });
    expect(keysOf(result.messages)).toEqual([
      'matchup.diagnosis.notSignificant',
      'matchup.diagnosis.bestByAHair',
      'matchup.diagnosis.alternative',
      'matchup.diagnosis.spread',
    ]);
    expect(keysOf(result.messages)).not.toContain('matchup.diagnosis.recommended');
    // Still reported, as the best by a hair: the first in rotation order, then the second.
    expect(result.recommended?.ra0).toBe(0);
    expect(result.alternative?.ra0).toBe(1);
    expect(result.alternative?.deltaPoints).toBe(0);
    verifyRecommendation(result, evaluations, evenA, evenB);
    expect(keysOf(result.recommended?.reasons ?? [])).toEqual(['matchup.diagnosis.reason.winProbability', 'matchup.diagnosis.reason.phaseBalance']);
    expect(result.recommended?.reasons.map((reason) => reason.tone)).toEqual(['info', 'info']);
  });

  it('the best start is less than the threshold above the second one', () => {
    // A weak reception rotation of A and a strong serving rotation of B: the two best starts are 0.6 points apart.
    const weakA = team({ prefix: 'a', cp: [0.6, 0.6, 0.3, 0.6, 0.6, 0.6] }, exact);
    const strongB = team({ prefix: 'b', bp: [0.4, 0.4, 0.4, 0.65, 0.4, 0.4] }, exact);
    const { evaluations, result } = recommend(weakA, strongB);
    const [best, second] = byWinProb(evaluations);
    const gap = (tenths(best.winProbA) - tenths(second.winProbA)) / 10;
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(DEFAULT_MIN_DELTA_POINTS);
    expect(result.kind).toBe('not_significant');
    expect(find(result.messages, 'matchup.diagnosis.notSignificant')?.params).toMatchObject({ reason: 'smallDifference', deltaPoints: gap, thresholdPoints: 1.5 });
    expect(result.recommended?.ra0).toBe(best.ra0);
    expect(find(result.messages, 'matchup.diagnosis.bestByAHair')?.params).toMatchObject({ start: P(best.ra0), deltaPoints: gap });
    expect(result.alternative?.deltaPoints).toBe(0 - gap);
    verifyRecommendation(result, evaluations, weakA, strongB);

    // The threshold is a parameter: a lower one makes the same starts a clear choice; equal to the gap is enough.
    expect(recommend(weakA, strongB, { significance: { minDeltaPoints: 0.5 } }).result.kind).toBe('clear');
    expect(recommend(weakA, strongB, { significance: { minDeltaPoints: gap } }).result.kind).toBe('clear');
    expect(recommend(weakA, strongB, { significance: { minDeltaPoints: gap + 0.1 } }).result.kind).toBe('not_significant');
    // And a higher one makes a clear choice not significant.
    const strict = recommend(A, B, { significance: { minDeltaPoints: 20 } }).result;
    expect(strict.kind).toBe('not_significant');
    expect(find(strict.messages, 'matchup.diagnosis.notSignificant')?.params).toMatchObject({ reason: 'smallDifference', thresholdPoints: 20 });
  });

  it('the samples behind the best start are small', () => {
    // The same rates on five rallies for each side of each rotation: large differences, on nothing.
    const smallA = team({ ...A_RICH, rallies: 5 }, exact);
    const smallB = team({ ...B_RICH, rallies: 5 }, exact);
    const { evaluations, result } = recommend(smallA, smallB);
    const [best, second] = byWinProb(evaluations);
    expect((best.winProbA - second.winProbA) * 100).toBeGreaterThan(DEFAULT_MIN_DELTA_POINTS);
    expect(best.analysis.phases.every((phase) => phase.reliability.level === 'low')).toBe(true);
    expect(result.kind).toBe('not_significant');
    expect(find(result.messages, 'matchup.diagnosis.notSignificant')?.params).toMatchObject({ reason: 'smallSample', lowRalliesShare: 100, minRallies: 8 });
    expect(result.recommended?.ra0).toBe(best.ra0);
    // The lead is a real one: it is not called "by a hair", it is the best start on small samples.
    expect(keysOf(result.messages)).toEqual([
      'matchup.diagnosis.notSignificant',
      'matchup.diagnosis.bestSmallSample',
      'matchup.diagnosis.alternative',
      'matchup.diagnosis.spread',
    ]);
    const headline = find(result.messages, 'matchup.diagnosis.bestSmallSample');
    expect(headline).toEqual({
      key: 'matchup.diagnosis.bestSmallSample',
      tone: 'info',
      params: {
        start: P(best.ra0),
        winProbability: tenths(best.winProbA) / 10,
        otherStart: P(second.ra0),
        deltaPoints: (tenths(best.winProbA) - tenths(second.winProbA)) / 10,
      },
    });
    expect(Number(headline?.params.deltaPoints)).toBeGreaterThan(DEFAULT_MIN_DELTA_POINTS);
    verifyRecommendation(result, evaluations, smallA, smallB);

    // One small team is enough: a phase is as reliable as the smaller of its two samples.
    expect(recommend(A, smallB).result.kind).toBe('not_significant');
    // The minimum is a parameter too.
    const { result: demanding } = recommend(A, B, { significance: { minRallies: 21 } });
    expect(demanding.kind).toBe('not_significant');
    expect(find(demanding.messages, 'matchup.diagnosis.notSignificant')?.params).toMatchObject({ reason: 'smallSample', minRallies: 21 });
    expect(recommend(A, B, { significance: { minRallies: 20 } }).result.kind).toBe('clear');
    // Both reasons together.
    const both = recommend(team({ prefix: 'a', rallies: 5 }, exact), team({ prefix: 'b', rallies: 5 }, exact)).result;
    expect(find(both.messages, 'matchup.diagnosis.notSignificant')?.params).toMatchObject({ reason: 'both' });
    expect(keysOf(both.messages)).toContain('matchup.diagnosis.bestByAHair');
    expect(keysOf(both.messages)).not.toContain('matchup.diagnosis.bestSmallSample');
  });

  it('"by a hair" is about the second start, also when the alternative is a Pareto-optimal start farther behind', () => {
    // Best 55.0, second 54.1 (dominated), third 52.6 (Pareto-optimal): 0.9 points to the second, 2.4 to the alternative.
    const evaluations = starts(A, B);
    const winProbabilities = [0.55, 0.541, 0.526, 0.5, 0.45, 0.4];
    const list = evaluations.map((evaluation, index) =>
      crafted(evaluation, { winProbA: winProbabilities[index], paretoOptimal: index === 0 || index === 2 }));
    const result = buildRecommendation({ evaluations: list, params: exact, profileA: A, profileB: B });
    expect(result.kind).toBe('not_significant');
    expect(result.alternative?.ra0).toBe(list[2].ra0);
    expect(result.messages.slice(0, 3)).toEqual([
      {
        key: 'matchup.diagnosis.notSignificant',
        tone: 'info',
        params: { reason: 'smallDifference', deltaPoints: 0.9, thresholdPoints: 1.5, lowRalliesShare: 0, minRallies: 8 },
      },
      {
        key: 'matchup.diagnosis.bestByAHair',
        tone: 'info',
        params: { start: P(list[0].ra0), winProbability: 55, otherStart: P(list[1].ra0), deltaPoints: 0.9 },
      },
      {
        key: 'matchup.diagnosis.alternative',
        tone: 'info',
        params: { start: P(list[2].ra0), winProbability: 52.6, otherStart: P(list[0].ra0), deltaPoints: -2.4 },
      },
    ]);
    verifyRecommendation(result, list, A, B);
  });

  it('the small-sample share is weighted with the expected rallies, not with the number of phases', () => {
    const evaluations = starts(A, B);
    const [best] = byWinProb(evaluations);
    const others = evaluations.filter((evaluation) => evaluation.ra0 !== best.ra0);
    const sampled = (lowPhases: number, lowVisits: number): StartEvaluation => withPhases(best, (phase) => (phase.index < lowPhases
      ? { visits: lowVisits / lowPhases, reliability: { level: 'low', rallies: 3 } }
      : { visits: (50 - lowVisits) / (12 - lowPhases), reliability: { level: 'high', rallies: 20 } }));
    const recommendWith = (evaluation: StartEvaluation) =>
      buildRecommendation({ evaluations: [evaluation, ...others], params: exact, profileA: A, profileB: B });

    // 5 phases out of 12 are under-sampled, but 30 of the 50 expected rallies are played in them: 60%.
    const few = recommendWith(sampled(5, 30));
    expect(few.kind).toBe('not_significant');
    expect(find(few.messages, 'matchup.diagnosis.notSignificant')?.params).toMatchObject({ reason: 'smallSample', lowRalliesShare: 60, minRallies: 8 });
    // 7 phases out of 12, but only 20 of the 50 expected rallies: 40%, the samples are large enough.
    const many = recommendWith(sampled(7, 20));
    expect(many.kind).toBe('clear');
    expect(find(many.messages, 'matchup.diagnosis.notSignificant')).toBeUndefined();
    // Exactly half is already too much.
    expect(recommendWith(sampled(6, 25)).kind).toBe('not_significant');
  });

  it('with no evaluation, or a single one, there is nothing to compare', () => {
    const none = buildRecommendation({ evaluations: [], params: exact, profileA: A, profileB: B });
    expect(none.kind).toBe('not_significant');
    expect(none.recommended).toBeNull();
    expect(none.alternative).toBeNull();
    expect(none.messages.map((message) => [message.key, message.params.reason])).toEqual([['matchup.diagnosis.notSignificant', 'noComparison']]);
    expectCatalogued(none.messages);

    const [only] = starts(A, B);
    const single = buildRecommendation({ evaluations: [only], params: exact, profileA: A, profileB: B });
    expect(single.kind).toBe('not_significant');
    expect(single.recommended?.ra0).toBe(only.ra0);
    expect(single.alternative).toBeNull();
    // The reasons are the sentences of the analysis of that start.
    expect(single.recommended?.reasons).toEqual(only.analysis.messages.slice(0, 3));
    expect(single.recommended?.reasons.length).toBeGreaterThanOrEqual(2);
    expect(single.messages[0].params.reason).toBe('noComparison');
    expectCatalogued(single.messages);
  });
});
