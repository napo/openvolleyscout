// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The short texts of the first view of the Matchup: the card "why this start" (at most three
// lines), the one-line summaries written in the header of every detail section, and the lines of
// the next-set plan shown above the wheel. Like the rest of the module, nothing here writes text:
// every line is a MatchupMessage { key, params, tone } the UI translates (locale key "matchupMsg_"
// + the key without "matchup.", dots turned into underscores).
//
// The reader is a coach, not an analyst: each key carries the plain sentence it stands for.
//
// Conventions of the params (the names the text helper already knows how to write):
//  - start / otherStart / bestStart: the P number 1..6 of a start of team A.
//  - setterPosition: the P number of a rotation; xxxSetterPositions: P numbers joined by commas.
//  - winProbability / otherWinProbability: how many times out of 100, one decimal.
//  - deltaPoints: a difference in "times out of 100"; only its size is written.
//  - reason: "single" (against the start of B shown on the wheel) or "onAverage" (counting the
//    usual starts of B): the locale can have a "<key>_onAverage" variant.
//  - team: "A" or "B" (the UI writes the name); aName / bName: the names as given.
//  - ownRallies / opponentRallies: counts of rallies; every other number is a plain whole number.
//
// Pure module.

import type { StartEvaluation, StartRanking } from './constraints';
import type { Recommendation, TeamDiagnosis } from './diagnosis';
import type { MatchupAnalysis } from './incastro';
import type { NextSetPlan } from './next-set';
import type { OpponentStartHabits } from './opponent-start-habits';
import type { ReferenceIncastro } from './reference-incastro';
import type { MatchRetrospective } from './retrospective';
import { setterPositionOfRotation } from './types';
import type { MatchupMessage, MatchupPlayers, RotationIndex, TeamId } from './types';

/** The card "why this start" and the plan strip never show more lines than this. */
export const MAX_SUMMARY_LINES = 3;

const START_LINE = ['start', 'winProbability', 'reason'] as const;

