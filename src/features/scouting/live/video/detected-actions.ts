// SPDX-License-Identifier: AGPL-3.0-or-later
import { nearestCandidate } from '@src/features/analysis/video/auto-sync/scene-motion';

/** A serve already scouted, with where its tap fell in the video. */
export interface ScoutedServe {
  videoSeconds: number;
  code: string;
  setNumber: number;
  rallyNumber: number;
}

export interface DetectedActionEntry {
  /** Where the movement is back to normal after the pause (seconds of the video). */
  seconds: number;
  /** The scouted serve that belongs to this action; absent when it has not been scouted (yet). */
  serve?: ScoutedServe;
}

/**
 * The detected actions with the serve scouted for each. Nothing is stored: the pairing is worked out
 * from the times every time, so correcting or deleting a code can never leave it out of date, and the
 * list of codes stays the only place where codes live.
 */
export function buildDetectedActionList(candidates: readonly number[], serves: readonly ScoutedServe[]): DetectedActionEntry[] {
  const byCandidate = new Map<number, ScoutedServe>();
  for (const serve of serves) {
    const candidate = nearestCandidate(candidates, serve.videoSeconds);
    if (candidate === null) continue;
    const kept = byCandidate.get(candidate);
    if (!kept || Math.abs(candidate - serve.videoSeconds) < Math.abs(candidate - kept.videoSeconds)) byCandidate.set(candidate, serve);
  }
  return candidates.map((seconds) => ({ seconds, serve: byCandidate.get(seconds) }));
}
