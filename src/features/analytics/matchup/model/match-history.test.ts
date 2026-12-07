// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { TeamSide } from '@src/domain/common/enums';
import { getMatchTeamSnapshot } from '@src/domain/match/helpers';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';
import { buildMatchupDataset, DEFAULT_REFERENCE_CP, matchupDatasetCacheKey } from './dataset';
import { efficiencyFnsFromIndicators, teamRalliesOfMatch } from './from-match';
import { loadProject, STUTTGART_FILE, variantOf, withCompletedSets } from './history-test-utils';
import {
  buildCurrentMatchDataset,
  CURRENT_MATCH_SHRINKAGE_K,
  currentMatchCacheKey,
  currentMatchDatasetInput,
  evaluateSetStarts,
  lastCompletedSet,
  matchHistoryOf,
} from './match-history';
import { completedSetsOfMatch, setStartsOfMatch } from './opponent-start-habits';
import { referenceCpOf, shrunkRate } from './profile';
import { setWinProb } from './engine';
import type { TeamRally } from './types';

const project = loadProject(STUTTGART_FILE);
const stats = buildProjectMatchStats(project);
const SIDES: TeamSide[] = ['home', 'away'];

describe('matchHistoryOf: the finished match', () => {
  const home = matchHistoryOf(project, 'home');
  const away = matchHistoryOf(project, 'away');

  it('lists the five sets with score, winner, first serve and both starts', () => {
    expect(home.sets.map((set) => [set.setNumber, set.score.A, set.score.B, set.winner, set.firstServe, set.start.A, set.start.B])).toEqual([
      [1, 25, 21, 'A', 'A', 2, 0],
      [2, 22, 25, 'B', 'B', 2, 1],
      [3, 22, 25, 'B', 'A', 2, 0],
      [4, 25, 21, 'A', 'B', 2, 0],
      [5, 12, 15, 'B', 'B', 2, 0],
    ]);
    expect(home.setNumbers).toEqual([1, 2, 3, 4, 5]);
    expect(home.setsWon).toEqual({ A: 2, B: 3 });
    expect(home.matchOver).toBe(true);
    expect(home.unfinishedSetNumbers).toEqual([]);
    expect([home.sideA, home.sideB, home.matchId]).toEqual(['home', 'away', project.metadata.id]);
  });

  it('is the same story seen from the other team', () => {
    expect(away.sets.map((set) => [set.setNumber, set.score.A, set.score.B, set.winner, set.firstServe, set.start.A, set.start.B])).toEqual([
      [1, 21, 25, 'B', 'B', 0, 2],
      [2, 25, 22, 'A', 'A', 1, 2],
      [3, 25, 22, 'A', 'B', 0, 2],
      [4, 21, 25, 'B', 'A', 0, 2],
      [5, 15, 12, 'A', 'A', 0, 2],
    ]);
    expect(away.setsWon).toEqual({ A: 3, B: 2 });
  });

  it('plays sets to 25 and the fifth to 15, from the format of the match', () => {
    expect(home.sets.map((set) => [set.target, set.tieBreak])).toEqual([[25, false], [25, false], [25, false], [25, false], [15, true]]);
    expect([home.setsToWin, home.decidingSetNumber, home.setTarget, home.tieBreakTarget]).toEqual([3, 5, 25, 15]);
  });

  it('reads the deciding set of a best of three from the format', () => {
    const bestOfThree = variantOf(project, (clone) => {
      clone.metadata = { ...clone.metadata, format: 'best_of_3' };
      clone.scoutingConfig = undefined;
    });
    const history = matchHistoryOf(bestOfThree, 'home');
    expect([history.setsToWin, history.decidingSetNumber]).toEqual([2, 3]);
    expect(history.sets.map((set) => set.target)).toEqual([25, 25, 15, 15, 15]);
  });

  it.each(SIDES)('agrees with the sources it reuses: completed sets, set starts, match stats (%s)', (side) => {
    const history = matchHistoryOf(project, side);
    const summaries = completedSetsOfMatch(project);
    const starts = setStartsOfMatch(project, side);
    expect(history.sets).toHaveLength(summaries.length);
    history.sets.forEach((set, index) => {
      const setStats = stats.setStats.find((entry) => entry.setNumber === set.setNumber)!;
      expect(set.score.A).toBe(side === 'home' ? setStats.homeScore : setStats.awayScore);
      expect(set.winner === 'A').toBe(setStats.winner === side);
      expect(set.start.A).toBe(starts[index].startRotation);
      expect(set.winner === 'A').toBe(starts[index].won);
    });
  });

  it('counts the rallies of each set and takes the first serve from the first rally', () => {
    const { rallies } = teamRalliesOfMatch(project, 'home');
    for (const set of home.sets) {
      const ofSet = rallies.filter((rally) => rally.setNumber === set.setNumber);
      expect(set.rallies).toBe(ofSet.length);
      expect(set.firstServe).toBe(ofSet[0].serving ? 'A' : 'B');
    }
  });

  it('falls back to the serving team of the set_started event when the set has no rally record', () => {
    const noRallies: { A: TeamRally[]; B: TeamRally[] } = { A: [], B: [] };
    const history = matchHistoryOf(project, 'home', { rallies: noRallies });
    const fromEvents = project.events.flatMap((event) => (event.type === 'set_started' ? [event.servingTeam === 'home' ? 'A' : 'B'] : []));
    expect(history.sets.map((set) => set.firstServe)).toEqual(fromEvents);
    expect(history.sets.map((set) => set.firstServe)).toEqual(home.sets.map((set) => set.firstServe));
    expect(history.sets.every((set) => set.rallies === 0)).toBe(true);
  });

  it('gives the last completed set', () => {
    expect(lastCompletedSet(home)?.setNumber).toBe(5);
    expect(lastCompletedSet({ sets: [] })).toBeNull();
  });
});

