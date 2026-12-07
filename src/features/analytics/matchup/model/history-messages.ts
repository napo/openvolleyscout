// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Catalogue of the sentences of the "current match" analysis: the sets already completed
// (match-history.ts), the plan of the next set (next-set.ts), the matchup really played and its
// variations (reference-incastro.ts), the serving runs (serving-streaks.ts) and the look back set
// by set (retrospective.ts). The module never writes text: it returns MatchupMessage records
// { key, params, tone } and the UI translates them (locale key "matchupMsg_" + the key without
// "matchup.", dots turned into underscores: see components/matchup-text.ts).
//
// The reader is a coach, not an analyst. Each key carries, in its comment, the plain sentence it
// stands for: a translation must keep that meaning, in short active sentences, as a hypothesis
// ("maybe", "you could have tried") and never as a verdict.
//
// Conventions of the params (the names are those the text helper already knows how to write):
//  - team / firstServe / previousFirstServe: "A" or "B" (the UI puts the name of the team).
//    A is the team of the user, B the opponent.
//  - setNumber / previousSetNumber: the number of a set, 1..5.
//  - start / otherStart / bestStart: the P number 1..6 of a start of team A.
//  - bSetterPosition / setterPosition: the P number 1..6 of a rotation (of B / of the team named).
//  - setterPositions: P numbers joined by commas ("1,6").
//  - winProbability / bestWinProbability / rate / teamRate: how many times out of 100, one decimal.
//  - deltaPoints: a difference in "times out of 100", one decimal, never negative.
//  - rallies: a count of rallies; won: a count of points ("1 point", "6 points"); sets / points / runs: plain whole numbers.
//  - serverKey is the stable player key, serverJersey the shirt number as text (the key when unknown).
//  - ownScore / opponentScore and the xxxFrom / xxxTo pairs: points of A and of B.
//
// Tone: written for team A. "pro" is good news for A, "con" bad news, "info" a plain fact.

import type { MatchupMessage } from './types';

const SET_FACTS = ['setNumber', 'start', 'bSetterPosition', 'firstServe', 'ownScore', 'opponentScore'] as const;
const STREAK_SCORE = ['ownScoreFrom', 'opponentScoreFrom', 'ownScoreTo', 'opponentScoreTo'] as const;
const STREAK_RUN = ['setNumber', 'setterPosition', 'serverKey', 'serverJersey', 'points'] as const;
const ROTATION_SIDE = ['team', 'setterPosition', 'won', 'rallies', 'rate', 'teamRate'] as const;

/** What the analysis rests on, and the matchup really played (prefix "matchup.history."). */
export const MATCHUP_HISTORY_MESSAGES = {
  // "No set of this match is finished yet: the analysis starts after the first set."
  'matchup.history.noCompletedSets': [],
  // "The numbers come from the {{sets}} sets already finished ({{rallies}})."
  'matchup.history.basis': ['sets', 'rallies'],
  // "Little data: the estimate is not very safe (it rests on {{rallies}})."
  'matchup.history.lowData': ['rallies'],
  // "The start of one of the teams in set {{setNumber}} is not known: nothing to compare."
  'matchup.history.reference.unknown': ['setNumber'],
  // "In set {{setNumber}} you started in {{start}} and they in {{bSetterPosition}}; {{firstServe}} served first.
  //  It ended {{ownScore}}-{{opponentScore}}. With the numbers of this match, you win a set like this about
  //  {{winProbability}} times out of 100."
  'matchup.history.reference.played': [...SET_FACTS, 'winProbability'],
  // A different start of A against the same start of B and the same first serve, compared with the one played
  // (otherStart). better (pro): "Starting in {{start}} instead of {{otherStart}} you would win the set about
  // {{deltaPoints}} times more out of 100." worse (con): "... about {{deltaPoints}} times fewer out of 100."
  // same (info): "Starting in {{start}} instead of {{otherStart}} changes little."
  'matchup.history.variation.better': ['start', 'otherStart', 'winProbability', 'deltaPoints'],
  'matchup.history.variation.worse': ['start', 'otherStart', 'winProbability', 'deltaPoints'],
  'matchup.history.variation.same': ['start', 'otherStart', 'winProbability', 'deltaPoints'],
} as const;

