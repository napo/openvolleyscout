// SPDX-License-Identifier: AGPL-3.0-or-later
import { nearestCandidate } from '@src/features/analysis/video/auto-sync/scene-motion';
import { suggestPauseKind, suggestPauseKindFromEmpty, type PauseKind } from '@src/features/analysis/video/auto-sync/pause-kind';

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
  /** How long the court stood empty just before this action (a time-out, a break between sets), in seconds; absent when the people on the court were not counted or the court was not left. */
  emptySeconds?: number;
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
  empty: readonly number[] = [],
): DetectedActionEntry[] {
  // With the people on the court counted, the time the teams were off the court says what a pause was; a result made before that only has how long the picture stood still.
  const counted = empty.length === candidates.length && candidates.length > 0;
  const lengthOf = (index: number) => (counted && (empty[index] ?? -1) >= 0 ? empty[index] : (quiet[index] ?? 0));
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
      if (best === -1 || lengthOf(index) > lengthOf(best)) best = index;
    });
    if (best !== -1) confirmed.set(best, pause.kind);
  }

  return candidates.map((seconds, index) => {
    const kind = confirmed.get(index);
    const suggested = kind ? null : counted ? suggestPauseKindFromEmpty(empty[index]) : suggestPauseKind(quiet[index]);
    const stood = quiet[index];
    const away = counted ? empty[index] : undefined;
    return {
      seconds,
      ...(stood !== undefined && stood >= 0 ? { quietSeconds: stood } : {}),
      ...(away !== undefined && away >= 0 ? { emptySeconds: away } : {}),
      serve: byCandidate.get(seconds),
      ...(kind ? { pause: { kind, confirmed: true } } : suggested ? { pause: { kind: suggested, confirmed: false } } : {}),
    };
  });
}
