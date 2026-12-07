// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Constraints on a matchup (spec 1d): what the coach wants from the start of the set, besides the
// probability of winning it. Three kinds:
//  - attack: my player X attacks in front of their Y (or blocks their Y);
//  - avoidServer: their server X should not serve against some of my rotations;
//  - seekServer: my best server against their weakest reception rotations.
//
// Every constraint is measured on its own, in expected rallies (the visits of the phases where it
// holds). The six starts of A are then compared criterion by criterion: the set win probability
// and each constraint stay SEPARATE, they are never merged into one score. What comes out is who
// is best for what, how far the others are, the compromises and the starts that no other start
// beats on everything (Pareto).
//
// The last part ranks the starts of A when the start of B is not known, only a distribution of
// it: expected value and worst case. It reads the engine only.
//
// Units: win probabilities are 0..1; deltas of win probability are percentage points with one
// decimal; visits are expected rallies and n is their rounded value; every number inside a
// message is 0..100 with one decimal, or a whole number of rallies.
//
// Comparisons between starts are made on the values the user reads: the win probability in
// tenths of a point and the constraints in whole expected rallies. Two starts that show the same
// numbers are therefore always treated the same way.
//
// Pure module: no React, no browser APIs, no randomness. Text is never written here.

import { setWinProb } from './engine';
import type { EngineTeam } from './engine';
import { NET_POSITIONS, analyzeMatchup } from './incastro';
import type { MatchupAnalysis, MatchupPhase, MatchupSchemes } from './incastro';
import { weakReceptionRotations } from './profile';
import type { TeamProfile } from './profile';
import { FRONT_ROW_POSITIONS, ROTATION_INDEXES, setterPositionOfRotation } from './types';
import type { CourtPos, MatchupMessage, MatchupParams, MatchupPlayers, RotationIndex, TeamId } from './types';

/** 1 is the most important. The priority orders the sentences; it never weighs a constraint against another. */
export type ConstraintPriority = 1 | 2 | 3;

interface ConstraintBase {
  /** Unique among the constraints given to evaluateStarts. */
  id: string;
  priority: ConstraintPriority;
  /** Free text of the user, passed through. */
  label?: string;
}

/**
 * My player and their player face each other at the net after the exchange.
 * role 'attacker': my player attacks in front of their player; role 'blocker': my player blocks
 * their player. A setter does not count as the attacker (same rule as the key encounters).
 */
export interface AttackConstraint extends ConstraintBase {
  kind: 'attack';
  myPlayerKey: string;
  theirPlayerKey: string;
  role: 'attacker' | 'blocker';
}

/**
 * Rotations given one by one, or the N weakest in reception of the receiving team
 * (weakReceptionRotations). Only rotations that received at least one rally can be among the
 * weakest: with fewer than N of them, fewer rotations are looked at.
 */
export type ConstraintRotations = { rotations: readonly RotationIndex[] } | { weakestN: number };

/** Their server should not serve against these rotations of mine. */
export interface AvoidServerConstraint extends ConstraintBase {
  kind: 'avoidServer';
  theirServerKey: string;
  against: ConstraintRotations;
}

/**
 * My server against their reception rotations (their N weakest, or the ones chosen). The server is
 * the one the coach picked (`myServerKey`), else my best server (see bestServerOf).
 */
export interface SeekServerConstraint extends ConstraintBase {
  kind: 'seekServer';
  against: ConstraintRotations;
  myServerKey?: string;
}

export type Constraint = AttackConstraint | AvoidServerConstraint | SeekServerConstraint;

export type ConstraintGoal = 'maximize' | 'minimize';

/**
 * Why a constraint cannot be measured:
 *  - unknownPlayer: the player key is not among the players of the team;
 *  - playerNotInLineup: the player is known but is in no usual lineup of the team;
 *  - netPlaceUnknown: the player is in the front row but his place at the net is never known (no role, or two players for one place);
 *  - unknownServer: the player is not the server of any rotation of his team;
 *  - noQualifiedServer: no server of the team has the minimum number of serves;
 *  - noRotations: the list of rotations is empty (or N is below 1);
 *  - noReceptionData: the team whose weakest reception rotations are asked for has no received rally.
 */
