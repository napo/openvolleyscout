// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  appCacheVideoName,
  localFileFallback,
  MAX_IN_MEMORY_VIDEO_BYTES,
  mediaErrorAction,
  videoFailureMessageKeys,
} from './video-playback-errors';

describe('video playback errors', () => {
  it('ignores aborted loads, retries network and decode errors once, reports the rest', () => {
    expect(mediaErrorAction(1, 0)).toBe('ignore');
    expect(mediaErrorAction(2, 0)).toBe('retry');
    expect(mediaErrorAction(3, 0)).toBe('retry');
    expect(mediaErrorAction(3, 1)).toBe('fail');
    expect(mediaErrorAction(4, 0)).toBe('fail');
    expect(mediaErrorAction(null, 0)).toBe('fail');
  });

  it('suggests re-encoding for a format the player cannot read', () => {
    expect(videoFailureMessageKeys({ kind: 'media', code: 4 })).toEqual({ title: 'videoErrorUnsupportedTitle', advice: 'videoErrorReencodeAdvice' });
    expect(videoFailureMessageKeys({ kind: 'media', code: 2 }).title).toBe('videoErrorNetworkTitle');
    expect(videoFailureMessageKeys(null).title).toBe('videoMissingTitle');
    expect(videoFailureMessageKeys({ kind: 'too-large', bytes: 1 }).title).toBe('videoErrorTooLargeTitle');
  });

  it('never reads a large video into memory, and never on Android', () => {
    expect(localFileFallback({ android: false, path: '/v.mp4', bytes: 10 })).toBe('read-whole');
    expect(localFileFallback({ android: false, path: '/v.mp4', bytes: MAX_IN_MEMORY_VIDEO_BYTES + 1 })).toBe('too-large');
    expect(localFileFallback({ android: false, path: '/v.mp4', bytes: null })).toBe('too-large');
    expect(localFileFallback({ android: true, path: 'content://media/external/video/1', bytes: 10 })).toBe('copy-to-app-cache');
    expect(localFileFallback({ android: true, path: '/storage/emulated/0/v.mp4', bytes: 10 })).toBe('too-large');
  });

  it('gives the same cache name to the same Android address', () => {
    const uri = 'content://com.android.providers.media.documents/document/video%3A1234';
    expect(appCacheVideoName(uri)).toBe(appCacheVideoName(uri));
    expect(appCacheVideoName(uri)).not.toBe(appCacheVideoName(`${uri}5`));
    expect(appCacheVideoName('content://x/match.MOV')).toMatch(/\.mov$/);
    expect(appCacheVideoName(uri)).toMatch(/^video-[0-9a-f]{8}-\d+\.mp4$/);
  });
});
