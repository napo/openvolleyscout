import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { convertFileSrc, isTauri } from '@tauri-apps/api/core';
import type { MatchVideoSource } from '@src/domain/video/types';
import { loadYouTubeIframeApi, type YouTubePlayerLike } from './youtube';
import { YouTubeFramePlayer } from './YouTubeFramePlayer';
import { toPlayableVideoUrl } from './google-drive-video';
import { useTranslation } from '@src/i18n';
import { useVideoZoom } from './use-video-zoom';
import { syncPlatform } from '@src/features/sync/cloud/platform';
import { formatBytes } from '@src/features/sync/cloud/video-sync';
import {
  isContentUri,
  localFileFallback,
  mediaErrorAction,
  type VideoPlaybackFailure,
} from './video-playback-errors';
import type { CopyProgress } from './android-video-cache';

export interface VideoPlayerHandle {
  seekTo(seconds: number, autoplay: boolean): void;
  getCurrentTime(): number | null;
  /** Length of the loaded video in seconds; null while unknown (or a live stream). */
  getDuration?(): number | null;
  play(): void;
  pause(): void;
  isPaused(): boolean;
  getPlaybackRate?(): number;
  setPlaybackRate(rate: number): void;
  /** True when the picture can be read (local file): frame stepping and frame capture. */
  hasFrameAccess?(): boolean;
  /** The current frame as a JPEG at the video's own resolution; null when unavailable. */
  captureFrame?(): Promise<Blob | null>;
  /** Seconds per frame measured while the video played; null until known. */
  getFrameDuration?(): number | null;
  /** True while the player is still moving to a position asked with seekTo. */
  isSeeking?(): boolean;
}

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: (now: number, metadata: { mediaTime: number; presentedFrames: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/** A real frame lasts between 1/120 s and 1/10 s. */
const MIN_FRAME_SECONDS = 1 / 120;
const MAX_FRAME_SECONDS = 1 / 10;

/** The frame duration seen most often among consecutive presented frames. */
export function estimateFrameDuration(samples: readonly number[]): number | null {
  const valid = samples.filter((value) => value >= MIN_FRAME_SECONDS && value <= MAX_FRAME_SECONDS);
  if (valid.length < 5) return null;
  const sorted = [...valid].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Play when paused, pause when playing - also in sync with the native controls. */
export function togglePlayerPlayback(player: VideoPlayerHandle | null) {
  if (!player) return;
  if (player.isPaused()) {
    player.play();
  } else {
    player.pause();
  }
}

interface VideoPlayerViewProps {
  source: MatchVideoSource;
  /** Object URL of a re-linked local file (browser picker). */
  fileObjectUrl?: string | null;
  /** Live camera stream for a webcam source: shown in live-monitor mode, or while actively recording. */
  mediaStream?: MediaStream | null;
  /** Show the native <video> transport controls. Defaults to true; set false when a caller renders its own transport bar. */
  controls?: boolean;
  /** Silences the sound of a video file or link. */
  muted?: boolean;
  /** `errorCode`: YouTube player error when the video cannot be played (100 private or removed, 101/150 embedding not allowed). */
  onPlayable?: (playable: boolean, errorCode?: number, failure?: VideoPlaybackFailure) => void;
}

/** A rejected play() is normal (AbortError when a seek or a new source interrupts it). */
function playQuietly(video: HTMLVideoElement) {
  try {
    const result = video.play();
    if (result && typeof result.catch === 'function') result.catch(() => undefined);
  } catch {
    // Older engines throw instead of rejecting.
  }
}

/** Resolve a playable URL for a local-file source, or null when unavailable. */
export function resolveLocalVideoUrl(path: string, fileObjectUrl?: string | null): string | null {
  if (fileObjectUrl) return fileObjectUrl;
  if (path && isTauri()) {
    try {
      return convertFileSrc(path);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * True when a video source has no playable resource behind it right now: a
 * moved/missing local file, a webcam without a finished recording, a
 * live-monitor webcam (never has a replayable resource, only "now"), or an
 * RTSP source (always live-only, never recorded). Drives the "missing
 * resource" banner shared by the single- and multi-video analysis panels.
 */
export function isVideoResourceMissing(
  source: MatchVideoSource | undefined,
  fileObjectUrl: string | null | undefined,
  videoError: boolean,
): boolean {
  if (source?.kind === 'file') {
    return !resolveLocalVideoUrl(source.path, fileObjectUrl) || videoError;
  }
  if (source?.kind === 'webcam') {
    const recordedResolvable = source.mode === 'recorded'
      && Boolean(source.recordingPath && resolveLocalVideoUrl(source.recordingPath, fileObjectUrl));
    return source.mode === 'live-monitor' || !recordedResolvable || videoError;
  }
  return source?.kind === 'rtsp';
}

/**
 * In the desktop/Android app a YouTube player embedded in the app's own page
 * gets no usable Referer (YouTube error 153): YouTube is played through the
 * hosted player page instead.
 */
export const VideoPlayerView = forwardRef<VideoPlayerHandle, VideoPlayerViewProps>(
  function VideoPlayerView(props, ref) {
    if (props.source.kind === 'youtube' && isTauri()) {
      return (
        <YouTubeFramePlayer
          key={props.source.videoId}
          ref={ref}
          videoId={props.source.videoId}
          muted={props.muted}
          controls={props.controls}
          onPlayable={props.onPlayable}
        />
      );
    }
    return <EmbeddedVideoPlayerView {...props} ref={ref} />;
  },
);

const EmbeddedVideoPlayerView = forwardRef<VideoPlayerHandle, VideoPlayerViewProps>(
  function EmbeddedVideoPlayerView({ source, fileObjectUrl, mediaStream, controls = true, muted = false, onPlayable }, ref) {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    // Frame duration, measured from consecutive frames while the video plays.
    const frameSamplesRef = useRef<number[]>([]);
    const youtubeContainerRef = useRef<HTMLDivElement | null>(null);
    const youtubePlayerRef = useRef<YouTubePlayerLike | null>(null);
    const [youtubeReady, setYoutubeReady] = useState(false);
    const wasYoutubeMutedRef = useRef(false);
    const controlsRef = useRef(controls);
    controlsRef.current = controls;
    const [assetUrlFailed, setAssetUrlFailed] = useState(false);
    const [fallbackBlobUrl, setFallbackBlobUrl] = useState<string | null>(null);
    const [copyProgress, setCopyProgress] = useState<CopyProgress | null>(null);
    const { t, locale } = useTranslation();
    // Network/decode failures already retried silently since the video last played.
    const retriesRef = useRef(0);
    // The user (or the playlist) wants the video running: a retry resumes playback.
    const wantsPlayRef = useRef(false);
    const onPlayableRef = useRef(onPlayable);
    onPlayableRef.current = onPlayable;

    const isLiveStream = (source.kind === 'webcam' || source.kind === 'rtsp') && Boolean(mediaStream);
    // Live-monitor/RTSP have no seekable position, only "now" - never feed a game clock.
    const suppressPosition = (source.kind === 'webcam' && source.mode === 'live-monitor') || source.kind === 'rtsp';
    const rawFilePath = source.kind === 'file'
      ? source.path
      : source.kind === 'webcam' && !isLiveStream && source.recordingPath
        ? source.recordingPath
        : null;
    const assetUrl = source.kind === 'url'
      ? toPlayableVideoUrl(source.url)
      : rawFilePath
        ? resolveLocalVideoUrl(rawFilePath, fileObjectUrl)
        : null;
    const fileUrl = assetUrlFailed ? fallbackBlobUrl : assetUrl;
    useEffect(() => {
      const video = videoRef.current as FrameCallbackVideo | null;
      if (!video?.requestVideoFrameCallback) return undefined;
      frameSamplesRef.current = [];
      let last: { mediaTime: number; presentedFrames: number } | null = null;
      let handle = 0;
      let stopped = false;
      const onFrame = (_now: number, metadata: { mediaTime: number; presentedFrames: number }) => {
        if (stopped) return;
        if (last && metadata.presentedFrames === last.presentedFrames + 1) {
          const samples = frameSamplesRef.current;
          samples.push(metadata.mediaTime - last.mediaTime);
          if (samples.length > 120) samples.shift();
        }
        last = metadata;
        handle = video.requestVideoFrameCallback!(onFrame);
      };
      handle = video.requestVideoFrameCallback(onFrame);
      return () => {
        stopped = true;
        video.cancelVideoFrameCallback?.(handle);
      };
    // A new source is a new <video>: measure again.
    }, [fileUrl, isLiveStream]);
    const youtubeVideoId = source.kind === 'youtube' ? source.videoId : null;

    // Android: a picked file is a content:// address the player cannot stream; go straight to
    // the copy in the app's cache instead of failing once first.
    const androidContentUri = Boolean(rawFilePath && !fileObjectUrl && isTauri()
      && syncPlatform() === 'android' && isContentUri(rawFilePath));
    useEffect(() => {
      setAssetUrlFailed(androidContentUri);
      setFallbackBlobUrl(null);
      setCopyProgress(null);
    }, [rawFilePath, androidContentUri]);

    // Slow-path fallback, only engaged once the fast asset:// URL has
    // actually failed to load - confirmed on WebKitGTK/Linux: the request
    // that reaches Tauri's own asset-protocol scope check ends up with just
    // the bare filename, never the full path. Reading the whole file via
    // plugin-fs into a blob: URL works but holds the whole video in memory,
    // so it is only done for small files and never on Android, where a
    // content:// video is copied once in pieces into the app cache and
    // streamed from there (see android-video-cache.ts).
    useEffect(() => {
      if (!assetUrlFailed || !rawFilePath || fileObjectUrl || !isTauri()) return undefined;

      let cancelled = false;
      let objectUrl: string | null = null;
      const abort = new AbortController();
      const fail = (failure: VideoPlaybackFailure) => {
        if (!cancelled) onPlayableRef.current?.(false, undefined, failure);
      };

      void (async () => {
        const android = syncPlatform() === 'android';
        let bytes: number | null = null;
        if (!android) {
          try {
            const { stat } = await import('@tauri-apps/plugin-fs');
            bytes = (await stat(rawFilePath)).size;
          } catch {
            bytes = null;
          }
        }
        if (cancelled) return;
        const plan = localFileFallback({ android, path: rawFilePath, bytes });
        if (plan === 'too-large') {
          fail({ kind: 'too-large', bytes: bytes ?? 0 });
          return;
        }
        try {
          if (plan === 'copy-to-app-cache') {
            const { ensureAppCacheVideoCopy } = await import('./android-video-cache');
            const copyPath = await ensureAppCacheVideoCopy(rawFilePath, (progress) => {
              if (!cancelled) setCopyProgress(progress);
            }, abort.signal);
            if (cancelled) return;
            setCopyProgress(null);
            setFallbackBlobUrl(convertFileSrc(copyPath));
            return;
          }
          const { readFile } = await import('@tauri-apps/plugin-fs');
          const data = await readFile(rawFilePath);
          if (cancelled) return;
          objectUrl = URL.createObjectURL(new Blob([data as BlobPart]));
          setFallbackBlobUrl(objectUrl);
        } catch {
          if (plan === 'copy-to-app-cache') fail({ kind: 'android-copy-failed' });
          else fail({ kind: 'media', code: 0 });
        }
      })();

      return () => {
        cancelled = true;
        abort.abort();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }, [assetUrlFailed, rawFilePath, fileObjectUrl]);

    useEffect(() => {
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream ?? null;
      }
    }, [mediaStream]);

    useEffect(() => {
      if (!youtubeVideoId || !youtubeContainerRef.current) {
        return undefined;
      }

      let cancelled = false;
      const container = youtubeContainerRef.current;
      // The container may live in a picture-in-picture window's document.
      const mount = container.ownerDocument.createElement('div');
      container.appendChild(mount);
      setYoutubeReady(false);

      void loadYouTubeIframeApi().then((yt) => {
        if (cancelled) return;
        youtubePlayerRef.current = new yt.Player(mount, {
          videoId: youtubeVideoId,
          width: '100%',
          height: '100%',
          // The app's own player bar replaces YouTube's when the caller draws one (controls={false}).
          playerVars: { rel: 0, playsinline: 1, controls: controlsRef.current ? 1 : 0, disablekb: controlsRef.current ? 0 : 1 },
          events: {
            onReady: () => {
              if (cancelled) return;
              setYoutubeReady(true);
              onPlayableRef.current?.(true);
            },
            onError: (event) => {
              if (cancelled) return;
              onPlayableRef.current?.(false, event.data);
            },
          },
        });
      }).catch(() => {
        if (!cancelled) onPlayableRef.current?.(false);
      });

      return () => {
        cancelled = true;
        youtubePlayerRef.current?.destroy();
        youtubePlayerRef.current = null;
        setYoutubeReady(false);
        container.replaceChildren();
      };
    }, [youtubeVideoId]);

    // Sound off for a YouTube video (the page's own volume button stays usable too).
    useEffect(() => {
      if (!youtubeReady) return;
      const player = youtubePlayerRef.current;
      if (muted) player?.mute?.(); else if (player && wasYoutubeMutedRef.current) player.unMute?.();
      wasYoutubeMutedRef.current = muted;
    }, [muted, youtubeReady]);

    useEffect(() => {
      // The slow fallback is in flight (asset:// just failed, plugin-fs
      // read not resolved yet) - fileUrl is momentarily null; don't report
      // that as a failure, or the missing-resource banner would flash on
      // during every fallback.
      if (assetUrlFailed && !fallbackBlobUrl) return;
      if (source.kind === 'file' || source.kind === 'url') {
        onPlayableRef.current?.(Boolean(fileUrl));
      } else if (source.kind === 'webcam' || source.kind === 'rtsp') {
        onPlayableRef.current?.(Boolean(fileUrl) || isLiveStream);
      }
    }, [source.kind, fileUrl, isLiveStream, assetUrlFailed, fallbackBlobUrl]);

    useImperativeHandle(ref, () => ({
      seekTo(seconds: number, autoplay: boolean) {
        if (suppressPosition) return;
        const target = Math.max(0, seconds);
        if (videoRef.current) {
          videoRef.current.currentTime = target;
          if (autoplay) playQuietly(videoRef.current);
          return;
        }
        if (youtubePlayerRef.current && youtubeReady) {
          youtubePlayerRef.current.seekTo(target, true);
          if (autoplay) youtubePlayerRef.current.playVideo();
        }
      },
      getCurrentTime() {
        if (suppressPosition) return null;
        if (videoRef.current) {
          return Number.isFinite(videoRef.current.currentTime) ? videoRef.current.currentTime : null;
        }
        if (youtubePlayerRef.current && youtubeReady) {
          const time = youtubePlayerRef.current.getCurrentTime();
          return Number.isFinite(time) ? time : null;
        }
        return null;
      },
      getDuration() {
        if (suppressPosition) return null;
        if (videoRef.current) {
          const duration = videoRef.current.duration;
          return Number.isFinite(duration) && duration > 0 ? duration : null;
        }
        if (youtubePlayerRef.current && youtubeReady) {
          const duration = youtubePlayerRef.current.getDuration?.();
          return typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : null;
        }
        return null;
      },
      play() {
        if (suppressPosition) return;
        if (videoRef.current) playQuietly(videoRef.current);
        if (youtubeReady) youtubePlayerRef.current?.playVideo();
      },
      pause() {
        videoRef.current?.pause();
        if (youtubeReady) youtubePlayerRef.current?.pauseVideo();
      },
      isPaused() {
        if (videoRef.current) return videoRef.current.paused;
        if (youtubePlayerRef.current && youtubeReady) {
          const state = youtubePlayerRef.current.getPlayerState();
          return state !== 1 && state !== 3;
        }
        return true;
      },
      getPlaybackRate() {
        if (suppressPosition) return 1;
        if (videoRef.current) return Number.isFinite(videoRef.current.playbackRate) && videoRef.current.playbackRate > 0 ? videoRef.current.playbackRate : 1;
        if (youtubePlayerRef.current && youtubeReady) {
          const rate = youtubePlayerRef.current.getPlaybackRate?.();
          return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : 1;
        }
        return 1;
      },
      setPlaybackRate(rate: number) {
        if (suppressPosition) return;
        if (videoRef.current) {
          videoRef.current.playbackRate = rate;
        }
        if (youtubeReady) youtubePlayerRef.current?.setPlaybackRate(rate);
      },
      isSeeking() {
        return Boolean(videoRef.current?.seeking);
      },
      getFrameDuration() {
        return estimateFrameDuration(frameSamplesRef.current);
      },
      hasFrameAccess() {
        return Boolean(videoRef.current) && !isLiveStream;
      },
      captureFrame() {
        const video = videoRef.current;
        if (!video || !video.videoWidth || !video.videoHeight) return Promise.resolve(null);
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext('2d');
        if (!context) return Promise.resolve(null);
        try {
          context.drawImage(video, 0, 0);
        } catch {
          return Promise.resolve(null);
        }
        return new Promise((resolve) => {
          try {
            canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.95);
          } catch {
            resolve(null);
          }
        });
      },
    }), [youtubeReady, suppressPosition, isLiveStream]);

    const { zoom, zoomBy, reset: resetZoom, isZoomed } = useVideoZoom(videoRef, fileUrl);

    if (source.kind === 'youtube') {
      return <div className="video-analysis__player-frame" ref={youtubeContainerRef} />;
    }

    if (!fileUrl && !isLiveStream) {
      if (copyProgress) {
        const done = formatBytes(copyProgress.copied, locale);
        return (
          <div className="video-analysis__player-frame video-analysis__player-preparing" role="status">
            {copyProgress.total
              ? t('videoPreparingCopy', { done, total: formatBytes(copyProgress.total, locale) })
              : t('videoPreparingCopyUnknown', { done })}
          </div>
        );
      }
      return null;
    }

    return (
      <>
      <video
        ref={videoRef}
        className="video-analysis__player-frame"
        style={isZoomed ? { transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`, cursor: 'grab', touchAction: 'none' } : undefined}
        src={isLiveStream ? undefined : fileUrl ?? undefined}
        autoPlay={isLiveStream}
        muted={isLiveStream || muted}
        controls={!isLiveStream && controls && !isZoomed}
        playsInline
        preload="metadata"
        onLoadedMetadata={() => {
          onPlayableRef.current?.(true);
        }}
        onPlay={() => { wantsPlayRef.current = true; }}
        onPause={(event) => { if (!event.currentTarget.error) wantsPlayRef.current = false; }}
        onPlaying={() => {
          // Playing again after a silent retry: whatever error was shown is over.
          if (retriesRef.current > 0) {
            retriesRef.current = 0;
            onPlayableRef.current?.(true);
          }
        }}
        onError={(event) => {
          const video = event.currentTarget;
          const code = video.error?.code ?? null;
          // First failure on a Tauri-resolved local path: try the slow
          // plugin-fs fallback before giving up. A failure of the fallback
          // itself (assetUrlFailed already true) falls through to reporting
          // real failure below.
          if (rawFilePath && !fileObjectUrl && isTauri() && !assetUrlFailed) {
            setAssetUrlFailed(true);
            return;
          }
          const action = mediaErrorAction(code, retriesRef.current);
          if (action === 'ignore') return;
          if (action === 'retry') {
            // Load the same address again and carry on where it stopped; the match link stays.
            retriesRef.current += 1;
            const resumeAt = Number.isFinite(video.currentTime) ? video.currentTime : 0;
            const resume = !video.paused || wantsPlayRef.current;
            const restore = () => {
              video.removeEventListener('loadedmetadata', restore);
              try {
                video.currentTime = resumeAt;
              } catch {
                // Position not reachable yet: playback restarts from the beginning.
              }
              if (resume) playQuietly(video);
            };
            video.addEventListener('loadedmetadata', restore);
            video.load();
            return;
          }
          onPlayableRef.current?.(false, undefined, { kind: 'media', code: code ?? 0, ...(video.error?.message ? { detail: video.error.message } : {}) });
        }}
      />
      <div className="video-zoom-controls" role="group" aria-label={t('videoZoomLabel')}>
        <button type="button" onClick={() => zoomBy(1.5)} title={t('videoZoomIn')} aria-label={t('videoZoomIn')}>+</button>
        <button type="button" onClick={() => zoomBy(1 / 1.5)} disabled={!isZoomed} title={t('videoZoomOut')} aria-label={t('videoZoomOut')}>−</button>
        {isZoomed ? <button type="button" onClick={resetZoom} title={t('videoZoomReset')} aria-label={t('videoZoomReset')}>1×</button> : null}
      </div>
      </>
    );
  },
);
