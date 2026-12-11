// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Second step of a clip export with a size preset: the montage made by packet copy is read again,
 * its pictures are made smaller and re-encoded (H.264 and AAC in MP4, or VP9 and Opus in WebM where
 * the browser has no H.264 encoder, as Firefox). It needs the browser's video
 * encoder (WebCodecs), which Chrome, Edge, Android and the Windows and macOS app have; where it is
 * missing `canRecompressClips` is false and the original size is the only choice.
 */
import {
  BlobSource,
  BufferTarget,
  canEncodeAudio,
  canEncodeVideo,
  Conversion,
  Input,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
} from 'mediabunny';
import type { ClipExportProgress } from './clip-export';
import { CLIP_SIZE_PRESETS, targetClipHeight, type ClipSizePreset } from './clip-size-preset';

/** How the smaller file is made: MP4 (H.264 + AAC) where the device can, else WebM (VP9 or VP8 + Opus), as in Firefox. */
export type RecompressFormat =
  | { kind: 'mp4'; video: 'avc'; audio: 'aac' }
  | { kind: 'webm'; video: 'vp9' | 'vp8'; audio: 'opus' };

let formatCheck: Promise<RecompressFormat | null> | null = null;

export function pickRecompressFormat(): Promise<RecompressFormat | null> {
  if (!formatCheck) {
    formatCheck = (async (): Promise<RecompressFormat | null> => {
      try {
        if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') return null;
        const probe = { width: 1280, height: 720, bitrate: 1_000_000 };
        if ((await canEncodeVideo('avc', probe)) && (await canEncodeAudio('aac'))) return { kind: 'mp4', video: 'avc', audio: 'aac' };
        if (!(await canEncodeAudio('opus'))) return null;
        if (await canEncodeVideo('vp9', probe)) return { kind: 'webm', video: 'vp9', audio: 'opus' };
        if (await canEncodeVideo('vp8', probe)) return { kind: 'webm', video: 'vp8', audio: 'opus' };
        return null;
      } catch {
        return null;
      }
    })();
  }
  return formatCheck;
}

/** True when this device can make the clips smaller. */
export async function canRecompressClips(): Promise<boolean> {
  return (await pickRecompressFormat()) !== null;
}

export interface RecompressedClips {
  data: Uint8Array;
  mimeType: string;
  extension: string;
}

export async function recompressClips(
  montage: { data: Uint8Array; mimeType: string },
  preset: Exclude<ClipSizePreset, 'original'>,
  signal: AbortSignal,
  onProgress: (progress: ClipExportProgress) => void,
): Promise<RecompressedClips> {
  const spec = CLIP_SIZE_PRESETS[preset];
  const format = await pickRecompressFormat();
  if (!format) throw new Error('This device cannot encode video');
  const input = new Input({ formats: [MP4, MATROSKA], source: new BlobSource(new Blob([montage.data as BlobPart], { type: montage.mimeType })) });
  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) throw new Error('The clips have no video track');
    const height = targetClipHeight(videoTrack.displayHeight, spec);
    const target = new BufferTarget();
    const output = new Output({ format: format.kind === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: { codec: format.video, bitrate: spec.videoBitsPerSecond, ...(height ? { height } : {}) },
      audio: { codec: format.audio, bitrate: spec.audioBitsPerSecond },
    });
    if (!conversion.isValid) throw new Error('The clips cannot be converted to this size');
    const onAbort = () => { void conversion.cancel(); };
    signal.addEventListener('abort', onAbort);
    conversion.onProgress = (fraction) => onProgress({ clipIndex: 0, clipCount: 0, fraction: Math.min(1, fraction) });
    try {
      await conversion.execute();
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
    if (signal.aborted) throw new DOMException('Clip export aborted', 'AbortError');
    if (!target.buffer) throw new Error('Size change produced no output');
    return format.kind === 'mp4'
      ? { data: new Uint8Array(target.buffer), mimeType: 'video/mp4', extension: 'mp4' }
      : { data: new Uint8Array(target.buffer), mimeType: 'video/webm', extension: 'webm' };
  } finally {
    input.dispose();
  }
}
