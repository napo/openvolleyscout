// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The candidate rally starts found in a match video, kept on this device (never in the match file, a
 * backup or the cloud: they depend on the video file that is here and are found again in a few
 * minutes). A stored result is used only for the same video source it was found in.
 */

const PREFIX = 'openvolleyscout.sceneCandidates.';
const VERSION = 1;

export interface StoredSceneCandidates {
  /** Same video source it was found in (`getVideoSourceKey`). */
  sourceKey: string;
  /** Seconds of the video, in time order. */
  times: number[];
  durationSeconds: number;
  /** Up to where the video was looked at and the candidates can be trusted (the whole video when finished). */
  reliableUntil: number;
  analysedAt: number;
}

export function loadSceneCandidates(matchId: string, sourceKey: string): StoredSceneCandidates | null {
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(PREFIX + matchId);
    if (!raw) return null;
    const value = JSON.parse(raw) as { v?: number } & Partial<StoredSceneCandidates>;
    if (value.v !== VERSION || value.sourceKey !== sourceKey || !Array.isArray(value.times)) return null;
    const times = value.times.filter((entry): entry is number => typeof entry === 'number' && Number.isFinite(entry));
    return {
      sourceKey,
      times,
      durationSeconds: typeof value.durationSeconds === 'number' ? value.durationSeconds : 0,
      reliableUntil: typeof value.reliableUntil === 'number' ? value.reliableUntil : (typeof value.durationSeconds === 'number' ? value.durationSeconds : 0),
      analysedAt: typeof value.analysedAt === 'number' ? value.analysedAt : 0,
    };
  } catch {
    return null;
  }
}

export function saveSceneCandidates(matchId: string, stored: StoredSceneCandidates): void {
  try {
    if (typeof window === 'undefined') return;
    const times = stored.times.map((entry) => Math.round(entry * 100) / 100);
    window.localStorage.setItem(PREFIX + matchId, JSON.stringify({ v: VERSION, ...stored, times }));
  } catch {
    // Storage unavailable or full: the result lasts until the page is closed.
  }
}

export function clearSceneCandidates(matchId: string): void {
  try {
    if (typeof window !== 'undefined') window.localStorage.removeItem(PREFIX + matchId);
  } catch {
    // Nothing to clear.
  }
}
