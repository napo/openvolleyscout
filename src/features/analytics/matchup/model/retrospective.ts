// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The look back at the completed sets of a match, for the read-only "memory" card of the team
// study: for each set the starts, the first serve and the score, and what the numbers of the
// match say AFTER THE FACT about the other starts team A could have chosen. Plus, rotation by
// rotation, what went well and what went badly for A in the match.
//
// Every sentence about another start is a hypothesis, never a verdict: the numbers are those of
// the whole match (the set itself included), so they were not available when the set started.
// A hypothesis is made only when the other start is clearly better (DEFAULT_MIN_DELTA_POINTS) and
// the data behind the comparison are not thin (isThinStart, shared with the last set played and
// the plan of the next set); otherwise the starts are said to be worth the same. The hypothesis
// names the start of the other team it holds against, and is softer after a set that was won.
//
// Pure module: no React, no browser APIs.

import type { StartEvaluation } from './constraints';
import type { MatchupDataset } from './dataset';
import { DEFAULT_MIN_DELTA_POINTS } from './diagnosis';
import { currentMatchMessage } from './history-messages';
import { evaluateSetStarts, isThinStart, type CompletedSetRecord, type MatchHistory } from './match-history';
import type { RotationProfile } from './profile';
import { ownStreakMessage, servingStreaks, streakMessage, type ServingStreak } from './serving-streaks';
import { ROTATION_INDEXES, setterPositionOfRotation } from './types';
import type { CourtPos, MatchupMessage, Reliability, RotationIndex, StrengthLabel } from './types';

const toTenths = (value: number): number => Math.round(value * 10);
const percentTenths = (ratio: number): number => toTenths(ratio * 100);
const percent = (ratio: number): number => percentTenths(ratio) / 10;

// ---------------------------------------------------------------------------------------------
// Set by set
// ---------------------------------------------------------------------------------------------

export type SetRetrospectiveVerdict =
  /** Another start was clearly better on the numbers of the match: a hypothesis for the coach. */
  | 'alternative'
  /** The start played was the best one, clearly ahead of the others. */
  | 'playedBest'
  /** No clear difference, or thin data: the starts are worth the same. */
  | 'equivalent'
  /** A start or the first serve of the set is not known: nothing to compare. */
  | 'unknown';

export interface SetStartOption {
  ra0: RotationIndex;
  setterPosition: CourtPos;
  /** Set win chance of A from this start, 0..1. */
  winProbA: number;
  /** This start minus the one played, in times out of 100, one decimal. */
  deltaPoints: number;
  played: boolean;
}

export interface SetRetrospective {
  set: CompletedSetRecord;
  verdict: SetRetrospectiveVerdict;
  /** The start played and the best one on the numbers of the match; null when the verdict is 'unknown'. */
  played: SetStartOption | null;
  best: SetStartOption | null;
  /** best minus played, in times out of 100, one decimal, never negative; 0 when unknown. */
  deltaPoints: number;
  /** The data behind the comparison are thin: no hypothesis is made. */
  lowData: boolean;
  /** Rallies of the set (records of A). */
  rallies: number;
  /** The six starts of A, best first; empty when the verdict is 'unknown'. */
  options: SetStartOption[];
  /** The facts of the set, then the hypothesis or "the starts are worth the same", then the low-data warning. */
  messages: MatchupMessage[];
}

export interface RetrospectiveOptions {
  /** The difference, in times out of 100, from which another start counts as clearly better. Default DEFAULT_MIN_DELTA_POINTS. */
  minDeltaPoints?: number;
  /** A phase with fewer rallies behind it counts as thin data. Default params.reliability.mediumFrom. */
  minRallies?: number;
  /** Shortest serving run reported. Default MIN_STREAK_LENGTH. */
  minStreakLength?: number;
}

function summaryOf(set: CompletedSetRecord): MatchupMessage {
  const tone: MatchupMessage['tone'] = set.winner === 'A' ? 'pro' : set.winner === 'B' ? 'con' : 'info';
  if (set.start.A === null || set.start.B === null || set.firstServe === null) {
    return currentMatchMessage('matchup.retro.set.summaryUnknown', tone, { setNumber: set.setNumber, ownScore: set.score.A, opponentScore: set.score.B });
  }
  return currentMatchMessage('matchup.retro.set.summary', tone, {
    setNumber: set.setNumber,
    start: setterPositionOfRotation(set.start.A),
    bSetterPosition: setterPositionOfRotation(set.start.B),
    firstServe: set.firstServe,
    ownScore: set.score.A,
    opponentScore: set.score.B,
  });
}