/** Every sentence of this file: key -> names of the params. */
export const MATCHUP_SUMMARY_MESSAGES = {
  // --- the card "why this start" -------------------------------------------------------------
  // "Start in {{start}}: you win the set about {{winProbability}} times out of 100." (pro)
  'matchup.summary.start.recommended': START_LINE,
  // The coach is looking at another start than the recommended one (otherStart) (info):
  // "You are looking at {{start}}: you win the set about {{winProbability}} times out of 100.
  //  The suggested start is {{otherStart}} (about {{otherWinProbability}})."
  'matchup.summary.start.chosen': [...START_LINE, 'otherStart', 'otherWinProbability'],
  // The starts are worth the same (too close to each other, or too little data): no start is named
  // as the suggested one, the card only says what the start on the wheel is worth (info):
  // "Starting in {{start}} you win the set about {{winProbability}} times out of 100."
  'matchup.summary.start.equivalent': START_LINE,
  // After the sentence of the diagnosis about thin data, which does not compare the starts (info):
  // "With this data no start is clearly better."
  'matchup.summary.noClearStart': [],
  // The best other start and what changes (info): "Otherwise {{start}}: about {{winProbability}} times out of 100, {{deltaPoints}} fewer."
  'matchup.summary.alternative': ['start', 'winProbability', 'otherStart', 'deltaPoints'],

  // --- one line for the header of each detail section ---------------------------------------
  // "{{aName}}: {{ownRallies}}. {{bName}}: {{opponentRallies}}." The two counts are written with their unit by the text helper ("320 rallies").
  'matchup.section.data': ['aName', 'bName', 'ownRallies', 'opponentRallies'],
  // "Strong points: us {{ownStrengths}}, them {{opponentStrengths}}. Weak points: us {{ownWeaknesses}}, them {{opponentWeaknesses}}."
  'matchup.section.diagnosis': ['ownStrengths', 'ownWeaknesses', 'opponentStrengths', 'opponentWeaknesses'],
  // "Meetings to watch: {{encounters}}." / "No special meeting with these starts."
  'matchup.section.encounters.some': ['encounters'],
  'matchup.section.encounters.none': [],
  // "Active requests: {{active}}. Suggested: {{suggested}}."
  'matchup.section.requests': ['active', 'suggested'],
  // "{{team}} serves first with {{serverJersey}}, from {{setterPosition}}." / the same with no known server.
  'matchup.section.servers.first': ['team', 'serverKey', 'serverJersey', 'setterPosition'],
  'matchup.section.servers.firstUnknown': ['team', 'setterPosition'],
  // The last set played: "Set {{setNumber}}: played {{start}}, maybe better {{bestStart}}." /
  // "... no clearly better start." / "... too little data to say." / "Set {{setNumber}}: the starts are not known." / no set.
  'matchup.section.lastSet.better': ['setNumber', 'start', 'bestStart'],
  'matchup.section.lastSet.same': ['setNumber', 'start'],
  'matchup.section.lastSet.lowData': ['setNumber', 'start'],
  'matchup.section.lastSet.unknown': ['setNumber'],
  'matchup.section.lastSet.none': [],
  // This match rotation by rotation: "Went well in {{wellSetterPositions}}. Went badly in {{badlySetterPositions}}."
  'matchup.section.review.both': ['wellSetterPositions', 'badlySetterPositions'],
  'matchup.section.review.well': ['wellSetterPositions'],
  'matchup.section.review.badly': ['badlySetterPositions'],
  'matchup.section.review.none': [],
  // Set by set: "Sets played: {{sets}}. Sets where another start was maybe better: {{ideas}}." / "... No clearly better start than the ones played."
  'matchup.section.sets.ideas': ['sets', 'ideas'],
  'matchup.section.sets.noIdeas': ['sets'],
  // Points in a row on one serve: "Runs against you: {{against}}. Runs you made: {{made}}. The longest: {{points}} points in a row." / none.
  'matchup.section.streaks.some': ['against', 'made', 'points'],
  'matchup.section.streaks.none': [],
  // The usual starts of the opponent: "{{team}} starts most often in {{setterPositions}} ({{sets}} sets seen)." / no set seen.
  'matchup.section.habits.some': ['team', 'setterPositions', 'sets'],
  'matchup.section.habits.none': ['team'],
  // The six starts against the usual starts of the opponent: "On average the best start is {{start}}: you win the set about {{winProbability}} times out of 100."
  'matchup.section.ranking': ['start', 'winProbability'],
  // The likely lineup of the opponent: "{{team}} starting in {{setterPosition}}: who stands in each position." / not known.
  'matchup.section.opponentLineup.known': ['team', 'setterPosition'],
  'matchup.section.opponentLineup.unknown': ['team'],
} as const;

export type MatchupSummaryMessageKey = keyof typeof MATCHUP_SUMMARY_MESSAGES;

export type MatchupSummaryMessageParams<K extends MatchupSummaryMessageKey> = Record<
  (typeof MATCHUP_SUMMARY_MESSAGES)[K][number],
  string | number
>;

/** Builds a message of this catalogue: the compiler checks the names of the params. */
export function summaryMessage<K extends MatchupSummaryMessageKey>(
  key: K,
  tone: MatchupMessage['tone'],
  params: MatchupSummaryMessageParams<K>,
): MatchupMessage {
  return { key, params, tone };
}

/** The param names of a key of this catalogue, or null when the key belongs to another one. */
export function summaryMessageParamNames(key: string): readonly string[] | null {
  return Object.prototype.hasOwnProperty.call(MATCHUP_SUMMARY_MESSAGES, key)
    ? MATCHUP_SUMMARY_MESSAGES[key as MatchupSummaryMessageKey]
    : null;
}

const percentOf = (ratio: number): number => Math.round(ratio * 1000) / 10;
const positionsOf = (rotations: readonly RotationIndex[]): string => rotations.map(setterPositionOfRotation).join(',');

// ---------------------------------------------------------------------------------------------
// The card "why this start"
// ---------------------------------------------------------------------------------------------

export interface StartSummaryInput {
  /** The recommendation the diagnosis shows (buildRecommendation on the same evaluations). */
  recommendation: Recommendation;
  /** The six starts as the recommendation judged them (on average over the starts of B when its start is not known). */
  evaluations: readonly Pick<StartEvaluation, 'ra0' | 'winProbA'>[];
  /** The start shown on the wheel. */
  shownStart: RotationIndex;
  /** True when the starts are compared on average over the usual starts of B. */
  onAverage?: boolean;
}