/** The plan of the next set (prefix "matchup.nextSet."). */
export const MATCHUP_NEXT_SET_MESSAGES = {
  // "The match is over: there is no next set to prepare."
  'matchup.nextSet.matchOver': [],
  // "Set {{setNumber}}: {{firstServe}} serves first, because {{previousFirstServe}} served first in set {{previousSetNumber}}."
  'matchup.nextSet.firstServe.byRule': ['setNumber', 'firstServe', 'previousSetNumber', 'previousFirstServe'],
  // "Set {{setNumber}} is the deciding set: the first serve is drawn again. Choose who serves first."
  'matchup.nextSet.firstServe.tieBreak': ['setNumber'],
  // "Who serves first in set {{setNumber}} is not known. Choose who serves first."
  'matchup.nextSet.firstServe.unknown': ['setNumber'],
  // "You chose: {{firstServe}} serves first in set {{setNumber}}."
  'matchup.nextSet.firstServe.chosen': ['setNumber', 'firstServe'],
  // The match is over, the plan is only a try-out and names no set:
  // whatIf: "To try the starts, {{firstServe}} serves first here. You can change it."
  // whatIfChoose: "Choose who serves first to try the starts."
  'matchup.nextSet.firstServe.whatIf': ['firstServe'],
  'matchup.nextSet.firstServe.whatIfChoose': [],
  // "Guess: {{team}} starts again in {{bSetterPosition}}, as in set {{setNumber}}."
  'matchup.nextSet.opponent.repeat': ['team', 'bSetterPosition', 'setNumber'],
  // "{{team}} has always started in {{bSetterPosition}} in the {{sets}} sets played."
  'matchup.nextSet.opponent.alwaysSame': ['team', 'bSetterPosition', 'sets'],
  // "Careful: {{team}} has already changed its start in this match ({{setterPositions}}). Do not count on the same start."
  'matchup.nextSet.opponent.changed': ['team', 'setterPositions', 'sets'],
  // "The start of {{team}} is not known: every start is taken as equally likely."
  'matchup.nextSet.opponent.unknown': ['team'],
  // "If they start in {{bSetterPosition}}, your best start is {{start}}: you win the set about {{winProbability}} times out of 100."
  'matchup.nextSet.best': ['start', 'bSetterPosition', 'winProbability'],
  // "Not knowing how they start, your best start is {{start}}: you win the set about {{winProbability}} times out of 100."
  'matchup.nextSet.bestOnAverage': ['start', 'winProbability'],
  // The data behind the best start are thin, in place of the two sentences above (no firm number is given):
  // "Little data ({{rallies}}): for now the starts are worth the same. {{start}} has the highest number, but it is not a safe choice."
  'matchup.nextSet.noClearBest': ['start', 'rallies'],
  // What changes when B starts in bSetterPosition instead:
  //  keeps (info): "If they start in {{bSetterPosition}}, {{start}} is still your best start, or close to it."
  //  changes (info): "If they start in {{bSetterPosition}}, better to start in {{bestStart}} (about {{bestWinProbability}}
  //                  sets won out of 100) than in {{start}} (about {{winProbability}})." Both numbers are against that
  //                  start of B, so the sentence can be read without the table."
  'matchup.nextSet.ifOpponentStarts.keeps': ['bSetterPosition', 'start', 'winProbability'],
  'matchup.nextSet.ifOpponentStarts.changes': ['bSetterPosition', 'start', 'bestStart', 'winProbability', 'bestWinProbability', 'deltaPoints'],
  // "Whatever start they choose, {{start}} stays your best start, or close to it."
  'matchup.nextSet.stable': ['start'],
} as const;

