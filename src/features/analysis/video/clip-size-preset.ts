// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Sizes for the exported video clips. "Original" copies the pictures as they are (fast, no loss);
 * the others make the file smaller for a place where it will be sent or shown.
 */
export type ClipSizePreset = 'original' | 'youtube' | 'whatsapp' | 'small';

export interface ClipSizeSpec {
  /** Tallest picture, in pixels; a video that is already smaller is not enlarged. Null: as it is. */
  maxHeight: number | null;
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
}

export const CLIP_SIZE_PRESETS: Record<Exclude<ClipSizePreset, 'original'>, ClipSizeSpec> = {
  youtube: { maxHeight: 1080, videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 192_000 },
  whatsapp: { maxHeight: 720, videoBitsPerSecond: 1_200_000, audioBitsPerSecond: 96_000 },
  small: { maxHeight: 480, videoBitsPerSecond: 600_000, audioBitsPerSecond: 64_000 },
};

export const CLIP_SIZE_PRESET_ORDER: readonly ClipSizePreset[] = ['original', 'youtube', 'whatsapp', 'small'];

/** Rough size in megabytes of a preset's file for the given length; null for the original (unknown). */
export function estimateClipSizeMegabytes(preset: ClipSizePreset, durationSeconds: number): number | null {
  if (preset === 'original') return null;
  const spec = CLIP_SIZE_PRESETS[preset];
  return ((spec.videoBitsPerSecond + spec.audioBitsPerSecond) * durationSeconds) / 8 / 1_000_000;
}

/** The size to give a picture: the preset's height cap, never larger than the video, even numbers (H.264). */
export function targetClipHeight(sourceHeight: number, spec: ClipSizeSpec): number | null {
  if (spec.maxHeight === null || sourceHeight <= spec.maxHeight) return null;
  return spec.maxHeight;
}

const STORAGE_KEY = 'ovs.clipSizePreset';

export function readClipSizePreset(): ClipSizePreset {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return CLIP_SIZE_PRESET_ORDER.includes(value as ClipSizePreset) ? (value as ClipSizePreset) : 'original';
  } catch {
    return 'original';
  }
}

export function saveClipSizePreset(preset: ClipSizePreset) {
  try { window.localStorage.setItem(STORAGE_KEY, preset); } catch { /* storage unavailable */ }
}

const AUDIO_KEY = 'ovs.clipWithAudio';

/** Whether the exported clips keep the sound of the video. Off until asked for: clips are silent. */
export function readClipWithAudio(): boolean {
  try { return window.localStorage.getItem(AUDIO_KEY) === '1'; } catch { return false; }
}

export function saveClipWithAudio(on: boolean) {
  try { window.localStorage.setItem(AUDIO_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ }
}
