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

/** What the file says about itself, for the screen that waits for the analysis. */
export interface VideoFileFacts {
  sizeBytes: number | null;
  durationSeconds: number | null;
  /** Average pictures per second and bits per second, estimated from the first packets. */
  fps: number | null;
  videoBitrate: number | null;
  /** Quarter turns the picture is rotated by (0, 90, 180, 270). */
  rotation: number;
  audioChannels: number | null;
  audioSampleRate: number | null;
  audioBitrate: number | null;
  title: string | null;
  /** Date written in the file (ISO), when there is one. */
  date: string | null;
}

export interface VideoCodecReport {
  /** Container name ('MP4', 'Matroska'...); null when the file is not recognised. */
  container: string | null;
  video: (TrackReport & { width: number; height: number }) | null;
  audio: TrackReport | null;
  /** Only with `probeVideoCodecs(source, { facts: true })`. */
  facts?: VideoFileFacts;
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

export async function probeVideoCodecs(source: Source, options: { facts?: boolean } = {}): Promise<VideoCodecReport> {
  const { Input, MP4, QTFF, WEBM, MATROSKA, MPEG_TS } = await import('mediabunny');
  const input = new Input({ formats: [MP4, QTFF, WEBM, MATROSKA, MPEG_TS], source });
  try {
    let container: string | null = null;
    try { container = (await input.getFormat()).name; } catch { return { container: null, video: null, audio: null }; }
    const videoTrack = await input.getPrimaryVideoTrack();
    const audioTrack = await input.getPrimaryAudioTrack();
    const report: VideoCodecReport = {
      container,
      video: videoTrack
        ? { codec: await videoTrack.getCodec(), canDecode: await videoTrack.canDecode(), width: videoTrack.displayWidth, height: videoTrack.displayHeight }
        : null,
      audio: audioTrack ? { codec: await audioTrack.getCodec(), canDecode: await audioTrack.canDecode() } : null,
    };
    if (options.facts) {
      const attempt = async <T,>(read: () => Promise<T>): Promise<T | null> => { try { return await read(); } catch { return null; } };
      const stats = videoTrack ? await attempt(() => videoTrack.computePacketStats(120)) : null;
      const tags = await attempt(() => input.getMetadataTags());
      report.facts = {
        sizeBytes: await attempt(() => source.getSizeOrNull()),
        durationSeconds: await attempt(async () => (await input.getDurationFromMetadata()) ?? (await input.computeDuration())),
        fps: stats && Number.isFinite(stats.averagePacketRate) ? stats.averagePacketRate : null,
        videoBitrate: stats && Number.isFinite(stats.averageBitrate) ? stats.averageBitrate : null,
        rotation: videoTrack ? (await attempt(() => videoTrack.getRotation())) ?? 0 : 0,
        audioChannels: audioTrack ? audioTrack.numberOfChannels : null,
        audioSampleRate: audioTrack ? audioTrack.sampleRate : null,
        audioBitrate: audioTrack ? await attempt(async () => (await audioTrack.getAverageBitrate()) ?? (await audioTrack.getBitrate())) : null,
        title: tags?.title?.trim() || null,
        date: tags?.date instanceof Date && !Number.isNaN(tags.date.getTime()) ? tags.date.toISOString().slice(0, 10) : null,
      };
    }
    return report;
  } finally {
    input.dispose();
  }
}
