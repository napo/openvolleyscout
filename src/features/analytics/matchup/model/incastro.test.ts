// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { makeIndicators } from '../../../scouting/model/indicators';
import type { SkillStats } from '../../../scouting/model/match-stats';
import { pRally, setWinProb, simulateSet } from './engine';
import {
  OUTCOME_LEVEL_STEPS,
  analyzeMatchup,
  facingNetPosition,
  netPositionOfRole,
  outcomeLevelOf,
  phaseSequence,
  type KeyEncounter,
  type MatchupAnalysis,
  type MatchupPhase,
} from './incastro';
import { MATCHUP_ANALYSIS_MESSAGES, matchupMessageParamNames } from './messages';
import { buildTeamProfile, type TeamProfile } from './profile';
import {
  ROTATION_INDEXES,
  ROTATION_SETTER_POSITIONS,
  createMatchupParams,
  nextRotation,
  type CourtPos,
  type EfficiencyFns,
  type EvaluationSymbol,
  type MatchupAction,
  type MatchupMessage,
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
// middle, opposite, outside, middle. At every side-out won each player moves one position back
// (2 -> 1, 1 -> 6 ...), so in rotation index r position p holds the player who started in p + r.
const BASE_ORDER = ['S', 'OH1', 'MB2', 'OPP', 'OH2', 'MB1'] as const;
type Tag = (typeof BASE_ORDER)[number];
const ROLE_OF: Record<Tag, RoleGroup> = { S: 'setter', OH1: 'outside', MB2: 'middle', OPP: 'opposite', OH2: 'outside', MB1: 'middle' };
const JERSEY_OF: Record<Tag, string> = { S: '1', OH1: '7', MB2: '12', OPP: '9', OH2: '11', MB1: '5' };
const tagAt = (rotation: RotationIndex, position: CourtPos): Tag => BASE_ORDER[(position - 1 + rotation) % 6];
const lineupOf = (prefix: string, rotation: RotationIndex): string[] =>
  ([1, 2, 3, 4, 5, 6] as CourtPos[]).map((position) => `${prefix}${tagAt(rotation, position)}`);

function playersOf(prefix: string, withRoles = true): MatchupPlayers {
  const players: Record<string, MatchupPlayers[string]> = {};
  for (const tag of BASE_ORDER) {
    players[`${prefix}${tag}`] = { key: `${prefix}${tag}`, jersey: JERSEY_OF[tag], role: withRoles ? ROLE_OF[tag] : null };
  }
  return players;
}

interface TeamSpec {
  prefix: string;
  /** Side-out and break-point rate of each rotation (one number = the same for all six). */
  cp?: number | number[];
  bp?: number | number[];
  /** Rallies received and rallies served in each rotation: one number for all, or by rotation and side. */
  rallies?: number | ((rotation: RotationIndex, serving: boolean) => number);
  /** False: a team not scouted by player (no lineup, no player keys). */
  byPlayer?: boolean;
  withRoles?: boolean;
  /** Evaluations of the receptions / serves of a rotation, repeated over its rallies. */
  reception?: (rotation: RotationIndex) => string;
  serve?: (rotation: RotationIndex) => string;
  /** Attacks of a rotation: player tag and one evaluation for each attack. */
  attacks?: (rotation: RotationIndex) => Array<{ tag: Tag; evaluations: string }>;
}

const rateOf = (value: number | number[] | undefined, rotation: RotationIndex, fallback: number): number =>
  (Array.isArray(value) ? value[rotation] : value) ?? fallback;

function teamRallies(spec: TeamSpec): TeamRally[] {
  const rallies: TeamRally[] = [];
  const countOf = (rotation: RotationIndex, serving: boolean): number =>
    (typeof spec.rallies === 'function' ? spec.rallies(rotation, serving) : spec.rallies ?? 20);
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
      const count = countOf(rotation, serving);
      const wins = Math.round(rateOf(serving ? spec.bp : spec.cp, rotation, serving ? 1 - M : M) * count);
      const pattern = (serving ? spec.serve?.(rotation) : spec.reception?.(rotation)) ?? '#-';
      for (let index = 0; index < count; index += 1) {
        rallyNumber += 1;
        const actions: MatchupAction[] = [{
          skill: serving ? 'serve' : 'receive',
          playerKey: serving && lineup ? lineup[0] : undefined,
          evaluation: pattern[index % pattern.length] as EvaluationSymbol,
        }];
        // Every attack of the rotation is hung on its first received rally.
        if (!serving && index === 0) actions.push(...attacks);
        rallies.push({ matchId: 'm1', setNumber: 1, rallyNumber, rotation, serving, won: index < wins, lineup, actions });
      }
    }
  }
  return rallies;
}

function team(spec: TeamSpec, teamParams: MatchupParams = params): TeamProfile {
  const players = spec.byPlayer === false ? {} : playersOf(spec.prefix, spec.withRoles ?? true);
  return buildTeamProfile(teamRallies(spec), players, teamParams);
}

const evenA = team({ prefix: 'a' });
const evenB = team({ prefix: 'b' });

const analyze = (
  A: TeamProfile,
  B: TeamProfile,
  ra0: RotationIndex,
  rb0: RotationIndex,
  aServesFirst: boolean,
  extra: { params?: MatchupParams; target?: number; names?: { A: string; B: string } } = {},
): MatchupAnalysis => analyzeMatchup({ A, B, ra0, rb0, aServesFirst, params: extra.params ?? params, target: extra.target, names: extra.names });

const keysOf = (messages: readonly MatchupMessage[]): string[] => messages.map((message) => message.key);
const find = (messages: readonly MatchupMessage[], key: string): MatchupMessage | undefined => messages.find((message) => message.key === key);

describe('fixtures', () => {
  it('the generated teams have exactly the requested rates and are average teams', () => {
    for (const rotation of evenA.rotations) {
      expect(rotation.cp).toBeCloseTo(M, 12);
      expect(rotation.bp).toBeCloseTo(1 - M, 12);
      expect(rotation.usualLineup?.slots).toEqual(lineupOf('a', rotation.rotation));
      expect(rotation.server?.playerKey).toBe(lineupOf('a', rotation.rotation)[0]);
    }
  });
});

describe('phaseSequence', () => {
  // [A serves, rotation index of A, rotation index of B], derived by hand from P1 (0) against P4 (3).
  const A_FIRST: Array<[boolean, number, number]> = [
    [true, 0, 3], // A serves; B wins the side-out and rotates
    [false, 0, 4], // B serves; A wins the side-out and rotates
    [true, 1, 4],
    [false, 1, 5],
    [true, 2, 5],
    [false, 2, 0],
    [true, 3, 0],
    [false, 3, 1],
    [true, 4, 1],
    [false, 4, 2],
    [true, 5, 2],
    [false, 5, 3],
  ];
  const B_FIRST: Array<[boolean, number, number]> = [
    [false, 0, 3], // B serves; A wins the side-out and rotates
    [true, 1, 3], // A serves; B wins the side-out and rotates
    [false, 1, 4],
    [true, 2, 4],
    [false, 2, 5],
    [true, 3, 5],
    [false, 3, 0],
    [true, 4, 0],
    [false, 4, 1],
    [true, 5, 1],
    [false, 5, 2],
    [true, 0, 2],
  ];

  it('matches the hand-derived table when A serves first', () => {
    expect(phaseSequence(0, 3, true).map((step) => [step.aServes, step.ra, step.rb])).toEqual(A_FIRST);
  });

  it('matches the hand-derived table when B serves first', () => {
    expect(phaseSequence(0, 3, false).map((step) => [step.aServes, step.ra, step.rb])).toEqual(B_FIRST);
  });

  it('starts from the given state, alternates the serve and only the receiver rotates, one step, when it wins', () => {
    for (const ra0 of ROTATION_INDEXES) {
      for (const rb0 of ROTATION_INDEXES) {
        for (const aFirst of [true, false]) {
          const steps = phaseSequence(ra0, rb0, aFirst);
          expect(steps).toHaveLength(12);
          expect(steps[0]).toEqual({ index: 0, aServes: aFirst, ra: ra0, rb: rb0 });
          steps.forEach((step, index) => {
            const next = steps[(index + 1) % 12]; // after 12 phases the cycle is back at the start
            expect(step.index).toBe(index);
            expect(next.aServes).toBe(!step.aServes);
            // A serves: B receives, wins the phase and rotates; A keeps its rotation. And the other way round.
            expect(next.ra).toBe(step.aServes ? step.ra : nextRotation(step.ra));
            expect(next.rb).toBe(step.aServes ? nextRotation(step.rb) : step.rb);
          });
        }
      }
    }
  });

  it('each rotation of A meets two adjacent rotations of B, one in BP and one in CP', () => {
    for (const rb0 of ROTATION_INDEXES) {
      for (const aFirst of [true, false]) {
        const steps = phaseSequence(2, rb0, aFirst);
        for (const rotation of ROTATION_INDEXES) {
          const mine = steps.filter((step) => step.ra === rotation);
          expect(mine).toHaveLength(2);
          const serving = mine.find((step) => step.aServes);
          const receiving = mine.find((step) => !step.aServes);
          expect(serving).toBeDefined();
          expect(receiving).toBeDefined();
          // Whoever serves first, in a rotation A receives from the rotation of B that follows the one it serves
          // against: B rotates once between the two phases (A serving first) or five times (B serving first).
          expect(receiving!.rb).toBe(nextRotation(serving!.rb));
          // A serving first: the BP phase of the rotation comes first, right before its CP phase.
          if (aFirst) expect(receiving!.index).toBe(serving!.index + 1);
        }
      }
    }
  });

  it('holds every state the engine visits, and no other', () => {
    const A = team({ prefix: 'a', cp: [0.5, 0.66, 0.58, 0.7, 0.62, 0.54], bp: [0.3, 0.42, 0.36, 0.45, 0.38, 0.33] });
    for (const aFirst of [true, false]) {
      const simulation = simulateSet(A, evenB, 4, 1, aFirst, M);
      const states = new Set(phaseSequence(4, 1, aFirst).map((step) => `${step.ra},${step.rb},${step.aServes}`));
      expect(states.size).toBe(12);
      for (const ra of ROTATION_INDEXES) {
        for (const rb of ROTATION_INDEXES) {
          for (const aServes of [true, false]) {
            const visits = simulation.visits[ra][rb][aServes ? 1 : 0];
            if (states.has(`${ra},${rb},${aServes}`)) expect(visits).toBeGreaterThan(0);
            else expect(visits).toBe(0);
          }
        }
      }
    }
  });
});

