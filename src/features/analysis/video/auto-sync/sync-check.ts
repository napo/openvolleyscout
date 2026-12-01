// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Checks the synchronization of a match against the actions found in its video: every serve is placed
 * on the video by the sync points, and a serve is "confirmed" when a detected action starts close to
 * that place. A drift of the clock, or a point placed on the wrong action, shows up as a run of serves
 * with nothing detected nearby.
 */
import { nearestCandidate } from './scene-motion';

/** How far a detected action may be from where the sync points put the serve, in seconds. */
export const SYNC_CHECK_TOLERANCE_SECONDS = 3;

export interface SyncCheckResult {
  /** Serves that have a place on the video. */
  checked: number;
  /** Of those, how many have a detected action nearby. */
  confirmed: number;
  /** Positions (in the list given) of the serves with nothing nearby, in order. */
  unconfirmed: number[];
}

export function checkSyncAgainstCandidates(
  serveVideoSeconds: ReadonlyArray<number | null>,
  candidates: readonly number[],
  tolerance = SYNC_CHECK_TOLERANCE_SECONDS,
  /** Serves after this second of the video were not analysed (yet) and are left out. */
  analysedUntil = Number.POSITIVE_INFINITY,
): SyncCheckResult {
  const unconfirmed: number[] = [];
  let checked = 0;
  serveVideoSeconds.forEach((seconds, position) => {
    if (seconds === null || !Number.isFinite(seconds) || seconds > analysedUntil) return;
    checked += 1;
    // A serve is marked about half a second after the movement starts again, so look a bit earlier than later.
    if (nearestCandidate(candidates, seconds, tolerance + 0.5, tolerance - 0.5) === null) unconfirmed.push(position);
  });
  return { checked, confirmed: checked - unconfirmed.length, unconfirmed };
}

/** The first detected action after `seconds` (a little margin so repeated use steps forward), or null. */
export function nextCandidateAfter(candidates: readonly number[], seconds: number, margin = 0.75): number | null {
  return candidates.find((entry) => entry > seconds + margin) ?? null;
}