export interface StartSummary {
  /** At most MAX_SUMMARY_LINES sentences, in reading order: the start and the chance to win the set, the main reason, the alternative (or "the starts are worth the same"). */
  lines: MatchupMessage[];
  /**
   * The start the card suggests; null with nothing to compare and when the starts are worth the
   * same (`equivalent`): then no start is named and there is no "show the suggested start".
   */
  recommendedStart: RotationIndex | null;
  /** The wheel shows the suggested start. Always false without one. */
  showsRecommended: boolean;
  /**
   * The recommendation is not a safe choice: the best start is closer to the second one than the
   * threshold of the module, or the data behind it is thin (Recommendation.kind 'not_significant').
   */
  equivalent: boolean;
}

/**
 * The summary of the first view: which start, how often it wins the set, the main reason and the
 * best other choice, in at most three short sentences. The reason and the "worth the same"
 * sentence are those of the recommendation, so the card and the diagnosis never disagree.
 *
 * When the recommendation is not significant the card must not say "the suggested start is P5"
 * and, right after, "the starts are worth the same": it says how often the start on the wheel
 * wins the set and that the starts are worth the same, and it suggests no start.
 */
export function buildStartSummary(input: StartSummaryInput): StartSummary {
  const { recommendation, evaluations, shownStart } = input;
  const recommended = recommendation.recommended;
  if (!recommended) return { lines: recommendation.messages.slice(0, 1), recommendedStart: null, showsRecommended: false, equivalent: true };

  const reason = input.onAverage ? 'onAverage' : 'single';
  const equivalent = recommendation.kind !== 'clear';
  const shown = evaluations.find((evaluation) => evaluation.ra0 === shownStart);
  const alternative = recommendation.alternative;
  const doubt = recommendation.messages.find((message) => message.key === 'matchup.diagnosis.notSignificant');
  const lines: MatchupMessage[] = [];

  if (equivalent) {
    const looked = shown ?? recommended;
    lines.push(summaryMessage('matchup.summary.start.equivalent', 'info', {
      start: setterPositionOfRotation(looked.ra0), winProbability: percentOf(looked.winProbA), reason,
    }));
    if (doubt) lines.push(doubt);
    // The sentence about thin data alone says why the estimate is unsafe, not how the starts compare: the card says it.
    if (doubt?.params.reason === 'smallSample') lines.push(summaryMessage('matchup.summary.noClearStart', 'info', {}));
    return { lines: lines.slice(0, MAX_SUMMARY_LINES), recommendedStart: null, showsRecommended: false, equivalent };
  }

  const showsRecommended = recommended.ra0 === shownStart;
  if (showsRecommended || !shown) {
    lines.push(summaryMessage('matchup.summary.start.recommended', 'pro', {
      start: setterPositionOfRotation(recommended.ra0), winProbability: percentOf(recommended.winProbA), reason,
    }));
  } else {
    lines.push(summaryMessage('matchup.summary.start.chosen', 'info', {
      start: setterPositionOfRotation(shown.ra0),
      winProbability: percentOf(shown.winProbA),
      otherStart: setterPositionOfRotation(recommended.ra0),
      otherWinProbability: percentOf(recommended.winProbA),
      reason,
    }));
  }

  // The first reason of a start is always the change in the chance to win the set, already said above.
  const reasonsOfShown = showsRecommended || !shown ? recommended.reasons : alternative && alternative.ra0 === shownStart ? alternative.reasons : [];
  const mainReason = reasonsOfShown.find((message) => message.key !== 'matchup.diagnosis.reason.winProbability' && !message.key.startsWith('matchup.set.'));
  if (mainReason) lines.push(mainReason);

  if (alternative && (showsRecommended || !shown)) {
    lines.push(summaryMessage('matchup.summary.alternative', 'info', {
      start: setterPositionOfRotation(alternative.ra0),
      winProbability: percentOf(alternative.winProbA),
      otherStart: setterPositionOfRotation(recommended.ra0),
      deltaPoints: alternative.deltaPoints,
    }));
  }

  return { lines: lines.slice(0, MAX_SUMMARY_LINES), recommendedStart: recommended.ra0, showsRecommended, equivalent };
}

// ---------------------------------------------------------------------------------------------
// One line for the header of each detail section of the shared panel
// ---------------------------------------------------------------------------------------------