function retrospectiveOfSet(
  set: CompletedSetRecord,
  evaluationsOf: (set: CompletedSetRecord) => StartEvaluation[] | null,
  minDeltaPoints: number,
  minRallies: number,
  matchRallies: number,
): SetRetrospective {
  const messages: MatchupMessage[] = [summaryOf(set)];
  const evaluations = evaluationsOf(set);
  const playedRa0 = set.start.A;
  if (!evaluations || playedRa0 === null) {
    return { set, verdict: 'unknown', played: null, best: null, deltaPoints: 0, lowData: false, rallies: set.rallies, options: [], messages };
  }
  const playedEvaluation = evaluations.find((evaluation) => evaluation.ra0 === playedRa0)!;
  const playedTenths = percentTenths(playedEvaluation.winProbA);
  const options = evaluations
    .map((evaluation): SetStartOption => {
      const deltaTenths = percentTenths(evaluation.winProbA) - playedTenths;
      return {
        ra0: evaluation.ra0,
        setterPosition: evaluation.setterPosition,
        winProbA: evaluation.winProbA,
        deltaPoints: deltaTenths === 0 ? 0 : deltaTenths / 10,
        played: evaluation.ra0 === playedRa0,
      };
    })
    // Best first; the start played wins a tie on the value shown.
    .sort((a, b) => b.deltaPoints - a.deltaPoints || Number(b.played) - Number(a.played) || a.ra0 - b.ra0);
  const played = options.find((option) => option.played)!;
  const best = options[0];
  const bestOther = options.find((option) => !option.played)!;
  const lowData = isThinStart(playedEvaluation, minRallies)
    || isThinStart(evaluations.find((evaluation) => evaluation.ra0 === best.ra0)!, minRallies);

  const start = played.setterPosition;
  let verdict: SetRetrospectiveVerdict = 'equivalent';
  if (!lowData && !best.played && best.deltaPoints >= minDeltaPoints) verdict = 'alternative';
  else if (!lowData && best.played && -bestOther.deltaPoints >= minDeltaPoints) verdict = 'playedBest';

  if (verdict === 'alternative') {
    // After a set that was won the other start is only "a good idea too".
    messages.push(currentMatchMessage(set.winner === 'A' ? 'matchup.retro.set.alternativeWon' : 'matchup.retro.set.alternative', 'info', {
      setNumber: set.setNumber,
      start,
      bSetterPosition: setterPositionOfRotation(set.start.B!),
      bestStart: best.setterPosition,
      winProbability: playedTenths / 10,
      bestWinProbability: percent(best.winProbA),
      deltaPoints: best.deltaPoints,
    }));
  } else if (verdict === 'playedBest') {
    messages.push(currentMatchMessage('matchup.retro.set.playedBest', 'pro', { setNumber: set.setNumber, start, winProbability: playedTenths / 10 }));
  } else {
    messages.push(currentMatchMessage('matchup.retro.set.equivalent', 'info', { setNumber: set.setNumber, start }));
  }
  if (lowData) messages.push(currentMatchMessage('matchup.retro.set.lowData', 'info', { setNumber: set.setNumber, rallies: matchRallies }));

  return { set, verdict, played, best, deltaPoints: Math.max(0, best.deltaPoints), lowData, rallies: set.rallies, options, messages };
}

// ---------------------------------------------------------------------------------------------
// Rotation by rotation
// ---------------------------------------------------------------------------------------------

export interface RotationSideReview {
  /** Rallies played on this side in the rotation, and how many were won. */
  rallies: number;
  won: number;
  /** won / rallies, 0..1; null with no rally. */
  rate: number | null;
  /** The label of the profile: strong / weak against the average of the team in this match, neutral on few rallies. */
  label: StrengthLabel;
}