export type UnresolvedReason =
  | 'unknownPlayer'
  | 'playerNotInLineup'
  | 'netPlaceUnknown'
  | 'unknownServer'
  | 'noQualifiedServer'
  | 'noRotations'
  | 'noReceptionData';

export interface ConstraintMeasure {
  /** Sum of the expected visits of the phases where the constraint holds: expected rallies. 0 when not resolved. */
  visits: number;
  /** Math.round(visits). */
  n: number;
  /** Indexes (0..11) of the phases where it holds. */
  phases: number[];
  /** 'attack' and 'seekServer' are to maximize, 'avoidServer' is to minimize. */
  goal: ConstraintGoal;
  /** False when the data needed to measure it is missing: the constraint then takes no part in any comparison. */
  resolved: boolean;
  unresolvedReason: UnresolvedReason | null;
  /** The server the constraint is about: theirs for avoidServer, my best one for seekServer; null for attack or when unknown. */
  serverKey: string | null;
  /** The rotations the constraint looks at: mine for avoidServer, theirs for seekServer (weakest first when asked by N); empty for attack. */
  targetRotations: RotationIndex[];
}

export interface ConstraintContext {
  A: TeamProfile;
  B: TeamProfile;
  params: Pick<MatchupParams, 'reliability'>;
}

const COMPARE_EPSILON = 1e-9;

const toTenths = (value: number): number => Math.round(value * 10);
const percentTenths = (ratio: number): number => toTenths(ratio * 100);
const jerseyOf = (players: MatchupPlayers, key: string): string => players[key]?.jersey ?? key;
const isRotationIndex = (value: number): value is RotationIndex => Number.isInteger(value) && value >= 0 && value <= 5;

export interface BestServer {
  playerKey: string;
  /** Serves and efficiency (ratio, as in the profile) over the rotations where he has the minimum number of serves. */
  serves: number;
  efficiency: number;
  /** Every rotation of the team where he is the server. */
  rotations: RotationIndex[];
}

/**
 * The best server of a team: the highest serve efficiency among the servers of its rotations that
 * have the minimum number of serves (RotationServer.meetsMinimum). A player who serves in more
 * than one rotation counts once, with the mean of his efficiencies weighted by the serves.
 * Ties go to the player with more serves, then to the lower key. Null when nobody qualifies.
 */
export function bestServerOf(profile: TeamProfile): BestServer | null {
  const byPlayer = new Map<string, { serves: number; weighted: number }>();
  for (const rotation of profile.rotations) {
    const server = rotation.server;
    if (!server || !server.meetsMinimum || server.efficiency === null || server.serves <= 0) continue;
    const entry = byPlayer.get(server.playerKey) ?? { serves: 0, weighted: 0 };
    entry.serves += server.serves;
    entry.weighted += server.efficiency * server.serves;
    byPlayer.set(server.playerKey, entry);
  }
  let best: { playerKey: string; serves: number; efficiency: number } | null = null;
  for (const [playerKey, entry] of byPlayer) {
    const candidate = { playerKey, serves: entry.serves, efficiency: entry.weighted / entry.serves };
    if (best === null) { best = candidate; continue; }
    const difference = candidate.efficiency - best.efficiency;
    const better = difference > COMPARE_EPSILON
      || (Math.abs(difference) <= COMPARE_EPSILON
        && (candidate.serves > best.serves || (candidate.serves === best.serves && candidate.playerKey < best.playerKey)));
    if (better) best = candidate;
  }
  if (best === null) return null;
  const bestKey = best.playerKey;
  return {
    ...best,
    rotations: profile.rotations.filter((rotation) => rotation.server?.playerKey === bestKey).map((rotation) => rotation.rotation),
  };
}

type RotationsResult = { rotations: RotationIndex[] } | { reason: UnresolvedReason };

