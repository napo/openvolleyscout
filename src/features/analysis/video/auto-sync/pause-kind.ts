// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What a long pause in the picture may be. Between two rallies the picture stands still for a few
 * seconds. A time-out lasts 30 seconds, with 10 to 15 seconds of margin around it. The break between two
 * sets lasts three minutes, and a margin of 15 to 20 seconds is allowed around that. The start of a set
 * is not a pause of its own: it is the first thing seen when the court is empty, at the end of that break.
 * Other stops (an injury, a minute of silence, a card, a warning) last as long as they last and are not
 * recognised: they only show as a pause with its length.
 * The limits are for the part of the pause in which the picture is quiet (people may move during a
 * break), so the result is only a suggestion.
 */
export type PauseKind = 'timeout' | 'setBreak';

const TIMEOUT_SECONDS = 30;
const TIMEOUT_MARGIN_BEFORE = 10;
const TIMEOUT_MARGIN_AFTER = 15;
const SET_BREAK_SECONDS = 180;
const SET_BREAK_MARGIN_BEFORE = 15;
const SET_BREAK_MARGIN_AFTER = 20;

/** The kind of pause a stretch of quiet suggests, or null for the usual pause between rallies (or one that is not recognised). */
export function suggestPauseKind(quietSeconds: number | undefined): PauseKind | null {
  if (quietSeconds === undefined || !Number.isFinite(quietSeconds) || quietSeconds < 0) return null;
  if (quietSeconds >= SET_BREAK_SECONDS - SET_BREAK_MARGIN_BEFORE && quietSeconds <= SET_BREAK_SECONDS + SET_BREAK_MARGIN_AFTER) return 'setBreak';
  if (quietSeconds >= TIMEOUT_SECONDS - TIMEOUT_MARGIN_BEFORE && quietSeconds <= TIMEOUT_SECONDS + TIMEOUT_MARGIN_AFTER) return 'timeout';
  return null;
}
