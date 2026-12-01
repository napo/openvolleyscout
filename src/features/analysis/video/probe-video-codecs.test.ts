import { describe, expect, it } from 'vitest';
import { codecDisplayName, videoCodecVerdict, type VideoCodecReport } from './probe-video-codecs';

const report = (over: Partial<VideoCodecReport>): VideoCodecReport => ({
  container: 'MP4',
  video: { codec: 'avc', canDecode: true, width: 1920, height: 1080 },
  audio: { codec: 'aac', canDecode: true },
  ...over,
});

describe('video codec verdict', () => {
  it('says the video is fine for this device when both tracks decode', () => {
    expect(videoCodecVerdict(report({}))).toBe('supported');
    expect(videoCodecVerdict(report({ audio: null }))).toBe('supported');
  });
  it('tells a picture this device cannot decode from a sound it cannot decode', () => {
    expect(videoCodecVerdict(report({ video: { codec: 'hevc', canDecode: false, width: 1920, height: 1080 } }))).toBe('video-unsupported');
    expect(videoCodecVerdict(report({ audio: { codec: 'ac3', canDecode: false } }))).toBe('audio-unsupported');
    // The picture is the bigger problem when both fail.
    expect(videoCodecVerdict(report({ video: { codec: 'hevc', canDecode: false, width: 1, height: 1 }, audio: { codec: 'ac3', canDecode: false } }))).toBe('video-unsupported');
  });
  it('treats a file with no recognisable video as unreadable', () => {
    expect(videoCodecVerdict(report({ container: null, video: null, audio: null }))).toBe('unreadable');
    expect(videoCodecVerdict(report({ video: null }))).toBe('unreadable');
  });
  it('names the usual codecs and keeps an unknown one readable', () => {
    expect(codecDisplayName('hevc')).toBe('H.265 (HEVC)');
    expect(codecDisplayName('ac3')).toBe('AC-3 (Dolby Digital)');
    expect(codecDisplayName('weird')).toBe('WEIRD');
    expect(codecDisplayName(null)).toBe('?');
  });
});