/** Runs of points on the serve of one player (prefix "matchup.streak."). */
export const MATCHUP_STREAK_MESSAGES = {
  // A is stuck in a rotation while a server of B keeps serving (con):
  // "Set {{setNumber}}: stuck in {{setterPosition}} on the serve of {{serverJersey}}: {{points}} points in a row
  //  (from {{ownScoreFrom}}-{{opponentScoreFrom}} to {{ownScoreTo}}-{{opponentScoreTo}})."
  'matchup.streak.run': [...STREAK_RUN, ...STREAK_SCORE],
  // The same, when the score is not recorded.
  'matchup.streak.runNoScore': STREAK_RUN,
  // The same, when the server is not known: "Set {{setNumber}}: stuck in {{setterPosition}} on their serve: {{points}} points in a row."
  'matchup.streak.runUnknownServer': ['setNumber', 'setterPosition', 'points'],
  // A server of A keeps serving (pro): "Set {{setNumber}}: {{points}} points in a row on the serve of {{serverJersey}},
  // with your team in {{setterPosition}}."
  'matchup.streak.ownRun': STREAK_RUN,
  // Proposal of a request (info): "Keep {{serverJersey}} away from the serve when you are in {{setterPositions}}:
  // there he scored {{points}} points in a row." `points` is the longest run, `runs` how many runs he had.
  'matchup.streak.proposal.avoidServer': ['serverKey', 'serverJersey', 'setterPositions', 'points', 'runs'],
} as const;

/** The look back at the sets already played (prefix "matchup.retro."). */
export const MATCHUP_RETRO_MESSAGES = {
  // "No finished set to look back at."
  'matchup.retro.noSets': [],
  // The facts of a set (pro when A won it, con when it lost it, info with no winner):
  // "Set {{setNumber}}: you started in {{start}}, they in {{bSetterPosition}}. {{firstServe}} served first. Result {{ownScore}}-{{opponentScore}}."
  'matchup.retro.set.summary': SET_FACTS,
  // The same when a start or the first serve is not known: "Set {{setNumber}}: result {{ownScore}}-{{opponentScore}}. The starts are not known."
  'matchup.retro.set.summaryUnknown': ['setNumber', 'ownScore', 'opponentScore'],
  // "In set {{setNumber}} you chose to start in {{start}}. Maybe you could have tried {{bestStart}}: with the numbers of
  //  this match you win the set about {{deltaPoints}} times more out of 100."
  //  alternativeWon, when A won the set: "You won set {{setNumber}} starting in {{start}}, they in {{bSetterPosition}}.
  //  {{bestStart}} was a good idea too: ..." Both name the start of B: the comparison holds against that start only.
  'matchup.retro.set.alternative': ['setNumber', 'start', 'bSetterPosition', 'bestStart', 'winProbability', 'bestWinProbability', 'deltaPoints'],
  'matchup.retro.set.alternativeWon': ['setNumber', 'start', 'bSetterPosition', 'bestStart', 'winProbability', 'bestWinProbability', 'deltaPoints'],
  // Notes under the sets, when at least one of them has an idea:
  // basis: "Take them as ideas: the numbers come from {{rallies}} of one match only."
  // conditions: "Each set is compared against the start of the other team and the first serve of that set.
  //  That is why the idea can change from one set to the next."
  'matchup.retro.basis': ['rallies'],
  'matchup.retro.conditions': [],
  // "Set {{setNumber}}: the starts are worth the same. The data do not show a clearly better choice than {{start}}."
  'matchup.retro.set.equivalent': ['setNumber', 'start'],
  // "Set {{setNumber}}: starting in {{start}} was the best choice with the numbers of this match."
  'matchup.retro.set.playedBest': ['setNumber', 'start', 'winProbability'],
  // "Little data: the estimate is not very safe (it rests on {{rallies}})."
  'matchup.retro.set.lowData': ['setNumber', 'rallies'],
  // A rotation of `team` in this match, one side at a time. `won` of `rallies` were won, that is `rate` out of 100;
  // the team wins `teamRate` out of 100 on that side over all its rotations.
  //  receivingWell (pro): "In {{setterPosition}}, when you receive, you won {{won}} of {{rallies}}: more than your usual {{teamRate}} out of 100."
  //  receivingBadly (con), servingWell (pro), servingBadly (con): the same pattern.
  'matchup.retro.rotation.receivingWell': ROTATION_SIDE,
  'matchup.retro.rotation.receivingBadly': ROTATION_SIDE,
  'matchup.retro.rotation.servingWell': ROTATION_SIDE,
  'matchup.retro.rotation.servingBadly': ROTATION_SIDE,
  // "{{setterPosition}}: little data, the estimate is not very safe (it rests on {{rallies}})."
  'matchup.retro.rotation.lowData': ['team', 'setterPosition', 'rallies'],
} as const;

