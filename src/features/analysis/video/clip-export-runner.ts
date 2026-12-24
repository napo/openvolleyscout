/**
 * Picks how to export the filtered clip montage and delivers the result:
 *
 * 1. Packet copy with Mediabunny (any browser and the desktop webview):
 *    original quality, much faster than real time.
 * 2. If the file can't be copied that way: the ffmpeg sidecar on desktop,
 *    or real-time MediaRecorder capture in the browser.
 *
 * Desktop saves into the Downloads folder (a synthetic download link does
 * nothing in Tauri webviews); the browser downloads the file.
 */
import { isTauri } from '@tauri-apps/api/core';
import type { Source } from 'mediabunny';
import type { MatchVideoSource } from '@src/domain/video/types';
import { reopenStoredVideoFile, restoreLocalVideoFile } from './video-source-lifecycle';
import type { ClipExportProgress, ClipInterval } from './clip-export';
import {
  exportClipsWithFfmpegSidecar,
  isAbsoluteFilePath,
  isSidecarExportCancelled,
  sidecarClipExportAvailable,
} from './ffmpeg-sidecar-exporter';
import {
  clipExportFileExtension,
  exportClipsWithMediaRecorder,
  isClipExportAbort,
  supportsMediaRecorderClipExport,
} from './media-recorder-exporter';
import { canRecompressClips, commonClipFrame, recompressClips } from './clip-recompress';
import { readSystemFfmpegStatus, shrinkWithSystemFfmpeg } from './system-ffmpeg';
import { resolveLocalVideoUrl } from './VideoPlayerView';
import type { ClipSizePreset } from './clip-size-preset';

export type ClipExportBackend = 'copy' | 'sidecar' | 'recorder';

/** The clips taken from the video of one match. */
export interface ClipExportPart {
  /** The local video file: an absolute path on desktop, a name in the browser. */
  path: string;
  /** Object URL of the file the browser user picked, if any. */
  fileObjectUrl: string | null;
  intervals: readonly ClipInterval[];
}

export interface RunClipExportOptions {
  /** One part per match, joined in this order. */
  parts: readonly ClipExportPart[];
  /** File name without extension. */
  baseName: string;
  signal: AbortSignal;
  onProgress: (progress: ClipExportProgress) => void;
  onBackendChange: (backend: ClipExportBackend) => void;
  /** The size of the file; the original pictures when absent. */
  sizePreset?: ClipSizePreset;
  /** Write the lines onto the picture (the video is made again) instead of a subtitle track. */
  burnIn?: boolean;
  /** Keep the sound of the video. The exported clips are silent unless this is true. */
  withAudio?: boolean;
  /** Size of the lines on the picture (and of the styled subtitles): 1 is the usual size. */
  subtitleScale?: number;
}

export interface RunClipExportResult {
  /** True when the videos could not be joined and every match has a file of its own. */
  separateFiles?: boolean;
  /** Where desktop saved the file (or the files); null when the browser downloaded it. */
  savedPath: string | null;
  /** The size really used: the original one when this device cannot make the file smaller. */
  sizePreset: ClipSizePreset;
  /** True when the lines were written onto the picture. */
  burnedIn: boolean;
}

/** Reads a local file through plugin-fs in ranges, so a long match video is never loaded whole. */
export async function openTauriFileSource(path: string): Promise<Source> {
  const { open, SeekMode } = await import('@tauri-apps/plugin-fs');
  const { CustomSource } = await import('./mediabunny-exporter');
  const file = await open(path, { read: true });
  const { size } = await file.stat();
  // One handle has one cursor: seek+read pairs must not interleave.
  let queue: Promise<unknown> = Promise.resolve();
  const readRange = async (start: number, end: number) => {
    await file.seek(start, SeekMode.Start);
    const bytes = new Uint8Array(end - start);
    let filled = 0;
    while (filled < bytes.length) {
      const chunk = bytes.subarray(filled);
      const count = await file.read(chunk);
      if (!count) break;
      filled += count;
    }
    return filled === bytes.length ? bytes : bytes.subarray(0, filled);
  };
  return new CustomSource({
    getSize: () => size,
    read: (start, end) => {
      const result = queue.then(() => readRange(start, end));
      queue = result.catch(() => undefined);
      return result;
    },
    dispose: () => { void file.close(); },
    prefetchProfile: 'fileSystem',
  });
}