describe('analyzeMatchup: probability, visits, phases', () => {
  const uneven = team({ prefix: 'a', cp: [0.5, 0.65, 0.6, 0.7, 0.55, 0.6], bp: [0.3, 0.4, 0.35, 0.45, 0.4, 0.5] });
  const other = team({ prefix: 'b', cp: [0.65, 0.55, 0.6, 0.6, 0.7, 0.5], bp: [0.4, 0.35, 0.45, 0.4, 0.3, 0.4] });

  it('the win probability is the one of setWinProb, also in the tie-break', () => {
    for (const target of [25, 15]) {
      for (const aFirst of [true, false]) {
        const analysis = analyze(uneven, other, 3, 5, aFirst, { target });
        expect(analysis.target).toBe(target);
        expect(analysis.winProbA).toBeCloseTo(setWinProb(uneven, other, 3, 5, aFirst, M, target), 9);
      }
    }
    expect(analyze(uneven, other, 3, 5, true).target).toBe(25);
  });

  it('the visits of the 12 phases add up to the expected rallies of the set', () => {
    for (const aFirst of [true, false]) {
      const analysis = analyze(uneven, other, 1, 2, aFirst);
      const simulation = simulateSet(uneven, other, 1, 2, aFirst, M);
      const sum = analysis.phases.reduce((total, phase) => total + phase.visits, 0);
      expect(analysis.phases).toHaveLength(12);
      expect(sum).toBeCloseTo(analysis.expectedRallies, 9);
      expect(analysis.expectedRallies).toBeCloseTo(simulation.expectedRallies, 9);
      expect(analysis.expectedRallies).toBeGreaterThan(25);
    }
  });

  it('two average teams: the success value is the baseline (m when A receives, 1 - m when A serves) and every phase is neutral', () => {
    const analysis = analyze(evenA, evenB, 0, 0, true);
    for (const phase of analysis.phases) {
      expect(phase.baseline).toBe(phase.aServes ? 40 : 60);
      expect(phase.successA).toBe(phase.baseline);
      expect(phase.outcome).toBe('neutral');
      expect(keysOf(phase.messages)).toContain(phase.aServes ? 'matchup.phase.bp.level' : 'matchup.phase.cp.level');
    }
    expect(analysis.winProbA).toBeGreaterThan(0.4);
    expect(analysis.winProbA).toBeLessThan(0.6);
    expect(find(analysis.messages, 'matchup.set.winProbability')?.tone).toBe('info');
  });

  it('the success value of a phase is pRally of A against the rotation of B it meets in that phase, times 100', () => {
    for (const [ra0, rb0, aFirst] of [[0, 0, true], [3, 5, false], [2, 4, true]] as Array<[RotationIndex, RotationIndex, boolean]>) {
      const analysis = analyze(uneven, other, ra0, rb0, aFirst);
      const values = new Set<number>();
      for (const phase of analysis.phases) {
        expect(phase.successA).toBe(Math.round(pRally(uneven, other, phase.ra, phase.rb, phase.aServes, M) * 1000) / 10);
        values.add(phase.successA);
      }
      // The two teams are uneven: the phases do not share one value, so the rotation of B matters.
      expect(values.size).toBeGreaterThan(6);
    }
  });

  it('hand-computed: an average team against one strong serving rotation is negative only where it receives from it', () => {
    // B wins 70% of its serving rallies in P4 (index 3) and is average elsewhere; A is average everywhere.
    // B serves first, both from P1: A receives from P4 of B in phase 6, when it is in P4 itself.
    const strongServer = team({ prefix: 'b', bp: [0.4, 0.4, 0.4, 0.7, 0.4, 0.4] });
    const analysis = analyze(evenA, strongServer, 0, 0, false);
    expect(analysis.phases[6]).toMatchObject({ aServes: false, ra: 3, rb: 3 });
    for (const phase of analysis.phases) {
      const exposed = !phase.aServes && phase.rb === 3;
      expect(exposed).toBe(phase.index === 6);
      // odds: (0.6 / 0.4) * (0.3 / 0.7) / (0.6 / 0.4) = 0.3 / 0.7, that is 30%.
      expect(phase.successA).toBe(exposed ? 30 : phase.aServes ? 40 : 60);
      expect(phase.baseline).toBe(phase.aServes ? 40 : 60);
      expect(phase.outcome).toBe(exposed ? 'negative' : 'neutral');
    }
    expect(find(analysis.phases[6].messages, 'matchup.phase.cp.below')).toMatchObject({ tone: 'con', params: { success: 30, baseline: 60, delta: -30 } });
    // Seen from the other bench the same phase is B serving at 70% against a baseline of 40%.
    const mirrored = analyze(strongServer, evenA, 0, 0, true);
    const serving = mirrored.phases.find((phase) => phase.aServes && phase.ra === 3)!;
    expect(serving).toMatchObject({ rb: 3, successA: 70, baseline: 40, outcome: 'positive' });
    expect(mirrored.phases.filter((phase) => phase.outcome !== 'neutral')).toHaveLength(1);
  });

  it('the baseline of a serving phase is 1 - m, not the break-point average of the team', () => {
    // A wins half of its serving rallies in every rotation: 10 points above what an average team does (40%).
    const goodServer = team({ prefix: 'a', bp: 0.5 });
    expect(goodServer.bpAverage).toBeCloseTo(0.5, 12);
    const analysis = analyze(goodServer, evenB, 0, 0, true);
    for (const phase of analysis.phases) {
      expect(phase.baseline).toBe(phase.aServes ? 40 : 60);
      expect(phase.successA).toBe(phase.aServes ? 50 : 60);
      expect(phase.outcome).toBe(phase.aServes ? 'positive' : 'neutral');
    }
    expect(find(analysis.phases[0].messages, 'matchup.phase.bp.above')).toMatchObject({ tone: 'pro', params: { success: 50, baseline: 40, delta: 10 } });
    // And a team that sides out 70% is judged against m when it receives.
    const goodReceiver = analyze(team({ prefix: 'a', cp: 0.7 }), evenB, 0, 0, true);
    expect(goodReceiver.phases[1]).toMatchObject({ aServes: false, successA: 70, baseline: 60, outcome: 'positive' });
  });

  it('the baseline of a serving phase is 1 - m also when the opponent sides out above m', () => {
    // B sides out 70% in every rotation, A is an average team. When A serves B wins 70% of the rallies, A 30%:
    // 10 points under what an average team does on serve (40%), not level with "1 - side-out average of B" (30%).
    const goodReceiverB = team({ prefix: 'b', cp: 0.7 });
    expect(goodReceiverB.cpAverage).toBeCloseTo(0.7, 12);
    const analysis = analyze(evenA, goodReceiverB, 0, 0, true);
    for (const phase of analysis.phases) {
      expect(phase.baseline).toBe(phase.aServes ? 40 : 60);
      expect(phase.successA).toBe(phase.aServes ? 30 : 60);
      expect(phase.outcome).toBe(phase.aServes ? 'negative' : 'neutral');
    }
    expect(find(analysis.phases[0].messages, 'matchup.phase.bp.below')).toMatchObject({ tone: 'con', params: { success: 30, baseline: 40, delta: -10 } });
    // And when B serves well (wins 50% of its served rallies) A is judged against m where it receives.
    const goodServerB = analyze(evenA, team({ prefix: 'b', bp: 0.5 }), 0, 0, true);
    expect(goodServerB.phases[0]).toMatchObject({ aServes: true, successA: 40, baseline: 40, outcome: 'neutral' });
    expect(goodServerB.phases[1]).toMatchObject({ aServes: false, successA: 50, baseline: 60, outcome: 'negative' });
  });

  it('phases follow phaseSequence and carry the title data, with BP for the server and CP for the receiver', () => {
    const analysis = analyze(uneven, other, 3, 0, false, { names: { A: 'Home', B: 'Guests' } });
    const steps = phaseSequence(3, 0, false);
    analysis.phases.forEach((phase, index) => {
      expect({ index: phase.index, aServes: phase.aServes, ra: phase.ra, rb: phase.rb }).toEqual(steps[index]);
      expect(phase.titleParams).toEqual({
        aName: 'Home',
        bName: 'Guests',
        aSetterPosition: ROTATION_SETTER_POSITIONS[phase.ra],
        bSetterPosition: ROTATION_SETTER_POSITIONS[phase.rb],
        aPhase: phase.aServes ? 'BP' : 'CP',
        bPhase: phase.aServes ? 'CP' : 'BP',
      });
      expect(phase.sides.A.action).toBe(phase.aServes ? 'serving' : 'receiving');
      expect(phase.sides.B.action).toBe(phase.aServes ? 'receiving' : 'serving');
      expect(phase.successA).toBe(Math.round(phase.successA * 10) / 10);
    });
    // First phase: P4 of A (index 3) receives the serve of P1 of B.
    expect(analysis.phases[0].titleParams).toMatchObject({ aSetterPosition: 4, bSetterPosition: 1, aPhase: 'CP', bPhase: 'BP' });
  });

  it('the outcome needs a distance from the baseline larger than the threshold', () => {
    const strongReceiver = team({ prefix: 'a', cp: 0.65 });
    const loose = analyze(strongReceiver, evenB, 0, 0, false);
    expect(loose.phases[0].successA).toBe(65);
    expect(loose.phases[0].outcome).toBe('positive');
    expect(keysOf(loose.phases[0].messages)).toContain('matchup.phase.cp.above');
    expect(find(loose.phases[0].messages, 'matchup.phase.cp.above')).toMatchObject({ tone: 'pro', params: { success: 65, baseline: 60, delta: 5 } });
    // Exactly at the threshold is still neutral.
    const strict = analyze(strongReceiver, evenB, 0, 0, false, { params: { ...params, outcomeThreshold: 5 } });
    expect(strict.phases[0].outcome).toBe('neutral');
    // The serving phases of A are untouched by its CP.
    expect(loose.phases[1].outcome).toBe('neutral');
  });

  it('the intensity grows with the distance from the reference: three steps on each side', () => {
    expect(OUTCOME_LEVEL_STEPS).toEqual([1, 2.5, 5]);
    // The first step is the threshold of the outcome itself.
    expect(OUTCOME_LEVEL_STEPS[0]).toBe(1);
    const at = (success: number, reliability?: 'low' | 'medium' | 'high') => outcomeLevelOf(success, 60, params, reliability);
    // Default threshold 3: the steps are beyond 3, 7.5 and 15 rallies out of 100.
    expect(at(60)).toEqual({ tone: 'neutral', level: 0, lowReliability: false });
    expect(at(63)).toMatchObject({ tone: 'neutral', level: 0 });
    expect(at(63.1)).toMatchObject({ tone: 'positive', level: 1 });
    expect(at(67.5)).toMatchObject({ tone: 'positive', level: 1 });
    expect(at(67.6)).toMatchObject({ tone: 'positive', level: 2 });
    expect(at(75)).toMatchObject({ tone: 'positive', level: 2 });
    expect(at(75.1)).toMatchObject({ tone: 'positive', level: 3 });
    expect(at(100)).toMatchObject({ tone: 'positive', level: 3 });
    expect(at(57)).toMatchObject({ tone: 'neutral', level: 0 });
    expect(at(56.9)).toMatchObject({ tone: 'negative', level: 1 });
    expect(at(52.5)).toMatchObject({ tone: 'negative', level: 1 });
    expect(at(52.4)).toMatchObject({ tone: 'negative', level: 2 });
    expect(at(45)).toMatchObject({ tone: 'negative', level: 2 });
    expect(at(44.9)).toMatchObject({ tone: 'negative', level: 3 });
    expect(at(0)).toMatchObject({ tone: 'negative', level: 3 });
    // Values are read to one decimal, as the phases are.
    expect(at(63.04)).toMatchObject({ tone: 'neutral', level: 0 });
    expect(at(75.04)).toMatchObject({ tone: 'positive', level: 2 });
    // The steps follow the threshold of the context.
    expect(outcomeLevelOf(72.5, 60, { outcomeThreshold: 5 })).toMatchObject({ tone: 'positive', level: 1 });
    expect(outcomeLevelOf(72.6, 60, { outcomeThreshold: 5 })).toMatchObject({ tone: 'positive', level: 2 });
    expect(outcomeLevelOf(85, 60, { outcomeThreshold: 5 })).toMatchObject({ tone: 'positive', level: 2 });
    expect(outcomeLevelOf(85.1, 60, { outcomeThreshold: 5 })).toMatchObject({ tone: 'positive', level: 3 });
    // Thin data is carried along, whatever the tone.
    expect(at(76, 'low')).toEqual({ tone: 'positive', level: 3, lowReliability: true });
    expect(at(60, 'low').lowReliability).toBe(true);
    expect(at(72, 'medium').lowReliability).toBe(false);
    expect(at(Number.NaN)).toMatchObject({ tone: 'neutral', level: 0 });
  });

  it('every phase carries its level, which agrees with its outcome and its reliability', () => {
    const uneven = team({ prefix: 'a', cp: [0.75, 0.6, 0.66, 0.4, 0.6, 0.55], rallies: 5 });
    for (const aServesFirst of [true, false]) {
      const analysis = analyze(uneven, evenB, 2, 4, aServesFirst);
      for (const phase of analysis.phases) {
        expect(phase.level).toEqual(outcomeLevelOf(phase.successA, phase.baseline, params, phase.reliability.level));
        expect(phase.level.tone).toBe(phase.outcome);
        expect(phase.level.level === 0).toBe(phase.outcome === 'neutral');
        expect(phase.level.lowReliability).toBe(phase.reliability.level === 'low');
      }
      expect(analysis.phases.some((phase) => phase.level.lowReliability)).toBe(true);
    }
  });

  it('the reliability of a phase is the smaller of the two samples behind it', () => {
    const few = team({ prefix: 'a', rallies: 5 });
    const many = team({ prefix: 'b', rallies: 30 });
    const analysis = analyze(few, many, 0, 0, true);
    for (const phase of analysis.phases) expect(phase.reliability).toEqual({ level: 'low', rallies: 5 });
    expect(analyze(many, many, 0, 0, true).phases[0].reliability).toEqual({ level: 'high', rallies: 30 });
    expect(analyze(evenA, many, 0, 0, true).phases[0].reliability).toEqual({ level: 'high', rallies: 20 });
    const low = find(analysis.messages, 'matchup.set.lowReliability');
    expect(low?.params).toEqual({ lowPhases: 12, phases: 12, ralliesShare: 100 });
    expect(find(analyze(many, many, 0, 0, true).messages, 'matchup.set.lowReliability')).toBeUndefined();
  });

  it('the reliability reads the side each team plays in the phase: break-point rallies of the server, side-out rallies of the receiver', () => {
    // A: 30 received and 5 served rallies in each rotation. B: 5 received and 30 served.
    const receiver = team({ prefix: 'a', rallies: (_, serving) => (serving ? 5 : 30) });
    const server = team({ prefix: 'b', rallies: (_, serving) => (serving ? 30 : 5) });
    expect(receiver.rotations[0]).toMatchObject({ cpRallies: 30, bpRallies: 5 });
    const analysis = analyze(receiver, server, 0, 0, true);
    for (const phase of analysis.phases) {
      // A serves: 5 served rallies of A against 5 received of B. A receives: 30 against 30.
      expect(phase.reliability).toEqual(phase.aServes ? { level: 'low', rallies: 5 } : { level: 'high', rallies: 30 });
    }
    // The smaller of the two wins on each side.
    const mixed = analyze(receiver, evenB, 0, 0, true);
    expect(mixed.phases[0].reliability).toEqual({ level: 'low', rallies: 5 }); // A serves: 5 of A, 20 of B
    expect(mixed.phases[1].reliability).toEqual({ level: 'high', rallies: 20 }); // A receives: 30 of A, 20 of B
  });

  it('the reliability reads the received rallies of the opponent when A serves, its served rallies when A receives', () => {
    // A: 30 received and 30 served rallies in each rotation. B: 5 received and 30 served.
    const A = team({ prefix: 'a', rallies: 30 });
    const fewReceived = team({ prefix: 'b', rallies: (_, serving) => (serving ? 30 : 5) });
    expect(fewReceived.rotations[0]).toMatchObject({ cpRallies: 5, bpRallies: 30 });
    for (const phase of analyze(A, fewReceived, 0, 0, true).phases) {
      // A serves: 30 served of A against 5 received of B. A receives: 30 against 30.
      expect(phase.reliability).toEqual(phase.aServes ? { level: 'low', rallies: 5 } : { level: 'high', rallies: 30 });
    }
    // The other way round: B has 30 received and 5 served.
    const fewServed = team({ prefix: 'b', rallies: (_, serving) => (serving ? 5 : 30) });
    for (const phase of analyze(A, fewServed, 0, 0, true).phases) {
      expect(phase.reliability).toEqual(phase.aServes ? { level: 'high', rallies: 30 } : { level: 'low', rallies: 5 });
    }
    // And the same for A alone, against a B with 30 and 30.
    const B = team({ prefix: 'b', rallies: 30 });
    const aFewReceived = team({ prefix: 'a', rallies: (_, serving) => (serving ? 30 : 5) });
    for (const phase of analyze(aFewReceived, B, 0, 0, true).phases) {
      expect(phase.reliability).toEqual(phase.aServes ? { level: 'high', rallies: 30 } : { level: 'low', rallies: 5 });
    }
  });

  it('the share of rallies on small samples is weighted with the visits of the phases', () => {
    // Only P1 of A (index 0) has few rallies: its two phases are the first two of the set, the most played.
    const thin = team({ prefix: 'a', rallies: (rotation) => (rotation === 0 ? 5 : 20) });
    const analysis = analyze(thin, evenB, 0, 0, true);
    const low = analysis.phases.filter((phase) => phase.reliability.level === 'low');
    expect(low.map((phase) => phase.index)).toEqual([0, 1]);
    const share = Math.round((low.reduce((sum, phase) => sum + phase.visits, 0) / analysis.expectedRallies) * 1000) / 10;
    expect(find(analysis.messages, 'matchup.set.lowReliability')?.params).toEqual({ lowPhases: 2, phases: 12, ralliesShare: share });
    // Not the share of the phases (2 out of 12 = 16.7%): the first phases of a set are played more often.
    expect(share).toBeGreaterThan(17.5);
    // Starting far from P1 the same two phases come late and weigh less.
    const late = analyze(thin, evenB, 1, 0, true);
    const lateShare = Number(find(late.messages, 'matchup.set.lowReliability')?.params.ralliesShare);
    expect(late.phases.filter((phase) => phase.reliability.level === 'low').map((phase) => phase.index)).toEqual([10, 11]);
    expect(lateShare).toBeLessThan(15.5);
  });

  it('is deterministic', () => {
    expect(analyze(uneven, other, 2, 4, true)).toEqual(analyze(uneven, other, 2, 4, true));
  });
});

