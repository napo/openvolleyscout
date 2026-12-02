// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TranslationKey } from '@src/i18n';

/**
 * What to do when a local or direct-link video stops playing. A failed load never unlinks the
 * video from the match: the link stays saved, only the player shows what went wrong.
 */

/** MediaError codes of the HTML video element. */
export const MEDIA_ERR_ABORTED = 1;
export const MEDIA_ERR_NETWORK = 2;
export const MEDIA_ERR_DECODE = 3;
export const MEDIA_ERR_SRC_NOT_SUPPORTED = 4;

/** How many times a network or decode failure is retried silently before the user is told. */
export const MAX_SILENT_VIDEO_RETRIES = 1;

/**
 * Why the player cannot show the video. 'media' carries the MediaError code; 'too-large' and
 * 'android-copy-failed' come from the desktop/Android app, where the file is not streamed directly.
 */
export type VideoPlaybackFailure =
  | { kind: 'media'; code: number; /** What the browser says about the failure (a technical text), when it says anything. */ detail?: string }
  | { kind: 'too-large'; bytes: number }
  | { kind: 'android-copy-failed' };

export type MediaErrorAction = 'ignore' | 'retry' | 'fail';

/**
 * Aborted loads are normal (a new source, a seek). Network and decode failures are retried once at
 * the same position: they happen when the page was busy or the disk/network stalled. An
 * unsupported format, or a failure that repeats, is reported.
 */
export function mediaErrorAction(code: number | null | undefined, retriesUsed: number): MediaErrorAction {
  if (code === MEDIA_ERR_ABORTED) return 'ignore';
  if ((code === MEDIA_ERR_NETWORK || code === MEDIA_ERR_DECODE) && retriesUsed < MAX_SILENT_VIDEO_RETRIES) {
    return 'retry';
  }
  return 'fail';
}

/** Translation keys for the title and the advice shown for a failure. */
export function videoFailureMessageKeys(failure: VideoPlaybackFailure | null): { title: TranslationKey; advice: TranslationKey } {
  if (!failure) return { title: 'videoMissingTitle', advice: 'videoMissingDescription' };
  if (failure.kind === 'too-large') return { title: 'videoErrorTooLargeTitle', advice: 'videoErrorTooLargeAdvice' };
  if (failure.kind === 'android-copy-failed') return { title: 'videoErrorCopyFailedTitle', advice: 'videoErrorCopyFailedAdvice' };
  switch (failure.code) {
    case MEDIA_ERR_NETWORK:
      return { title: 'videoErrorNetworkTitle', advice: 'videoErrorRetryAdvice' };
    case MEDIA_ERR_DECODE:
      return { title: 'videoErrorDecodeTitle', advice: 'videoErrorReencodeAdvice' };
    case MEDIA_ERR_SRC_NOT_SUPPORTED:
      return { title: 'videoErrorUnsupportedTitle', advice: 'videoErrorReencodeAdvice' };
    default:
      return { title: 'videoErrorUnknownTitle', advice: 'videoErrorRetryAdvice' };
  }
}

/**
 * Above this size a local video is never read whole into memory on a desktop (the slow path used
 * when the app cannot stream the file, kept for the Linux asset:// problem, where files of a
 * couple of GB still play today). Android never reads a whole file.
 */
export const MAX_IN_MEMORY_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;

export type LocalFileFallback = 'read-whole' | 'copy-to-app-cache' | 'too-large';

/**
 * How the app plays a local file it could not stream directly. On Android a picked file is a
 * content:// address that the player cannot open: it is copied once, in pieces, into the app's own
 * cache folder and played from there. Elsewhere small files are read into memory, large ones are
 * refused with advice instead of exhausting the memory.
 */
export function localFileFallback(input: { android: boolean; path: string; bytes: number | null }): LocalFileFallback {
  if (input.android) return isContentUri(input.path) ? 'copy-to-app-cache' : 'too-large';
  if (input.bytes === null || input.bytes > MAX_IN_MEMORY_VIDEO_BYTES) return 'too-large';
  return 'read-whole';
}

export function isContentUri(path: string): boolean {
  return /^content:\/\//i.test(path);
}

/** A stable cache file name for a picked Android address (same address, same copy). */
export function appCacheVideoName(uri: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < uri.length; index += 1) {
    hash ^= uri.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const extension = /\.(mp4|m4v|mov|webm|mkv|ogv)(?:$|[?#])/i.exec(decodeURIComponentSafe(uri))?.[1]?.toLowerCase() ?? 'mp4';
  return `video-${hash.toString(16).padStart(8, '0')}-${uri.length}.${extension}`;
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
