// SPDX-License-Identifier: AGPL-3.0-or-later
import { nearestCandidate } from '@src/features/analysis/video/auto-sync/scene-motion';
import { suggestPauseKind, type PauseKind } from '@src/features/analysis/video/auto-sync/pause-kind';

/** A serve already scouted, with where its tap fell in the video. */
export interface ScoutedServe {
  videoSeconds: number;
  code: string;
  setNumber: number;
  rallyNumber: number;
}

/** A time-out or the end of a set already recorded, with the video positions of the entries around it. */
export interface RecordedPause {
  kind: PauseKind;
  /** Video position of the last entry before it (-Infinity when there is none). */
  after: number;
  /** Video position of the first entry after it (null when there is none). */
  before: number | null;
}

export interface DetectedActionEntry {
  /** Where the movement is back to normal after the pause (seconds of the video). */
  seconds: number;
  /** The scouted serve that belongs to this action; absent when it has not been scouted (yet). */
  serve?: ScoutedServe;
  /** How long the picture stood still before this action, in seconds (absent when not known). */
  quietSeconds?: number;
  /** The pause before this action: recorded by the scout (confirmed) or only suggested by how long the picture stood still. */
  pause?: { kind: PauseKind; confirmed: boolean };
}

/**
 * The detected actions with the serve scouted for each and the pause before it. Nothing is stored: the
 * pairing is worked out from the times every time, so correcting or deleting a code can never leave it out
 * of date, and the list of codes stays the only place where codes live.
 */
export function buildDetectedActionList(
  candidates: readonly number[],
  serves: readonly ScoutedServe[],
  quiet: readonly number[] = [],
  recorded: readonly RecordedPause[] = [],
): DetectedActionEntry[] {
  const byCandidate = new Map<number, ScoutedServe>();
  for (const serve of serves) {
    const candidate = nearestCandidate(candidates, serve.videoSeconds);
    if (candidate === null) continue;
    const kept = byCandidate.get(candidate);
    if (!kept || Math.abs(candidate - serve.videoSeconds) < Math.abs(candidate - kept.videoSeconds)) byCandidate.set(candidate, serve);
  }

  // A recorded time-out or end of set belongs to the longest pause between the entries around it.
  const confirmed = new Map<number, PauseKind>();
  for (const pause of recorded) {
    let best = -1;
    candidates.forEach((seconds, index) => {
      if (seconds <= pause.after || (pause.before !== null && seconds > pause.before + 1.5) || confirmed.has(index)) return;
      if (best === -1 || (quiet[index] ?? 0) > (quiet[best] ?? 0)) best = index;
    });
    if (best !== -1) confirmed.set(best, pause.kind);
  }

  return candidates.map((seconds, index) => {
    const kind = confirmed.get(index);
    const suggested = kind ? null : suggestPauseKind(quiet[index]);
    const stood = quiet[index];
    return {
      seconds,
      ...(stood !== undefined && stood >= 0 ? { quietSeconds: stood } : {}),
      serve: byCandidate.get(seconds),
      ...(kind ? { pause: { kind, confirmed: true } } : suggested ? { pause: { kind: suggested, confirmed: false } } : {}),
    };
  });
}
