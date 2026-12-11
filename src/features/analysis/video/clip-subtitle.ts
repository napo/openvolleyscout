// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The text written for an action over the video clips and inside the exported file:
 * nothing, the DataVolley code, or a line a person can read:
 * `team - athlete #jersey - skill - evaluation [other codes]`.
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
  /** The DataVolley code of the touch, where the other codes come from. */
  code: string;
}

/**
 * What follows the skill and the evaluation in a DataVolley code: the type of the skill and the
 * zones, combination and the rest. The code starts with the team, the jersey number (2 digits) and the
 * skill letter (4 characters); then come the type and the evaluation. Placeholders alone say nothing.
 */
export function otherCodesOf(code: string): string {
  const tail = code.slice(4);
  const rest = `${tail.slice(0, 1)}${tail.slice(2)}`.replace(/~+$/, '');
  return /[^~.\s]/.test(rest) ? rest : '';
}

export function readableSubtitle(input: ReadableSubtitleInput): string {
  const person = [
    input.playerName?.trim() || '',
    input.jerseyNumber !== undefined && input.jerseyNumber !== '' ? `#${input.jerseyNumber}` : '',
  ].filter(Boolean).join(' ');
  const line = [input.teamName.trim(), person, input.skillLabel, input.evaluation ?? '']
    .filter(Boolean)
    .join(' - ');
  const others = otherCodesOf(input.code);
  return others ? `${line} [${others}]` : line;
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