describe('a very weak rotation', () => {
  const WEAK: RotationIndex = 2; // P5
  const weak = team({ prefix: 'a', cp: [0.6, 0.6, 0.3, 0.6, 0.6, 0.6] });
  const exposed = (phase: MatchupPhase): boolean => phase.ra === WEAK && !phase.aServes;

  it('lowers the set win probability from every start, compared with the same team with six equal rotations', () => {
    for (const ra0 of ROTATION_INDEXES) {
      for (const aFirst of [true, false]) {
        expect(analyze(weak, evenB, ra0, 0, aFirst).winProbA).toBeLessThan(analyze(evenA, evenB, ra0, 0, aFirst).winProbA - 0.02);
      }
    }
  });

  it('gives a negative outcome exactly in the phase that exposes it', () => {
    const analysis = analyze(weak, evenB, 0, 0, true);
    const even = analyze(evenA, evenB, 0, 0, true);
    analysis.phases.forEach((phase, index) => {
      if (exposed(phase)) {
        expect(phase.successA).toBe(30);
        expect(phase.outcome).toBe('negative');
        expect(find(phase.messages, 'matchup.phase.cp.below')?.tone).toBe('con');
        expect(find(phase.messages, 'matchup.phase.ownRotation.weak')).toMatchObject({
          tone: 'con',
          params: { aSetterPosition: 5, side: 'cp', rate: 30, teamRate: 55, rallies: 20 },
        });
      } else {
        expect(phase.outcome).toBe('neutral');
        expect(keysOf(phase.messages)).not.toContain('matchup.phase.ownRotation.weak');
      }
      expect(even.phases[index].outcome).toBe('neutral');
    });
    expect(analysis.phases.filter(exposed)).toHaveLength(1);
  });

  it('is worse in the starts that expose it more: more expected rallies in the weak phase, lower win probability', () => {
    const starts = ROTATION_INDEXES.map((ra0) => {
      const analysis = analyze(weak, evenB, ra0, 0, false);
      return { ra0, winProbA: analysis.winProbA, exposure: analysis.phases.filter(exposed)[0].visits };
    });
    const byExposure = [...starts].sort((a, b) => b.exposure - a.exposure);
    const byWinProb = [...starts].sort((a, b) => a.winProbA - b.winProbA);
    // The start that receives first in the weak rotation plays it most often, and is the worst one.
    expect(byExposure[0].ra0).toBe(WEAK);
    expect(byWinProb[0].ra0).toBe(WEAK);
    expect(byExposure[0].exposure).toBeGreaterThan(byExposure[5].exposure);
    expect(byExposure[0].winProbA).toBeLessThan(byExposure[5].winProbA);
    expect(byWinProb.map((start) => start.ra0)).toEqual(byExposure.map((start) => start.ra0));
  });
});

