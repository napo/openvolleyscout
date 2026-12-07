// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { rankStartsAgainstDistribution } from './constraints';
import { buildRecommendation, DEFAULT_MIN_DELTA_POINTS } from './diagnosis';
import { evaluationsOnAverage } from './expected-starts';
import { setWinProb } from './engine';
import { historyOf, loadProject, setRecord, STUTTGART_FILE, withCompletedSets } from './history-test-utils';
import { analyzeMatchup } from './incastro';
import { buildCurrentMatchDataset, evaluateSetStarts, isThinStart } from './match-history';
import {
  firstServeOfNextSet,
  nextSetNumberOf,
  nextSetPlan,
  opponentStartHypothesis,
  REPEAT_WEIGHT_AFTER_CHANGE,
  REPEAT_WEIGHT_ONE_SET,
  REPEAT_WEIGHT_STEADY,
  USED_STARTS_SHARE,
} from './next-set';
import { ROTATION_INDEXES, type RotationIndex } from './types';

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const weights = (history: Parameters<typeof opponentStartHypothesis>[0]) => opponentStartHypothesis(history).distribution.map((entry) => entry.weight);

describe('first serve of the next set', () => {
  it('sets 2, 3 and 4: the team that did not serve first in the previous set', () => {
    expect(firstServeOfNextSet(historyOf(setRecord(1, 0, 0, 'A')))).toMatchObject({
      byRule: 'B', basis: 'alternation', team: 'B', chosen: null, overridesRule: false, previousSetNumber: 1, previousFirstServe: 'A',
    });
    expect(firstServeOfNextSet(historyOf(setRecord(1, 0, 0, 'A'), setRecord(2, 0, 0, 'B'))).byRule).toBe('A');
    expect(firstServeOfNextSet(historyOf(setRecord(1, 0, 0, 'B'), setRecord(2, 0, 0, 'A'), setRecord(3, 0, 0, 'B'))).byRule).toBe('A');
  });

  it('looks only at the previous set, also when the alternation was not kept before', () => {
    expect(firstServeOfNextSet(historyOf(setRecord(1, 0, 0, 'A'), setRecord(2, 0, 0, 'A'))).byRule).toBe('B');
  });

  it('the tie-break has a new draw: the rule gives no answer and the user decides', () => {
    const history = historyOf(setRecord(1, 0, 0, 'A'), setRecord(2, 0, 0, 'B', [20, 25]), setRecord(3, 0, 0, 'A'), setRecord(4, 0, 0, 'B', [20, 25]));
    expect(nextSetNumberOf(history)).toBe(5);
    expect(firstServeOfNextSet(history)).toMatchObject({ byRule: null, basis: 'tieBreak', team: null, previousFirstServe: 'B' });
    expect(firstServeOfNextSet(history, 'A')).toMatchObject({ byRule: null, basis: 'tieBreak', team: 'A', chosen: 'A', overridesRule: false });
  });

  it('in a best of three the third set is the tie-break', () => {
    const history = { ...historyOf(setRecord(1, 0, 0, 'A'), setRecord(2, 0, 0, 'B', [20, 25])), decidingSetNumber: 3 };
    expect(firstServeOfNextSet(history).basis).toBe('tieBreak');
  });

  it('is unknown before the first set and when the previous first serve is not known', () => {
    expect(firstServeOfNextSet(historyOf())).toMatchObject({ byRule: null, basis: 'unknown', team: null, previousSetNumber: null });
    expect(nextSetNumberOf(historyOf())).toBe(1);
    expect(firstServeOfNextSet(historyOf(setRecord(1, 0, 0, null)))).toMatchObject({ byRule: null, basis: 'unknown', team: null, previousSetNumber: 1 });
  });

  it('the user can overrule the rule', () => {
    const history = historyOf(setRecord(1, 0, 0, 'A'));
    expect(firstServeOfNextSet(history, 'A')).toMatchObject({ byRule: 'B', team: 'A', chosen: 'A', overridesRule: true });
    expect(firstServeOfNextSet(history, 'B')).toMatchObject({ byRule: 'B', team: 'B', chosen: 'B', overridesRule: false });
  });
});