export interface RotationReview {
  rotation: RotationIndex;
  setterPosition: CourtPos;
  /** When A receives (side-out) and when A serves (break point). */
  receiving: RotationSideReview;
  serving: RotationSideReview;
  /** Every rally of the rotation: played, won, lost. */
  rallies: number;
  won: number;
  lost: number;
  reliability: Reliability;
  /** 'well': something strong and nothing weak; 'badly': something weak (or a serving run suffered) and nothing strong; 'mixed': both; 'even': neither. */
  verdict: 'well' | 'badly' | 'mixed' | 'even';
  /** Serving runs of the opponent suffered in this rotation, longest first. */
  streaksAgainst: ServingStreak[];
  /** Serving runs A made while serving in this rotation, longest first. */
  streaksFor: ServingStreak[];
  /** What went well (tone "pro") and what went badly (tone "con"). */
  pros: MatchupMessage[];
  cons: MatchupMessage[];
  /** The low-data warning of the rotation, when its reliability is low. */
  warnings: MatchupMessage[];
}

export interface MatchRetrospective {
  /** One entry for each completed set, in set order. */
  sets: SetRetrospective[];
  /** The six rotations of A, in rotation order. */
  rotations: RotationReview[];
  /** The rotations with something that went well (verdict well or mixed), the best balance of points first. */
  wentWell: RotationReview[];
  /** The rotations with something that went badly (verdict badly or mixed), the worst balance first. */
  wentBadly: RotationReview[];
  /** The serving runs A suffered and those it made in the completed sets, longest first. */
  streaksAgainst: ServingStreak[];
  streaksFor: ServingStreak[];
  /** "No finished set to look back at" when there is none; empty otherwise. */
  messages: MatchupMessage[];
  /**
   * Notes for the reader of the set-by-set ideas, when at least one set has one: what the numbers
   * rest on, and (with two sets or more) that each set is compared in its own conditions.
   */
  notes: MatchupMessage[];
  /** The sentences of the serving runs, longest first: those A suffered (tone "con") and those it made (tone "pro"). They are also among the cons and pros of their rotation. */
  runsAgainst: MatchupMessage[];
  runsFor: MatchupMessage[];
}

function sideReview(rallies: number, won: number, label: StrengthLabel): RotationSideReview {
  return { rallies, won, rate: rallies > 0 ? won / rallies : null, label };
}

function reviewOf(
  rotation: RotationProfile,
  teamRates: { cp: number; bp: number },
  streaksAgainst: ServingStreak[],
  streaksFor: ServingStreak[],
  dataset: Pick<MatchupDataset, 'players'>,
): RotationReview {
  const setterPosition = setterPositionOfRotation(rotation.rotation);
  const receiving = sideReview(rotation.cpRallies, rotation.cpWins, rotation.label.cp);
  const serving = sideReview(rotation.bpRallies, rotation.bpWins, rotation.label.bp);
  const pros: MatchupMessage[] = [];
  const cons: MatchupMessage[] = [];
  const sideMessage = (side: 'receiving' | 'serving', review: RotationSideReview, teamRate: number): void => {
    if (review.label === 'neutral' || review.rate === null) return;
    const well = review.label === 'strong';
    const key = `matchup.retro.rotation.${side}${well ? 'Well' : 'Badly'}` as const;
    (well ? pros : cons).push(currentMatchMessage(key, well ? 'pro' : 'con', {
      team: 'A',
      setterPosition,
      won: review.won,
      rallies: review.rallies,
      rate: percent(review.rate),
      teamRate: percent(teamRate),
    }));
  };
  sideMessage('receiving', receiving, teamRates.cp);
  sideMessage('serving', serving, teamRates.bp);
  for (const streak of streaksAgainst) cons.push(streakMessage(streak, dataset.players.B));
  for (const streak of streaksFor) {
    const message = ownStreakMessage(streak, dataset.players.A);
    if (message) pros.push(message);
  }
  const won = rotation.cpWins + rotation.bpWins;
  return {
    rotation: rotation.rotation,
    setterPosition,
    receiving,
    serving,
    rallies: rotation.rallies,
    won,
    lost: rotation.rallies - won,
    reliability: rotation.reliability,
    verdict: pros.length > 0 && cons.length > 0 ? 'mixed' : pros.length > 0 ? 'well' : cons.length > 0 ? 'badly' : 'even',
    streaksAgainst,
    streaksFor,
    pros,
    cons,
    warnings: rotation.reliability === 'low' && rotation.rallies > 0
      ? [currentMatchMessage('matchup.retro.rotation.lowData', 'info', { team: 'A', setterPosition, rallies: rotation.rallies })]
      : [],
  };
}