/**
 * The most used attacker of a rotation is listed among the strong points whatever he or she does
 * with the ball: with an efficiency of zero or below it is not a strong point, and it is left out.
 */
export const isRealStrength = (message: MatchupMessage): boolean =>
  message.key !== 'matchup.diagnosis.topAttacker' || !(typeof message.params.efficiency === 'number' && message.params.efficiency <= 0);

export function dataSectionSummary(sample: Record<TeamId, { rallies: number }>, names: Record<TeamId, string>): MatchupMessage {
  return summaryMessage('matchup.section.data', 'info', { aName: names.A, bName: names.B, ownRallies: sample.A.rallies, opponentRallies: sample.B.rallies });
}

export function diagnosisSectionSummary(diagnosis: Record<TeamId, Pick<TeamDiagnosis, 'strengths' | 'weaknesses'>>): MatchupMessage {
  return summaryMessage('matchup.section.diagnosis', 'info', {
    ownStrengths: diagnosis.A.strengths.filter(isRealStrength).length,
    ownWeaknesses: diagnosis.A.weaknesses.length,
    opponentStrengths: diagnosis.B.strengths.filter(isRealStrength).length,
    opponentWeaknesses: diagnosis.B.weaknesses.length,
  });
}

export function encountersSectionSummary(analysis: Pick<MatchupAnalysis, 'keyEncounters'>): MatchupMessage {
  const encounters = analysis.keyEncounters.length;
  return encounters > 0
    ? summaryMessage('matchup.section.encounters.some', 'info', { encounters })
    : summaryMessage('matchup.section.encounters.none', 'info', {});
}

export function requestsSectionSummary(input: {
  /** Requests of the coach in use. */
  active: number;
  /** Suggested requests the coach has neither accepted nor dropped. */
  suggested: number;
}): MatchupMessage {
  return summaryMessage('matchup.section.requests', 'info', { active: input.active, suggested: input.suggested });
}

/** Who serves the first ball of the set. */
export function serversSectionSummary(analysis: Pick<MatchupAnalysis, 'serverTable' | 'aServesFirst'>, players?: Partial<Record<TeamId, MatchupPlayers>>): MatchupMessage {
  const team: TeamId = analysis.aServesFirst ? 'A' : 'B';
  const row = analysis.serverTable[team][0];
  const setterPosition = setterPositionOfRotation(row?.ownRotation ?? 0);
  if (!row?.serverKey) return summaryMessage('matchup.section.servers.firstUnknown', 'info', { team, setterPosition });
  return summaryMessage('matchup.section.servers.first', 'info', {
    team,
    serverKey: row.serverKey,
    serverJersey: players?.[team]?.[row.serverKey]?.jersey ?? row.serverKey,
    setterPosition,
  });
}

// ---------------------------------------------------------------------------------------------
// The Matchup of one match: the plan above the wheel and the headers of its sections
// ---------------------------------------------------------------------------------------------

/** The strip is named after the set (or "after the match"): it only needs the first serve and the start of the opponent. */
const PLAN_STRIP_PREFIXES = ['matchup.nextSet.firstServe.', 'matchup.nextSet.opponent.'];

/**
 * The next-set plan in one or two lines, for the strip above the wheel: who serves first, the
 * guess about the start of the opponent and the warning when it has already changed its start.
 * The sentences are those of the plan itself.
 */
export function planStripMessages(plan: Pick<NextSetPlan, 'messages'>): MatchupMessage[] {
  return plan.messages.filter((message) => PLAN_STRIP_PREFIXES.some((prefix) => message.key.startsWith(prefix))).slice(0, MAX_SUMMARY_LINES);
}

/** The best start of the plan (or what is still to choose), for the header of the next-set section. */
export function nextSetSectionSummary(plan: Pick<NextSetPlan, 'messages'> & { active: Pick<NonNullable<NextSetPlan['active']>, 'messages'> | null }): MatchupMessage | null {
  return plan.active?.messages[0] ?? plan.messages.find((message) => message.key.startsWith('matchup.nextSet.firstServe.')) ?? plan.messages[0] ?? null;
}

