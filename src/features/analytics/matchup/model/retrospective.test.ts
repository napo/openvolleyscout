// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { DEFAULT_MIN_DELTA_POINTS } from './diagnosis';
import { historyOf, loadProject, playSet, setRecord, STUTTGART_FILE, withCompletedSets } from './history-test-utils';
import { buildCurrentMatchDataset, evaluateSetStarts } from './match-history';
import { buildTeamProfile } from './profile';
import { perSetRetrospective, rotationReviews, type RotationReview, type SetRetrospective } from './retrospective';
import { isStreakMessage, servingStreaks } from './serving-streaks';
import { createMatchupParams, setterPositionOfRotation, type EfficiencyFns, type MatchupPlayers } from './types';

const project = loadProject(STUTTGART_FILE);
// Stuttgart (home) lost 2-3 and started every set in P5 (rotation 2).
const home = buildCurrentMatchDataset({ project, side: 'home' });
const away = buildCurrentMatchDataset({ project, side: 'away' });
const homeRetro = perSetRetrospective(home.history, home.dataset);
const awayRetro = perSetRetrospective(away.history, away.dataset);
const tenths = (ratio: number) => Math.round(ratio * 1000);
const keysOf = (set: SetRetrospective) => set.messages.map((message) => message.key);

describe('perSetRetrospective: set by set', () => {
  it('has one entry for each completed set, in set order, with the facts of the set', () => {
    expect(homeRetro.sets.map((entry) => entry.set)).toEqual(home.history.sets);
    expect(homeRetro.messages).toEqual([]);
    expect(homeRetro.sets[1].messages[0]).toEqual({
      key: 'matchup.retro.set.summary',
      tone: 'con',
      params: { setNumber: 2, start: 5, bSetterPosition: 6, firstServe: 'B', ownScore: 22, opponentScore: 25 },
    });
    // Good news for A when it won the set, bad news when it lost it.
    expect(homeRetro.sets.map((entry) => entry.messages[0].tone)).toEqual(['pro', 'con', 'con', 'pro', 'con']);
    expect(awayRetro.sets.map((entry) => entry.messages[0].tone)).toEqual(['con', 'pro', 'pro', 'con', 'pro']);
    expect(homeRetro.sets.map((entry) => entry.rallies)).toEqual(home.history.sets.map((set) => set.rallies));
  });

  it('compares the six starts of A with the numbers of the match, against the start of B and the first serve of that set', () => {
    for (const entry of homeRetro.sets) {
      const { set } = entry;
      const evaluations = evaluateSetStarts(home.dataset, { rb0: set.start.B!, aServesFirst: set.firstServe === 'A', target: set.target });
      expect(entry.options).toHaveLength(6);
      const playedTenths = tenths(evaluations[set.start.A!].winProbA);
      for (const option of entry.options) {
        expect(option.winProbA).toBeCloseTo(evaluations[option.ra0].winProbA, 12);
        expect(option.setterPosition).toBe(setterPositionOfRotation(option.ra0));
        expect(option.played).toBe(option.ra0 === set.start.A);
        expect(Math.round(option.deltaPoints * 10)).toBe(tenths(option.winProbA) - playedTenths);
      }
      // Best first.
      const deltas = entry.options.map((option) => option.deltaPoints);
      expect(deltas).toEqual([...deltas].sort((a, b) => b - a));
      expect(entry.best).toBe(entry.options[0]);
      expect(entry.played).toBe(entry.options.find((option) => option.played));
      expect(entry.played!.deltaPoints).toBe(0);
      expect(entry.deltaPoints).toBe(Math.max(0, entry.best!.deltaPoints));
    }
  });

  it('the tie-break is compared on 15 points', () => {
    const fifth = homeRetro.sets[4];
    const to15 = evaluateSetStarts(home.dataset, { rb0: 0, aServesFirst: false, target: 15 });
    expect(fifth.played!.winProbA).toBeCloseTo(to15[2].winProbA, 12);
  });

  it('makes a hypothesis, never a verdict, when another start was clearly better', () => {
    // Stuttgart always started in P5: the numbers of the match would have liked P1 or P4 more.
    expect(homeRetro.sets.map((entry) => [entry.verdict, entry.played!.setterPosition, entry.best!.setterPosition])).toEqual([
      ['alternative', 5, 1], ['alternative', 5, 1], ['alternative', 5, 1], ['alternative', 5, 4], ['alternative', 5, 4],
    ]);
    for (const entry of homeRetro.sets) {
      expect(entry.deltaPoints).toBeGreaterThanOrEqual(DEFAULT_MIN_DELTA_POINTS);
      expect(entry.lowData).toBe(false);
      // After a set that was won the idea is softer ("was fine too"); it always names the start of the other team.
      const key = entry.set.winner === 'A' ? 'matchup.retro.set.alternativeWon' : 'matchup.retro.set.alternative';
      expect(keysOf(entry)).toEqual(['matchup.retro.set.summary', key]);
      expect(entry.messages[1]).toEqual({
        key,
        tone: 'info',
        params: {
          setNumber: entry.set.setNumber,
          start: 5,
          bSetterPosition: setterPositionOfRotation(entry.set.start.B!),
          bestStart: entry.best!.setterPosition,
          winProbability: tenths(entry.played!.winProbA) / 10,
          bestWinProbability: tenths(entry.best!.winProbA) / 10,
          deltaPoints: entry.deltaPoints,
        },
      });
    }
  });

  it('says that the start played was the best, or that the starts are worth the same', () => {
    expect(awayRetro.sets.map((entry) => entry.verdict)).toEqual(['alternative', 'alternative', 'alternative', 'playedBest', 'equivalent']);
    const fourth = awayRetro.sets[3];
    expect(fourth.best).toBe(fourth.played);
    expect(fourth.deltaPoints).toBe(0);
    expect(fourth.messages[1]).toEqual({
      key: 'matchup.retro.set.playedBest', tone: 'pro',
      params: { setNumber: 4, start: 1, winProbability: tenths(fourth.played!.winProbA) / 10 },
    });
    // The second best start is clearly behind the one played.
    expect(-fourth.options[1].deltaPoints).toBeGreaterThanOrEqual(DEFAULT_MIN_DELTA_POINTS);
    const fifth = awayRetro.sets[4];
    expect(fifth.messages[1]).toEqual({ key: 'matchup.retro.set.equivalent', tone: 'info', params: { setNumber: 5, start: 1 } });
    expect(-fifth.options[1].deltaPoints).toBeLessThan(DEFAULT_MIN_DELTA_POINTS);
  });

  it('a difference below the threshold makes the starts equivalent', () => {
    const strict = perSetRetrospective(home.history, home.dataset, { minDeltaPoints: 50 });
    for (const entry of strict.sets) {
      expect(entry.verdict).toBe('equivalent');
      expect(keysOf(entry)).toEqual(['matchup.retro.set.summary', 'matchup.retro.set.equivalent']);
      // The numbers stay available: only the sentence changes.
      expect(entry.best!.setterPosition).not.toBe(5);
      expect(entry.deltaPoints).toBeGreaterThan(0);
    }
    const second = perSetRetrospective(home.history, home.dataset, { minDeltaPoints: 4.7 }).sets[1];
    expect([second.deltaPoints, second.verdict]).toEqual([4.7, 'alternative']);
    expect(perSetRetrospective(home.history, home.dataset, { minDeltaPoints: 4.8 }).sets[1].verdict).toBe('equivalent');
  });

  it('with thin data makes no hypothesis and says why', () => {
    const one = buildCurrentMatchDataset({ project: withCompletedSets(project, 1), side: 'home' });
    const [first] = perSetRetrospective(one.history, one.dataset).sets;
    expect(first.lowData).toBe(true);
    expect(first.verdict).toBe('equivalent');
    // The best start on paper is another one, by more than the threshold: it is not proposed all the same.
    expect(first.best!.played).toBe(false);
    expect(first.deltaPoints).toBeGreaterThanOrEqual(DEFAULT_MIN_DELTA_POINTS);
    expect(keysOf(first)).toEqual(['matchup.retro.set.summary', 'matchup.retro.set.equivalent', 'matchup.retro.set.lowData']);
    expect(first.messages[2].params).toEqual({ setNumber: 1, rallies: one.dataset.sample.A.rallies });
    // The caller can lower what counts as thin.
    const [trusting] = perSetRetrospective(one.history, one.dataset, { minRallies: 0 }).sets;
    expect([trusting.lowData, trusting.verdict]).toEqual([false, 'alternative']);
  });

  it('a set with an unknown start or first serve only states the result', () => {
    const history = historyOf(setRecord(1, null, 0, 'A', [25, 20]), setRecord(2, 2, 0, null, [20, 25]), setRecord(3, 2, null, 'A', [25, 25]));
    const retro = perSetRetrospective(history, home.dataset);
    for (const entry of retro.sets) {
      expect(entry).toMatchObject({ verdict: 'unknown', played: null, best: null, deltaPoints: 0, lowData: false, options: [] });
      expect(keysOf(entry)).toEqual(['matchup.retro.set.summaryUnknown']);
    }
    expect(retro.sets[0].messages[0]).toEqual({ key: 'matchup.retro.set.summaryUnknown', tone: 'pro', params: { setNumber: 1, ownScore: 25, opponentScore: 20 } });
    expect(retro.sets.map((entry) => entry.messages[0].tone)).toEqual(['pro', 'con', 'info']);
  });

  it('with no completed set says that there is nothing to look back at', () => {
    const none = buildCurrentMatchDataset({ project: withCompletedSets(project, 0), side: 'home' });
    const retro = perSetRetrospective(none.history, none.dataset);
    expect(retro.sets).toEqual([]);
    expect(retro.messages).toEqual([{ key: 'matchup.retro.noSets', tone: 'info', params: {} }]);
    expect(retro.rotations).toHaveLength(6);
    expect(retro.rotations.every((review) => review.rallies === 0 && review.verdict === 'even' && review.warnings.length === 0)).toBe(true);
    expect([retro.wentWell, retro.wentBadly, retro.streaksAgainst, retro.streaksFor]).toEqual([[], [], [], []]);
  });

  it('never writes a verdict: the sentences about another start are only of the kinds listed', () => {
    const all = [homeRetro, awayRetro].flatMap((retro) => retro.sets.flatMap((entry) => entry.messages.slice(1).map((message) => message.key)));
    expect(new Set(all)).toEqual(new Set(['matchup.retro.set.alternative', 'matchup.retro.set.alternativeWon', 'matchup.retro.set.playedBest', 'matchup.retro.set.equivalent']));
    expect(homeRetro.sets.map((entry) => entry.messages[1].key.endsWith('Won'))).toEqual(homeRetro.sets.map((entry) => entry.set.winner === 'A'));
    // A hypothesis is information for the coach, not bad news.
    for (const entry of homeRetro.sets) expect(entry.messages[1].tone).toBe('info');
  });
});