/**
 * The rotations of A in the match: rallies won and lost when receiving and when serving, the
 * label of the profile for each side (against the average of the team in this match), the serving
 * runs suffered and made, and the reliability of the numbers.
 */
export function rotationReviews(
  dataset: Pick<MatchupDataset, 'profiles' | 'rallies' | 'players'>,
  options: Pick<RetrospectiveOptions, 'minStreakLength'> = {},
): { rotations: RotationReview[]; streaksAgainst: ServingStreak[]; streaksFor: ServingStreak[] } {
  const streakOptions = options.minStreakLength === undefined ? {} : { minLength: options.minStreakLength };
  const streaksAgainst = servingStreaks(dataset.rallies.A, dataset.rallies.B, streakOptions);
  // The runs A made: read from the side of B, so `rotation` is the one of B and `serverRotation` the one of A.
  const streaksFor = servingStreaks(dataset.rallies.B, dataset.rallies.A, streakOptions);
  const profile = dataset.profiles.A;
  const teamRates = { cp: profile.cpAverage, bp: profile.bpAverage };
  const rotations = ROTATION_INDEXES.map((index) => reviewOf(
    profile.rotations[index],
    teamRates,
    streaksAgainst.filter((streak) => streak.rotation === index),
    streaksFor.filter((streak) => streak.serverRotation === index),
    dataset,
  ));
  return { rotations, streaksAgainst, streaksFor };
}

/**
 * The look back at the completed sets: see the top of the file. `dataset` is the one of
 * buildCurrentMatchDataset (the completed sets of the match).
 */
export function perSetRetrospective(
  history: Pick<MatchHistory, 'sets'>,
  dataset: Pick<MatchupDataset, 'profiles' | 'params' | 'schemes' | 'names' | 'rallies' | 'players' | 'sample'>,
  options: RetrospectiveOptions = {},
): MatchRetrospective {
  const minDeltaPoints = Math.max(0, options.minDeltaPoints ?? DEFAULT_MIN_DELTA_POINTS);
  const minRallies = Math.max(0, options.minRallies ?? dataset.params.reliability.mediumFrom);

  // Sets with the same start of B, first serve and target share the six evaluations.
  const cache = new Map<string, StartEvaluation[]>();
  const evaluationsOf = (set: CompletedSetRecord): StartEvaluation[] | null => {
    if (set.start.A === null || set.start.B === null || set.firstServe === null) return null;
    const key = `${set.start.B}|${set.firstServe}|${set.target}`;
    let evaluations = cache.get(key);
    if (!evaluations) {
      evaluations = evaluateSetStarts(dataset, { rb0: set.start.B, aServesFirst: set.firstServe === 'A', target: set.target });
      cache.set(key, evaluations);
    }
    return evaluations;
  };

  const sets = history.sets.map((set) => retrospectiveOfSet(set, evaluationsOf, minDeltaPoints, minRallies, dataset.sample.A.rallies));
  const { rotations, streaksAgainst, streaksFor } = rotationReviews(dataset, options);
  const balance = (review: RotationReview): number => review.won - review.lost;
  const notes: MatchupMessage[] = [];
  if (sets.some((entry) => entry.verdict === 'alternative')) {
    notes.push(currentMatchMessage('matchup.retro.basis', 'info', { rallies: dataset.sample.A.rallies }));
    if (sets.length > 1) notes.push(currentMatchMessage('matchup.retro.conditions', 'info', {}));
  }
  return {
    sets,
    rotations,
    wentWell: rotations.filter((review) => review.verdict === 'well' || review.verdict === 'mixed').sort((a, b) => balance(b) - balance(a) || a.rotation - b.rotation),
    wentBadly: rotations.filter((review) => review.verdict === 'badly' || review.verdict === 'mixed').sort((a, b) => balance(a) - balance(b) || a.rotation - b.rotation),
    streaksAgainst,
    streaksFor,
    messages: history.sets.length === 0 ? [currentMatchMessage('matchup.retro.noSets', 'info', {})] : [],
    notes,
    runsAgainst: streaksAgainst.map((streak) => streakMessage(streak, dataset.players.B)),
    runsFor: streaksFor.flatMap((streak) => ownStreakMessage(streak, dataset.players.A) ?? []),
  };
}
