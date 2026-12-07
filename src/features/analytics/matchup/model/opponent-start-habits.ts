// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The starting rotation of a team whose start is not known before the set: what its coach did in
// the sets of the history becomes a distribution of the six possible starts, ready to be passed to
// rankStartsAgainstDistribution (constraints.ts).
//
// Two layers:
// - a pure core on plain records, one per set (match, set number, start rotation, set won or
//   lost): buildOpponentStartHabits and distributionForSet. No app data, no browser APIs;
// - a thin adapter from the saved matches of the app: setStartsOfRallies / setStartsOfMatch /
//   opponentStartHabitsOfMatches.
//
// Source of the start rotation (adapter): the rotation of the FIRST rally of each set in the
// TeamRally records of teamRalliesOfMatch (from-match.ts), taken only when that rally starts at
// 0:0. It is the same reading the rest of the module uses for every rally (setter position
// recorded on the touches of an imported file, else the place of the setter on the court rebuilt
// from the event log, corrections made before the first serve included), so the start of a set
// and the rotations of its rallies can never tell two different stories. When a set has no such
// rally (a set that has just started, or whose first rally has no winner yet) the setter position
// of the lineup of its set_started event is used instead. A team entered by name only has no
// setter anywhere: it gets no record, nothing is invented.
//
// Source of the set result (adapter): the completed sets of the match (set_ended events and the
// summaries saved with the match), the same summaries buildProjectMatchStats takes the winner and
// the score of setStats from. A set that is not completed has no result (won = null): setStats
// would name the team that is ahead as its winner, which is not a result.
//
// A start rotation is a RotationIndex (0 = P1, 1 = P6 ... 5 = P2): the setter position converted
// with rotationIndexFromSetterPosition. It is the rotation of the team in the first rally of the
// set whoever serves it, which is what the engine calls rb0.
import type { TeamSide } from '@src/domain/common/enums';
import { createActiveLineup } from '@src/domain/lineup';
import type { MatchProject } from '@src/domain/match/types';
import { getCompletedSetsFromEvents, mergeCompletedSets, type CompletedSetSummary } from '@src/domain/scouting';
import { setterPositionOf } from '@src/features/scouting/model/rally-rotations';
import { normalizeRbDistribution, UNIFORM_RB_DISTRIBUTION, type RbWeight } from './constraints';
import { teamRalliesOfMatch } from './from-match';
import { ROTATION_INDEXES, rotationIndexFromSetterPosition, type RotationIndex, type TeamRally } from './types';

// ---------------------------------------------------------------------------------------------
// Tuning constants
// ---------------------------------------------------------------------------------------------

/**
 * Additive prior of a start distribution: this many imaginary sets, spread evenly over the six
 * rotations (1/6 of a set each), are added to the observed sets before the shares are taken.
 * probability(r) = (sets started in r + START_PRIOR_SETS / 6) / (sets + START_PRIOR_SETS).
 * With no set the result is uniform; one observed set gives its rotation 58%, three equal sets
 * 79%, ten equal sets 92%: no rotation is ever at 0, and the prior fades as the sets grow.
 */
export const START_PRIOR_SETS = 1;

/**
 * Additive prior of a "same start as the previous set" probability: this many imaginary pairs of
 * sets, half kept and half changed, are added to the observed pairs.
 * keep = (pairs kept + KEEP_PRIOR_PAIRS / 2) / (pairs + KEEP_PRIOR_PAIRS).
 * A coach who never changed in ten pairs gets 95%, not 100%: the other starts stay possible.
 */
export const KEEP_PRIOR_PAIRS = 1;

/** Pairs of sets needed to use the "after a lost set" / "after a won set" rate instead of the overall one. */
export const MIN_CONDITIONAL_PAIRS = 3;

/** Below this number of sets, or with fewer than LOW_SAMPLE_MATCHES matches, the habits are flagged as a low sample. */
export const LOW_SAMPLE_SETS = 6;
export const LOW_SAMPLE_MATCHES = 2;

// ---------------------------------------------------------------------------------------------
// Pure core
// ---------------------------------------------------------------------------------------------

/** One set of the history of the team. */
export interface SetStartRecord {
  matchId: string;
  setNumber: number;
  /** Rotation of the team in the first rally of the set. */
  startRotation: RotationIndex;
  /** True when the team won the set, false when it lost it, null when the set has no result. */
  won: boolean | null;
}

export interface StartDistribution {
  /** Observed sets behind the distribution. */
  sets: number;
  /** Observed sets per start, index = RotationIndex (0 = P1, 1 = P6 ... 5 = P2). */
  counts: number[];
  /** The starts seen most often (several when tied), in rotation order; empty with no set. */
  mostFrequent: RotationIndex[];
  /** Smoothed probabilities (see START_PRIOR_SETS): the six starts in rotation order, all above 0, sum 1. */
  weights: RbWeight[];
}