/** Saves into Downloads without overwriting: name.ext, name-1.ext, name-2.ext… */
async function saveToDownloads(baseName: string, files: Array<{ extension: string; data: Uint8Array }>): Promise<string> {
  const { downloadDir, join } = await import('@tauri-apps/api/path');
  const { exists, writeFile } = await import('@tauri-apps/plugin-fs');
  const directory = await downloadDir();
  for (let attempt = 0; ; attempt += 1) {
    const name = attempt === 0 ? baseName : `${baseName}-${attempt}`;
    const paths = await Promise.all(files.map((file) => join(directory, `${name}.${file.extension}`)));
    const taken = await Promise.all(paths.map((path) => exists(path)));
    if (taken.some(Boolean)) continue;
    await Promise.all(files.map((file, index) => writeFile(paths[index], file.data)));
    return paths[0];
  }
}

function downloadInBrowser(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function deliver(
  baseName: string,
  video: { data: Uint8Array; extension: string; mimeType: string },
  srt: string | null,
): Promise<Omit<RunClipExportResult, 'sizePreset' | 'burnedIn'>> {
  if (isTauri()) {
    const files = [{ extension: video.extension, data: video.data }];
    if (srt) files.push({ extension: 'srt', data: new TextEncoder().encode(srt) });
    return { savedPath: await saveToDownloads(baseName, files) };
  }
  // The codes are embedded as a subtitle track; a second automatic download
  // for the .srt would be blocked or prompted by most browsers.
  downloadInBrowser(new Blob([video.data as BlobPart], { type: video.mimeType }), `${baseName}.${video.extension}`);
  return { savedPath: null };
}

/**
 * The local match video as a Mediabunny source, read in ranges (never loaded whole): the file path on
 * desktop, the file the browser user picked otherwise. Null when this device has no way to read it
 * (a YouTube or web link, a file that is not here).
 */
export async function openLocalVideoSource(path: string, fileObjectUrl: string | null): Promise<Source | null> {
  const desktopPath = isTauri() && isAbsoluteFilePath(path) ? path : null;
  if (desktopPath) return openTauriFileSource(desktopPath);
  const videoUrl = resolveLocalVideoUrl(path, fileObjectUrl);
  if (!videoUrl) return null;
  const { BlobSource } = await import('./mediabunny-exporter');
  return new BlobSource(await (await fetch(videoUrl)).blob());
}

export function canExportLocalClips(path: string, fileObjectUrl: string | null): boolean {
  return (isTauri() && isAbsoluteFilePath(path)) || resolveLocalVideoUrl(path, fileObjectUrl) !== null;
}

/**
 * Finds the local video of a match that is not the one on screen: its path on desktop, else the file
 * remembered by the browser, asking for permission when needed. Null when it is not on this device.
 * Call `release` when the export is over.
 */
export async function findMatchVideoForExport(
  projectId: string,
  source: MatchVideoSource | undefined,
): Promise<{ path: string; fileObjectUrl: string | null; release: () => void } | null> {
  if (source?.kind !== 'file') return null;
  if (isTauri() && isAbsoluteFilePath(source.path)) {
    const { exists } = await import('@tauri-apps/plugin-fs');
    // When the check itself is refused the export tries anyway, and says so if it fails.
    const found = await exists(source.path).catch(() => true);
    return found ? { path: source.path, fileObjectUrl: null, release: () => undefined } : null;
  }
  const restored = await restoreLocalVideoFile(projectId, source.fileName).catch(() => null);
  if (!restored) return null;
  const file = restored.kind === 'file'
    ? restored.file
    : await reopenStoredVideoFile(projectId, restored.handle).catch(() => null);
  if (!file || file === 'denied') return null;
  const url = URL.createObjectURL(file);
  return { path: source.path, fileObjectUrl: url, release: () => URL.revokeObjectURL(url) };
}

/**
 * Exports the clips of one or more matches into one file. When the videos of the matches cannot be
 * joined on this device, every match gets its own file, numbered in order.
 */
export async function runClipExport(options: RunClipExportOptions): Promise<RunClipExportResult> {
  const { parts, baseName, onProgress } = options;
  if (parts.length <= 1) return runJoinedClipExport(options);
  try {
    return await runJoinedClipExport(options);
  } catch (error) {
    if (options.signal.aborted || isClipExportAbort(error) || isSidecarExportCancelled(error)) throw error;
    console.warn('The clips of several matches cannot be joined, saving one file per match', error);
  }
  const clipCount = clipCountOf(parts);
  const results: RunClipExportResult[] = [];
  let clipsDone = 0;
  for (const [index, part] of parts.entries()) {
    const before = clipsDone;
    results.push(await runJoinedClipExport({
      ...options,
      parts: [part],
      baseName: `${baseName}-${index + 1}`,
      onProgress: (progress) => onProgress({
        clipIndex: before + progress.clipIndex,
        clipCount,
        fraction: (index + progress.fraction) / parts.length,
      }),
    }));
    clipsDone += part.intervals.length;
  }
  const savedPaths = results.flatMap((result) => (result.savedPath ? [result.savedPath] : []));
  return {
    savedPath: savedPaths.length > 0 ? savedPaths.join(', ') : null,
    sizePreset: results.every((result) => result.sizePreset === results[0].sizePreset) ? results[0].sizePreset : 'original',
    burnedIn: results.every((result) => result.burnedIn),
    separateFiles: true,
  };
}

const clipCountOf = (parts: readonly ClipExportPart[]) => parts.reduce((sum, part) => sum + part.intervals.length, 0);

/**
 * Where the video is made again (a smaller size, or the lines written onto the picture): in the web view
 * when it can encode video, else with the ffmpeg of the system (desktop app), else nowhere and the file
 * keeps the original size and the lines stay in a subtitle track.
 */
async function runJoinedClipExport(options: RunClipExportOptions): Promise<RunClipExportResult> {
  const { sizePreset = 'original', burnIn = false, onProgress } = options;
  const needsRecode = sizePreset !== 'original' || burnIn;
  if (!needsRecode || !isTauri() || await canRecompressClips()) return runClipExportCore(options);
  const system = await readSystemFfmpegStatus();
  const systemCanDoIt = system.canEncode && (!burnIn || system.canBurn);
  if (!systemCanDoIt) return runClipExportCore({ ...options, sizePreset: 'original', burnIn: false });

  // The montage is saved first, then made again by the ffmpeg of the system. To write the lines onto the
  // picture it is cut by the bundled ffmpeg, whose styled subtitle track the system ffmpeg draws.
  const montage = await runClipExportCore({
    ...options,
    sizePreset: 'original',
    burnIn: false,
    forceSidecar: burnIn,
    onProgress: (progress) => onProgress({ ...progress, fraction: progress.fraction * 0.4 }),
  });
  if (!montage.savedPath) return montage;
  try {
    const finalPath = await shrinkWithSystemFfmpeg(montage.savedPath, sizePreset, (fraction) => onProgress({
      clipIndex: clipCountOf(options.parts),
      clipCount: clipCountOf(options.parts),
      fraction: 0.4 + fraction * 0.6,
    }), options.signal, burnIn);
    return { savedPath: finalPath, sizePreset, burnedIn: burnIn };
  } catch (error) {
    if (isClipExportAbort(error) || isSidecarExportCancelled(error)) throw error;
    console.warn('Making the clips again with ffmpeg failed, keeping the montage as it is', error);
    return montage;
  }
}

/** The video of a part as a Mediabunny source; throws when this device cannot read it. */
async function openPartSource(part: ClipExportPart): Promise<Source> {
  const source = await openLocalVideoSource(part.path, part.fileObjectUrl);
  if (!source) throw new Error('The video of a match cannot be read on this device');
  return source;
}

/**
 * Joins videos encoded in different ways: the clips of each match are made again with the same picture
 * size and format, then put one after the other.
 */
async function joinMixedFormats({
  parts, signal, onProgress, sizePreset = 'original', burnIn = false, withAudio = false, subtitleScale = 1,
}: RunClipExportOptions) {
  const { BlobSource, exportClipsWithMediabunny } = await import('./mediabunny-exporter');
  const clipCount = clipCountOf(parts);
  const report = (fraction: number) => onProgress({ clipIndex: clipCount, clipCount, fraction });
  const montages = [];
  for (const [index, part] of parts.entries()) {
    const result = await exportClipsWithMediabunny({
      parts: [{ source: await openPartSource(part), intervals: part.intervals }],
      signal,
      withAudio,
      onProgress: (progress) => report(((index + progress.fraction) / parts.length) * 0.2),
    });
    montages.push({ ...result, data: new Uint8Array(result.data) });
  }
  const frame = await commonClipFrame(montages, sizePreset);
  const joinable = [];
  for (const [index, montage] of montages.entries()) {
    const video = await recompressClips(
      montage,
      sizePreset,
      signal,
      (progress) => report(0.2 + ((index + progress.fraction) / montages.length) * 0.75),
      burnIn ? montage.labels : undefined,
      subtitleScale,
      frame,
    );
    joinable.push({
      source: new BlobSource(new Blob([video.data as BlobPart], { type: video.mimeType })),
      // The whole montage is one clip here; lines already on the picture are not written twice.
      intervals: [{ startSeconds: 0, endSeconds: Number.POSITIVE_INFINITY, labels: burnIn ? [] : montage.labels }],
    });
  }
  const joined = await exportClipsWithMediabunny({
    parts: joinable,
    signal,
    withAudio,
    onProgress: (progress) => report(0.95 + progress.fraction * 0.05),
  });
  return { ...joined, data: new Uint8Array(joined.data) };
}

async function runClipExportCore(options: RunClipExportOptions & { forceSidecar?: boolean }): Promise<RunClipExportResult> {
  const {
    parts,
    baseName,
    signal,
    onProgress,
    onBackendChange,
    sizePreset = 'original',
    burnIn = false,
    forceSidecar = false,
    withAudio = false,
    subtitleScale = 1,
  } = options;
  const { path, fileObjectUrl } = parts[0];
  const intervals = parts.flatMap((part) => part.intervals);
  const desktopPath = isTauri() && isAbsoluteFilePath(path) ? path : null;
  const videoUrl = resolveLocalVideoUrl(path, fileObjectUrl);

  if ((desktopPath || videoUrl) && !forceSidecar) {
    onBackendChange('copy');
    try {
      // Loaded on demand: the library is only needed while exporting.
      const { exportClipsWithMediabunny, MixedClipFormatsError } = await import('./mediabunny-exporter');
      const opened = [];
      for (const part of parts) opened.push({ source: await openPartSource(part), intervals: part.intervals });
      const wantsSmaller = (sizePreset !== 'original' || burnIn) && await canRecompressClips();
      const result = await exportClipsWithMediabunny({
        parts: opened,
        signal,
        withAudio,
        // With a smaller size the copy is the first third of the work.
        onProgress: wantsSmaller ? (progress) => onProgress({ ...progress, fraction: progress.fraction * 0.3 }) : onProgress,
      }).catch(async (error: unknown) => {
        if (error instanceof MixedClipFormatsError && await canRecompressClips()) return null;
        throw error;
      });
      if (!result) {
        const joined = await joinMixedFormats(options);
        return { ...(await deliver(baseName, joined, joined.srt)), sizePreset, burnedIn: burnIn };
      }
      const montage = { ...result, data: new Uint8Array(result.data) };
      if (wantsSmaller) {
        try {
          const smaller = await recompressClips(montage, sizePreset, signal, (progress) => onProgress({
            clipIndex: intervals.length,
            clipCount: intervals.length,
            fraction: 0.3 + progress.fraction * 0.7,
          }), burnIn ? result.labels : undefined, subtitleScale);
          // A video that is already small can come out larger: then the first file is the better one.
          // The action codes are not carried inside the smaller file; on desktop the .srt next to it has them.
          const chosen = burnIn || smaller.data.byteLength < montage.data.byteLength ? smaller : montage;
          return { ...(await deliver(baseName, chosen, result.srt)), sizePreset, burnedIn: burnIn };
        } catch (error) {
          if (isClipExportAbort(error)) throw error;
          console.warn('Making the clips smaller failed, saving the original size', error);
        }
      }
      return { ...(await deliver(baseName, montage, result.srt)), sizePreset: 'original', burnedIn: false };
    } catch (error) {
      if (isClipExportAbort(error)) throw error;
      // Not fatal: an unusual container or codec still has the slower paths.
      console.warn('Clip export by packet copy failed, falling back', error);
    }
  }

  // The slower ways below read one video only.
  if (parts.length > 1) throw new Error('The videos of these matches cannot be joined');

  if (desktopPath && await sidecarClipExportAvailable()) {
    onBackendChange('sidecar');
    onProgress({ clipIndex: 0, clipCount: intervals.length, fraction: 0 });
    const savedPath = await exportClipsWithFfmpegSidecar({
      inputPath: desktopPath,
      intervals,
      outputBaseName: baseName,
      forceMkv: forceSidecar,
      withAudio,
      subtitleScale,
      signal,
      onProgress,
    });
    return { savedPath, sizePreset: 'original', burnedIn: false };
  }

  if (videoUrl && supportsMediaRecorderClipExport()) {
    onBackendChange('recorder');
    onProgress({ clipIndex: 0, clipCount: intervals.length, fraction: 0 });
    const blob = await exportClipsWithMediaRecorder({ videoUrl, intervals, signal, onProgress, withAudio, subtitleScale });
    const extension = clipExportFileExtension(blob.type);
    return deliver(baseName, { data: new Uint8Array(await blob.arrayBuffer()), extension, mimeType: blob.type }, null).then((delivered) => ({ ...delivered, sizePreset: 'original' as const, burnedIn: true }));
  }

  throw new Error('No clip export method can read this video');
}