describe('start of the opponent in the next set', () => {
  it('the constants keep the repeat the first guess, less so after a change', () => {
    expect(REPEAT_WEIGHT_STEADY).toBeGreaterThan(REPEAT_WEIGHT_ONE_SET);
    expect(REPEAT_WEIGHT_ONE_SET).toBeGreaterThan(REPEAT_WEIGHT_AFTER_CHANGE);
    expect(REPEAT_WEIGHT_AFTER_CHANGE).toBeGreaterThan(1 / 6);
    expect(USED_STARTS_SHARE).toBeGreaterThan(0);
    expect(USED_STARTS_SHARE).toBeLessThan(1);
  });

  it('with no completed set every start is equally likely', () => {
    const hypothesis = opponentStartHypothesis(historyOf());
    expect(hypothesis).toMatchObject({ repeat: null, repeatSetNumber: null, opponentChangedBefore: false, changes: 0, pairs: 0, samples: 0, starts: [] });
    expect(hypothesis.distribution.map((entry) => entry.rb0)).toEqual([0, 1, 2, 3, 4, 5]);
    hypothesis.distribution.forEach((entry) => expect(entry.weight).toBeCloseTo(1 / 6, 12));
  });

  it('after one set: the repeat of that start, with the rest spread evenly', () => {
    const hypothesis = opponentStartHypothesis(historyOf(setRecord(1, 2, 4, 'A')));
    expect(hypothesis).toMatchObject({ repeat: 4, repeatSetNumber: 1, opponentChangedBefore: false, pairs: 0, samples: 1, repeatWeight: REPEAT_WEIGHT_ONE_SET });
    const rest = (1 - REPEAT_WEIGHT_ONE_SET) / 5;
    hypothesis.distribution.forEach((entry) => expect(entry.weight).toBeCloseTo(entry.rb0 === 4 ? REPEAT_WEIGHT_ONE_SET : rest, 12));
  });

  it('after two or more equal starts the repeat weighs more', () => {
    const history = historyOf(setRecord(1, 2, 4, 'A'), setRecord(2, 2, 4, 'B'), setRecord(3, 2, 4, 'A'));
    const hypothesis = opponentStartHypothesis(history);
    expect(hypothesis).toMatchObject({ repeat: 4, repeatSetNumber: 3, opponentChangedBefore: false, changes: 0, pairs: 2, samples: 3, repeatWeight: REPEAT_WEIGHT_STEADY });
    expect(sum(weights(history))).toBeCloseTo(1, 12);
    expect(weights(history)[0]).toBeCloseTo((1 - REPEAT_WEIGHT_STEADY) / 5, 12);
  });

  it('flags a change between two completed sets and widens the guess', () => {
    const history = historyOf(setRecord(1, 2, 0, 'A'), setRecord(2, 2, 1, 'B'), setRecord(3, 2, 1, 'A'));
    const hypothesis = opponentStartHypothesis(history);
    expect(hypothesis).toMatchObject({ repeat: 1, repeatSetNumber: 3, opponentChangedBefore: true, changes: 1, pairs: 2, repeatWeight: REPEAT_WEIGHT_AFTER_CHANGE });
    const rest = 1 - REPEAT_WEIGHT_AFTER_CHANGE;
    const even = (rest * (1 - USED_STARTS_SHARE)) / 5;
    // P6 (index 1) is the repeat; P1 (index 0) was used before and gets the share of the used starts on top.
    expect(hypothesis.distribution[1].weight).toBeCloseTo(REPEAT_WEIGHT_AFTER_CHANGE, 12);
    expect(hypothesis.distribution[0].weight).toBeCloseTo(even + rest * USED_STARTS_SHARE, 12);
    for (const index of [2, 3, 4, 5]) expect(hypothesis.distribution[index].weight).toBeCloseTo(even, 12);
    expect(sum(weights(history))).toBeCloseTo(1, 12);
    expect(hypothesis.distribution.every((entry) => entry.weight > 0)).toBe(true);
    // Less sure of the repeat than with the same number of equal starts.
    expect(hypothesis.repeatWeight).toBeLessThan(opponentStartHypothesis(historyOf(setRecord(1, 2, 1, 'A'), setRecord(2, 2, 1, 'B'))).repeatWeight);
  });

  it('a change back to the first start is still a change, and the other used starts share their part', () => {
    const history = historyOf(setRecord(1, 2, 0, 'A'), setRecord(2, 2, 1, 'B'), setRecord(3, 2, 3, 'A'), setRecord(4, 2, 0, 'B'));
    const hypothesis = opponentStartHypothesis(history);
    expect(hypothesis).toMatchObject({ repeat: 0, opponentChangedBefore: true, changes: 3, pairs: 3 });
    const rest = 1 - REPEAT_WEIGHT_AFTER_CHANGE;
    const even = (rest * (1 - USED_STARTS_SHARE)) / 5;
    expect(hypothesis.distribution[1].weight).toBeCloseTo(even + (rest * USED_STARTS_SHARE) / 2, 12);
    expect(hypothesis.distribution[3].weight).toBeCloseTo(even + (rest * USED_STARTS_SHARE) / 2, 12);
    expect(hypothesis.distribution[2].weight).toBeCloseTo(even, 12);
    expect(sum(weights(history))).toBeCloseTo(1, 12);
  });

  it('skips sets whose start is unknown, but two different starts around one of them are still a change', () => {
    const history = historyOf(setRecord(1, 2, 0, 'A'), setRecord(2, 2, null, 'B'), setRecord(3, 2, 1, 'A'), setRecord(4, 2, null, 'B'));
    const hypothesis = opponentStartHypothesis(history);
    // No pair of consecutive sets can be compared, yet B started in P1 and then in P6.
    expect(hypothesis).toMatchObject({ repeat: 1, repeatSetNumber: 3, opponentChangedBefore: true, changes: 0, pairs: 0, samples: 2, repeatWeight: REPEAT_WEIGHT_AFTER_CHANGE });
    expect(hypothesis.starts).toEqual([{ setNumber: 1, start: 0 }, { setNumber: 3, start: 1 }]);
    const keys = nextSetPlan(history).messages.map((message) => message.key);
    expect(keys).toContain('matchup.nextSet.opponent.changed');
    expect(keys).not.toContain('matchup.nextSet.opponent.alwaysSame');
  });

  it('the same start around a set with an unknown one is not a change', () => {
    const history = historyOf(setRecord(1, 2, 3, 'A'), setRecord(2, 2, null, 'B'), setRecord(3, 2, 3, 'A'));
    expect(opponentStartHypothesis(history)).toMatchObject({ repeat: 3, opponentChangedBefore: false, repeatWeight: REPEAT_WEIGHT_STEADY });
    expect(nextSetPlan(history).messages.map((message) => message.key)).toContain('matchup.nextSet.opponent.alwaysSame');
  });
});