describe('perSetRetrospective: rotation by rotation', () => {
  const profile = home.dataset.profiles.A;

  it('counts the rallies won and lost of each rotation, when receiving and when serving', () => {
    expect(homeRetro.rotations.map((review) => review.rotation)).toEqual([0, 1, 2, 3, 4, 5]);
    for (const review of homeRetro.rotations) {
      const rotation = profile.rotations[review.rotation];
      expect(review.setterPosition).toBe(setterPositionOfRotation(review.rotation));
      expect(review.receiving).toEqual({ rallies: rotation.cpRallies, won: rotation.cpWins, rate: rotation.cpRallies ? rotation.cpWins / rotation.cpRallies : null, label: rotation.label.cp });
      expect(review.serving).toEqual({ rallies: rotation.bpRallies, won: rotation.bpWins, rate: rotation.bpRallies ? rotation.bpWins / rotation.bpRallies : null, label: rotation.label.bp });
      expect(review.won + review.lost).toBe(review.rallies);
      expect(review.rallies).toBe(review.receiving.rallies + review.serving.rallies);
      expect(review.reliability).toBe(rotation.reliability);
    }
    expect(homeRetro.rotations.reduce((total, review) => total + review.rallies, 0)).toBe(home.dataset.sample.A.rallies);
    // Points of A over the five sets: 25 + 22 + 22 + 25 + 12.
    expect(homeRetro.rotations.reduce((total, review) => total + review.won, 0)).toBe(106);
    expect(homeRetro.rotations.reduce((total, review) => total + review.lost, 0)).toBe(107);
  });

  it('says what went well and what went badly, with the count behind each sentence', () => {
    const byPosition = (position: number): RotationReview => homeRetro.rotations.find((review) => review.setterPosition === position)!;
    const p4 = byPosition(4);
    expect(p4.verdict).toBe('well');
    expect(p4.cons).toEqual([]);
    expect(p4.pros.map((message) => [message.key, message.tone])).toEqual([
      ['matchup.retro.rotation.receivingWell', 'pro'], ['matchup.retro.rotation.servingWell', 'pro'],
    ]);
    expect(p4.pros[0].params).toEqual({
      team: 'A', setterPosition: 4, won: p4.receiving.won, rallies: p4.receiving.rallies,
      rate: tenths(p4.receiving.rate!) / 10, teamRate: tenths(profile.cpAverage) / 10,
    });
    expect(p4.pros[1].params).toMatchObject({ won: p4.serving.won, rallies: p4.serving.rallies, teamRate: tenths(profile.bpAverage) / 10 });
    const p5 = byPosition(5);
    expect(p5.verdict).toBe('badly');
    expect(p5.cons.map((message) => [message.key, message.tone])).toEqual([['matchup.retro.rotation.servingBadly', 'con']]);
    // A sentence says "more" or "less" than usual: the count agrees with it.
    for (const review of homeRetro.rotations) {
      for (const message of [...review.pros, ...review.cons]) {
        if (!message.key.startsWith('matchup.retro.rotation.')) continue;
        const { rate, teamRate } = message.params as { rate: number; teamRate: number };
        if (message.tone === 'pro') expect(rate).toBeGreaterThan(teamRate); else expect(rate).toBeLessThan(teamRate);
      }
    }
  });

  it('puts the serving runs suffered among what went badly in the rotation the team was stuck in', () => {
    // Set 2: stuck in P2 from 5-5 to 5-10. Set 5: stuck in P1 from 12-10 to 12-15.
    expect(homeRetro.streaksAgainst.map((streak) => [streak.setNumber, streak.setterPosition, streak.length, streak.from, streak.to])).toEqual([
      [2, 2, 5, { own: 5, opponent: 5 }, { own: 5, opponent: 10 }],
      [5, 1, 5, { own: 12, opponent: 10 }, { own: 12, opponent: 15 }],
    ]);
    expect(homeRetro.streaksAgainst).toEqual(servingStreaks(home.dataset.rallies.A, home.dataset.rallies.B));
    const p2 = homeRetro.rotations.find((review) => review.setterPosition === 2)!;
    expect(p2.streaksAgainst).toEqual([homeRetro.streaksAgainst[0]]);
    const run = p2.cons[p2.cons.length - 1];
    expect(run).toMatchObject({ key: 'matchup.streak.run', tone: 'con' });
    expect(run.params).toMatchObject({ setNumber: 2, setterPosition: 2, points: 5, serverJersey: '1', ownScoreFrom: 5, opponentScoreFrom: 5, ownScoreTo: 5, opponentScoreTo: 10 });
    // Seen from Schwerin the same runs are runs it made, in the rotation it was serving in.
    expect(awayRetro.streaksAgainst).toEqual([]);
    expect(awayRetro.streaksFor.map((streak) => [streak.setNumber, streak.length])).toEqual([[2, 5], [5, 5]]);
    const serving = awayRetro.rotations.filter((review) => review.streaksFor.length > 0);
    expect(serving.flatMap((review) => review.streaksFor.map((streak) => streak.serverRotation))).toEqual(serving.flatMap((review) => review.streaksFor.map(() => review.rotation)));
    expect(serving.flatMap((review) => review.pros).filter((message) => message.key === 'matchup.streak.ownRun')).toHaveLength(2);
  });

  it('a higher threshold for the runs is passed on', () => {
    expect(perSetRetrospective(home.history, home.dataset, { minStreakLength: 6 }).streaksAgainst).toEqual([]);
    expect(perSetRetrospective(home.history, home.dataset, { minStreakLength: 3 }).streaksAgainst.length).toBeGreaterThan(2);
  });

  it('lists what went well by the best balance of points and what went badly by the worst', () => {
    const balance = (review: RotationReview) => review.won - review.lost;
    expect(homeRetro.wentWell.map((review) => review.setterPosition)).toEqual([4, 6]);
    expect(homeRetro.wentBadly.map((review) => review.setterPosition)).toEqual([5, 2, 1, 3]);
    for (const retro of [homeRetro, awayRetro]) {
      expect(retro.wentWell.map(balance)).toEqual([...retro.wentWell.map(balance)].sort((a, b) => b - a));
      expect(retro.wentBadly.map(balance)).toEqual([...retro.wentBadly.map(balance)].sort((a, b) => a - b));
      expect(new Set(retro.wentWell)).toEqual(new Set(retro.rotations.filter((review) => review.pros.length > 0)));
      expect(new Set(retro.wentBadly)).toEqual(new Set(retro.rotations.filter((review) => review.cons.length > 0)));
    }
    // A rotation that is strong on one side and weak on the other is in both lists.
    const mixed = awayRetro.rotations.filter((review) => review.verdict === 'mixed');
    expect(mixed.length).toBeGreaterThan(0);
    for (const review of mixed) {
      expect(awayRetro.wentWell).toContain(review);
      expect(awayRetro.wentBadly).toContain(review);
    }
  });

  it('warns about a rotation with few rallies', () => {
    const one = buildCurrentMatchDataset({ project: withCompletedSets(project, 1), side: 'home' });
    const retro = perSetRetrospective(one.history, one.dataset);
    const low = retro.rotations.filter((review) => review.reliability === 'low');
    expect(low.length).toBeGreaterThan(0);
    for (const review of retro.rotations) {
      expect(review.warnings).toEqual(review.reliability === 'low'
        ? [{ key: 'matchup.retro.rotation.lowData', tone: 'info', params: { team: 'A', setterPosition: review.setterPosition, rallies: review.rallies } }]
        : []);
    }
    expect(homeRetro.rotations.every((review) => review.warnings.length === 0)).toBe(true);
  });
});

