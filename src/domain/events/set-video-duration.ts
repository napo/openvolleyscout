// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MatchEvent } from './types';

/** A set shorter than this on the video is not a real measurement (a lone tap, a test). */
const MIN_VIDEO_SET_MILLIS = 60_000;

/**
 * How long a set lasted on the video: from the first to the last position of the video recorded
 * in it (touches and points). A match scouted with the video open is often scouted with pauses
 * (phone calls, replays), so the clock times of the entries say how long the scouting took, not
 * how long the set was. Null when the set has no usable video positions.
 */
export function getSetVideoDurationMillis(events: readonly MatchEvent[], setNumber: number): number | null {
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  const see = (seconds: number | undefined) => {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return;
    first = Math.min(first, seconds);
    last = Math.max(last, seconds);
  };
  for (const event of events) {
    if (event.type === 'touch_recorded' && event.touch.setNumber === setNumber) see(event.touch.videoTimeSeconds);
    else if (event.type === 'point_awarded' && event.setNumber === setNumber) see(event.videoTimeSeconds);
  }
  if (!Number.isFinite(first) || !Number.isFinite(last)) return null;
  const millis = (last - first) * 1000;
  return millis >= MIN_VIDEO_SET_MILLIS ? millis : null;
}
