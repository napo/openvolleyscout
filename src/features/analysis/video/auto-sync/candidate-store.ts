// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The candidate rally starts found in a match video, kept on this device (never in the match file, a
 * backup or the cloud: they depend on the video file that is here and are found again in a few
 * minutes). A result belongs to the video source it was found in, so every match and every tab that
 * uses the same video shares it. Results saved per match by earlier versions are still read.
 */

const PREFIX = 'openvolleyscout.sceneCandidates.';
const VERSION = 1;

export interface StoredSceneCandidates {
  /** Same video source it was found in (`getVideoSourceKey`). */
  sourceKey: string;
  /** Seconds of the video, in time order. */
  times: number[];
  /** How long the picture stood still before each candidate, in seconds (same order as `times`); absent in results saved by earlier versions. */
  quiet?: number[];
  durationSeconds: number;
  /** Up to where the video was looked at and the candidates can be trusted (the whole video when finished). */
  reliableUntil: number;
  analysedAt: number;
}

const SOURCE_PREFIX = 'openvolleyscout.sceneCandidatesBySource.';

function readStored(key: string, sourceKey: string): StoredSceneCandidates | null {
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as { v?: number } & Partial<StoredSceneCandidates>;
    if (value.v !== VERSION || value.sourceKey !== sourceKey || !Array.isArray(value.times)) return null;
    const times = value.times.filter((entry): entry is number => typeof entry === 'number' && Number.isFinite(entry));
    const quiet = Array.isArray(value.quiet) && value.quiet.length === times.length && value.quiet.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
      ? value.quiet
      : undefined;
    return {
      sourceKey,
      times,
      ...(quiet ? { quiet } : {}),
      durationSeconds: typeof value.durationSeconds === 'number' ? value.durationSeconds : 0,
      reliableUntil: typeof value.reliableUntil === 'number' ? value.reliableUntil : (typeof value.durationSeconds === 'number' ? value.durationSeconds : 0),
      analysedAt: typeof value.analysedAt === 'number' ? value.analysedAt : 0,
    };
  } catch {
    return null;
  }
}

/** The result kept for this video source; failing that, the one an earlier version kept for this match. */
export function loadSceneCandidates(matchId: string, sourceKey: string): StoredSceneCandidates | null {
  if (!sourceKey) return null;
  return readStored(SOURCE_PREFIX + sourceKey, sourceKey) ?? readStored(PREFIX + matchId, sourceKey);
}

export function saveSceneCandidates(stored: StoredSceneCandidates): void {
  try {
    if (typeof window === 'undefined') return;
    const times = stored.times.map((entry) => Math.round(entry * 100) / 100);
    const quiet = stored.quiet?.map((entry) => Math.round(entry * 10) / 10);
    window.localStorage.setItem(SOURCE_PREFIX + stored.sourceKey, JSON.stringify({ v: VERSION, ...stored, times, ...(quiet ? { quiet } : {}) }));
  } catch {
    // Storage unavailable or full: the result lasts until the page is closed.
  }
}

export function clearSceneCandidates(matchId: string, sourceKey: string): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(SOURCE_PREFIX + sourceKey);
    window.localStorage.removeItem(PREFIX + matchId);
  } catch {
    // Nothing to clear.
  }
}
