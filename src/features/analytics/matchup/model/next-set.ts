// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The plan of the next set of a match in progress, from its completed sets (match-history.ts):
// who serves first by the rule, how the opponent is expected to start, and what changes for the
// start of team A when the opponent starts in another way.
//
// - First serve: in the sets after the first the team that did NOT serve first in the previous
//   set serves first. The deciding set (the tie-break) has a new draw: the rule gives no answer
//   and the user says who serves. The user can always overrule the rule. When the match is over
//   there is no next set: the plan is a try-out on a normal set, it names no set number and
//   never treats "one more set" as a tie-break.
// - Start of the opponent (B): the guess is that B starts as in its last completed set. The guess
//   is a distribution over the six starts, concentrated on that start, to be passed to
//   rankStartsAgainstDistribution; it is wider when B has already changed its start between two
//   completed sets of this match (see the REPEAT_WEIGHT constants); the best start of A is then
//   the one on average over the likely starts of B, not the one against the repeat alone.
// - Sensitivity: for each start of B, the best start of A and what A gains by switching to it
//   from the start it would choose under the guess. On thin data (isThinStart, the same test as
//   the look back) no start of B is said to change the choice, and the plan says the data are few.
//
// Pure module: no React, no browser APIs.

import { rankStartsAgainstDistribution, type RbWeight, type StartRanking } from './constraints';
import type { MatchupDataset } from './dataset';
import { DEFAULT_MIN_DELTA_POINTS } from './diagnosis';
import { currentMatchMessage } from './history-messages';
import { analyzeMatchup } from './incastro';
import { isThinStart, ralliesBehind, type MatchHistory } from './match-history';
import { ROTATION_INDEXES, otherTeam, setterPositionOfRotation } from './types';
import type { CourtPos, MatchupMessage, RotationIndex, TeamId } from './types';

/** Weight of "B starts as in its last set" when only one set is completed: nothing is known about its habit yet. */
export const REPEAT_WEIGHT_ONE_SET = 0.6;
/** The same when B started every completed set (two or more) in the same rotation. */
export const REPEAT_WEIGHT_STEADY = 0.75;
/** The same when B has already changed its start between two completed sets: the repeat is no longer the safe guess. */
export const REPEAT_WEIGHT_AFTER_CHANGE = 0.45;
/** After a change, this share of the remaining weight goes to the other starts B has already used in the match; the rest is spread evenly over the five other starts. */
export const USED_STARTS_SHARE = 0.5;

const toTenths = (value: number): number => Math.round(value * 10);
const percentTenths = (ratio: number): number => toTenths(ratio * 100);

// ---------------------------------------------------------------------------------------------
// First serve
// ---------------------------------------------------------------------------------------------

export type FirstServeBasis =
  /** Sets after the first: the team that did not serve first in the previous set. */
  | 'alternation'
  /** The deciding set: a new draw, the user chooses. */
  | 'tieBreak'
  /** No completed set (the first set: decided by the draw), or the first serve of the previous set is not known. */
  | 'unknown';

export interface NextSetFirstServe {
  /** What the rule says; null when it gives no answer (tie-break, unknown). */
  byRule: TeamId | null;
  basis: FirstServeBasis;
  /** The choice of the user, when it is given. */
  chosen: TeamId | null;
  /** The first serve in use: the choice of the user, else the rule. Null = the UI must ask. */
  team: TeamId | null;
  /** True when the user chose against what the rule says. */
  overridesRule: boolean;
  /** The previous set the rule looks at, and who served first in it. */
  previousSetNumber: number | null;
  previousFirstServe: TeamId | null;
}

/** The number of the set after the last completed one (1 when none is completed). */
export function nextSetNumberOf(history: Pick<MatchHistory, 'sets'>): number {
  return history.sets.length > 0 ? history.sets[history.sets.length - 1].setNumber + 1 : 1;
}

