import { VideoPaddingControl } from './VideoPaddingControl';
import type { PlayerRoleLookup } from '@src/domain/lineup/setter-after-substitution';
import { createPlayerRoleLookup } from '@src/features/scouting/model/player-roles';
import { SyncPointsTable } from './SyncPointsTable';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from '@src/i18n';
import type { TranslationKey } from '@src/i18n';
import { matchRepository } from '@src/infrastructure/repositories';
import type { MatchProject } from '@src/domain/match/types';
import { getMatchTeamSnapshot } from '@src/domain/match';
import type { SkillType, TeamSide } from '@src/domain/common/enums';
import {
  createDefaultMatchVideoAnalysis,
  toggleStarredTouchId,
  type MatchVideoAnalysis,
  type PointNote,
  type PointNoteTag,
  type VideoRallyTimingMode,
  type VideoSyncInterpolation,
  type VideoSyncPoint,
  type VideoSyncPointScope,
} from '@src/domain/video/types';
import { addPointNote, createPointNote, deletePointNote, updatePointNote } from '@src/domain/video/point-notes';
import { PointNoteModal } from '@src/features/scouting/components/PointNoteModal';
import type { MatchEvent } from '@src/domain/events/types';
import { buildDataVolleyTouchCode } from '@src/features/scouting/model/datavolley-code';
import {
  buildTouchClockMap,
  buildVideoEventIndex,
  computeEntryVideoSeconds,
  createApproximateTimeCheck,
  rallyScopedSyncApplies,
  resolveIndexSyncPoints,
  type VideoEventEntry,
  type VideoEventIndex,
} from './video-event-index';
import { buildRapidSyncQueue, getRallyScopeEndClock } from './rapid-sync';
import { VideoFilterPresets } from './VideoFilterPresets';
import { createPortal } from 'react-dom';
import { AnalysisTransportBar, playerControlKeys, playerShuttleTarget } from './AnalysisTransportBar';
import { ClipSizeSelect } from './ClipSizeSelect';
import { ClipSubtitleControls } from './ClipSubtitleControls';
import { ClipSubtitleOverlay } from './ClipSubtitleOverlay';
import { readableSubtitle, readClipSubtitleMode, readClipBurnIn, readMatchInfoExport, readMatchInfoView, readViewSubtitles, saveClipSubtitleMode, saveClipBurnIn, saveMatchInfoExport, saveMatchInfoView, saveViewSubtitles, type ClipSubtitleMode } from './clip-subtitle';
import { matchCaption, setsWonBeforeEachSet } from './match-caption';
import { readSubtitleScale, saveSubtitleScale } from './clip-subtitle';
import { readClipSizePreset, readClipWithAudio, saveClipSizePreset, saveClipWithAudio, type ClipSizePreset } from './clip-size-preset';
import { useVideoSequence } from './use-video-sequence';
import { useShuttleController } from '@src/features/scouting/live/video/video-shuttle';
import { useDetachedVideoWindow } from './use-detached-video-window';
import { VIDEO_COLUMNS, sortVideoEntriesByColumn, type VideoColumnContext, type VideoColumnId } from './video-event-columns';
import { VideoEventsTable, readVideoColumns } from './VideoEventsTable';
import { VideoEventRow, type VideoEventRowActions } from './VideoEventTableRow';
import { FineTuningBar } from './FineTuningBar';
import { nudgeActionSyncPoint } from './video-fine-tuning';
import { cycleSyncPointScope, isAnchorSyncPoint } from './video-sync';
import { buildClipIntervals, totalClipDurationSeconds, type ClipExportProgress } from './clip-export';
import { isClipExportAbort } from './media-recorder-exporter';
import { isSidecarExportCancelled } from './ffmpeg-sidecar-exporter';
import { canExportLocalClips, findMatchVideoForExport, runClipExport, type ClipExportBackend, type ClipExportPart } from './clip-export-runner';
import { useRememberedState } from '@src/lib/hooks/useRememberedState';
import { useVideoSource } from './useVideoSource';
import { VideoCloudStatus, VideoFileInput, VideoMissingResource, VideoSourceSetup } from './VideoSourcePanels';
import { buildYouTubePlaylistClips } from './youtube-playlist';
import {
  useYouTubeSourceNotice,
  YouTubePlaylistActions,
  YouTubeSourceHelpButton,
  YouTubeSourceNotice,
} from './YouTubePlaylistTools';
import { useVideoPlaybackShortcut } from '@src/features/scouting/live/video/use-video-playback-shortcut';
import { VideoPlayerView, togglePlayerPlayback, type VideoPlayerHandle } from './VideoPlayerView';
import './video-analysis.css';
import { formatDisplayDate } from '@src/lib/utils/local-date';
import {
  annotateVideoEntries,
  availableCombinationCodes,
  availableSetterCalls,
  availableVideoFilters,
  applyVideoChainFilters,
  createDefaultVideoChainFilters,
  pruneVideoChainPlayers,
  type VideoChainFilters,
  type VideoTeamScope,
} from './video-chain-filters';
import { VideoChainFilterPanel } from './VideoChainFilterPanel';

// ── Local types ──────────────────────────────────────────────────────────────

type MultiVideoEventEntry = VideoEventEntry & {
  projectId: string;
  opponentName: string;
  matchLabel: string;
  /** Rally identity across matches, for the chain filters. */
  matchKey: string;
  /** Side of the team studied in this match. */
  focusSide: TeamSide;
};

type MultiVideoFilters = VideoChainFilters & {
  opponentProjectId: 'all' | string;
};

interface ProjectRecord {
  project: MatchProject;
  opponentName: string;
  /** "vs Opponent · date": two matches against the same team stay distinguishable. */
  matchLabel: string;
  focusSide: TeamSide;
  index: VideoEventIndex;
  /** The match's sync points as playback uses them (see `resolveIndexSyncPoints`). */
  syncPoints: VideoSyncPoint[];
  /** True for an action whose video time is only a guess (see `createApproximateTimeCheck`). */
  isApproximateTime: (entry: Pick<VideoEventEntry, 'touchId' | 'setNumber' | 'rallyNumber'>) => boolean;
}

// ── Constants ────────────────────────────────────────────────────────────────

const SKILL_LABEL_KEYS: Partial<Record<SkillType, TranslationKey>> = {
  serve: 'skillServe',
  receive: 'skillReceive',
  set: 'skillSet',
  attack: 'skillAttack',
  block: 'skillBlock',
  dig: 'skillDig',
  freeball: 'skillFreeball',
  cover: 'skillCover',
};

// ── Helpers ──────────────────────────────────────────────────────────────────

function getFocusTeamSide(project: MatchProject, focusTeamId?: string, focusTeamName?: string): TeamSide {
  if (focusTeamId) {
    return project.homeSelection.archivedTeamId === focusTeamId ? 'home' : 'away';
  }
  const name = (focusTeamName ?? '').toLowerCase().trim();
  return project.homeTeam.name.toLowerCase().trim() === name ? 'home' : 'away';
}

function sanitizeName(value: string): string {
  return value.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}

// ── Component ────────────────────────────────────────────────────────────────

export interface MultiVideoAnalysisPanelProps {
  projects: MatchProject[];
  focusTeamId?: string;
  focusTeamName?: string;
  /** A touch to play as the panel opens (from another analysis): its match and touch. */
  playRequest?: { projectId: string; touchId: string } | null;
  onPlayRequestHandled?: () => void;
}

/**
 * One index per match and timing mode: every change to a match's video
 * analysis (a star, a sync point) would otherwise rebuild them all.
 */
const videoEventIndexCache = new WeakMap<readonly MatchEvent[], Map<string, VideoEventIndex>>();
const touchClockMapCache = new WeakMap<VideoEventIndex, Map<string, number | null>>();

function getCachedVideoEventIndex(events: readonly MatchEvent[], rallyTimingMode: VideoRallyTimingMode | undefined, roleOf?: PlayerRoleLookup): VideoEventIndex {
  let byMode = videoEventIndexCache.get(events);
  if (!byMode) {
    byMode = new Map();
    videoEventIndexCache.set(events, byMode);
  }
  const key = rallyTimingMode ?? 'auto';
  let index = byMode.get(key);
  if (!index) {
    index = buildVideoEventIndex(events, { rallyTimingMode, roleOf });
    byMode.set(key, index);
  }
  return index;
}