export interface SetNumberStartStats extends StartDistribution {
  setNumber: number;
  /** Sets with this number the team won and lost (sets with no result are in neither). */
  won: number;
  lost: number;
}

export interface OpponentStartHabits {
  /** Sets the estimate rests on. */
  sets: number;
  /** Matches those sets come from. */
  matches: number;
  /** One entry per set number seen, in order. */
  bySetNumber: SetNumberStartStats[];
  /** Every set together: used when the first-set or the later-set distribution has no set behind. */
  allSets: StartDistribution;
  /** Start rotation in set 1. */
  firstSet: StartDistribution;
  /** Start rotation in the sets after the first. */
  laterSets: StartDistribution;
  /**
   * How often a set starts in the same rotation as the previous set of the same match, 0..1, as
   * observed (not smoothed); null with no pair of consecutive sets. `keepSample` = pairs observed.
   */
  keepRate: number | null;
  keepSample: number;
  /** How often the start changes after a lost set, as observed; null with no such pair. */
  changeAfterLostSetRate: number | null;
  changeAfterLostSetSample: number;
  /** How often the start changes after a won set, as observed; null with no such pair. */
  changeAfterWonSetRate: number | null;
  changeAfterWonSetSample: number;
  /** True when the history is too short to trust (see LOW_SAMPLE_SETS, LOW_SAMPLE_MATCHES). */
  lowSample: boolean;
}

const isRotationIndex = (value: unknown): value is RotationIndex =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 5;

const isSetNumber = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1;

function distributionOf(starts: readonly RotationIndex[]): StartDistribution {
  const counts = ROTATION_INDEXES.map(() => 0);
  for (const start of starts) counts[start] += 1;
  const sets = starts.length;
  const top = Math.max(...counts);
  return {
    sets,
    counts,
    mostFrequent: top > 0 ? ROTATION_INDEXES.filter((rotation) => counts[rotation] === top) : [],
    weights: ROTATION_INDEXES.map((rb0) => ({ rb0, weight: (counts[rb0] + START_PRIOR_SETS / 6) / (sets + START_PRIOR_SETS) })),
  };
}

/**
 * The habits of a team from its sets. Records with an invalid rotation or set number are dropped;
 * of two records of the same set of the same match the first one counts. The order of the
 * records does not matter. "Previous set" always means the set with the number before, in the
 * same match: a missing set breaks the chain, and nothing links one match to the next.
 */
export function buildOpponentStartHabits(records: ReadonlyArray<SetStartRecord>): OpponentStartHabits {
  const byMatch = new Map<string, Map<number, SetStartRecord>>();
  const kept: SetStartRecord[] = [];
  for (const record of records) {
    if (!record || !isRotationIndex(record.startRotation) || !isSetNumber(record.setNumber)) continue;
    let sets = byMatch.get(record.matchId);
    if (!sets) byMatch.set(record.matchId, (sets = new Map()));
    if (sets.has(record.setNumber)) continue;
    sets.set(record.setNumber, record);
    kept.push(record);
  }

  const setNumbers = [...new Set(kept.map((record) => record.setNumber))].sort((a, b) => a - b);
  const bySetNumber = setNumbers.map((setNumber): SetNumberStartStats => {
    const ofNumber = kept.filter((record) => record.setNumber === setNumber);
    return {
      setNumber,
      ...distributionOf(ofNumber.map((record) => record.startRotation)),
      won: ofNumber.filter((record) => record.won === true).length,
      lost: ofNumber.filter((record) => record.won === false).length,
    };
  });

  const pairs = { all: 0, kept: 0, afterLost: 0, changedAfterLost: 0, afterWon: 0, changedAfterWon: 0 };
  for (const sets of byMatch.values()) {
    for (const record of sets.values()) {
      const previous = sets.get(record.setNumber - 1);
      if (!previous) continue;
      const same = previous.startRotation === record.startRotation;
      pairs.all += 1;
      if (same) pairs.kept += 1;
      if (previous.won === false) {
        pairs.afterLost += 1;
        if (!same) pairs.changedAfterLost += 1;
      } else if (previous.won === true) {
        pairs.afterWon += 1;
        if (!same) pairs.changedAfterWon += 1;
      }
    }
  }

  const starts = (filter: (record: SetStartRecord) => boolean) => kept.filter(filter).map((record) => record.startRotation);
  return {
    sets: kept.length,
    matches: byMatch.size,
    bySetNumber,
    allSets: distributionOf(starts(() => true)),
    firstSet: distributionOf(starts((record) => record.setNumber === 1)),
    laterSets: distributionOf(starts((record) => record.setNumber > 1)),
    keepRate: pairs.all > 0 ? pairs.kept / pairs.all : null,
    keepSample: pairs.all,
    changeAfterLostSetRate: pairs.afterLost > 0 ? pairs.changedAfterLost / pairs.afterLost : null,
    changeAfterLostSetSample: pairs.afterLost,
    changeAfterWonSetRate: pairs.afterWon > 0 ? pairs.changedAfterWon / pairs.afterWon : null,
    changeAfterWonSetSample: pairs.afterWon,
    lowSample: kept.length < LOW_SAMPLE_SETS || byMatch.size < LOW_SAMPLE_MATCHES,
  };
}

