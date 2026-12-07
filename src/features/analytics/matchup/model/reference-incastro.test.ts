// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { matchupAnalysisInput } from './dataset';
import { DEFAULT_MIN_DELTA_POINTS } from './diagnosis';
import { historyOf, loadProject, setRecord, STUTTGART_FILE, withCompletedSets } from './history-test-utils';
import { analyzeMatchup, type KeyEncounter } from './incastro';
import { buildCurrentMatchDataset } from './match-history';
import { nextSetPlan } from './next-set';
import { keyEncounterId, MAX_VARIATION_ENCOUNTERS, referenceIncastro } from './reference-incastro';
import { perSetRetrospective } from './retrospective';
import { setterPositionOfRotation } from './types';

const project = loadProject(STUTTGART_FILE);
// Four sets completed, the fifth being played. Stuttgart (home) is A: set 4 was 25-21, A in rotation 2, B in rotation 0, B served first.
const live = buildCurrentMatchDataset({ project: withCompletedSets(project, 4), side: 'home' });
const { dataset, history } = live;
const tenths = (ratio: number) => Math.round(ratio * 1000);

describe('referenceIncastro: nothing to refer to', () => {
  it('with no completed set says that the analysis has not started', () => {
    const reference = referenceIncastro(historyOf(), dataset);
    expect(reference).toMatchObject({ status: 'noCompletedSet', set: null, played: null, evaluations: [], variations: [] });
    expect(reference.messages).toEqual([{ key: 'matchup.history.noCompletedSets', tone: 'info', params: {} }]);
  });

  it('with an unknown start or first serve says that there is nothing to compare', () => {
    for (const set of [setRecord(1, null, 0, 'A'), setRecord(1, 2, null, 'A'), setRecord(1, 2, 0, null)]) {
      const reference = referenceIncastro(historyOf(set), dataset);
      expect(reference).toMatchObject({ status: 'unknownStart', played: null, evaluations: [], variations: [] });
      expect(reference.set).toBe(set);
      expect(reference.messages).toEqual([{ key: 'matchup.history.reference.unknown', tone: 'info', params: { setNumber: 1 } }]);
    }
  });

  it('a set that is not completed cannot be asked for', () => {
    expect(referenceIncastro(history, dataset, { setNumber: 5 }).status).toBe('noCompletedSet');
  });
});

