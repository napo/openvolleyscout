// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Catalogue of the sentences the matchup analysis (incastro.ts) can produce. The module never
// writes text: it returns MatchupMessage records { key, params, tone } and the UI translates
// them. Every key is listed here with the exact names of its params, so a translator (and a
// test) can be exhaustive.
//
// Conventions of the params:
//  - aName / bName: the names of the two teams as given to analyzeMatchup (default "A" / "B").
//  - aSetterPosition / bSetterPosition: the setter position 1..6 of the rotation (the P number).
//  - every rate, success value and efficiency is a number 0..100 with one decimal (efficiencies
//    that subtract errors can be negative); the UI adds the unit and the locale formatting.
//  - xxxKey is the stable player key, xxxJersey the shirt number as text (the key when unknown).
//  - side is "cp" (receiving, side-out) or "bp" (serving, break point).
//  - roles are RoleGroup values (setter, outside, opposite, middle, libero).
//  - net positions are 4, 3 or 2: the place at the net AFTER the exchange, not the rotation one.
//
// All phase sentences are written from the point of view of team A: tone "pro" is good for A,
// "con" is bad for A, "info" is a neutral fact.

import type { MatchupMessage } from './types';

const LEVEL_PARAMS = ['aName', 'bName', 'aSetterPosition', 'bSetterPosition', 'success', 'baseline', 'delta'] as const;
const OWN_ROTATION_PARAMS = ['aName', 'aSetterPosition', 'side', 'rate', 'teamRate', 'rallies'] as const;
const OPPONENT_ROTATION_PARAMS = ['bName', 'bSetterPosition', 'side', 'rate', 'teamRate', 'rallies'] as const;
const OWN_RECEPTION_PARAMS = ['aName', 'aSetterPosition', 'efficiency', 'teamEfficiency', 'receptions'] as const;
const OPPONENT_RECEPTION_PARAMS = ['bName', 'bSetterPosition', 'efficiency', 'teamEfficiency', 'receptions'] as const;
const SERVER_PARAMS = ['aName', 'bName', 'serverKey', 'serverJersey', 'aSetterPosition', 'bSetterPosition'] as const;
const OWN_SERVE_PARAMS = ['aName', 'aSetterPosition', 'serverKey', 'serverJersey', 'efficiency', 'teamEfficiency', 'serves'] as const;
const OPPONENT_SERVE_PARAMS = ['bName', 'bSetterPosition', 'serverKey', 'serverJersey', 'efficiency', 'teamEfficiency', 'serves'] as const;
const SERVE_DUEL_PARAMS = [
  'aName', 'bName', 'aSetterPosition', 'bSetterPosition', 'serverKey', 'serverJersey',
  'serverEfficiency', 'teamServeEfficiency', 'serves', 'receptionEfficiency', 'teamReceptionEfficiency', 'receptions',
] as const;
const TOP_VS_BLOCKER_PARAMS = [
  'aName', 'bName', 'attackerKey', 'attackerJersey', 'efficiency', 'share', 'attacks', 'netPosition',
  'blockerKey', 'blockerJersey', 'blockerRole', 'blockerNetPosition',
] as const;
const TOP_PARAMS = ['aName', 'bName', 'attackerKey', 'attackerJersey', 'efficiency', 'share', 'attacks'] as const;
const SETTER_PARAMS = ['aName', 'bName', 'aSetterPosition', 'bSetterPosition'] as const;

