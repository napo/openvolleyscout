// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { evaluateStarts } from './constraints';
import { buildRecommendation, buildTeamDiagnosis, type Recommendation } from './diagnosis';
import { buildTeamProfile } from './profile';
import {
  MATCHUP_SUMMARY_MESSAGES, MAX_SUMMARY_LINES, buildStartSummary, dataSectionSummary, diagnosisSectionSummary, encountersSectionSummary,
  habitsSectionSummary, isRealStrength, lastSetSectionSummary, nextSetSectionSummary, opponentLineupSectionSummary, planStripMessages,
  rankingSectionSummary, requestsSectionSummary, reviewSectionSummary, serversSectionSummary, setStartsSectionSummary, streaksSectionSummary,
  summaryMessageParamNames,
} from './summary';
import { fixtureParams, fixturePlayers, fixtureRallies, type FixtureTeamSpec } from './svg/svg-fixtures';
import type { MatchupMessage, RotationIndex } from './types';

// Alfa (A) is strong when it serves in P1 and weak when it receives in P4; Beta (B) is average.
const SPEC_A: FixtureTeamSpec = { prefix: 'a', bp: [0.7, 0.4, 0.4, 0.4, 0.4, 0.4], cp: [0.6, 0.6, 0.6, 0.3, 0.6, 0.6] };
const SPEC_B: FixtureTeamSpec = { prefix: 'b' };
const params = fixtureParams();
const A = buildTeamProfile(fixtureRallies(SPEC_A), fixturePlayers(SPEC_A), params);
const B = buildTeamProfile(fixtureRallies(SPEC_B), fixturePlayers(SPEC_B), params);
const evaluations = evaluateStarts({ A, B, rb0: 0, aServesFirst: true, constraints: [], params, target: 25 });

const message = (key: string, messageParams: MatchupMessage['params'] = {}): MatchupMessage => ({ key, params: messageParams, tone: 'info' });
const keysOf = (messages: readonly MatchupMessage[]): string[] => messages.map((entry) => entry.key);

/** Every message of this file uses exactly the params its catalogue entry names. */
function expectCatalogued(entry: MatchupMessage | null): void {
  expect(entry).not.toBeNull();
  const names = summaryMessageParamNames(entry!.key);
  expect(names, entry!.key).not.toBeNull();
  expect(Object.keys(entry!.params).sort()).toEqual([...names!].sort());
}

