import { ActionIcon } from '@src/components/ActionIcon';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { isTauri } from '@tauri-apps/api/core';
import type { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { useAppStore } from '@src/app/store/app-store';
import type { MatchProject } from '@src/domain/match/types';
import type { MatchVideoAnalysis, MatchVideoSource } from '@src/domain/video/types';
import { createDefaultMatchVideoAnalysis, getFilePath, getVideoSourceKey } from '@src/domain/video/types';
import { VideoPlayerView, resolveLocalVideoUrl, type VideoPlayerHandle } from '@src/features/analysis/video/VideoPlayerView';
import { rememberSessionVideoFile } from '@src/features/analysis/video/file-handle-store';
import {
  cloudVideoStreamUrl,
  localVideoSourcePatch,
  MAX_CLOUD_STREAM_RENEWALS,
  pickBrowserVideoFile,
  rememberVideoFileHandle,
  remoteVideoSourcePatch,
  reopenStoredVideoFile,
  restoreLocalVideoFile,
} from '@src/features/analysis/video/video-source-lifecycle';
import { cloudSyncController } from '@src/features/sync/cloud/archive-adapter';
import { canUploadVideos, checkReplacedVideo } from '@src/features/sync/cloud/video-upload';
import { askToUploadMatchVideo } from '@src/features/sync/cloud/CloudVideoUploadPrompt';
import { YouTubeFramePlayer } from '@src/features/analysis/video/YouTubeFramePlayer';
import { useTranslation } from '@src/i18n';
import { matchRepository } from '@src/infrastructure/repositories';
import { useTauriCapability } from '@src/lib/hooks/useTauriCapability';
import { pickFilePath, VIDEO_FILE_DIALOG_FILTERS } from '@src/lib/utils/pick-file';
import { withLiveMatchEvents } from '../../model/use-scouting-persistence';
import { useVideoClock } from './use-video-clock';
import { useTransportControls } from './use-transport-controls';
import { useShuttleController } from './video-shuttle';
import { handleVideoPlaybackShortcut, useVideoPlaybackShortcut } from './use-video-playback-shortcut';
import { useVideoShortcutStore } from './video-shortcut-store';
import {
  deleteWebcamRecording,
  listVideoInputDevices,
  useWebcamRecorder,
  useWebcamStream,
  type WebcamDeviceOption,
} from './webcam-capture';
import { useRtspStream, stopRtspRelay } from './rtsp-capture';
import {
  VIDEO_POPOUT_WINDOW_LABEL,
  onPopoutReady,
  onPopoutTime,
  sendPopoutInit,
  sendPopoutCommand,
} from './video-popout-sync';
import {
  FolderIcon,
  YoutubeIcon,
  WebcamIcon,
  RtspIcon,
  PopoutIcon,
  NoVideoIcon,
  PictureInPictureIcon,
} from './video-panel-icons';
import { VideoTransportBar, stepPlaybackRate } from './VideoTransportBar';
import { DetectedActionsPanel } from './DetectedActionsPanel';
import { buildDetectedActionList, type RecordedPause, type ScoutedServe } from './detected-actions';
import { getMatchTeamSnapshot } from '@src/domain/match/helpers';
import { buildDataVolleyTouchCode } from '../../model/datavolley-code';
import { useExperimentalFeaturesStore } from '@src/app/store/experimental-features-store';
import { CourtCheck } from '@src/features/analysis/video/auto-sync/CourtCheck';
import { useSceneCandidates } from '@src/features/analysis/video/auto-sync/useSceneCandidates';
import { ACTION_JUMP_LEAD_SECONDS, adjacentActionSeconds } from '@src/features/analysis/video/auto-sync/scene-motion';
import { compareActionsWithRecord, recordedPlayOf } from '@src/features/analysis/video/auto-sync/record-comparison';
import './live-scouting-video-panel.css';

const DECLINED_KEY = 'openvolleyscout.sceneAnalysisDeclined.';

export interface LiveScoutingVideoPanelHandle {
  seekTo(seconds: number, autoplay?: boolean): void;
  getCurrentTime(): number | undefined;
}

interface LiveScoutingVideoPanelProps {
  project: MatchProject;
  isCollapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  /** Docks the panel as a fixed-width tile beside the court (vertical-court
   * layout) instead of floating it as a draggable/resizable overlay. */
  docked: boolean;
  canCollapse?: boolean;
  /** False while the panel is kept mounted but hidden (events panel open): no Space shortcut. */
  isOnScreen?: boolean;
  /** The home team is drawn on the right half of the court (ends changed). */
  ownSideOnRight?: boolean;
}

interface PanelGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface DragState {
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  startGeometry: PanelGeometry;
}

const GEOMETRY_STORAGE_KEY = 'openvolleyscout.liveVideoPanel.geometry';
// A 16:9 picture 320 px wide (180 px) plus header, seek bar, transport and
// footer.
const DEFAULT_GEOMETRY: PanelGeometry = { x: 12, y: 96, width: 320, height: 290 };
// Enough height for a visible picture and every control: smaller panels
// squeezed the picture to nothing and pushed "Remove video" out of view.
// Stored geometries below these are raised by clampGeometry.
const MIN_WIDTH = 240;
const MIN_HEIGHT = 270;
const POSITION_SAVE_INTERVAL_MS = 5000;
const COLLAPSED_TOGGLE_MARGIN = 8;
/** Distance of the collapsed pill's centre from the header's left edge. */
const COLLAPSED_PILL_INSET = 48;
const DEFAULT_COLLAPSED_TOP = 12;
const DEFAULT_COLLAPSED_LEFT = 12;

/** Clamps geometry to the current viewport so a panel persisted on a larger
 * screen (or before a window resize) can never end up off-screen with no
 * way to drag it back. */
function clampGeometry(geometry: PanelGeometry): PanelGeometry {
  if (typeof window === 'undefined') return geometry;
  const boundsWidth = window.innerWidth;
  const boundsHeight = window.innerHeight;
  const width = Math.min(Math.max(MIN_WIDTH, geometry.width), boundsWidth);
  const height = Math.min(Math.max(MIN_HEIGHT, geometry.height), boundsHeight);
  const x = Math.min(Math.max(0, geometry.x), Math.max(0, boundsWidth - width));
  const y = Math.min(Math.max(0, geometry.y), Math.max(0, boundsHeight - height));
  return { x, y, width, height };
}

function readStoredGeometry(): PanelGeometry {
  if (typeof window === 'undefined') return DEFAULT_GEOMETRY;
  try {
    const raw = window.localStorage.getItem(GEOMETRY_STORAGE_KEY);
    if (!raw) return DEFAULT_GEOMETRY;
    const parsed = JSON.parse(raw) as Partial<PanelGeometry>;
    if (
      typeof parsed.x === 'number' && typeof parsed.y === 'number'
      && typeof parsed.width === 'number' && typeof parsed.height === 'number'
    ) {
      return clampGeometry(parsed as PanelGeometry);
    }
  } catch {
    // ignore malformed storage, fall back to default
  }
  return DEFAULT_GEOMETRY;
}

/**
 * Where the panel opens until the scout moves it: just above the buttons, on the opponent's half,
 * which has the fewest markers to touch. The scouted team starts on the left of the court.
 */
function defaultGeometryOnCourt(homeOnRight: boolean): PanelGeometry {
  const toolbar = document.querySelector('.live-scouting-toolbar')?.getBoundingClientRect();
  if (!toolbar || toolbar.width === 0) return clampGeometry(DEFAULT_GEOMETRY);
  const { width, height } = DEFAULT_GEOMETRY;
  // The closed events column is a narrow empty strip: the panel may lie on it, off the court.
  const stripWidth = window.innerWidth - toolbar.right;
  const right = stripWidth < 90 ? window.innerWidth - 4 : toolbar.right;
  return clampGeometry({
    width,
    height,
    x: homeOnRight ? toolbar.left : right - width,
    y: toolbar.top - height - 8,
  });
}

function hasStoredGeometry(): boolean {
  try { return window.localStorage.getItem(GEOMETRY_STORAGE_KEY) !== null; } catch { return false; }
}

function writeStoredGeometry(geometry: PanelGeometry) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(GEOMETRY_STORAGE_KEY, JSON.stringify(geometry));
}

