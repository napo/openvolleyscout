// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Smaller clip files with the ffmpeg installed on the computer, for the desktop app where the web
 * view has no video encoder (Linux). The bundled ffmpeg only copies, so it cannot do this.
 */
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { ClipExportProgress } from './clip-export';
import { CLIP_SIZE_PRESETS, type ClipSizePreset } from './clip-size-preset';

const PROGRESS_EVENT = 'video-clip-export-progress';

export interface SystemFfmpegStatus {
  found: boolean;
  canEncode: boolean;
}

/** Asked again every time: the user may have just installed ffmpeg. Never throws. */
export async function readSystemFfmpegStatus(): Promise<SystemFfmpegStatus> {
  if (!isTauri()) return { found: false, canEncode: false };
  try {
    return await invoke<SystemFfmpegStatus>('system_ffmpeg_status');
  } catch {
    return { found: false, canEncode: false };
  }
}

/** Converts the saved file to the size of the preset; returns the final path (the same one when it was not worth it). */
export async function shrinkWithSystemFfmpeg(
  inputPath: string,
  preset: Exclude<ClipSizePreset, 'original'>,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const spec = CLIP_SIZE_PRESETS[preset];
  const unlisten = await listen<ClipExportProgress>(PROGRESS_EVENT, (event) => onProgress(event.payload.fraction));
  const onAbort = () => { void invoke('cancel_video_clip_export').catch(() => {}); };
  signal?.addEventListener('abort', onAbort);
  try {
    return await invoke<string>('shrink_video_with_system_ffmpeg', {
      inputPath,
      maxHeight: spec.maxHeight,
      videoBitsPerSecond: spec.videoBitsPerSecond,
      audioBitsPerSecond: spec.audioBitsPerSecond,
    });
  } finally {
    unlisten();
    signal?.removeEventListener('abort', onAbort);
  }
}

/** What to tell the user to install ffmpeg, for the system they use. */
export function ffmpegInstallHintKey(): 'videoClipSizeInstallLinux' | 'videoClipSizeInstallMac' | 'videoClipSizeInstallWindows' {
  const platform = typeof navigator === 'undefined' ? '' : `${navigator.platform} ${navigator.userAgent}`.toLowerCase();
  if (platform.includes('mac')) return 'videoClipSizeInstallMac';
  if (platform.includes('win')) return 'videoClipSizeInstallWindows';
  return 'videoClipSizeInstallLinux';
}
