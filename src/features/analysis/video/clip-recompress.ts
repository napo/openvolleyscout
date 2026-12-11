// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Second step of a clip export with a size preset: the montage made by packet copy is read again,
 * its pictures are made smaller and re-encoded (H.264 and AAC in MP4). It needs the browser's video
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
} from 'mediabunny';
import type { ClipExportProgress } from './clip-export';
import { CLIP_SIZE_PRESETS, targetClipHeight, type ClipSizePreset } from './clip-size-preset';

let supportCheck: Promise<boolean> | null = null;

/** True when this device can encode H.264 video and AAC sound. Checked once. */
export function canRecompressClips(): Promise<boolean> {
  if (!supportCheck) {
    supportCheck = (async () => {
      try {
        if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') return false;
        return (await canEncodeVideo('avc', { width: 1280, height: 720, bitrate: 1_000_000 })) && (await canEncodeAudio('aac'));
      } catch {
        return false;
      }
    })();
  }
  return supportCheck;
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
  const input = new Input({ formats: [MP4, MATROSKA], source: new BlobSource(new Blob([montage.data as BlobPart], { type: montage.mimeType })) });
  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) throw new Error('The clips have no video track');
    const height = targetClipHeight(videoTrack.displayHeight, spec);
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: { codec: 'avc', bitrate: spec.videoBitsPerSecond, ...(height ? { height } : {}) },
      audio: { codec: 'aac', bitrate: spec.audioBitsPerSecond },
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
    return { data: new Uint8Array(target.buffer), mimeType: 'video/mp4', extension: 'mp4' };
  } finally {
    input.dispose();
  }
}