describe('buildStartSummary: the card "why this start"', () => {
  it('says the start, the chance to win the set, the main reason and the other choice, in at most three lines', () => {
    // The fixture has two starts closer than the default threshold: a threshold of zero and no minimum of rallies make its best start a clear choice.
    const clear = buildRecommendation({ evaluations, params, profileA: A, profileB: B, significance: { minDeltaPoints: 0, minRallies: 0 } });
    expect(clear.kind).toBe('clear');
    const recommended = clear.recommended!;
    const summary = buildStartSummary({ recommendation: clear, evaluations, shownStart: recommended.ra0 });
    expect(summary.showsRecommended).toBe(true);
    expect(summary.equivalent).toBe(false);
    expect(summary.recommendedStart).toBe(recommended.ra0);
    expect(summary.lines.length).toBeGreaterThanOrEqual(2);
    expect(summary.lines.length).toBeLessThanOrEqual(MAX_SUMMARY_LINES);
    const first = summary.lines[0];
    expect(first.key).toBe('matchup.summary.start.recommended');
    expectCatalogued(first);
    expect(first.params.winProbability).toBe(Math.round(recommended.winProbA * 1000) / 10);
    expect(first.params.reason).toBe('single');
    // The last line is the other choice.
    expect(summary.lines[summary.lines.length - 1].key).toBe('matchup.summary.alternative');
    // The chance to win the set is said once: the reason of the middle line is another one.
    expect(keysOf(summary.lines.slice(1))).not.toContain('matchup.diagnosis.reason.winProbability');
    expect(keysOf(summary.lines)).not.toContain('matchup.diagnosis.notSignificant');
  });

  it('a clear recommendation names the alternative with what changes', () => {
    const clear: Recommendation = {
      kind: 'clear',
      recommended: { ra0: 0, winProbA: 0.512, reasons: [message('matchup.diagnosis.reason.winProbability'), message('matchup.diagnosis.reason.phaseGain')] },
      alternative: { ra0: 2, winProbA: 0.49, deltaPoints: -2.2, reasons: [message('matchup.diagnosis.reason.winProbability'), message('matchup.diagnosis.reason.attackerVsSetter')] },
      messages: [message('matchup.diagnosis.recommended'), message('matchup.diagnosis.alternative')],
    };
    const summary = buildStartSummary({ recommendation: clear, evaluations: [{ ra0: 0, winProbA: 0.512 }, { ra0: 2, winProbA: 0.49 }, { ra0: 4, winProbA: 0.4 }], shownStart: 0, onAverage: true });
    expect(keysOf(summary.lines)).toEqual(['matchup.summary.start.recommended', 'matchup.diagnosis.reason.phaseGain', 'matchup.summary.alternative']);
    expect(summary.lines[0]).toEqual({ key: 'matchup.summary.start.recommended', tone: 'pro', params: { start: 1, winProbability: 51.2, reason: 'onAverage' } });
    expect(summary.lines[2].params).toEqual({ start: 5, winProbability: 49, otherStart: 1, deltaPoints: -2.2 });
    summary.lines.filter((line) => line.key.startsWith('matchup.summary.')).forEach(expectCatalogued);

    // Looking at the alternative: its numbers, the recommended start by name, and what the alternative gains.
    const other = buildStartSummary({ recommendation: clear, evaluations: [{ ra0: 0, winProbA: 0.512 }, { ra0: 2, winProbA: 0.49 }], shownStart: 2 });
    expect(other.showsRecommended).toBe(false);
    expect(keysOf(other.lines)).toEqual(['matchup.summary.start.chosen', 'matchup.diagnosis.reason.attackerVsSetter']);
    expect(other.lines[0].params).toEqual({ start: 5, winProbability: 49, otherStart: 1, otherWinProbability: 51.2, reason: 'single' });
    expectCatalogued(other.lines[0]);

    // Any other start: one line is enough.
    const third = buildStartSummary({ recommendation: clear, evaluations: [{ ra0: 0, winProbA: 0.512 }, { ra0: 4, winProbA: 0.4 }], shownStart: 4 });
    expect(keysOf(third.lines)).toEqual(['matchup.summary.start.chosen']);
  });

  it('when the starts are worth the same it names no suggested start, whichever start is looked at', () => {
    const doubt = message('matchup.diagnosis.notSignificant', { reason: 'smallDifference' });
    const close: Recommendation = {
      kind: 'not_significant',
      recommended: { ra0: 2, winProbA: 0.96, reasons: [message('matchup.diagnosis.reason.winProbability'), message('matchup.diagnosis.reason.phaseGain')] },
      alternative: { ra0: 3, winProbA: 0.958, deltaPoints: -0.2, reasons: [message('matchup.diagnosis.reason.winProbability'), message('matchup.diagnosis.reason.attackerVsSetter')] },
      messages: [doubt, message('matchup.diagnosis.bestByAHair')],
    };
    const six = [{ ra0: 2, winProbA: 0.96 }, { ra0: 3, winProbA: 0.958 }, { ra0: 0, winProbA: 0.94 }] as const;

    // The case of the owner: looking at P1 (about 94), the best is P5 (about 96) by a hair.
    const other = buildStartSummary({ recommendation: close, evaluations: six, shownStart: 0 });
    expect(keysOf(other.lines)).toEqual(['matchup.summary.start.equivalent', 'matchup.diagnosis.notSignificant']);
    expect(other.lines[0]).toEqual({ key: 'matchup.summary.start.equivalent', tone: 'info', params: { start: 1, winProbability: 94, reason: 'single' } });
    expect(other.lines[1]).toBe(doubt);
    expectCatalogued(other.lines[0]);
    // No start is suggested: nothing for a "show the suggested start" button, and no other start in any line.
    expect(other.equivalent).toBe(true);
    expect(other.recommendedStart).toBeNull();
    expect(other.showsRecommended).toBe(false);
    for (const line of other.lines) expect(Object.keys(line.params)).not.toContain('otherStart');

    // Looking at the start with the highest number: the same two sentences, with its own number.
    const best = buildStartSummary({ recommendation: close, evaluations: six, shownStart: 2, onAverage: true });
    expect(keysOf(best.lines)).toEqual(['matchup.summary.start.equivalent', 'matchup.diagnosis.notSignificant']);
    expect(best.lines[0].params).toEqual({ start: 5, winProbability: 96, reason: 'onAverage' });
    expect(best.recommendedStart).toBeNull();
    expect(best.showsRecommended).toBe(false);

    // Thin data is treated the same way: the sentence of the diagnosis says why.
    const thinDoubt = message('matchup.diagnosis.notSignificant', { reason: 'smallSample' });
    const thin: Recommendation = { ...close, alternative: { ...close.alternative!, winProbA: 0.9, deltaPoints: -6 }, messages: [thinDoubt, message('matchup.diagnosis.bestSmallSample')] };
    const thinSummary = buildStartSummary({ recommendation: thin, evaluations: six, shownStart: 3 });
    // That sentence does not compare the starts: the card adds that none is clearly better.
    expect(keysOf(thinSummary.lines)).toEqual(['matchup.summary.start.equivalent', 'matchup.diagnosis.notSignificant', 'matchup.summary.noClearStart']);
    expect(thinSummary.lines[1]).toBe(thinDoubt);
    expect(thinSummary.lines[2]).toEqual({ key: 'matchup.summary.noClearStart', tone: 'info', params: {} });
    expectCatalogued(thinSummary.lines[2]);
    expect(thinSummary.lines.length).toBeLessThanOrEqual(MAX_SUMMARY_LINES);
    expect(thinSummary.recommendedStart).toBeNull();
    // The other reasons already say it: no extra line.
    for (const reason of ['smallDifference', 'both']) {
      const said = buildStartSummary({ recommendation: { ...close, messages: [message('matchup.diagnosis.notSignificant', { reason })] }, evaluations: six, shownStart: 3 });
      expect(keysOf(said.lines)).not.toContain('matchup.summary.noClearStart');
    }
  });

  it('the boundary is the threshold of the recommendation: a lead equal to it is a clear choice, a smaller one is not', () => {
    // Lead of the best start over the second one, in times out of 100 to one decimal, as the recommendation reads it.
    const tenths = [...evaluations].map((evaluation) => Math.round(evaluation.winProbA * 1000)).sort((a, b) => b - a);
    const lead = (tenths[0] - tenths[1]) / 10;
    expect(lead).toBeGreaterThan(0);
    const best = [...evaluations].sort((a, b) => b.winProbA - a.winProbA)[0];
    const another = evaluations.find((evaluation) => evaluation.ra0 !== best.ra0)!;
    const summaryWith = (minDeltaPoints: number, shownStart: RotationIndex) => buildStartSummary({
      recommendation: buildRecommendation({ evaluations, params, profileA: A, profileB: B, significance: { minDeltaPoints, minRallies: 0 } }),
      evaluations,
      shownStart,
    });

    // Exactly at the threshold: the start is suggested, and from another start the card offers to go back to it.
    const at = summaryWith(lead, another.ra0);
    expect(at.equivalent).toBe(false);
    expect(at.recommendedStart).toBe(best.ra0);
    expect(at.showsRecommended).toBe(false);
    expect(at.lines[0].key).toBe('matchup.summary.start.chosen');
    expect(summaryWith(lead, best.ra0).lines[0].key).toBe('matchup.summary.start.recommended');

    // One tenth below the threshold: the starts are worth the same, no start is suggested.
    const below = summaryWith(lead + 0.1, another.ra0);
    expect(below.equivalent).toBe(true);
    expect(below.recommendedStart).toBeNull();
    expect(keysOf(below.lines)).toEqual(['matchup.summary.start.equivalent', 'matchup.diagnosis.notSignificant']);
    expect(below.lines[0].params.winProbability).toBe(Math.round(another.winProbA * 1000) / 10);
    expect(summaryWith(lead + 0.1, best.ra0).recommendedStart).toBeNull();
  });

  it('with nothing to compare it only says so', () => {
    const none = buildRecommendation({ evaluations: [], params, profileA: A, profileB: B });
    const summary = buildStartSummary({ recommendation: none, evaluations: [], shownStart: 0 });
    expect(summary.recommendedStart).toBeNull();
    expect(summary.equivalent).toBe(true);
    expect(keysOf(summary.lines)).toEqual(['matchup.diagnosis.notSignificant']);
  });
});