export function lastSetSectionSummary(reference: Pick<ReferenceIncastro, 'status' | 'set' | 'played' | 'variations' | 'lowData'>): MatchupMessage {
  const setNumber = reference.set?.setNumber;
  if (setNumber === undefined) return summaryMessage('matchup.section.lastSet.none', 'info', {});
  if (reference.status !== 'ok' || !reference.played) return summaryMessage('matchup.section.lastSet.unknown', 'info', { setNumber });
  const start = setterPositionOfRotation(reference.played.ra0);
  let best: ReferenceIncastro['variations'][number] | null = null;
  for (const variation of reference.variations) {
    if (variation.verdict === 'better' && (best === null || variation.deltaPoints > best.deltaPoints)) best = variation;
  }
  if (best) return summaryMessage('matchup.section.lastSet.better', 'info', { setNumber, start, bestStart: best.setterPosition });
  return summaryMessage(reference.lowData ? 'matchup.section.lastSet.lowData' : 'matchup.section.lastSet.same', 'info', { setNumber, start });
}

export function reviewSectionSummary(review: Pick<MatchRetrospective, 'wentWell' | 'wentBadly'>): MatchupMessage {
  const well = positionsOf(review.wentWell.map((rotation) => rotation.rotation));
  const badly = positionsOf(review.wentBadly.map((rotation) => rotation.rotation));
  if (well && badly) return summaryMessage('matchup.section.review.both', 'info', { wellSetterPositions: well, badlySetterPositions: badly });
  if (well) return summaryMessage('matchup.section.review.well', 'pro', { wellSetterPositions: well });
  if (badly) return summaryMessage('matchup.section.review.badly', 'con', { badlySetterPositions: badly });
  return summaryMessage('matchup.section.review.none', 'info', {});
}

export function setStartsSectionSummary(review: Pick<MatchRetrospective, 'sets'>): MatchupMessage {
  const sets = review.sets.length;
  const ideas = review.sets.filter((entry) => entry.verdict === 'alternative').length;
  return ideas > 0
    ? summaryMessage('matchup.section.sets.ideas', 'info', { sets, ideas })
    : summaryMessage('matchup.section.sets.noIdeas', 'info', { sets });
}

export function streaksSectionSummary(review: Pick<MatchRetrospective, 'streaksAgainst' | 'streaksFor'>): MatchupMessage {
  const against = review.streaksAgainst.length;
  const made = review.streaksFor.length;
  if (against + made === 0) return summaryMessage('matchup.section.streaks.none', 'info', {});
  const points = Math.max(...[...review.streaksAgainst, ...review.streaksFor].map((streak) => streak.length));
  return summaryMessage('matchup.section.streaks.some', 'info', { against, made, points });
}

// ---------------------------------------------------------------------------------------------
// The Matchup of a tactical report: the headers of its sections
// ---------------------------------------------------------------------------------------------

/** The usual starts of the opponent in the kind of set that is prepared (the first set, or a later one). */
export function habitsSectionSummary(habits: Pick<OpponentStartHabits, 'firstSet' | 'laterSets' | 'allSets'>, firstSet: boolean): MatchupMessage {
  const own = firstSet ? habits.firstSet : habits.laterSets;
  const distribution = own.sets > 0 ? own : habits.allSets;
  if (distribution.sets === 0 || distribution.mostFrequent.length === 0) return summaryMessage('matchup.section.habits.none', 'info', { team: 'B' });
  return summaryMessage('matchup.section.habits.some', 'info', { team: 'B', setterPositions: positionsOf(distribution.mostFrequent), sets: distribution.sets });
}

/** The first start of the ranking on average over the usual starts of the opponent; null with an empty ranking. */
export function rankingSectionSummary(ranking: readonly Pick<StartRanking, 'ra0' | 'expected'>[]): MatchupMessage | null {
  const first = ranking[0];
  return first ? summaryMessage('matchup.section.ranking', 'info', { start: setterPositionOfRotation(first.ra0), winProbability: percentOf(first.expected) }) : null;
}

export function opponentLineupSectionSummary(start: RotationIndex, known: boolean): MatchupMessage {
  return known
    ? summaryMessage('matchup.section.opponentLineup.known', 'info', { team: 'B', setterPosition: setterPositionOfRotation(start) })
    : summaryMessage('matchup.section.opponentLineup.unknown', 'info', { team: 'B' });
}
