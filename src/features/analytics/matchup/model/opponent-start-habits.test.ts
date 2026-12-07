// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchEvent } from '@src/domain/events/types';
import { createActiveLineup } from '@src/domain/lineup';
import type { MatchProject } from '@src/domain/match/types';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';
import { setterPositionOf } from '@src/features/scouting/model/rally-rotations';
import { normalizeRbDistribution, rankStartsAgainstDistribution, UNIFORM_RB_DISTRIBUTION, type RbWeight } from './constraints';
import type { EngineTeam } from './engine';
import { teamRalliesOfMatch } from './from-match';
import {
  buildOpponentStartHabits,
  distributionForSet,
  keepProbabilityOf,
  KEEP_PRIOR_PAIRS,
  LOW_SAMPLE_MATCHES,
  LOW_SAMPLE_SETS,
  MIN_CONDITIONAL_PAIRS,
  opponentStartHabitsOfMatches,
  samplesForSet,
  setStartsOfMatch,
  setStartsOfRallies,
  START_PRIOR_SETS,
  type SetStartRecord,
} from './opponent-start-habits';
import { ROTATION_INDEXES, rotationIndexFromSetterPosition, type RotationIndex, type TeamRally } from './types';

const rec = (matchId: string, setNumber: number, startRotation: number, won: boolean | null): SetStartRecord =>
  ({ matchId, setNumber, startRotation: startRotation as RotationIndex, won });

/** One match from "rotation + result" pairs, set 1 first. W = won, L = lost, ? = no result. */
const match = (matchId: string, ...sets: Array<[number, 'W' | 'L' | '?']>): SetStartRecord[] =>
  sets.map(([rotation, result], index) => rec(matchId, index + 1, rotation, result === '?' ? null : result === 'W'));

const sum = (weights: readonly RbWeight[]) => weights.reduce((total, entry) => total + entry.weight, 0);
const weightsOf = (weights: readonly RbWeight[]) => weights.map((entry) => entry.weight);

/** The smoothed share of a count, written out: (count + prior / 6) / (sets + prior), prior = 1 set. */
const smoothed = (count: number, sets: number) => (count + 1 / 6) / (sets + 1);

function expectDistribution(weights: readonly RbWeight[], expected: readonly number[]): void {
  expect(weights.map((entry) => entry.rb0)).toEqual([0, 1, 2, 3, 4, 5]);
  weights.forEach((entry, index) => expect(entry.weight).toBeCloseTo(expected[index], 12));
  expect(sum(weights)).toBeCloseTo(1, 12);
}

// Three matches of the same team:
// m1: P1 won, P1 lost, P6 won, P6 lost, P1 (no result)
// m2: P1 lost, P4 won, P4 won
// m3: P5 lost, P5 lost, P1 lost
const HISTORY: SetStartRecord[] = [
  ...match('m1', [0, 'W'], [0, 'L'], [1, 'W'], [1, 'L'], [0, '?']),
  ...match('m2', [0, 'L'], [3, 'W'], [3, 'W']),
  ...match('m3', [2, 'L'], [2, 'L'], [0, 'L']),
];

describe('the prior constants', () => {
  it('are the documented ones (the hand-made numbers of these tests rest on them)', () => {
    expect(START_PRIOR_SETS).toBe(1);
    expect(KEEP_PRIOR_PAIRS).toBe(1);
    expect(MIN_CONDITIONAL_PAIRS).toBe(3);
    expect(LOW_SAMPLE_SETS).toBe(6);
    expect(LOW_SAMPLE_MATCHES).toBe(2);
  });
});