describe('positions after the exchange at the net', () => {
  it('places the front row by role, not by the court position of the rotation', () => {
    // Rotation index 5 = P2: setter in 2, opposite in 5. Front row at rally start: middle in 4, outside in 3, setter in 2.
    const analysis = analyze(evenA, evenB, 5, 0, true);
    const side = analysis.phases[0].sides.A;
    expect(side.setterPosition).toBe(2);
    expect(side.slots.map((slot) => [slot.courtPosition, slot.playerKey, slot.role])).toEqual([
      [1, 'aMB1', 'middle'],
      [2, 'aS', 'setter'],
      [3, 'aOH1', 'outside'],
      [4, 'aMB2', 'middle'],
      [5, 'aOPP', 'opposite'],
      [6, 'aOH2', 'outside'],
    ]);
    // After the exchange: outside in 4, middle in 3, setter in 2.
    expect(side.net).toEqual({
      4: { playerKey: 'aOH1', role: 'outside' },
      3: { playerKey: 'aMB2', role: 'middle' },
      2: { playerKey: 'aS', role: 'setter' },
    });
    const courtPositionOf = (key: string | null | undefined) => side.slots.find((slot) => slot.playerKey === key)?.courtPosition;
    expect(courtPositionOf(side.net[4]?.playerKey)).toBe(3);
    expect(courtPositionOf(side.net[3]?.playerKey)).toBe(4);
    expect(side.setterInFront).toBe(true);
    expect(side.roleSource).toBe('player');
    // Back row in the order 1, 6, 5: the middle is not a second-line attacker, the outside and the opposite are.
    expect(side.backRowAttackers).toEqual(['aOH2', 'aOPP']);
    expect(side.serverKey).toBe('aMB1');
  });

  it('moves the setter from 3 to 2 and the opposite from 4 to 2', () => {
    // Rotation index 4 = P3: outside in 4, setter in 3, middle in 2 at rally start.
    const p3 = analyze(evenA, evenB, 4, 0, false).phases[0].sides.A;
    expect(p3.slots.filter((slot) => [4, 3, 2].includes(slot.courtPosition)).map((slot) => slot.playerKey)).toEqual(['aMB1', 'aS', 'aOH1']);
    expect(p3.net).toEqual({
      4: { playerKey: 'aOH1', role: 'outside' },
      3: { playerKey: 'aMB1', role: 'middle' },
      2: { playerKey: 'aS', role: 'setter' },
    });
    expect(p3.serverKey).toBeNull(); // A receives
    // Rotation index 0 = P1: outside in 2, middle in 3, opposite in 4 at rally start: all three change place.
    const p1 = analyze(evenA, evenB, 0, 0, false).phases[0].sides.A;
    expect(p1.net).toEqual({
      4: { playerKey: 'aOH1', role: 'outside' },
      3: { playerKey: 'aMB2', role: 'middle' },
      2: { playerKey: 'aOPP', role: 'opposite' },
    });
    expect(p1.setterInFront).toBe(false);
    expect(p1.backRowAttackers).toEqual(['aOH2']); // setter in 1, middle in 6, outside in 5
  });

  it('pairs the players who face each other: A4 with B2, A3 with B3, A2 with B4', () => {
    // A in P2 (index 5) against B in P1 (index 0).
    const phase = analyze(evenA, evenB, 5, 0, true).phases[0];
    expect(phase.pairs).toEqual([
      { aPos: 4, bPos: 2, aKey: 'aOH1', bKey: 'bOPP', aRole: 'outside', bRole: 'opposite' },
      { aPos: 3, bPos: 3, aKey: 'aMB2', bKey: 'bMB2', aRole: 'middle', bRole: 'middle' },
      { aPos: 2, bPos: 4, aKey: 'aS', bKey: 'bOH1', aRole: 'setter', bRole: 'outside' },
    ]);
    expect(facingNetPosition(4)).toBe(2);
    expect(facingNetPosition(3)).toBe(3);
    expect(facingNetPosition(2)).toBe(4);
    expect(netPositionOfRole('libero')).toBeNull();
    expect(netPositionOfRole(null)).toBeNull();
  });

  const roleByPosition = (setterPosition: CourtPos) => {
    const rotation = ROTATION_SETTER_POSITIONS.indexOf(setterPosition) as RotationIndex;
    return Object.fromEntries(([1, 2, 3, 4, 5, 6] as CourtPos[]).map((position) => [position, ROLE_OF[tagAt(rotation, position)]])) as Record<CourtPos, RoleGroup>;
  };
  const scheme: SchemeProvider = {
    dots: (kind, setterPosition) => (kind === 'defense' && setterPosition === 6
      ? null
      : ([1, 2, 3, 4, 5, 6] as CourtPos[]).map((courtPosition) => ({ courtPosition, x: courtPosition * 10, y: kind === 'reception' ? 1 : 2, roleLabel: `R${courtPosition}` }))),
    roleByPosition,
  };
  const withScheme: MatchupParams = { ...params, scheme };

  it('without roles the net positions are unknown and no pair is made; the system roles fill them in when given', () => {
    const noRoles = team({ prefix: 'a', withRoles: false });
    const blind = analyze(noRoles, evenB, 5, 0, true).phases[0];
    expect(blind.sides.A.net).toEqual({});
    expect(blind.sides.A.roleSource).toBe('unknown');
    expect(blind.sides.A.backRowAttackers).toEqual([]);
    expect(blind.pairs).toEqual([]);
    expect(blind.sides.A.scheme).toBeNull();

    const guided = analyze(noRoles, evenB, 5, 0, true, { params: withScheme }).phases[0];
    expect(guided.sides.A.roleSource).toBe('system');
    expect(guided.sides.A.net).toEqual({
      4: { playerKey: 'aOH1', role: 'outside' },
      3: { playerKey: 'aMB2', role: 'middle' },
      2: { playerKey: 'aS', role: 'setter' },
    });
    expect(guided.sides.B.roleSource).toBe('player');
    expect(guided.pairs).toHaveLength(3);
  });

  it('a team not scouted by player has no keys: roles only from the system, no player encounter, no player sentence', () => {
    const anonymous = team({ prefix: 'b', byPlayer: false });
    expect(anonymous.hasPlayerData).toBe(false);
    const blind = analyze(evenA, anonymous, 5, 0, true);
    for (const phase of blind.phases) {
      expect(phase.sides.B.slots.every((slot) => slot.playerKey === null && slot.role === null)).toBe(true);
      expect(phase.sides.B.net).toEqual({});
      expect(phase.sides.B.serverKey).toBeNull();
      expect(phase.pairs).toEqual([]);
      expect(keysOf(phase.messages)).not.toContain('matchup.phase.server.opponent');
    }
    expect(blind.keyEncounters.filter((encounter) => encounter.kind === 'attackerVsBlocker')).toEqual([]);
    expect(blind.keyEncounters.filter((encounter) => encounter.kind === 'serverVsRotation' && encounter.team === 'B')).toEqual([]);
    expect(blind.serverTable.B.every((row) => row.serverKey === null && row.serverEfficiency === null && row.servesInRotation === 20)).toBe(true);

    const guided = analyze(evenA, anonymous, 5, 0, true, { params: withScheme }).phases[0];
    expect(guided.sides.B.net[2]).toEqual({ playerKey: null, role: 'opposite' });
    expect(guided.pairs[0]).toEqual({ aPos: 4, bPos: 2, aKey: 'aOH1', bKey: null, aRole: 'outside', bRole: 'opposite' });
  });

  it('gives the reception scheme to the receiver and the defence scheme to the server, with the players on the dots', () => {
    const analysis = analyze(evenA, evenB, 0, 0, true, { params: withScheme });
    const [first, second] = analysis.phases;
    expect(first.sides.A.scheme?.kind).toBe('defense');
    expect(first.sides.B.scheme?.kind).toBe('reception');
    expect(first.sides.A.scheme?.dots).toHaveLength(6);
    expect(first.sides.A.scheme?.dots[0]).toEqual({ courtPosition: 1, x: 10, y: 2, roleLabel: 'R1', playerKey: 'aS' });
    expect(first.sides.B.scheme?.dots[3]).toEqual({ courtPosition: 4, x: 40, y: 1, roleLabel: 'R4', playerKey: 'bOPP' });
    // Second phase: B serves in P6, where the provider has no defence scheme.
    expect(second.sides.B.setterPosition).toBe(6);
    expect(second.sides.B.scheme).toBeNull();
    expect(second.sides.A.scheme?.kind).toBe('reception');
  });

  it('shows the receiving six when the team receives: the libero in position 1, not the middle who serves there', () => {
    // P5 of A (index 2): the middle aMB2 serves. The libero is off court in the served rallies (three times as
    // many here) and stands in position 1 in every received one.
    const players: MatchupPlayers = { ...playersOf('a'), aL: { key: 'aL', jersey: '20', role: 'libero' } };
    const rallies = teamRallies({ prefix: 'a' }).flatMap((rally): TeamRally[] => {
      if (rally.rotation !== 2) return [rally];
      if (!rally.serving) return [{ ...rally, lineup: ['aL', ...(rally.lineup ?? []).slice(1)] }];
      return [0, 1, 2].map((copy) => ({ ...rally, rallyNumber: rally.rallyNumber + 1000 * (copy + 1) }));
    });
    const A = buildTeamProfile(rallies, players, params);
    expect(A.rotations[2]).toMatchObject({ bpRallies: 60, cpRallies: 20 });
    expect(A.rotations[2].usualLineup?.slots).toEqual(['aMB2', 'aOPP', 'aOH2', 'aMB1', 'aS', 'aOH1']);
    const analysis = analyze(A, evenB, 2, 0, false, { params: withScheme });
    const receiving = analysis.phases[0].sides.A;
    expect(receiving).toMatchObject({ action: 'receiving', rotation: 2 });
    expect(receiving.slots.map((slot) => slot.playerKey)).toEqual(['aL', 'aOPP', 'aOH2', 'aMB1', 'aS', 'aOH1']);
    expect(receiving.slots[0]).toMatchObject({ courtPosition: 1, playerKey: 'aL', role: 'libero' });
    // The dot of position 1 of the reception scheme carries the libero.
    expect(receiving.scheme?.kind).toBe('reception');
    expect(receiving.scheme?.dots.find((dot) => dot.courtPosition === 1)?.playerKey).toBe('aL');
    // When the same rotation serves, the middle is back in position 1.
    const serving = analysis.phases.find((phase) => phase.aServes && phase.ra === 2)!.sides.A;
    expect(serving.slots.map((slot) => slot.playerKey)).toEqual(['aMB2', 'aOPP', 'aOH2', 'aMB1', 'aS', 'aOH1']);
    expect(serving.serverKey).toBe('aMB2');
    expect(serving.scheme?.dots.find((dot) => dot.courtPosition === 1)?.playerKey).toBe('aMB2');
  });

  it('reads the net places from the most frequent front row, not from the most frequent six', () => {
    // P1 of A (index 0), 40 rallies. Front row aOH1-aMB2-aOPP in 24 of them (60%), over three back rows of 8
    // rallies each; front row aOH3-aMB2-aOPP in 16 (40%), always with the same back row.
    const players: MatchupPlayers = {
      ...playersOf('a'),
      aOH3: { key: 'aOH3', jersey: '3', role: 'outside' },
      aOH4: { key: 'aOH4', jersey: '4', role: 'outside' },
      aL1: { key: 'aL1', jersey: '20', role: 'libero' },
      aL2: { key: 'aL2', jersey: '21', role: 'libero' },
    };
    const variants = [
      ['aS', 'aOH3', 'aMB2', 'aOPP', 'aOH2', 'aMB1'],
      ['aS', 'aOH3', 'aMB2', 'aOPP', 'aOH2', 'aMB1'],
      ['aS', 'aOH1', 'aMB2', 'aOPP', 'aOH2', 'aL1'],
      ['aS', 'aOH1', 'aMB2', 'aOPP', 'aOH2', 'aL2'],
      ['aS', 'aOH1', 'aMB2', 'aOPP', 'aOH4', 'aMB1'],
    ];
    let order = 0;
    const rallies = teamRallies({ prefix: 'a' }).map((rally): TeamRally => {
      if (rally.rotation !== 0) return rally;
      order += 1;
      return { ...rally, lineup: variants[order % variants.length] };
    });
    const A = buildTeamProfile(rallies, players, params);
    expect(A.rotations[0].frontRows.map((frontRow) => [frontRow.playerKeys, frontRow.frequency, frontRow.rallies])).toEqual([
      [['aMB2', 'aOH1', 'aOPP'], 60, 24],
      [['aMB2', 'aOH3', 'aOPP'], 40, 16],
    ]);
    for (const aFirst of [true, false]) {
      const analysis = analyze(A, evenB, 0, 0, aFirst);
      for (const phase of analysis.phases.filter((entry) => entry.ra === 0)) {
        expect(phase.sides.A.net[4]).toEqual({ playerKey: 'aOH1', role: 'outside' });
        expect(phase.pairs.map((pair) => pair.aKey)).toEqual(['aOH1', 'aMB2', 'aOPP']);
        expect(phase.sides.A.slots.some((slot) => slot.playerKey === 'aOH3')).toBe(false);
      }
      // The encounters of the rotation are those of aOH1: aOH3 never appears.
      const attackers = analysis.keyEncounters.flatMap((encounter) => (encounter.kind === 'attackerVsBlocker' ? [encounter.attackerKey, encounter.blockerKey] : []));
      expect(attackers).toContain('aOH1');
      expect(attackers).not.toContain('aOH3');
    }
  });

  it('reads the net places from the most frequent front row also when its lineups have an unknown back-row player', () => {
    // P1 of A (index 0), 40 rallies. Front row aOH1-aMB2-aOPP in 24 of them (60%), always with position 6
    // unknown; front row aOH3-aMB2-aOPP in 16 (40%), six known: the only fully known lineup of the rotation.
    const players: MatchupPlayers = { ...playersOf('a'), aOH3: { key: 'aOH3', jersey: '3', role: 'outside' } };
    const usualFront = ['aS', 'aOH1', 'aMB2', 'aOPP', 'aOH2', null];
    const otherFront = ['aS', 'aOH3', 'aMB2', 'aOPP', 'aOH2', 'aMB1'];
    const variants = [otherFront, otherFront, usualFront, usualFront, usualFront];
    let order = 0;
    const rallies = teamRallies({ prefix: 'a' }).map((rally): TeamRally => {
      if (rally.rotation !== 0) return rally;
      order += 1;
      return { ...rally, lineup: variants[order % variants.length] };
    });
    const A = buildTeamProfile(rallies, players, params);
    expect(A.rotations[0].frontRows.map((frontRow) => [frontRow.playerKeys, frontRow.frequency, frontRow.rallies])).toEqual([
      [['aMB2', 'aOH1', 'aOPP'], 60, 24],
      [['aMB2', 'aOH3', 'aOPP'], 40, 16],
    ]);
    for (const aFirst of [true, false]) {
      const analysis = analyze(A, evenB, 0, 0, aFirst);
      const phases = analysis.phases.filter((entry) => entry.ra === 0);
      expect(phases.length).toBeGreaterThan(0);
      for (const phase of phases) {
        expect(phase.sides.A.net[4]).toEqual({ playerKey: 'aOH1', role: 'outside' });
        expect(phase.pairs.map((pair) => pair.aKey)).toEqual(['aOH1', 'aMB2', 'aOPP']);
        expect(phase.sides.A.slots.map((slot) => slot.playerKey)).toEqual(['aS', 'aOH1', 'aMB2', 'aOPP', 'aOH2', null]);
      }
      const attackers = analysis.keyEncounters.flatMap((encounter) => (encounter.kind === 'attackerVsBlocker' ? [encounter.attackerKey, encounter.blockerKey] : []));
      expect(attackers).toContain('aOH1');
      expect(attackers).not.toContain('aOH3');
    }
  });

  it('each team reads its own system: role sequence and schemes are not shared', () => {
    // Two teams with lineups but no player roles. A plays the usual order (setter, outside, middle, opposite ...),
    // B the other one (setter, middle, outside, opposite, middle, outside): same players, other places at the net.
    const middleFirst: RoleGroup[] = ['setter', 'middle', 'outside', 'opposite', 'middle', 'outside'];
    const schemeB: SchemeProvider = {
      dots: (kind) => ([1, 2, 3, 4, 5, 6] as CourtPos[]).map((courtPosition) => ({ courtPosition, x: -courtPosition, y: kind === 'reception' ? 7 : 8, roleLabel: `B${courtPosition}` })),
      roleByPosition: (setterPosition) => {
        const rotation = ROTATION_SETTER_POSITIONS.indexOf(setterPosition);
        return Object.fromEntries(([1, 2, 3, 4, 5, 6] as CourtPos[]).map((position) => [position, middleFirst[(position - 1 + rotation) % 6]])) as Record<CourtPos, RoleGroup>;
      },
    };
    const noRolesA = team({ prefix: 'a', withRoles: false });
    const noRolesB = team({ prefix: 'b', withRoles: false });
    const phase = analyzeMatchup({ A: noRolesA, B: noRolesB, ra0: 0, rb0: 0, aServesFirst: true, params, schemes: { A: scheme, B: schemeB } }).phases[0];
    // P1 of both: positions 2, 3, 4 hold OH1, MB2, OPP. A: outside, middle, opposite. B: middle, outside, opposite.
    expect(phase.sides.A.net).toEqual({
      4: { playerKey: 'aOH1', role: 'outside' },
      3: { playerKey: 'aMB2', role: 'middle' },
      2: { playerKey: 'aOPP', role: 'opposite' },
    });
    expect(phase.sides.B.net).toEqual({
      4: { playerKey: 'bMB2', role: 'outside' },
      3: { playerKey: 'bOH1', role: 'middle' },
      2: { playerKey: 'bOPP', role: 'opposite' },
    });
    expect(phase.pairs.map((pair) => [pair.aKey, pair.bKey])).toEqual([['aOH1', 'bOPP'], ['aMB2', 'bOH1'], ['aOPP', 'bMB2']]);
    // A serves: its defence scheme, and the reception scheme of B, each from its own provider.
    expect(phase.sides.A.scheme?.dots[0]).toEqual({ courtPosition: 1, x: 10, y: 2, roleLabel: 'R1', playerKey: 'aS' });
    expect(phase.sides.B.scheme?.dots[0]).toEqual({ courtPosition: 1, x: -1, y: 7, roleLabel: 'B1', playerKey: 'bS' });

    // A team with no entry uses the shared params.scheme; with neither, nothing is known.
    const shared = analyzeMatchup({ A: noRolesA, B: noRolesB, ra0: 0, rb0: 0, aServesFirst: true, params: withScheme, schemes: { B: schemeB } }).phases[0];
    expect(shared.sides.A.net).toEqual(phase.sides.A.net);
    expect(shared.sides.B.net).toEqual(phase.sides.B.net);
    const onlyB = analyzeMatchup({ A: noRolesA, B: noRolesB, ra0: 0, rb0: 0, aServesFirst: true, params, schemes: { B: schemeB } }).phases[0];
    expect(onlyB.sides.A.net).toEqual({});
    expect(onlyB.sides.A.scheme).toBeNull();
    expect(onlyB.sides.B.net).toEqual(phase.sides.B.net);
    expect(onlyB.pairs).toEqual([]);
  });

  it('with no lineup in the served rallies, the server takes position 1 from the libero of the received ones', () => {
    // P2 of A (index 5): the served rallies carry the server on the serve but no lineup; the received ones have the libero in 1.
    const players: MatchupPlayers = { ...playersOf('a'), aL: { key: 'aL', jersey: '20', role: 'libero' } };
    const rallies = teamRallies({ prefix: 'a' }).map((rally): TeamRally => {
      if (rally.rotation !== 5) return rally;
      return rally.serving ? { ...rally, lineup: undefined } : { ...rally, lineup: ['aL', ...(rally.lineup ?? []).slice(1)] };
    });
    const A = buildTeamProfile(rallies, players, params);
    expect(A.rotations[5].server?.playerKey).toBe('aMB1');
    expect(A.rotations[5].usualLineupServing?.slots[0]).toBe('aL');
    const [serving, receiving] = analyze(A, evenB, 5, 0, true).phases;
    expect(serving.sides.A.slots[0]).toMatchObject({ courtPosition: 1, playerKey: 'aMB1', role: 'middle' });
    expect(receiving.sides.A.slots[0]).toMatchObject({ courtPosition: 1, playerKey: 'aL', role: 'libero' });
  });

  it('puts the server in position 1 of the serving side when the usual lineup shows a libero there', () => {
    // The middle serves in P2 of A, but in the received rallies (three out of four here) the libero stands in 1.
    const players: MatchupPlayers = { ...playersOf('a'), aL: { key: 'aL', jersey: '20', role: 'libero' } };
    const rallies = teamRallies({ prefix: 'a' }).flatMap((rally): TeamRally[] => {
      if (rally.rotation !== 5 || rally.serving) return [rally];
      const lineup = ['aL', ...(rally.lineup ?? []).slice(1)];
      return [0, 1, 2].map((copy) => ({ ...rally, rallyNumber: rally.rallyNumber + 1000 * (copy + 1), lineup }));
    });
    const A = buildTeamProfile(rallies, players, params);
    expect(A.rotations[5].usualLineup?.slots[0]).toBe('aL');
    const [serving, receiving] = analyze(A, evenB, 5, 0, true).phases;
    expect(serving.sides.A.serverKey).toBe('aMB1');
    expect(serving.sides.A.slots[0]).toMatchObject({ courtPosition: 1, playerKey: 'aMB1', role: 'middle' });
    expect(receiving.sides.A.slots[0]).toMatchObject({ courtPosition: 1, playerKey: 'aL', role: 'libero' });
    expect(receiving.sides.A.backRowAttackers).toEqual(['aOH2', 'aOPP']);
  });
});