/** The start of the previous set of the match being prepared or played, and its result when known. */
export interface PreviousSetStart {
  startRotation: RotationIndex;
  won?: boolean | null;
}

export interface KeepProbability {
  /** Smoothed probability (see KEEP_PRIOR_PAIRS) that the set starts like the previous one, strictly between 0 and 1. */
  probability: number;
  /** Which observed rate it comes from. */
  basis: 'afterLost' | 'afterWon' | 'overall';
  /** Pairs of sets behind that rate. */
  sample: number;
}

const smoothedKeep = (keptPairs: number, pairs: number): number => (keptPairs + KEEP_PRIOR_PAIRS / 2) / (pairs + KEEP_PRIOR_PAIRS);

/**
 * The probability that the team keeps the start of the previous set. When the result of that set
 * is known and at least MIN_CONDITIONAL_PAIRS pairs of sets followed a set with that result, the
 * rate after a lost (or won) set is used; otherwise the overall rate. Null when no pair of
 * consecutive sets was observed at all: nothing is known about keeping or changing.
 */
export function keepProbabilityOf(habits: OpponentStartHabits, previousWon?: boolean | null): KeepProbability | null {
  if (previousWon === false && habits.changeAfterLostSetRate !== null && habits.changeAfterLostSetSample >= MIN_CONDITIONAL_PAIRS) {
    const sample = habits.changeAfterLostSetSample;
    return { probability: smoothedKeep(Math.round((1 - habits.changeAfterLostSetRate) * sample), sample), basis: 'afterLost', sample };
  }
  if (previousWon === true && habits.changeAfterWonSetRate !== null && habits.changeAfterWonSetSample >= MIN_CONDITIONAL_PAIRS) {
    const sample = habits.changeAfterWonSetSample;
    return { probability: smoothedKeep(Math.round((1 - habits.changeAfterWonSetRate) * sample), sample), basis: 'afterWon', sample };
  }
  if (habits.keepRate === null || habits.keepSample <= 0) return null;
  return { probability: smoothedKeep(Math.round(habits.keepRate * habits.keepSample), habits.keepSample), basis: 'overall', sample: habits.keepSample };
}

/** The distribution a set number starts from: set 1 or later sets, or every set together when that one has no set behind. */
function baseDistributionOf(habits: OpponentStartHabits, setNumber: number): StartDistribution {
  const own = setNumber > 1 ? habits.laterSets : habits.firstSet;
  return own.sets > 0 ? own : habits.allSets;
}

/** How many observed sets are behind distributionForSet for that set number: the `samples` of rankStartsAgainstDistribution. */
export function samplesForSet(habits: OpponentStartHabits, setNumber: number): number {
  return baseDistributionOf(habits, setNumber).sets;
}

/**
 * The weights of the six starts of the team in set `setNumber`, to feed
 * rankStartsAgainstDistribution: always six entries in rotation order, all above 0, sum 1.
 *
 * - No set in the history: the uniform distribution (UNIFORM_RB_DISTRIBUTION, normalized to 1/6
 *   each).
 * - Set 1 (or any number below 2): the first-set distribution.
 * - Later sets: the later-set distribution. When the start of the previous set is given it is
 *   mixed with "same start as the previous set":
 *   weight(r) = keep * (r is the previous start ? 1 : 0) + (1 - keep) * laterSets(r),
 *   with keep from keepProbabilityOf (after a lost / won set when that sample is large enough,
 *   else overall). With no observed pair of sets there is no keep rate and nothing is mixed.
 * - A distribution with no set behind (a history of first sets only, or of later sets only)
 *   is replaced by the one of every set together.
 */
export function distributionForSet(habits: OpponentStartHabits, setNumber: number, previous?: PreviousSetStart | null): RbWeight[] {
  if (habits.sets <= 0) return normalizeRbDistribution(UNIFORM_RB_DISTRIBUTION).map((entry) => ({ rb0: entry.rb0, weight: entry.probability }));
  const base = baseDistributionOf(habits, setNumber).weights;
  if (!(setNumber > 1) || !previous || !isRotationIndex(previous.startRotation)) return base.map((entry) => ({ ...entry }));
  const keep = keepProbabilityOf(habits, previous.won);
  if (!keep) return base.map((entry) => ({ ...entry }));
  return base.map((entry) => ({
    rb0: entry.rb0,
    weight: (entry.rb0 === previous.startRotation ? keep.probability : 0) + (1 - keep.probability) * entry.weight,
  }));
}

