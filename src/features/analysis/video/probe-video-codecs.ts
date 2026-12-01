// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Reads which codecs a local video uses and whether this device can decode each one, without playing it.
 * Used when a video will not play, to say what is wrong with the file and what to do about it (a video
 * that is fine but has a sound this device cannot play needs a quick audio-only conversion, not a long
 * re-encode of the picture).
 */
import type { Source } from 'mediabunny';

export interface TrackReport {
  /** Codec as Mediabunny names it ('avc', 'hevc', 'vp9', 'av1', 'aac', 'ac3', 'opus'...); null when unknown. */
  codec: string | null;
  /** Whether this device decodes it. */
  canDecode: boolean;
}

export interface VideoCodecReport {
  /** Container name ('MP4', 'Matroska'...); null when the file is not recognised. */
  container: string | null;
  video: (TrackReport & { width: number; height: number }) | null;
  audio: TrackReport | null;
}

/** Why a video does not play, from its tracks. */
export type VideoCodecVerdict =
  | 'unreadable' // not a recognisable video file
  | 'video-unsupported' // the picture cannot be decoded here: the video must be re-encoded
  | 'audio-unsupported' // only the sound cannot be decoded here: converting just the sound is enough
  | 'supported'; // this device decodes both: the problem is elsewhere (a damaged or very large file)

export function videoCodecVerdict(report: VideoCodecReport): VideoCodecVerdict {
  if (!report.container || !report.video) return 'unreadable';
  if (!report.video.canDecode) return 'video-unsupported';
  if (report.audio && !report.audio.canDecode) return 'audio-unsupported';
  return 'supported';
}

/** Human names for the codecs a coach may meet. */
const CODEC_NAMES: Record<string, string> = {
  avc: 'H.264', hevc: 'H.265 (HEVC)', vp8: 'VP8', vp9: 'VP9', av1: 'AV1',
  aac: 'AAC', mp3: 'MP3', opus: 'Opus', vorbis: 'Vorbis', flac: 'FLAC', ac3: 'AC-3 (Dolby Digital)', eac3: 'E-AC-3 (Dolby Digital Plus)',
};

export const codecDisplayName = (codec: string | null): string => (codec ? CODEC_NAMES[codec] ?? codec.toUpperCase() : '?');

export async function probeVideoCodecs(source: Source): Promise<VideoCodecReport> {
  const { Input, MP4, QTFF, WEBM, MATROSKA, MPEG_TS } = await import('mediabunny');
  const input = new Input({ formats: [MP4, QTFF, WEBM, MATROSKA, MPEG_TS], source });
  try {
    let container: string | null = null;
    try { container = (await input.getFormat()).name; } catch { return { container: null, video: null, audio: null }; }
    const videoTrack = await input.getPrimaryVideoTrack();
    const audioTrack = await input.getPrimaryAudioTrack();
    return {
      container,
      video: videoTrack
        ? { codec: await videoTrack.getCodec(), canDecode: await videoTrack.canDecode(), width: videoTrack.displayWidth, height: videoTrack.displayHeight }
        : null,
      audio: audioTrack ? { codec: await audioTrack.getCodec(), canDecode: await audioTrack.canDecode() } : null,
    };
  } finally {
    input.dispose();
  }
}
