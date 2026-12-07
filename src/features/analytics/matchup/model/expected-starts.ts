// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When the start of the other team is not known, the six starts of the team are judged on average
// over the usual starts of the other team (rankStartsAgainstDistribution). The diagnosis must
// recommend the same start that ranking puts first: this file gives the evaluations of the six
// starts (computed against ONE start of the other team) the set win probability of that ranking,
// so that buildRecommendation compares the starts on the average and not on a single case.
//
// Pure module.

import type { StartEvaluation, StartRanking } from './constraints';

const tenthsOf = (probability: number): number => Math.round(probability * 1000);

/**
 * The evaluations with the set win probability of the ranking (average over the starts of the
 * other team) in place of the one against a single start. `deltaVsBest` and `bestForWinProb` are
 * computed again on the new values. The analysis, the requests and their measures stay those of
 * the single start: they describe the matchup the coach is looking at.
 *
 * `paretoOptimal` is set on every start: it was judged against one start of the other team and
 * says nothing about the average, so it must not break ties here.
 *
 * The same array comes back when the ranking is empty or does not hold every start.
 */
export function evaluationsOnAverage(
  evaluations: readonly StartEvaluation[],
  ranking: readonly StartRanking[] | null | undefined,
): readonly StartEvaluation[] {
  if (!ranking || ranking.length === 0 || evaluations.length === 0) return evaluations;
  const expected = new Map(ranking.map((row) => [row.ra0, row.expected]));
  if (!evaluations.every((evaluation) => Number.isFinite(expected.get(evaluation.ra0)))) return evaluations;
  const best = Math.max(...evaluations.map((evaluation) => tenthsOf(expected.get(evaluation.ra0)!)));
  return evaluations.map((evaluation) => {
    const winProbA = expected.get(evaluation.ra0)!;
    const gap = tenthsOf(winProbA) - best;
    return { ...evaluation, winProbA, deltaVsBest: gap === 0 ? 0 : gap / 10, bestForWinProb: gap === 0, paretoOptimal: true };
  });
}