/** Sentences of one phase (prefix "matchup.phase."): key -> names of the params. */
export const MATCHUP_PHASE_MESSAGES = {
  // A receives. Success value of A against the baseline m*100: above (pro), below (con), within the threshold (info).
  'matchup.phase.cp.above': LEVEL_PARAMS,
  'matchup.phase.cp.below': LEVEL_PARAMS,
  'matchup.phase.cp.level': LEVEL_PARAMS,
  // A serves. Success value of A against the baseline (1-m)*100.
  'matchup.phase.bp.above': LEVEL_PARAMS,
  'matchup.phase.bp.below': LEVEL_PARAMS,
  'matchup.phase.bp.level': LEVEL_PARAMS,
  // The rotation of A is one of its strong (pro) or weak (con) ones on the side it plays in the phase (label of the profile).
  'matchup.phase.ownRotation.strong': OWN_ROTATION_PARAMS,
  'matchup.phase.ownRotation.weak': OWN_ROTATION_PARAMS,
  // The rotation of B is one of its strong (con) or weak (pro) ones on the side it plays in the phase.
  'matchup.phase.opponentRotation.strong': OPPONENT_ROTATION_PARAMS,
  'matchup.phase.opponentRotation.weak': OPPONENT_ROTATION_PARAMS,
  // A receives: reception efficiency of A in the rotation against its own average, good (pro) or weak (con).
  'matchup.phase.reception.ownGood': OWN_RECEPTION_PARAMS,
  'matchup.phase.reception.ownWeak': OWN_RECEPTION_PARAMS,
  // A serves: reception efficiency of B in the rotation against its own average, good (con) or weak (pro).
  'matchup.phase.reception.opponentGood': OPPONENT_RECEPTION_PARAMS,
  'matchup.phase.reception.opponentWeak': OPPONENT_RECEPTION_PARAMS,
  // Who serves against whom (info): the server of A against the rotation of B, or the server of B against the rotation of A.
  'matchup.phase.server.own': SERVER_PARAMS,
  'matchup.phase.server.opponent': SERVER_PARAMS,
  // Serve efficiency of the named server against the average of his team: A's server strong (pro) / weak (con).
  'matchup.phase.serve.ownStrong': OWN_SERVE_PARAMS,
  'matchup.phase.serve.ownWeak': OWN_SERVE_PARAMS,
  // B's server strong (con) / weak (pro).
  'matchup.phase.serve.opponentStrong': OPPONENT_SERVE_PARAMS,
  'matchup.phase.serve.opponentWeak': OPPONENT_SERVE_PARAMS,
  // Server against the reception he meets. These replace the single serve and reception sentences when both hold:
  //  ownEdge (pro): a strong server of A meets a weak reception rotation of B;
  //  ownHandicap (con): a weak server of A meets a good reception rotation of B;
  //  opponentEdge (con): a strong server of B meets a weak reception rotation of A;
  //  opponentHandicap (pro): a weak server of B meets a good reception rotation of A.
  'matchup.phase.serveDuel.ownEdge': SERVE_DUEL_PARAMS,
  'matchup.phase.serveDuel.ownHandicap': SERVE_DUEL_PARAMS,
  'matchup.phase.serveDuel.opponentEdge': SERVE_DUEL_PARAMS,
  'matchup.phase.serveDuel.opponentHandicap': SERVE_DUEL_PARAMS,
  // Strong point of A in the rotation (best attacker, share of the balls):
  //  vsBlocker: he is at the net and faces a known blocker of B (pro when that blocker is the setter, info otherwise);
  //  backRow: he is in the back row in this rotation and attacks from the second line (info);
  //  unmatched: his place or the blocker in front of him is not known (info).
  'matchup.phase.attack.ownTop.vsBlocker': TOP_VS_BLOCKER_PARAMS,
  'matchup.phase.attack.ownTop.backRow': TOP_PARAMS,
  'matchup.phase.attack.ownTop.unmatched': TOP_PARAMS,
  // Strong point of B against the block of A (con when the blocker of A in front of him is the setter, info otherwise).
  'matchup.phase.attack.opponentTop.vsBlocker': TOP_VS_BLOCKER_PARAMS,
  'matchup.phase.attack.opponentTop.backRow': TOP_PARAMS,
  'matchup.phase.attack.opponentTop.unmatched': TOP_PARAMS,
  // Setter in the front row:
  //  ownFront (con): A's setter is at the net, B has three attackers at the net;
  //  opponentFront (pro): B's setter is at the net, A has three attackers at the net;
  //  bothFront (info): both setters are at the net.
  'matchup.phase.setter.ownFront': SETTER_PARAMS,
  'matchup.phase.setter.opponentFront': SETTER_PARAMS,
  'matchup.phase.setter.bothFront': SETTER_PARAMS,
} as const;