describe('perSetRetrospective: notes and serving runs apart', () => {
  it('says once what the ideas rest on and that each set has its own conditions', () => {
    expect(homeRetro.notes).toEqual([
      { key: 'matchup.retro.basis', tone: 'info', params: { rallies: home.dataset.sample.A.rallies } },
      { key: 'matchup.retro.conditions', tone: 'info', params: {} },
    ]);
    // No idea, no note: a threshold nothing reaches leaves the sets with no hypothesis.
    expect(perSetRetrospective(home.history, home.dataset, { minDeltaPoints: 100 }).notes).toEqual([]);
    // One set only: nothing changes "from set to set".
    const one = buildCurrentMatchDataset({ project: withCompletedSets(project, 1), side: 'home' });
    expect(perSetRetrospective(one.history, one.dataset, { minRallies: 0, minDeltaPoints: 0 }).notes.map((message) => message.key)).toEqual(['matchup.retro.basis']);
  });

  it('gives the sentences of the serving runs on their own, the same that are among the cons and pros', () => {
    expect(homeRetro.runsAgainst).toHaveLength(homeRetro.streaksAgainst.length);
    expect(homeRetro.runsAgainst.length).toBeGreaterThan(0);
    expect(homeRetro.runsAgainst.every(isStreakMessage)).toBe(true);
    expect(homeRetro.runsFor.every((message) => message.key === 'matchup.streak.ownRun')).toBe(true);
    const cons = homeRetro.rotations.flatMap((review) => review.cons).filter(isStreakMessage);
    expect(cons).toHaveLength(homeRetro.runsAgainst.length);
    for (const message of homeRetro.runsAgainst) expect(cons).toContainEqual(message);
    // The sentences of the rotations are not runs.
    expect(homeRetro.rotations.flatMap((review) => review.cons).some((message) => message.key.startsWith('matchup.retro.rotation.') && isStreakMessage(message))).toBe(false);
  });
});

