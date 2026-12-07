// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The matchup of ONE match, on the sets already completed: the Analysis page of a match in
// progress (or finished) reads the same module as a report, with this match alone as its history.
//
// - matchHistoryOf: what happened in each completed set (score, winner, who served first, the
//   start rotation of both teams). A set that is still being played is never part of it.
// - buildCurrentMatchDataset: buildMatchupDataset (dataset.ts) on the completed sets of the match
//   for both teams. Nothing of the match is read here: the rallies come from teamRalliesOfMatch
//   through buildMatchupDataset and its set filter, the starts and the results from
//   opponent-start-habits.ts (setStartsOfMatch, completedSetsOfMatch).
//
// The rules of the numbers follow from that reuse:
// - the rates of a rotation are shrunk with k = CURRENT_MATCH_SHRINKAGE_K towards the average of
//   the team over the rallies given, which are those of the completed sets of this match;
// - m is the pooled side-out rate of both teams over the same rallies;
// - the lineups are the ones really on court rally by rally (teamRalliesOfMatch), not the sheet.
//
// Pure module: no React, no browser APIs.
import type { TeamSide } from '@src/domain/common/enums';
import { getMatchTeamSnapshot } from '@src/domain/match/helpers';
import type { MatchProject } from '@src/domain/match/types';
import type { RoleLabelLocale } from '@src/domain/systems/role-labels';
import { createDefaultScoutingMatchConfig, getDecidingSetNumber, getSetTargetPoints, type ScoutingMatchConfig } from '@src/domain/scouting';
import { evaluateStarts, type StartEvaluation } from './constraints';
import {
  buildMatchupDataset,
  matchupAnalysisInput,
  matchupDatasetCacheKey,
  type BuildMatchupDatasetInput,
  type MatchupDataset,
} from './dataset';
import { LOW_SAMPLE_RALLIES_SHARE, MIN_RELIABLE_ROTATIONS, lowRalliesShareOf } from './diagnosis';
import { teamRalliesOfMatch } from './from-match';
import { currentMatchMessage } from './history-messages';
import { completedSetsOfMatch, setStartsOfMatch } from './opponent-start-habits';
import type { MatchupTeamSchemes } from './scheme-provider';
import {
  DEFAULT_MATCHUP_PARAMS,
  type EfficiencyFns,
  type MatchupMessage,
  type MatchupParams,
  type RotationIndex,
  type TeamId,
  type TeamRally,
} from './types';

/** The shrinkage weight of the current match: the rates of a rotation lean on the team average of this match with the weight of 10 rallies. */
export const CURRENT_MATCH_SHRINKAGE_K: number = DEFAULT_MATCHUP_PARAMS.shrinkageK;

/** One completed set of the match, seen from team A. */
export interface CompletedSetRecord {
  setNumber: number;
  /** Final score: points of A and of B. */
  score: Record<TeamId, number>;
  /** Null when the summary names no winner (a tie recorded by hand). */
  winner: TeamId | null;
  /** Who served the first rally; null when no source says it. */
  firstServe: TeamId | null;
  /** The rotation each team started the set in; null when unknown (a team entered by name only). */
  start: Record<TeamId, RotationIndex | null>;
  /** Points the set is played to: 25, or 15 in the deciding set (from the format of the match). */
  target: number;
  tieBreak: boolean;
  /** Rally records of A in the set (0 when A has no known rotation). */
  rallies: number;
}

/** The completed sets of one match, with team A on `sideA`. */
export interface MatchHistory {
  matchId: string;
  sideA: TeamSide;
  sideB: TeamSide;
  /** Completed sets only, in set order. */
  sets: CompletedSetRecord[];
  /** Their numbers: the set filter of the dataset. */
  setNumbers: number[];
  setsWon: Record<TeamId, number>;
  /** Sets needed to win the match (3 in a best of five). */
  setsToWin: number;
  /** The number of the deciding set (5 in a best of five). */
  decidingSetNumber: number;
  /** Points of a normal set and of the deciding one. */
  setTarget: number;
  tieBreakTarget: number;
  /** Sets that were started and are not completed (the one being played). */
  unfinishedSetNumbers: number[];
  /** One of the teams has already won the sets it needs. */
  matchOver: boolean;
}