describe('who serves against whom', () => {
  it('each rotation serves against exactly one rotation of the other team', () => {
    for (const aFirst of [true, false]) {
      const analysis = analyze(evenA, evenB, 1, 4, aFirst);
      for (const teamId of ['A', 'B'] as const) {
        const rows = analysis.serverTable[teamId];
        expect(rows).toHaveLength(6);
        expect(new Set(rows.map((row) => row.ownRotation)).size).toBe(6);
        expect(new Set(rows.map((row) => row.againstRotation)).size).toBe(6);
        for (const row of rows) {
          const phase = analysis.phases[row.phaseIndex];
          expect(phase.aServes).toBe(teamId === 'A');
          expect(row.team).toBe(teamId);
          expect(row.ownRotation).toBe(teamId === 'A' ? phase.ra : phase.rb);
          expect(row.againstRotation).toBe(teamId === 'A' ? phase.rb : phase.ra);
          expect(row.serverKey).toBe(lineupOf(teamId === 'A' ? 'a' : 'b', row.ownRotation)[0]);
          expect(row.visits).toBe(phase.visits);
        }
      }
    }
  });

  it('changing the first serve moves the opponent server to the adjacent rotation of mine', () => {
    const against = (aFirst: boolean): Map<RotationIndex, RotationIndex> =>
      new Map(analyze(evenA, evenB, 1, 4, aFirst).serverTable.B.map((row) => [row.ownRotation, row.againstRotation]));
    const aFirst = against(true);
    const bFirst = against(false);
    for (const rotation of ROTATION_INDEXES) {
      expect(bFirst.get(rotation)).not.toBe(aFirst.get(rotation));
      // B serving first: every server of B meets the rotation of A that comes right after the one he met before.
      expect(bFirst.get(rotation)).toBe(nextRotation(aFirst.get(rotation)!));
    }
    // The first server of B (P3, index 4) serves against the start of A (P6, index 1) only when B serves first.
    expect(bFirst.get(4)).toBe(1);
    expect(aFirst.get(4)).toBe(0);
  });

  it('carries the efficiencies of the server and of the reception he meets', () => {
    // A: the server of P1 (the setter) is excellent. B: P5 (index 2) receives badly.
    const A = team({ prefix: 'a', serve: (rotation) => (rotation === 0 ? '#+' : '#-') });
    const B = team({ prefix: 'b', reception: (rotation) => (rotation === 2 ? '-' : '#-'), cp: [0.6, 0.6, 0.45, 0.6, 0.6, 0.6] });
    const analysis = analyze(A, B, 0, 2, true);
    expect(analysis.serverTable.A[0]).toEqual({
      team: 'A',
      phaseIndex: 0,
      ownRotation: 0,
      againstRotation: 2,
      serverKey: 'aS',
      serverEfficiency: 1,
      serverMeetsMinimum: true,
      servesInRotation: 20,
      againstReceptionEfficiency: 0,
      againstCp: 0.45,
      visits: analysis.phases[0].visits,
    });
    // A strong server on a weak reception: one sentence for the duel, in place of the two single ones.
    const messages = analysis.phases[0].messages;
    expect(find(messages, 'matchup.phase.serveDuel.ownEdge')).toMatchObject({
      tone: 'pro',
      params: { serverKey: 'aS', serverJersey: '1', serverEfficiency: 100, serves: 20, receptionEfficiency: 0, receptions: 20, aSetterPosition: 1, bSetterPosition: 5 },
    });
    expect(keysOf(messages)).not.toContain('matchup.phase.serve.ownStrong');
    expect(keysOf(messages)).not.toContain('matchup.phase.reception.opponentWeak');
    expect(find(messages, 'matchup.phase.server.own')).toMatchObject({ tone: 'info', params: { serverKey: 'aS', aSetterPosition: 1, bSetterPosition: 5 } });
    expect(find(messages, 'matchup.phase.opponentRotation.weak')?.tone).toBe('pro');

    // With B serving first the same server meets the previous rotation of B (P6): only his own serve is noted.
    const shifted = analyze(A, B, 0, 2, false).phases.find((phase) => phase.aServes && phase.ra === 0)!;
    expect(shifted.rb).toBe(1);
    expect(find(shifted.messages, 'matchup.phase.serve.ownStrong')?.tone).toBe('pro');
    expect(keysOf(shifted.messages)).not.toContain('matchup.phase.serveDuel.ownEdge');

    // Seen from the other bench (B is now "A"): the weak reception is a con, the strong opponent server too.
    const mirrored = analyze(B, A, 2, 0, false).phases[0];
    expect(find(mirrored.messages, 'matchup.phase.serveDuel.opponentEdge')?.tone).toBe('con');
    expect(find(mirrored.messages, 'matchup.phase.server.opponent')?.params.serverKey).toBe('aS');
  });
});

