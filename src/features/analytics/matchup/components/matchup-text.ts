// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Turns the structured sentences of the matchup module ({ key, params, tone }) into text in the
// user's language. Pure: it only needs a translate function and a locale, so it also works
// outside React (a PDF page, a test).
//
// Every module key has one locale key: "matchup.phase.cp.above" -> "matchupMsg_phase_cp_above".
// The sentence uses the names of the params of the catalogue; before they are put in the text
// each param is made readable by its NAME:
//  - a setter position or a start (3) becomes the rotation label of the app ("P3");
//  - a list of setter positions ("3,6", param "setterPositions" or "xxxSetterPositions") becomes "P3, P6";
//  - a team ("A" / "B") becomes the name of the team;
//  - a shirt number becomes "#9 Surname" when the athlete is known;
//  - a count of rallies, serves, receptions, attacks or points won becomes the number with its
//    unit ("19 rallies", "1 point"), so the sentence never shows a bare number;
//  - a rate, an efficiency or a win probability becomes a whole number (the sentence says of what);
//  - a difference becomes its size as a whole number ("less than 1" under one).
// The reader is a coach, not an analyst: no decimals inside sentences.
//
// Variants: "<key>_<reason>" is used when the message has a `reason` param and that text exists;
// "<key>_zero" when its `n` is 0 and that text exists.

import { ROLE_GROUP_NAME_KEYS, ROLE_GROUP_SHORT_KEYS } from '@src/components/player-role/player-role';
import type { TranslationKey } from '@src/i18n';
import { rotationLabel as appRotationLabel } from '@src/i18n/rotation-label';
import { setterPositionOfRotation } from '../model/types';
import type { MatchupMessage, MatchupPlayers, RoleGroup, RotationIndex, TeamId } from '../model/types';

export type MatchupTranslate = (key: TranslationKey, params?: Record<string, string | number>) => string;

export interface MatchupTextContext {
  /** Names of the two teams, for the params that only say "A" or "B". */
  names?: { A: string; B: string };
  /** The athletes of the two teams, to write the surname beside the shirt number. */
  players?: { A?: MatchupPlayers; B?: MatchupPlayers };
}

export type MatchupCountUnit = 'rallies' | 'serves' | 'receptions' | 'attacks' | 'sets' | 'matches' | 'points';

export interface MatchupText {
  /** The sentence of a message of the module, in the user's language. */
  text(message: MatchupMessage): string;
  /** A number with the decimal separator of the user's language ("72,5" in Italian). */
  formatNumber(value: number, decimals?: number): string;
  /** Short label of a role (S, OH, ...); empty when the role is unknown. */
  roleLabel(role: RoleGroup | null | undefined): string;
  /** Full name of a role; empty when the role is unknown. */
  roleName(role: RoleGroup | null | undefined): string;
  /** The label of a rotation from its setter position 1..6 ("P4"). */
  rotationLabel(setterPosition: number): string;
  /** The label of a rotation from its index in rotation order (0 = P1, 1 = P6 ...). */
  rotationOf(rotation: RotationIndex): string;
  /** "#9 Surname", or "#9" when the name is unknown. */
  playerLabel(team: TeamId, playerKey: string | null | undefined): string;
  /** A count with its unit: "1 rally", "19 rallies". */
  count(unit: MatchupCountUnit, value: number): string;
  /** The name of a team. */
  teamName(team: TeamId): string;
  t: MatchupTranslate;
}

/** The locale key of a module message key: dots become underscores, "matchup." becomes "matchupMsg_". */
export function matchupMessageLocaleKey(messageKey: string): string {
  return `matchupMsg_${messageKey.replace(/^matchup\./, '').replace(/\./g, '_')}`;
}

/** A number in the user's language. -0 is written as 0. */
export function formatMatchupNumber(value: number, decimals: number, locale: string): string {
  if (!Number.isFinite(value)) return '-';
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  try {
    return safe.toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: false });
  } catch {
    return safe.toFixed(decimals);
  }
}

const UNIT_KEYS: Record<MatchupCountUnit, { one: TranslationKey; other: TranslationKey }> = {
  rallies: { one: 'matchupUnitRallies_one', other: 'matchupUnitRallies_other' },
  serves: { one: 'matchupUnitServes_one', other: 'matchupUnitServes_other' },
  receptions: { one: 'matchupUnitReceptions_one', other: 'matchupUnitReceptions_other' },
  attacks: { one: 'matchupUnitAttacks_one', other: 'matchupUnitAttacks_other' },
  sets: { one: 'matchupUnitSets_one', other: 'matchupUnitSets_other' },
  matches: { one: 'matchupUnitMatches_one', other: 'matchupUnitMatches_other' },
  points: { one: 'matchupUnitPoints_one', other: 'matchupUnitPoints_other' },
};

/** Params that count rallies. */
const RALLY_COUNT_PARAMS = new Set([
  'n', 'otherN', 'bestN', 'gap', 'rallies', 'minRallies',
  'positiveRallies', 'negativeRallies', 'otherPositiveRallies', 'otherNegativeRallies',
  'ownRallies', 'opponentRallies',
]);
// `won` counts the points won out of a number of rallies: "1 point", "6 points".
const UNIT_OF_PARAM: Record<string, MatchupCountUnit> = { serves: 'serves', receptions: 'receptions', attacks: 'attacks', won: 'points' };
/** Whole numbers written as they are. */
const PLAIN_NUMBER_PARAMS = new Set([
  'phases', 'lowPhases', 'positivePhases', 'negativePhases', 'otherPositivePhases', 'otherNegativePhases',
  'starts', 'rank', 'target', 'priority',
  // The current match: set numbers, scores and counts of points in a row, sets and runs.
  'setNumber', 'previousSetNumber', 'sets', 'points', 'runs',
  'ownScore', 'opponentScore', 'ownScoreFrom', 'opponentScoreFrom', 'ownScoreTo', 'opponentScoreTo',
]);
/** Differences: only their size is written, the sentence says "more" or "fewer". */
const DIFFERENCE_PARAMS = new Set(['delta', 'deltaPoints', 'spreadPoints', 'thresholdPoints']);
const START_PARAMS = new Set(['start', 'otherStart', 'bestStart', 'worstStart']);
const RAW_PARAMS = new Set(['constraintId', 'reason']);

