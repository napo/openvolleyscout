// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What a long pause in the picture may be. Between two rallies the picture stands still for a few
 * seconds; a time-out takes about 30 seconds (60 where there are technical time-outs) and the break
 * between two sets about three minutes. These limits are estimates for the part of the pause in which
 * the picture is quiet (people may move during a break), so the result is only a suggestion.
 */
export type PauseKind = 'timeout' | 'setBreak';

const TIMEOUT_MIN_SECONDS = 20;
const TIMEOUT_MAX_SECONDS = 90;
const SET_BREAK_MIN_SECONDS = 100;

/** The kind of pause a stretch of quiet suggests, or null for the usual pause between rallies (or an unknown one). */
export function suggestPauseKind(quietSeconds: number | undefined): PauseKind | null {
  if (quietSeconds === undefined || !Number.isFinite(quietSeconds) || quietSeconds < 0) return null;
  if (quietSeconds >= SET_BREAK_MIN_SECONDS) return 'setBreak';
  if (quietSeconds >= TIMEOUT_MIN_SECONDS && quietSeconds <= TIMEOUT_MAX_SECONDS) return 'timeout';
  return null;
}