describe('reception and serve sentences: who they are about and whether they are good news for A', () => {
  // Reception efficiency (ov1): "#+" = 100%, "#-" = 50%, "-" = 0%. Serve efficiency: "#+" = 100%, "#-" = 50%, "-=" = 0%.
  // X: P6 (index 1) receives very well and P3 (index 4) badly; the server of P1 (index 0) is strong, the one of P4 (index 3) weak.
  const xSpec = (prefix: string): TeamSpec => ({
    prefix,
    reception: (rotation) => (rotation === 1 ? '#+' : rotation === 4 ? '-' : '#-'),
    serve: (rotation) => (rotation === 0 ? '#+' : rotation === 3 ? '-=' : '#-'),
  });
  const xAsA = team(xSpec('a'));
  const xAsB = team(xSpec('b'));
  /** The messages of the phase in which A is in rotation `ra` and B in `rb`, with the given team serving. */
  const phaseMessages = (A: TeamProfile, B: TeamProfile, ra: RotationIndex, rb: RotationIndex, aServes: boolean): MatchupMessage[] => {
    const phase = analyze(A, B, ra, rb, aServes).phases[0];
    expect(phase).toMatchObject({ ra, rb, aServes });
    return phase.messages;
  };
  const serveAndReceptionKeys = (messages: readonly MatchupMessage[]): string[] => keysOf(messages).filter((key) =>
    key.startsWith('matchup.phase.serve.') || key.startsWith('matchup.phase.reception.') || key.startsWith('matchup.phase.serveDuel.'));

  it('the reception of A when A receives: good is a pro, weak is a con', () => {
    const good = phaseMessages(xAsA, evenB, 1, 0, false);
    expect(serveAndReceptionKeys(good)).toEqual(['matchup.phase.reception.ownGood']);
    expect(find(good, 'matchup.phase.reception.ownGood')).toEqual({
      key: 'matchup.phase.reception.ownGood',
      tone: 'pro',
      params: { aName: 'A', aSetterPosition: 6, efficiency: 100, teamEfficiency: 50, receptions: 20 },
    });
    const weak = phaseMessages(xAsA, evenB, 4, 0, false);
    expect(serveAndReceptionKeys(weak)).toEqual(['matchup.phase.reception.ownWeak']);
    expect(find(weak, 'matchup.phase.reception.ownWeak')).toEqual({
      key: 'matchup.phase.reception.ownWeak',
      tone: 'con',
      params: { aName: 'A', aSetterPosition: 3, efficiency: 0, teamEfficiency: 50, receptions: 20 },
    });
  });

  it('the reception of B when A serves: good is a con, weak is a pro', () => {
    const good = phaseMessages(evenA, xAsB, 2, 1, true);
    expect(serveAndReceptionKeys(good)).toEqual(['matchup.phase.reception.opponentGood']);
    expect(find(good, 'matchup.phase.reception.opponentGood')).toEqual({
      key: 'matchup.phase.reception.opponentGood',
      tone: 'con',
      params: { bName: 'B', bSetterPosition: 6, efficiency: 100, teamEfficiency: 50, receptions: 20 },
    });
    const weak = phaseMessages(evenA, xAsB, 2, 4, true);
    expect(serveAndReceptionKeys(weak)).toEqual(['matchup.phase.reception.opponentWeak']);
    expect(find(weak, 'matchup.phase.reception.opponentWeak')).toMatchObject({ tone: 'pro', params: { bSetterPosition: 3, efficiency: 0, teamEfficiency: 50 } });
  });

  it('the server of B when A receives: strong is a con, weak is a pro', () => {
    const strong = phaseMessages(evenA, xAsB, 2, 0, false);
    expect(serveAndReceptionKeys(strong)).toEqual(['matchup.phase.serve.opponentStrong']);
    expect(find(strong, 'matchup.phase.serve.opponentStrong')).toEqual({
      key: 'matchup.phase.serve.opponentStrong',
      tone: 'con',
      params: { bName: 'B', bSetterPosition: 1, serverKey: 'bS', serverJersey: '1', efficiency: 100, teamEfficiency: 50, serves: 20 },
    });
    const weak = phaseMessages(evenA, xAsB, 2, 3, false);
    expect(serveAndReceptionKeys(weak)).toEqual(['matchup.phase.serve.opponentWeak']);
    expect(find(weak, 'matchup.phase.serve.opponentWeak')).toMatchObject({ tone: 'pro', params: { bSetterPosition: 4, serverKey: 'bOPP', efficiency: 0, teamEfficiency: 50 } });
  });

  it('the server of A when A serves: strong is a pro, weak is a con', () => {
    const strong = phaseMessages(xAsA, evenB, 0, 2, true);
    expect(serveAndReceptionKeys(strong)).toEqual(['matchup.phase.serve.ownStrong']);
    expect(find(strong, 'matchup.phase.serve.ownStrong')?.tone).toBe('pro');
    const weak = phaseMessages(xAsA, evenB, 3, 2, true);
    expect(serveAndReceptionKeys(weak)).toEqual(['matchup.phase.serve.ownWeak']);
    expect(find(weak, 'matchup.phase.serve.ownWeak')).toEqual({
      key: 'matchup.phase.serve.ownWeak',
      tone: 'con',
      params: { aName: 'A', aSetterPosition: 4, serverKey: 'aOPP', serverJersey: '9', efficiency: 0, teamEfficiency: 50, serves: 20 },
    });
  });

  it('a weak server on a good reception is a handicap of the serving team; on a weak reception it is no duel', () => {
    // The weak server of P4 of X (the opposite) serves against P6 of X, its best reception rotation.
    const own = phaseMessages(xAsA, xAsB, 3, 1, true);
    expect(serveAndReceptionKeys(own)).toEqual(['matchup.phase.serveDuel.ownHandicap']);
    expect(find(own, 'matchup.phase.serveDuel.ownHandicap')).toEqual({
      key: 'matchup.phase.serveDuel.ownHandicap',
      tone: 'con',
      params: {
        aName: 'A', bName: 'B', aSetterPosition: 4, bSetterPosition: 6, serverKey: 'aOPP', serverJersey: '9',
        serverEfficiency: 0, teamServeEfficiency: 50, serves: 20, receptionEfficiency: 100, teamReceptionEfficiency: 50, receptions: 20,
      },
    });
    // The same duel seen by the team that receives: good news.
    const opponent = phaseMessages(xAsA, xAsB, 1, 3, false);
    expect(serveAndReceptionKeys(opponent)).toEqual(['matchup.phase.serveDuel.opponentHandicap']);
    expect(find(opponent, 'matchup.phase.serveDuel.opponentHandicap')).toMatchObject({
      tone: 'pro',
      params: { aSetterPosition: 6, bSetterPosition: 4, serverKey: 'bOPP', serverEfficiency: 0, receptionEfficiency: 100 },
    });
    // Weak server on a weak reception (P3 of X), strong server on a good one: two separate facts, one for each side.
    const bothWeak = phaseMessages(xAsA, xAsB, 3, 4, true);
    expect(serveAndReceptionKeys(bothWeak)).toEqual(['matchup.phase.serve.ownWeak', 'matchup.phase.reception.opponentWeak']);
    expect(bothWeak.filter((message) => serveAndReceptionKeys([message]).length > 0).map((message) => message.tone)).toEqual(['con', 'pro']);
    const bothStrong = phaseMessages(xAsA, xAsB, 0, 1, true);
    expect(serveAndReceptionKeys(bothStrong)).toEqual(['matchup.phase.serve.ownStrong', 'matchup.phase.reception.opponentGood']);
    expect(bothStrong.filter((message) => serveAndReceptionKeys([message]).length > 0).map((message) => message.tone)).toEqual(['pro', 'con']);
  });

  it('judges the server against the serve of his own team, and the reception against the reception of the team that receives', () => {
    // A: the server of P1 is at 75%, the others at 50% (team 54.2%), and A receives nothing (0%).
    // B: every server at 100%; B receives at 100% but in P5 (index 2), at 50% (team 91.7%).
    const A = team({ prefix: 'a', serve: (rotation) => (rotation === 0 ? '###-' : '#-'), reception: () => '-' });
    const B = team({ prefix: 'b', serve: () => '#+', reception: (rotation) => (rotation === 2 ? '#-' : '#+') });
    // Against the wrong team the labels would turn over: 75% is weak next to B's 100%, 50% is good next to A's 0%.
    const messages = phaseMessages(A, B, 0, 2, true);
    expect(serveAndReceptionKeys(messages)).toEqual(['matchup.phase.serveDuel.ownEdge']);
    expect(find(messages, 'matchup.phase.serveDuel.ownEdge')).toMatchObject({
      tone: 'pro',
      params: { serverKey: 'aS', serverEfficiency: 75, teamServeEfficiency: 54.2, receptionEfficiency: 50, teamReceptionEfficiency: 91.7 },
    });
  });

  it('the same when B serves: its server against the serve of B, the reception of A against the reception of A', () => {
    // B: the server of P1 at 75%, the others at 50% (team 54.2%). A: every server at 100%, and a reception of 50%
    // everywhere (level with its team). Next to the serve of A the server of B would be weak.
    const strongServers = team({ prefix: 'a', serve: () => '#+' });
    const oneGoodServer = team({ prefix: 'b', serve: (rotation) => (rotation === 0 ? '###-' : '#-') });
    const served = phaseMessages(strongServers, oneGoodServer, 2, 0, false);
    expect(serveAndReceptionKeys(served)).toEqual(['matchup.phase.serve.opponentStrong']);
    expect(find(served, 'matchup.phase.serve.opponentStrong')).toMatchObject({
      tone: 'con',
      params: { serverKey: 'bS', efficiency: 75, teamEfficiency: 54.2 },
    });
    // A: receives at 100%, but in P5 (index 2) at 50% (team 91.7%). B receives nothing (0%), and its servers are
    // all at 50% (level with their team). Next to the reception of B the 50% of A would be good.
    const oneWeakReception = team({ prefix: 'a', reception: (rotation) => (rotation === 2 ? '#-' : '#+') });
    const noReception = team({ prefix: 'b', reception: () => '-' });
    const received = phaseMessages(oneWeakReception, noReception, 2, 0, false);
    expect(serveAndReceptionKeys(received)).toEqual(['matchup.phase.reception.ownWeak']);
    expect(find(received, 'matchup.phase.reception.ownWeak')).toMatchObject({
      tone: 'con',
      params: { aSetterPosition: 5, efficiency: 50, teamEfficiency: 91.7 },
    });
  });
});

