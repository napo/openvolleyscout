// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { makeIndicators } from '../../../scouting/model/indicators';
import type { SkillStats } from '../../../scouting/model/match-stats';
import {
  MATCHUP_START_MESSAGES,
  UNIFORM_RB_DISTRIBUTION,
  bestServerOf,
  evaluateStarts,
  measureConstraint,
  normalizeRbDistribution,
  rankStartsAgainstDistribution,
  rankStartsBothServeCases,
  type Constraint,
  type ConstraintContext,
  type StartEvaluation,
} from './constraints';
import { setWinProb, simulateSet, type EngineTeam } from './engine';
import { analyzeMatchup, type MatchupAnalysis } from './incastro';
import { buildTeamProfile, weakReceptionRotations, type TeamProfile } from './profile';
import {
  ROTATION_INDEXES,
  ROTATION_SETTER_POSITIONS,
  createMatchupParams,
  type CourtPos,
  type EfficiencyFns,
  type EvaluationSymbol,
  type MatchupAction,
  type MatchupParams,
  type MatchupPlayers,
  type RoleGroup,
  type RotationIndex,
  type SchemeProvider,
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
// k = 0: the rates of the fixtures are exactly the ones written in the specs below.
const params: MatchupParams = createMatchupParams({ referenceCp: M, efficiency, shrinkageK: 0 });

// A 5-1 team. Court positions 1..6 when the setter is in 1 (rotation index 0): setter, outside,
// middle, opposite, outside, middle. In rotation index r, position p holds the player who started
// in p + r, so the player of BASE_ORDER index i is in position i + 1 - r (mod 6) and serves
// (position 1) in rotation index i.
const BASE_ORDER = ['S', 'OH1', 'MB2', 'OPP', 'OH2', 'MB1'] as const;
type Tag = (typeof BASE_ORDER)[number];
const ROLE_OF: Record<Tag, RoleGroup> = { S: 'setter', OH1: 'outside', MB2: 'middle', OPP: 'opposite', OH2: 'outside', MB1: 'middle' };
const JERSEY_OF: Record<Tag, string> = { S: '1', OH1: '7', MB2: '12', OPP: '9', OH2: '11', MB1: '5' };
const COURT_POSITIONS: readonly CourtPos[] = [1, 2, 3, 4, 5, 6];
const tagAt = (rotation: RotationIndex, position: CourtPos): Tag => BASE_ORDER[(position - 1 + rotation) % 6];
const lineupOf = (prefix: string, rotation: RotationIndex): string[] => COURT_POSITIONS.map((position) => `${prefix}${tagAt(rotation, position)}`);
/** The rotation indexes in which a player is in the front row (positions 2, 3, 4). */
const frontRotationsOf = (tag: Tag): RotationIndex[] =>
  ROTATION_INDEXES.filter((rotation) => ([2, 3, 4] as CourtPos[]).some((position) => tagAt(rotation, position) === tag));

interface TeamSpec {
  prefix: string;
  /** Side-out and break-point rate of each rotation (default: the average team, m and 1 - m). */
  cp?: number[];
  bp?: number[];
  /** False: a team not scouted by player (no lineup, no player keys, no players). */
  byPlayer?: boolean;
  withRoles?: boolean;
  /** Evaluations of the receptions / serves of a rotation, repeated over its 20 rallies. */
  reception?: (rotation: RotationIndex) => string;
  serve?: (rotation: RotationIndex) => string;
  /** Only the served rallies: a team with no reception at all. */
  onlyServing?: boolean;
  /** Rotations with served rallies only: the team never received in them. */
  neverReceives?: RotationIndex[];
  /** A libero ("L") takes the place of the middles in positions 5 and 6. */
  withLibero?: boolean;
  /** Players on the roster who never play. */
  bench?: string[];
}

const RALLIES = 20;

function teamRallies(spec: TeamSpec): TeamRally[] {
  const rallies: TeamRally[] = [];
  const byPlayer = spec.byPlayer ?? true;
  let rallyNumber = 0;
  for (const rotation of ROTATION_INDEXES) {
    const full = lineupOf(spec.prefix, rotation);
    const lineup = !byPlayer
      ? undefined
      : full.map((key, index) => (spec.withLibero && index >= 4 && (key.endsWith('MB1') || key.endsWith('MB2')) ? `${spec.prefix}L` : key));
    for (const serving of spec.onlyServing || spec.neverReceives?.includes(rotation) ? [true] : [false, true]) {
      const wins = Math.round(((serving ? spec.bp?.[rotation] : spec.cp?.[rotation]) ?? (serving ? 1 - M : M)) * RALLIES);
      const pattern = (serving ? spec.serve?.(rotation) : spec.reception?.(rotation)) ?? '#-';
      for (let index = 0; index < RALLIES; index += 1) {
        rallyNumber += 1;
        const actions: MatchupAction[] = [{
          skill: serving ? 'serve' : 'receive',
          playerKey: serving && lineup ? lineup[0] : undefined,
          evaluation: pattern[index % pattern.length] as EvaluationSymbol,
        }];
        rallies.push({ matchId: 'm1', setNumber: 1, rallyNumber, rotation, serving, won: index < wins, lineup, actions });
      }
    }
  }
  return rallies;
}

function playersOf(spec: TeamSpec): MatchupPlayers {
  if (spec.byPlayer === false) return {};
  const players: Record<string, MatchupPlayers[string]> = {};
  for (const tag of BASE_ORDER) {
    players[`${spec.prefix}${tag}`] = { key: `${spec.prefix}${tag}`, jersey: JERSEY_OF[tag], role: spec.withRoles === false ? null : ROLE_OF[tag] };
  }
  if (spec.withLibero) players[`${spec.prefix}L`] = { key: `${spec.prefix}L`, jersey: '20', role: 'libero' };
  for (const key of spec.bench ?? []) players[key] = { key, jersey: '99', role: 'outside' };
  return players;
}

const team = (spec: TeamSpec): TeamProfile => buildTeamProfile(teamRallies(spec), playersOf(spec), params);

// A: rotation P1 (index 0) is very weak, in side-out, in break point and in reception; the server
// of rotation P5 (index 2, the middle "aMB2") is by far the best one.
const A = team({
  prefix: 'a',
  cp: [0.3, 0.6, 0.6, 0.6, 0.6, 0.6],
  bp: [0.2, 0.4, 0.4, 0.4, 0.4, 0.4],
  reception: (rotation) => (rotation === 0 ? '=-' : '#+'),
  serve: (rotation) => (rotation === 2 ? '##+-' : '-=-!'),
  bench: ['aBench'],
});
// B: rotation P2 (index 5) is the weak one in reception.
const B = team({
  prefix: 'b',
  cp: [0.6, 0.6, 0.6, 0.6, 0.6, 0.45],
  reception: (rotation) => (rotation === 5 ? '=-' : '#+'),
});
const ctx: ConstraintContext = { A, B, params };

const analyze = (ra0: RotationIndex, rb0: RotationIndex, aServesFirst: boolean, teams: { A?: TeamProfile; B?: TeamProfile } = {}): MatchupAnalysis =>
  analyzeMatchup({ A: teams.A ?? A, B: teams.B ?? B, ra0, rb0, aServesFirst, params });

const visitsOf = (analysis: MatchupAnalysis, phases: readonly number[]): number =>
  phases.reduce((sum, index) => sum + analysis.phases[index].visits, 0);

const ATTACK: Constraint = { id: 'att', kind: 'attack', priority: 1, myPlayerKey: 'aOH1', theirPlayerKey: 'bOPP', role: 'attacker' };
const BLOCK: Constraint = { id: 'blk', kind: 'attack', priority: 2, myPlayerKey: 'aOPP', theirPlayerKey: 'bOH1', role: 'blocker' };
const AVOID: Constraint = { id: 'avoid', kind: 'avoidServer', priority: 2, theirServerKey: 'bOH2', against: { rotations: [0] } };
const SEEK: Constraint = { id: 'seek', kind: 'seekServer', priority: 3, against: { weakestN: 1 } };
const UNKNOWN: Constraint = { id: 'ghost', kind: 'attack', priority: 1, myPlayerKey: 'nobody', theirPlayerKey: 'bOPP', role: 'attacker' };

describe('fixtures', () => {
  it('have the weak rotations, the servers and the best server the tests rely on', () => {
    expect(A.rotations.map((rotation) => rotation.cp)).toEqual([0.3, 0.6, 0.6, 0.6, 0.6, 0.6]);
    expect(weakReceptionRotations(A, params)[0].rotation).toBe(0);
    expect(weakReceptionRotations(B, params)[0].rotation).toBe(5);
    for (const rotation of ROTATION_INDEXES) {
      // The player of BASE_ORDER index i serves in rotation index i.
      expect(A.rotations[rotation].server?.playerKey).toBe(`a${BASE_ORDER[rotation]}`);
      expect(B.rotations[rotation].server?.playerKey).toBe(`b${BASE_ORDER[rotation]}`);
    }
    expect(frontRotationsOf('OH1')).toEqual([0, 4, 5]);
    expect(frontRotationsOf('OPP')).toEqual([0, 1, 2]);
  });
});

describe('measureConstraint: avoidServer', () => {
  // P1 of A against P4 of B, A serves first. Phases (rotation index of A, of B), B serving in the odd ones:
  //  0 (0,3)  1 (0,4)  2 (1,4)  3 (1,5)  4 (2,5)  5 (2,0)  6 (3,0)  7 (3,1)  8 (4,1)  9 (4,2)  10 (5,2)  11 (5,3)
  // "bOH2" is the server of B in rotation index 4: he serves in phase 1 only, against rotation index 0 of A.
  const analysis = analyze(0, 3, true);

  it('is the sum of the visits of the phases where that server serves against the given rotations', () => {
    const simulation = simulateSet(A, B, 0, 3, true, M);
    const measure = measureConstraint(analysis, AVOID, ctx);
    expect(measure).toMatchObject({ goal: 'minimize', resolved: true, unresolvedReason: null, phases: [1], serverKey: 'bOH2', targetRotations: [0] });
    expect(analysis.phases[1]).toMatchObject({ aServes: false, ra: 0, rb: 4 });
    expect(measure.visits).toBeCloseTo(simulation.visits[0][4][0], 12);
    expect(measure.visits).toBeGreaterThan(1);
    expect(measure.n).toBe(Math.round(measure.visits));

    // A rotation he never serves against from this start: nothing.
    expect(measureConstraint(analysis, { ...AVOID, against: { rotations: [1, 2, 5] } }, ctx)).toMatchObject({ resolved: true, visits: 0, n: 0, phases: [] });
    // More rotations: only the phases where he really serves count.
    expect(measureConstraint(analysis, { ...AVOID, against: { rotations: [3, 0, 0] } }, ctx)).toMatchObject({ phases: [1], targetRotations: [0, 3] });
    // The server of rotation index 0 of B ("bS") serves in phase 5, against rotation index 2 of A.
    const setter = measureConstraint(analysis, { ...AVOID, theirServerKey: 'bS', against: { rotations: [2, 3] } }, ctx);
    expect(setter.phases).toEqual([5]);
    expect(setter.visits).toBeCloseTo(simulation.visits[2][0][0], 12);
  });

  it('several servers add up when the constraints are summed by hand over all the phases of B', () => {
    // Every server of B against every rotation of A: all the rallies B serves.
    const total = BASE_ORDER.reduce(
      (sum, tag) => sum + measureConstraint(analysis, { ...AVOID, theirServerKey: `b${tag}`, against: { weakestN: 6 } }, ctx).visits,
      0,
    );
    expect(total).toBeCloseTo(visitsOf(analysis, [1, 3, 5, 7, 9, 11]), 9);
  });

  it('the N weakest reception rotations are those of weakReceptionRotations of A', () => {
    const weakest = weakReceptionRotations(A, params).map((entry) => entry.rotation);
    const one = measureConstraint(analysis, { ...AVOID, against: { weakestN: 1 } }, ctx);
    expect(one.targetRotations).toEqual([0]);
    expect(one.phases).toEqual([1]);
    const three = measureConstraint(analysis, { ...AVOID, against: { weakestN: 3 } }, ctx);
    expect(three.targetRotations).toEqual(weakest.slice(0, 3));
    expect(measureConstraint(analysis, { ...AVOID, against: { weakestN: 99 } }, ctx).targetRotations).toHaveLength(6);
  });

  it('changing the first serve moves the server onto the adjacent rotation of A', () => {
    // A serves first: he serves against the start rotation of A. B serves first: against the next one.
    for (const ra0 of ROTATION_INDEXES) {
      const next = ((ra0 + 1) % 6) as RotationIndex;
      const aFirst = analyze(ra0, 3, true);
      const bFirst = analyze(ra0, 3, false);
      expect(measureConstraint(aFirst, { ...AVOID, against: { rotations: [ra0] } }, ctx).phases).toEqual([1]);
      expect(measureConstraint(aFirst, { ...AVOID, against: { rotations: [next] } }, ctx).phases).toEqual([]);
      expect(measureConstraint(bFirst, { ...AVOID, against: { rotations: [next] } }, ctx).phases).toEqual([2]);
      expect(measureConstraint(bFirst, { ...AVOID, against: { rotations: [ra0] } }, ctx).phases).toEqual([]);
    }
  });
});

describe('measureConstraint: attack', () => {
  // Same cycle as above. "aOH1" is in the front row in rotation indexes 0, 4, 5 of A and "bOPP" in 0, 1, 2 of B:
  // after the exchange the outside hitter (place 4) faces the opposite (place 2) in phases 8 (4,1), 9 (4,2), 10 (5,2).
  const analysis = analyze(0, 3, true);

  it('my attacker against their blocker: the phases where the two face each other after the exchange', () => {
    const measure = measureConstraint(analysis, ATTACK, ctx);
    expect(measure).toMatchObject({ goal: 'maximize', resolved: true, phases: [8, 9, 10], serverKey: null, targetRotations: [] });
    expect(measure.visits).toBeCloseTo(visitsOf(analysis, [8, 9, 10]), 12);
    expect(measure.n).toBe(Math.round(measure.visits));
    // In the rotation order they would not face each other in phase 8: aOH1 is in position 4 and bOPP in 3.
    expect(analysis.phases[8].sides.A.slots.find((slot) => slot.playerKey === 'aOH1')?.courtPosition).toBe(4);
    expect(analysis.phases[8].sides.B.slots.find((slot) => slot.playerKey === 'bOPP')?.courtPosition).toBe(3);
  });

  it('is the same number as the key encounter of the analysis, in both directions', () => {
    for (const [ra0, aFirst] of [[0, true], [2, false], [5, true]] as Array<[RotationIndex, boolean]>) {
      const other = analyze(ra0, 3, aFirst);
      const attack = other.keyEncounters.find((encounter) =>
        encounter.kind === 'attackerVsBlocker' && encounter.team === 'A' && encounter.attackerKey === 'aOH1' && encounter.blockerKey === 'bOPP');
      expect(measureConstraint(other, ATTACK, ctx).visits).toBeCloseTo(attack?.visits ?? 0, 12);
      const block = other.keyEncounters.find((encounter) =>
        encounter.kind === 'attackerVsBlocker' && encounter.team === 'B' && encounter.attackerKey === 'bOH1' && encounter.blockerKey === 'aOPP');
      expect(measureConstraint(other, BLOCK, ctx).visits).toBeCloseTo(block?.visits ?? 0, 12);
      expect(measureConstraint(other, BLOCK, ctx).goal).toBe('maximize');
    }
  });

  it('a setter is never the attacker, but he can be the blocker', () => {
    // The setter of A at the net (place 2) faces the outside hitter of B in place 4.
    const asAttacker = measureConstraint(analysis, { ...ATTACK, myPlayerKey: 'aS', theirPlayerKey: 'bOH1' }, ctx);
    const asBlocker = measureConstraint(analysis, { ...ATTACK, myPlayerKey: 'aS', theirPlayerKey: 'bOH1', role: 'blocker' }, ctx);
    expect(asAttacker).toMatchObject({ resolved: true, visits: 0, phases: [] });
    expect(asBlocker.resolved).toBe(true);
    expect(asBlocker.visits).toBeGreaterThan(0);
    // Two players who never stand in front of each other (outside hitter in 4, outside hitter in 4).
    expect(measureConstraint(analysis, { ...ATTACK, theirPlayerKey: 'bOH1' }, ctx)).toMatchObject({ resolved: true, visits: 0 });
  });
});

describe('measureConstraint: seekServer', () => {
  it('the best server is the one with the highest efficiency among those with the minimum serves', () => {
    expect(bestServerOf(A)).toMatchObject({ playerKey: 'aMB2', serves: RALLIES, rotations: [2] });
    expect(bestServerOf(A)?.efficiency).toBe(A.rotations[2].server?.efficiency);
    // Equal efficiencies: the lower key.
    expect(bestServerOf(B)?.playerKey).toBe('bMB1');
    // Nobody has the minimum number of serves.
    const fewServes = buildTeamProfile(teamRallies({ prefix: 'a' }), playersOf({ prefix: 'a' }), { ...params, minServes: RALLIES + 1 });
    expect(bestServerOf(fewServes)).toBeNull();
    expect(bestServerOf(team({ prefix: 'a', byPlayer: false }))).toBeNull();
  });

  it('counts the rallies he serves against their weakest reception rotations', () => {
    // A serves first: rotation index 2 of A serves in phase 4, against rotation index 5 of B, the weakest in reception.
    const analysis = analyze(0, 3, true);
    const measure = measureConstraint(analysis, SEEK, ctx);
    expect(measure).toMatchObject({ goal: 'maximize', resolved: true, phases: [4], serverKey: 'aMB2', targetRotations: [5] });
    expect(analysis.phases[4]).toMatchObject({ aServes: true, ra: 2, rb: 5 });
    expect(measure.visits).toBeCloseTo(analysis.phases[4].visits, 12);
    // From the next start he serves against another rotation of B.
    expect(measureConstraint(analyze(1, 3, true), SEEK, ctx)).toMatchObject({ resolved: true, visits: 0, phases: [] });
    // With all six rotations as the target: every rally he serves.
    expect(measureConstraint(analyze(1, 3, true), { ...SEEK, against: { weakestN: 6 } }, ctx).phases).toEqual([2]);
  });

  it('the server the coach picked is the one measured, against the rotations he chose', () => {
    const analysis = analyze(0, 3, true);
    // The picked server is the best one: same as without a choice.
    expect(measureConstraint(analysis, { ...SEEK, myServerKey: 'aMB2' }, ctx)).toMatchObject({ resolved: true, phases: [4], serverKey: 'aMB2' });
    // Chosen rotations of theirs instead of the weakest ones.
    expect(measureConstraint(analysis, { ...SEEK, myServerKey: 'aMB2', against: { rotations: [5] } }, ctx)).toMatchObject({ resolved: true, phases: [4], targetRotations: [5] });
    expect(measureConstraint(analysis, { ...SEEK, myServerKey: 'aMB2', against: { rotations: [0] } }, ctx)).toMatchObject({ resolved: true, phases: [] });
    // An athlete who serves in no rotation cannot be followed.
    expect(measureConstraint(analysis, { ...SEEK, myServerKey: 'nobody' }, ctx)).toMatchObject({ resolved: false, unresolvedReason: 'unknownServer' });
  });
});

describe('measureConstraint: missing data', () => {
  const analysis = analyze(0, 3, true);

  it('an unknown player, a player who never plays and a player with no place at the net are not resolved', () => {
    expect(measureConstraint(analysis, UNKNOWN, ctx)).toMatchObject({ resolved: false, unresolvedReason: 'unknownPlayer', visits: 0, n: 0, phases: [], goal: 'maximize' });
    expect(measureConstraint(analysis, { ...ATTACK, theirPlayerKey: 'nobody' }, ctx)).toMatchObject({ resolved: false, unresolvedReason: 'unknownPlayer' });
    expect(measureConstraint(analysis, { ...ATTACK, myPlayerKey: 'aBench' }, ctx)).toMatchObject({ resolved: false, unresolvedReason: 'playerNotInLineup' });

    const noRoles = team({ prefix: 'b', withRoles: false });
    const noRolesCtx: ConstraintContext = { A, B: noRoles, params };
    expect(measureConstraint(analyze(0, 3, true, { B: noRoles }), ATTACK, noRolesCtx)).toMatchObject({ resolved: false, unresolvedReason: 'netPlaceUnknown' });
  });

  it('a team not scouted by player resolves nothing that needs its players', () => {
    const unscouted = team({ prefix: 'b', byPlayer: false });
    const againstUnscouted = analyze(0, 3, true, { B: unscouted });
    const unscoutedCtx: ConstraintContext = { A, B: unscouted, params };
    expect(measureConstraint(againstUnscouted, ATTACK, unscoutedCtx)).toMatchObject({ resolved: false, unresolvedReason: 'unknownPlayer' });
    expect(measureConstraint(againstUnscouted, AVOID, unscoutedCtx)).toMatchObject({ resolved: false, unresolvedReason: 'unknownServer', goal: 'minimize' });
    // Its reception by rotation is known all the same: my best server can still be aimed at it.
    expect(measureConstraint(againstUnscouted, SEEK, unscoutedCtx).resolved).toBe(true);

    const mine = team({ prefix: 'a', byPlayer: false });
    expect(measureConstraint(analyze(0, 3, true, { A: mine }), SEEK, { A: mine, B, params })).toMatchObject({ resolved: false, unresolvedReason: 'noQualifiedServer' });
  });

  it('a server who serves in no rotation, an empty list of rotations and a team with no reception are not resolved', () => {
    expect(measureConstraint(analysis, { ...AVOID, theirServerKey: 'aOH1' }, ctx)).toMatchObject({ resolved: false, unresolvedReason: 'unknownServer' });
    expect(measureConstraint(analysis, { ...AVOID, against: { rotations: [] } }, ctx)).toMatchObject({ resolved: false, unresolvedReason: 'noRotations' });
    expect(measureConstraint(analysis, { ...AVOID, against: { weakestN: 0 } }, ctx)).toMatchObject({ resolved: false, unresolvedReason: 'noRotations' });
    expect(measureConstraint(analysis, { ...SEEK, against: { weakestN: Number.NaN } }, ctx)).toMatchObject({ resolved: false, unresolvedReason: 'noRotations' });

    const neverReceived = team({ prefix: 'b', onlyServing: true });
    expect(neverReceived.teamCp).toBeNull();
    const measure = measureConstraint(analyze(0, 3, true, { B: neverReceived }), SEEK, { A, B: neverReceived, params });
    expect(measure).toMatchObject({ resolved: false, unresolvedReason: 'noReceptionData', serverKey: 'aMB2' });
  });

  it('the N weakest reception rotations never include a rotation that did not receive', () => {
    // B never received in P1 and P4 (indexes 0 and 3): their rate is the team average (52.5%), below the 60% of
    // the three good rotations, but it stands for no rally. P6 (index 1) is the only rotation known to be weak.
    const partial = team({
      prefix: 'b',
      cp: [0.6, 0.3, 0.6, 0.6, 0.6, 0.6],
      reception: (rotation) => (rotation === 1 ? '=-' : '#+'),
      neverReceives: [0, 3],
    });
    expect(partial.rotations.map((rotation) => rotation.cpRallies)).toEqual([0, RALLIES, RALLIES, 0, RALLIES, RALLIES]);
    expect(partial.rotations[0].cp).toBeCloseTo(0.525, 12);
    const partialCtx: ConstraintContext = { A, B: partial, params };
    const partialAnalysis = analyze(0, 3, true, { B: partial });
    const targets = (weakestN: number): RotationIndex[] =>
      measureConstraint(partialAnalysis, { ...SEEK, against: { weakestN } }, partialCtx).targetRotations;
    expect(targets(1)).toEqual([1]);
    expect(targets(2)).toEqual([1, 2]);
    // Four rotations received: asking for more gives those four, weakest first.
    expect(targets(6)).toEqual([1, 2, 4, 5]);
    expect(measureConstraint(partialAnalysis, { ...SEEK, against: { weakestN: 6 } }, partialCtx).resolved).toBe(true);
    // The same for the rotations of A that their server should not find.
    const mine = team({ prefix: 'a', cp: [0.6, 0.3, 0.6, 0.6, 0.6, 0.6], neverReceives: [0, 3] });
    const avoid = measureConstraint(analyze(0, 3, true, { A: mine }), { ...AVOID, against: { weakestN: 2 } }, { A: mine, B, params });
    expect(avoid).toMatchObject({ resolved: true, targetRotations: [1, 2] });
  });

  it('a libero is in the lineups but never at the net: resolved, and it never happens', () => {
    const withLibero = team({ prefix: 'a', withLibero: true });
    const liberoAnalysis = analyze(0, 3, true, { A: withLibero });
    expect(liberoAnalysis.phases.some((phase) => phase.sides.A.slots.some((slot) => slot.playerKey === 'aL'))).toBe(true);
    const measure = measureConstraint(liberoAnalysis, { ...ATTACK, myPlayerKey: 'aL' }, { A: withLibero, B, params });
    expect(measure).toMatchObject({ resolved: true, visits: 0, phases: [] });
  });
});

describe('evaluateStarts', () => {
  const evaluate = (constraints: Constraint[], aServesFirst = true, rb0: RotationIndex = 3): StartEvaluation[] =>
    evaluateStarts({ A, B, rb0, aServesFirst, constraints, params, names: { A: 'Home', B: 'Guests' } });
  const tenths = (winProbA: number): number => Math.round(winProbA * 1000);

  it('gives the six starts in rotation order, each with its analysis and the win probability of the engine', () => {
    const starts = evaluate([ATTACK, AVOID]);
    expect(starts.map((start) => start.ra0)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(starts.map((start) => start.setterPosition)).toEqual([...ROTATION_SETTER_POSITIONS]);
    for (const start of starts) {
      expect(start.winProbA).toBeCloseTo(setWinProb(A, B, start.ra0, 3, true, M), 9);
      expect(start.analysis).toMatchObject({ ra0: start.ra0, rb0: 3, aServesFirst: true, names: { A: 'Home', B: 'Guests' } });
      expect(start.analysis.winProbA).toBe(start.winProbA);
      expect(start.constraints.map((entry) => entry.constraint)).toEqual([ATTACK, AVOID]);
      for (const entry of start.constraints) expect(entry.measure).toEqual(measureConstraint(start.analysis, entry.constraint, ctx));
    }
    expect(evaluateStarts({ A, B, rb0: 3, aServesFirst: true, constraints: [], params, target: 15 })[0].analysis.target).toBe(15);
  });

  it('the system of each team reaches the analysis of every start', () => {
    const provider = (label: string): SchemeProvider => ({
      dots: () => COURT_POSITIONS.map((courtPosition) => ({ courtPosition, x: courtPosition, y: 0, roleLabel: `${label}${courtPosition}` })),
    });
    const starts = evaluateStarts({ A, B, rb0: 3, aServesFirst: true, constraints: [], params, schemes: { A: provider('A'), B: provider('B') } });
    for (const start of starts) {
      const first = start.analysis.phases[0];
      expect(first.sides.A.scheme?.dots.map((dot) => dot.roleLabel)).toEqual(['A1', 'A2', 'A3', 'A4', 'A5', 'A6']);
      expect(first.sides.B.scheme?.dots.map((dot) => dot.roleLabel)).toEqual(['B1', 'B2', 'B3', 'B4', 'B5', 'B6']);
    }
    // Without them (and without params.scheme) no scheme is known.
    expect(evaluate([])[0].analysis.phases[0].sides.A.scheme).toBeNull();
  });

  it('deltaVsBest is the distance in points from the best start, never positive, and the weak rotation is a bad start', () => {
    const starts = evaluate([]);
    const best = Math.max(...starts.map((start) => tenths(start.winProbA)));
    for (const start of starts) {
      expect(start.deltaVsBest).toBeLessThanOrEqual(0);
      expect(start.deltaVsBest).toBeCloseTo((tenths(start.winProbA) - best) / 10, 9);
      expect(start.bestForWinProb).toBe(start.deltaVsBest === 0);
      // With no constraint only the win probability counts.
      expect(start.paretoOptimal).toBe(start.bestForWinProb);
      expect(start.tradeoffs).toEqual([]);
      expect(start.bestForConstraint).toEqual([]);
    }
    expect(starts.filter((start) => start.bestForWinProb).map((start) => start.ra0)).toEqual([1]);
    expect(starts[0].deltaVsBest).toBeLessThan(-3);
  });

  it('maximize: the best start has the most expected rallies and the gap of the others is negative', () => {
    const starts = evaluate([ATTACK]);
    const values = starts.map((start) => start.constraints[0].measure.n);
    const highest = Math.max(...values);
    starts.forEach((start, index) => {
      const entry = start.constraints[0];
      expect(entry.measure.goal).toBe('maximize');
      expect(entry).toMatchObject({ compared: true, differs: true, bestN: highest, gap: values[index] - highest, isBest: values[index] === highest });
      expect(entry.gap).toBeLessThanOrEqual(0);
      expect(start.bestForConstraint).toEqual(entry.isBest ? ['att'] : []);
    });
    expect(starts.filter((start) => start.constraints[0].isBest).map((start) => start.ra0)).toEqual([2]);
  });

  it('minimize: the best starts have the fewest expected rallies and the gap of the others is positive', () => {
    const starts = evaluate([AVOID]);
    const values = starts.map((start) => start.constraints[0].measure.n);
    // Their server meets rotation index 0 of A only when A starts there (A serving first).
    expect(values.map((value) => value > 0)).toEqual([true, false, false, false, false, false]);
    starts.forEach((start, index) => {
      const entry = start.constraints[0];
      expect(entry.measure.goal).toBe('minimize');
      expect(entry).toMatchObject({ compared: true, differs: true, bestN: 0, gap: values[index], isBest: values[index] === 0 });
      expect(entry.gap).toBeGreaterThanOrEqual(0);
    });
    expect(starts.map((start) => start.bestForConstraint.length)).toEqual([0, 1, 1, 1, 1, 1]);
    // B serving first: he serves against the rotation after the start of A, so the start to avoid moves to P2 (index 5).
    expect(evaluate([AVOID], false).map((start) => start.constraints[0].measure.n > 0)).toEqual([false, false, false, false, false, true]);
  });

  it('a compromise appears when the best start for a constraint is not the best for the win probability', () => {
    const starts = evaluate([ATTACK]);
    // Best win probability from P6 (index 1), most "aOH1 against bOPP" from P5 (index 2).
    const [winner, attacker] = [starts[1], starts[2]];
    expect(winner.bestForWinProb).toBe(true);
    expect(attacker.bestForConstraint).toEqual(['att']);
    expect(attacker.deltaVsBest).toBeLessThan(0);

    expect(attacker.tradeoffs).toHaveLength(1);
    expect(attacker.tradeoffs[0]).toEqual({
      key: 'matchup.start.tradeoff.constraintBest.attacker',
      tone: 'info',
      params: {
        aName: 'Home',
        bName: 'Guests',
        constraintId: 'att',
        priority: 1,
        setterPosition: 5,
        n: attacker.constraints[0].measure.n,
        winProbability: tenths(attacker.winProbA) / 10,
        bestWinProbability: tenths(winner.winProbA) / 10,
        delta: attacker.deltaVsBest,
        bestSetterPosition: 6,
        myKey: 'aOH1',
        myJersey: '7',
        theirKey: 'bOPP',
        theirJersey: '9',
      },
    });

    expect(winner.tradeoffs).toHaveLength(1);
    expect(winner.tradeoffs[0]).toEqual({
      key: 'matchup.start.tradeoff.winProbabilityBest.attacker',
      tone: 'info',
      params: {
        aName: 'Home',
        bName: 'Guests',
        constraintId: 'att',
        priority: 1,
        setterPosition: 6,
        n: winner.constraints[0].measure.n,
        winProbability: tenths(winner.winProbA) / 10,
        bestN: attacker.constraints[0].measure.n,
        gap: winner.constraints[0].measure.n - attacker.constraints[0].measure.n,
        bestSetterPosition: 5,
        myKey: 'aOH1',
        myJersey: '7',
        theirKey: 'bOPP',
        theirJersey: '9',
      },
    });
    expect(winner.constraints[0].gap).toBeLessThan(0);

    // The other four starts are best at nothing: no compromise to show.
    for (const index of [0, 3, 4, 5]) expect(starts[index].tradeoffs).toEqual([]);
  });

  it('no compromise when the same start is the best for both', () => {
    // B serving first, the start with the best win probability (P6) is also the one with most "aOH1 against bOPP".
    const starts = evaluate([ATTACK], false);
    expect(starts[1].bestForWinProb).toBe(true);
    expect(starts[1].bestForConstraint).toEqual(['att']);
    for (const start of starts) expect(start.tradeoffs).toEqual([]);
  });

  it('no compromise on a constraint that the start with the best win probability already satisfies as well as any other', () => {
    // Their server meets rotation index 0 of A only when A starts there: five starts tie at 0 rallies, and one of
    // them (P6) is also the best for the win probability. Keeping him away costs nothing: nothing to write.
    const starts = evaluate([AVOID]);
    expect(starts[1].bestForWinProb).toBe(true);
    expect(starts[1].constraints[0]).toMatchObject({ isBest: true, differs: true });
    expect(starts.filter((start) => start.constraints[0].isBest && !start.bestForWinProb).map((start) => start.ra0)).toEqual([2, 3, 4, 5]);
    for (const start of starts) expect(start.tradeoffs).toEqual([]);
    // The facts stay: who is best for the constraint, and the Pareto flags.
    expect(starts.map((start) => start.bestForConstraint)).toEqual([[], ['avoid'], ['avoid'], ['avoid'], ['avoid'], ['avoid']]);
    expect(starts.map((start) => start.paretoOptimal)).toEqual([false, true, false, false, false, false]);

    // Next to a constraint that is a real compromise, only that one is written.
    const mixed = evaluate([AVOID, ATTACK]);
    expect(mixed[1].tradeoffs.map((message) => message.key)).toEqual(['matchup.start.tradeoff.winProbabilityBest.attacker']);
    expect(mixed[2].tradeoffs.map((message) => message.key)).toEqual(['matchup.start.tradeoff.constraintBest.attacker']);
    for (const index of [0, 3, 4, 5]) expect(mixed[index].tradeoffs).toEqual([]);
  });

  it('compromises are sorted by priority, name the server and the rotations, and follow the catalogue', () => {
    // Their server serves against the start rotation of A (A serving first): with P6 (index 1, the best win
    // probability) and P4 (index 3) as the rotations to protect, the best start is one of the two he finds.
    const constraints: Constraint[] = [
      { ...SEEK, priority: 3 },
      { ...BLOCK, priority: 2 },
      { ...ATTACK, priority: 1 },
      { ...AVOID, against: { rotations: [3, 1] }, priority: 2 },
    ];
    const starts = evaluate(constraints);
    expect(starts.map((start) => start.constraints[3].measure.n > 0)).toEqual([false, true, false, true, false, false]);
    // P6 has the best win probability and is the best for none of the four constraints.
    expect(starts[1].tradeoffs.map((message) => message.key)).toEqual([
      'matchup.start.tradeoff.winProbabilityBest.attacker',
      'matchup.start.tradeoff.winProbabilityBest.blocker',
      'matchup.start.tradeoff.winProbabilityBest.avoidServer',
      'matchup.start.tradeoff.winProbabilityBest.seekServer',
    ]);
    const exposed = starts[1].tradeoffs.find((message) => message.key === 'matchup.start.tradeoff.winProbabilityBest.avoidServer');
    expect(exposed?.params).toMatchObject({
      constraintId: 'avoid', serverKey: 'bOH2', serverJersey: '11', rotations: '6,4', setterPosition: 6,
      n: starts[1].constraints[3].measure.n, bestN: 0, gap: starts[1].constraints[3].measure.n,
    });
    // P1 is where my best server meets their weakest reception rotation.
    const seek = starts[0].tradeoffs.find((message) => message.key === 'matchup.start.tradeoff.constraintBest.seekServer');
    expect(seek?.params).toMatchObject({ constraintId: 'seek', serverKey: 'aMB2', serverJersey: '12', rotations: '2', setterPosition: 1 });
    // P5 keeps their server away from both rotations, at a lower win probability than P6, which does not.
    const avoid = starts[2].tradeoffs.find((message) => message.key === 'matchup.start.tradeoff.constraintBest.avoidServer');
    expect(avoid?.params).toMatchObject({
      constraintId: 'avoid', serverKey: 'bOH2', serverJersey: '11', rotations: '6,4', n: 0,
      setterPosition: 5, bestSetterPosition: 6, delta: starts[2].deltaVsBest,
    });
    expect(starts[2].deltaVsBest).toBeLessThan(0);
    // P4 is the other start he finds, and it is best at nothing else here: no sentence about him.
    expect(starts[3].tradeoffs.some((message) => message.key.endsWith('.avoidServer'))).toBe(false);

    const seen = new Set<string>();
    for (const aServesFirst of [true, false]) {
      for (const start of evaluate(constraints, aServesFirst)) {
        for (const message of start.tradeoffs) {
          seen.add(message.key);
          const names = MATCHUP_START_MESSAGES[message.key as keyof typeof MATCHUP_START_MESSAGES];
          expect(names, message.key).toBeDefined();
          expect(Object.keys(message.params).sort()).toEqual([...names].sort());
          expect(message.tone).toBe('info');
          expect(JSON.stringify(message)).not.toContain(String.fromCharCode(0x2014));
        }
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(6);
  });

  it('paretoOptimal: a start is flagged when no other start is at least as good on everything and better on something', () => {
    const starts = evaluate([ATTACK]);
    // P6 (best win probability) and P5 (most attacks in front of bOPP, a little less win probability) are the two
    // efficient choices; every other start is worse than one of them on both criteria.
    expect(starts.map((start) => start.paretoOptimal)).toEqual([false, true, true, false, false, false]);

    // The same flags from an independent pairwise check, on several sets of constraints and both first serves.
    for (const constraints of [[ATTACK], [AVOID], [ATTACK, AVOID], [SEEK, BLOCK], [ATTACK, BLOCK, AVOID, SEEK]]) {
      for (const aServesFirst of [true, false]) {
        const evaluated = evaluate(constraints, aServesFirst);
        const scores = evaluated.map((start) => [
          tenths(start.winProbA),
          ...start.constraints.map((entry) => (entry.measure.goal === 'maximize' ? entry.measure.n : -entry.measure.n)),
        ]);
        evaluated.forEach((start, own) => {
          const dominated = scores.some((other, index) =>
            index !== own && other.every((value, k) => value >= scores[own][k]) && other.some((value, k) => value > scores[own][k]));
          expect(start.paretoOptimal).toBe(!dominated);
        });
        expect(evaluated.some((start) => start.paretoOptimal)).toBe(true);
        // The best start for the win probability with the best constraints among its equals is always efficient.
        expect(evaluated.filter((start) => start.bestForWinProb).some((start) => start.paretoOptimal)).toBe(true);
      }
    }
    // A constraint to minimize: P1 (weak start, and the only one where their server finds my weak rotation) is dominated.
    expect(evaluate([AVOID])[0].paretoOptimal).toBe(false);
  });

  it('an unresolved constraint is reported as such and takes no part in the comparison', () => {
    const alone = evaluate([UNKNOWN]);
    for (const start of alone) {
      const entry = start.constraints[0];
      expect(entry.measure).toMatchObject({ resolved: false, unresolvedReason: 'unknownPlayer', visits: 0 });
      expect(entry).toMatchObject({ compared: false, bestN: null, gap: null, isBest: false, differs: false });
      expect(start.bestForConstraint).toEqual([]);
      expect(start.tradeoffs).toEqual([]);
      // Only the win probability is left.
      expect(start.paretoOptimal).toBe(start.bestForWinProb);
    }
    const withIt = evaluate([UNKNOWN, ATTACK]);
    const without = evaluate([ATTACK]);
    expect(withIt.map((start) => start.paretoOptimal)).toEqual(without.map((start) => start.paretoOptimal));
    expect(withIt.map((start) => start.bestForConstraint)).toEqual(without.map((start) => start.bestForConstraint));
    expect(withIt.map((start) => start.tradeoffs)).toEqual(without.map((start) => start.tradeoffs));
  });

  it('a constraint that gives the same number from every start names no best start', () => {
    // Two average teams, and one server of B against all six rotations of A: he serves one phase of the cycle,
    // the same one wherever A starts.
    const always: Constraint = { ...AVOID, id: 'always', against: { weakestN: 6 } };
    const starts = evaluateStarts({ A: team({ prefix: 'a' }), B: team({ prefix: 'b' }), rb0: 3, aServesFirst: true, constraints: [always], params });
    expect(new Set(starts.map((start) => start.constraints[0].measure.n)).size).toBe(1);
    for (const start of starts) {
      expect(start.constraints[0].measure.n).toBeGreaterThan(0);
      expect(start.constraints[0]).toMatchObject({ compared: true, differs: false, isBest: true, gap: 0 });
      expect(start.bestForConstraint).toEqual([]);
      expect(start.tradeoffs).toEqual([]);
    }
  });
});

describe('rankStartsAgainstDistribution', () => {
  const flat = (cp: number[], bp: number[]): EngineTeam => ({ rot: cp.map((value, index) => ({ cp: value, bp: bp[index] })) });
  const AVERAGE = flat([0.6, 0.6, 0.6, 0.6, 0.6, 0.6], [0.4, 0.4, 0.4, 0.4, 0.4, 0.4]);
  // One rotation with a very strong serve.
  const SERVER = flat([0.6, 0.6, 0.6, 0.6, 0.6, 0.6], [0.7, 0.4, 0.4, 0.4, 0.4, 0.4]);
  // One rotation very weak in side-out.
  const LEAKY = flat([0.3, 0.6, 0.6, 0.6, 0.6, 0.6], [0.4, 0.4, 0.4, 0.4, 0.4, 0.4]);
  const engineParams = { referenceCp: M };

  it('normalizes the weights: positive entries only, the same rotation added up, rotation order', () => {
    expect(normalizeRbDistribution([{ rb0: 3, weight: 1 }, { rb0: 0, weight: 2 }, { rb0: 3, weight: 1 }, { rb0: 5, weight: 0 }, { rb0: 4, weight: -2 }]))
      .toEqual([{ rb0: 0, probability: 0.5 }, { rb0: 3, probability: 0.5 }]);
    expect(normalizeRbDistribution([])).toEqual([]);
    expect(normalizeRbDistribution(UNIFORM_RB_DISTRIBUTION).map((entry) => entry.probability)).toEqual([1 / 6, 1 / 6, 1 / 6, 1 / 6, 1 / 6, 1 / 6]);
    expect(rankStartsAgainstDistribution({ A, B, rbDistribution: [{ rb0: 2, weight: 0 }], aServesFirst: true, params })).toEqual([]);
  });

  it('with a single rotation it is setWinProb against that rotation', () => {
    for (const aServesFirst of [true, false]) {
      for (const target of [25, 15]) {
        const ranking = rankStartsAgainstDistribution({ A, B, rbDistribution: [{ rb0: 3, weight: 7 }], aServesFirst, params, target, samples: 7 });
        expect(ranking.map((row) => row.ra0).sort()).toEqual([0, 1, 2, 3, 4, 5]);
        for (const row of ranking) {
          const exact = setWinProb(A, B, row.ra0, 3, aServesFirst, M, target);
          expect(row.expected).toBeCloseTo(exact, 12);
          expect(row.worst).toBe(exact);
          expect(row.best).toBe(exact);
          expect(row).toMatchObject({ spread: 0, worstRb0: 3, bestRb0: 3, samples: 7, setterPosition: ROTATION_SETTER_POSITIONS[row.ra0] });
          expect(row.byRb0).toEqual([{ rb0: 3, probability: 1, winProbA: exact }]);
        }
        for (let index = 1; index < ranking.length; index += 1) expect(ranking[index - 1].expected).toBeGreaterThanOrEqual(ranking[index].expected);
      }
    }
    // The same numbers as the full analysis of the starts.
    const starts = evaluateStarts({ A, B, rb0: 3, aServesFirst: true, constraints: [], params });
    const ranking = rankStartsAgainstDistribution({ A, B, rbDistribution: [{ rb0: 3, weight: 1 }], aServesFirst: true, params });
    for (const row of ranking) expect(row.expected).toBeCloseTo(starts[row.ra0].winProbA, 9);
    expect(ranking[0].ra0).toBe(1);
    expect(ranking[0].samples).toBeNull();
  });

  it('expected value and worst case over two starts of B, three sets out of four from P1', () => {
    // B started three times from P1 (index 0) and once from P4 (index 3); P2 (index 5) has no weight and must not count.
    const rbDistribution = [{ rb0: 0, weight: 3 }, { rb0: 3, weight: 1 }, { rb0: 5, weight: 0 }] as const;
    const weak = flat([0.3, 0.6, 0.6, 0.6, 0.6, 0.6], [0.4, 0.4, 0.4, 0.4, 0.4, 0.4]);
    const ranking = rankStartsAgainstDistribution({ A: SERVER, B: weak, rbDistribution, aServesFirst: true, params: engineParams });
    expect(ranking).toHaveLength(6);
    for (const row of ranking) {
      const fromP1 = setWinProb(SERVER, weak, row.ra0, 0, true, M);
      const fromP4 = setWinProb(SERVER, weak, row.ra0, 3, true, M);
      expect(row.expected).toBeCloseTo(0.75 * fromP1 + 0.25 * fromP4, 12);
      expect(row.worst).toBe(Math.min(fromP1, fromP4));
      expect(row.best).toBe(Math.max(fromP1, fromP4));
      expect(row.worstRb0).toBe(fromP1 < fromP4 ? 0 : 3);
      expect(row.bestRb0).toBe(fromP1 < fromP4 ? 3 : 0);
      expect(row.spread).toBeCloseTo(Math.abs(fromP1 - fromP4), 12);
      expect(row.byRb0.map((entry) => entry.rb0)).toEqual([0, 3]);
      expect(row.worst).toBeLessThanOrEqual(row.expected);
      expect(row.expected).toBeLessThanOrEqual(row.best);
    }
    for (let index = 1; index < ranking.length; index += 1) expect(ranking[index - 1].expected).toBeGreaterThanOrEqual(ranking[index].expected);
    // Starting in P1, the strong server of A serves the first rallies of the set against the weak reception of P1 of B:
    // the best start on average, but its worst case is against the other start of B.
    expect(ranking[0]).toMatchObject({ ra0: 0, worstRb0: 3, bestRb0: 0 });
    // The scale of the weights does not matter.
    const scaled = rankStartsAgainstDistribution({
      A: SERVER, B: weak, rbDistribution: [{ rb0: 0, weight: 0.75 }, { rb0: 3, weight: 0.25 }], aServesFirst: true, params: engineParams,
    });
    scaled.forEach((row, index) => {
      expect(row.ra0).toBe(ranking[index].ra0);
      expect(row.expected).toBeCloseTo(ranking[index].expected, 12);
    });
  });

  it('a team with six equal rotations does not care where the other starts', () => {
    // B is the same in every rotation: whatever the distribution, each start of A has one value only.
    const ranking = rankStartsAgainstDistribution({ A: LEAKY, B: AVERAGE, rbDistribution: UNIFORM_RB_DISTRIBUTION, aServesFirst: true, params: engineParams });
    for (const row of ranking) {
      expect(row.spread).toBeCloseTo(0, 12);
      expect(row.expected).toBeCloseTo(setWinProb(LEAKY, AVERAGE, row.ra0, 0, true, M), 12);
    }
    // A is the same in every rotation: the six starts are worth the same, and the order falls back to the rotation order.
    const same = rankStartsAgainstDistribution({ A: AVERAGE, B: LEAKY, rbDistribution: [{ rb0: 2, weight: 1 }], aServesFirst: false, params: engineParams });
    for (const row of same) expect(row.expected).toBeCloseTo(same[0].expected, 12);
  });

  it('both first serves: tells whether the recommended start is the same', () => {
    const rbDistribution = [{ rb0: 0, weight: 3 }, { rb0: 3, weight: 1 }] as const;
    // A weak side-out rotation: the best start is the one that meets it as late as possible, whoever serves first.
    const leaky = rankStartsBothServeCases({ A: LEAKY, B: AVERAGE, rbDistribution, params: engineParams, samples: 4 });
    expect(leaky.aFirst).toEqual(rankStartsAgainstDistribution({ A: LEAKY, B: AVERAGE, rbDistribution, aServesFirst: true, params: engineParams, samples: 4 }));
    expect(leaky.bFirst).toEqual(rankStartsAgainstDistribution({ A: LEAKY, B: AVERAGE, rbDistribution, aServesFirst: false, params: engineParams, samples: 4 }));
    expect(leaky).toMatchObject({ sameBest: true, bestAFirst: [1], bestBFirst: [1], commonBest: [1] });
    expect(leaky.aFirst[0].ra0).toBe(1);
    expect(leaky.bFirst[0].ra0).toBe(1);

    // A strong serving rotation: serving first A starts in it, receiving first A starts one rotation before it.
    const server = rankStartsBothServeCases({ A: SERVER, B: AVERAGE, rbDistribution, params: engineParams });
    expect(server).toMatchObject({ sameBest: false, bestAFirst: [0], bestBFirst: [5], commonBest: [] });
    expect(server.aFirst[0].ra0).toBe(0);
    expect(server.bFirst[0].ra0).toBe(5);

    // Two average teams: every start is worth the same in both cases.
    const even = rankStartsBothServeCases({ A: AVERAGE, B: AVERAGE, rbDistribution, params: engineParams });
    expect(even).toMatchObject({ sameBest: true, bestAFirst: [0, 1, 2, 3, 4, 5], bestBFirst: [0, 1, 2, 3, 4, 5] });

    // No distribution: nothing to rank, nothing to recommend.
    expect(rankStartsBothServeCases({ A: LEAKY, B: AVERAGE, rbDistribution: [], params: engineParams }))
      .toEqual({ aFirst: [], bFirst: [], bestAFirst: [], bestBFirst: [], commonBest: [], sameBest: false });
  });
});

describe('evaluateStarts: the start named as the best one', () => {
  it('is always Pareto optimal, whatever the opponent start, the first serve and the requests', () => {
    const sets: Constraint[][] = [[ATTACK], [AVOID], [ATTACK, AVOID]];
    let checked = 0;
    for (const constraints of sets) {
      for (const aServesFirst of [true, false]) {
        for (const rb0 of [0, 1, 2, 3, 4, 5] as RotationIndex[]) {
          const starts = evaluateStarts({ A, B, rb0, aServesFirst, constraints, params, names: { A: 'Home', B: 'Guests' } });
          for (const start of starts) {
            for (const message of start.tradeoffs) {
              const named = message.params.bestSetterPosition;
              if (typeof named !== 'number') continue;
              const best = starts.find((candidate) => candidate.setterPosition === named);
              expect(best?.paretoOptimal, `rb0 ${rb0} first serve ${aServesFirst}: P${named} named best`).toBe(true);
              checked += 1;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