describe('referenceIncastro: the matchup of the last completed set', () => {
  const reference = referenceIncastro(history, dataset);

  it('is the last completed set with its starts, its first serve and its target', () => {
    expect(reference.status).toBe('ok');
    expect(reference.set).toBe(history.sets[3]);
    expect(reference.played).toMatchObject({ ra0: 2, rb0: 0, aServesFirst: false, target: 25 });
  });

  it('is analyzeMatchup on the numbers of the current match', () => {
    const expected = analyzeMatchup(matchupAnalysisInput(dataset, { ra0: 2, rb0: 0, aServesFirst: false, target: 25 }));
    expect(reference.played!.winProbA).toBeCloseTo(expected.winProbA, 12);
    expect(reference.played!.analysis.winProbA).toBe(reference.played!.winProbA);
    expect(reference.played!.analysis.keyEncounters.map(keyEncounterId)).toEqual(expected.keyEncounters.map(keyEncounterId));
    expect(reference.played!.analysis.names).toEqual(dataset.names);
  });

  it('gives the six evaluations for the shared tables and the five other starts in rotation order', () => {
    expect(reference.evaluations.map((evaluation) => evaluation.ra0)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(reference.variations.map((variation) => variation.ra0)).toEqual([0, 1, 3, 4, 5]);
    for (const variation of reference.variations) {
      const evaluation = reference.evaluations[variation.ra0];
      expect(variation.winProbA).toBe(evaluation.winProbA);
      expect(variation.analysis).toBe(evaluation.analysis);
      expect(variation.setterPosition).toBe(setterPositionOfRotation(variation.ra0));
      expect(variation.analysis).toMatchObject({ ra0: variation.ra0, rb0: 0, aServesFirst: false, target: 25 });
    }
  });

  it('measures each variation against the start played, in times out of 100 with one decimal', () => {
    const played = tenths(reference.played!.winProbA);
    for (const variation of reference.variations) {
      expect(Math.round(variation.deltaPoints * 10)).toBe(tenths(variation.winProbA) - played);
      expect(Object.is(variation.deltaPoints, -0)).toBe(false);
      const expected = Math.abs(variation.deltaPoints) < DEFAULT_MIN_DELTA_POINTS ? 'same' : variation.deltaPoints > 0 ? 'better' : 'worse';
      expect(variation.verdict).toBe(expected);
    }
  });

  it('writes one sentence for each variation, with the size of the difference and never its sign', () => {
    for (const variation of reference.variations) {
      expect(variation.message.key).toBe(`matchup.history.variation.${variation.verdict}`);
      expect(variation.message.tone).toBe(variation.verdict === 'better' ? 'pro' : variation.verdict === 'worse' ? 'con' : 'info');
      expect(variation.message.params).toEqual({
        start: variation.setterPosition,
        otherStart: 5,
        winProbability: tenths(variation.winProbA) / 10,
        deltaPoints: Math.abs(variation.deltaPoints),
      });
    }
  });

  it('opens with the facts of the set, then the variations that clearly differ, the best first', () => {
    expect(reference.messages[0]).toEqual({
      key: 'matchup.history.reference.played',
      tone: 'info',
      params: { setNumber: 4, start: 5, bSetterPosition: 1, firstServe: 'B', ownScore: 25, opponentScore: 21, winProbability: tenths(reference.played!.winProbA) / 10 },
    });
    const clear = reference.variations.filter((variation) => variation.verdict !== 'same').sort((a, b) => b.deltaPoints - a.deltaPoints || a.ra0 - b.ra0);
    expect(reference.messages.slice(1)).toEqual(clear.map((variation) => variation.message));
  });

  it('lists the key encounters that appear and those that disappear with each variation', () => {
    const idsOf = (encounters: KeyEncounter[]) => new Set(encounters.filter((encounter) => encounter.n > 0).map(keyEncounterId));
    const playedIds = idsOf(reference.played!.analysis.keyEncounters);
    let listed = 0;
    for (const variation of reference.variations) {
      const ownIds = idsOf(variation.analysis.keyEncounters);
      expect(variation.appearing.length).toBeLessThanOrEqual(MAX_VARIATION_ENCOUNTERS);
      expect(variation.disappearing.length).toBeLessThanOrEqual(MAX_VARIATION_ENCOUNTERS);
      for (const encounter of variation.appearing) {
        expect(encounter.n).toBeGreaterThan(0);
        expect(ownIds.has(keyEncounterId(encounter))).toBe(true);
        expect(playedIds.has(keyEncounterId(encounter))).toBe(false);
      }
      for (const encounter of variation.disappearing) {
        expect(encounter.n).toBeGreaterThan(0);
        expect(playedIds.has(keyEncounterId(encounter))).toBe(true);
        expect(ownIds.has(keyEncounterId(encounter))).toBe(false);
      }
      // Encounters that matter to a team (a tone) come before plain facts.
      const tones = variation.appearing.map((encounter) => encounter.message.tone !== 'info');
      expect(tones).toEqual([...tones].sort((a, b) => Number(b) - Number(a)));
      listed += variation.appearing.length + variation.disappearing.length;
    }
    // Another start moves who serves against whom: something always changes.
    expect(listed).toBeGreaterThan(0);
  });
});

describe('referenceIncastro: options', () => {
  it('a threshold nothing reaches leaves only the sentence of the set', () => {
    const reference = referenceIncastro(history, dataset, { minDeltaPoints: 100 });
    expect(reference.variations.every((variation) => variation.verdict === 'same')).toBe(true);
    expect(reference.messages.map((message) => message.key)).toEqual(['matchup.history.reference.played']);
  });

  it('with no threshold every variation that shows another value is better or worse', () => {
    const reference = referenceIncastro(history, dataset, { minDeltaPoints: 0 });
    for (const variation of reference.variations) {
      expect(variation.verdict).toBe(variation.deltaPoints > 0 ? 'better' : variation.deltaPoints < 0 ? 'worse' : 'same');
    }
    expect(referenceIncastro(history, dataset, { minDeltaPoints: -5 }).variations.map((variation) => variation.verdict))
      .toEqual(reference.variations.map((variation) => variation.verdict));
  });

  it('reads another completed set when asked', () => {
    const reference = referenceIncastro(history, dataset, { setNumber: 2 });
    expect(reference.set?.setNumber).toBe(2);
    expect(reference.played).toMatchObject({ ra0: 2, rb0: 1, aServesFirst: false, target: 25 });
    expect(reference.messages[0].params).toMatchObject({ setNumber: 2, bSetterPosition: 6, ownScore: 22, opponentScore: 25 });
  });

  it('a tie-break is analysed to 15 points', () => {
    const finished = buildCurrentMatchDataset({ project, side: 'away' });
    const reference = referenceIncastro(finished.history, finished.dataset);
    expect(reference.set?.setNumber).toBe(5);
    expect(reference.played).toMatchObject({ ra0: 0, rb0: 2, aServesFirst: true, target: 15 });
    expect(reference.variations.every((variation) => variation.analysis.target === 15)).toBe(true);
  });

  it('with one set completed it still answers', () => {
    const one = buildCurrentMatchDataset({ project: withCompletedSets(project, 1), side: 'home' });
    const reference = referenceIncastro(one.history, one.dataset);
    expect(reference.status).toBe('ok');
    expect(reference.played).toMatchObject({ ra0: 2, rb0: 0, aServesFirst: true });
    expect(reference.variations).toHaveLength(5);
  });

  it('on thin data calls no variation better or worse, as the look back and the plan of the next set do on the same numbers', () => {
    const one = buildCurrentMatchDataset({ project: withCompletedSets(project, 1), side: 'home' });
    const reference = referenceIncastro(one.history, one.dataset);
    // The differences alone would have been called: some reach the threshold.
    expect(reference.variations.some((variation) => Math.abs(variation.deltaPoints) >= DEFAULT_MIN_DELTA_POINTS)).toBe(true);
    expect(reference.lowData).toBe(true);
    expect(reference.variations.every((variation) => variation.verdict === 'same' && variation.message.key === 'matchup.history.variation.same' && variation.message.tone === 'info')).toBe(true);
    expect(reference.messages.map((message) => message.key)).toEqual(['matchup.history.reference.played']);
    expect(reference.warnings).toEqual([{ key: 'matchup.history.lowData', tone: 'info', params: { rallies: one.dataset.sample.A.rallies } }]);
    // The three readings of the same set agree.
    const [set1] = perSetRetrospective(one.history, one.dataset).sets;
    expect(set1).toMatchObject({ verdict: 'equivalent', lowData: true });
    const plan = nextSetPlan(one.history, { dataset: one.dataset }).active!;
    expect(plan.lowData).toBe(true);
    expect(plan.sensitivity.some((row) => row.changesBest)).toBe(false);
    // With the low-data rule switched off the variations are called again.
    const loose = referenceIncastro(one.history, one.dataset, { minRallies: 0 });
    expect(loose.lowData).toBe(false);
    expect(loose.warnings).toEqual([]);
    expect(loose.variations.some((variation) => variation.verdict !== 'same')).toBe(true);
  });

  it('with enough data it has no warning', () => {
    const reference = referenceIncastro(history, dataset);
    expect(reference.lowData).toBe(false);
    expect(reference.warnings).toEqual([]);
  });
});

describe('keyEncounterId', () => {
  const base = { n: 1, visits: 1, message: { key: 'k', params: {}, tone: 'info' } } as unknown as KeyEncounter;
  it('tells the encounters apart by kind, team and who meets whom', () => {
    const attack = { ...base, kind: 'attackerVsBlocker', team: 'A', attackerKey: 'a1', blockerKey: 'b1' } as KeyEncounter;
    const serve = { ...base, kind: 'serverVsRotation', team: 'B', serverKey: 'b1', againstRotation: 3 } as KeyEncounter;
    const setter = { ...base, kind: 'setterFrontVsAttackers', team: 'A' } as KeyEncounter;
    expect(keyEncounterId(attack)).toBe('attack|A|a1|b1');
    expect(keyEncounterId(serve)).toBe('serve|B|b1|3');
    expect(keyEncounterId(setter)).toBe('setterFront|A');
    expect(keyEncounterId({ ...attack, team: 'B' } as KeyEncounter)).not.toBe(keyEncounterId(attack));
  });
});