/** Who serves first in the next set by the rule, and with the choice of the user on top. */
export function firstServeOfNextSet(
  history: Pick<MatchHistory, 'sets' | 'decidingSetNumber'> & Partial<Pick<MatchHistory, 'matchOver'>>,
  chosen: TeamId | null = null,
): NextSetFirstServe {
  const setNumber = nextSetNumberOf(history);
  const previous = history.sets.find((set) => set.setNumber === setNumber - 1) ?? null;
  let byRule: TeamId | null = null;
  let basis: FirstServeBasis = 'unknown';
  // A finished match has no deciding set to come: the try-out simply alternates from the last set.
  if (!history.matchOver && setNumber >= history.decidingSetNumber) basis = 'tieBreak';
  else if (previous?.firstServe) {
    basis = 'alternation';
    byRule = otherTeam(previous.firstServe);
  }
  return {
    byRule,
    basis,
    chosen,
    team: chosen ?? byRule,
    overridesRule: chosen !== null && byRule !== null && chosen !== byRule,
    previousSetNumber: previous?.setNumber ?? null,
    previousFirstServe: previous?.firstServe ?? null,
  };
}

// ---------------------------------------------------------------------------------------------
// Start of the opponent
// ---------------------------------------------------------------------------------------------

export interface OpponentStartHypothesis {
  /** The start of B in its last completed set with a known start: the guess for the next set. Null when no start of B is known. */
  repeat: RotationIndex | null;
  /** The set that start comes from. */
  repeatSetNumber: number | null;
  /** The starts of B set by set (sets with an unknown start left out). */
  starts: Array<{ setNumber: number; start: RotationIndex }>;
  /** B used more than one start in the completed sets of this match (sets with an unknown start in between do not hide it): the repeat must not be taken for granted. */
  opponentChangedBefore: boolean;
  /** How many times it changed, over how many pairs of consecutive sets. */
  changes: number;
  pairs: number;
  /** The weight given to the repeat, 0..1 (1/6 when nothing is known). */
  repeatWeight: number;
  /** Six entries in rotation order, all above 0, sum 1: the `rbDistribution` of rankStartsAgainstDistribution. */
  distribution: RbWeight[];
  /** Completed sets with a known start of B: the `samples` of rankStartsAgainstDistribution. */
  samples: number;
}

/** How B is expected to start the next set, from its starts in the completed sets. */
export function opponentStartHypothesis(history: Pick<MatchHistory, 'sets'>): OpponentStartHypothesis {
  const starts = history.sets.flatMap((set) => (set.start.B === null ? [] : [{ setNumber: set.setNumber, start: set.start.B }]));
  let changes = 0;
  let pairs = 0;
  for (let index = 1; index < starts.length; index += 1) {
    if (starts[index].setNumber !== starts[index - 1].setNumber + 1) continue;
    pairs += 1;
    if (starts[index].start !== starts[index - 1].start) changes += 1;
  }
  const last = starts.length > 0 ? starts[starts.length - 1] : null;
  // Decided on the distinct known starts: two different starts around a set with an unknown one are a change too.
  const changed = new Set(starts.map((entry) => entry.start)).size > 1;
  if (!last) {
    return {
      repeat: null, repeatSetNumber: null, starts, opponentChangedBefore: false, changes, pairs,
      repeatWeight: 1 / 6, distribution: ROTATION_INDEXES.map((rb0) => ({ rb0, weight: 1 / 6 })), samples: 0,
    };
  }
  const repeatWeight = changed ? REPEAT_WEIGHT_AFTER_CHANGE : starts.length >= 2 ? REPEAT_WEIGHT_STEADY : REPEAT_WEIGHT_ONE_SET;
  const rest = 1 - repeatWeight;
  const usedOthers = changed ? [...new Set(starts.map((entry) => entry.start))].filter((start) => start !== last.start) : [];
  const usedShare = usedOthers.length > 0 ? rest * USED_STARTS_SHARE : 0;
  const evenShare = (rest - usedShare) / 5;
  const distribution = ROTATION_INDEXES.map((rb0): RbWeight => {
    if (rb0 === last.start) return { rb0, weight: repeatWeight };
    return { rb0, weight: evenShare + (usedOthers.includes(rb0) ? usedShare / usedOthers.length : 0) };
  });
  return {
    repeat: last.start,
    repeatSetNumber: last.setNumber,
    starts,
    opponentChangedBefore: changed,
    changes,
    pairs,
    repeatWeight,
    distribution,
    samples: starts.length,
  };
}