// ---------------------------------------------------------------------------------------------
// Adapter from the matches of the app
// ---------------------------------------------------------------------------------------------

const setKey = (matchId: string, setNumber: number) => `${setNumber}:${matchId}`;

/**
 * The start of each set from the rally records of ONE team (any number of matches): the rotation
 * of the earliest rally of the set, only when that rally is the first of the set (score 0:0, or
 * rally number 1 when the record has no score). A set whose first rally is missing gives no
 * record: the rotation of a later rally says nothing certain about the start.
 * `wonOf` gives the result of a set; without it every record has won = null.
 */
export function setStartsOfRallies(
  rallies: ReadonlyArray<TeamRally>,
  wonOf?: (matchId: string, setNumber: number) => boolean | null | undefined,
): SetStartRecord[] {
  const first = new Map<string, TeamRally>();
  for (const rally of rallies) {
    const key = setKey(rally.matchId, rally.setNumber);
    const known = first.get(key);
    if (!known || rally.rallyNumber < known.rallyNumber) first.set(key, rally);
  }
  const records: SetStartRecord[] = [];
  for (const rally of first.values()) {
    const atStart = rally.scoreBefore ? rally.scoreBefore.own === 0 && rally.scoreBefore.opponent === 0 : rally.rallyNumber === 1;
    if (!atStart || !isRotationIndex(rally.rotation) || !isSetNumber(rally.setNumber)) continue;
    records.push({
      matchId: rally.matchId,
      setNumber: rally.setNumber,
      startRotation: rally.rotation,
      won: wonOf?.(rally.matchId, rally.setNumber) ?? null,
    });
  }
  return records;
}

export interface SetStartsOfMatchOptions {
  /** The records of teamRalliesOfMatch(project, side), when the caller already has them: they are not built again. */
  rallies?: ReadonlyArray<TeamRally>;
}

/**
 * The completed sets of a saved match, in set order: the summaries saved with the match and the
 * set_ended events of its log, merged (the source of every set result of this file). A set that
 * is still being played is not among them.
 */
export function completedSetsOfMatch(project: Pick<MatchProject, 'events' | 'scoutingSession'>): CompletedSetSummary[] {
  return mergeCompletedSets(project.scoutingSession?.completedSets, getCompletedSetsFromEvents(project.events));
}

/** The start and the result of every set of a saved match for one of its teams, in set order (sources: see the top of the file). */
export function setStartsOfMatch(project: MatchProject, side: TeamSide, options: SetStartsOfMatchOptions = {}): SetStartRecord[] {
  const matchId = project.metadata.id;
  const results = new Map<number, boolean | null>();
  for (const summary of completedSetsOfMatch(project)) {
    results.set(summary.setNumber, summary.winningTeam ? summary.winningTeam === side : null);
  }
  const wonOf = (_matchId: string, setNumber: number): boolean | null => results.get(setNumber) ?? null;

  const rallies = (options.rallies ?? teamRalliesOfMatch(project, side).rallies).filter((rally) => rally.matchId === matchId);
  const bySet = new Map(setStartsOfRallies(rallies, wonOf).map((record) => [record.setNumber, record]));

  // Sets with no first rally to read: the lineup the set started with (the latest one, when a set was started again).
  const fromLineups = new Map<number, SetStartRecord>();
  for (const event of project.events) {
    if (event.type !== 'set_started' || bySet.has(event.setNumber) || !isSetNumber(event.setNumber)) continue;
    const lineup = event.homeLineup.teamSide === side ? event.homeLineup : event.awayLineup;
    if (lineup.teamSide !== side) continue;
    const position = setterPositionOf(createActiveLineup(lineup, { servingTeam: event.servingTeam }));
    const startRotation = position ? rotationIndexFromSetterPosition(position) : null;
    if (startRotation === null) fromLineups.delete(event.setNumber);
    else fromLineups.set(event.setNumber, { matchId, setNumber: event.setNumber, startRotation, won: wonOf(matchId, event.setNumber) });
  }
  return [...bySet.values(), ...fromLineups.values()].sort((a, b) => a.setNumber - b.setNumber);
}

export interface TeamMatchRef {
  project: MatchProject;
  /** The side of the team in that match. */
  side: TeamSide;
  /** Its rally records of that match, when already built. */
  rallies?: ReadonlyArray<TeamRally>;
}

/** The habits of a team over its matches (each with the side the team plays on). */
export function opponentStartHabitsOfMatches(matches: ReadonlyArray<TeamMatchRef>): OpponentStartHabits {
  return buildOpponentStartHabits(matches.flatMap((match) => setStartsOfMatch(match.project, match.side, { rallies: match.rallies })));
}