describe('nextSetPlan on hand-made histories', () => {
  it('gives the number of the set, its target and the first serve by the rule', () => {
    const plan = nextSetPlan(historyOf(setRecord(1, 2, 0, 'A')));
    expect(plan).toMatchObject({ setNumber: 2, tieBreak: false, target: 25, matchOver: false, cases: { A: null, B: null }, active: null });
    expect(plan.firstServe.team).toBe('B');
    expect(plan.messages).toEqual([
      { key: 'matchup.nextSet.firstServe.byRule', tone: 'info', params: { setNumber: 2, firstServe: 'B', previousSetNumber: 1, previousFirstServe: 'A' } },
      { key: 'matchup.nextSet.opponent.repeat', tone: 'info', params: { team: 'B', bSetterPosition: 1, setNumber: 1 } },
    ]);
  });

  it('the tie-break is played to 15 and asks who serves', () => {
    const history = historyOf(setRecord(1, 2, 0, 'A'), setRecord(2, 2, 0, 'B', [20, 25]), setRecord(3, 2, 0, 'A'), setRecord(4, 2, 0, 'B', [20, 25]));
    const plan = nextSetPlan(history);
    expect(plan).toMatchObject({ setNumber: 5, tieBreak: true, target: 15, matchOver: false });
    expect(plan.firstServe.team).toBeNull();
    expect(plan.messages.map((message) => message.key)).toEqual([
      'matchup.nextSet.firstServe.tieBreak', 'matchup.nextSet.opponent.repeat', 'matchup.nextSet.opponent.alwaysSame',
    ]);
    expect(plan.messages[2].params).toEqual({ team: 'B', bSetterPosition: 1, sets: 4 });
    const chosen = nextSetPlan(history, { firstServe: 'B' });
    expect(chosen.firstServe.team).toBe('B');
    expect(chosen.messages[0]).toEqual({ key: 'matchup.nextSet.firstServe.chosen', tone: 'info', params: { setNumber: 5, firstServe: 'B' } });
  });

  it('says when the user chose against the rule, and warns when the opponent has already changed', () => {
    const plan = nextSetPlan(historyOf(setRecord(1, 2, 0, 'A'), setRecord(2, 2, 3, 'B')), { firstServe: 'B' });
    expect(plan.firstServe).toMatchObject({ byRule: 'A', team: 'B', overridesRule: true });
    expect(plan.messages).toEqual([
      { key: 'matchup.nextSet.firstServe.chosen', tone: 'info', params: { setNumber: 3, firstServe: 'B' } },
      { key: 'matchup.nextSet.opponent.repeat', tone: 'info', params: { team: 'B', bSetterPosition: 4, setNumber: 2 } },
      { key: 'matchup.nextSet.opponent.changed', tone: 'con', params: { team: 'B', setterPositions: '1,4', sets: 2 } },
    ]);
  });

  it('before the first set nothing is known', () => {
    const plan = nextSetPlan(historyOf());
    expect(plan).toMatchObject({ setNumber: 1, tieBreak: false, target: 25 });
    expect(plan.messages).toEqual([
      { key: 'matchup.nextSet.firstServe.unknown', tone: 'info', params: { setNumber: 1 } },
      { key: 'matchup.nextSet.opponent.unknown', tone: 'info', params: { team: 'B' } },
    ]);
  });

  it('says that the match is over, and names no set and no rule for the try-out', () => {
    const plan = nextSetPlan(historyOf(setRecord(1, 2, 0, 'A'), setRecord(2, 2, 0, 'B'), setRecord(3, 2, 0, 'A')));
    expect(plan.matchOver).toBe(true);
    expect(plan).toMatchObject({ tieBreak: false, target: 25 });
    // A first serve is in use at once, so the starts can be tried without a click.
    expect(plan.firstServe.team).toBe('B');
    expect(plan.messages.slice(0, 2)).toEqual([
      { key: 'matchup.nextSet.matchOver', tone: 'info', params: {} },
      { key: 'matchup.nextSet.firstServe.whatIf', tone: 'info', params: { firstServe: 'B' } },
    ]);
    const chosen = nextSetPlan(historyOf(setRecord(1, 2, 0, 'A'), setRecord(2, 2, 0, 'B'), setRecord(3, 2, 0, 'A')), { firstServe: 'A' });
    expect(chosen.messages[1]).toEqual({ key: 'matchup.nextSet.firstServe.whatIf', tone: 'info', params: { firstServe: 'A' } });
  });

  it('after a five-set match there is no "set 6, the deciding set": the try-out is a normal set', () => {
    const history = historyOf(
      setRecord(1, 2, 0, 'A'), setRecord(2, 2, 0, 'B', [20, 25]), setRecord(3, 2, 0, 'A'), setRecord(4, 2, 0, 'B', [20, 25]), setRecord(5, 2, 0, 'A', [15, 12]),
    );
    expect(history.matchOver).toBe(true);
    const plan = nextSetPlan(history);
    expect(plan).toMatchObject({ matchOver: true, tieBreak: false, target: 25 });
    expect(plan.firstServe).toMatchObject({ basis: 'alternation', team: 'B' });
    const keys = plan.messages.map((message) => message.key);
    expect(keys.slice(0, 2)).toEqual(['matchup.nextSet.matchOver', 'matchup.nextSet.firstServe.whatIf']);
    for (const key of ['matchup.nextSet.firstServe.tieBreak', 'matchup.nextSet.firstServe.byRule', 'matchup.nextSet.firstServe.chosen', 'matchup.nextSet.firstServe.unknown']) {
      expect(keys).not.toContain(key);
    }
    // No sentence of the plan carries the number of a set that does not exist.
    expect(plan.messages.some((message) => message.params.setNumber === 6)).toBe(false);
    // The match in progress keeps its tie-break.
    expect(firstServeOfNextSet({ ...history, matchOver: false, sets: history.sets.slice(0, 4) }).basis).toBe('tieBreak');
  });

  it('a finished match with an unknown last first serve asks who serves, with no set number', () => {
    const plan = nextSetPlan(historyOf(setRecord(1, 2, 0, 'A'), setRecord(2, 2, 0, 'B'), setRecord(3, 2, 0, null)));
    expect(plan.firstServe.team).toBeNull();
    expect(plan.messages[1]).toEqual({ key: 'matchup.nextSet.firstServe.whatIfChoose', tone: 'info', params: {} });
  });
});

