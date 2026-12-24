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
  QUALITY_HIGH,
  VideoSample,
  WebMOutputFormat,
} from 'mediabunny';
import type { ClipExportProgress, ClipLabel } from './clip-export';
import { drawClipLabels } from './media-recorder-exporter';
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

/** One picture size for videos that have to be joined; a picture of another shape gets black bands. */
export interface ClipFrame {
  width: number;
  height: number;
}

/** The size to give several montages before joining them: the tallest one, within the preset. */
export async function commonClipFrame(
  montages: ReadonlyArray<{ data: Uint8Array; mimeType: string }>,
  preset: ClipSizePreset,
): Promise<ClipFrame> {
  let frame: ClipFrame = { width: 0, height: 0 };
  for (const montage of montages) {
    const input = new Input({ formats: [MP4, MATROSKA], source: new BlobSource(new Blob([montage.data as BlobPart], { type: montage.mimeType })) });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (track && track.displayHeight > frame.height) frame = { width: track.displayWidth, height: track.displayHeight };
    } finally {
      input.dispose();
    }
  }
  if (frame.height === 0) throw new Error('The clips have no video track');
  const height = (preset === 'original' ? null : targetClipHeight(frame.height, CLIP_SIZE_PRESETS[preset])) ?? frame.height;
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
  return { width: even((frame.width * height) / frame.height), height: even(height) };
}

/**
 * Re-encodes the montage: at the size of a preset, and/or with the lines written onto the picture
 * (`labels`, on the timeline of the montage). With the original size the picture keeps its size and
 * the encoder is asked for high quality, since the pictures are drawn again.
 */
export async function recompressClips(
  montage: { data: Uint8Array; mimeType: string },
  preset: ClipSizePreset,
  signal: AbortSignal,
  onProgress: (progress: ClipExportProgress) => void,
  labels?: readonly ClipLabel[],
  labelScale = 1,
  /** Give the video exactly this size and a fixed sound format, so that it can be joined to others. */
  frame?: ClipFrame,
): Promise<RecompressedClips> {
  const spec = preset === 'original' ? null : CLIP_SIZE_PRESETS[preset];
  const format = await pickRecompressFormat();
  if (!format) throw new Error('This device cannot encode video');
  const input = new Input({ formats: [MP4, MATROSKA], source: new BlobSource(new Blob([montage.data as BlobPart], { type: montage.mimeType })) });
  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) throw new Error('The clips have no video track');
    const height = spec ? targetClipHeight(videoTrack.displayHeight, spec) : null;
    const target = new BufferTarget();
    const output = new Output({ format: format.kind === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: {
        codec: format.video,
        ...(spec ? { bitrate: spec.videoBitsPerSecond } : { quality: QUALITY_HIGH }),
        ...(frame ? { ...frame, fit: 'contain' as const, allowTransformationMetadata: false } : height ? { height } : {}),
        // Pictures to be joined are always drawn again, so that all of them leave with the same colour format.
        ...(frame || (labels && labels.length > 0) ? { process: burnLabels(labels ?? [], labelScale) } : {}),
      },
      audio: { codec: format.audio, ...(frame ? { numberOfChannels: 2, sampleRate: 48_000 } : {}), ...(spec ? { bitrate: spec.audioBitsPerSecond } : {}) },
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

/** A frame processor that writes the labels active at each frame onto the picture. */
function burnLabels(labels: readonly ClipLabel[], scale: number) {
  let canvas: OffscreenCanvas | null = null;
  return (sample: VideoSample): VideoSample => {
    if (!canvas || canvas.width !== sample.displayWidth || canvas.height !== sample.displayHeight) {
      canvas = new OffscreenCanvas(sample.displayWidth, sample.displayHeight);
    }
    const context = canvas.getContext('2d');
    if (!context) return sample;
    sample.draw(context, 0, 0);
    drawClipLabels(context, { labels: labels as ClipLabel[] }, sample.timestamp, canvas.width, canvas.height, scale);
    return new VideoSample(canvas, { timestamp: sample.timestamp, duration: sample.duration });
  };
}
