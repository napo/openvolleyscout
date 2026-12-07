// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The reference of the current match: the matchup team A really played in its last completed set
// (its start, the start of B, who served first), analysed with the numbers of the match, and what
// would change with each other start of A against the same start of B and the same first serve:
// the set win chance, and the key encounters that appear or disappear.
//
// Everything is computed by evaluateStarts / analyzeMatchup; this file only compares the results.
//
// Pure module: no React, no browser APIs.

import type { StartEvaluation } from './constraints';
import { DEFAULT_MIN_DELTA_POINTS } from './diagnosis';
import { currentMatchMessage } from './history-messages';
import type { KeyEncounter, MatchupAnalysis } from './incastro';
import type { MatchupDataset } from './dataset';
import { evaluateSetStarts, isThinStart, lastCompletedSet, ralliesBehind, type CompletedSetRecord, type HistoryDataset, type MatchHistory } from './match-history';
import { setterPositionOfRotation } from './types';
import type { CourtPos, MatchupMessage, RotationIndex } from './types';

/** Most encounters listed as appearing, and as disappearing, for one variation. */
export const MAX_VARIATION_ENCOUNTERS = 3;

const toTenths = (value: number): number => Math.round(value * 10);
const percentTenths = (ratio: number): number => toTenths(ratio * 100);

export interface StartVariation {
  ra0: RotationIndex;
  setterPosition: CourtPos;
  /** Set win chance of A from this start, 0..1. */
  winProbA: number;
  /** This start minus the one played, in times out of 100, one decimal: positive = better than what was played. */
  deltaPoints: number;
  /** 'better' / 'worse' when the difference reaches the threshold and the data are not thin, 'same' otherwise (the same rule as the look back set by set). */
  verdict: 'better' | 'worse' | 'same';
  /** Key encounters this start has and the played one has not (those that matter to A first, then the most frequent), at most MAX_VARIATION_ENCOUNTERS. */
  appearing: KeyEncounter[];
  /** Key encounters of the played start that this one loses. */
  disappearing: KeyEncounter[];
  /** The full analysis of this start, to open it without computing it again. */
  analysis: MatchupAnalysis;
  /** One sentence: how the set win chance changes (keys "matchup.history.variation.*"). */
  message: MatchupMessage;
}

export interface ReferenceIncastro {
  /** 'ok', or why there is no reference: no completed set, or a start / the first serve of the set is not known. */
  status: 'ok' | 'noCompletedSet' | 'unknownStart';
  /** The set the reference comes from: the last completed one (or the one asked for). */
  set: CompletedSetRecord | null;
  /** The matchup played: starts, first serve, target, and its full analysis. Null when status is not 'ok'. */
  played: {
    ra0: RotationIndex;
    rb0: RotationIndex;
    aServesFirst: boolean;
    target: number;
    winProbA: number;
    analysis: MatchupAnalysis;
  } | null;
  /** The six starts of A against that start of B and that first serve (evaluateStarts): what the shared tables read. Empty when status is not 'ok'. */
  evaluations: StartEvaluation[];
  /** The five other starts of A, in rotation order. */
  variations: StartVariation[];
  /** The sentence of the played matchup, then those of the variations that are clearly better or worse. */
  messages: MatchupMessage[];
  /** The data behind the start played are thin (isThinStart): no variation is called better or worse. */
  lowData: boolean;
  /** The low-data sentence, when some variation could not be judged for thin data; empty otherwise. */
  warnings: MatchupMessage[];
}

export interface ReferenceIncastroOptions {
  /** A completed set other than the last one. */
  setNumber?: number;
  /** The difference, in times out of 100, from which a variation counts as better or worse. Default DEFAULT_MIN_DELTA_POINTS. */
  minDeltaPoints?: number;
  /** A phase with fewer rallies behind it counts as thin data. Default params.reliability.mediumFrom. */
  minRallies?: number;
}

/** What makes two key encounters the same one in two different starts. */
export function keyEncounterId(encounter: KeyEncounter): string {
  if (encounter.kind === 'attackerVsBlocker') return `attack|${encounter.team}|${encounter.attackerKey}|${encounter.blockerKey}`;
  if (encounter.kind === 'serverVsRotation') return `serve|${encounter.team}|${encounter.serverKey}|${encounter.againstRotation}`;
  return `setterFront|${encounter.team}`;
}

/** The encounters of `subject` (seen at least once in the set) that `other` does not have: those with a tone first, then the most frequent. */
function encountersOnlyIn(subject: MatchupAnalysis, other: MatchupAnalysis): KeyEncounter[] {
  const known = new Set(other.keyEncounters.filter((encounter) => encounter.n > 0).map(keyEncounterId));
  return subject.keyEncounters
    .filter((encounter) => encounter.n > 0 && !known.has(keyEncounterId(encounter)))
    .map((encounter, index) => ({ encounter, index }))
    .sort((a, b) =>
      Number(b.encounter.message.tone !== 'info') - Number(a.encounter.message.tone !== 'info')
      || b.encounter.n - a.encounter.n
      || a.index - b.index)
    .slice(0, MAX_VARIATION_ENCOUNTERS)
    .map((entry) => entry.encounter);
}