describe('buildOpponentStartHabits', () => {
  const habits = buildOpponentStartHabits(HISTORY);

  it('counts sets and matches', () => {
    expect(habits.sets).toBe(11);
    expect(habits.matches).toBe(3);
    expect(habits.lowSample).toBe(false);
  });

  it('separates the start of set 1 from the start of the later sets', () => {
    expect(habits.firstSet.sets).toBe(3);
    expect(habits.firstSet.counts).toEqual([2, 0, 1, 0, 0, 0]);
    expect(habits.firstSet.mostFrequent).toEqual([0]);
    expect(habits.laterSets.sets).toBe(8);
    expect(habits.laterSets.counts).toEqual([3, 2, 1, 2, 0, 0]);
    expect(habits.laterSets.mostFrequent).toEqual([0]);
    expect(habits.allSets.sets).toBe(11);
    expect(habits.allSets.counts).toEqual([5, 2, 2, 2, 0, 0]);
  });

  it('smooths every distribution with one imaginary set spread over the six rotations', () => {
    expectDistribution(habits.firstSet.weights, [2, 0, 1, 0, 0, 0].map((count) => smoothed(count, 3)));
    expectDistribution(habits.laterSets.weights, [3, 2, 1, 2, 0, 0].map((count) => smoothed(count, 8)));
    // Written as plain numbers: 2 of 3 first sets in P1 -> (2 + 1/6) / 4.
    expect(habits.firstSet.weights[0].weight).toBeCloseTo(0.541667, 6);
    expect(habits.firstSet.weights[2].weight).toBeCloseTo(0.291667, 6);
    expect(habits.firstSet.weights[1].weight).toBeCloseTo(0.041667, 6);
    for (const distribution of [habits.firstSet, habits.laterSets, habits.allSets]) {
      expect(distribution.weights.every((entry) => entry.weight > 0)).toBe(true);
    }
  });

  it('gives the stats of each set number', () => {
    expect(habits.bySetNumber.map((entry) => entry.setNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(habits.bySetNumber.map((entry) => entry.sets)).toEqual([3, 3, 3, 1, 1]);
    expect(habits.bySetNumber.map((entry) => entry.counts)).toEqual([
      [2, 0, 1, 0, 0, 0],
      [1, 0, 1, 1, 0, 0],
      [1, 1, 0, 1, 0, 0],
      [0, 1, 0, 0, 0, 0],
      [1, 0, 0, 0, 0, 0],
    ]);
    expect(habits.bySetNumber.map((entry) => [entry.won, entry.lost])).toEqual([[1, 2], [1, 2], [2, 1], [0, 1], [0, 0]]);
    expect(habits.bySetNumber[1].mostFrequent).toEqual([0, 2, 3]);
    expect(habits.bySetNumber[3].mostFrequent).toEqual([1]);
    expectDistribution(habits.bySetNumber[3].weights, [0, 1, 0, 0, 0, 0].map((count) => smoothed(count, 1)));
  });

  it('measures how often the start is kept from one set to the next of the same match', () => {
    // Pairs: m1 1-2 kept, 2-3 changed, 3-4 kept, 4-5 changed; m2 1-2 changed, 2-3 kept; m3 1-2 kept, 2-3 changed.
    expect(habits.keepSample).toBe(8);
    expect(habits.keepRate).toBe(0.5);
  });

  it('measures the change after a lost set and after a won set, with their samples', () => {
    // After a lost set: m1 2-3 changed, m1 4-5 changed, m2 1-2 changed, m3 1-2 kept, m3 2-3 changed.
    expect(habits.changeAfterLostSetSample).toBe(5);
    expect(habits.changeAfterLostSetRate).toBe(0.8);
    // After a won set: m1 1-2 kept, m1 3-4 kept, m2 2-3 kept.
    expect(habits.changeAfterWonSetSample).toBe(3);
    expect(habits.changeAfterWonSetRate).toBe(0);
  });

  it('does not depend on the order of the records', () => {
    const shuffled = [...HISTORY].reverse();
    const again = buildOpponentStartHabits([shuffled[3], shuffled[0], ...shuffled.slice(4), shuffled[1], shuffled[2]]);
    expect(again).toEqual(habits);
  });

  it('never links the last set of a match to the first set of the next one, nor two sets with a missing set between', () => {
    const gaps = buildOpponentStartHabits([rec('a', 1, 0, false), rec('a', 3, 0, true), rec('b', 1, 4, true), rec('b', 2, 5, false)]);
    // Only b 1-2 is a pair: a has no set 2.
    expect(gaps.keepSample).toBe(1);
    expect(gaps.keepRate).toBe(0);
    expect(gaps.changeAfterWonSetSample).toBe(1);
    expect(gaps.changeAfterWonSetRate).toBe(1);
    expect(gaps.changeAfterLostSetSample).toBe(0);
    expect(gaps.changeAfterLostSetRate).toBeNull();
  });

  it('counts a pair after a set with no result in the overall rate only', () => {
    const unknown = buildOpponentStartHabits(match('a', [0, '?'], [0, '?'], [2, 'W']));
    expect(unknown.keepSample).toBe(2);
    expect(unknown.keepRate).toBe(0.5);
    expect(unknown.changeAfterLostSetSample).toBe(0);
    expect(unknown.changeAfterWonSetSample).toBe(0);
    expect(unknown.changeAfterLostSetRate).toBeNull();
    expect(unknown.changeAfterWonSetRate).toBeNull();
  });

  it('drops invalid records and the second record of the same set', () => {
    const dirty = buildOpponentStartHabits([
      rec('a', 1, 0, true),
      rec('a', 1, 4, false), // same set again: ignored
      rec('a', 2, 6, true), // no such rotation
      rec('a', 0, 1, true), // no such set
      rec('a', 2.5, 1, true),
      rec('a', 3, Number.NaN, true),
      rec('a', 4, 2, false),
    ]);
    expect(dirty.sets).toBe(2);
    expect(dirty.matches).toBe(1);
    expect(dirty.allSets.counts).toEqual([1, 0, 1, 0, 0, 0]);
    expect(dirty.firstSet.counts).toEqual([1, 0, 0, 0, 0, 0]);
    expect(dirty.keepSample).toBe(0);
    expect(dirty.keepRate).toBeNull();
  });

  it('flags a low sample below six sets or with one match only', () => {
    expect(buildOpponentStartHabits(match('a', [0, 'W'], [0, 'W'], [0, 'W'])).lowSample).toBe(true);
    // Five sets in one match, and six sets in one match: still one match.
    expect(buildOpponentStartHabits(match('a', [0, 'W'], [0, 'L'], [0, 'W'], [0, 'L'], [0, 'W'])).lowSample).toBe(true);
    // Two matches, five sets.
    expect(buildOpponentStartHabits([...match('a', [0, 'W'], [0, 'W'], [0, 'W']), ...match('b', [0, 'L'], [0, 'L'])]).lowSample).toBe(true);
    // Two matches, six sets.
    expect(buildOpponentStartHabits([...match('a', [0, 'W'], [0, 'W'], [0, 'W']), ...match('b', [0, 'L'], [0, 'L'], [0, 'L'])]).lowSample).toBe(false);
  });

  it('with no data is empty, uniform and a low sample', () => {
    const empty = buildOpponentStartHabits([]);
    expect(empty.sets).toBe(0);
    expect(empty.matches).toBe(0);
    expect(empty.bySetNumber).toEqual([]);
    expect(empty.lowSample).toBe(true);
    expect(empty.keepRate).toBeNull();
    expect(empty.changeAfterLostSetRate).toBeNull();
    expect(empty.changeAfterWonSetRate).toBeNull();
    expect(empty.firstSet.mostFrequent).toEqual([]);
    for (const distribution of [empty.firstSet, empty.laterSets, empty.allSets]) {
      expect(distribution.sets).toBe(0);
      expectDistribution(distribution.weights, [1 / 6, 1 / 6, 1 / 6, 1 / 6, 1 / 6, 1 / 6]);
    }
  });
});

describe('keepProbabilityOf', () => {
  const habits = buildOpponentStartHabits(HISTORY);

  it('uses the rate after a lost or a won set when its sample has at least three pairs', () => {
    // After a lost set: 1 kept of 5 -> (1 + 0.5) / 6.
    expect(keepProbabilityOf(habits, false)).toEqual({ probability: 0.25, basis: 'afterLost', sample: 5 });
    // After a won set: 3 kept of 3 -> (3 + 0.5) / 4: never 1.
    expect(keepProbabilityOf(habits, true)).toEqual({ probability: 0.875, basis: 'afterWon', sample: 3 });
  });

  it('uses the overall rate when the result of the previous set is not known', () => {
    // 4 kept of 8 -> (4 + 0.5) / 9.
    expect(keepProbabilityOf(habits)).toEqual({ probability: 0.5, basis: 'overall', sample: 8 });
    expect(keepProbabilityOf(habits, null)).toEqual({ probability: 0.5, basis: 'overall', sample: 8 });
  });

  it('falls back to the overall rate when the sample after that result is below three pairs', () => {
    // After a won set: 2 pairs (both kept). After a lost set: 3 pairs (all changed). Overall: 2 kept of 5.
    const short = buildOpponentStartHabits([
      ...match('a', [0, 'W'], [0, 'L'], [1, 'L'], [2, 'W'], [2, 'W']),
      ...match('b', [0, 'L'], [3, 'W']),
    ]);
    expect(short.changeAfterWonSetSample).toBe(2);
    expect(short.changeAfterLostSetSample).toBe(3);
    expect(short.keepSample).toBe(5);
    expect(keepProbabilityOf(short, true)).toEqual({ probability: 2.5 / 6, basis: 'overall', sample: 5 });
    expect(keepProbabilityOf(short, false)).toEqual({ probability: 0.5 / 4, basis: 'afterLost', sample: 3 });
  });

  it('is null when no pair of consecutive sets was observed', () => {
    expect(keepProbabilityOf(buildOpponentStartHabits([rec('a', 1, 0, true), rec('b', 1, 0, false)]), true)).toBeNull();
    expect(keepProbabilityOf(buildOpponentStartHabits([]))).toBeNull();
  });

  it('stays strictly between 0 and 1 for a coach who always, or never, keeps the start', () => {
    const always = buildOpponentStartHabits(match('a', [0, 'W'], [0, 'W'], [0, 'W'], [0, 'W'], [0, 'W']));
    const never = buildOpponentStartHabits(match('a', [0, 'L'], [1, 'L'], [2, 'L'], [3, 'L'], [4, 'L']));
    expect(keepProbabilityOf(always, true)!.probability).toBeCloseTo(4.5 / 5, 12);
    expect(keepProbabilityOf(never, false)!.probability).toBeCloseTo(0.5 / 5, 12);
  });
});

describe('distributionForSet', () => {
  const habits = buildOpponentStartHabits(HISTORY);
  const later = [3, 2, 1, 2, 0, 0].map((count) => smoothed(count, 8));

  it('uses the first-set distribution in set 1, whatever is said about a previous set', () => {
    expect(distributionForSet(habits, 1)).toEqual(habits.firstSet.weights);
    expect(distributionForSet(habits, 1, { startRotation: 4, won: false })).toEqual(habits.firstSet.weights);
    expect(distributionForSet(habits, 0)).toEqual(habits.firstSet.weights);
  });

  it('uses the later-set distribution in sets 2+ when the previous start is not given', () => {
    expect(distributionForSet(habits, 2)).toEqual(habits.laterSets.weights);
    expect(distributionForSet(habits, 5, null)).toEqual(habits.laterSets.weights);
    expectDistribution(distributionForSet(habits, 3), later);
  });

  it('mixes the later-set distribution with "same as the previous start" after a lost set', () => {
    // keep after a lost set = 0.25 (1 kept of 5, smoothed): P6 gets 0.25 + 0.75 * later, the others 0.75 * later.
    const weights = distributionForSet(habits, 3, { startRotation: 1, won: false });
    expectDistribution(weights, later.map((value, index) => (index === 1 ? 0.25 : 0) + 0.75 * value));
    expect(weights[1].weight).toBeCloseTo(0.25 + 0.75 * (2 + 1 / 6) / 9, 12);
  });

  it('mixes with the rate after a won set when the previous set was won', () => {
    // keep after a won set = 0.875 (3 kept of 3, smoothed).
    const weights = distributionForSet(habits, 2, { startRotation: 4, won: true });
    expectDistribution(weights, later.map((value, index) => (index === 4 ? 0.875 : 0) + 0.125 * value));
    // P3 was never a start in the history: it is the most likely one all the same, and no other start is at 0.
    expect(weights[4].weight).toBeGreaterThan(0.87);
    expect(weights.every((entry) => entry.weight > 0)).toBe(true);
  });

  it('mixes with the overall rate when the result of the previous set is unknown', () => {
    // overall keep = 0.5 (4 kept of 8, smoothed).
    for (const previous of [{ startRotation: 0 as RotationIndex }, { startRotation: 0 as RotationIndex, won: null }]) {
      expectDistribution(distributionForSet(habits, 4, previous), later.map((value, index) => (index === 0 ? 0.5 : 0) + 0.5 * value));
    }
  });

  it('mixes with the overall rate when the sample after that result is too small', () => {
    const short = buildOpponentStartHabits([
      ...match('a', [0, 'W'], [0, 'L'], [1, 'L'], [2, 'W'], [2, 'W']),
      ...match('b', [0, 'L'], [3, 'W']),
    ]);
    // Later sets: P1, P6, P5, P5, P4 -> counts [1, 1, 2, 1, 0, 0] of 5. Overall keep = 2.5 / 6.
    const base = [1, 1, 2, 1, 0, 0].map((count) => smoothed(count, 5));
    const keep = 2.5 / 6;
    expectDistribution(
      distributionForSet(short, 2, { startRotation: 5, won: true }),
      base.map((value, index) => (index === 5 ? keep : 0) + (1 - keep) * value),
    );
  });

  it('does not mix when no pair of sets was ever observed, and ignores an invalid previous start', () => {
    const firstSetsOnly = buildOpponentStartHabits([rec('a', 2, 3, true), rec('b', 2, 3, false), rec('c', 1, 0, true)]);
    expect(firstSetsOnly.keepSample).toBe(0);
    expect(distributionForSet(firstSetsOnly, 2, { startRotation: 1, won: true })).toEqual(firstSetsOnly.laterSets.weights);
    expect(distributionForSet(habits, 2, { startRotation: 9 as RotationIndex, won: true })).toEqual(habits.laterSets.weights);
  });

  it('falls back to every set together when the distribution of that set number has no set behind', () => {
    const onlyFirst = buildOpponentStartHabits([rec('a', 1, 2, true), rec('b', 1, 2, false), rec('c', 1, 0, true)]);
    expect(onlyFirst.laterSets.sets).toBe(0);
    expect(distributionForSet(onlyFirst, 2)).toEqual(onlyFirst.allSets.weights);
    expect(samplesForSet(onlyFirst, 2)).toBe(3);
    const onlyLater = buildOpponentStartHabits([rec('a', 2, 5, true), rec('a', 3, 5, false)]);
    expect(onlyLater.firstSet.sets).toBe(0);
    expect(distributionForSet(onlyLater, 1)).toEqual(onlyLater.allSets.weights);
    expect(samplesForSet(onlyLater, 1)).toBe(2);
  });

  it('gives a tiny sample a weight above 0 on every rotation', () => {
    const one = buildOpponentStartHabits([rec('a', 1, 3, true)]);
    const weights = distributionForSet(one, 1);
    // One set: (1 + 1/6) / 2 for the start seen, (1/6) / 2 for each of the others.
    expectDistribution(weights, [1 / 12, 1 / 12, 1 / 12, 7 / 12, 1 / 12, 1 / 12]);
    expect(Math.min(...weightsOf(weights))).toBeGreaterThan(0);
    expect(one.lowSample).toBe(true);
  });

  it('with no data is the uniform distribution, for any set and any previous start', () => {
    const empty = buildOpponentStartHabits([]);
    const uniform = normalizeRbDistribution(UNIFORM_RB_DISTRIBUTION).map((entry) => ({ rb0: entry.rb0, weight: entry.probability }));
    for (const weights of [distributionForSet(empty, 1), distributionForSet(empty, 3), distributionForSet(empty, 2, { startRotation: 0, won: false })]) {
      expectDistribution(weights, [1 / 6, 1 / 6, 1 / 6, 1 / 6, 1 / 6, 1 / 6]);
      // UNIFORM_RB_DISTRIBUTION, normalized.
      expect(weights).toEqual(uniform);
    }
    expect(samplesForSet(empty, 1)).toBe(0);
  });

  it('always sums to 1 and never returns the stored arrays themselves', () => {
    for (const setNumber of [1, 2, 3, 4, 5]) {
      for (const previous of [undefined, { startRotation: 2 as RotationIndex, won: true }, { startRotation: 5 as RotationIndex, won: false }]) {
        const weights = distributionForSet(habits, setNumber, previous);
        expect(weights).toHaveLength(6);
        expect(sum(weights)).toBeCloseTo(1, 12);
      }
    }
    const copy = distributionForSet(habits, 1);
    copy[0].weight = 99;
    expect(habits.firstSet.weights[0].weight).toBeCloseTo(smoothed(2, 3), 12);
  });

  it('tells how many sets are behind the distribution of a set number', () => {
    expect(samplesForSet(habits, 1)).toBe(3);
    expect(samplesForSet(habits, 2)).toBe(8);
    expect(samplesForSet(habits, 5)).toBe(8);
  });

  it('feeds rankStartsAgainstDistribution as it is', () => {
    const A: EngineTeam = { rot: [0.72, 0.6, 0.66, 0.7, 0.58, 0.64].map((cp, index) => ({ cp, bp: 0.3 + index * 0.02 })) };
    const B: EngineTeam = { rot: [0.55, 0.7, 0.62, 0.68, 0.74, 0.6].map((cp, index) => ({ cp, bp: 0.42 - index * 0.03 })) };
    const weights = distributionForSet(habits, 2, { startRotation: 1, won: false });
    const rankings = rankStartsAgainstDistribution({
      A, B, rbDistribution: weights, aServesFirst: true, params: { referenceCp: 0.65 }, samples: samplesForSet(habits, 2),
    });
    expect(rankings).toHaveLength(6);
    for (const ranking of rankings) {
      expect(ranking.samples).toBe(8);
      expect(ranking.byRb0).toHaveLength(6);
      ranking.byRb0.forEach((entry, index) => expect(entry.probability).toBeCloseTo(weights[index].weight, 12));
      const expected = ranking.byRb0.reduce((total, entry) => total + entry.probability * entry.winProbA, 0);
      expect(ranking.expected).toBeCloseTo(expected, 12);
    }
  });
});

describe('setStartsOfRallies', () => {
  const rally = (matchId: string, setNumber: number, rallyNumber: number, rotation: number, score?: [number, number]): TeamRally => ({
    matchId, setNumber, rallyNumber, rotation: rotation as RotationIndex, serving: false, won: true, actions: [],
    ...(score ? { scoreBefore: { own: score[0], opponent: score[1] } } : {}),
  });

  it('takes the rotation of the first rally of each set of each match', () => {
    const records = setStartsOfRallies([
      rally('a', 1, 2, 1, [1, 0]),
      rally('a', 1, 1, 0, [0, 0]),
      rally('a', 2, 1, 4, [0, 0]),
      rally('a', 2, 2, 4, [0, 1]),
      rally('b', 1, 1, 3, [0, 0]),
    ], (matchId, setNumber) => (matchId === 'a' ? setNumber === 1 : null));
    expect(records).toEqual([rec('a', 1, 0, true), rec('a', 2, 4, false), rec('b', 1, 3, null)]);
  });

  it('gives no record for a set whose first rally is missing', () => {
    // The earliest rally known starts at 3:2: the team may have rotated already.
    expect(setStartsOfRallies([rally('a', 1, 6, 2, [3, 2]), rally('a', 1, 7, 2, [4, 2])])).toEqual([]);
    // Without a score the rally number decides.
    expect(setStartsOfRallies([rally('a', 1, 2, 2)])).toEqual([]);
    expect(setStartsOfRallies([rally('a', 1, 1, 2)])).toEqual([rec('a', 1, 2, null)]);
  });

  it('leaves the result unknown without a result source', () => {
    expect(setStartsOfRallies([rally('a', 1, 1, 5, [0, 0])])).toEqual([rec('a', 1, 5, null)]);
    expect(setStartsOfRallies([rally('a', 1, 1, 5, [0, 0])], () => undefined)).toEqual([rec('a', 1, 5, null)]);
  });
});

describe('adapter on a real match (stuttgart-schwrein.dvw)', () => {
  const loadProject = (file: string): MatchProject => {
    const bytes = readFileSync(file);
    const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'd.dvw' });
    return mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'd.dvw' }).project;
  };
  const project = loadProject('stuttgart-schwrein.dvw');
  const matchId = project.metadata.id;
  const stats = buildProjectMatchStats(project);
  const SIDES: TeamSide[] = ['home', 'away'];

  let variantCounter = 0;
  /** A changed copy of the fixture, under its own match id (the match stats are cached by match id). */
  function variant(change: (clone: MatchProject) => void): MatchProject {
    const clone = structuredClone(project);
    variantCounter += 1;
    clone.metadata = { ...clone.metadata, id: `${matchId}-habits-variant-${variantCounter}` };
    change(clone);
    return clone;
  }

  /** The start of each set as the lineup of its set_started event says it. */
  function startsFromLineups(side: TeamSide): Array<RotationIndex | null> {
    const result: Array<RotationIndex | null> = [];
    for (const event of project.events) {
      if (event.type !== 'set_started') continue;
      const lineup = side === 'home' ? event.homeLineup : event.awayLineup;
      const position = setterPositionOf(createActiveLineup(lineup, { servingTeam: event.servingTeam }));
      result.push(position ? rotationIndexFromSetterPosition(position) : null);
    }
    return result;
  }

  it('reads the five sets of the match: home always starts in P5, away in P1 but for set 2 (P6)', () => {
    const home = setStartsOfMatch(project, 'home');
    const away = setStartsOfMatch(project, 'away');
    expect(home.map((record) => record.setNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(home.every((record) => record.matchId === matchId)).toBe(true);
    expect(home.map((record) => record.startRotation)).toEqual([2, 2, 2, 2, 2]);
    expect(away.map((record) => record.startRotation)).toEqual([0, 1, 0, 0, 0]);
    // 25-21, 22-25, 22-25, 25-21, 12-15.
    expect(home.map((record) => record.won)).toEqual([true, false, false, true, false]);
    expect(away.map((record) => record.won)).toEqual([false, true, true, false, true]);
  });

  it.each(SIDES)('agrees with the set results of the match stats (%s)', (side) => {
    const records = setStartsOfMatch(project, side);
    expect(stats.setStats).toHaveLength(records.length);
    for (const record of records) {
      const setStats = stats.setStats.find((entry) => entry.setNumber === record.setNumber)!;
      expect(record.won).toBe(setStats.winner === side);
      const own = side === 'home' ? setStats.homeScore : setStats.awayScore;
      const opponent = side === 'home' ? setStats.awayScore : setStats.homeScore;
      expect(record.won).toBe(own > opponent);
    }
  });

  it.each(SIDES)('agrees with the rotation of the first rally and with the lineup of the set_started event (%s)', (side) => {
    const records = setStartsOfMatch(project, side);
    const { rallies } = teamRalliesOfMatch(project, side);
    for (const record of records) {
      const first = rallies.find((rally) => rally.setNumber === record.setNumber)!;
      expect(first.scoreBefore).toEqual({ own: 0, opponent: 0 });
      expect(record.startRotation).toBe(first.rotation);
    }
    expect(records.map((record) => record.startRotation)).toEqual(startsFromLineups(side));
  });

  it.each(SIDES)('gives the same records from rallies built by the caller (%s)', (side) => {
    const { rallies } = teamRalliesOfMatch(project, side);
    expect(setStartsOfMatch(project, side, { rallies })).toEqual(setStartsOfMatch(project, side));
  });

  it.each(SIDES)('falls back to the lineup of the set_started event for a set with no first rally (%s)', (side) => {
    const full = setStartsOfMatch(project, side);
    // No rally at all: every start comes from the lineups.
    expect(setStartsOfMatch(project, side, { rallies: [] })).toEqual(full);
    // The first rally of set 2 is missing: the rallies alone give no start for it, the match still does.
    const { rallies } = teamRalliesOfMatch(project, side);
    const withoutFirst = rallies.filter((rally) => !(rally.setNumber === 2 && rally.rallyNumber === 1));
    expect(setStartsOfRallies(withoutFirst).map((record) => record.setNumber).sort()).toEqual([1, 3, 4, 5]);
    expect(setStartsOfMatch(project, side, { rallies: withoutFirst })).toEqual(full);
  });

  it('ignores rallies of another match passed by mistake', () => {
    const { rallies } = teamRalliesOfMatch(project, 'away');
    const foreign = rallies.map((rally) => ({ ...rally, matchId: 'another-match', rotation: 4 as RotationIndex }));
    expect(setStartsOfMatch(project, 'away', { rallies: foreign })).toEqual(setStartsOfMatch(project, 'away'));
  });

  it('leaves the result of a set that is not completed unknown, instead of naming the team ahead', () => {
    const open = variant((clone) => {
      clone.events = clone.events.filter((event) => !(event.type === 'set_ended' && event.setNumber === 5));
      if (clone.scoutingSession?.completedSets) {
        clone.scoutingSession = {
          ...clone.scoutingSession,
          completedSets: clone.scoutingSession.completedSets.filter((summary) => summary.setNumber !== 5),
        };
      }
    });
    // The match stats still call the team ahead the winner of set 5.
    expect(buildProjectMatchStats(open).setStats.find((entry) => entry.setNumber === 5)!.winner).toBe('away');
    const away = setStartsOfMatch(open, 'away');
    expect(away.map((record) => record.startRotation)).toEqual([0, 1, 0, 0, 0]);
    expect(away.map((record) => record.won)).toEqual([false, true, true, false, null]);
  });

  it('gives no record for a team with no setter anywhere (nothing is invented)', () => {
    const blind = variant((clone) => {
      clone.events = clone.events
        .filter((event) => !(event.type === 'setter_assigned' && event.teamSide === 'away'))
        .map((event): MatchEvent => {
          if (event.type === 'set_started') {
            const { setterPlayerId: _omit, ...awayLineup } = event.awayLineup;
            return { ...event, awayLineup };
          }
          if (event.type === 'touch_recorded') {
            const { awaySetterPosition: _omit, ...touch } = event.touch;
            return { ...event, touch };
          }
          return event;
        });
    });
    expect(setStartsOfMatch(blind, 'away')).toEqual([]);
    expect(setStartsOfMatch(blind, 'home').map((record) => record.startRotation)).toEqual([2, 2, 2, 2, 2]);
    const habits = opponentStartHabitsOfMatches([{ project: blind, side: 'away' }]);
    expect(habits.sets).toBe(0);
    expect(habits.lowSample).toBe(true);
    expect(weightsOf(distributionForSet(habits, 1))).toEqual(normalizeRbDistribution(UNIFORM_RB_DISTRIBUTION).map((entry) => entry.probability));
  });

  it('builds the habits of a team over its matches', () => {
    const away = opponentStartHabitsOfMatches([{ project, side: 'away' }]);
    expect(away.sets).toBe(5);
    expect(away.matches).toBe(1);
    expect(away.lowSample).toBe(true);
    expect(away.firstSet.counts).toEqual([1, 0, 0, 0, 0, 0]);
    expect(away.laterSets.counts).toEqual([3, 1, 0, 0, 0, 0]);
    // 1-2 changed (after a lost set), 2-3 changed (won), 3-4 kept (won), 4-5 kept (lost).
    expect(away.keepSample).toBe(4);
    expect(away.keepRate).toBe(0.5);
    expect([away.changeAfterLostSetRate, away.changeAfterLostSetSample]).toEqual([0.5, 2]);
    expect([away.changeAfterWonSetRate, away.changeAfterWonSetSample]).toEqual([0.5, 2]);

    // The same match seen twice under two ids, as two matches of the home team: ten sets, all in P5.
    const copy = variant(() => undefined);
    const { rallies } = teamRalliesOfMatch(project, 'home');
    const home = opponentStartHabitsOfMatches([{ project, side: 'home', rallies }, { project: copy, side: 'home' }]);
    expect(home.sets).toBe(10);
    expect(home.matches).toBe(2);
    expect(home.lowSample).toBe(false);
    expect(home.allSets.counts).toEqual([0, 0, 10, 0, 0, 0]);
    expect(home.allSets.mostFrequent).toEqual([2]);
    expect(home.keepSample).toBe(8);
    expect(home.keepRate).toBe(1);
    expect([home.changeAfterLostSetRate, home.changeAfterLostSetSample]).toEqual([0, 4]);
    expect([home.changeAfterWonSetRate, home.changeAfterWonSetSample]).toEqual([0, 4]);
    // Set 3 after a lost set that started in P5: keep = (4 + 0.5) / 5, later sets (8 + 1/6) / 9 in P5.
    const weights = distributionForSet(home, 3, { startRotation: 2, won: false });
    expect(weights[2].weight).toBeCloseTo(0.9 + 0.1 * ((8 + 1 / 6) / 9), 12);
    expect(sum(weights)).toBeCloseTo(1, 12);
    expect(ROTATION_INDEXES.every((rotation) => weights[rotation].weight > 0)).toBe(true);
  });
});