describe('key encounters', () => {
  const analysis = analyze(evenA, evenB, 5, 3, true);
  const sumVisits = (filter: (phase: MatchupPhase) => boolean): number =>
    analysis.phases.filter(filter).reduce((total, phase) => total + phase.visits, 0);
  const ofKind = <K extends KeyEncounter['kind']>(kind: K) =>
    analysis.keyEncounters.filter((encounter): encounter is Extract<KeyEncounter, { kind: K }> => encounter.kind === kind);

  it('are sorted by expected rallies, and n is the rounded number of visits', () => {
    expect(analysis.keyEncounters.length).toBeGreaterThan(12);
    analysis.keyEncounters.forEach((encounter, index) => {
      expect(encounter.n).toBe(Math.round(encounter.visits));
      expect(encounter.message.params.n).toBe(encounter.n);
      if (index > 0) expect(analysis.keyEncounters[index - 1].n).toBeGreaterThanOrEqual(encounter.n);
    });
  });

  it('attacker against blocker: weighted with the visits of the phases where the two face each other', () => {
    const duel = ofKind('attackerVsBlocker').find((encounter) => encounter.team === 'A' && encounter.attackerKey === 'aOH1' && encounter.blockerKey === 'bS');
    expect(duel).toBeDefined();
    const facing = (phase: MatchupPhase) => phase.pairs.some((pair) => pair.aKey === 'aOH1' && pair.bKey === 'bS');
    expect(duel!.phases).toEqual(analysis.phases.filter(facing).map((phase) => phase.index));
    expect(duel!.phases.length).toBeGreaterThan(0);
    expect(duel!.visits).toBeCloseTo(sumVisits(facing), 9);
    expect(duel).toMatchObject({ attackerPos: 4, blockerPos: 2, attackerRole: 'outside', blockerRole: 'setter' });
    expect(duel!.message).toMatchObject({ key: 'matchup.encounter.attackerVsBlocker', tone: 'pro', params: { attackerJersey: '7', blockerJersey: '1' } });
    // The other direction exists for two attackers, never with a setter as the attacker.
    expect(ofKind('attackerVsBlocker').some((encounter) => encounter.attackerKey === 'aS' || encounter.attackerKey === 'bS')).toBe(false);
    expect(ofKind('attackerVsBlocker').some((encounter) => encounter.team === 'B' && encounter.attackerKey === 'bMB1' && encounter.blockerKey === 'aMB1')).toBe(true);
    expect(ofKind('attackerVsBlocker').some((encounter) => encounter.team === 'A' && encounter.attackerKey === 'aMB1' && encounter.blockerKey === 'bMB1')).toBe(true);
  });

  it('server against rotation: one for each serving phase, counted in expected serves', () => {
    const serves = ofKind('serverVsRotation');
    expect(serves).toHaveLength(12);
    for (const encounter of serves) {
      const phase = analysis.phases[encounter.phases[0]];
      expect(encounter.phases).toHaveLength(1);
      expect(phase.aServes).toBe(encounter.team === 'A');
      expect(encounter.visits).toBe(phase.visits);
      expect(encounter.serverKey).toBe(phase.sides[encounter.team].serverKey);
      expect(encounter.ownSetterPosition).toBe(phase.sides[encounter.team].setterPosition);
      expect(encounter.againstSetterPosition).toBe(phase.sides[encounter.team === 'A' ? 'B' : 'A'].setterPosition);
      // The rotations come from the phase: the server's own one, and the one of the other team that receives him.
      expect(encounter.ownRotation).toBe(encounter.team === 'A' ? phase.ra : phase.rb);
      expect(encounter.againstRotation).toBe(encounter.team === 'A' ? phase.rb : phase.ra);
      expect(encounter.ownSetterPosition).toBe(ROTATION_SETTER_POSITIONS[encounter.ownRotation]);
      expect(encounter.againstSetterPosition).toBe(ROTATION_SETTER_POSITIONS[encounter.againstRotation]);
      expect(encounter.serverKey).toBe(lineupOf(encounter.team === 'A' ? 'a' : 'b', encounter.ownRotation)[0]);
      expect(encounter.message.params).toMatchObject({
        team: encounter.team,
        serverKey: encounter.serverKey,
        ownSetterPosition: ROTATION_SETTER_POSITIONS[encounter.ownRotation],
        againstSetterPosition: ROTATION_SETTER_POSITIONS[encounter.againstRotation],
      });
    }
    // By hand. A starts in P2 (index 5) and serves first against P4 of B (index 3): the server is the middle #5.
    const first = serves.find((encounter) => encounter.team === 'A' && encounter.ownRotation === 5)!;
    expect(first).toMatchObject({ serverKey: 'aMB1', againstRotation: 3, ownSetterPosition: 2, againstSetterPosition: 4, phases: [0] });
    expect(first.message).toEqual({
      key: 'matchup.encounter.serverVsRotation',
      tone: 'info',
      params: { aName: 'A', bName: 'B', team: 'A', serverKey: 'aMB1', serverJersey: '5', ownSetterPosition: 2, againstSetterPosition: 4, n: first.n },
    });
    // B wins the side-out, rotates to P3 (index 4) and its outside #11 serves against the same P2 of A.
    const second = serves.find((encounter) => encounter.team === 'B' && encounter.ownRotation === 4)!;
    expect(second).toMatchObject({ serverKey: 'bOH2', againstRotation: 5, ownSetterPosition: 3, againstSetterPosition: 2, phases: [1] });
    expect(second.message.params).toMatchObject({ team: 'B', serverKey: 'bOH2', serverJersey: '11', ownSetterPosition: 3, againstSetterPosition: 2 });
  });

  it('setter in the front row against three attackers: phases and expected rallies', () => {
    const front = ofKind('setterFrontVsAttackers');
    for (const teamId of ['A', 'B'] as const) {
      const other = teamId === 'A' ? 'B' : 'A';
      const happens = (phase: MatchupPhase) => phase.sides[teamId].setterInFront && !phase.sides[other].setterInFront;
      const encounter = front.find((entry) => entry.team === teamId);
      const expectedPhases = analysis.phases.filter(happens).map((phase) => phase.index);
      if (expectedPhases.length === 0) {
        expect(encounter).toBeUndefined();
        continue;
      }
      expect(encounter!.phases).toEqual(expectedPhases);
      expect(encounter!.visits).toBeCloseTo(sumVisits(happens), 9);
      expect(encounter!.message).toMatchObject({ tone: teamId === 'A' ? 'con' : 'pro', params: { team: teamId, phases: expectedPhases.length } });
    }
    // A starts in P2 and B in P4, both with the setter at the net: the first phase is "both in front".
    expect(keysOf(analysis.phases[0].messages)).toContain('matchup.phase.setter.bothFront');
    // Setters on opposite rows (A in P1, B in P4): each phase has one of the two sentences.
    const opposite = analyze(evenA, evenB, 0, 3, true);
    expect(keysOf(opposite.phases[0].messages)).toContain('matchup.phase.setter.opponentFront');
    expect(find(opposite.phases[0].messages, 'matchup.phase.setter.opponentFront')?.tone).toBe('pro');
    const mine = opposite.phases.find((phase) => phase.sides.A.setterInFront && !phase.sides.B.setterInFront);
    expect(mine && find(mine.messages, 'matchup.phase.setter.ownFront')?.tone).toBe('con');
  });
});