// ---------------------------------------------------------------------------------------------
// The starts of A, and what changes with the start of B
// ---------------------------------------------------------------------------------------------

/** What happens to the choice of A when B starts in `rb0`. */
export interface OpponentStartSensitivity {
  rb0: RotationIndex;
  setterPosition: CourtPos;
  /** The weight of this start of B in the guess, 0..1. */
  probability: number;
  /** This is the start B is expected to repeat. */
  isRepeat: boolean;
  /** Completed sets B started in this rotation. */
  setsSeen: number;
  /** The best start of A against it (the first in rotation order among equal ones), and every start that shows the same value. */
  bestRa0: RotationIndex;
  bestStarts: RotationIndex[];
  /** Set win chance of A, 0..1, from that best start and from the base start of the plan. */
  bestWinProbA: number;
  baseWinProbA: number;
  /** bestWinProbA - baseWinProbA in times out of 100, one decimal, never negative. */
  gainPoints: number;
  /** True when the best start is another one than the base start, the gain reaches DEFAULT_MIN_DELTA_POINTS AND the data are not thin. */
  changesBest: boolean;
  /** The data behind the base start or the best start against this start of B are thin (isThinStart). */
  lowData: boolean;
  /** Set win chance of A from each of its starts against this start of B, index = RotationIndex of A. */
  winProbByStart: number[];
  /** The starts of A, best first (the rank of each start of A against this start of B). */
  rankedStarts: RotationIndex[];
  message: MatchupMessage;
}

/** The plan for one first serve. */
export interface NextSetCase {
  aServesFirst: boolean;
  target: number;
  /** rankStartsAgainstDistribution on the guess: the starts of A on average over the starts of B, best first. */
  ranking: StartRanking[];
  /** The first of that ranking. */
  bestOnAverage: RotationIndex;
  /** The best start of A if B repeats its last start; null when no start of B is known. */
  bestAgainstRepeat: RotationIndex | null;
  /** The start the plan names and the sensitivity is measured from: bestAgainstRepeat when B is expected to repeat, bestOnAverage when its start is unknown or it has already changed. */
  baseStart: RotationIndex;
  /** The data behind the base start are thin: the plan says so and no start of B is said to change the choice. */
  lowData: boolean;
  /** Six rows, in rotation order of the start of B. */
  sensitivity: OpponentStartSensitivity[];
  /** No start of B moves the best start of A by a clear margin. */
  stable: boolean;
  /**
   * The best start under the guess, then one sentence for each start of B that changes the choice
   * (or the "stable" sentence), then the low-data warning when a change could not be called. When
   * the data behind the best start itself are thin: one sentence only, "no clear best start yet".
   */
  messages: MatchupMessage[];
}

export interface NextSetOptions {
  /** The dataset of the current match (buildCurrentMatchDataset): without it the plan has no numbers (`cases` stay null). */
  dataset?: (Pick<MatchupDataset, 'profiles' | 'params'> & Partial<Pick<MatchupDataset, 'sample'>>) | null;
  /** The choice of the user for the first serve: required in the tie-break, optional elsewhere. */
  firstServe?: TeamId | null;
  /** The difference, in times out of 100, from which another start of A counts as clearly better. Default DEFAULT_MIN_DELTA_POINTS. */
  minDeltaPoints?: number;
}