export const MATCHUP_CURRENT_MATCH_MESSAGES = {
  ...MATCHUP_HISTORY_MESSAGES,
  ...MATCHUP_NEXT_SET_MESSAGES,
  ...MATCHUP_STREAK_MESSAGES,
  ...MATCHUP_RETRO_MESSAGES,
} as const;

export type MatchupHistoryMessageKey = keyof typeof MATCHUP_HISTORY_MESSAGES;
export type MatchupNextSetMessageKey = keyof typeof MATCHUP_NEXT_SET_MESSAGES;
export type MatchupStreakMessageKey = keyof typeof MATCHUP_STREAK_MESSAGES;
export type MatchupRetroMessageKey = keyof typeof MATCHUP_RETRO_MESSAGES;
export type CurrentMatchMessageKey = keyof typeof MATCHUP_CURRENT_MATCH_MESSAGES;

/** The key lists, for a test that checks that every sentence has a translation. */
export const MATCHUP_HISTORY_MESSAGE_KEYS = Object.keys(MATCHUP_HISTORY_MESSAGES) as MatchupHistoryMessageKey[];
export const MATCHUP_NEXT_SET_MESSAGE_KEYS = Object.keys(MATCHUP_NEXT_SET_MESSAGES) as MatchupNextSetMessageKey[];
export const MATCHUP_STREAK_MESSAGE_KEYS = Object.keys(MATCHUP_STREAK_MESSAGES) as MatchupStreakMessageKey[];
export const MATCHUP_RETRO_MESSAGE_KEYS = Object.keys(MATCHUP_RETRO_MESSAGES) as MatchupRetroMessageKey[];
export const CURRENT_MATCH_MESSAGE_KEYS = Object.keys(MATCHUP_CURRENT_MATCH_MESSAGES) as CurrentMatchMessageKey[];

/** The params of a key: exactly the names of the catalogue, each a string or a number. */
export type CurrentMatchMessageParams<K extends CurrentMatchMessageKey> = Record<
  (typeof MATCHUP_CURRENT_MATCH_MESSAGES)[K][number],
  string | number
>;

/** Builds a message of the catalogue: the compiler checks the names of the params. */
export function currentMatchMessage<K extends CurrentMatchMessageKey>(
  key: K,
  tone: MatchupMessage['tone'],
  params: CurrentMatchMessageParams<K>,
): MatchupMessage {
  return { key, params, tone };
}

/** The param names of a key of this catalogue, or null when the key belongs to another one. */
export function currentMatchMessageParamNames(key: string): readonly string[] | null {
  return Object.prototype.hasOwnProperty.call(MATCHUP_CURRENT_MATCH_MESSAGES, key)
    ? MATCHUP_CURRENT_MATCH_MESSAGES[key as CurrentMatchMessageKey]
    : null;
}