describe('strong point in attack', () => {
  // A: in P2 (index 5) the outside in the front row is the strong point; in P1 (index 0) it is the outside of the back row.
  const A = team({
    prefix: 'a',
    attacks: (rotation) => (rotation === 5
      ? [{ tag: 'OH1', evaluations: '#########-=/' }, { tag: 'MB2', evaluations: '##--' }]
      : rotation === 0 ? [{ tag: 'OH2', evaluations: '########--' }] : []),
  });
  // B: in P1 (index 0) the opposite is the strong point.
  const B = team({ prefix: 'b', attacks: (rotation) => (rotation === 0 ? [{ tag: 'OPP', evaluations: '#######---=' }] : []) });

  it('names the blocker in front of him, a pro when that blocker is the setter', () => {
    // A in P2 serves against B in P4: B's setter is at the net, in 2 after the exchange, in front of A's outside in 4.
    const phase = analyze(A, B, 5, 3, true).phases[0];
    expect(find(phase.messages, 'matchup.phase.attack.ownTop.vsBlocker')).toEqual({
      key: 'matchup.phase.attack.ownTop.vsBlocker',
      tone: 'pro',
      params: {
        aName: 'A',
        bName: 'B',
        attackerKey: 'aOH1',
        attackerJersey: '7',
        efficiency: 58.3, // (9 - 2) / 12
        share: 75, // 12 of the 16 attacks of the rotation
        attacks: 12,
        netPosition: 4,
        blockerKey: 'bS',
        blockerJersey: '1',
        blockerRole: 'setter',
        blockerNetPosition: 2,
      },
    });
    // Against B in P1 the same attacker faces the opposite: a fact, not a pro.
    const other = analyze(A, B, 5, 0, true).phases[0];
    expect(find(other.messages, 'matchup.phase.attack.ownTop.vsBlocker')).toMatchObject({ tone: 'info', params: { blockerKey: 'bOPP', blockerRole: 'opposite' } });
    // And B's strong point (opposite, in 2) attacks in front of A's outside in 4.
    expect(find(other.messages, 'matchup.phase.attack.opponentTop.vsBlocker')).toMatchObject({
      tone: 'info',
      params: { attackerKey: 'bOPP', netPosition: 2, blockerKey: 'aOH1', blockerNetPosition: 4, attacks: 11 },
    });
  });

  it('says when the strong point is in the back row, and skips the rule when there is none', () => {
    const phase = analyze(A, B, 0, 3, true).phases[0];
    expect(find(phase.messages, 'matchup.phase.attack.ownTop.backRow')).toMatchObject({ tone: 'info', params: { attackerKey: 'aOH2', attacks: 10 } });
    expect(keysOf(phase.messages).some((key) => key.startsWith('matchup.phase.attack.opponentTop'))).toBe(false);
  });

  it('a strong point of B in front of the setter of A is a con', () => {
    // Mirror of the first case: B plays the part of A.
    const phase = analyze(B, A, 3, 5, false).phases[0];
    expect(find(phase.messages, 'matchup.phase.attack.opponentTop.vsBlocker')).toMatchObject({
      tone: 'con',
      params: { attackerKey: 'aOH1', blockerKey: 'bS', blockerRole: 'setter' },
    });
  });
});

describe('message catalogue', () => {
  it('every message has a key of the catalogue and exactly its params, as plain strings and numbers', () => {
    const rich = team({
      prefix: 'a',
      cp: [0.5, 0.66, 0.3, 0.7, 0.62, 0.54],
      bp: [0.3, 0.5, 0.36, 0.45, 0.25, 0.4],
      serve: (rotation) => (rotation === 0 ? '#+' : rotation === 3 ? '-=' : '#-'),
      reception: (rotation) => (rotation === 1 ? '#+' : rotation === 4 ? '-' : '#-'),
      attacks: (rotation) => [{ tag: rotation % 2 === 0 ? 'OH1' : 'OPP', evaluations: '########--=' }],
    });
    const richB = team({
      prefix: 'b',
      cp: [0.7, 0.45, 0.6, 0.5, 0.75, 0.6],
      bp: [0.45, 0.3, 0.4, 0.55, 0.4, 0.35],
      serve: (rotation) => (rotation === 2 ? '#+' : rotation === 5 ? '-=' : '#-'),
      reception: (rotation) => (rotation === 0 ? '#+' : rotation === 3 ? '-' : '#-'),
      attacks: (rotation) => [{ tag: rotation % 2 === 0 ? 'OH2' : 'MB1', evaluations: '#######---' }],
    });
    const seen = new Set<string>();
    const check = (message: MatchupMessage, prefix: string): void => {
      const names = matchupMessageParamNames(message.key);
      expect(names, message.key).not.toBeNull();
      expect(message.key.startsWith(prefix), message.key).toBe(true);
      expect(Object.keys(message.params).sort(), message.key).toEqual([...names!].sort());
      for (const value of Object.values(message.params)) {
        expect(typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)), message.key).toBe(true);
      }
      expect(['pro', 'con', 'info']).toContain(message.tone);
      seen.add(message.key);
    };
    for (const ra0 of ROTATION_INDEXES) {
      for (const rb0 of ROTATION_INDEXES) {
        for (const aFirst of [true, false]) {
          const analysis = analyze(rich, richB, ra0, rb0, aFirst);
          for (const message of analysis.messages) check(message, 'matchup.set.');
          for (const phase of analysis.phases) for (const message of phase.messages) check(message, 'matchup.phase.');
          for (const encounter of analysis.keyEncounters) check(encounter.message, 'matchup.encounter.');
        }
      }
    }
    // The rich fixtures exercise most of the catalogue. This test checks keys and param names only: which
    // sentence is produced when, and with which tone, is asserted rule by rule in the tests above.
    expect(seen.size).toBeGreaterThan(25);
    for (const key of seen) expect(Object.keys(MATCHUP_ANALYSIS_MESSAGES)).toContain(key);
    expect(matchupMessageParamNames('matchup.other.key')).toBeNull();
  });

  it('the set sentences give the win probability and the expected rallies as numbers', () => {
    const strong = team({ prefix: 'a', cp: 0.7, bp: 0.5 });
    const analysis = analyze(strong, evenB, 3, 1, false, { target: 15, names: { A: 'Home', B: 'Guests' } });
    expect(analysis.messages[0]).toEqual({
      key: 'matchup.set.winProbability',
      tone: 'pro',
      params: {
        aName: 'Home',
        bName: 'Guests',
        winProbability: Math.round(analysis.winProbA * 1000) / 10,
        aSetterPosition: 4,
        bSetterPosition: 6,
        firstServe: 'B',
        target: 15,
      },
    });
    expect(analysis.messages[1]).toEqual({
      key: 'matchup.set.expectedRallies',
      tone: 'info',
      params: { rallies: Math.round(analysis.expectedRallies), target: 15 },
    });
    expect(find(analyze(evenB, strong, 1, 3, true).messages, 'matchup.set.winProbability')?.tone).toBe('con');
  });
});