export interface NextSetPlan {
  setNumber: number;
  tieBreak: boolean;
  /** Points the set is played to, from the format of the match: the set target, or the tie-break one in the deciding set. A finished match is tried out on a normal set. */
  target: number;
  /** One of the teams has already won the match: the plan is only a "what if". */
  matchOver: boolean;
  firstServe: NextSetFirstServe;
  opponent: OpponentStartHypothesis;
  /**
   * The numbers for each first serve. With a first serve in use only that case is filled; with
   * none (the UI must ask) both are, so the two answers can be shown side by side. Both null
   * without a dataset.
   */
  cases: { A: NextSetCase | null; B: NextSetCase | null };
  /** The case of the first serve in use; null when it is not decided or there is no dataset. */
  active: NextSetCase | null;
  /** The sentences of the plan, in reading order: first serve, start of the opponent, then those of the active case. */
  messages: MatchupMessage[];
}

function buildCase(
  dataset: Pick<MatchupDataset, 'profiles' | 'params'> & Partial<Pick<MatchupDataset, 'sample'>>,
  opponent: OpponentStartHypothesis,
  aServesFirst: boolean,
  target: number,
  minDeltaPoints: number,
): NextSetCase {
  const ranking = rankStartsAgainstDistribution({
    A: dataset.profiles.A,
    B: dataset.profiles.B,
    rbDistribution: opponent.distribution,
    aServesFirst,
    params: dataset.params,
    target,
    samples: opponent.samples,
  });
  const bestOnAverage = ranking[0].ra0;
  // winProb[rb0][ra0], read from the ranking: nothing is computed twice.
  const winProb: number[][] = ROTATION_INDEXES.map(() => ROTATION_INDEXES.map(() => 0));
  const probability: number[] = ROTATION_INDEXES.map(() => 0);
  for (const row of ranking) {
    for (const entry of row.byRb0) {
      winProb[entry.rb0][row.ra0] = entry.winProbA;
      probability[entry.rb0] = entry.probability;
    }
  }
  const rankedAgainst = (rb0: RotationIndex): RotationIndex[] =>
    // Same order as the recommendation of the shared panel: the value shown, then the exact value, then rotation order.
    [...ROTATION_INDEXES].sort((a, b) =>
      percentTenths(winProb[rb0][b]) - percentTenths(winProb[rb0][a]) || winProb[rb0][b] - winProb[rb0][a] || a - b);

  const bestAgainstRepeat = opponent.repeat === null ? null : rankedAgainst(opponent.repeat)[0];
  // A start B has already changed is not a safe guess: the plan then names the best start on average, as the panel does.
  const repeatIsSafe = opponent.repeat !== null && !opponent.opponentChangedBefore;
  const baseStart = repeatIsSafe && bestAgainstRepeat !== null ? bestAgainstRepeat : bestOnAverage;
  const minRallies = dataset.params.reliability.mediumFrom;
  const thinCache = new Map<string, boolean>();
  const thin = (ra0: RotationIndex, rb0: RotationIndex): boolean => {
    const key = `${ra0}|${rb0}`;
    let known = thinCache.get(key);
    if (known === undefined) {
      known = isThinStart({ analysis: analyzeMatchup({ A: dataset.profiles.A, B: dataset.profiles.B, ra0, rb0, aServesFirst, params: dataset.params, target }) }, minRallies);
      thinCache.set(key, known);
    }
    return known;
  };
  const setsSeen = (rb0: RotationIndex): number => opponent.starts.filter((entry) => entry.start === rb0).length;

  const sensitivity = ROTATION_INDEXES.map((rb0): OpponentStartSensitivity => {
    const rankedStarts = rankedAgainst(rb0);
    const bestTenths = percentTenths(winProb[rb0][rankedStarts[0]]);
    const baseTenths = percentTenths(winProb[rb0][baseStart]);
    const bestStarts = ROTATION_INDEXES.filter((ra0) => percentTenths(winProb[rb0][ra0]) === bestTenths);
    // The base start is named as the best whenever it shows the best value.
    const bestRa0 = bestStarts.includes(baseStart) ? baseStart : rankedStarts[0];
    const gainPoints = Math.max(0, bestTenths - baseTenths) / 10;
    const clearlyBetter = bestRa0 !== baseStart && gainPoints >= minDeltaPoints;
    const lowData = clearlyBetter && (thin(baseStart, rb0) || thin(bestRa0, rb0));
    const changesBest = clearlyBetter && !lowData;
    const bSetterPosition = setterPositionOfRotation(rb0);
    const message = changesBest
      ? currentMatchMessage('matchup.nextSet.ifOpponentStarts.changes', 'info', {
        bSetterPosition,
        start: setterPositionOfRotation(baseStart),
        bestStart: setterPositionOfRotation(bestRa0),
        winProbability: baseTenths / 10,
        bestWinProbability: bestTenths / 10,
        deltaPoints: gainPoints,
      })
      : currentMatchMessage('matchup.nextSet.ifOpponentStarts.keeps', 'info', {
        bSetterPosition,
        start: setterPositionOfRotation(baseStart),
        winProbability: baseTenths / 10,
      });
    return {
      rb0,
      setterPosition: bSetterPosition,
      probability: probability[rb0],
      isRepeat: rb0 === opponent.repeat,
      setsSeen: setsSeen(rb0),
      bestRa0,
      bestStarts,
      bestWinProbA: winProb[rb0][bestRa0],
      baseWinProbA: winProb[rb0][baseStart],
      gainPoints,
      changesBest,
      lowData,
      winProbByStart: [...winProb[rb0]],
      rankedStarts,
      message,
    };
  });

  // Against the repeat the base start is the best one by construction; on average every start of B can move it.
  const others = repeatIsSafe ? sensitivity.filter((row) => !row.isRepeat) : sensitivity;
  const stable = others.every((row) => !row.changesBest);
  const mostLikely = sensitivity.reduce((best, row) => (row.probability > best.probability ? row : best), sensitivity[0]);
  const baseIsThin = thin(baseStart, repeatIsSafe && opponent.repeat !== null ? opponent.repeat : mostLikely.rb0);
  const lowData = baseIsThin || sensitivity.some((row) => row.lowData);
  const messages: MatchupMessage[] = [];
  if (baseIsThin) {
    // Thin data behind the start named: no firm number, the starts are worth the same for now (as the look back says).
    messages.push(currentMatchMessage('matchup.nextSet.noClearBest', 'info', { start: setterPositionOfRotation(baseStart), rallies: ralliesBehind(dataset) }));
    return { aServesFirst, target, ranking, bestOnAverage, bestAgainstRepeat, baseStart, lowData, sensitivity, stable, messages };
  }
  if (repeatIsSafe && opponent.repeat !== null) {
    messages.push(currentMatchMessage('matchup.nextSet.best', 'info', {
      start: setterPositionOfRotation(baseStart),
      bSetterPosition: setterPositionOfRotation(opponent.repeat),
      winProbability: percentTenths(winProb[opponent.repeat][baseStart]) / 10,
    }));
  } else {
    messages.push(currentMatchMessage('matchup.nextSet.bestOnAverage', 'info', {
      start: setterPositionOfRotation(baseStart),
      winProbability: percentTenths(ranking[0].expected) / 10,
    }));
  }
  if (stable) messages.push(currentMatchMessage('matchup.nextSet.stable', 'info', { start: setterPositionOfRotation(baseStart) }));
  else messages.push(...others.filter((row) => row.changesBest).map((row) => row.message));

  if (lowData) messages.push(currentMatchMessage('matchup.history.lowData', 'info', { rallies: ralliesBehind(dataset) }));

  return { aServesFirst, target, ranking, bestOnAverage, bestAgainstRepeat, baseStart, lowData, sensitivity, stable, messages };
}

