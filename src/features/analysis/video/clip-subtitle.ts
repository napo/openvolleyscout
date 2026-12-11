// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The text written for an action over the video clips and inside the exported file:
 * nothing, the DataVolley code, or a line a person can read:
 * `team - athlete #jersey - skill - evaluation [DataVolley code]`.
 */
export type ClipSubtitleMode = 'none' | 'code' | 'readable';

export const CLIP_SUBTITLE_MODES: readonly ClipSubtitleMode[] = ['none', 'code', 'readable'];

export interface ReadableSubtitleInput {
  teamName: string;
  playerName?: string;
  jerseyNumber?: number | string;
  /** The skill as the app shows it (Serve, Attack...). */
  skillLabel: string;
  /** The evaluation symbol: # + ! - / = */
  evaluation?: string;
  /** The DataVolley code of the touch, written in brackets at the end. */
  code: string;
}

export function readableSubtitle(input: ReadableSubtitleInput): string {
  const person = [
    input.playerName?.trim() || '',
    input.jerseyNumber !== undefined && input.jerseyNumber !== '' ? `#${input.jerseyNumber}` : '',
  ].filter(Boolean).join(' ');
  const line = [input.teamName.trim(), person, input.skillLabel, input.evaluation ?? '']
    .filter(Boolean)
    .join(' - ');
  return input.code ? `${line} [${input.code}]` : line;
}

const MODE_KEY = 'ovs.clipSubtitleMode';
const VIEW_KEY = 'ovs.videoViewSubtitles';

export function readClipSubtitleMode(): ClipSubtitleMode {
  try {
    const value = window.localStorage.getItem(MODE_KEY);
    return CLIP_SUBTITLE_MODES.includes(value as ClipSubtitleMode) ? (value as ClipSubtitleMode) : 'code';
  } catch {
    return 'code';
  }
}

export function saveClipSubtitleMode(mode: ClipSubtitleMode) {
  try { window.localStorage.setItem(MODE_KEY, mode); } catch { /* storage unavailable */ }
}

/** Whether the line is shown over the video while an action plays (off until asked for). */
export function readViewSubtitles(): boolean {
  try { return window.localStorage.getItem(VIEW_KEY) === '1'; } catch { return false; }
}

export function saveViewSubtitles(on: boolean) {
  try { window.localStorage.setItem(VIEW_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ }
}

const INFO_VIEW_KEY = 'ovs.videoViewMatchInfo';
const INFO_EXPORT_KEY = 'ovs.clipMatchInfo';

/** The match line (teams, date, sets and points) in the top-right corner of the video: off until asked for. */
export function readMatchInfoView(): boolean {
  try { return window.localStorage.getItem(INFO_VIEW_KEY) === '1'; } catch { return false; }
}

export function saveMatchInfoView(on: boolean) {
  try { window.localStorage.setItem(INFO_VIEW_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ }
}

/** The same line inside an exported file: off until asked for. */
export function readMatchInfoExport(): boolean {
  try { return window.localStorage.getItem(INFO_EXPORT_KEY) === '1'; } catch { return false; }
}

export function saveMatchInfoExport(on: boolean) {
  try { window.localStorage.setItem(INFO_EXPORT_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ }
}

const BURN_KEY = 'ovs.clipBurnIn';

/** Write the lines onto the picture of an exported video (it is made again) instead of a subtitle track. */
export function readClipBurnIn(): boolean {
  try { return window.localStorage.getItem(BURN_KEY) === '1'; } catch { return false; }
}

export function saveClipBurnIn(on: boolean) {
  try { window.localStorage.setItem(BURN_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ }
}

const SCALE_KEY = 'ovs.subtitleScale';
export const SUBTITLE_SCALE_MIN = 0.6;
export const SUBTITLE_SCALE_MAX = 2.5;

/** The size of the subtitles: 1 is the usual one (5% of the height of the picture), the same on the preview and in the clips. */
export function clampSubtitleScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(SUBTITLE_SCALE_MAX, Math.max(SUBTITLE_SCALE_MIN, value));
}

export function readSubtitleScale(): number {
  try {
    const raw = window.localStorage.getItem(SCALE_KEY);
    return raw === null ? 1 : clampSubtitleScale(Number(raw));
  } catch {
    return 1;
  }
}

export function saveSubtitleScale(scale: number) {
  try { window.localStorage.setItem(SCALE_KEY, String(clampSubtitleScale(scale))); } catch { /* storage unavailable */ }
}
