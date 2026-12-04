// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The candidate rally starts found in a match video, kept on this device (never in the match file, a
 * backup or the cloud: they depend on the video file that is here and are found again in a few
 * minutes). A result belongs to the video source it was found in, so every match and every tab that
 * uses the same video shares it. Results saved per match by earlier versions are still read.
 */

import { normalizeCourt, type CourtCorners } from './court';

const PREFIX = 'openvolleyscout.sceneCandidates.';
const VERSION = 1;

export interface StoredSceneCandidates {
  /** Same video source it was found in (`getVideoSourceKey`). */
  sourceKey: string;
  /** Seconds of the video, in time order. */
  times: number[];
  /** How long the picture stood still before each candidate, in seconds (same order as `times`); absent in results saved by earlier versions. */
  quiet?: number[];
  /** How long the court stood empty just before each candidate (time-out, break between sets), -1 for none (same order as `times`); absent when the people on the court were not counted. */
  empty?: number[];
  durationSeconds: number;
  /** The court (see `court.ts`) the search was made with: empty when it looked at the whole picture. */
  courtKey?: string;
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
    const empty = Array.isArray(value.empty) && value.empty.length === times.length && value.empty.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
      ? value.empty
      : undefined;
    return {
      sourceKey,
      times,
      ...(quiet ? { quiet } : {}),
      ...(empty ? { empty } : {}),
      durationSeconds: typeof value.durationSeconds === 'number' ? value.durationSeconds : 0,
      courtKey: typeof value.courtKey === 'string' ? value.courtKey : '',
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
    const empty = stored.empty?.map((entry) => Math.round(entry * 10) / 10);
    window.localStorage.setItem(SOURCE_PREFIX + stored.sourceKey, JSON.stringify({ v: VERSION, ...stored, times, ...(quiet ? { quiet } : {}), ...(empty ? { empty } : {}) }));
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

const COURT_PREFIX = 'openvolleyscout.sceneCourt.';

/** The court drawn for this video (kept on this device, like the result of the search), or null. */
export function loadCourt(sourceKey: string): CourtCorners | null {
  try {
    const raw = typeof window === 'undefined' || !sourceKey ? null : window.localStorage.getItem(COURT_PREFIX + sourceKey);
    return raw ? normalizeCourt(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveCourt(sourceKey: string, court: CourtCorners | null): void {
  try {
    if (typeof window === 'undefined' || !sourceKey) return;
    if (court) window.localStorage.setItem(COURT_PREFIX + sourceKey, JSON.stringify(court.map(([x, y]) => [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000])));
    else window.localStorage.removeItem(COURT_PREFIX + sourceKey);
  } catch {
    // Storage unavailable or full: the court lasts until the page is closed.
  }
}

const DISMISSED_PREFIX = 'openvolleyscout.sceneDismissed.';

/** The detected actions the person removed from the list of this video source. */
export function loadDismissed(sourceKey: string): number[] {
  try {
    const raw = typeof window === 'undefined' || !sourceKey ? null : window.localStorage.getItem(DISMISSED_PREFIX + sourceKey);
    const value = raw ? JSON.parse(raw) as unknown : null;
    return Array.isArray(value) ? value.filter((entry): entry is number => typeof entry === 'number' && Number.isFinite(entry)) : [];
  } catch {
    return [];
  }
}

export function saveDismissed(sourceKey: string, removed: readonly number[]): void {
  try {
    if (typeof window === 'undefined' || !sourceKey) return;
    if (removed.length === 0) window.localStorage.removeItem(DISMISSED_PREFIX + sourceKey);
    else window.localStorage.setItem(DISMISSED_PREFIX + sourceKey, JSON.stringify(removed.map((entry) => Math.round(entry * 100) / 100)));
  } catch {
    // Storage unavailable or full: the removal lasts until the page is closed.
  }
}