const isSetterPositionParam = (name: string): boolean => name === 'setterPosition' || name.endsWith('SetterPosition') || START_PARAMS.has(name);
const isNetPositionParam = (name: string): boolean => name === 'netPosition' || name.endsWith('NetPosition');
const isRole = (value: unknown): value is RoleGroup => typeof value === 'string' && Object.prototype.hasOwnProperty.call(ROLE_GROUP_NAME_KEYS, value);

/** Builds the text helper for a translate function and a locale. */
export function createMatchupText(t: MatchupTranslate, locale: string, context: MatchupTextContext = {}): MatchupText {
  const names = context.names ?? { A: 'A', B: 'B' };
  const players = context.players ?? {};

  const formatNumber = (value: number, decimals = 1): string => formatMatchupNumber(value, decimals, locale);
  const rotationLabel = (setterPosition: number): string => appRotationLabel(t, setterPosition);
  const rotationOf = (rotation: RotationIndex): string => rotationLabel(setterPositionOfRotation(rotation));
  const teamName = (team: TeamId): string => names[team];
  const roleLabel = (role: RoleGroup | null | undefined): string => (role ? t(ROLE_GROUP_SHORT_KEYS[role]) : '');
  const roleName = (role: RoleGroup | null | undefined): string => (role ? t(ROLE_GROUP_NAME_KEYS[role]) : '');

  const count = (unit: MatchupCountUnit, value: number): string => {
    const whole = Math.round(Math.abs(value));
    return t(whole === 1 ? UNIT_KEYS[unit].one : UNIT_KEYS[unit].other, { count: formatNumber(whole, 0) });
  };

  const jerseyText = (jersey: string, name: string | undefined): string => {
    const shirt = jersey.startsWith('#') ? jersey : `#${jersey}`;
    return name ? `${shirt} ${name}` : shirt;
  };

  const playerLabel = (team: TeamId, playerKey: string | null | undefined): string => {
    if (!playerKey) return '';
    const player = players[team]?.[playerKey];
    return player ? jerseyText(player.jersey, player.name) : jerseyText(playerKey, undefined);
  };

  /** The athlete of a "xxxJersey" param: the one with that key AND that shirt number, in either team. */
  const jerseyParam = (jersey: string, key: unknown): string => {
    if (typeof key === 'string') {
      for (const team of ['A', 'B'] as const) {
        const player = players[team]?.[key];
        if (player && player.jersey === jersey) return jerseyText(jersey, player.name);
      }
    }
    return jerseyText(jersey, undefined);
  };

  const rotationList = (value: string): string =>
    value.split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
      const position = Number(part);
      return Number.isFinite(position) ? rotationLabel(position) : part;
    }).join(', ');

  const difference = (value: number): string => {
    const size = Math.abs(value);
    return size < 1 ? t('matchupTextLessThanOne') : formatNumber(size, 0);
  };

  const readable = (name: string, value: string | number, params: MatchupMessage['params']): string | number => {
    if (name.endsWith('Name') || name.endsWith('Key') || RAW_PARAMS.has(name)) return value;
    if (name === 'team' || name === 'firstServe' || name === 'previousFirstServe') return value === 'A' || value === 'B' ? names[value] : value;
    if (name === 'side') return value === 'bp' ? t('matchupSideServing') : t('matchupSideReceiving');
    if (name.endsWith('Role')) return isRole(value) ? roleName(value) : value;
    if (name.endsWith('Jersey')) return jerseyParam(String(value), params[`${name.slice(0, -'Jersey'.length)}Key`]);
    if (name === 'setterPositions' || name.endsWith('SetterPositions')) return rotationList(String(value));
    // "rotations" is a list of setter positions ("4,3") in the sentences about a request, and a plain count in a proposal.
    if (name === 'rotations') return typeof value === 'string' ? rotationList(value) : formatNumber(value, 0);
    if (typeof value !== 'number') return value;
    if (isSetterPositionParam(name)) return rotationLabel(value);
    if (isNetPositionParam(name) || PLAIN_NUMBER_PARAMS.has(name)) return formatNumber(value, 0);
    if (RALLY_COUNT_PARAMS.has(name)) return count('rallies', value);
    if (UNIT_OF_PARAM[name]) return count(UNIT_OF_PARAM[name], value);
    if (DIFFERENCE_PARAMS.has(name)) return difference(value);
    // Everything else is a rate, an efficiency, a success value or a win probability, 0..100.
    return formatNumber(value, 0);
  };

  const exists = (key: string): boolean => t(key as TranslationKey) !== key;

  const text = (message: MatchupMessage): string => {
    const base = matchupMessageLocaleKey(message.key);
    const candidates: string[] = [];
    if (typeof message.params.reason === 'string') candidates.push(`${base}_${message.params.reason}`);
    if (message.params.n === 0) candidates.push(`${base}_zero`);
    const key = candidates.find(exists) ?? base;
    const params: Record<string, string | number> = {};
    for (const [name, value] of Object.entries(message.params)) params[name] = readable(name, value, message.params);
    return t(key as TranslationKey, params);
  };

  return { text, formatNumber, roleLabel, roleName, rotationLabel, rotationOf, playerLabel, count, teamName, t };
}