describe('one line for the header of each detail section', () => {
  const analysis = evaluations[0].analysis;

  it('the sections of the shared panel', () => {
    const data = dataSectionSummary({ A: { rallies: 120 }, B: { rallies: 96 } }, { A: 'Alfa', B: 'Beta' });
    expect(data.params).toEqual({ aName: 'Alfa', bName: 'Beta', ownRallies: 120, opponentRallies: 96 });

    const diagnosis = { A: buildTeamDiagnosis('A', A, params), B: buildTeamDiagnosis('B', B, params) };
    const strengths = diagnosisSectionSummary(diagnosis);
    expect(strengths.params.ownStrengths).toBe(diagnosis.A.strengths.filter(isRealStrength).length);
    expect(strengths.params.opponentWeaknesses).toBe(diagnosis.B.weaknesses.length);

    expect(encountersSectionSummary(analysis).params).toEqual({ encounters: analysis.keyEncounters.length });
    expect(encountersSectionSummary({ keyEncounters: [] }).key).toBe('matchup.section.encounters.none');
    expect(requestsSectionSummary({ active: 1, suggested: 3 }).params).toEqual({ active: 1, suggested: 3 });

    // Alfa serves first from its start: the first server is the one of that rotation.
    const servers = serversSectionSummary(analysis, { A: A.players, B: B.players });
    expect(servers.params.team).toBe('A');
    expect(servers.params.setterPosition).toBe(1);
    expect(servers.key).toBe(analysis.serverTable.A[0].serverKey ? 'matchup.section.servers.first' : 'matchup.section.servers.firstUnknown');
    const otherServe = evaluateStarts({ A, B, rb0: 2, aServesFirst: false, constraints: [], params, target: 25 })[0].analysis;
    expect(serversSectionSummary(otherServe).params).toMatchObject({ team: 'B', setterPosition: 5 });

    [data, strengths, encountersSectionSummary(analysis), requestsSectionSummary({ active: 0, suggested: 0 }), servers].forEach(expectCatalogued);
  });

  it('a top attacker who does not score is not counted as a strong point', () => {
    expect(isRealStrength(message('matchup.diagnosis.topAttacker', { efficiency: 0 }))).toBe(false);
    expect(isRealStrength(message('matchup.diagnosis.topAttacker', { efficiency: 12.5 }))).toBe(true);
    expect(isRealStrength(message('matchup.diagnosis.teamCpAbove'))).toBe(true);
  });

  it('the plan of the next set: who serves first and how the other team is expected to start', () => {
    const plan = {
      active: { messages: [message('matchup.nextSet.best', { start: 1 })] },
      messages: [
        message('matchup.nextSet.matchOver'),
        message('matchup.nextSet.firstServe.byRule'),
        message('matchup.nextSet.opponent.repeat'),
        message('matchup.nextSet.opponent.changed'),
        message('matchup.nextSet.best'),
        message('matchup.nextSet.ifOpponentStarts.changes'),
      ],
    };
    expect(keysOf(planStripMessages(plan))).toEqual(['matchup.nextSet.firstServe.byRule', 'matchup.nextSet.opponent.repeat', 'matchup.nextSet.opponent.changed']);
    expect(nextSetSectionSummary(plan)?.key).toBe('matchup.nextSet.best');
    // With the first serve still to choose, the header of the section says so.
    expect(nextSetSectionSummary({ active: null, messages: [message('matchup.nextSet.firstServe.tieBreak'), message('matchup.nextSet.opponent.repeat')] })?.key)
      .toBe('matchup.nextSet.firstServe.tieBreak');
    expect(nextSetSectionSummary({ active: null, messages: [] })).toBeNull();
  });

  it('the last set played: the start played and, as a hypothesis, the best other start', () => {
    const set = { setNumber: 3 } as never;
    const played = { ra0: 2 as RotationIndex } as never;
    const variation = (setterPosition: number, verdict: 'better' | 'worse' | 'same', deltaPoints: number) => ({ setterPosition, verdict, deltaPoints }) as never;
    const better = lastSetSectionSummary({ status: 'ok', set, played, lowData: false, variations: [variation(6, 'better', 2), variation(1, 'better', 4.5), variation(4, 'worse', -3)] });
    expect(better).toEqual({ key: 'matchup.section.lastSet.better', tone: 'info', params: { setNumber: 3, start: 5, bestStart: 1 } });
    expect(lastSetSectionSummary({ status: 'ok', set, played, lowData: false, variations: [variation(4, 'worse', -3), variation(6, 'same', 0.2)] }).key).toBe('matchup.section.lastSet.same');
    expect(lastSetSectionSummary({ status: 'ok', set, played, lowData: true, variations: [variation(6, 'same', 3)] }).key).toBe('matchup.section.lastSet.lowData');
    expect(lastSetSectionSummary({ status: 'unknownStart', set, played: null, lowData: false, variations: [] }).params).toEqual({ setNumber: 3 });
    expect(lastSetSectionSummary({ status: 'noCompletedSet', set: null, played: null, lowData: false, variations: [] }).key).toBe('matchup.section.lastSet.none');
    expectCatalogued(better);
  });

  it('the look back: rotations, sets and points in a row', () => {
    const rotation = (index: number) => ({ rotation: index }) as never;
    expect(reviewSectionSummary({ wentWell: [rotation(3), rotation(1)], wentBadly: [rotation(2)] }).params).toEqual({ wellSetterPositions: '4,6', badlySetterPositions: '5' });
    expect(reviewSectionSummary({ wentWell: [rotation(0)], wentBadly: [] })).toMatchObject({ key: 'matchup.section.review.well', tone: 'pro' });
    expect(reviewSectionSummary({ wentWell: [], wentBadly: [rotation(5)] })).toMatchObject({ key: 'matchup.section.review.badly', tone: 'con', params: { badlySetterPositions: '2' } });
    expect(reviewSectionSummary({ wentWell: [], wentBadly: [] }).key).toBe('matchup.section.review.none');

    const set = (verdict: string) => ({ verdict }) as never;
    expect(setStartsSectionSummary({ sets: [set('alternative'), set('playedBest'), set('alternative')] }).params).toEqual({ sets: 3, ideas: 2 });
    expect(setStartsSectionSummary({ sets: [set('equivalent')] })).toMatchObject({ key: 'matchup.section.sets.noIdeas', params: { sets: 1 } });

    const streak = (length: number) => ({ length }) as never;
    expect(streaksSectionSummary({ streaksAgainst: [streak(5), streak(4)], streaksFor: [streak(6)] }).params).toEqual({ against: 2, made: 1, points: 6 });
    expect(streaksSectionSummary({ streaksAgainst: [], streaksFor: [] }).key).toBe('matchup.section.streaks.none');
  });

  it('the sections of a tactical report: usual starts, ranking on average, likely lineup', () => {
    const distribution = (sets: number, mostFrequent: RotationIndex[]) => ({ sets, mostFrequent, counts: [], weights: [] });
    const habits = { firstSet: distribution(4, [0]), laterSets: distribution(9, [2, 5]), allSets: distribution(13, [0]) };
    expect(habitsSectionSummary(habits, true).params).toEqual({ team: 'B', setterPositions: '1', sets: 4 });
    expect(habitsSectionSummary(habits, false).params).toEqual({ team: 'B', setterPositions: '5,2', sets: 9 });
    // No later set seen: every set together is what is known.
    expect(habitsSectionSummary({ ...habits, laterSets: distribution(0, []) }, false).params.sets).toBe(13);
    expect(habitsSectionSummary({ firstSet: distribution(0, []), laterSets: distribution(0, []), allSets: distribution(0, []) }, true).key).toBe('matchup.section.habits.none');

    expect(rankingSectionSummary([{ ra0: 4, expected: 0.4871 }, { ra0: 0, expected: 0.45 }])?.params).toEqual({ start: 3, winProbability: 48.7 });
    expect(rankingSectionSummary([])).toBeNull();
    expect(opponentLineupSectionSummary(1, true).params).toEqual({ team: 'B', setterPosition: 6 });
    expect(opponentLineupSectionSummary(1, false).key).toBe('matchup.section.opponentLineup.unknown');
  });

  it('every key of the catalogue has its list of params', () => {
    for (const key of Object.keys(MATCHUP_SUMMARY_MESSAGES)) expect(summaryMessageParamNames(key)).not.toBeNull();
    expect(summaryMessageParamNames('matchup.phase.cp.above')).toBeNull();
  });
});