describe('rotationReviews on a hand-made set', () => {
  const efficiency: EfficiencyFns = { serve: () => null, receive: () => null, attack: () => null, block: () => null };
  const params = createMatchupParams({ referenceCp: 0.6, efficiency });
  const playersB: MatchupPlayers = { b1: { key: 'b1', jersey: '9', name: 'Rossi', role: null } };
  // B serves five winners in a row with b1 (A stuck in P1), A sides out and serves four winners, then loses the serve.
  const rallies = playSet('bbbbbaAAAAB');
  const dataset = {
    profiles: { A: buildTeamProfile(rallies.A, {}, params), B: buildTeamProfile(rallies.B, playersB, params) },
    rallies,
    players: { A: {}, B: playersB },
  };

  it('a run suffered makes the rotation go badly even when its numbers are too few for a label', () => {
    const { rotations, streaksAgainst, streaksFor } = rotationReviews(dataset);
    expect(streaksAgainst.map((streak) => [streak.rotation, streak.serverKey, streak.length])).toEqual([[0, 'b1', 5]]);
    const [p1, p6] = rotations;
    expect(p1.receiving).toMatchObject({ rallies: 6, won: 1 });
    expect(p1.verdict).toBe('badly');
    expect(p1.cons[p1.cons.length - 1]).toEqual({
      key: 'matchup.streak.run', tone: 'con',
      params: { setNumber: 1, setterPosition: 1, serverKey: 'b1', serverJersey: '9', points: 5, ownScoreFrom: 0, opponentScoreFrom: 0, ownScoreTo: 0, opponentScoreTo: 5 },
    });
    expect(p1.warnings.map((message) => message.key)).toEqual(['matchup.retro.rotation.lowData']);
    // The four points A made on its serve in P6 have no named server: the run is known, the sentence is not written.
    expect(streaksFor.map((streak) => [streak.serverRotation, streak.length, streak.serverKey])).toEqual([[1, 4, null]]);
    expect(p6.streaksFor).toHaveLength(1);
    expect(p6.serving).toMatchObject({ rallies: 5, won: 4 });
    expect(p6.pros.filter((message) => message.key === 'matchup.streak.ownRun')).toEqual([]);
  });

  it('reports shorter runs when asked', () => {
    expect(rotationReviews(dataset, { minStreakLength: 6 }).streaksAgainst).toEqual([]);
    expect(rotationReviews(dataset, { minStreakLength: 6 }).rotations[0].streaksAgainst).toEqual([]);
  });
});