/** The rotations a server constraint looks at, in the team that receives. */
function resolveRotations(
  against: ConstraintRotations,
  receiver: TeamProfile,
  params: Pick<MatchupParams, 'reliability'>,
): RotationsResult {
  if ('rotations' in against) {
    const rotations = ROTATION_INDEXES.filter((rotation) => against.rotations.includes(rotation));
    return rotations.length > 0 ? { rotations } : { reason: 'noRotations' };
  }
  const count = Math.min(6, Math.floor(against.weakestN));
  if (!(count >= 1)) return { reason: 'noRotations' };
  // A rotation that never received has the team average as its rate: calling it "weak" would be
  // invented. Only the rotations with received rallies are candidates, so fewer than N can come
  // back, and none at all (noReceptionData) when the team never received.
  const candidates = weakReceptionRotations(receiver, params).filter((entry) => entry.cpRallies > 0);
  if (candidates.length === 0) return { reason: 'noReceptionData' };
  return { rotations: candidates.slice(0, count).map((entry) => entry.rotation) };
}

interface MeasureExtras {
  serverKey?: string | null;
  targetRotations?: RotationIndex[];
}

function unresolved(goal: ConstraintGoal, reason: UnresolvedReason, extras: MeasureExtras = {}): ConstraintMeasure {
  return {
    visits: 0,
    n: 0,
    phases: [],
    goal,
    resolved: false,
    unresolvedReason: reason,
    serverKey: extras.serverKey ?? null,
    targetRotations: extras.targetRotations ?? [],
  };
}

function measured(goal: ConstraintGoal, phases: readonly MatchupPhase[], extras: MeasureExtras = {}): ConstraintMeasure {
  const visits = phases.reduce((sum, phase) => sum + phase.visits, 0);
  return {
    visits,
    n: Math.round(visits),
    phases: phases.map((phase) => phase.index),
    goal,
    resolved: true,
    unresolvedReason: null,
    serverKey: extras.serverKey ?? null,
    targetRotations: extras.targetRotations ?? [],
  };
}

/**
 * Can the player be followed at the net? Null when he can: he has a place at the net in at least
 * one phase, or he is in the lineups but never in the front row (he then simply never meets anybody).
 */
function netPlaceIssue(analysis: MatchupAnalysis, team: TeamId, key: string, players: MatchupPlayers): UnresolvedReason | null {
  let inLineup = false;
  let inFrontRow = false;
  for (const phase of analysis.phases) {
    const side = phase.sides[team];
    if (NET_POSITIONS.some((place) => side.net[place]?.playerKey === key)) return null;
    for (const slot of side.slots) {
      if (slot.playerKey !== key) continue;
      inLineup = true;
      if (FRONT_ROW_POSITIONS.includes(slot.courtPosition)) inFrontRow = true;
    }
  }
  if (!inLineup) return Object.prototype.hasOwnProperty.call(players, key) ? 'playerNotInLineup' : 'unknownPlayer';
  return inFrontRow ? 'netPlaceUnknown' : null;
}

function measureAttack(analysis: MatchupAnalysis, constraint: AttackConstraint, ctx: ConstraintContext): ConstraintMeasure {
  const issue = netPlaceIssue(analysis, 'A', constraint.myPlayerKey, ctx.A.players)
    ?? netPlaceIssue(analysis, 'B', constraint.theirPlayerKey, ctx.B.players);
  if (issue !== null) return unresolved('maximize', issue);
  const phases = analysis.phases.filter((phase) => phase.pairs.some((pair) =>
    pair.aKey === constraint.myPlayerKey
    && pair.bKey === constraint.theirPlayerKey
    // The attacker is my player (role 'attacker') or theirs (role 'blocker'): never a setter.
    && (constraint.role === 'attacker' ? pair.aRole : pair.bRole) !== 'setter'));
  return measured('maximize', phases);
}

function measureAvoidServer(analysis: MatchupAnalysis, constraint: AvoidServerConstraint, ctx: ConstraintContext): ConstraintMeasure {
  const serverKey = constraint.theirServerKey;
  const target = resolveRotations(constraint.against, ctx.A, ctx.params);
  const targetRotations = 'rotations' in target ? target.rotations : [];
  if (!ctx.B.rotations.some((rotation) => rotation.server?.playerKey === serverKey)) {
    return unresolved('minimize', 'unknownServer', { serverKey, targetRotations });
  }
  if ('reason' in target) return unresolved('minimize', target.reason, { serverKey });
  const phases = analysis.phases.filter((phase) =>
    !phase.aServes && phase.sides.B.serverKey === serverKey && targetRotations.includes(phase.ra));
  return measured('minimize', phases, { serverKey, targetRotations });
}