function getCachedTouchClockMap(index: VideoEventIndex): Map<string, number | null> {
  let clocks = touchClockMapCache.get(index);
  if (!clocks) {
    clocks = buildTouchClockMap(index);
    touchClockMapCache.set(index, clocks);
  }
  return clocks;
}

const multiEntryIdOf = (entry: MultiVideoEventEntry) => `${entry.projectId}:${entry.touchId}`;

export function MultiVideoAnalysisPanel({ projects, focusTeamId, focusTeamName, playRequest, onPlayRequestHandled }: MultiVideoAnalysisPanelProps) {
  const { t, locale } = useTranslation();
  const playerRef = useRef<VideoPlayerHandle | null>(null);
  const clipTimerRef = useRef<number | null>(null);
  const pendingPlayRef = useRef<{ entry: MultiVideoEventEntry; advance: boolean } | null>(null);

  // ── Active project ──────────────────────────────────────────────────────────
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => {
    const withVideo = projects.find((p) => p.videoAnalysis?.source);
    return (withVideo ?? projects[0])?.metadata.id ?? null;
  });

  // ── Per-project video analysis overrides (calibration changes) ──────────────
  const [vaOverrides, setVaOverrides] = useState<Map<string, MatchVideoAnalysis>>(() => new Map());

  // ── Calibration ─────────────────────────────────────────────────────────────
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [calibrationTarget, setCalibrationTarget] = useState<MultiVideoEventEntry | null>(null);
  const [calibrationVideoError, setCalibrationVideoError] = useState(false);

  // ── Filters & playback ──────────────────────────────────────────────────────
  // The team studied by default, as before; its opponents are one choice away.
  // The filters are still there when the user comes back from another tab.
  const [filters, setFilters] = useRememberedState<MultiVideoFilters>(
    'multi-video-analysis',
    `${projects.map((project) => project.metadata.id).join(',')}|${focusTeamId ?? focusTeamName ?? ''}`,
    () => ({
      ...createDefaultVideoChainFilters(),
      team: 'focus',
      opponentProjectId: 'all',
    }),
  );
  const [showStarredOnly, setShowStarredOnly] = useState(false);
  const [soundOff, setSoundOff] = useState(false);
  const [showNotesOnly, setShowNotesOnly] = useState(false);
  const [noteModalState, setNoteModalState] = useState<{ entry: MultiVideoEventEntry; note?: PointNote } | null>(null);
  const [sortKey, setSortKey] = useState<VideoColumnId>('time');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [tableColumns, setTableColumns] = useState<VideoColumnId[]>(readVideoColumns);
  const entrySequence = useVideoSequence<MultiVideoEventEntry>('multi', multiEntryIdOf);
  const onSortColumn = (column: VideoColumnId) => {
    entrySequence.reset();
    if (column === sortKey) setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(column); setSortDirection('asc'); }
  };
  const [selectedTouchId, setSelectedTouchId] = useState<string | null>(null);
  const [autoAdvance, setAutoAdvance] = useState(false);
  const [isSequencePlaying, setIsSequencePlaying] = useState(false);
  const [paddingBefore, setPaddingBefore] = useState(3);
  const [paddingAfter, setPaddingAfter] = useState(1);

  // ── Export ──────────────────────────────────────────────────────────────────
  const [exportProgress, setExportProgress] = useState<ClipExportProgress | null>(null);
  const [exportError, setExportError] = useState(false);
  const [exportSavedPath, setExportSavedPath] = useState<string | null>(null);
  const [clipSize, setClipSizeState] = useState<ClipSizePreset>(readClipSizePreset);
  const [exportSizeNote, setExportSizeNote] = useState(false);
  const [exportSeparateFiles, setExportSeparateFiles] = useState(false);
  /** Matches with actions left out of the last export, each with how many. */
  const [exportSkipped, setExportSkipped] = useState<string | null>(null);
  const [clipSubtitleMode, setClipSubtitleModeState] = useState<ClipSubtitleMode>(readClipSubtitleMode);
  const [viewSubtitles, setViewSubtitlesState] = useState(readViewSubtitles);
  const setClipSubtitleMode = (mode: ClipSubtitleMode) => { saveClipSubtitleMode(mode); setClipSubtitleModeState(mode); };
  const setViewSubtitles = (on: boolean) => { saveViewSubtitles(on); setViewSubtitlesState(on); };
  const [infoView, setInfoViewState] = useState(readMatchInfoView);
  const [infoExport, setInfoExportState] = useState(readMatchInfoExport);
  const [burnIn, setBurnInState] = useState(readClipBurnIn);
  const [burnNote, setBurnNote] = useState(false);
  const [subtitleScale, setSubtitleScaleState] = useState(readSubtitleScale);
  const setSubtitleScale = (scale: number) => { saveSubtitleScale(scale); setSubtitleScaleState(scale); };
  const [withAudio, setWithAudioState] = useState(readClipWithAudio);
  const setWithAudio = (on: boolean) => { saveClipWithAudio(on); setWithAudioState(on); };
  const setBurnIn = (on: boolean) => { saveClipBurnIn(on); setBurnInState(on); };
  const setInfoView = (on: boolean) => { saveMatchInfoView(on); setInfoViewState(on); };
  const setInfoExport = (on: boolean) => { saveMatchInfoExport(on); setInfoExportState(on); };
  const setClipSize = (preset: ClipSizePreset) => {
    saveClipSizePreset(preset);
    setClipSizeState(preset);
  };
  const [exportBackend, setExportBackend] = useState<ClipExportBackend | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const youtubeNotice = useYouTubeSourceNotice();

  // ── Derived: project records ────────────────────────────────────────────────

  const projectRecords = useMemo<ProjectRecord[]>(
    () => projects.map((project) => {
      const focusSide = getFocusTeamSide(project, focusTeamId, focusTeamName);
      const opponentName = focusSide === 'home' ? project.awayTeam.name : project.homeTeam.name;
      const date = formatDisplayDate(project.metadata.playedAt);
      const matchLabel = `vs ${opponentName}${date ? ` · ${date}` : ''}`;
      const va = vaOverrides.get(project.metadata.id) ?? project.videoAnalysis;
      const index = getCachedVideoEventIndex(project.events, va?.rallyTimingMode, createPlayerRoleLookup(project));
      return {
        project,
        opponentName,
        matchLabel,
        focusSide,
        index,
        // A sync point keeps marking its action even when the timing mode moves that action's clock.
        syncPoints: resolveIndexSyncPoints(va?.syncPoints ?? [], index, getCachedTouchClockMap(index)),
        isApproximateTime: createApproximateTimeCheck(index, va?.syncPoints ?? []),
      };
    }),
    [projects, focusTeamId, focusTeamName, vaOverrides],
  );


  const getProjectVideoAnalysis = useCallback((projectId: string): MatchVideoAnalysis => {
    const va = vaOverrides.get(projectId)
      ?? projects.find((p) => p.metadata.id === projectId)?.videoAnalysis
      ?? createDefaultMatchVideoAnalysis();
    return { ...va, starredTouchIds: va.starredTouchIds ?? [] };
  }, [vaOverrides, projects]);

  const activeVideoAnalysis = useMemo(
    () => (activeProjectId ? getProjectVideoAnalysis(activeProjectId) : createDefaultMatchVideoAnalysis()),
    [activeProjectId, getProjectVideoAnalysis],
  );
  const activeSource = activeVideoAnalysis.source;

  // ── Derived: merged entries ────────────────────────────────────────────────

  // Both teams of every match: the team filter picks the team studied (default) or its
  // opponents, and the chain can look at either side of the rally.
  const allEntries = useMemo<MultiVideoEventEntry[]>(
    () => projectRecords.flatMap(({ project, opponentName, matchLabel, focusSide, index }) =>
      index.entries.map((e) => ({ ...e, projectId: project.metadata.id, opponentName, matchLabel, matchKey: project.metadata.id, focusSide }))
    ),
    [projectRecords],
  );
  const chainEntries = useMemo(() => annotateVideoEntries(allEntries), [allEntries]);
  const setterCalls = useMemo(() => availableSetterCalls(chainEntries), [chainEntries]);
  const availableFilters = useMemo(() => availableVideoFilters(chainEntries), [chainEntries]);
  const combinationCodes = useMemo(() => availableCombinationCodes(chainEntries), [chainEntries]);
  // Rallies in which each athlete touched the ball, over the matches shown.
  const ralliesByPlayer = useMemo(() => {
    const byRally = new Map<string, Set<string>>();
    chainEntries.forEach((item) => {
      if (!item.entry.playerId) return;
      const players = byRally.get(item.rallyKey) ?? new Set<string>();
      players.add(item.entry.playerId);
      byRally.set(item.rallyKey, players);
    });
    const counts = new Map<string, number>();
    byRally.forEach((players) => players.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1)));
    return counts;
  }, [chainEntries]);

  const availableSetNumbers = useMemo<number[]>(() => {
    if (filters.opponentProjectId !== 'all') {
      const rec = projectRecords.find((r) => r.project.metadata.id === filters.opponentProjectId);
      return rec ? rec.index.setNumbers : [];
    }
    const all = new Set<number>();
    projectRecords.forEach((r) => r.index.setNumbers.forEach((n) => all.add(n)));
    return [...all].sort((a, b) => a - b);
  }, [filters.opponentProjectId, projectRecords]);

  const playersById = useMemo(() => {
    const map = new Map<string, { jerseyNumber: number | string; name: string; firstName?: string; lastName?: string }>();
    // Both teams: the list can show the opponents' actions too.
    projectRecords.forEach(({ project }) => {
      [...getMatchTeamSnapshot(project, 'home').players, ...getMatchTeamSnapshot(project, 'away').players].forEach((player) => {
        map.set(player.id, {
          jerseyNumber: player.jerseyNumber,
          name: [player.firstName, player.lastName].filter(Boolean).join(' ') || `#${player.jerseyNumber}`,
          firstName: player.firstName,
          lastName: player.lastName,
        });
      });
    });
    return map;
  }, [projectRecords]);

  const getPlayerLabel = useCallback(
    (playerId: string) => {
      const player = playersById.get(playerId);
      return player ? `${player.jerseyNumber} ${player.name}` : '';
    },
    [playersById],
  );


  // Starred actions of every match, match by match, exported independently of
  // whatever opponent/set/skill filters are currently active.
  const starredEntries = useMemo<MultiVideoEventEntry[]>(() => {
    const starredByProject = new Map(projects.map(({ metadata }) => [metadata.id, new Set(getProjectVideoAnalysis(metadata.id).starredTouchIds)]));
    return allEntries.filter((entry) => starredByProject.get(entry.projectId)?.has(entry.touchId));
  }, [allEntries, projects, getProjectVideoAnalysis]);

  // ── Video time computation ──────────────────────────────────────────────────

  const getEntryVideoSeconds = useCallback((entry: MultiVideoEventEntry) => {
    const rec = projectRecords.find((r) => r.project.metadata.id === entry.projectId);
    if (!rec) return null;
    const va = getProjectVideoAnalysis(entry.projectId);
    return computeEntryVideoSeconds(entry, rec.syncPoints, rec.index.clockDomain, va.syncInterpolation ?? 'step', va.skillOffsets);
  }, [projectRecords, getProjectVideoAnalysis]);

  const getEntryCode = useCallback((entry: VideoEventEntry) => buildDataVolleyTouchCode({
    touch: entry.touch,
    jerseyNumber: entry.playerId ? playersById.get(entry.playerId)?.jerseyNumber : undefined,
  }), [playersById]);

  // What a table column reads about an action: also what the sort of the list goes by.
  const chainItemByEntry = useMemo(() => new Map(chainEntries.map((item) => [item.entry as VideoEventEntry, item])), [chainEntries]);
  const columnContextOf = useCallback((entry: VideoEventEntry): VideoColumnContext => {
    const multi = entry as MultiVideoEventEntry;
    const record = projectRecords.find((r) => r.project.metadata.id === multi.projectId);
    const seconds = getEntryVideoSeconds(multi);
    const home = record ? getMatchTeamSnapshot(record.project, 'home').name : '';
    const away = record ? getMatchTeamSnapshot(record.project, 'away').name : '';
    return {
      entry,
      item: chainItemByEntry.get(entry),
      seconds,
      approximate: seconds !== null && (record?.isApproximateTime(multi) ?? false),
      playerName: entry.playerId ? playersById.get(entry.playerId)?.name ?? '' : '',
      teamName: (entry.teamSide === 'home' ? home : away) || t(entry.teamSide === 'home' ? 'homeTeam' : 'awayTeam'),
      code: getEntryCode(entry),
      matchLabel: multi.matchLabel,
    };
  }, [projectRecords, getEntryVideoSeconds, chainItemByEntry, playersById, getEntryCode, t]);

  const filteredEntries = useMemo<MultiVideoEventEntry[]>(() => {
    let entries = chainEntries;
    if (filters.opponentProjectId !== 'all') {
      entries = entries.filter((item) => item.entry.projectId === filters.opponentProjectId);
    }
    // The set filter is only meaningful when a specific match is chosen.
    const effectiveFilters: VideoChainFilters = {
      ...filters,
      setNumbers: filters.opponentProjectId !== 'all' ? filters.setNumbers : [],
    };
    const filtered = applyVideoChainFilters(entries, effectiveFilters);
    const column = VIDEO_COLUMNS.find((candidate) => candidate.id === sortKey) ?? VIDEO_COLUMNS[0];
    const sorted = sortVideoEntriesByColumn(filtered, column, sortDirection, columnContextOf) as MultiVideoEventEntry[];
    const kept = sorted.filter((entry) => {
      const va = getProjectVideoAnalysis(entry.projectId);
      if (showStarredOnly && !va.starredTouchIds.includes(entry.touchId)) return false;
      if (showNotesOnly && !(va.notes ?? []).some((n) => n.touchId === entry.touchId)) return false;
      return true;
    });
    // The order the user chose by hand wins over the column order.
    return entrySequence.apply(kept);
  }, [chainEntries, filters, sortKey, sortDirection, columnContextOf, showStarredOnly, showNotesOnly, getProjectVideoAnalysis, entrySequence]);

  const filteredEntriesRef = useRef(filteredEntries);
  useEffect(() => { filteredEntriesRef.current = filteredEntries; }, [filteredEntries]);

  // ── Video analysis persistence ──────────────────────────────────────────────

  const persistVideoAnalysis = useCallback((projectId: string, patch: Partial<MatchVideoAnalysis>) => {
    const current = getProjectVideoAnalysis(projectId);
    const next: MatchVideoAnalysis = { ...current, ...patch, updatedAt: Date.now() };
    setVaOverrides((prev) => new Map(prev).set(projectId, next));
    const proj = projects.find((p) => p.metadata.id === projectId);
    if (!proj) return;
    void matchRepository.update({ ...proj, videoAnalysis: next, updatedAt: Date.now() });
  }, [getProjectVideoAnalysis, projects]);

  // ── Video source of the active match ────────────────────────────────────────
  // The same life cycle as the single-match panel (local file found again on this device, copy in
  // the cloud, link): see useVideoSource. It follows the active match.

  // playEntryRef keeps the latest playEntry for the play requested before the video was ready.
  const playEntryRef = useRef<((entry: MultiVideoEventEntry, advance: boolean) => void) | null>(null);

  const video = useVideoSource({
    projectId: activeProjectId,
    videoAnalysis: activeVideoAnalysis,
    persist: (patch) => { if (activeProjectId) persistVideoAnalysis(activeProjectId, patch); },
    playerRef,
    onPlayable: (playable) => {
      if (!playable || !pendingPlayRef.current) return;
      const pending = pendingPlayRef.current;
      pendingPlayRef.current = null;
      window.setTimeout(() => { playEntryRef.current?.(pending.entry, pending.advance); }, 100);
    },
  });
  const { fileObjectUrl, isPlayable, isPlayableRef, showMissingResource } = video;
  // The video in a window of its own: the player starts again there, so the position is kept and put back.
  const resumeAfterMoveRef = useRef<{ seconds: number; play: boolean } | null>(null);
  const detached = useDetachedVideoWindow({
    title: t('liveVideoPanelTitle'),
    onBeforeMove: () => {
      const player = playerRef.current;
      const seconds = player?.getCurrentTime();
      resumeAfterMoveRef.current = typeof seconds === 'number' ? { seconds, play: !(player?.isPaused() ?? true) } : null;
    },
    onBlocked: () => window.alert(t('liveVideoPopupBlocked')),
  });
  const shuttle = useShuttleController(() => playerShuttleTarget(playerRef));
  useVideoPlaybackShortcut(isPlayable, () => togglePlayerPlayback(playerRef.current), playerControlKeys(playerRef, shuttle), detached.win);
  const handlePlayable = (playable: boolean) => {
    video.handlePlayable(playable);
    const resume = resumeAfterMoveRef.current;
    if (playable && resume) {
      resumeAfterMoveRef.current = null;
      playerRef.current?.seekTo(resume.seconds, resume.play);
    }
  };

  // Another match on screen: a calibration under way belonged to the previous one.
  useEffect(() => {
    setIsCalibrating(false);
    setCalibrationTarget(null);
  }, [activeProjectId]);

  // ── Calibration ─────────────────────────────────────────────────────────────

  const startCalibration = (entry: MultiVideoEventEntry) => {
    if (entry.projectId !== activeProjectId) setActiveProjectId(entry.projectId);
    setCalibrationTarget(entry);
    setCalibrationVideoError(false);
    setIsCalibrating(true);
  };

  const confirmCalibration = (scope: VideoSyncPointScope) => {
    if (!calibrationTarget || calibrationTarget.eventClockSeconds === null) {
      setIsCalibrating(false);
      return;
    }
    const videoSeconds = playerRef.current?.getCurrentTime();
    if (videoSeconds === null || videoSeconds === undefined) {
      setCalibrationVideoError(true);
      return;
    }
    const va = getProjectVideoAnalysis(calibrationTarget.projectId);
    const syncPoint: VideoSyncPoint = {
      id: `sync-${calibrationTarget.touchId}-${Date.now()}`,
      touchId: calibrationTarget.touchId,
      label: getEntryCode(calibrationTarget),
      eventClockSeconds: calibrationTarget.eventClockSeconds,
      videoSeconds,
      scope,
      createdAt: Date.now(),
    };
    persistVideoAnalysis(calibrationTarget.projectId, {
      syncPoints: [...va.syncPoints.filter((p) => p.touchId !== syncPoint.touchId), syncPoint],
    });
    setIsCalibrating(false);
    setCalibrationTarget(null);
  };

  const deleteSyncPoint = (projectId: string, syncPointId: string) => {
    const va = getProjectVideoAnalysis(projectId);
    persistVideoAnalysis(projectId, { syncPoints: va.syncPoints.filter((p) => p.id !== syncPointId) });
  };

  const toggleSyncPointScope = (projectId: string, syncPointId: string) => {
    const va = getProjectVideoAnalysis(projectId);
    persistVideoAnalysis(projectId, {
      syncPoints: va.syncPoints.map((p) => {
        if (p.id !== syncPointId) return p;
        // "This rally only" needs something for the other rallies to rely on.
        const index = projectRecords.find((r) => r.project.metadata.id === projectId)?.index;
        const entry = index?.entries.find((candidate) => candidate.touchId === p.touchId);
        const hasBaseline = index?.clockDomain === 'video'
          || va.syncPoints.some((other) => other.id !== p.id && isAnchorSyncPoint(other));
        const rallyUntilClock = index && entry && hasBaseline && rallyScopedSyncApplies(index)
          ? getRallyScopeEndClock(buildRapidSyncQueue(index.entries), entry, p.eventClockSeconds)
          : null;
        return cycleSyncPointScope(p, rallyUntilClock);
      }),
    });
  };

  const toggleStar = (projectId: string, touchId: string) => {
    const va = getProjectVideoAnalysis(projectId);
    persistVideoAnalysis(projectId, { starredTouchIds: toggleStarredTouchId(va.starredTouchIds, touchId) });
  };

  // ── Sequence playback ───────────────────────────────────────────────────────

  // The video bar's previous / next action: the neighbour of the selected action in the filtered list.
  const stepEntry = (direction: -1 | 1) => {
    const list = filteredEntriesRef.current.filter((entry) => getEntryVideoSeconds(entry) !== null);
    if (list.length === 0) return;
    const at = selectedTouchId ? list.findIndex((entry) => entry.touchId === selectedTouchId) : -1;
    const target = at === -1 ? (direction === 1 ? list[0] : list[list.length - 1]) : list[at + direction];
    if (target) playEntryRef.current?.(target, false);
  };

  const playEntry = useCallback((entry: MultiVideoEventEntry, advance: boolean) => {
    // Auto-switch to entry's project if needed
    if (entry.projectId !== activeProjectId) {
      setActiveProjectId(entry.projectId);
      pendingPlayRef.current = { entry, advance };
      return;
    }

    const videoSeconds = getEntryVideoSeconds(entry);
    if (videoSeconds === null || !isPlayableRef.current || !playerRef.current) return;

    setSelectedTouchId(entry.touchId);
    setIsSequencePlaying(advance);
    playerRef.current.seekTo(videoSeconds - paddingBefore, true);

    if (clipTimerRef.current !== null) window.clearTimeout(clipTimerRef.current);
    clipTimerRef.current = window.setTimeout(() => {
      clipTimerRef.current = null;
      if (advance) {
        const entries = filteredEntriesRef.current;
        const idx = entries.findIndex((c) => c.touchId === entry.touchId);
        const next = idx >= 0
          ? entries.slice(idx + 1).find((c) => getEntryVideoSeconds(c) !== null)
          : undefined;
        if (next) { playEntry(next, true); return; }
      }
      setIsSequencePlaying(false);
      playerRef.current?.pause();
    }, Math.max(1, paddingBefore + paddingAfter) * 1000);
  }, [activeProjectId, getEntryVideoSeconds, paddingBefore, paddingAfter]);

  // Keep ref up-to-date for handlePlayable and sequence timer
  playEntryRef.current = playEntry;

  // A touch asked from another analysis: its match is shown and the clip plays once the video is ready.
  useEffect(() => {
    if (!playRequest) return;
    const entry = allEntries.find((item) => item.projectId === playRequest.projectId && item.touchId === playRequest.touchId);
    if (!entry) return;
    if (entry.projectId !== activeProjectId || !isPlayable) {
      pendingPlayRef.current = { entry, advance: false };
      if (entry.projectId !== activeProjectId) setActiveProjectId(entry.projectId);
    } else {
      playEntry(entry, false);
    }
    onPlayRequestHandled?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playRequest, allEntries, isPlayable]);

  const playFilteredSequence = () => {
    const first = filteredEntries.find((e) => getEntryVideoSeconds(e) !== null);
    if (first) playEntry(first, true);
  };

  const stopSequence = () => {
    if (clipTimerRef.current !== null) { window.clearTimeout(clipTimerRef.current); clipTimerRef.current = null; }
    setIsSequencePlaying(false);
    playerRef.current?.pause();
  };

  // ── Clip export ─────────────────────────────────────────────────────────────

  useEffect(() => {
    return () => { exportAbortRef.current?.abort(); };
  }, []);

  const clipsDurationSeconds = useMemo(() => totalClipDurationSeconds(buildClipIntervals(
    filteredEntries.map((entry) => ({ videoSeconds: getEntryVideoSeconds(entry), label: '' })),
    paddingBefore,
    paddingAfter,
  )), [filteredEntries, getEntryVideoSeconds, paddingBefore, paddingAfter]);

  // Sets won before each set of every match.
  const setsWonByProject = useMemo(
    () => new Map(projectRecords.map((record) => [record.project.metadata.id, setsWonBeforeEachSet(record.index.entries)] as const)),
    [projectRecords],
  );
  /** The match line of an action: teams, date and championship, sets won and the points of the moment. */
  const getMatchInfoText = (entry: MultiVideoEventEntry): string => {
    const record = projectRecords.find((candidate) => candidate.project.metadata.id === entry.projectId);
    if (!record) return '';
    const sets = setsWonByProject.get(entry.projectId)?.get(entry.setNumber) ?? { home: 0, away: 0 };
    return matchCaption({
      homeName: getMatchTeamSnapshot(record.project, 'home').name || t('homeTeam'),
      awayName: getMatchTeamSnapshot(record.project, 'away').name || t('awayTeam'),
      playedAt: record.project.metadata.playedAt,
      competition: record.project.metadata.competition,
      locale,
      setsHome: sets.home,
      setsAway: sets.away,
      pointsHome: entry.homeScore,
      pointsAway: entry.awayScore,
    });
  };

  /** The line written for an action: nothing, the DataVolley code, or team - athlete #number - skill - evaluation [other codes]. */
  const getSubtitleText = (entry: MultiVideoEventEntry, mode: ClipSubtitleMode): string => {
    if (mode === 'none') return '';
    const context = columnContextOf(entry);
    if (mode === 'code') return context.code;
    const player = entry.playerId ? playersById.get(entry.playerId) : undefined;
    return readableSubtitle({
      teamName: context.teamName,
      playerName: player?.name ?? context.playerName,
      jerseyNumber: player?.jerseyNumber,
      skillLabel: SKILL_LABEL_KEYS[entry.skill] ? t(SKILL_LABEL_KEYS[entry.skill] as TranslationKey) : entry.skill,
      evaluation: entry.evaluation,
      code: context.code,
    });
  };

  const startClipExport = async (sources: MultiVideoEventEntry[], fileNameSuffix: string) => {
    if (exportAbortRef.current) return;
    const entriesByProject = new Map<string, MultiVideoEventEntry[]>();
    sources.forEach((entry) => {
      const entries = entriesByProject.get(entry.projectId);
      if (entries) entries.push(entry);
      else entriesByProject.set(entry.projectId, [entry]);
    });
    if (entriesByProject.size === 0) return;

    const baseName = `${sanitizeName(focusTeamName ?? 'team') || 'team'}-${fileNameSuffix}`;

    stopSequence();
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportError(false);
    setExportSavedPath(null);
    setExportSkipped(null);
    setExportSeparateFiles(false);
    setExportProgress({ clipIndex: 0, clipCount: 0, fraction: 0 });
    const releases: Array<() => void> = [];
    try {
      const parts: ClipExportPart[] = [];
      const skipped: string[] = [];
      for (const [projectId, entries] of entriesByProject) {
        const synced = entries.filter((entry) => getEntryVideoSeconds(entry) !== null);
        const src = getProjectVideoAnalysis(projectId).source;
        let file: { path: string; fileObjectUrl: string | null } | null = null;
        if (synced.length > 0 && src?.kind === 'file') {
          if (projectId === activeProjectId && isPlayable && canExportLocalClips(src.path, fileObjectUrl)) {
            file = { path: src.path, fileObjectUrl };
          } else {
            const found = await findMatchVideoForExport(projectId, src);
            if (found) releases.push(found.release);
            file = found;
          }
        }
        if (file) {
          parts.push({
            path: file.path,
            fileObjectUrl: file.fileObjectUrl,
            intervals: buildClipIntervals(
              synced.map((entry) => ({ videoSeconds: getEntryVideoSeconds(entry), label: getSubtitleText(entry, clipSubtitleMode), info: infoExport ? getMatchInfoText(entry) : undefined })),
              paddingBefore,
              paddingAfter,
            ),
          });
        }
        const left = entries.length - (file ? synced.length : 0);
        if (left > 0) skipped.push(`${entries[0].matchLabel} (${left})`);
      }
      if (skipped.length > 0) setExportSkipped(skipped.join(', '));
      if (parts.length === 0 || controller.signal.aborted) return;

      const wantsBurn = burnIn && (clipSubtitleMode !== 'none' || infoExport);
      const { savedPath, sizePreset, burnedIn, separateFiles } = await runClipExport({
        parts,
        baseName,
        signal: controller.signal,
        onProgress: setExportProgress,
        onBackendChange: setExportBackend,
        sizePreset: clipSize,
        burnIn: wantsBurn,
        withAudio,
        subtitleScale,
      });
      setBurnNote(wantsBurn && !burnedIn);
      setExportSavedPath(savedPath);
      setExportSeparateFiles(separateFiles === true);
      setExportSizeNote(sizePreset !== clipSize);
    } catch (error) {
      if (!isClipExportAbort(error) && !isSidecarExportCancelled(error)) setExportError(true);
    } finally {
      releases.forEach((release) => release());
      exportAbortRef.current = null;
      setExportProgress(null);
      setExportBackend(null);
    }
  };

  const cancelClipExport = () => { exportAbortRef.current?.abort(); };

  // ── YouTube playlist export ─────────────────────────────────────────────────

  const hasYouTubeSources = useMemo(
    () => projectRecords.some((r) => {
      const kind = getProjectVideoAnalysis(r.project.metadata.id).source?.kind;
      return kind === 'youtube' || kind === 'url';
    }),
    [projectRecords, getProjectVideoAnalysis],
  );

  const youtubeClips = useMemo(() => buildYouTubePlaylistClips(
    filteredEntries.flatMap((entry) => {
      const va = getProjectVideoAnalysis(entry.projectId);
      if (va.source?.kind !== 'youtube' && va.source?.kind !== 'url') return [];
      return [{
        ...(va.source.kind === 'youtube' ? { videoId: va.source.videoId } : { videoUrl: va.source.url }),
        videoSeconds: getEntryVideoSeconds(entry),
        label: getEntryCode(entry),
        description: [
          SKILL_LABEL_KEYS[entry.skill] ? t(SKILL_LABEL_KEYS[entry.skill] as TranslationKey) : entry.skill,
          entry.playerId ? getPlayerLabel(entry.playerId) : '',
          entry.evaluation ?? '',
        ].filter(Boolean).join(' · '),
        caption: `vs ${entry.opponentName} · S${entry.setNumber} · ${entry.homeScore}-${entry.awayScore}`,
      }];
    }),
    paddingBefore,
    paddingAfter,
  ), [filteredEntries, getProjectVideoAnalysis, getEntryVideoSeconds, getEntryCode, getPlayerLabel, t, paddingBefore, paddingAfter]);

  // ── Cleanup ─────────────────────────────────────────────────────────────────

  useEffect(() => () => {
    if (clipTimerRef.current !== null) window.clearTimeout(clipTimerRef.current);
  }, []);

  // ── Derived display values ──────────────────────────────────────────────────

  const activeRecord = projectRecords.find((r) => r.project.metadata.id === activeProjectId) ?? null;
  const needsCalibration = activeVideoAnalysis.syncPoints.length === 0 && (activeRecord?.index.clockDomain ?? 'none') !== 'video';


  const hasSyncedFilteredEntries = filteredEntries.some((e) => getEntryVideoSeconds(e) !== null);
  const hasExportableStarredEntries = starredEntries.some((e) => (
    getProjectVideoAnalysis(e.projectId).source?.kind === 'file' && getEntryVideoSeconds(e) !== null
  ));
  const sourceExportDisabledReason = activeSource?.kind === 'youtube'
    ? t('videoExportYoutubeUnavailable')
    : null;
  const filteredClipExportDisabledReason = filters.opponentProjectId === 'all'
    ? t('videoExportSelectOpponentFirst', { defaultValue: 'Select a specific opponent to export clips' })
    : sourceExportDisabledReason;
  const starredClipExportDisabledReason = hasExportableStarredEntries ? null : sourceExportDisabledReason;

  const isExporting = exportProgress !== null;

  // ── Render helpers ──────────────────────────────────────────────────────────

  const renderSourceSetup = () => (
    <VideoSourceSetup
      video={video}
      heading={activeRecord ? (
        <p className="video-analysis__notice">
          <strong>{activeRecord.matchLabel}</strong>
        </p>
      ) : null}
    />
  );

  const renderMissingResource = () => <VideoMissingResource video={video} />;

  const renderProjectSwitcher = () => (
    <div className="multi-video__project-switcher">
      {projectRecords.map(({ project, matchLabel }) => {
        const va = getProjectVideoAnalysis(project.metadata.id);
        const hasSource = Boolean(va.source);
        const isActive = project.metadata.id === activeProjectId;
        return (
          <button
            key={project.metadata.id}
            type="button"
            className={`multi-video__project-btn${isActive ? ' is-active' : ''}`}
            onClick={() => setActiveProjectId(project.metadata.id)}
          >
            <span className="multi-video__project-name">{matchLabel}</span>
            <span className={`multi-video__video-badge ${hasSource ? 'has-video' : 'no-video'}`}>
              {hasSource ? t('videoPresent') : t('videoMissing')}
            </span>
          </button>
        );
      })}
    </div>
  );

  const renderCalibration = () => {
    const va = activeProjectId ? getProjectVideoAnalysis(activeProjectId) : createDefaultMatchVideoAnalysis();
    const activeAnchorCount = va.syncPoints.filter(isAnchorSyncPoint).length;
    const activeClockDomain = activeRecord?.index.clockDomain ?? 'none';
    const targetVa = calibrationTarget ? getProjectVideoAnalysis(calibrationTarget.projectId) : va;
    const targetAnchorCount = targetVa.syncPoints.filter(isAnchorSyncPoint).length;
    const targetClockDomain = calibrationTarget
      ? (projectRecords.find((r) => r.project.metadata.id === calibrationTarget.projectId)?.index.clockDomain ?? 'none')
      : activeClockDomain;
    const singlePrimary = targetAnchorCount > 0 || targetClockDomain === 'video';
    const firstServe = activeRecord?.index.entries.find((e) => e.skill === 'serve');
    const firstServeMulti = firstServe && activeProjectId
      ? { ...firstServe, projectId: activeProjectId, opponentName: activeRecord?.opponentName ?? '', matchLabel: activeRecord?.matchLabel ?? '', matchKey: activeProjectId, focusSide: activeRecord?.focusSide ?? 'home' }
      : null;

    return (
      <section className="video-analysis__calibration">
        <div className="video-analysis__calibration-header">
          <h3>{t('videoCalibrationTitle')}</h3>
          {activeAnchorCount > 1 && activeProjectId && (
            <label className="video-analysis__sync-mode">
              <span>{t('videoSyncInterpolation')}</span>
              <select
                className="form-select"
                value={va.syncInterpolation ?? 'step'}
                onChange={(e) => persistVideoAnalysis(activeProjectId, { syncInterpolation: e.target.value as VideoSyncInterpolation })}
              >
                <option value="step">{t('videoSyncInterpolationStep')}</option>
                <option value="linear">{t('videoSyncInterpolationLinear')}</option>
              </select>
            </label>
          )}
          {activeClockDomain !== 'video' && activeClockDomain !== 'none' && activeProjectId && (
            <label className="video-analysis__sync-mode">
              <span>{t('videoRallyTimingMode')}</span>
              <select
                className="form-select"
                value={activeRecord?.index.rallyTimingMode ?? 'recorded'}
                onChange={(e) => persistVideoAnalysis(activeProjectId, { rallyTimingMode: e.target.value as VideoRallyTimingMode })}
              >
                <option value="recorded">{t('videoRallyTimingRecorded')}</option>
                <option value="realistic">{t('videoRallyTimingRealistic')}</option>
              </select>
              {va.rallyTimingMode === undefined && (
                <span className="video-analysis__hint">{t('videoRallyTimingAuto')}</span>
              )}
            </label>
          )}
          {!isCalibrating && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => firstServeMulti && startCalibration(firstServeMulti)}
              disabled={!firstServeMulti || firstServeMulti.eventClockSeconds === null}
            >
              {t('videoCalibrationStart')}
            </button>
          )}
        </div>
        {needsCalibration && !isCalibrating && (
          <p className="video-analysis__hint">{t('videoCalibrationNeeded')}</p>
        )}
        {isCalibrating && calibrationTarget && (
          <div className="video-analysis__calibration-active">
            <p>{t('videoCalibrationInstructions', { code: getEntryCode(calibrationTarget) })}</p>
            <div className="video-analysis__missing-actions">
              {singlePrimary ? (
                <>
                  <button type="button" className="btn-primary" onClick={() => confirmCalibration('single')} disabled={!isPlayable}>
                    {t('videoSyncConfirmSingle')}
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => confirmCalibration('anchor')} disabled={!isPlayable}>
                    {t('videoSyncConfirmAnchor')}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="btn-primary" onClick={() => confirmCalibration('anchor')} disabled={!isPlayable}>
                    {t('videoSyncConfirmAnchor')}
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => confirmCalibration('single')} disabled={!isPlayable}>
                    {t('videoSyncConfirmSingle')}
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn-secondary"
                onClick={() => { setIsCalibrating(false); setCalibrationTarget(null); setCalibrationVideoError(false); }}
              >
                {t('cancel')}
              </button>
            </div>
            {calibrationVideoError && <p className="video-analysis__error">{t('videoCalibrationNoVideo')}</p>}
          </div>
        )}
        <SyncPointsTable
          syncPoints={activeRecord?.syncPoints ?? va.syncPoints}
          onToggleScope={(pointId) => {
            if (activeProjectId) {
              toggleSyncPointScope(activeProjectId, pointId);
            }
          }}
          onDelete={(pointId) => {
            if (activeProjectId) {
              deleteSyncPoint(activeProjectId, pointId);
            }
          }}
        />
      </section>
    );
  };

  // ── Fine tuning and saved filters ──────────────────────────────────────────
  const knownPlayerIds = useMemo(
    () => new Set(projectRecords.flatMap((record) => record.index.entries.flatMap((entry) => (entry.playerId ? [entry.playerId] : [])))),
    [projectRecords],
  );
  const selectedEntry = useMemo(
    () => (selectedTouchId ? filteredEntries.find((entry) => entry.touchId === selectedTouchId) ?? null : null),
    [filteredEntries, selectedTouchId],
  );
  const nudgeSelected = (deltaSeconds: number) => {
    if (!selectedEntry) return;
    const current = getEntryVideoSeconds(selectedEntry);
    if (current === null) return;
    const va = getProjectVideoAnalysis(selectedEntry.projectId);
    persistVideoAnalysis(selectedEntry.projectId, {
      syncPoints: nudgeActionSyncPoint(
        va.syncPoints,
        { touchId: selectedEntry.touchId, label: getEntryCode(selectedEntry), eventClockSeconds: selectedEntry.eventClockSeconds },
        current,
        deltaSeconds,
      ),
    });
    playerRef.current?.seekTo(Math.max(0, current + deltaSeconds), false);
  };

  // Players of the team studied, of its opponents, or of both, from the matches shown.
  const multiPlayerOptions = (scope: VideoTeamScope, projectId: 'all' | string = filters.opponentProjectId) => {
    const ids = new Set<string>();
    allEntries.forEach((entry) => {
      if (!entry.playerId) return;
      const isFocus = entry.teamSide === entry.focusSide;
      if (scope === 'focus' && !isFocus) return;
      if (scope === 'opponent' && isFocus) return;
      if (projectId !== 'all' && entry.projectId !== projectId) return;
      ids.add(entry.playerId);
    });
    return [...ids].map((id) => {
      const player = playersById.get(id);
      return {
        value: id,
        label: getPlayerLabel(id) || id,
        jerseyNumber: player?.jerseyNumber,
        firstName: player?.firstName,
        lastName: player?.lastName,
        rallies: ralliesByPlayer.get(id) ?? 0,
      };
    });
  };

  const renderFilters = () => (
    <section className="video-analysis__filters">
      <VideoFilterPresets
        filters={filters}
        knownPlayerIds={knownPlayerIds}
        view="matches"
        onApply={(preset) => setFilters((current) => ({ ...preset, opponentProjectId: current.opponentProjectId }))}
      />
      {/* Opponent filter (new for multi-project) */}
      <label>
        <span>{t('videoFilterOpponent')}</span>
        <select
          value={filters.opponentProjectId}
          onChange={(e) => {
            const opponentProjectId = e.target.value as 'all' | string;
            // When switching opponent, reset set filter and auto-activate that project's video
            // Players of the other matches are no longer offered: drop them from the choices.
            setFilters((prev) => ({
              ...pruneVideoChainPlayers({ ...prev, setNumbers: [] }, (scope) => new Set(multiPlayerOptions(scope, opponentProjectId).map((option) => option.value))),
              opponentProjectId,
            }));
            if (opponentProjectId !== 'all') setActiveProjectId(opponentProjectId);
          }}
        >
          <option value="all">{t('allMatches')}</option>
          {projectRecords.map(({ project, opponentName }) => (
            <option key={project.metadata.id} value={project.metadata.id}>
              {t('vs')} {opponentName}
              {project.metadata.playedAt ? ` · ${formatDisplayDate(project.metadata.playedAt)}` : ''}
            </option>
          ))}
        </select>
      </label>
      <VideoChainFilterPanel
        filters={filters}
        onChange={(next) => setFilters((current) => ({ ...next, opponentProjectId: current.opponentProjectId }))}
        teamOptions={[
          { value: 'focus', label: focusTeamName || t('videoTeamFocus') },
          { value: 'opponent', label: t('videoTeamOpponents') },
        ]}
        playerOptions={multiPlayerOptions}
        setNumbers={filters.opponentProjectId !== 'all' ? availableSetNumbers : []}
        setterCalls={setterCalls}
        combinationCodes={combinationCodes}
        available={availableFilters}
      />
      <label className="video-analysis__auto-advance">
        <input
          type="checkbox"
          checked={showStarredOnly}
          onChange={(e) => setShowStarredOnly(e.target.checked)}
        />
        <span>{t('videoFilterStarredOnly')}</span>
      </label>
      <label className="video-analysis__auto-advance">
        <input
          type="checkbox"
          checked={showNotesOnly}
          onChange={(e) => setShowNotesOnly(e.target.checked)}
        />
        <span>{t('videoFilterNotesOnly')}</span>
      </label>
    </section>
  );

  const handleSaveNote = (payload: { tags: PointNoteTag[]; customKeywords: string[]; text: string }) => {
    if (!noteModalState) return;
    const { entry, note } = noteModalState;
    const va = getProjectVideoAnalysis(entry.projectId);
    const existingNotes = va.notes ?? [];
    const videoSeconds = getEntryVideoSeconds(entry);
    const nextNotes = note
      ? updatePointNote(existingNotes, note.id, payload)
      : addPointNote(
          existingNotes,
          createPointNote({
            setNumber: entry.setNumber,
            rallyNumber: entry.rallyNumber,
            homeScore: entry.homeScore,
            awayScore: entry.awayScore,
            touchId: entry.touchId,
            videoTimeSeconds: videoSeconds ?? undefined,
            tags: payload.tags,
            customKeywords: payload.customKeywords,
            text: payload.text,
          }),
        );
    persistVideoAnalysis(entry.projectId, { notes: nextNotes });
    setNoteModalState(null);
  };

  const handleDeleteNote = () => {
    if (!noteModalState?.note) return;
    const { entry, note } = noteModalState;
    const va = getProjectVideoAnalysis(entry.projectId);
    const nextNotes = deletePointNote(va.notes ?? [], note.id);
    persistVideoAnalysis(entry.projectId, { notes: nextNotes });
    setNoteModalState(null);
  };

  // The rows are the same component as in the single-match panel; the actions follow the match of each row.
  const rowActionsRef = useRef<VideoEventRowActions | null>(null);
  rowActionsRef.current = {
    play: (entry) => playEntry(entry as MultiVideoEventEntry, autoAdvance),
    toggleStar: (entry) => toggleStar((entry as MultiVideoEventEntry).projectId, entry.touchId),
    calibrate: (entry) => startCalibration(entry as MultiVideoEventEntry),
    openNote: (entry, _videoSeconds, note) => setNoteModalState({ entry: entry as MultiVideoEventEntry, note }),
    cancelEdit: () => undefined,
    changeDraft: () => undefined,
    saveEdit: () => undefined,
    move: (entry, delta) => entrySequence.move(filteredEntriesRef.current, entry as MultiVideoEventEntry, delta),
  };
  const rowActions = useMemo<VideoEventRowActions>(() => ({
    play: (...args) => rowActionsRef.current?.play(...args),
    toggleStar: (...args) => rowActionsRef.current?.toggleStar(...args),
    calibrate: (...args) => rowActionsRef.current?.calibrate(...args),
    openNote: (...args) => rowActionsRef.current?.openNote(...args),
    cancelEdit: () => undefined,
    changeDraft: () => undefined,
    saveEdit: () => undefined,
    move: (...args) => rowActionsRef.current?.move?.(...args),
  }), []);
  // Every match shows its own column of the match when all of them are listed together.
  const visibleColumns = useMemo<VideoColumnId[]>(() => {
    const base = tableColumns.filter((id) => id !== 'match');
    return filters.opponentProjectId === 'all' ? [...base, 'match'] : base;
  }, [tableColumns, filters.opponentProjectId]);

  const renderEntryRow = (entry: MultiVideoEventEntry, index: number) => {
    const context = columnContextOf(entry);
    const entryVa = getProjectVideoAnalysis(entry.projectId);
    const syncPoint = entryVa.syncPoints.find((point) => point.touchId === entry.touchId);
    return (
      <VideoEventRow
        key={`${entry.projectId}:${entry.touchId}`}
        entry={entry}
        item={context.item}
        columns={visibleColumns}
        teamName={context.teamName}
        matchLabel={entry.matchLabel}
        videoSeconds={context.seconds}
        isApproximate={context.approximate}
        playerName={context.playerName}
        code={context.code}
        isSelected={entry.touchId === selectedTouchId}
        isStarred={entryVa.starredTouchIds.includes(entry.touchId)}
        notes={(entryVa.notes ?? []).filter((n) => n.touchId === entry.touchId)}
        syncScope={syncPoint ? (syncPoint.scope !== 'single' ? 'anchor' : 'single') : null}
        isPlayable={isPlayable}
        editingDraft={null}
        editingError={false}
        actions={rowActions}
        canMoveUp={index > 0}
        canMoveDown={index < filteredEntries.length - 1}
      />
    );
  };

  // ── Main render ─────────────────────────────────────────────────────────────

  if (projects.length === 0) {
    return <p className="video-analysis__hint">{t('videoNoEvents')}</p>;
  }

  /** The line of the action (and the match line) over the picture, or in the page when the video is in another window. */
  const renderSubtitleOverlay = (inline: boolean) => (
    (viewSubtitles || infoView) && selectedEntry && !showMissingResource && getEntryVideoSeconds(selectedEntry) !== null ? (
            <ClipSubtitleOverlay
              inline={inline}
              scale={subtitleScale}
              playerRef={playerRef}
              text={viewSubtitles ? getSubtitleText(selectedEntry, clipSubtitleMode === 'none' ? 'readable' : clipSubtitleMode) : ''}
              info={infoView ? getMatchInfoText(selectedEntry) : ''}
              startSeconds={(getEntryVideoSeconds(selectedEntry) ?? 0) - paddingBefore}
              endSeconds={(getEntryVideoSeconds(selectedEntry) ?? 0) + paddingAfter}
            />
          ) : null
  );

  const playerBlock = (
    <>
      {!activeSource ? renderSourceSetup() : (
        <div className="video-analysis__player">
          {showMissingResource ? renderMissingResource() : (
            <VideoPlayerView
              ref={playerRef}
              source={activeSource}
              fileObjectUrl={fileObjectUrl}
              controls={false}
              muted={soundOff}
              onPlayable={handlePlayable}
            />
          )}
          {renderSubtitleOverlay(false)}
        </div>
      )}
      {activeSource && !showMissingResource ? (
        <AnalysisTransportBar
          player={playerRef}
          onPreviousAction={() => stepEntry(-1)}
          onNextAction={() => stepEntry(1)}
          isMuted={soundOff}
          onToggleMute={() => setSoundOff((current) => !current)}
        />
      ) : null}

    </>
  );

  // The video in the page, or drawn in its own window (and a way back where it was).
  const renderPlayerBlock = () => (
    <>
      {activeSource && detached.supported && !detached.win && !showMissingResource ? (
        <div className="video-analysis__detach-row">
          <button type="button" className="btn-secondary btn-small" onClick={detached.open}>
            {t('liveVideoPanelPopout')}
          </button>
        </div>
      ) : null}
      {detached.win ? (
        <div className="video-analysis__detached">
          <p>{t('liveVideoPanelInBrowserWindow')}</p>
          <button type="button" className="btn-secondary btn-small" onClick={detached.close}>
            {t('liveVideoPanelBringBack')}
          </button>
          {renderSubtitleOverlay(true)}
        </div>
      ) : null}
      {detached.win
        ? createPortal(<div className="video-analysis-pip">{playerBlock}</div>, detached.win.document.body)
        // As in the single-match panel, the video stays in view while the page scrolls; the setup form does not.
        : activeSource ? <div className="video-analysis__sticky-player">{playerBlock}</div> : playerBlock}
    </>
  );

  return (
    <div className="video-analysis">
      <VideoFileInput video={video} />

      <div className="video-analysis__workspace">
        <div className="video-analysis__player-column">
          {renderProjectSwitcher()}

          {/* The setup form sits outside the black 16:9 player, as in the single-match panel:
              inside it, dark text on black was unreadable and tall content was clipped. */}
          {activeSource ? <VideoCloudStatus video={video} /> : null}
          {renderPlayerBlock()}

          <FineTuningBar
            player={playerRef}
            enabled={Boolean(activeSource)}
            onNudge={selectedEntry ? nudgeSelected : undefined}
            frameFileStem={(selectedEntry?.matchLabel ?? focusTeamName ?? 'video').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'video'}
          />
          <section className="video-analysis__padding">
            <VideoPaddingControl
              label={t('videoPaddingBefore')}
              value={paddingBefore}
              onChange={setPaddingBefore}
            />
            <VideoPaddingControl
              label={t('videoPaddingAfter')}
              value={paddingAfter}
              onChange={setPaddingAfter}
            />
            <label className="video-analysis__auto-advance">
              <input
                type="checkbox"
                checked={autoAdvance}
                onChange={(e) => setAutoAdvance(e.target.checked)}
              />
              <span>{t('videoAutoAdvance')}</span>
            </label>
          </section>

          {activeSource && (
            <div className="video-analysis__source-bar">
              <span
                className="video-analysis__source-label"
                title={
                  activeSource.kind === 'file' ? activeSource.path
                    : activeSource.kind === 'youtube' ? activeSource.url
                      : activeSource.kind === 'webcam' ? (activeSource.recordingPath ?? activeSource.deviceLabel ?? '')
                        : activeSource.url
                }
              >
                {activeSource.kind === 'file'
                  ? (activeSource.fileName ?? activeSource.path)
                  : activeSource.kind === 'youtube'
                    ? activeSource.url
                    : activeSource.kind === 'webcam'
                      ? (activeSource.deviceLabel ?? t('videoSourceWebcam'))
                      : t('videoSourceRtsp')}
              </span>
              {activeSource.kind === 'youtube' && (
                <YouTubeSourceHelpButton open={youtubeNotice.open} onToggle={youtubeNotice.toggle} />
              )}
              <button type="button" className="btn-secondary" onClick={() => void video.removeSource()}>
                {t('videoRemoveSource')}
              </button>
            </div>
          )}

          {(activeSource?.kind === 'youtube' || activeSource?.kind === 'url') && youtubeNotice.open && (
            <YouTubeSourceNotice onClose={youtubeNotice.close} />
          )}

          {activeSource && renderCalibration()}
        </div>

        <div className="video-analysis__events-column">
          {renderFilters()}

          <div className="video-analysis__events-toolbar">
            <p className="video-analysis__events-count">
              {t('videoEventsCount', { count: filteredEntries.length })}
            </p>
            {/* One main action (blue); the rest is grey and grouped by what it does. */}
            <div className="video-analysis__events-toolbar-actions">
              <div className="video-analysis__toolbar-group" role="group" aria-label={t('videoToolbarPlay')}>
                {isSequencePlaying ? (
                  <button type="button" className="btn-secondary" onClick={stopSequence}>
                    {t('videoStopFiltered')}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={playFilteredSequence}
                    disabled={!isPlayable || !hasSyncedFilteredEntries}
                  >
                    {t('videoPlayFiltered')}
                  </button>
                )}
              </div>
              <div className="video-analysis__toolbar-group" role="group" aria-label={t('videoToolbarClips')}>
                <span className="video-analysis__toolbar-label">{t('videoToolbarClips')}</span>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void startClipExport(filteredEntries, 'clips')}
                  disabled={Boolean(filteredClipExportDisabledReason) || isExporting || !isPlayable || !hasSyncedFilteredEntries}
                  title={filteredClipExportDisabledReason ?? t('videoExportClips')}
                >
                  {t('videoExportClips')}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void startClipExport(starredEntries, 'clips-starred')}
                  disabled={isExporting || !hasExportableStarredEntries}
                  title={starredClipExportDisabledReason ?? t('videoExportStarredClips')}
                >
                  {t('videoExportStarredClips')}
                </button>
                <ClipSubtitleControls view={viewSubtitles} onViewChange={setViewSubtitles} mode={clipSubtitleMode} onModeChange={setClipSubtitleMode} infoView={infoView} onInfoViewChange={setInfoView} infoExport={infoExport} onInfoExportChange={setInfoExport} burn={burnIn} onBurnChange={setBurnIn} scale={subtitleScale} onScaleChange={setSubtitleScale} disabled={isExporting} />
                <ClipSizeSelect value={clipSize} onChange={setClipSize} withAudio={withAudio} onWithAudioChange={setWithAudio} durationSeconds={clipsDurationSeconds} disabled={isExporting} />
              </div>
              {!isPlayable ? <p className="video-analysis__play-hint">{t('videoPlayNeedsVideo')}</p> : null}
            </div>
          </div>

          {sourceExportDisabledReason && (
            <p className="video-analysis__hint">
              {sourceExportDisabledReason}{' '}
              <YouTubeSourceHelpButton open={youtubeNotice.open} onToggle={youtubeNotice.toggle} />
            </p>
          )}

          {exportProgress && (
            <div className="video-analysis__export-progress">
              <progress value={exportProgress.fraction} max={1} />
              <span>
                {t('videoExportProgress', {
                  current: exportProgress.clipIndex,
                  total: exportProgress.clipCount,
                  percent: Math.round(exportProgress.fraction * 100),
                })}
              </span>
              <button type="button" className="btn-secondary" onClick={cancelClipExport}>
                {t('cancel')}
              </button>
            </div>
          )}
          {exportBackend === 'recorder' && (
            <p className="video-analysis__hint">{t('videoExportKeepTabOpen')}</p>
          )}
          {exportSavedPath && (
            <p className="video-analysis__hint">{t('videoExportSaved', { path: exportSavedPath })}</p>
          )}
          {exportSeparateFiles && <p className="video-analysis__hint">{t('videoExportSeparateFiles')}</p>}
          {exportSkipped && <p className="video-analysis__error" role="status">{t('videoExportSkipped', { matches: exportSkipped })}</p>}
          {exportError && <p className="video-analysis__error">{t('videoExportError')}</p>}
          {exportSizeNote && exportSavedPath ? <p className="video-analysis__hint">{t('videoClipSizeNotApplied')}</p> : null}
            {burnNote && exportSavedPath ? <p className="video-analysis__hint">{t('videoBurnNotApplied')}</p> : null}

          {entrySequence.isCustom ? (
            <p className="video-analysis__sequence-note">
              {t('videoSequenceActive')}
              {' '}
              <button type="button" className="btn-secondary btn-small" onClick={entrySequence.reset}>{t('videoSequenceReset')}</button>
            </p>
          ) : null}
          {filteredEntries.length > 0 ? (
            <VideoEventsTable
              columns={visibleColumns}
              onColumnsChange={setTableColumns}
              sortKey={sortKey}
              sortDirection={sortDirection}
              onSort={onSortColumn}
            >
              {filteredEntries.map(renderEntryRow)}
            </VideoEventsTable>
          ) : (
            <p className="video-analysis__hint">{t('videoNoEvents')}</p>
          )}
        </div>

        {/* Outside the events column, so the sticky video stops following when the sharing is reached. */}
        {hasYouTubeSources && (
          <div className="video-analysis__share-column">
            <YouTubePlaylistActions
              clips={youtubeClips}
              title={focusTeamName ?? t('videoYoutubePlaylistExport')}
              subtitle={t('videoEventsCount', { count: youtubeClips.reduce((sum, clip) => sum + clip.labels.length, 0) })}
              fileBaseName={sanitizeName(focusTeamName ?? 'team') || 'team'}
            />
          </div>
        )}
      </div>

      {noteModalState && (
        <PointNoteModal
          note={noteModalState.note}
          setNumber={noteModalState.entry.setNumber}
          homeScore={noteModalState.entry.homeScore}
          awayScore={noteModalState.entry.awayScore}
          onSave={handleSaveNote}
          onDelete={noteModalState.note ? handleDeleteNote : undefined}
          onClose={() => setNoteModalState(null)}
        />
      )}
    </div>
  );
}