export interface MatchHistoryOptions {
  /** The rally records of the match already built (those of a dataset): they are not built again. Sets that are not completed are ignored. */
  rallies?: { A?: ReadonlyArray<TeamRally>; B?: ReadonlyArray<TeamRally> };
}

const opposite = (side: TeamSide): TeamSide => (side === 'home' ? 'away' : 'home');

const configOf = (project: MatchProject): ScoutingMatchConfig =>
  project.scoutingConfig ?? createDefaultScoutingMatchConfig(project.metadata.format);

/**
 * The completed sets of a match seen from the team on `sideA`.
 *
 * Sources: the result and the score of a set are its completed-set summary (completedSetsOfMatch);
 * the starts are those of setStartsOfMatch; who served first is the first rally of the set in the
 * rally records of A (taken at 0:0), else the serving team of the set_started event.
 */
export function matchHistoryOf(project: MatchProject, sideA: TeamSide, options: MatchHistoryOptions = {}): MatchHistory {
  const sideB = opposite(sideA);
  const matchId = project.metadata.id;
  const config = configOf(project);
  const teamOf = (side: TeamSide | null | undefined): TeamId | null => (side === sideA ? 'A' : side === sideB ? 'B' : null);

  const summaries = completedSetsOfMatch(project);
  const completed = new Set(summaries.map((summary) => summary.setNumber));
  const setNumbers = [...completed];

  const ralliesA = options.rallies?.A ?? teamRalliesOfMatch(project, sideA, { setNumbers }).rallies;
  const ralliesB = options.rallies?.B ?? teamRalliesOfMatch(project, sideB, { setNumbers }).rallies;
  const startsA = new Map(setStartsOfMatch(project, sideA, { rallies: ralliesA }).map((record) => [record.setNumber, record.startRotation]));
  const startsB = new Map(setStartsOfMatch(project, sideB, { rallies: ralliesB }).map((record) => [record.setNumber, record.startRotation]));

  // First serve and number of rallies from the records of A.
  const firstRally = new Map<number, TeamRally>();
  const rallyCount = new Map<number, number>();
  for (const rally of ralliesA) {
    if (rally.matchId !== matchId) continue;
    rallyCount.set(rally.setNumber, (rallyCount.get(rally.setNumber) ?? 0) + 1);
    const known = firstRally.get(rally.setNumber);
    if (!known || rally.rallyNumber < known.rallyNumber) firstRally.set(rally.setNumber, rally);
  }
  const servedFirstByEvent = new Map<number, TeamSide>();
  const started = new Set<number>();
  for (const event of project.events) {
    if (event.type !== 'set_started') continue;
    started.add(event.setNumber);
    servedFirstByEvent.set(event.setNumber, event.servingTeam);
  }
  const firstServeOf = (setNumber: number): TeamId | null => {
    const rally = firstRally.get(setNumber);
    const atStart = rally && (rally.scoreBefore ? rally.scoreBefore.own === 0 && rally.scoreBefore.opponent === 0 : rally.rallyNumber === 1);
    if (rally && atStart) return rally.serving ? 'A' : 'B';
    return teamOf(servedFirstByEvent.get(setNumber));
  };

  const sets = summaries.map((summary): CompletedSetRecord => {
    const tieBreak = summary.setNumber >= getDecidingSetNumber(config);
    return {
      setNumber: summary.setNumber,
      score: {
        A: sideA === 'home' ? summary.homeScore : summary.awayScore,
        B: sideA === 'home' ? summary.awayScore : summary.homeScore,
      },
      winner: teamOf(summary.winningTeam),
      firstServe: firstServeOf(summary.setNumber),
      start: { A: startsA.get(summary.setNumber) ?? null, B: startsB.get(summary.setNumber) ?? null },
      target: getSetTargetPoints(config, summary.setNumber),
      tieBreak,
      rallies: rallyCount.get(summary.setNumber) ?? 0,
    };
  });

  const setsWon: Record<TeamId, number> = { A: 0, B: 0 };
  for (const set of sets) if (set.winner) setsWon[set.winner] += 1;
  return {
    matchId,
    sideA,
    sideB,
    sets,
    setNumbers: sets.map((set) => set.setNumber),
    setsWon,
    setsToWin: config.maxSetsToWin,
    decidingSetNumber: getDecidingSetNumber(config),
    setTarget: config.setTargetPoints,
    tieBreakTarget: config.tieBreakTargetPoints,
    unfinishedSetNumbers: [...started].filter((setNumber) => !completed.has(setNumber)).sort((a, b) => a - b),
    matchOver: setsWon.A >= config.maxSetsToWin || setsWon.B >= config.maxSetsToWin,
  };
}