function measureSeekServer(analysis: MatchupAnalysis, constraint: SeekServerConstraint, ctx: ConstraintContext): ConstraintMeasure {
  const target = resolveRotations(constraint.against, ctx.B, ctx.params);
  const targetRotations = 'rotations' in target ? target.rotations : [];
  let serverKey: string;
  if (constraint.myServerKey !== undefined) {
    serverKey = constraint.myServerKey;
    if (!ctx.A.rotations.some((rotation) => rotation.server?.playerKey === serverKey)) {
      return unresolved('maximize', 'unknownServer', { serverKey, targetRotations });
    }
  } else {
    const server = bestServerOf(ctx.A);
    if (server === null) return unresolved('maximize', 'noQualifiedServer', { targetRotations });
    serverKey = server.playerKey;
  }
  if ('reason' in target) return unresolved('maximize', target.reason, { serverKey });
  const phases = analysis.phases.filter((phase) =>
    phase.aServes && phase.sides.A.serverKey === serverKey && targetRotations.includes(phase.rb));
  return measured('maximize', phases, { serverKey, targetRotations });
}

/**
 * Measures one constraint on one analysed matchup: the expected rallies in which it holds.
 * `ctx` holds the two profiles the analysis was made from (A is "my" team) and the parameters.
 */
export function measureConstraint(analysis: MatchupAnalysis, constraint: Constraint, ctx: ConstraintContext): ConstraintMeasure {
  if (constraint.kind === 'attack') return measureAttack(analysis, constraint, ctx);
  if (constraint.kind === 'avoidServer') return measureAvoidServer(analysis, constraint, ctx);
  return measureSeekServer(analysis, constraint, ctx);
}

// ---------------------------------------------------------------------------------------------
// The six starts of A against one start of B
// ---------------------------------------------------------------------------------------------

const ATTACK_SUBJECT = ['myKey', 'myJersey', 'theirKey', 'theirJersey'] as const;
const SERVER_SUBJECT = ['serverKey', 'serverJersey', 'rotations'] as const;
const CONSTRAINT_BEST = [
  'aName', 'bName', 'constraintId', 'priority', 'setterPosition', 'n',
  'winProbability', 'bestWinProbability', 'delta', 'bestSetterPosition',
] as const;
const WIN_PROBABILITY_BEST = [
  'aName', 'bName', 'constraintId', 'priority', 'setterPosition', 'n',
  'winProbability', 'bestN', 'gap', 'bestSetterPosition',
] as const;

/**
 * Sentences about the starts (prefix "matchup.start."): key -> names of the params. All of them
 * are compromises, tone "info": one side of the sentence is good for A and the other is not.
 * They are written only for a constraint that cannot be had together with the best win
 * probability: when one start is the best on both, there is no compromise to show.
 *
 * Common params: aName / bName as given to evaluateStarts; constraintId and priority of the
 * constraint; setterPosition = the P number of the start of A the sentence is about; n = expected
 * rallies in which the constraint holds from that start (whole number); winProbability = set win
 * probability of that start (0..100, one decimal).
 *
 * The last part of the key says what the constraint is about:
 *  - attacker: my player (myKey / myJersey) attacks in front of theirs (theirKey / theirJersey); to maximize;
 *  - blocker: my player blocks theirs; to maximize;
 *  - avoidServer: their server (serverKey / serverJersey) serves against my rotations; to minimize;
 *  - seekServer: my best server serves against their rotations; to maximize.
 * `rotations` is the list of the setter positions of the rotations looked at, joined by commas ("4,3").
 */