// Pop-out is a second OS window carrying only a source descriptor and a
// start time (see video-popout-sync.ts) - it can't carry a live MediaStream,
// so webcam/RTSP sources are excluded. A link (Drive, OneDrive, Dropbox) is a plain video address.
function isPopoutEligibleSource(
  source: MatchVideoSource | undefined,
): source is Extract<MatchVideoSource, { kind: 'file' | 'youtube' | 'url' }> {
  return source?.kind === 'file' || source?.kind === 'youtube' || source?.kind === 'url';
}

/** Document Picture-in-Picture (Chrome/Edge 116+): an always-on-top window holding any DOM. */
interface DocumentPictureInPictureApi {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

function getDocumentPictureInPicture(): DocumentPictureInPictureApi | null {
  return typeof window !== 'undefined' && 'documentPictureInPicture' in window
    ? (window as unknown as { documentPictureInPicture: DocumentPictureInPictureApi }).documentPictureInPicture
    : null;
}

/** The picture-in-picture window starts empty: give it the app's styles. */
function copyStyleSheets(target: Document) {
  document.querySelectorAll('style, link[rel="stylesheet"]').forEach((node) => {
    target.head.appendChild(node.cloneNode(true));
  });
}

/**
 * Clicking inside a YouTube player moves the keyboard focus into its
 * iframe, where the app no longer hears Space. Give the focus back to the
 * page right after the click (the click itself still reaches YouTube).
 */
function releaseFocusFromVideoIframe(win: Window) {
  const onBlur = () => {
    win.setTimeout(() => {
      const active = win.document.activeElement;
      if (active?.tagName === 'IFRAME' && active.closest('.live-video-panel, .live-video-pip')) {
        (active as HTMLElement).blur();
        win.focus();
      }
    }, 0);
  };
  win.addEventListener('blur', onBlur);
  return () => win.removeEventListener('blur', onBlur);
}

export const LiveScoutingVideoPanel = forwardRef<LiveScoutingVideoPanelHandle, LiveScoutingVideoPanelProps>(
  function LiveScoutingVideoPanel({ project, isCollapsed: collapsed, onCollapsedChange, docked, canCollapse = true, isOnScreen = true, ownSideOnRight = false }, ref) {
    const { t } = useTranslation();
    const setActiveProject = useAppStore((state) => state.setActiveProject);
    const playerRef = useRef<VideoPlayerHandle | null>(null);
    const containerRef = useRef<HTMLDivElement | null>(null);
    // Read via ref (not a persistVideoAnalysis dependency) so that callback
    // stays referentially stable across the frequent `project` prop updates
    // live scouting produces (every touch/rally/score change) - otherwise
    // every effect that depends on persistVideoAnalysis (e.g. the position
    // -save interval below) gets torn down and rescheduled on nearly every
    // action, which can starve a 5s interval indefinitely during busy play.
    const projectRef = useRef(project);
    projectRef.current = project;

    const [geometry, setGeometry] = useState<PanelGeometry>(readStoredGeometry);
    const [dragState, setDragState] = useState<DragState | null>(null);
    const [fileObjectUrl, setFileObjectUrl] = useState<string | null>(null);
    const [soundOff, setSoundOff] = useState(false);
    /** Browser: the remembered file still needs the user's OK to be read again. */
    const [storedHandle, setStoredHandle] = useState<FileSystemFileHandle | null>(null);
    const relinkInputRef = useRef<HTMLInputElement>(null);
    const streamingFromCloudRef = useRef(false);
    const cloudRenewalsRef = useRef(0);
    const renewCloudStreamRef = useRef<() => void>(() => undefined);
    const [youtubeUrlDraft, setYoutubeUrlDraft] = useState('');
    const [youtubeUrlError, setYoutubeUrlError] = useState(false);
    const [isPlayable, setIsPlayable] = useState(false);
    const [activeSourceMenu, setActiveSourceMenu] = useState<'youtube' | 'webcam' | 'rtsp' | null>(null);
    const [webcamDevices, setWebcamDevices] = useState<WebcamDeviceOption[]>([]);
    const [selectedDeviceId, setSelectedDeviceId] = useState<string | undefined>(undefined);
    const [recordingActive, setRecordingActive] = useState(false);
    const [rtspUrlDraft, setRtspUrlDraft] = useState('');
    const [rtspUrlError, setRtspUrlError] = useState(false);
    const [poppedOut, setPoppedOut] = useState(false);
    const [pipWindow, setPipWindow] = useState<Window | null>(null);
    // Moving the player into or out of the picture-in-picture window
    // recreates it: resume from here, playing if it was playing.
    const resumeAfterMoveRef = useRef<{ seconds: number; play: boolean } | null>(null);
    const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
    const [collapsedPosition, setCollapsedPosition] = useState({ top: DEFAULT_COLLAPSED_TOP, left: DEFAULT_COLLAPSED_LEFT });
    const hasSeekedToResumeRef = useRef(false);
    const poppedOutTimeRef = useRef<number | undefined>(undefined);
    const popoutWindowRef = useRef<WebviewWindow | null>(null);
    const unlistenReadyRef = useRef<(() => void) | null>(null);

    const popoutSupported = useTauriCapability('multi_window_available');
    const rtspSupported = useTauriCapability('rtsp_relay_available');
    // Outside Tauri (web build), a real browser's own getUserMedia always
    // applies - only gate this on desktop, where Linux's WebKitGTK build
    // lacks the WebRTC support this needs (see webcam_supported in lib.rs).
    const webcamCapabilitySupported = useTauriCapability('webcam_supported');
    const webcamSupported = !isTauri() || webcamCapabilitySupported;

    const videoAnalysis: MatchVideoAnalysis = project.videoAnalysis ?? createDefaultMatchVideoAnalysis();
    const source = videoAnalysis.source;
    const sourceKey = getVideoSourceKey(source);
    const isWebcamSource = source?.kind === 'webcam';
    const isRtspSource = source?.kind === 'rtsp';
    const isLiveWebcamStream = isWebcamSource && (source.mode === 'live-monitor' || recordingActive);
    const isLiveStream = isLiveWebcamStream || isRtspSource;
    // Deliberately NOT gated on `!collapsed`: minimizing the panel is a
    // visibility toggle, not a "stop the stream" action - collapsing it
    // must not silently truncate an in-progress recording, break video-time
    // sync on touches, or force a full webcam/RTSP reconnect on every
    // expand. The panel stays mounted (just visually hidden) while
    // collapsed so these hooks keep a live playerRef/stream to work with.
    const webcamStreamActive = isWebcamSource
      && (source.mode === 'live-monitor' || recordingActive);
    const rtspStreamActive = isRtspSource && !poppedOut;
    const showTransportControls = Boolean(source) && isPlayable && !isLiveStream && !poppedOut;
    const canPopOut = popoutSupported && isPopoutEligibleSource(source);
    const canPictureInPicture = Boolean(getDocumentPictureInPicture()) && !poppedOut && isPopoutEligibleSource(source);
    // A browser without Document Picture-in-Picture (Firefox, Safari): a plain browser window, which
    // can be dragged to another screen. The video stays in this page and is drawn in that window.
    const canBrowserWindow = !isTauri() && !getDocumentPictureInPicture() && !poppedOut && isPopoutEligibleSource(source);

    const clockRef = useVideoClock(playerRef, Boolean(source) && !poppedOut);
    const {
      isPlaying,
      playbackRate,
      setIsPlaying,
      setPlaybackRate,
      handleSkip,
      handleTogglePlay,
      handleSetPlaybackRate,
    } = useTransportControls(playerRef, clockRef);
    // A collapsed floating panel is hidden, so Space must not start a video
    // the scout can only hear.
    const isVideoVisible = isOnScreen && (docked || !collapsed);
    const shuttle = useShuttleController(() => {
      const player = playerRef.current;
      if (!player) return null;
      return {
        getTime: () => player.getCurrentTime() ?? clockRef.current.getCurrentTime() ?? null,
        seek: (seconds, play) => player.seekTo(seconds, play),
        play: () => player.play(),
        pause: () => player.pause(),
        getRate: () => player.getPlaybackRate?.() ?? 1,
        setRate: (rate) => player.setPlaybackRate(rate),
      };
    }, ({ playing, rate }) => { setIsPlaying(playing); setPlaybackRate(rate); });
    useVideoPlaybackShortcut((showTransportControls || poppedOut) && isVideoVisible, () => {
      if (poppedOut) {
        void sendPopoutCommand({ type: 'toggle-play' });
      } else {
        handleTogglePlay();
      }
    }, poppedOut ? undefined : {
      skip: handleSkip,
      stepRate: (direction) => handleSetPlaybackRate(stepPlaybackRate(playbackRate, direction)),
      shuttle: shuttle.press,
      cancelShuttle: shuttle.cancel,
    });
    const webcamStream = useWebcamStream(
      isWebcamSource ? source.deviceId : undefined,
      webcamStreamActive,
    );
    const webcamRecording = useWebcamRecorder(
      webcamStream.stream,
      isWebcamSource && source.mode === 'recorded' && recordingActive,
      project.metadata.id,
    );
    const rtspStream = useRtspStream(
      isRtspSource ? source.url : undefined,
      rtspStreamActive,
    );

    const getEffectiveCurrentTime = useCallback(() => (
      poppedOut ? poppedOutTimeRef.current : clockRef.current.getCurrentTime() ?? undefined
    ), [poppedOut, clockRef]);

    useImperativeHandle(ref, () => ({
      seekTo(seconds: number, autoplay = false) {
        if (poppedOut) {
          void sendPopoutCommand({ type: 'seek', seconds, autoplay });
          return;
        }
        playerRef.current?.seekTo(seconds, autoplay);
        // The play button must show what the video is doing (a jump from the list of codes plays it).
        if (autoplay) setIsPlaying(true);
      },
      getCurrentTime() {
        return getEffectiveCurrentTime();
      },
    }), [poppedOut, getEffectiveCurrentTime, setIsPlaying]);

    useLayoutEffect(() => {
      if (docked || collapsed || hasStoredGeometry()) return;
      setGeometry(defaultGeometryOnCourt(ownSideOnRight));
    }, [docked, collapsed, ownSideOnRight]);

    // Re-clamp the panel back on-screen if the window shrinks (or the app
    // reopens on a smaller display) after geometry was persisted for a
    // larger one - otherwise the panel can end up stranded off-screen with
    // no way to drag it back.
    useEffect(() => {
      const handleResize = () => {
        setGeometry((current) => {
          const clamped = clampGeometry(current);
          if (clamped.x === current.x && clamped.y === current.y && clamped.width === current.width && clamped.height === current.height) {
            return current;
          }
          writeStoredGeometry(clamped);
          return clamped;
        });
      };
      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Keep the collapsed pill anchored just below the live scoreboard rather
    // than at a fixed screen position, since the header's height varies by
    // breakpoint/stage. Only applies to the floating pill - docked mode
    // shows a normal in-flow collapsed tile instead, needing no positioning.
    useEffect(() => {
      if (!collapsed || docked) return undefined;
      // Below the whole header (score + status line), at the left edge: the pill
      // must not cover the status text or the centred "drag the serve" hint.
      const measure = () => {
        const header = document.querySelector('.scouting-screen__header') ?? document.querySelector('.scouting-screen__scoreboard');
        if (!header) return;
        const rect = header.getBoundingClientRect();
        setCollapsedPosition({
          top: rect.bottom + COLLAPSED_TOGGLE_MARGIN,
          left: rect.left + COLLAPSED_PILL_INSET,
        });
      };
      measure();
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }, [collapsed, docked]);

    // The one-row live header keeps a place for the button: there it covers nothing. Read after
    // every render, because the header can change shape (court turned, window resized).
    useEffect(() => {
      setHeaderSlot(!docked && collapsed ? document.querySelector<HTMLElement>('[data-live-video-slot]') : null);
    });

    // While popped out, the local player is unmounted - track the popout
    // window's reported position so the game clock keeps working.
    useEffect(() => {
      if (!poppedOut) return undefined;
      const unlistenPromise = onPopoutTime((payload) => {
        poppedOutTimeRef.current = payload.seconds;
      });
      return () => { void unlistenPromise.then((unlisten) => unlisten()); };
    }, [poppedOut]);

    useEffect(() => {
      hasSeekedToResumeRef.current = false;
      setIsPlayable(false);
      setIsPlaying(false);
      setPlaybackRate(1);
    }, [sourceKey]);

    useEffect(() => () => {
      if (fileObjectUrl?.startsWith('blob:')) URL.revokeObjectURL(fileObjectUrl);
    }, [fileObjectUrl]);

    const handlePlayable = useCallback((playable: boolean) => {
      // A cloud link expires (about an hour on Drive and OneDrive): get a fresh one, keep the position.
      if (!playable && streamingFromCloudRef.current && cloudRenewalsRef.current < MAX_CLOUD_STREAM_RENEWALS) {
        cloudRenewalsRef.current += 1;
        renewCloudStreamRef.current();
        return;
      }
      if (playable && streamingFromCloudRef.current) cloudRenewalsRef.current = 0;
      setIsPlayable(playable);
      const resume = resumeAfterMoveRef.current;
      if (playable && resume) {
        resumeAfterMoveRef.current = null;
        hasSeekedToResumeRef.current = true;
        // A new YouTube player only accepts commands once its ready state
        // has rendered: retry briefly until it reports a position.
        let attempts = 0;
        const trySeek = () => {
          const player = playerRef.current;
          if (player && player.getCurrentTime() !== null) {
            player.seekTo(resume.seconds, resume.play);
            return;
          }
          if (attempts++ < 20) window.setTimeout(trySeek, 100);
        };
        window.setTimeout(trySeek, 0);
        return;
      }
      if (playable && !hasSeekedToResumeRef.current && typeof videoAnalysis.lastPlaybackPositionSeconds === 'number') {
        hasSeekedToResumeRef.current = true;
        playerRef.current?.seekTo(videoAnalysis.lastPlaybackPositionSeconds, false);
      }
    }, [videoAnalysis.lastPlaybackPositionSeconds]);

    // A video that has not loaded yet reports 0: saving that would lose the real position.
    const isPlayableRef = useRef(false);
    isPlayableRef.current = isPlayable;

    const persistVideoAnalysis = useCallback((patch: Partial<MatchVideoAnalysis>) => {
      // With the events being scouted: the match on screen can be a save behind
      // (an undo, a deleted code), and saving it alone would bring them back.
      const latestProject = withLiveMatchEvents(projectRef.current);
      const current = latestProject.videoAnalysis ?? createDefaultMatchVideoAnalysis();
      const nextProject: MatchProject = {
        ...latestProject,
        videoAnalysis: { ...current, ...patch, updatedAt: Date.now() },
        updatedAt: Date.now(),
      };
      return matchRepository.update(nextProject).then(setActiveProject);
    }, [setActiveProject]);

    // Once the recorder resolves the absolute temp-file path, attach it to
    // the source so it survives resume and can be reviewed later like a file.
    useEffect(() => {
      if (!isWebcamSource || source.mode !== 'recorded') return;
      if (webcamRecording.recordingPath && webcamRecording.recordingPath !== source.recordingPath) {
        persistVideoAnalysis({ source: { ...source, recordingPath: webcamRecording.recordingPath } });
      }
    }, [webcamRecording.recordingPath, isWebcamSource, source, persistVideoAnalysis]);

    // Periodically persist the last known playback position so a video
    // attached days ago resumes exactly where the user paused, even if the
    // app is closed without an explicit "pause" action.
    useEffect(() => {
      if (!source || (collapsed && !poppedOut)) return undefined;
      const intervalId = window.setInterval(() => {
        const time = getEffectiveCurrentTime();
        if (typeof time !== 'number' || !isPlayableRef.current) return;
        persistVideoAnalysis({
          lastPlaybackPositionSeconds: time,
          lastPlaybackAtIso: new Date().toISOString(),
        });
      }, POSITION_SAVE_INTERVAL_MS);
      return () => window.clearInterval(intervalId);
    }, [source, collapsed, poppedOut, getEffectiveCurrentTime, persistVideoAnalysis]);

    // Moving the panel to another layout (e.g. switching Tags <-> Court input)
    // remounts it; save the exact position so the resume-seek lands there
    // rather than up to one save interval earlier. Layout cleanup runs before
    // the child player's imperative handle is detached.
    const flushPositionRef = useRef<() => void>(() => undefined);
    flushPositionRef.current = () => {
      if (!source) return;
      const time = getEffectiveCurrentTime();
      if (typeof time !== 'number' || (!isPlayableRef.current && !poppedOut)) return;
      persistVideoAnalysis({
        lastPlaybackPositionSeconds: time,
        lastPlaybackAtIso: new Date().toISOString(),
      });
    };
    useLayoutEffect(() => () => flushPositionRef.current(), []);

    // A local file chosen in the match setup (or earlier here) is known only by its
    // name in the browser: reopen the remembered file, or stream the cloud copy.
    useEffect(() => {
      setStoredHandle(null);
      streamingFromCloudRef.current = false;
      cloudRenewalsRef.current = 0;
      if (source?.kind !== 'file' || resolveLocalVideoUrl(source.path, fileObjectUrl)) return undefined;
      let cancelled = false;
      void (async () => {
        // The file chosen earlier in this session, or the one remembered from a previous session.
        const restored = await restoreLocalVideoFile(project.metadata.id, source.fileName).catch(() => null);
        if (cancelled) return;
        if (restored?.kind === 'file') {
          setFileObjectUrl(URL.createObjectURL(restored.file));
          return;
        }
        if (restored?.kind === 'needs-permission') setStoredHandle(restored.handle);
        if (cloudSyncController.status.state === 'off') return;
        const url = await cloudVideoStreamUrl(project.metadata.id).catch(() => null);
        if (url && !cancelled) {
          streamingFromCloudRef.current = true;
          setFileObjectUrl(url);
        }
      })();
      return () => { cancelled = true; };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sourceKey, project.metadata.id]);

    renewCloudStreamRef.current = () => {
      const resumeAt = playerRef.current?.getCurrentTime() ?? null;
      void cloudVideoStreamUrl(project.metadata.id)
        .then((url) => {
          if (!url) {
            streamingFromCloudRef.current = false;
            setIsPlayable(false);
            return;
          }
          setFileObjectUrl(url);
          if (typeof resumeAt === 'number') window.setTimeout(() => playerRef.current?.seekTo(resumeAt, false), 800);
        })
        .catch(() => {
          streamingFromCloudRef.current = false;
          setIsPlayable(false);
        });
    };

    const reopenStoredVideo = async () => {
      if (!storedHandle) return;
      const file = await reopenStoredVideoFile(project.metadata.id, storedHandle);
      if (file === 'denied') return;
      setStoredHandle(null);
      // null: the file moved or was deleted; the remembered handle is forgotten.
      if (!file) return;
      rememberSessionVideoFile(project.metadata.id, file);
      setFileObjectUrl(URL.createObjectURL(file));
    };

    /** The same match video found again on this device: the sync points stay. */
    const relinkFile = (file: File | null, handle?: FileSystemFileHandle) => {
      if (!file) return;
      if (fileObjectUrl?.startsWith('blob:')) URL.revokeObjectURL(fileObjectUrl);
      setFileObjectUrl(URL.createObjectURL(file));
      setStoredHandle(null);
      streamingFromCloudRef.current = false;
      rememberSessionVideoFile(project.metadata.id, file);
      if (handle) rememberVideoFileHandle(project.metadata.id, handle);
      const patch = localVideoSourcePatch(videoAnalysis, { path: getFilePath(file), fileName: file.name }, { matchByName: true, betweenFiles: 'keep-sync' });
      if (!patch) return;
      void persistVideoAnalysis(patch).then(() => checkReplacedVideo(project.metadata.id, file.size));
    };

    const pickRelinkFile = async () => {
      const picked = await pickBrowserVideoFile();
      if (picked === 'unsupported') {
        relinkInputRef.current?.click();
        return;
      }
      if (picked) relinkFile(picked.file, picked.handle);
    };

    const handleFileSelected = (file: File | null) => {
      if (!file) return;
      if (fileObjectUrl) URL.revokeObjectURL(fileObjectUrl);
      setFileObjectUrl(URL.createObjectURL(file));
      rememberSessionVideoFile(project.metadata.id, file);
      // Another video starts from scratch; the file already linked keeps its sync points.
      const patch = localVideoSourcePatch(videoAnalysis, { path: getFilePath(file), fileName: file.name }, { matchByName: true, betweenFiles: 'reset' });
      if (!patch) return;
      void persistVideoAnalysis(patch).then(() => checkReplacedVideo(project.metadata.id, file.size));
    };

    // Desktop only: a real absolute path from the native dialog, not a File
    // object - sidesteps the browser <input>/blob-URL path entirely, which
    // never carries a resolvable filesystem path under Tauri.
    const handleOpenFilePicker = async () => {
      const path = await pickFilePath(VIDEO_FILE_DIALOG_FILTERS);
      if (!path) return; // user cancelled
      if (fileObjectUrl) {
        URL.revokeObjectURL(fileObjectUrl);
        setFileObjectUrl(null);
      }
      const patch = localVideoSourcePatch(videoAnalysis, { path }, { betweenFiles: 'reset' });
      if (!patch) return;
      void persistVideoAnalysis(patch).then(() => checkReplacedVideo(project.metadata.id, null, path));
    };

    const handleLoadYoutube = () => {
      // The same rules as Video analysis: loading the same video again keeps its sync points.
      const result = remoteVideoSourcePatch(videoAnalysis, youtubeUrlDraft);
      // Only YouTube here: the floating panel has no player for other links.
      if (!result.ok || result.patch.source?.kind !== 'youtube') {
        setYoutubeUrlError(true);
        return;
      }
      setYoutubeUrlError(false);
      void persistVideoAnalysis(result.patch);
      setYoutubeUrlDraft('');
      setActiveSourceMenu(null);
    };

    const handleLoadRtsp = () => {
      const url = rtspUrlDraft.trim();
      if (!/^rtsps?:\/\/.+/i.test(url)) {
        setRtspUrlError(true);
        return;
      }
      setRtspUrlError(false);
      persistVideoAnalysis({
        source: { kind: 'rtsp', url },
        syncPoints: [],
        lastPlaybackPositionSeconds: undefined,
        lastPlaybackAtIso: undefined,
      });
      setRtspUrlDraft('');
      setActiveSourceMenu(null);
    };

    const handleRemoveSource = () => {
      if (source?.kind === 'webcam') {
        setRecordingActive(false);
        if (source.recordingPath) {
          void deleteWebcamRecording(project.metadata.id).catch(() => {});
        }
      }
      if (source?.kind === 'rtsp') {
        void stopRtspRelay();
      }
      if (popoutWindowRef.current) {
        void popoutWindowRef.current.close();
      }
      setActiveSourceMenu(null);
      persistVideoAnalysis({
        source: undefined,
        syncPoints: [],
        lastPlaybackPositionSeconds: undefined,
        lastPlaybackAtIso: undefined,
      });
    };

    const handleOpenPopout = async () => {
      if (!isPopoutEligibleSource(source) || popoutWindowRef.current) {
        return;
      }
      const startAtSeconds = getEffectiveCurrentTime() ?? videoAnalysis.lastPlaybackPositionSeconds;

      // Register the ready handshake before creating the window so the init
      // payload can never be sent to a listener that isn't there yet.
      const unlistenReady = await onPopoutReady(() => {
        void sendPopoutInit({ source, startAtSeconds });
      });

      unlistenReadyRef.current = unlistenReady;

      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const win = new WebviewWindow(VIDEO_POPOUT_WINDOW_LABEL, {
        url: '#/video-popout',
        title: t('liveVideoPanelTitle'),
        width: 640,
        height: 400,
        resizable: true,
      });
      popoutWindowRef.current = win;
      setPoppedOut(true);

      const handleClosed = () => {
        unlistenReadyRef.current?.();
        unlistenReadyRef.current = null;
        popoutWindowRef.current = null;
        setPoppedOut(false);
        // Force the next handlePlayable (once the local player remounts) to
        // re-seek to the freshly-synced lastPlaybackPositionSeconds instead
        // of skipping the resume-seek because it already ran once, long
        // before the video was popped out.
        hasSeekedToResumeRef.current = false;
      };
      void win.once('tauri://destroyed', handleClosed);
      void win.once('tauri://error', handleClosed);
    };

    // Video moved to its own window: close the section here so the scouting buttons get the room
    // back, and open it again when the video comes back.
    const detached = poppedOut || pipWindow !== null;
    const wasDetachedRef = useRef(false);
    useEffect(() => {
      if (canCollapse && detached !== wasDetachedRef.current) onCollapsedChange(detached);
      wasDetachedRef.current = detached;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [detached]);

    const handleBringBack = () => {
      void popoutWindowRef.current?.close();
    };

    const rememberPlaybackForMove = () => {
      const seconds = getEffectiveCurrentTime() ?? videoAnalysis.lastPlaybackPositionSeconds;
      resumeAfterMoveRef.current = typeof seconds === 'number'
        ? { seconds, play: playerRef.current ? !playerRef.current.isPaused() : false }
        : null;
    };

    const handleOpenPictureInPicture = async () => {
      const api = getDocumentPictureInPicture();
      if (pipWindow) return;
      let pip: Window;
      if (api) {
        try {
          pip = await api.requestWindow({ width: 640, height: 400 });
        } catch {
          return;
        }
      } else {
        // Opened straight from the click, before anything else, or the browser blocks it as a popup.
        const opened = window.open('', 'ovs-live-video', 'popup=yes,width=640,height=400');
        if (!opened) {
          window.alert(t('liveVideoPopupBlocked'));
          return;
        }
        pip = opened;
        // The window has no picture-in-picture event: closing it is seen by looking at it.
        const watch = window.setInterval(() => {
          if (pip.closed) {
            window.clearInterval(watch);
            rememberPlaybackForMove();
            setPipWindow(null);
          }
        }, 500);
      }
      copyStyleSheets(pip.document);
      pip.document.title = t('liveVideoPanelTitle');
      pip.document.body.className = 'live-video-pip-body';
      pip.addEventListener('pagehide', () => {
        rememberPlaybackForMove();
        setPipWindow(null);
      }, { once: true });
      rememberPlaybackForMove();
      setPipWindow(pip);
    };

    const handleClosePictureInPicture = () => {
      pipWindow?.close();
    };

    // Space (and the configured shortcut) also works while the
    // picture-in-picture window has the focus.
    const togglePlayRef = useRef(handleTogglePlay);
    togglePlayRef.current = handleTogglePlay;
    useEffect(() => {
      if (!pipWindow) return undefined;
      const onKeyDown = (event: KeyboardEvent) => handleVideoPlaybackShortcut(
        event,
        () => togglePlayRef.current(),
        useVideoShortcutStore.getState().shortcut,
      );
      pipWindow.addEventListener('keydown', onKeyDown, true);
      const releaseFocus = releaseFocusFromVideoIframe(pipWindow);
      return () => {
        pipWindow.removeEventListener('keydown', onKeyDown, true);
        releaseFocus();
      };
    }, [pipWindow]);

    useEffect(() => releaseFocusFromVideoIframe(window), []);

    // Leaving live scouting closes the picture-in-picture window too.
    const pipWindowRef = useRef<Window | null>(null);
    pipWindowRef.current = pipWindow;
    useEffect(() => {
      const closeWithPage = () => pipWindowRef.current?.close();
      window.addEventListener('pagehide', closeWithPage);
      return () => {
        window.removeEventListener('pagehide', closeWithPage);
        pipWindowRef.current?.close();
      };
    }, []);

    // If this panel unmounts (e.g. navigating away from live scouting)
    // while popped out, close the now-orphaned popout window and release
    // the 'video-popout:ready' listener instead of leaking it for the rest
    // of the session.
    useEffect(() => () => {
      unlistenReadyRef.current?.();
      unlistenReadyRef.current = null;
      if (popoutWindowRef.current) {
        void popoutWindowRef.current.close();
      }
    }, []);

    const handleToggleWebcamSetup = () => {
      if (activeSourceMenu === 'webcam') {
        setActiveSourceMenu(null);
        return;
      }
      setActiveSourceMenu('webcam');
      void listVideoInputDevices().then(setWebcamDevices);
    };

    const handleStartWebcam = (mode: 'live-monitor' | 'recorded') => {
      const deviceLabel = webcamDevices.find((device) => device.deviceId === selectedDeviceId)?.label;
      persistVideoAnalysis({
        source: { kind: 'webcam', mode, deviceId: selectedDeviceId, deviceLabel },
        syncPoints: [],
        lastPlaybackPositionSeconds: undefined,
        lastPlaybackAtIso: undefined,
      });
      setActiveSourceMenu(null);
      if (mode === 'recorded') setRecordingActive(true);
    };

    useEffect(() => {
      if (!dragState) return undefined;

      // setGeometry() drives the visual drag on every move, but persisting to
      // localStorage on every pointermove is wasted I/O for a value only ever
      // read back on next mount - track the latest value in a closure var and
      // flush it once, on drag end (or on unmount if a drag is interrupted).
      let latestGeometry = dragState.startGeometry;

      const applyGeometry = (next: PanelGeometry) => {
        latestGeometry = next;
        setGeometry(next);
      };

      const handlePointerMove = (event: PointerEvent) => {
        const deltaX = event.clientX - dragState.startX;
        const deltaY = event.clientY - dragState.startY;
        // position: fixed is viewport-relative, so the panel can be dragged
        // anywhere on screen regardless of where it's mounted in the DOM.
        const bounds = { width: window.innerWidth, height: window.innerHeight };

        if (dragState.mode === 'move') {
          const nextX = Math.min(Math.max(0, dragState.startGeometry.x + deltaX), Math.max(0, bounds.width - dragState.startGeometry.width));
          const nextY = Math.min(Math.max(0, dragState.startGeometry.y + deltaY), Math.max(0, bounds.height - dragState.startGeometry.height));
          applyGeometry({ ...dragState.startGeometry, x: nextX, y: nextY });
        } else {
          // MIN_WIDTH/MIN_HEIGHT must win even when the viewport-remaining
          // space is smaller than the minimum (e.g. panel near the edge) -
          // Math.max applied outermost enforces the floor unconditionally,
          // accepting that the panel may extend slightly past the viewport
          // edge in that case rather than becoming unusably tiny.
          const nextWidth = Math.max(MIN_WIDTH, Math.min(dragState.startGeometry.width + deltaX, bounds.width - dragState.startGeometry.x));
          const nextHeight = Math.max(MIN_HEIGHT, Math.min(dragState.startGeometry.height + deltaY, bounds.height - dragState.startGeometry.y));
          applyGeometry({ ...dragState.startGeometry, width: nextWidth, height: nextHeight });
        }
      };

      const finishDrag = () => setDragState(null);

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
      return () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
        writeStoredGeometry(latestGeometry);
      };
    }, [dragState]);

    const handleHeaderPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragState({ mode: 'move', startX: event.clientX, startY: event.clientY, startGeometry: geometry });
    };

    const handleResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      setDragState({ mode: 'resize', startX: event.clientX, startY: event.clientY, startGeometry: geometry });
    };

    // Collapsing must not unmount the player: it's a visibility toggle, not
    // a "stop everything" action (see the streamActive comments above) - so
    // the panel stays mounted underneath the collapsed pill, just hidden via
    // CSS, keeping playerRef/the live MediaStream/RTCPeerConnection alive.
    // Docked mode always displays the video tile; collapsed only applies
    // to the optional floating window on smaller screens.
    const playerView = source ? (
      <div className={`live-video-panel__player-wrap${showTransportControls ? ' live-video-panel__player-wrap--app-transport' : ''}`}>
        <VideoPlayerView
          ref={playerRef}
          source={source}
          fileObjectUrl={fileObjectUrl}
          mediaStream={isWebcamSource ? webcamStream.stream : isRtspSource ? rtspStream.stream : undefined}
          controls={source.kind === 'youtube' ? false : !showTransportControls}
          muted={soundOff}
          onPlayable={handlePlayable}
        />
      </div>
    ) : null;
    const readPlayerTime = useCallback(() => playerRef.current?.getCurrentTime(), []);
    const readPlayerDuration = useCallback(() => playerRef.current?.getDuration?.(), []);
    const handleSeek = (seconds: number) => playerRef.current?.seekTo(seconds, isPlaying);
    // Experimental: the actions found in this video (Video analysis, local file), to jump between them.
    const autoSyncEnabled = useExperimentalFeaturesStore((state) => state.scoutingFeatures['video-auto-sync']);
    // The search is offered when a video file is given to the match (picked, found again or restored),
    // not every time the scouting opens: a panel that was already showing its video stays quiet.
    const [analysisMode, setAnalysisMode] = useState<'hidden' | 'offer' | 'wait' | 'background' | 'declined'>('hidden');
    const provideKey = `${sourceKey}|${fileObjectUrl ?? ''}`;
    const initialProvideKey = useRef(provideKey);
    useEffect(() => {
      if (provideKey === initialProvideKey.current || source?.kind !== 'file') return;
      let declined = false;
      try { declined = Boolean(window.sessionStorage.getItem(DECLINED_KEY + sourceKey)); } catch { /* asked again */ }
      setAnalysisMode((mode) => (mode === 'wait' || mode === 'background' ? mode : declined ? 'declined' : 'offer'));
    }, [provideKey, sourceKey, source?.kind]);
    const sceneCandidates = useSceneCandidates({
      enabled: autoSyncEnabled && source?.kind === 'file',
      matchId: project.metadata.id,
      source,
      fileObjectUrl,
    });
    const detectedActions = sceneCandidates.times;
    const startAnalysis = (mode: 'wait' | 'background', again = false) => { sceneCandidates.setBackground(mode === 'background'); setAnalysisMode(mode); if (again) sceneCandidates.restart(); else sceneCandidates.analyse(); };
    const declineAnalysis = () => {
      setAnalysisMode('declined');
      try { window.sessionStorage.setItem(DECLINED_KEY + sourceKey, '1'); } catch { /* asked again next time */ }
    };
    const unfinished = sceneCandidates.state === 'idle' || (sceneCandidates.state === 'ready' && !sceneCandidates.complete && sceneCandidates.reliableUntil > 0);
    // The count is checked against the points of the scoresheet (or of the recorded match): the same or more.
    const recordedPlay = recordedPlayOf(project);
    const actionsCheck = recordedPlay ? (() => {
      const found = sceneCandidates.times.length;
      const verdict = compareActionsWithRecord(found, recordedPlay, playerRef.current?.getDuration?.());
      const key = verdict === 'enough' ? 'videoActionsEnough' : verdict === 'fewer-short-video' ? 'videoActionsFewerShort' : 'videoActionsFewer';
      return <span className={`live-video-panel__auto-check live-video-panel__auto-check--${verdict}`}>{t(key, { found: String(found), points: String(recordedPlay.points), source: t(recordedPlay.source === 'referto' ? 'videoActionsSourceReferto' : 'videoActionsSourceRecord') })}</span>;
    })() : null;
    const analysisBanner = !autoSyncEnabled || source?.kind !== 'file' ? null : sceneCandidates.state === 'running' ? (
      <div className="live-video-panel__auto" role="status" aria-live="polite">
        <progress max={1} value={sceneCandidates.progress} />
        <span>{t('videoAutoSyncAnalyzing', { percent: String(Math.round(sceneCandidates.progress * 100)) })}</span>
        <span>{t('liveVideoAutoFound', { count: String(sceneCandidates.times.length) })}</span>
        {!sceneCandidates.background ? <button type="button" className="live-video-panel__speed-btn" onClick={() => sceneCandidates.setBackground(true)}>{t('liveVideoAutoToBackground')}</button> : null}
        <button type="button" className="live-video-panel__speed-btn" onClick={sceneCandidates.cancel}>{t('videoAutoSyncStop')}</button>
      </div>
    ) : sceneCandidates.state === 'ready' && sceneCandidates.complete && (analysisMode === 'wait' || analysisMode === 'background') ? (
      <div className="live-video-panel__auto" role="status">
        <span>{t('liveVideoAutoDone', { count: String(sceneCandidates.times.length) })}</span>
        {actionsCheck}
        <button type="button" className="live-video-panel__speed-btn" onClick={() => setAnalysisMode('hidden')}>{t('liveVideoActionsClose')}</button>
      </div>
    ) : sceneCandidates.state === 'ready' && sceneCandidates.complete && !sceneCandidates.ranHere && analysisMode === 'offer' ? (
      <div className="live-video-panel__auto" role="status">
        <span>{t('liveVideoAutoAlreadyDone', { count: String(sceneCandidates.times.length) })}</span>
        {actionsCheck}
        <button type="button" className="live-video-panel__speed-btn" onClick={() => startAnalysis('wait', true)}>{t('liveVideoAutoRedo')}</button>
        <button type="button" className="live-video-panel__speed-btn" onClick={declineAnalysis}>{t('liveVideoAutoNoThanks')}</button>
      </div>
    ) : unfinished && analysisMode === 'offer' ? (
      <div className="live-video-panel__auto">
        <span>{t('liveVideoAutoOffer')}</span>
        <button type="button" className="live-video-panel__speed-btn" onClick={() => startAnalysis('wait')}>{t('liveVideoAutoWait')}</button>
        <button type="button" className="live-video-panel__speed-btn" onClick={() => startAnalysis('background')}>{t('liveVideoAutoBackground')}</button>
        <button type="button" className="live-video-panel__speed-btn" onClick={declineAnalysis}>{t('liveVideoAutoNotNow')}</button>
      </div>
    ) : null;
    const [actionListOpen, setActionListOpen] = useState(false);
    const actionEntries = useMemo(() => {
      if (!actionListOpen) return [];
      const latest = withLiveMatchEvents(projectRef.current);
      const players = [...getMatchTeamSnapshot(latest, 'home').players.map((p) => ['home', p] as const), ...getMatchTeamSnapshot(latest, 'away').players.map((p) => ['away', p] as const)];
      const serves: ScoutedServe[] = [];
      // The video position of every entry that has one, to place the time-outs and ends of set between them.
      const positions: Array<number | null> = latest.events.map((event) => {
        const value = event.type === 'touch_recorded' ? event.touch.videoTimeSeconds : event.type === 'point_awarded' ? event.videoTimeSeconds : undefined;
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
      });
      const recorded: RecordedPause[] = [];
      latest.events.forEach((event, index) => {
        if (event.type === 'touch_recorded' && event.touch.skill === 'serve') {
          const seconds = positions[index];
          if (seconds === null) return;
          const jersey = players.find(([side, p]) => side === event.touch.teamSide && p.id === event.touch.playerId)?.[1].jerseyNumber;
          serves.push({ videoSeconds: seconds, code: buildDataVolleyTouchCode({ touch: event.touch, jerseyNumber: jersey }), setNumber: event.touch.setNumber, rallyNumber: event.touch.rallyNumber ?? 0 });
        } else if (event.type === 'timeout_called' || event.type === 'set_ended') {
          const after = positions.slice(0, index).reduce<number>((found, value) => (value === null ? found : value), Number.NEGATIVE_INFINITY);
          const before = positions.slice(index + 1).find((value): value is number => value !== null) ?? null;
          recorded.push({ kind: event.type === 'timeout_called' ? 'timeout' : 'setBreak', after, before });
        }
      });
      return buildDetectedActionList(detectedActions, serves, sceneCandidates.quiet, recorded, sceneCandidates.empty);
    }, [actionListOpen, detectedActions, sceneCandidates.quiet, sceneCandidates.empty]);
    const jumpToAction = (direction: 'next' | 'previous') => {
      const target = adjacentActionSeconds(detectedActions, playerRef.current?.getCurrentTime() ?? 0, direction);
      if (target !== null) playerRef.current?.seekTo(target, isPlaying);
    };
    const transportBar = showTransportControls ? (
      <VideoTransportBar
        isPlaying={isPlaying}
        playbackRate={playbackRate}
        onSkip={handleSkip}
        onTogglePlay={handleTogglePlay}
        onSetPlaybackRate={handleSetPlaybackRate}
        getCurrentTime={readPlayerTime}
        getDuration={readPlayerDuration}
        onSeek={handleSeek}
        onPreviousAction={detectedActions.length > 0 ? () => jumpToAction('previous') : undefined}
        onNextAction={detectedActions.length > 0 ? () => jumpToAction('next') : undefined}
        onOpenActionList={detectedActions.length > 0 ? () => setActionListOpen(true) : undefined}
        compact={!docked}
        isMuted={soundOff}
        onToggleMute={source?.kind === 'file' || source?.kind === 'url' || source?.kind === 'youtube' ? () => setSoundOff((current) => !current) : undefined}
      />
    ) : null;

    const collapsedToggle = (
      <button
        type="button"
        className={`live-video-panel__toggle live-video-panel__toggle--collapsed${headerSlot ? ' live-video-panel__toggle--in-header' : ''}`}
        style={headerSlot ? undefined : { top: collapsedPosition.top, left: collapsedPosition.left }}
        // With the video in its own window (that can get lost behind others) the button brings it back.
        onClick={() => { if (poppedOut) handleBringBack(); else if (pipWindow) handleClosePictureInPicture(); else onCollapsedChange(false); }}
        aria-label={detached ? t('liveVideoPanelBringBack') : t('liveVideoPanelToggle')}
        title={detached ? t('liveVideoPanelBringBack') : t('liveVideoPanelTitle')}
        data-label={detached ? t('liveVideoPanelBringBack') : t('liveVideoPanelTitle')}
      >
        <ActionIcon name="video" />
      </button>
    );

    return (
      <>
        {actionListOpen ? (
          <DetectedActionsPanel
            entries={actionEntries}
            getCurrentSeconds={() => playerRef.current?.getCurrentTime() ?? 0}
            onJump={(seconds, play) => playerRef.current?.seekTo(Math.max(0, seconds - ACTION_JUMP_LEAD_SECONDS), play ?? isPlaying)}
            onClose={() => setActionListOpen(false)}
            onRemove={sceneCandidates.dismissAction}
            onUndo={sceneCandidates.undoDismiss}
            onRedo={sceneCandidates.redoDismiss}
            onRestoreAll={sceneCandidates.restoreDismissed}
            removedCount={sceneCandidates.dismissedCount}
            canUndo={sceneCandidates.canUndoDismiss}
            canRedo={sceneCandidates.canRedoDismiss}
            getAvoidBox={() => {
              const box = containerRef.current?.getBoundingClientRect();
              return box && box.width > 0 && !pipWindow && !poppedOut ? { x: box.left, y: box.top, width: box.width, height: box.height } : null;
            }}
          />
        ) : null}
        {!docked && collapsed && (headerSlot ? createPortal(collapsedToggle, headerSlot) : collapsedToggle)}
        <div
          ref={containerRef}
          className={[
            'live-video-panel',
            docked ? 'live-video-panel--docked' : '',
            // Docked with no video: a compact strip with the source buttons, not an empty half column.
            docked && !source ? 'live-video-panel--empty' : '',
            !docked && collapsed ? 'live-video-panel--hidden' : '',
          ].filter(Boolean).join(' ')}
          style={docked ? undefined : { transform: `translate(${geometry.x}px, ${geometry.y}px)`, width: geometry.width, height: geometry.height }}
        >
        <div
          className="live-video-panel__header"
          onPointerDown={docked ? undefined : handleHeaderPointerDown}
        >
          <span className="live-video-panel__title">{t('liveVideoPanelTitle')}</span>
          {/* Floating: up here it takes no height from the picture, away from the close button. */}
          {!docked && source ? (
            <button
              type="button"
              className="live-video-panel__remove-link"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={handleRemoveSource}
            >
              {t('videoRemoveSource')}
            </button>
          ) : null}
          <div className="live-video-panel__header-actions">
            {canPictureInPicture && !pipWindow && (
              <button
                type="button"
                className="live-video-panel__collapse"
                title={t('liveVideoPanelPictureInPicture')}
                aria-label={t('liveVideoPanelPictureInPicture')}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => { void handleOpenPictureInPicture(); }}
              >
                <PictureInPictureIcon className="live-video-panel__icon live-video-panel__icon--small" />
              </button>
            )}
            {canBrowserWindow && !pipWindow && (
              <button
                type="button"
                className="live-video-panel__collapse"
                title={t('liveVideoPanelBrowserWindow')}
                aria-label={t('liveVideoPanelBrowserWindow')}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => { void handleOpenPictureInPicture(); }}
              >
                <PopoutIcon className="live-video-panel__icon live-video-panel__icon--small" />
              </button>
            )}
            {canPopOut && !poppedOut && (
              <button
                type="button"
                className="live-video-panel__collapse"
                title={t('liveVideoPanelPopout')}
                aria-label={t('liveVideoPanelPopout')}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={handleOpenPopout}
              >
                <PopoutIcon className="live-video-panel__icon live-video-panel__icon--small" />
              </button>
            )}
            {canCollapse && <button
              type="button"
              className="live-video-panel__collapse"
              onClick={() => onCollapsedChange(!collapsed)}
              aria-label={t('liveVideoPanelToggle')}
            >
              {docked ? '◀' : '✕'}
            </button>}
          </div>
        </div>

        <div className="live-video-panel__body">
          {source ? (
            <>
              {poppedOut ? (
                <div className="live-video-panel__popout-placeholder">
                  <p className="live-video-panel__hint">{t('liveVideoPanelPoppedOut')}</p>
                  <button type="button" className="btn-secondary btn-small" onClick={handleBringBack}>
                    {t('liveVideoPanelBringBack')}
                  </button>
                </div>
              ) : pipWindow ? (
                <>
                  <div className="live-video-panel__popout-placeholder">
                    <p className="live-video-panel__hint">{t(getDocumentPictureInPicture() ? 'liveVideoPanelInPictureInPicture' : 'liveVideoPanelInBrowserWindow')}</p>
                    <button type="button" className="btn-secondary btn-small" onClick={handleClosePictureInPicture}>
                      {t('liveVideoPanelBringBack')}
                    </button>
                  </div>
                  {createPortal(
                    <div className="live-video-pip">
                      {source.kind === 'youtube' ? (
                        <div className="live-video-panel__player-wrap">
                          <YouTubeFramePlayer ref={playerRef} videoId={source.videoId} onPlayable={handlePlayable} />
                        </div>
                      ) : playerView}
                      {analysisBanner}
                      <CourtCheck candidates={sceneCandidates} />
                      {transportBar}
                    </div>,
                    pipWindow.document.body,
                  )}
                </>
              ) : (
                <>
                  {playerView}
                  {!isPlayable && (
                    source.kind === 'file' && !isTauri() && !fileObjectUrl ? (
                      <div className="live-video-panel__relink">
                        <p className="live-video-panel__hint">
                          {t(storedHandle ? 'liveVideoReopenHint' : 'liveVideoRelinkHint', { name: source.fileName ?? source.path })}
                        </p>
                        {storedHandle ? (
                          <button type="button" className="btn-primary btn-small" onClick={() => void reopenStoredVideo()}>
                            {t('videoReopenStored')}
                          </button>
                        ) : null}
                        <button type="button" className="btn-secondary btn-small" onClick={() => void pickRelinkFile()}>
                          {t('videoRelink')}
                        </button>
                        <input
                          ref={relinkInputRef}
                          type="file"
                          accept="video/*"
                          hidden
                          onChange={(event) => { relinkFile(event.target.files?.[0] ?? null); event.target.value = ''; }}
                        />
                      </div>
                    ) : (
                      <p className="live-video-panel__hint">{t('videoMissing')}</p>
                    )
                  )}
                </>
              )}
              {isWebcamSource && webcamStream.error && (
                <p className="live-video-panel__error">
                  {t(
                    webcamStream.error === 'permission_denied' ? 'liveVideoPanelWebcamPermissionDenied'
                      : webcamStream.error === 'not_found' ? 'liveVideoPanelWebcamNotFound'
                        : webcamStream.error === 'not_readable' ? 'liveVideoPanelWebcamNotReadable'
                          : 'liveVideoPanelWebcamUnavailable',
                  )}
                </p>
              )}
              {isRtspSource && rtspStream.error && (
                <p className="live-video-panel__error">
                  {t(rtspStream.error === 'connect_failed' ? 'liveVideoPanelRtspConnectFailed' : 'liveVideoPanelRtspUnavailable')}
                </p>
              )}
              {/* Transport and source buttons share one row: on a short
                  screen every row taken here is taken from the picture. */}
              <div className="live-video-panel__footer">
              {!pipWindow && analysisBanner}
              {!pipWindow && <CourtCheck candidates={sceneCandidates} />}
              {!pipWindow && transportBar}
              {isWebcamSource && source.mode === 'recorded' && (
                recordingActive ? (
                  <button type="button" className="btn-secondary btn-small" onClick={() => setRecordingActive(false)}>
                    {t('liveVideoPanelWebcamStopRecording')}
                  </button>
                ) : (
                  <button type="button" className="btn-primary btn-small" onClick={() => setRecordingActive(true)}>
                    {t('liveVideoPanelWebcamRecord')}
                  </button>
                )
              )}
              {source.kind === 'file' && !videoAnalysis.cloudCopy
                && cloudSyncController.status.state !== 'off' && canUploadVideos() ? (
                <button type="button" className="btn-secondary btn-small" onClick={() => void askToUploadMatchVideo(project.metadata.id, true)}>
                  {t('videoUploadToCloud')}
                </button>
              ) : null}
              {docked ? (
                <button type="button" className="btn-secondary btn-small live-video-panel__remove" onClick={handleRemoveSource}>
                  {t('videoRemoveSource')}
                </button>
              ) : null}
              </div>
            </>
          ) : (
            <div className="live-video-panel__source-picker">
              <div className="live-video-panel__empty" role="status">
                <NoVideoIcon className="live-video-panel__empty-icon" />
                <p>{t('videoMissing')}</p>
              </div>
              <div className="live-video-panel__source-menu">
                {isTauri() ? (
                  <button
                    type="button"
                    className="live-video-panel__source-menu-btn"
                    title={t('videoChooseFile')}
                    aria-label={t('videoChooseFile')}
                    onClick={() => void handleOpenFilePicker()}
                  >
                    <FolderIcon className="live-video-panel__icon" />
                  </button>
                ) : (
                  <label
                    className="live-video-panel__source-menu-btn"
                    title={t('videoChooseFile')}
                  >
                    <FolderIcon className="live-video-panel__icon" />
                    <input
                      type="file"
                      accept="video/*"
                      className="live-video-panel__file-input"
                      aria-label={t('videoChooseFile')}
                      onChange={(event) => handleFileSelected(event.target.files?.[0] ?? null)}
                    />
                  </label>
                )}
                <button
                  type="button"
                  className="live-video-panel__source-menu-btn"
                  title={t('videoSourceYoutube')}
                  aria-label={t('videoSourceYoutube')}
                  onClick={() => setActiveSourceMenu((current) => (current === 'youtube' ? null : 'youtube'))}
                >
                  <YoutubeIcon className="live-video-panel__icon" />
                </button>
                {webcamSupported && (
                  <button
                    type="button"
                    className="live-video-panel__source-menu-btn"
                    title={t('videoSourceWebcam')}
                    aria-label={t('videoSourceWebcam')}
                    onClick={handleToggleWebcamSetup}
                  >
                    <WebcamIcon className="live-video-panel__icon" />
                  </button>
                )}
                {rtspSupported && (
                  <button
                    type="button"
                    className="live-video-panel__source-menu-btn"
                    title={t('videoSourceRtsp')}
                    aria-label={t('videoSourceRtsp')}
                    onClick={() => setActiveSourceMenu((current) => (current === 'rtsp' ? null : 'rtsp'))}
                  >
                    <RtspIcon className="live-video-panel__icon" />
                  </button>
                )}
              </div>

              {activeSourceMenu === 'youtube' && (
                <form className="live-video-panel__youtube-picker" onSubmit={(event) => { event.preventDefault(); handleLoadYoutube(); }}>
                  <input
                    type="text"
                    value={youtubeUrlDraft}
                    placeholder={t('videoYoutubeUrlPlaceholder')}
                    onChange={(event) => {
                      setYoutubeUrlDraft(event.target.value);
                      setYoutubeUrlError(false);
                    }}
                  />
                  <button type="submit" className="btn-primary btn-small">
                    {t('videoLoadYoutube')}
                  </button>
                </form>
              )}
              {activeSourceMenu === 'youtube' && youtubeUrlError && <p className="live-video-panel__error">{t('videoInvalidYoutubeUrl')}</p>}

              {activeSourceMenu === 'webcam' && (
                <div className="live-video-panel__webcam-picker">
                  {webcamDevices.length > 1 && (
                    <select
                      value={selectedDeviceId ?? ''}
                      onChange={(event) => setSelectedDeviceId(event.target.value || undefined)}
                    >
                      {webcamDevices.map((device) => (
                        <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
                      ))}
                    </select>
                  )}
                  <div className="live-video-panel__webcam-actions">
                    <button type="button" className="btn-secondary btn-small" onClick={() => handleStartWebcam('live-monitor')}>
                      {t('liveVideoPanelWebcamLiveMonitor')}
                    </button>
                    <button type="button" className="btn-primary btn-small" onClick={() => handleStartWebcam('recorded')}>
                      {t('liveVideoPanelWebcamRecord')}
                    </button>
                  </div>
                </div>
              )}

              {activeSourceMenu === 'rtsp' && (
                <form className="live-video-panel__youtube-picker" onSubmit={(event) => { event.preventDefault(); handleLoadRtsp(); }}>
                  <input
                    type="text"
                    value={rtspUrlDraft}
                    placeholder={t('videoRtspUrlPlaceholder')}
                    onChange={(event) => {
                      setRtspUrlDraft(event.target.value);
                      setRtspUrlError(false);
                    }}
                  />
                  <button type="submit" className="btn-primary btn-small">
                    {t('videoLoadRtsp')}
                  </button>
                </form>
              )}
              {activeSourceMenu === 'rtsp' && rtspUrlError && <p className="live-video-panel__error">{t('videoInvalidRtspUrl')}</p>}
            </div>
          )}
        </div>

          {!docked && <div className="live-video-panel__resize-handle" onPointerDown={handleResizePointerDown} />}
        </div>
      </>
    );
  },
);
