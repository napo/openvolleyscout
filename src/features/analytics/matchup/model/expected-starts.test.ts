// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { evaluateStarts, rankStartsAgainstDistribution, type RbWeight } from './constraints';
import { buildRecommendation } from './diagnosis';
import { evaluationsOnAverage } from './expected-starts';
import { fixtureParams, fixtureTeam } from './svg/svg-fixtures';

// Alfa serves very well in P1 and receives badly in P4; Beta receives badly in P1, very well in
// P3 and serves best in P5: the best start of Alfa depends on how Beta starts.
const params = fixtureParams();
const A = fixtureTeam({ prefix: 'a', bp: [0.7, 0.4, 0.4, 0.4, 0.4, 0.4], cp: [0.6, 0.6, 0.6, 0.3, 0.6, 0.6] }, params);
const B = fixtureTeam({ prefix: 'b', bp: [0.4, 0.4, 0.7, 0.4, 0.4, 0.4], cp: [0.3, 0.6, 0.6, 0.6, 0.8, 0.6] }, params);
// Beta starts a little more often in P5 (index 2) than in P1 (index 0).
const distribution: RbWeight[] = [{ rb0: 2, weight: 5 }, { rb0: 0, weight: 4 }];
const evaluations = evaluateStarts({ A, B, rb0: 2, aServesFirst: true, constraints: [], params, target: 25 });
const ranking = rankStartsAgainstDistribution({ A, B, rbDistribution: distribution, aServesFirst: true, params, target: 25 });
const recommend = (list: Parameters<typeof buildRecommendation>[0]['evaluations']) => buildRecommendation({ evaluations: list, params, profileA: A, profileB: B });

describe('evaluationsOnAverage', () => {
  const averaged = evaluationsOnAverage(evaluations, ranking);

  it('gives each start the set win probability of the ranking and keeps everything else', () => {
    expect(averaged).toHaveLength(6);
    for (const evaluation of averaged) {
      const row = ranking.find((entry) => entry.ra0 === evaluation.ra0)!;
      const original = evaluations.find((entry) => entry.ra0 === evaluation.ra0)!;
      expect(evaluation.winProbA).toBe(row.expected);
      expect(evaluation.analysis).toBe(original.analysis);
      expect(evaluation.constraints).toBe(original.constraints);
      expect(evaluation.paretoOptimal).toBe(true);
    }
    // The input is not changed.
    expect(evaluations.some((evaluation) => evaluation.winProbA !== averaged.find((entry) => entry.ra0 === evaluation.ra0)!.winProbA)).toBe(true);
  });

  it('computes again the distance from the best start, on the value the coach reads', () => {
    const best = averaged.filter((evaluation) => evaluation.bestForWinProb);
    expect(best.map((evaluation) => evaluation.ra0)).toContain(ranking[0].ra0);
    for (const evaluation of averaged) {
      expect(evaluation.deltaVsBest).toBeLessThanOrEqual(0);
      expect(Object.is(evaluation.deltaVsBest, -0)).toBe(false);
      expect(evaluation.bestForWinProb).toBe(evaluation.deltaVsBest === 0);
      const expected = (Math.round(evaluation.winProbA * 1000) - Math.round(ranking[0].expected * 1000)) / 10;
      expect(evaluation.deltaVsBest).toBeCloseTo(expected, 9);
    }
  });

  it('makes the diagnosis recommend the first start of the ranking, not the best one against a single start', () => {
    const againstOne = recommend(evaluations);
    const onAverage = recommend(averaged);
    expect(againstOne.recommended!.ra0).not.toBe(ranking[0].ra0);
    expect(onAverage.recommended!.ra0).toBe(ranking[0].ra0);
    expect(onAverage.recommended!.winProbA).toBe(ranking[0].expected);
    // The alternative is the second of the ranking, and its distance is the one of the averages.
    expect(onAverage.alternative!.ra0).toBe(ranking[1].ra0);
    const lead = (Math.round(ranking[0].expected * 1000) - Math.round(ranking[1].expected * 1000)) / 10;
    expect(onAverage.alternative!.deltaPoints).toBeCloseTo(lead === 0 ? 0 : -lead, 9);
    const statement = onAverage.messages.find((message) => /recommended|bestByAHair|bestSmallSample/.test(message.key))!;
    expect(statement.params.start).toBe(ranking[0].setterPosition);
  });

  it('gives the evaluations back untouched with no ranking, or with one that does not hold every start', () => {
    expect(evaluationsOnAverage(evaluations, undefined)).toBe(evaluations);
    expect(evaluationsOnAverage(evaluations, null)).toBe(evaluations);
    expect(evaluationsOnAverage(evaluations, [])).toBe(evaluations);
    expect(evaluationsOnAverage(evaluations, ranking.slice(0, 5))).toBe(evaluations);
    expect(evaluationsOnAverage([], ranking)).toEqual([]);
  });
});