/** Sentences about the whole set (prefix "matchup.set."): key -> names of the params. */
export const MATCHUP_SET_MESSAGES = {
  // Probability that A wins the set from this start. firstServe is "A" or "B". Tone: pro / con when it is
  // farther from 50 than the outcome threshold, info otherwise.
  'matchup.set.winProbability': ['aName', 'bName', 'winProbability', 'aSetterPosition', 'bSetterPosition', 'firstServe', 'target'],
  // Expected number of rallies of the set (rallies is a whole number).
  'matchup.set.expectedRallies': ['rallies', 'target'],
  // Some of the 12 phases rest on few rallies: lowPhases of them, covering ralliesShare (0..100) of the expected rallies.
  'matchup.set.lowReliability': ['lowPhases', 'phases', 'ralliesShare'],
} as const;

/**
 * Sentences of the key encounters (prefix "matchup.encounter."): key -> names of the params.
 * `team` is "A" or "B" and `n` is the expected number of rallies (a whole number).
 */
export const MATCHUP_ENCOUNTER_MESSAGES = {
  // A player of `team` attacks in front of a blocker of the other team in n rallies. Tone: pro when A's attacker
  // faces B's setter, con when B's attacker faces A's setter, info otherwise.
  'matchup.encounter.attackerVsBlocker': [
    'aName', 'bName', 'team', 'attackerKey', 'attackerJersey', 'blockerKey', 'blockerJersey', 'blockerRole',
    'attackerNetPosition', 'blockerNetPosition', 'n',
  ],
  // The server of `team` (rotation ownSetterPosition) serves n times against the rotation againstSetterPosition (info).
  'matchup.encounter.serverVsRotation': [
    'aName', 'bName', 'team', 'serverKey', 'serverJersey', 'ownSetterPosition', 'againstSetterPosition', 'n',
  ],
  // The setter of `team` is in the front row against three attackers at the net, in `phases` of the 12 phases and
  // n rallies. Tone: con when the team is A, pro when it is B.
  'matchup.encounter.setterFrontVsAttackers': ['aName', 'bName', 'team', 'phases', 'n'],
} as const;

export const MATCHUP_ANALYSIS_MESSAGES = {
  ...MATCHUP_PHASE_MESSAGES,
  ...MATCHUP_SET_MESSAGES,
  ...MATCHUP_ENCOUNTER_MESSAGES,
} as const;

export type MatchupPhaseMessageKey = keyof typeof MATCHUP_PHASE_MESSAGES;
export type MatchupSetMessageKey = keyof typeof MATCHUP_SET_MESSAGES;
export type MatchupEncounterMessageKey = keyof typeof MATCHUP_ENCOUNTER_MESSAGES;
export type MatchupAnalysisMessageKey = keyof typeof MATCHUP_ANALYSIS_MESSAGES;

/** The params of a key: exactly the names of the catalogue, each a string or a number. */
export type MatchupMessageParams<K extends MatchupAnalysisMessageKey> = Record<
  (typeof MATCHUP_ANALYSIS_MESSAGES)[K][number],
  string | number
>;

/** Builds a message of the catalogue: the compiler checks the names of the params. */
export function matchupMessage<K extends MatchupAnalysisMessageKey>(
  key: K,
  tone: MatchupMessage['tone'],
  params: MatchupMessageParams<K>,
): MatchupMessage {
  return { key, params, tone };
}

/** The param names of a key, or null when the key is not one of the analysis (other files of the module have their own). */
export function matchupMessageParamNames(key: string): readonly string[] | null {
  return Object.prototype.hasOwnProperty.call(MATCHUP_ANALYSIS_MESSAGES, key)
    ? MATCHUP_ANALYSIS_MESSAGES[key as MatchupAnalysisMessageKey]
    : null;
}