export const MATCHUP_START_MESSAGES = {
  // The start is the best one for the constraint, but its win probability is `delta` points (negative) below
  // bestWinProbability, the one of the best start (bestSetterPosition).
  'matchup.start.tradeoff.constraintBest.attacker': [...CONSTRAINT_BEST, ...ATTACK_SUBJECT],
  'matchup.start.tradeoff.constraintBest.blocker': [...CONSTRAINT_BEST, ...ATTACK_SUBJECT],
  'matchup.start.tradeoff.constraintBest.avoidServer': [...CONSTRAINT_BEST, ...SERVER_SUBJECT],
  'matchup.start.tradeoff.constraintBest.seekServer': [...CONSTRAINT_BEST, ...SERVER_SUBJECT],
  // The start has the best win probability, but the constraint holds in n rallies against bestN of the best start
  // for it (bestSetterPosition). gap = n - bestN: negative for a constraint to maximize, positive for one to minimize.
  'matchup.start.tradeoff.winProbabilityBest.attacker': [...WIN_PROBABILITY_BEST, ...ATTACK_SUBJECT],
  'matchup.start.tradeoff.winProbabilityBest.blocker': [...WIN_PROBABILITY_BEST, ...ATTACK_SUBJECT],
  'matchup.start.tradeoff.winProbabilityBest.avoidServer': [...WIN_PROBABILITY_BEST, ...SERVER_SUBJECT],
  'matchup.start.tradeoff.winProbabilityBest.seekServer': [...WIN_PROBABILITY_BEST, ...SERVER_SUBJECT],
} as const;

export type MatchupStartMessageKey = keyof typeof MATCHUP_START_MESSAGES;

type ConstraintSubject = 'attacker' | 'blocker' | 'avoidServer' | 'seekServer';

export interface EvaluateStartsInput {
  A: TeamProfile;
  B: TeamProfile;
  /** The start of B, taken as known. */
  rb0: RotationIndex;
  aServesFirst: boolean;
  constraints: readonly Constraint[];
  params: MatchupParams;
  /** The systems of the two teams, passed to analyzeMatchup as they are. */
  schemes?: MatchupSchemes;
  /** 25 by default, 15 for the tie-break. */
  target?: number;
  names?: { A: string; B: string };
}

/** One constraint seen from one start of A. */
export interface StartConstraintResult {
  constraint: Constraint;
  measure: ConstraintMeasure;
  /** True when the constraint is resolved from all six starts: only then it is compared. */
  compared: boolean;
  /** n of the best start for this constraint (the highest when maximizing, the lowest when minimizing); null when not compared. */
  bestN: number | null;
  /** n - bestN, in whole expected rallies: 0 at the best start, negative when maximizing, positive when minimizing; null when not compared. */
  gap: number | null;
  /** This start reaches bestN (ties included). */
  isBest: boolean;
  /** The six starts do not all give the same n: the constraint can tell them apart. */
  differs: boolean;
}

export interface StartEvaluation {
  ra0: RotationIndex;
  /** The P number of the start. */
  setterPosition: CourtPos;
  /** Probability that A wins the set from this start, 0..1. */
  winProbA: number;
  /** Win probability in points minus the one of the best start: 0 or negative, one decimal. */
  deltaVsBest: number;
  /** deltaVsBest is 0 (ties included). */
  bestForWinProb: boolean;
  /** One entry for each constraint, in the order given. */
  constraints: StartConstraintResult[];
  /** Ids of the compared constraints for which this start is the best one; a constraint that gives the same n from every start is left out. */
  bestForConstraint: string[];
  /**
   * The compromises of this start (keys "matchup.start.tradeoff.*"), by priority, then in the order of the
   * constraints. A constraint gives one only when no start is the best both for it and for the win probability.
   */
  tradeoffs: MatchupMessage[];
  /** No other start is at least as good on the win probability and on every compared constraint, and better on one of them. */
  paretoOptimal: boolean;
  /** The full analysis of the start, so that it can be opened without computing it again. */
  analysis: MatchupAnalysis;
}

function subjectOf(
  constraint: Constraint,
  measure: ConstraintMeasure,
  ctx: ConstraintContext,
): { subject: ConstraintSubject; params: Record<string, string | number> } {
  if (constraint.kind === 'attack') {
    return {
      subject: constraint.role,
      params: {
        myKey: constraint.myPlayerKey,
        myJersey: jerseyOf(ctx.A.players, constraint.myPlayerKey),
        theirKey: constraint.theirPlayerKey,
        theirJersey: jerseyOf(ctx.B.players, constraint.theirPlayerKey),
      },
    };
  }
  const serverKey = measure.serverKey ?? '';
  return {
    subject: constraint.kind,
    params: {
      serverKey,
      serverJersey: jerseyOf(constraint.kind === 'avoidServer' ? ctx.B.players : ctx.A.players, serverKey),
      rotations: measure.targetRotations.map(setterPositionOfRotation).join(','),
    },
  };
}