// ---------------------------------------------------------------------------------------------
// The dataset of the current match
// ---------------------------------------------------------------------------------------------

export interface CurrentMatchInput {
  project: MatchProject;
  /** The side of team A: the team of the user (the one being scouted, else home). The other side is B. */
  side: TeamSide;
  /** Names shown for the teams; the names saved with the match when omitted. */
  labels?: { A?: string; B?: string };
  /** The Systems blocks of each team. */
  schemes?: { A?: MatchupTeamSchemes | null; B?: MatchupTeamSchemes | null };
  /** The efficiency formulas; the active ones of the app (Settings) when omitted. */
  efficiency?: EfficiencyFns;
  /** Values that replace the computed parameters (undefined entries are ignored). */
  overrides?: Partial<MatchupParams>;
  /** Language of the role labels on the scheme dots. */
  locale?: RoleLabelLocale;
}

/** How much the numbers of the current match can be trusted. */
export interface CurrentMatchReliability {
  /** Completed sets and rallies (of A) behind the numbers. */
  sets: number;
  rallies: number;
  /** True when one of the teams has fewer than MIN_RELIABLE_ROTATIONS rotations above low reliability. */
  lowData: boolean;
}

export interface CurrentMatchDataset {
  /** Everything the shared matchup UI reads, built on the completed sets only. */
  dataset: MatchupDataset;
  history: MatchHistory;
  reliability: CurrentMatchReliability;
  /** What the numbers rest on, as sentences (keys "matchup.history.*"): none completed, the basis, little data. */
  messages: MatchupMessage[];
}

/**
 * The input of buildMatchupDataset for the current match: both teams read the same match, each on
 * its side, restricted to the completed sets (no set at all when none is completed).
 */
export function currentMatchDatasetInput(input: CurrentMatchInput): BuildMatchupDatasetInput {
  const { project, side } = input;
  const sideB = opposite(side);
  const setNumbers = completedSetsOfMatch(project).map((summary) => summary.setNumber);
  return {
    teamA: {
      label: input.labels?.A ?? getMatchTeamSnapshot(project, side).name,
      matches: [{ project, side }],
      schemes: input.schemes?.A ?? null,
      setNumbers,
    },
    teamB: {
      label: input.labels?.B ?? getMatchTeamSnapshot(project, sideB).name,
      matches: [{ project, side: sideB }],
      schemes: input.schemes?.B ?? null,
      setNumbers,
    },
    ...(input.efficiency ? { efficiency: input.efficiency } : {}),
    overrides: { shrinkageK: CURRENT_MATCH_SHRINKAGE_K, ...input.overrides },
    ...(input.locale ? { locale: input.locale } : {}),
  };
}

/** The memo key of buildCurrentMatchDataset: it changes when a set is completed, when the match is edited, with the side, the names and the systems. */
export function currentMatchCacheKey(input: CurrentMatchInput, extra: string | number = ''): string {
  return matchupDatasetCacheKey(currentMatchDatasetInput(input), extra);
}