/**
 * The matchup played in the last completed set and its variations by start of A.
 * The numbers are those of the dataset of the current match (all its completed sets).
 */
export function referenceIncastro(
  history: Pick<MatchHistory, 'sets'>,
  dataset: HistoryDataset & Partial<Pick<MatchupDataset, 'sample'>>,
  options: ReferenceIncastroOptions = {},
): ReferenceIncastro {
  const set = options.setNumber === undefined
    ? lastCompletedSet(history)
    : history.sets.find((entry) => entry.setNumber === options.setNumber) ?? null;
  if (!set) {
    return {
      status: 'noCompletedSet', set: null, played: null, evaluations: [], variations: [], lowData: false, warnings: [],
      messages: [currentMatchMessage('matchup.history.noCompletedSets', 'info', {})],
    };
  }
  const ra0 = set.start.A;
  const rb0 = set.start.B;
  if (ra0 === null || rb0 === null || set.firstServe === null) {
    return {
      status: 'unknownStart', set, played: null, evaluations: [], variations: [], lowData: false, warnings: [],
      messages: [currentMatchMessage('matchup.history.reference.unknown', 'info', { setNumber: set.setNumber })],
    };
  }
  const aServesFirst = set.firstServe === 'A';
  const minDeltaPoints = Math.max(0, options.minDeltaPoints ?? DEFAULT_MIN_DELTA_POINTS);
  const evaluations = evaluateSetStarts(dataset, { rb0, aServesFirst, target: set.target });
  const playedEvaluation = evaluations.find((evaluation) => evaluation.ra0 === ra0)!;
  const playedTenths = percentTenths(playedEvaluation.winProbA);
  const minRallies = Math.max(0, options.minRallies ?? dataset.params.reliability.mediumFrom);
  const lowData = isThinStart(playedEvaluation, minRallies);
  let unjudged = false;

  const variations = evaluations.filter((evaluation) => evaluation.ra0 !== ra0).map((evaluation): StartVariation => {
    const tenths = percentTenths(evaluation.winProbA);
    const deltaTenths = tenths - playedTenths;
    const deltaPoints = deltaTenths === 0 ? 0 : deltaTenths / 10;
    const clear = Math.abs(deltaPoints) >= minDeltaPoints;
    // Thin data on either side: the difference is not called, as in the look back set by set.
    const thin = clear && (lowData || isThinStart(evaluation, minRallies));
    if (thin) unjudged = true;
    const verdict: StartVariation['verdict'] = !clear || thin ? 'same' : deltaPoints > 0 ? 'better' : 'worse';
    return {
      ra0: evaluation.ra0,
      setterPosition: evaluation.setterPosition,
      winProbA: evaluation.winProbA,
      deltaPoints,
      verdict,
      appearing: encountersOnlyIn(evaluation.analysis, playedEvaluation.analysis),
      disappearing: encountersOnlyIn(playedEvaluation.analysis, evaluation.analysis),
      analysis: evaluation.analysis,
      message: currentMatchMessage(
        `matchup.history.variation.${verdict}`,
        verdict === 'better' ? 'pro' : verdict === 'worse' ? 'con' : 'info',
        {
          start: evaluation.setterPosition,
          otherStart: setterPositionOfRotation(ra0),
          winProbability: tenths / 10,
          deltaPoints: Math.abs(deltaPoints),
        },
      ),
    };
  });

  const messages: MatchupMessage[] = [
    currentMatchMessage('matchup.history.reference.played', 'info', {
      setNumber: set.setNumber,
      start: setterPositionOfRotation(ra0),
      bSetterPosition: setterPositionOfRotation(rb0),
      firstServe: set.firstServe,
      ownScore: set.score.A,
      opponentScore: set.score.B,
      winProbability: playedTenths / 10,
    }),
    ...[...variations]
      .filter((variation) => variation.verdict !== 'same')
      .sort((a, b) => b.deltaPoints - a.deltaPoints || a.ra0 - b.ra0)
      .map((variation) => variation.message),
  ];

  return {
    status: 'ok',
    set,
    played: { ra0, rb0, aServesFirst, target: set.target, winProbA: playedEvaluation.winProbA, analysis: playedEvaluation.analysis },
    evaluations,
    variations,
    messages,
    lowData,
    warnings: lowData || unjudged ? [currentMatchMessage('matchup.history.lowData', 'info', { rallies: ralliesBehind(dataset) })] : [],
  };
}