describe('matchHistoryOf: a match in progress', () => {
  it('leaves out the set that is still being played', () => {
    const live = withCompletedSets(project, 4);
    const history = matchHistoryOf(live, 'home');
    expect(history.setNumbers).toEqual([1, 2, 3, 4]);
    expect(history.unfinishedSetNumbers).toEqual([5]);
    expect(history.setsWon).toEqual({ A: 2, B: 2 });
    expect(history.matchOver).toBe(false);
  });

  it('with one set completed', () => {
    const history = matchHistoryOf(withCompletedSets(project, 1), 'away');
    expect(history.sets.map((set) => [set.setNumber, set.score.A, set.score.B, set.firstServe])).toEqual([[1, 21, 25, 'B']]);
    expect(history.unfinishedSetNumbers).toEqual([2, 3, 4, 5]);
  });

  it('with no set completed', () => {
    const history = matchHistoryOf(withCompletedSets(project, 0), 'home');
    expect(history.sets).toEqual([]);
    expect(history.setsWon).toEqual({ A: 0, B: 0 });
    expect(history.matchOver).toBe(false);
    expect(history.unfinishedSetNumbers).toEqual([1, 2, 3, 4, 5]);
  });

  it('takes a set completed in the saved session even when its set_ended event is missing', () => {
    const sessionOnly = variantOf(project, (clone) => {
      clone.events = clone.events.filter((event) => event.type !== 'set_ended' || event.setNumber !== 5);
    });
    expect(matchHistoryOf(sessionOnly, 'home').setNumbers).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('buildCurrentMatchDataset', () => {
  const live = withCompletedSets(project, 4);
  const current = buildCurrentMatchDataset({ project: live, side: 'home' });
  const { dataset, history } = current;

  it('reads only the rallies of the completed sets, for both teams', () => {
    expect(new Set(dataset.rallies.A.map((rally) => rally.setNumber))).toEqual(new Set([1, 2, 3, 4]));
    expect(new Set(dataset.rallies.B.map((rally) => rally.setNumber))).toEqual(new Set([1, 2, 3, 4]));
    expect(dataset.rallies.A).toEqual(teamRalliesOfMatch(live, 'home', { setNumbers: [1, 2, 3, 4] }).rallies);
    expect(dataset.rallies.B).toEqual(teamRalliesOfMatch(live, 'away', { setNumbers: [1, 2, 3, 4] }).rallies);
    expect(dataset.sample.A).toMatchObject({ matches: 1, sets: 4, rallies: 46 + 47 + 47 + 46 });
    expect(history.setNumbers).toEqual([1, 2, 3, 4]);
  });

  it('is buildMatchupDataset with the set filter: nothing is read twice in another way', () => {
    const input = currentMatchDatasetInput({ project: live, side: 'home' });
    expect(input.teamA.setNumbers).toEqual([1, 2, 3, 4]);
    expect(input.teamB.setNumbers).toEqual([1, 2, 3, 4]);
    expect(input.teamA.matches).toEqual([{ project: live, side: 'home' }]);
    expect(input.teamB.matches).toEqual([{ project: live, side: 'away' }]);
    const direct = buildMatchupDataset(input);
    expect(dataset.params.referenceCp).toBe(direct.params.referenceCp);
    expect(dataset.profiles.A.rot).toEqual(direct.profiles.A.rot);
    expect(dataset.profiles.B.rot).toEqual(direct.profiles.B.rot);
  });

  it('takes m from the side-outs of both teams in the completed sets only', () => {
    expect(dataset.referenceSource).toBe('rallies');
    expect(dataset.params.referenceCp).toBe(referenceCpOf(dataset.rallies.A, dataset.rallies.B));
    const whole = buildCurrentMatchDataset({ project, side: 'home' });
    expect(whole.dataset.params.referenceCp).not.toBe(dataset.params.referenceCp);
  });

  it('shrinks every rotation with k = 10 towards the average of the team in the completed sets of this match', () => {
    expect(CURRENT_MATCH_SHRINKAGE_K).toBe(10);
    expect(dataset.params.shrinkageK).toBe(10);
    for (const team of ['A', 'B'] as const) {
      const rallies = dataset.rallies[team];
      const received = rallies.filter((rally) => !rally.serving);
      const served = rallies.filter((rally) => rally.serving);
      const cpAverage = received.filter((rally) => rally.won).length / received.length;
      const bpAverage = served.filter((rally) => rally.won).length / served.length;
      const profile = dataset.profiles[team];
      expect(profile.cpAverage).toBeCloseTo(cpAverage, 12);
      expect(profile.bpAverage).toBeCloseTo(bpAverage, 12);
      for (const rotation of profile.rotations) {
        const cp = received.filter((rally) => rally.rotation === rotation.rotation);
        const bp = served.filter((rally) => rally.rotation === rotation.rotation);
        expect(rotation.cpRallies).toBe(cp.length);
        expect(rotation.cp).toBeCloseTo(shrunkRate(cp.filter((rally) => rally.won).length, cp.length, cpAverage, 10), 12);
        expect(rotation.bp).toBeCloseTo(shrunkRate(bp.filter((rally) => rally.won).length, bp.length, bpAverage, 10), 12);
      }
    }
    // Not the average of the whole match: the set still being played does not count.
    const whole = buildCurrentMatchDataset({ project, side: 'home' });
    expect(whole.dataset.profiles.A.cpAverage).not.toBeCloseTo(dataset.profiles.A.cpAverage, 6);
  });

  it('keeps the lineups really on court, rally by rally', () => {
    expect(dataset.profiles.A.hasLineupData).toBe(true);
    expect(dataset.rallies.A.every((rally) => rally.lineup?.length === 6)).toBe(true);
  });

  it('names the teams as the match does, or as the caller says', () => {
    expect(dataset.names).toEqual({ A: getMatchTeamSnapshot(live, 'home').name, B: getMatchTeamSnapshot(live, 'away').name });
    expect(dataset.names.A.length).toBeGreaterThan(0);
    expect(dataset.names.A).not.toBe(dataset.names.B);
    const named = buildCurrentMatchDataset({ project: live, side: 'away', labels: { A: 'We', B: 'They' } });
    expect(named.dataset.names).toEqual({ A: 'We', B: 'They' });
    expect(named.history.sideA).toBe('away');
    expect(named.dataset.rallies.A).toEqual(dataset.rallies.B);
  });

  it('lets the caller change a parameter, the shrinkage weight included', () => {
    const changed = buildCurrentMatchDataset({ project: live, side: 'home', overrides: { shrinkageK: 0, minAttacks: 3 } });
    expect(changed.dataset.params.shrinkageK).toBe(0);
    expect(changed.dataset.params.minAttacks).toBe(3);
    const rotation = changed.dataset.profiles.A.rotations[0];
    expect(rotation.cp).toBeCloseTo(rotation.cpRaw!, 12);
  });

  it('says what the numbers rest on', () => {
    expect(current.reliability).toEqual({ sets: 4, rallies: 186, lowData: false });
    expect(current.messages).toEqual([{ key: 'matchup.history.basis', tone: 'info', params: { sets: 4, rallies: 186 } }]);
  });

  it('after one set the data are thin and the dataset says so', () => {
    const oneSet = buildCurrentMatchDataset({ project: withCompletedSets(project, 1), side: 'home' });
    expect(oneSet.history.setNumbers).toEqual([1]);
    expect(oneSet.dataset.sample.A).toMatchObject({ sets: 1, rallies: 46 });
    expect(oneSet.reliability).toEqual({ sets: 1, rallies: 46, lowData: true });
    expect(oneSet.messages.map((message) => message.key)).toEqual(['matchup.history.basis', 'matchup.history.lowData']);
    expect(oneSet.messages[1].params).toEqual({ rallies: 46 });
  });

  it('with no completed set has no rally, a neutral m and says that the analysis has not started', () => {
    const none = buildCurrentMatchDataset({ project: withCompletedSets(project, 0), side: 'home' });
    expect(none.history.sets).toEqual([]);
    expect(none.dataset.rallies).toEqual({ A: [], B: [] });
    expect(none.dataset.referenceSource).toBe('fallback');
    expect(none.dataset.params.referenceCp).toBe(DEFAULT_REFERENCE_CP);
    expect(none.dataset.profiles.A.totalRallies).toBe(0);
    expect(none.reliability).toEqual({ sets: 0, rallies: 0, lowData: true });
    expect(none.messages).toEqual([{ key: 'matchup.history.noCompletedSets', tone: 'info', params: {} }]);
  });
});

describe('currentMatchCacheKey', () => {
  const live = withCompletedSets(project, 3);

  it('is the cache key of the dataset input and is stable', () => {
    const input = { project: live, side: 'home' as TeamSide };
    expect(currentMatchCacheKey(input)).toBe(matchupDatasetCacheKey(currentMatchDatasetInput(input)));
    expect(currentMatchCacheKey(input)).toBe(currentMatchCacheKey({ ...input }));
  });

  it('changes with the side, with the names and when a set is completed', () => {
    const key = currentMatchCacheKey({ project: live, side: 'home' });
    expect(currentMatchCacheKey({ project: live, side: 'away' })).not.toBe(key);
    expect(currentMatchCacheKey({ project: live, side: 'home', labels: { A: 'Other' } })).not.toBe(key);
    const next = structuredClone(live);
    const ended = project.events.find((event) => event.type === 'set_ended' && event.setNumber === 4)!;
    next.events = [...next.events, ended];
    expect(currentMatchCacheKey({ project: next, side: 'home' })).not.toBe(key);
  });
});

describe('evaluateSetStarts', () => {
  const { dataset } = buildCurrentMatchDataset({ project, side: 'home', efficiency: efficiencyFnsFromIndicators() });

  it('gives the six starts of A against one start of B, with the engine numbers and the names of the dataset', () => {
    const evaluations = evaluateSetStarts(dataset, { rb0: 1, aServesFirst: false, target: 15 });
    expect(evaluations.map((evaluation) => evaluation.ra0)).toEqual([0, 1, 2, 3, 4, 5]);
    for (const evaluation of evaluations) {
      expect(evaluation.winProbA).toBeCloseTo(
        setWinProb(dataset.profiles.A, dataset.profiles.B, evaluation.ra0, 1, false, dataset.params.referenceCp, 15), 9);
      expect(evaluation.analysis).toMatchObject({ rb0: 1, aServesFirst: false, target: 15, names: dataset.names });
      expect(evaluation.constraints).toEqual([]);
    }
  });
});