export function currentMatchReliabilityOf(dataset: Pick<MatchupDataset, 'profiles' | 'sample'>, history: Pick<MatchHistory, 'sets'>): CurrentMatchReliability {
  const reliableRotations = (team: TeamId): number =>
    dataset.profiles[team].rotations.filter((rotation) => rotation.reliability !== 'low').length;
  return {
    sets: history.sets.length,
    rallies: dataset.sample.A.rallies,
    lowData: Math.min(reliableRotations('A'), reliableRotations('B')) < MIN_RELIABLE_ROTATIONS,
  };
}

/**
 * The matchup dataset of the current match on its completed sets, with the history of those sets.
 * It reads every event of the match: memoize it on currentMatchCacheKey and build it only when
 * the tab that shows it is opened.
 */
export function buildCurrentMatchDataset(input: CurrentMatchInput): CurrentMatchDataset {
  const dataset = buildMatchupDataset(currentMatchDatasetInput(input));
  const history = matchHistoryOf(input.project, input.side, { rallies: dataset.rallies });
  const reliability = currentMatchReliabilityOf(dataset, history);
  const messages: MatchupMessage[] = [];
  if (history.sets.length === 0) {
    messages.push(currentMatchMessage('matchup.history.noCompletedSets', 'info', {}));
  } else {
    messages.push(currentMatchMessage('matchup.history.basis', 'info', { sets: reliability.sets, rallies: reliability.rallies }));
    if (reliability.lowData) messages.push(currentMatchMessage('matchup.history.lowData', 'info', { rallies: reliability.rallies }));
  }
  return { dataset, history, reliability, messages };
}

// ---------------------------------------------------------------------------------------------
// Shared helpers of the files that read a history
// ---------------------------------------------------------------------------------------------

/** What the readers of a history need from the dataset. */
export type HistoryDataset = Pick<MatchupDataset, 'profiles' | 'params' | 'schemes' | 'names'>;

export interface SetStartCase {
  rb0: RotationIndex;
  aServesFirst: boolean;
  target: number;
}

/**
 * The six starts of A against one start of B and one first serve, with no request: evaluateStarts
 * with what the dataset knows. The six full analyses come with it.
 */
export function evaluateSetStarts(dataset: HistoryDataset, start: SetStartCase): StartEvaluation[] {
  const base = matchupAnalysisInput(dataset, { ra0: 0, rb0: start.rb0, aServesFirst: start.aServesFirst, target: start.target });
  return evaluateStarts({
    A: base.A,
    B: base.B,
    rb0: start.rb0,
    aServesFirst: start.aServesFirst,
    constraints: [],
    params: base.params,
    schemes: base.schemes,
    target: start.target,
    names: base.names,
  });
}

/**
 * True when a start rests on thin data: at least LOW_SAMPLE_RALLIES_SHARE of its expected rallies
 * are played in phases with fewer than `minRallies` rallies behind them (the same test as the
 * recommendation of the diagnosis). The look back, the last set played and the plan of the next
 * set all ask this one function, so they can never disagree on the same numbers.
 */
export function isThinStart(evaluation: Pick<StartEvaluation, 'analysis'>, minRallies: number): boolean {
  return lowRalliesShareOf(evaluation, minRallies) >= LOW_SAMPLE_RALLIES_SHARE - 1e-9;
}

/** The rallies (records of A) behind the numbers of a dataset: the count the low-data sentences show. */
export function ralliesBehind(dataset: Pick<MatchupDataset, 'profiles'> & Partial<Pick<MatchupDataset, 'sample'>>): number {
  return dataset.sample?.A.rallies ?? dataset.profiles.A.rotations.reduce((sum, rotation) => sum + rotation.rallies, 0);
}

/** The last completed set of a history; null when none is completed. */
export function lastCompletedSet(history: Pick<MatchHistory, 'sets'>): CompletedSetRecord | null {
  return history.sets.length > 0 ? history.sets[history.sets.length - 1] : null;
}