function firstServeMessage(setNumber: number, firstServe: NextSetFirstServe, matchOver: boolean): MatchupMessage {
  // No set is coming: the sentence names no set number and no rule.
  if (matchOver) {
    return firstServe.team
      ? currentMatchMessage('matchup.nextSet.firstServe.whatIf', 'info', { firstServe: firstServe.team })
      : currentMatchMessage('matchup.nextSet.firstServe.whatIfChoose', 'info', {});
  }
  if (firstServe.chosen !== null && (firstServe.byRule === null || firstServe.overridesRule)) {
    return currentMatchMessage('matchup.nextSet.firstServe.chosen', 'info', { setNumber, firstServe: firstServe.chosen });
  }
  if (firstServe.basis === 'alternation' && firstServe.byRule && firstServe.previousFirstServe && firstServe.previousSetNumber !== null) {
    return currentMatchMessage('matchup.nextSet.firstServe.byRule', 'info', {
      setNumber,
      firstServe: firstServe.byRule,
      previousSetNumber: firstServe.previousSetNumber,
      previousFirstServe: firstServe.previousFirstServe,
    });
  }
  return currentMatchMessage(firstServe.basis === 'tieBreak' ? 'matchup.nextSet.firstServe.tieBreak' : 'matchup.nextSet.firstServe.unknown', 'info', { setNumber });
}