/**
 * The six starts of A against a given start of B and a given first serve. For each of them: the
 * set win probability, the measure of every constraint, the distance from the best start on each
 * criterion, the compromises and whether the start is Pareto optimal.
 *
 * Nothing is merged: a start can be the best for the win probability and the worst for a
 * constraint, and the result says both. Always six entries, in rotation order (P1, P6, P5, P4, P3, P2).
 */
export function evaluateStarts(input: EvaluateStartsInput): StartEvaluation[] {
  const { A, B, rb0, aServesFirst, constraints, params } = input;
  const ctx: ConstraintContext = { A, B, params };
  const analyses = ROTATION_INDEXES.map((ra0) => analyzeMatchup({
    A, B, ra0, rb0, aServesFirst, params, schemes: input.schemes, target: input.target, names: input.names,
  }));
  const names = analyses[0].names;
  const measures = analyses.map((analysis) => constraints.map((constraint) => measureConstraint(analysis, constraint, ctx)));

  // Win probability, compared in tenths of a point.
  const winTenths = analyses.map((analysis) => percentTenths(analysis.winProbA));
  const bestWinTenths = Math.max(...winTenths);
  const summaries = constraints.map((_, column) => {
    const ofStarts = measures.map((row) => row[column]);
    const compared = ofStarts.every((measure) => measure.resolved);
    const values = ofStarts.map((measure) => measure.n);
    const highest = Math.max(...values);
    const lowest = Math.min(...values);
    const bestN = ofStarts[0].goal === 'maximize' ? highest : lowest;
    // The start named as the best for the constraint: among the equal ones, the highest win probability.
    let bestStart = -1;
    values.forEach((value, index) => {
      if (value !== bestN) return;
      if (bestStart < 0 || analyses[index].winProbA > analyses[bestStart].winProbA) bestStart = index;
    });
    // Is one of the starts with the best win probability (ties in tenths included) also best for
    // the constraint? Then the two can be had together and no start shows a compromise on it.
    const bestOfBoth = compared && values.some((value, index) => value === bestN && winTenths[index] === bestWinTenths);
    return { compared, bestN, bestStart, differs: compared && highest !== lowest, bestOfBoth };
  });

  // Criteria of the Pareto comparison, all "higher is better": win probability, then each compared constraint.
  const criteria = analyses.map((_, row) => [
    winTenths[row],
    ...summaries.flatMap((summary, column) => {
      if (!summary.compared) return [];
      const measure = measures[row][column];
      return [measure.goal === 'maximize' ? measure.n : -measure.n];
    }),
  ]);
  const dominates = (other: readonly number[], own: readonly number[]): boolean =>
    other.every((value, index) => value >= own[index]) && other.some((value, index) => value > own[index]);

  // The start named as "the best" in a sentence: among the starts tied on the shown tenths of the
  // win probability, one that no other start beats on every criterion (the rule of the
  // recommendation); then the highest exact probability, the first in rotation order when equal.
  const isPareto = (row: number): boolean => !criteria.some((other, index) => index !== row && dominates(other, criteria[row]));
  const topRows = analyses.map((_, row) => row).filter((row) => winTenths[row] === bestWinTenths);
  const candidates = topRows.some(isPareto) ? topRows.filter(isPareto) : topRows;
  const bestWinStart = candidates.reduce((best, row) => (analyses[row].winProbA > analyses[best].winProbA ? row : best), candidates[0]);

  return analyses.map((analysis, row): StartEvaluation => {
    const setterPosition = setterPositionOfRotation(analysis.ra0);
    const bestForWinProb = winTenths[row] === bestWinTenths;
    const results = constraints.map((constraint, column): StartConstraintResult => {
      const measure = measures[row][column];
      const summary = summaries[column];
      return {
        constraint,
        measure,
        compared: summary.compared,
        bestN: summary.compared ? summary.bestN : null,
        gap: summary.compared ? measure.n - summary.bestN : null,
        isBest: summary.compared && measure.n === summary.bestN,
        differs: summary.differs,
      };
    });

    const tradeoffs: Array<{ priority: number; order: number; message: MatchupMessage }> = [];
    results.forEach((result, column) => {
      // A compromise needs a constraint that tells the starts apart and a start that is best on one side only.
      if (!result.differs || result.isBest === bestForWinProb) return;
      // And it must be a real one: when a start with the best win probability is also best for the
      // constraint, nothing is given up by choosing it, so no sentence is written (a start that
      // merely ties on the constraint does not "pay" its lower win probability for it).
      if (summaries[column].bestOfBoth) return;
      const { subject, params: subjectParams } = subjectOf(result.constraint, result.measure, ctx);
      const common = {
        aName: names.A,
        bName: names.B,
        constraintId: result.constraint.id,
        priority: result.constraint.priority,
        setterPosition,
        n: result.measure.n,
        winProbability: winTenths[row] / 10,
      };
      const message: MatchupMessage = result.isBest
        ? {
          key: `matchup.start.tradeoff.constraintBest.${subject}` satisfies MatchupStartMessageKey,
          tone: 'info',
          params: {
            ...common,
            bestWinProbability: bestWinTenths / 10,
            delta: (winTenths[row] - bestWinTenths) / 10,
            bestSetterPosition: setterPositionOfRotation(analyses[bestWinStart].ra0),
            ...subjectParams,
          },
        }
        : {
          key: `matchup.start.tradeoff.winProbabilityBest.${subject}` satisfies MatchupStartMessageKey,
          tone: 'info',
          params: {
            ...common,
            bestN: summaries[column].bestN,
            gap: result.measure.n - summaries[column].bestN,
            bestSetterPosition: setterPositionOfRotation(analyses[summaries[column].bestStart].ra0),
            ...subjectParams,
          },
        };
      tradeoffs.push({ priority: result.constraint.priority, order: column, message });
    });
    tradeoffs.sort((a, b) => a.priority - b.priority || a.order - b.order);

    return {
      ra0: analysis.ra0,
      setterPosition,
      winProbA: analysis.winProbA,
      deltaVsBest: (winTenths[row] - bestWinTenths) / 10,
      bestForWinProb,
      constraints: results,
      bestForConstraint: results.filter((result) => result.isBest && result.differs).map((result) => result.constraint.id),
      tradeoffs: tradeoffs.map((entry) => entry.message),
      paretoOptimal: !criteria.some((other, index) => index !== row && dominates(other, criteria[row])),
      analysis,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// The starts of A when the start of B is only known as a distribution
// ---------------------------------------------------------------------------------------------

export interface RbWeight {
  rb0: RotationIndex;
  /** Any non-negative scale (counts of sets, percentages, probabilities): normalized inside. */
  weight: number;
}

/** The six starts of B with the same weight: for when nothing is known about the start of B. */
export const UNIFORM_RB_DISTRIBUTION: readonly RbWeight[] = ROTATION_INDEXES.map((rb0) => ({ rb0, weight: 1 }));

export interface RbProbability {
  rb0: RotationIndex;
  /** 0..1; the probabilities of a distribution add up to 1. */
  probability: number;
}

/**
 * Normalizes a distribution of the starts of B: entries with a weight that is not a positive
 * number are dropped, entries of the same rotation are added up, the result is in rotation order
 * and its probabilities add up to 1. Empty when no entry has a positive weight.
 */
export function normalizeRbDistribution(distribution: ReadonlyArray<RbWeight>): RbProbability[] {
  const weights = new Map<RotationIndex, number>();
  let total = 0;
  for (const entry of distribution) {
    if (!isRotationIndex(entry.rb0) || !Number.isFinite(entry.weight) || entry.weight <= 0) continue;
    weights.set(entry.rb0, (weights.get(entry.rb0) ?? 0) + entry.weight);
    total += entry.weight;
  }
  return ROTATION_INDEXES.flatMap((rb0) => {
    const weight = weights.get(rb0);
    return weight === undefined ? [] : [{ rb0, probability: weight / total }];
  });
}

export interface RankStartsInput {
  /** Only the rates of the rotations are read: a TeamProfile can be passed as it is. */
  A: EngineTeam;
  B: EngineTeam;
  rbDistribution: ReadonlyArray<RbWeight>;
  aServesFirst: boolean;
  params: Pick<MatchupParams, 'referenceCp'>;
  /** 25 by default, 15 for the tie-break. */
  target?: number;
  /** How many observed sets the distribution comes from. It does not change any number: it is passed through, so that the reader can judge the distribution. */
  samples?: number;
}

export interface StartRanking {
  ra0: RotationIndex;
  setterPosition: CourtPos;
  /** Sum over the starts of B of P(rb0) * set win probability, 0..1. */
  expected: number;
  /** The lowest set win probability over the starts of B that have a positive weight, and where it happens. */
  worst: number;
  worstRb0: RotationIndex;
  /** The highest one, and where it happens. */
  best: number;
  bestRb0: RotationIndex;
  /** best - worst. */
  spread: number;
  /** The set win probability against each start of B of the distribution, in rotation order. */
  byRb0: Array<RbProbability & { winProbA: number }>;
  /** `samples` of the input, null when not given. */
  samples: number | null;
}

/**
 * Ranks the six starts of A against a distribution of the starts of B: expected set win
 * probability and worst case. Sorted by expected value, highest first (then by worst case, then
 * in rotation order). Empty when the distribution has no positive weight: pass
 * UNIFORM_RB_DISTRIBUTION when the start of B is simply unknown.
 */
export function rankStartsAgainstDistribution(input: RankStartsInput): StartRanking[] {
  const distribution = normalizeRbDistribution(input.rbDistribution);
  if (distribution.length === 0) return [];
  const samples = input.samples ?? null;
  const rankings = ROTATION_INDEXES.map((ra0): StartRanking => {
    const byRb0 = distribution.map((entry) => ({
      ...entry,
      winProbA: setWinProb(input.A, input.B, ra0, entry.rb0, input.aServesFirst, input.params.referenceCp, input.target ?? 25),
    }));
    let worst = byRb0[0];
    let best = byRb0[0];
    let expected = 0;
    for (const entry of byRb0) {
      expected += entry.probability * entry.winProbA;
      if (entry.winProbA < worst.winProbA) worst = entry;
      if (entry.winProbA > best.winProbA) best = entry;
    }
    return {
      ra0,
      setterPosition: setterPositionOfRotation(ra0),
      expected,
      worst: worst.winProbA,
      worstRb0: worst.rb0,
      best: best.winProbA,
      bestRb0: best.rb0,
      spread: best.winProbA - worst.winProbA,
      byRb0,
      samples,
    };
  });
  return rankings.sort((a, b) => b.expected - a.expected || b.worst - a.worst || a.ra0 - b.ra0);
}

export interface BothServeCasesRanking {
  /** The ranking when A serves first, and when B does. */
  aFirst: StartRanking[];
  bFirst: StartRanking[];
  /** The starts with the best expected value in each case (equal to the tenth of a point), in rotation order. */
  bestAFirst: RotationIndex[];
  bestBFirst: RotationIndex[];
  /** The starts that are best in both cases. */
  commonBest: RotationIndex[];
  /** True when at least one start is the best whoever serves first: the choice does not depend on the toss. */
  sameBest: boolean;
}

const bestStartsOf = (rankings: readonly StartRanking[]): RotationIndex[] => {
  if (rankings.length === 0) return [];
  const top = percentTenths(rankings[0].expected);
  return rankings.filter((ranking) => percentTenths(ranking.expected) === top).map((ranking) => ranking.ra0).sort((a, b) => a - b);
};

/**
 * rankStartsAgainstDistribution for both first serves, and whether the recommended start is the
 * same in the two cases (the first serve is not known before the toss).
 */
export function rankStartsBothServeCases(input: Omit<RankStartsInput, 'aServesFirst'>): BothServeCasesRanking {
  const aFirst = rankStartsAgainstDistribution({ ...input, aServesFirst: true });
  const bFirst = rankStartsAgainstDistribution({ ...input, aServesFirst: false });
  const bestAFirst = bestStartsOf(aFirst);
  const bestBFirst = bestStartsOf(bFirst);
  const commonBest = bestAFirst.filter((ra0) => bestBFirst.includes(ra0));
  return { aFirst, bFirst, bestAFirst, bestBFirst, commonBest, sameBest: commonBest.length > 0 };
}