describe('nextSetPlan on a real match in progress (two sets completed, Stuttgart is A)', () => {
  const project = loadProject(STUTTGART_FILE);
  const { dataset, history } = buildCurrentMatchDataset({ project: withCompletedSets(project, 2), side: 'home' });
  const plan = nextSetPlan(history, { dataset });
  const active = plan.active!;
  const m = dataset.params.referenceCp;

  it('set 3: Stuttgart serves first (Schwerin did in set 2) and Schwerin has already changed its start', () => {
    expect(plan).toMatchObject({ setNumber: 3, tieBreak: false, target: 25, matchOver: false });
    expect(plan.firstServe).toMatchObject({ byRule: 'A', team: 'A', basis: 'alternation' });
    expect(plan.opponent).toMatchObject({ repeat: 1, repeatSetNumber: 2, opponentChangedBefore: true, changes: 1, pairs: 1, samples: 2 });
    expect(plan.messages.slice(0, 3).map((message) => message.key)).toEqual([
      'matchup.nextSet.firstServe.byRule', 'matchup.nextSet.opponent.repeat', 'matchup.nextSet.opponent.changed',
    ]);
  });

  it('computes only the case of the first serve in use', () => {
    expect(plan.cases.B).toBeNull();
    expect(plan.cases.A).toBe(active);
    expect(active.aServesFirst).toBe(true);
    expect(active.target).toBe(25);
  });

  it('ranks the starts of A with rankStartsAgainstDistribution on the guess', () => {
    const direct = rankStartsAgainstDistribution({
      A: dataset.profiles.A, B: dataset.profiles.B, rbDistribution: plan.opponent.distribution, aServesFirst: true, params: dataset.params, target: 25, samples: 2,
    });
    expect(active.ranking).toEqual(direct);
    expect(active.bestOnAverage).toBe(direct[0].ra0);
  });

  it('gives, for each start of the opponent, the best start of A and what A gains by switching to it', () => {
    expect(active.sensitivity.map((row) => row.rb0)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(active.sensitivity.reduce((total, row) => total + row.probability, 0)).toBeCloseTo(1, 12);
    for (const row of active.sensitivity) {
      const win = ROTATION_INDEXES.map((ra0) => setWinProb(dataset.profiles.A, dataset.profiles.B, ra0, row.rb0, true, m, 25));
      row.winProbByStart.forEach((value, ra0) => expect(value).toBeCloseTo(win[ra0], 12));
      const top = Math.max(...win.map((value) => Math.round(value * 1000)));
      expect(Math.round(row.bestWinProbA * 1000)).toBe(top);
      expect(row.bestStarts).toEqual(ROTATION_INDEXES.filter((ra0) => Math.round(win[ra0] * 1000) === top));
      expect(row.bestStarts).toContain(row.bestRa0);
      expect(row.baseWinProbA).toBeCloseTo(win[active.baseStart], 12);
      expect(row.gainPoints).toBeCloseTo((top - Math.round(win[active.baseStart] * 1000)) / 10, 9);
      expect(row.gainPoints).toBeGreaterThanOrEqual(0);
      // A clear gain on thin data is not called a change.
      expect(row.changesBest).toBe(row.bestRa0 !== active.baseStart && row.gainPoints >= DEFAULT_MIN_DELTA_POINTS && !row.lowData);
      if (row.lowData) {
        const thin = (ra0: RotationIndex) => isThinStart({ analysis: analyzeMatchup({ A: dataset.profiles.A, B: dataset.profiles.B, ra0, rb0: row.rb0, aServesFirst: true, params: dataset.params, target: 25 }) }, dataset.params.reliability.mediumFrom);
        expect(thin(active.baseStart) || thin(row.bestRa0)).toBe(true);
      }
      expect(row.bestStarts).toContain(row.rankedStarts[0]);
      expect([...row.rankedStarts].sort()).toEqual([0, 1, 2, 3, 4, 5]);
      expect(row.isRepeat).toBe(row.rb0 === 1);
      expect(row.message.key).toBe(row.changesBest ? 'matchup.nextSet.ifOpponentStarts.changes' : 'matchup.nextSet.ifOpponentStarts.keeps');
    }
    expect(active.sensitivity.map((row) => row.setsSeen)).toEqual([1, 1, 0, 0, 0, 0]);
  });

  it('two sets are still thin data for the start it would name: one sentence, with no firm number', () => {
    expect(active.lowData).toBe(true);
    expect(active.baseStart).toBe(active.bestOnAverage);
    expect(active.messages).toEqual([
      { key: 'matchup.nextSet.noClearBest', tone: 'info', params: { start: [1, 6, 5, 4, 3, 2][active.baseStart], rallies: dataset.sample.A.rallies } },
    ]);
    expect(plan.messages.slice(3)).toEqual(active.messages);
  });

  // Three sets completed: Schwerin started P1, P6, P1 and the data are no longer thin.
  const three = buildCurrentMatchDataset({ project: withCompletedSets(project, 3), side: 'home' });
  const plan3 = nextSetPlan(three.history, { dataset: three.dataset });
  const active3 = plan3.active!;
  const lowDataTail = (plan_: typeof active3) => (plan_.lowData
    ? [{ key: 'matchup.history.lowData', tone: 'info', params: { rallies: three.dataset.sample.A.rallies } }]
    : []);

  it('after a change of start it names the best start on average, the one the shared panel recommends', () => {
    expect(plan3.opponent).toMatchObject({ repeat: 0, opponentChangedBefore: true });
    const repeatRow = active3.sensitivity[0];
    expect(active3.bestAgainstRepeat).toBe(repeatRow.rankedStarts[0]);
    // The repeat is not a safe guess: the plan does not lead with the best start against it.
    expect(active3.baseStart).toBe(active3.bestOnAverage);
    expect(active3.baseStart).toBe(active3.ranking[0].ra0);
    expect(active3.messages[0]).toEqual({
      key: 'matchup.nextSet.bestOnAverage', tone: 'info',
      params: { start: [1, 6, 5, 4, 3, 2][active3.baseStart], winProbability: Math.round(active3.ranking[0].expected * 1000) / 10 },
    });
    expect(active3.messages.map((message) => message.key)).not.toContain('matchup.nextSet.best');
    // The shared panel judges the starts on the same ranking and recommends the same start.
    const evaluations = evaluateSetStarts(three.dataset, { rb0: 0, aServesFirst: active3.aServesFirst, target: active3.target });
    const recommendation = buildRecommendation({
      evaluations: evaluationsOnAverage(evaluations, active3.ranking), params: three.dataset.params, profileA: three.dataset.profiles.A, profileB: three.dataset.profiles.B,
    });
    expect(recommendation.recommended?.ra0).toBe(active3.baseStart);
  });

  it('lists a sentence for each start of the opponent that changes the choice, or says that nothing changes', () => {
    // On average every start of the opponent can move the choice, the last one included.
    const changing = active3.sensitivity.filter((row) => row.changesBest);
    expect(changing.length).toBeGreaterThan(0);
    expect(active3.stable).toBe(false);
    expect(active3.messages.slice(1)).toEqual([...changing.map((row) => row.message), ...lowDataTail(active3)]);
    expect(plan3.messages.slice(3)).toEqual(active3.messages);
    for (const row of changing) {
      // A fact to plan with, not bad news; both numbers are against that start of the opponent.
      expect(row.message.tone).toBe('info');
      expect(row.message.params).toMatchObject({
        bSetterPosition: row.setterPosition,
        deltaPoints: row.gainPoints,
        winProbability: Math.round(row.baseWinProbA * 1000) / 10,
        bestWinProbability: Math.round(row.bestWinProbA * 1000) / 10,
      });
      expect(Number(row.message.params.deltaPoints)).toBeGreaterThanOrEqual(DEFAULT_MIN_DELTA_POINTS);
    }
  });

  it('a threshold that nothing reaches makes the plan stable', () => {
    const calm = nextSetPlan(three.history, { dataset: three.dataset, minDeltaPoints: 100 }).active!;
    expect(calm.stable).toBe(true);
    expect(calm.sensitivity.every((row) => !row.changesBest)).toBe(true);
    expect(calm.messages).toEqual([
      expect.objectContaining({ key: 'matchup.nextSet.bestOnAverage' }),
      { key: 'matchup.nextSet.stable', tone: 'info', params: { start: [1, 6, 5, 4, 3, 2][calm.baseStart] } },
    ]);
  });

  it('with the other first serve the numbers are those of the other case', () => {
    const other = nextSetPlan(history, { dataset, firstServe: 'B' });
    expect(other.cases.A).toBeNull();
    expect(other.active!.aServesFirst).toBe(false);
    const row = other.active!.sensitivity[0];
    expect(row.winProbByStart[2]).toBeCloseTo(setWinProb(dataset.profiles.A, dataset.profiles.B, 2, 0, false, m, 25), 12);
  });
});

describe('nextSetPlan before the tie-break and with no data', () => {
  const project = loadProject(STUTTGART_FILE);

  it('fills both cases when the first serve of the tie-break is not decided, to 15 points', () => {
    const { dataset, history } = buildCurrentMatchDataset({ project: withCompletedSets(project, 4), side: 'away' });
    const plan = nextSetPlan(history, { dataset });
    expect(plan).toMatchObject({ setNumber: 5, tieBreak: true, target: 15, active: null });
    expect(plan.cases.A!.aServesFirst).toBe(true);
    expect(plan.cases.B!.aServesFirst).toBe(false);
    expect(plan.cases.A!.target).toBe(15);
    // Stuttgart (here B) always started in P5.
    expect(plan.opponent).toMatchObject({ repeat: 2, opponentChangedBefore: false, repeatWeight: REPEAT_WEIGHT_STEADY });
    const row = plan.cases.B!.sensitivity[2];
    expect(row.winProbByStart[0]).toBeCloseTo(setWinProb(dataset.profiles.A, dataset.profiles.B, 0, 2, false, dataset.params.referenceCp, 15), 12);
    // The sentences of a case are not in the plan until the first serve is chosen.
    expect(plan.messages.map((message) => message.key)).toEqual([
      'matchup.nextSet.firstServe.tieBreak', 'matchup.nextSet.opponent.repeat', 'matchup.nextSet.opponent.alwaysSame',
    ]);
    const chosen = nextSetPlan(history, { dataset, firstServe: 'A' });
    expect(chosen.active).toEqual(plan.cases.A);
    expect(chosen.cases.B).toBeNull();
    // Stuttgart never changed: the plan leads with the best start against the repeat, the first of that row.
    const active = chosen.active!;
    const repeatRow = active.sensitivity[2];
    expect(active.baseStart).toBe(active.bestAgainstRepeat);
    expect(active.baseStart).toBe(repeatRow.rankedStarts[0]);
    expect(repeatRow).toMatchObject({ isRepeat: true, gainPoints: 0, changesBest: false });
    expect(active.messages[0]).toEqual({
      key: 'matchup.nextSet.best', tone: 'info',
      params: { start: [1, 6, 5, 4, 3, 2][active.baseStart], bSetterPosition: 5, winProbability: Math.round(repeatRow.baseWinProbA * 1000) / 10 },
    });
  });

  it('uses the set length of the match format, not a fixed 25 or 15', () => {
    const { dataset, history } = buildCurrentMatchDataset({ project: withCompletedSets(project, 2), side: 'home' });
    const youth = { ...history, setTarget: 21, tieBreakTarget: 11 };
    const plan = nextSetPlan(youth, { dataset });
    expect(plan.target).toBe(21);
    expect(plan.active!.target).toBe(21);
    expect(plan.active!.sensitivity[0].winProbByStart[0]).toBeCloseTo(setWinProb(dataset.profiles.A, dataset.profiles.B, 0, 0, true, dataset.params.referenceCp, 21), 12);
    expect(nextSetPlan({ ...youth, decidingSetNumber: 3 }, { dataset }).target).toBe(11);
  });

  it('after one set only the data are thin: no start of the opponent is said to change the choice, and the plan says so', () => {
    const { dataset, history } = buildCurrentMatchDataset({ project: withCompletedSets(project, 1), side: 'home' });
    const active = nextSetPlan(history, { dataset }).active!;
    expect(active.lowData).toBe(true);
    expect(active.sensitivity.every((row) => !row.changesBest)).toBe(true);
    expect(active.stable).toBe(true);
    // One sentence, with no firm "you win N sets out of 100": the starts are worth the same for now.
    expect(active.messages).toEqual([
      { key: 'matchup.nextSet.noClearBest', tone: 'info', params: { start: [1, 6, 5, 4, 3, 2][active.baseStart], rallies: dataset.sample.A.rallies } },
    ]);
    // Without the low-data rule the same numbers would have named another start.
    expect(active.sensitivity.some((row) => row.lowData)).toBe(true);
  });

  it('with no completed set it still answers: no start of A is better than another', () => {
    const { dataset, history } = buildCurrentMatchDataset({ project: withCompletedSets(project, 0), side: 'home' });
    const plan = nextSetPlan(history, { dataset, firstServe: 'A' });
    expect(plan.setNumber).toBe(1);
    const active = plan.active!;
    expect(active.bestAgainstRepeat).toBeNull();
    expect(active.baseStart).toBe(active.bestOnAverage);
    expect(active.stable).toBe(true);
    expect(active.sensitivity.every((row) => row.gainPoints === 0 && row.bestStarts.length === 6)).toBe(true);
    expect(active.lowData).toBe(true);
    expect(active.messages.map((message) => message.key)).toEqual(['matchup.nextSet.noClearBest']);
    expect(active.baseStart as RotationIndex).toBe(0);
  });
});