function opponentMessages(opponent: OpponentStartHypothesis): MatchupMessage[] {
  if (opponent.repeat === null || opponent.repeatSetNumber === null) {
    return [currentMatchMessage('matchup.nextSet.opponent.unknown', 'info', { team: 'B' })];
  }
  const bSetterPosition = setterPositionOfRotation(opponent.repeat);
  const messages: MatchupMessage[] = [
    currentMatchMessage('matchup.nextSet.opponent.repeat', 'info', { team: 'B', bSetterPosition, setNumber: opponent.repeatSetNumber }),
  ];
  if (opponent.opponentChangedBefore) {
    messages.push(currentMatchMessage('matchup.nextSet.opponent.changed', 'con', {
      team: 'B',
      setterPositions: opponent.starts.map((entry) => setterPositionOfRotation(entry.start)).join(','),
      sets: opponent.starts.length,
    }));
  } else if (opponent.starts.length >= 2) {
    messages.push(currentMatchMessage('matchup.nextSet.opponent.alwaysSame', 'info', { team: 'B', bSetterPosition, sets: opponent.starts.length }));
  }
  return messages;
}

/**
 * The plan of the next set. It never throws on thin data: with no completed set the first serve
 * is unknown, the start of B is uniform and the numbers (when a dataset is given) are those of
 * two teams with no data.
 */
export function nextSetPlan(
  history: Pick<MatchHistory, 'sets' | 'decidingSetNumber' | 'setTarget' | 'tieBreakTarget' | 'matchOver'>,
  options: NextSetOptions = {},
): NextSetPlan {
  const setNumber = nextSetNumberOf(history);
  // After the last set of a match there is no deciding set to come: the try-out is a normal set.
  const tieBreak = !history.matchOver && setNumber >= history.decidingSetNumber;
  const target = tieBreak ? history.tieBreakTarget : history.setTarget;
  const firstServe = firstServeOfNextSet(history, options.firstServe ?? null);
  const opponent = opponentStartHypothesis(history);
  const minDeltaPoints = Math.max(0, options.minDeltaPoints ?? DEFAULT_MIN_DELTA_POINTS);

  const dataset = options.dataset ?? null;
  const cases: NextSetPlan['cases'] = { A: null, B: null };
  if (dataset) {
    const wanted: TeamId[] = firstServe.team ? [firstServe.team] : ['A', 'B'];
    for (const team of wanted) cases[team] = buildCase(dataset, opponent, team === 'A', target, minDeltaPoints);
  }
  const active = firstServe.team ? cases[firstServe.team] : null;

  const messages: MatchupMessage[] = [];
  if (history.matchOver) messages.push(currentMatchMessage('matchup.nextSet.matchOver', 'info', {}));
  messages.push(firstServeMessage(setNumber, firstServe, history.matchOver), ...opponentMessages(opponent));
  if (active) messages.push(...active.messages);

  return { setNumber, tieBreak, target, matchOver: history.matchOver, firstServe, opponent, cases, active, messages };
}
