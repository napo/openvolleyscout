import { formatDisplayDate } from '@src/lib/utils/local-date';
import { VideoPaddingControl } from './VideoPaddingControl';
import { lineupRoles, resolveRoleGroup } from '@src/components/player-role/player-role';
import { RemoteVideoErrorHelp } from './RemoteVideoErrorHelp';
import { createPlayerRoleLookup } from '@src/features/scouting/model/player-roles';
import { SkillOffsetsControl } from './SkillOffsetsControl';
import { VideoFilterPresets } from './VideoFilterPresets';
import { nudgeActionSyncPoint } from './video-fine-tuning';
import { VideoEventRow, NO_NOTES, type VideoEventRowActions } from './VideoEventTableRow';
import { createPortal } from 'react-dom';
import { AnalysisTransportBar, playerControlKeys, playerShuttleTarget } from './AnalysisTransportBar';
import { PhoneFold } from '@src/components/PhoneFold';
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
import { FineTuningBar } from './FineTuningBar';
import { SyncPointsTable } from './SyncPointsTable';
import { addRapidSyncPoint, buildRapidSyncQueue, compensateRapidSyncVideoSeconds, getRallyScopeEndClock, getRapidSyncStartIndex } from './rapid-sync';
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from '@src/i18n';
import { useExperimentalFeaturesStore } from '@src/app/store/experimental-features-store';
import { SceneAnalysisControls } from './auto-sync/SceneAnalysisControls';
import { snapServeSeconds } from './auto-sync/scene-motion';
import { checkSyncAgainstCandidates, nextCandidateAfter } from './auto-sync/sync-check';
import { useSceneCandidates } from './auto-sync/useSceneCandidates';
import type { TranslationKey } from '@src/i18n';
import { useAppStore } from '@src/app/store/app-store';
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
  type VideoSyncPointScope } from '@src/domain/video/types';
import { addPointNote, createPointNote, deletePointNote, updatePointNote } from '@src/domain/video/point-notes';
import { PointNoteModal } from '@src/features/scouting/components/PointNoteModal';
import { PointNotesTable } from './PointNotesTable';
import type { PointNoteTableRow } from './point-notes-table-model';
import { buildDataVolleyTouchCode } from '@src/features/scouting/model/datavolley-code';
import { downloadDataVolleyFile, exportMatchToDataVolley } from '@src/features/export/datavolley';
import { parseSingleCode } from '@src/features/scouting/expert/code-parser';
import { buildVideoEventIndex, computeEntryVideoSeconds, createApproximateTimeCheck, rallyScopedSyncApplies, resolveIndexSyncPoints, type VideoEventEntry } from './video-event-index';
import {
} from './video-filters';
import { cycleSyncPointScope, isAnchorSyncPoint, shiftVideoSync } from './video-sync';
import { buildClipIntervals, totalClipDurationSeconds, type ClipExportProgress } from './clip-export';
import { isClipExportAbort } from './media-recorder-exporter';
import { isSidecarExportCancelled } from './ffmpeg-sidecar-exporter';
import { canExportLocalClips, runClipExport, type ClipExportBackend } from './clip-export-runner';
import { applyParsedCodeToTouch, replaceTouchInProject } from './apply-code-edit';
import { useRememberedState } from '@src/lib/hooks/useRememberedState';
import { useVideoSource } from './useVideoSource';
import { RemoteVideoForm, VideoCloudStatus, VideoFileInput, VideoMissingResource, VideoSourceSetup } from './VideoSourcePanels';
import { canUploadVideos } from '@src/features/sync/cloud/video-upload';
import { askToUploadMatchVideo } from '@src/features/sync/cloud/CloudVideoUploadPrompt';
import { cloudSyncController } from '@src/features/sync/cloud/archive-adapter';
import { buildYouTubePlaylistClips } from './youtube-playlist';
import { buildLocalPlaylistClips } from './playlist-file';
import { PlaylistFileActions } from './PlaylistFileActions';
import {
  useYouTubeSourceNotice,
  YouTubePlaylistActions,
  YouTubeSourceHelpButton,
  YouTubeSourceNotice,
} from './YouTubePlaylistTools';
import { useVideoPlaybackShortcut } from '@src/features/scouting/live/video/use-video-playback-shortcut';
import { VideoPlayerView, togglePlayerPlayback, type VideoPlayerHandle } from './VideoPlayerView';
import './video-analysis.css';
import {
  activeSegmentItem,
  buildPlaylistSegments,
  nextSegmentAfter,
  stepPlaylist,
  type PlaylistItem,
  type PlaylistPhase,
  type PlaylistSegment,
} from './playlist-segments';
import {
  annotateVideoEntries,
  availableCombinationCodes,
  availableSetterCalls,
  availableVideoFilters,
  applyVideoChainFilters,
  createDefaultVideoChainFilters,
  isDefaultVideoChainFilters,
  type VideoChainFilters,
  type VideoTeamScope,
} from './video-chain-filters';
import { VideoChainFilterPanel } from './VideoChainFilterPanel';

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

interface VideoAnalysisPanelProps {
  project: MatchProject;
  initialSeekSeconds?: number | null;
  onInitialSeekHandled?: () => void;
}

function sanitizeFileNamePart(value: string): string {
  return value.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}

const touchIdOf = (entry: VideoEventEntry) => entry.touchId;

export function VideoAnalysisPanel({ project, initialSeekSeconds, onInitialSeekHandled }: VideoAnalysisPanelProps) {
  const { t, locale } = useTranslation();
  const setActiveProject = useAppStore((state) => state.setActiveProject);
  const playerRef = useRef<VideoPlayerHandle | null>(null);
  const clipTimerRef = useRef<number | null>(null);

  const [isCalibrating, setIsCalibrating] = useState(false);
  const [calibrationTarget, setCalibrationTarget] = useState<VideoEventEntry | null>(null);
  // The filters are still there when the user comes back from another tab.
  const [filters, setFilters] = useRememberedState<VideoChainFilters>('video-analysis', project.metadata.id, createDefaultVideoChainFilters);
  const [showStarredOnly, setShowStarredOnly] = useState(false);
  const [sortKey, setSortKey] = useState<VideoColumnId>('time');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [tableColumns, setTableColumns] = useState<VideoColumnId[]>(readVideoColumns);
  const entrySequence = useVideoSequence<VideoEventEntry>(project.metadata.id, touchIdOf);
  const onSortColumn = (column: VideoColumnId) => {
    entrySequence.reset();
    if (column === sortKey) setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(column); setSortDirection('asc'); }
  };
  const [selectedTouchId, setSelectedTouchId] = useState<string | null>(null);
  const [autoAdvance, setAutoAdvance] = useState(false);
  const [isSequencePlaying, setIsSequencePlaying] = useState(false);
  const [exportProgress, setExportProgress] = useState<ClipExportProgress | null>(null);
  const [exportBackend, setExportBackend] = useState<ClipExportBackend | null>(null);
  const [exportError, setExportError] = useState(false);
  const [exportSavedPath, setExportSavedPath] = useState<string | null>(null);
  const [clipSize, setClipSizeState] = useState<ClipSizePreset>(readClipSizePreset);
  const [exportSizeNote, setExportSizeNote] = useState(false);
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
  const exportAbortRef = useRef<AbortController | null>(null);
  const [editingTouchId, setEditingTouchId] = useState<string | null>(null);
  const [editingCodeDraft, setEditingCodeDraft] = useState('');
  const [editingCodeError, setEditingCodeError] = useState(false);
  const [showNotesOnly, setShowNotesOnly] = useState(false);
  const [showNotesTable, setShowNotesTable] = useState(false);
  const [noteModalState, setNoteModalState] = useState<{
    entry: VideoEventEntry;
    videoSeconds: number | null;
    existingNote?: PointNote;
  } | null>(null);
  const [calibrationVideoError, setCalibrationVideoError] = useState(false);
  const youtubeNotice = useYouTubeSourceNotice();
  // Swapping YouTube <-> local file of the same match video keeps the sync.
  const [isReplacingWithYoutube, setIsReplacingWithYoutube] = useState(false);
  const [isAligning, setIsAligning] = useState(false);
  const [isRapidSync, setIsRapidSync] = useState(false);
  const [rapidIndex, setRapidIndex] = useState(0);
  const [rapidUndoCount, setRapidUndoCount] = useState(0);
  const [alignShiftTotal, setAlignShiftTotal] = useState(0);

  const videoAnalysis: MatchVideoAnalysis = {
    ...(project.videoAnalysis ?? createDefaultMatchVideoAnalysis()),
    starredTouchIds: project.videoAnalysis?.starredTouchIds ?? [],
    notes: project.videoAnalysis?.notes ?? [],
  };
  const notes = videoAnalysis.notes ?? [];
  const notesByTouchId = useMemo(() => {
    const map = new Map<string, PointNote[]>();
    for (const note of notes) {
      if (!note.touchId) continue;
      const list = map.get(note.touchId) ?? [];
      list.push(note);
      map.set(note.touchId, list);
    }
    return map;
  }, [notes]);
  const persistVideoAnalysis = useCallback((patch: Partial<MatchVideoAnalysis>) => {
    const current = project.videoAnalysis ?? createDefaultMatchVideoAnalysis();
    const nextProject: MatchProject = {
      ...project,
      videoAnalysis: { ...current, ...patch, updatedAt: Date.now() },
      updatedAt: Date.now(),
    };
    return matchRepository.update(nextProject).then(setActiveProject);
  }, [project, setActiveProject]);

  // The video source of the match on this device (local file, cloud copy, link): shared with
  // the several-matches panel, see useVideoSource.
  const video = useVideoSource({
    projectId: project.metadata.id,
    videoAnalysis,
    persist: persistVideoAnalysis,
    playerRef,
    onSyncKept: () => startAligning(),
  });
  const { source, fileObjectUrl, isPlayable, videoError, youtubeErrorCode, cloudCopy, showMissingResource } = video;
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

  useEffect(() => {
    if (!isPlayable || initialSeekSeconds === null || initialSeekSeconds === undefined) return;
    playerRef.current?.seekTo(Math.max(0, initialSeekSeconds), true);
    onInitialSeekHandled?.();
  }, [isPlayable, initialSeekSeconds, onInitialSeekHandled]);

  const homeTeam = getMatchTeamSnapshot(project, 'home');
  const awayTeam = getMatchTeamSnapshot(project, 'away');

  const playersById = useMemo(() => {
    const map = new Map<string, { jerseyNumber: number | string; name: string }>();
    [...homeTeam.players, ...awayTeam.players].forEach((player) => {
      map.set(player.id, {
        jerseyNumber: player.jerseyNumber,
        name: [player.firstName, player.lastName].filter(Boolean).join(' ') || `#${player.jerseyNumber}`,
      });
    });
    return map;
  }, [homeTeam.players, awayTeam.players]);

  const findPlayerIdByJersey = useCallback((teamSide: TeamSide, jerseyNumber: number) => {
    const players = teamSide === 'home' ? homeTeam.players : awayTeam.players;
    return players.find((player) => Number(player.jerseyNumber) === jerseyNumber)?.id;
  }, [homeTeam.players, awayTeam.players]);

  const getPlayerLabel = useCallback(
    (playerId: string) => {
      const player = playersById.get(playerId);
      return player ? `${player.jerseyNumber} ${player.name}` : '';
    },
    [playersById],
  );

  // Unset: the index picks the timing from how the match was recorded.
  const eventIndex = useMemo(
    () => buildVideoEventIndex(project.events, { rallyTimingMode: videoAnalysis.rallyTimingMode, roleOf: createPlayerRoleLookup(project) }),
    [project.events, videoAnalysis.rallyTimingMode],
  );
  const rallyTimingMode = eventIndex.rallyTimingMode;
  // Phase, attack description and set target, derived once per index for the chain filters.
  const chainEntries = useMemo(() => annotateVideoEntries(eventIndex.entries), [eventIndex.entries]);
  const setterCalls = useMemo(() => availableSetterCalls(chainEntries), [chainEntries]);
  const availableFilters = useMemo(() => availableVideoFilters(chainEntries), [chainEntries]);
  const combinationCodes = useMemo(() => availableCombinationCodes(chainEntries), [chainEntries]);
  // Rallies in which each athlete touched the ball, for the athlete list.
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

  const persistProject = useCallback((nextProject: MatchProject) => {
    void matchRepository.update(nextProject).then(setActiveProject);
  }, [setActiveProject]);

  useEffect(() => () => {
    if (clipTimerRef.current !== null) {
      window.clearInterval(clipTimerRef.current);
    }
  }, []);

  const getEntryCode = useCallback((entry: VideoEventEntry) => buildDataVolleyTouchCode({
    touch: entry.touch,
    jerseyNumber: entry.playerId ? playersById.get(entry.playerId)?.jerseyNumber : undefined,
  }), [playersById]);

  const syncInterpolation = videoAnalysis.syncInterpolation ?? 'step';
  // A sync point keeps marking its action even when the timing mode moves that action's clock.
  const resolvedSyncPoints = useMemo(
    () => resolveIndexSyncPoints(videoAnalysis.syncPoints, eventIndex),
    [videoAnalysis.syncPoints, eventIndex],
  );
  // On a match not scouted in real time, rallies without a sync point are only a guess.
  const isApproximateTime = useMemo(
    () => createApproximateTimeCheck(eventIndex, videoAnalysis.syncPoints),
    [eventIndex, videoAnalysis.syncPoints],
  );
  // Experimental: the actions of the video found by themselves (local file only). Rapid sync taps are placed on them.
  const autoSyncEnabled = useExperimentalFeaturesStore((state) => state.scoutingFeatures['video-auto-sync']);
  const sceneCandidates = useSceneCandidates({
    enabled: autoSyncEnabled,
    matchId: project.metadata.id,
    source: video.source,
    fileObjectUrl: video.fileObjectUrl,
  });
  const [rapidSnapped, setRapidSnapped] = useState(false);
  const showNotLiveNotice = !eventIndex.clockFollowsPlay && eventIndex.clockDomain === 'time-of-day';
  const skillOffsets = videoAnalysis.skillOffsets;
  const getEntryVideoSeconds = useCallback((entry: VideoEventEntry) => computeEntryVideoSeconds(
    entry,
    resolvedSyncPoints,
    eventIndex.clockDomain,
    syncInterpolation,
    skillOffsets,
  ), [resolvedSyncPoints, eventIndex.clockDomain, syncInterpolation, skillOffsets]);
  const anchorCount = useMemo(
    () => resolvedSyncPoints.filter(isAnchorSyncPoint).length,
    [resolvedSyncPoints],
  );

  // The action last played or clicked: the natural target for a new sync point.
  const selectedEntry = useMemo(
    () => (selectedTouchId ? eventIndex.entries.find((entry) => entry.touchId === selectedTouchId) ?? null : null),
    [eventIndex.entries, selectedTouchId],
  );
  const sortedSyncPoints = useMemo(
    () => [...resolvedSyncPoints].sort((left, right) => left.eventClockSeconds - right.eventClockSeconds),
    [resolvedSyncPoints],
  );

  const needsCalibration = anchorCount === 0 && eventIndex.clockDomain !== 'video';

  // Video time of every action, computed once per sync change instead of once per row and render.
  const entryTimes = useMemo(() => {
    const map = new Map<string, { seconds: number | null; approximate: boolean }>();
    for (const entry of eventIndex.entries) {
      const seconds = getEntryVideoSeconds(entry);
      map.set(entry.touchId, { seconds, approximate: seconds !== null && isApproximateTime(entry) });
    }
    return map;
  }, [eventIndex.entries, getEntryVideoSeconds, isApproximateTime]);
  const entryTimesRef = useRef(entryTimes);
  entryTimesRef.current = entryTimes;
  // What a table column reads about an action: also what the sort of the list goes by.
  const chainItemByEntry = useMemo(() => new Map(chainEntries.map((item) => [item.entry, item])), [chainEntries]);
  const columnContextOf = useCallback((entry: VideoEventEntry): VideoColumnContext => {
    const time = entryTimes.get(entry.touchId);
    return {
      entry,
      item: chainItemByEntry.get(entry),
      seconds: time?.seconds ?? null,
      approximate: time?.approximate ?? false,
      playerName: entry.playerId ? playersById.get(entry.playerId)?.name ?? '' : '',
      teamName: (entry.teamSide === 'home' ? homeTeam.name : awayTeam.name) || t(entry.teamSide === 'home' ? 'homeTeam' : 'awayTeam'),
      code: getEntryCode(entry),
    };
  }, [entryTimes, chainItemByEntry, playersById, homeTeam.name, awayTeam.name, getEntryCode, t]);
  const filteredEntries = useMemo(() => {
    const column = VIDEO_COLUMNS.find((candidate) => candidate.id === sortKey) ?? VIDEO_COLUMNS[0];
    let base = sortVideoEntriesByColumn(applyVideoChainFilters(chainEntries, filters), column, sortDirection, columnContextOf);
    if (showStarredOnly) {
      const starred = new Set(videoAnalysis.starredTouchIds);
      base = base.filter((entry) => starred.has(entry.touchId));
    }
    if (showNotesOnly) {
      base = base.filter((entry) => notesByTouchId.has(entry.touchId));
    }
    // The order the user chose by hand wins over the column order.
    return entrySequence.apply(base);
  }, [chainEntries, filters, sortKey, sortDirection, columnContextOf, showStarredOnly, showNotesOnly, videoAnalysis.starredTouchIds, notesByTouchId, entrySequence]);
  // Starred actions are exported independently of whatever filters are active.
  const starredEntries = useMemo(
    () => eventIndex.entries.filter((entry) => videoAnalysis.starredTouchIds.includes(entry.touchId)),
    [eventIndex.entries, videoAnalysis.starredTouchIds],
  );
  // Latest filtered list for the clip-advance timer: a filter change during
  // playback makes the sequence continue on the new selection.
  const filteredEntriesRef = useRef(filteredEntries);
  useEffect(() => {
    filteredEntriesRef.current = filteredEntries;
  }, [filteredEntries]);
  const paddingRef = useRef({ before: videoAnalysis.paddingBeforeSeconds, after: videoAnalysis.paddingAfterSeconds });
  paddingRef.current = { before: videoAnalysis.paddingBeforeSeconds, after: videoAnalysis.paddingAfterSeconds };

  /** The actions of a list that have a video time, in list order. */
  const toPlaylistItems = (entries: readonly VideoEventEntry[]): PlaylistItem[] => entries.flatMap((entry) => {
    const seconds = entryTimesRef.current.get(entry.touchId)?.seconds ?? null;
    return seconds === null ? [] : [{ touchId: entry.touchId, seconds }];
  });

  // The segment being played: overlapping clips of neighbouring actions are one segment, and the
  // sequence moves on when the video reaches its end, not after a wall-clock timer.
  const playlistRef = useRef<{
    segment: PlaylistSegment;
    phase: PlaylistPhase;
    seekAt: number;
    reseeked: boolean;
    advance: boolean;
    shownTouchId: string;
  } | null>(null);

  const selectTouch = (touchId: string) => {
    startTransition(() => setSelectedTouchId(touchId));
  };

  const stopPlaylistTicker = () => {
    if (clipTimerRef.current !== null) {
      window.clearInterval(clipTimerRef.current);
      clipTimerRef.current = null;
    }
    playlistRef.current = null;
  };

  const finishPlaylist = () => {
    stopPlaylistTicker();
    setIsSequencePlaying(false);
    playerRef.current?.pause();
  };

  const tickPlaylist = () => {
    const state = playlistRef.current;
    const player = playerRef.current;
    if (!state || !player) {
      finishPlaylist();
      return;
    }
    const step = stepPlaylist(state.segment, state.phase, {
      time: player.getCurrentTime(),
      seeking: player.isSeeking?.() ?? false,
      sinceSeekMs: Date.now() - state.seekAt,
    }, state.reseeked);
    if (step.action === 'started') {
      state.phase = 'playing';
    } else if (step.action === 'reseek') {
      state.reseeked = true;
      state.seekAt = Date.now();
      player.seekTo(state.segment.start, true);
    } else if (step.action === 'segment-ended') {
      const last = state.segment.items[state.segment.items.length - 1].touchId;
      const next = state.advance
        ? nextSegmentAfter(toPlaylistItems(filteredEntriesRef.current), last, paddingRef.current.before, paddingRef.current.after)
        : null;
      if (next) startSegment(next, true);
      else finishPlaylist();
      return;
    }
    if (state.phase === 'playing') {
      const time = player.getCurrentTime();
      const shown = time === null ? state.shownTouchId : activeSegmentItem(state.segment, time);
      if (shown !== state.shownTouchId) {
        state.shownTouchId = shown;
        selectTouch(shown);
      }
    }
  };
  const tickPlaylistRef = useRef(tickPlaylist);
  tickPlaylistRef.current = tickPlaylist;

  function startSegment(segment: PlaylistSegment, advance: boolean) {
    const player = playerRef.current;
    if (!player) return;
    const first = segment.items[0].touchId;
    playlistRef.current = { segment, phase: 'seeking', seekAt: Date.now(), reseeked: false, advance, shownTouchId: first };
    selectTouch(first);
    player.seekTo(segment.start, true);
    if (clipTimerRef.current === null) {
      clipTimerRef.current = window.setInterval(() => tickPlaylistRef.current(), 150);
    }
  }

  const playEntry = (entry: VideoEventEntry, advance: boolean) => {
    const seconds = entryTimesRef.current.get(entry.touchId)?.seconds ?? getEntryVideoSeconds(entry);
    if (seconds === null || !playerRef.current) return;
    const { before, after } = paddingRef.current;
    setIsSequencePlaying(advance);
    let segment: PlaylistSegment | null = null;
    if (advance) {
      const items = toPlaylistItems(filteredEntriesRef.current);
      const index = items.findIndex((item) => item.touchId === entry.touchId);
      if (index >= 0) segment = buildPlaylistSegments(items.slice(index), before, after)[0] ?? null;
    }
    startSegment(segment ?? buildPlaylistSegments([{ touchId: entry.touchId, seconds }], before, after)[0], advance);
  };

  // The video bar's previous / next action: the neighbour of the selected action in the filtered list.
  const [soundOff, setSoundOff] = useState(false);
  const stepEntry = (direction: -1 | 1) => {
    // While synchronizing with the detected actions, the bar jumps from one detected action to the next.
    if ((isRapidSync || isCalibrating || isAligning) && sceneCandidates.times.length > 0) {
      const now = playerRef.current?.getCurrentTime() ?? 0;
      const times = [...sceneCandidates.times].sort((left, right) => left - right);
      const target = direction === 1 ? times.find((time) => time > now + 0.5) : [...times].reverse().find((time) => time < now - 0.5);
      if (target !== undefined) playerRef.current?.seekTo(Math.max(0, target - 1), !(playerRef.current?.isPaused() ?? true));
      return;
    }
    const list = filteredEntriesRef.current.filter((entry) => (entryTimesRef.current.get(entry.touchId)?.seconds ?? getEntryVideoSeconds(entry)) != null);
    if (list.length === 0) return;
    const at = selectedTouchId ? list.findIndex((entry) => entry.touchId === selectedTouchId) : -1;
    const target = at === -1 ? (direction === 1 ? list[0] : list[list.length - 1]) : list[at + direction];
    if (target) playEntry(target, false);
  };

  const playFilteredSequence = () => {
    const first = filteredEntries.find((entry) => entryTimes.get(entry.touchId)?.seconds != null);
    if (first) playEntry(first, true);
  };

  const stopSequence = () => {
    finishPlaylist();
  };

  // Sync points as they were when the align box opened: "move everything"
  // also moves corrections already made, so it must be undoable.
  const alignSnapshotRef = useRef<typeof videoAnalysis.syncPoints | null>(null);
  function startAligning() {
    alignSnapshotRef.current = project.videoAnalysis?.syncPoints ?? [];
    setAlignShiftTotal(0);
    setIsAligning(true);
  }
  const undoAlign = () => {
    const snapshot = alignSnapshotRef.current;
    if (!snapshot) return;
    latestSyncPointsRef.current = snapshot;
    persistVideoAnalysis({ syncPoints: snapshot });
    setAlignShiftTotal(0);
  };

  // Successive nudges may outrun the async save: chain them on the latest result.
  const latestSyncPointsRef = useRef(videoAnalysis.syncPoints);
  useEffect(() => {
    latestSyncPointsRef.current = project.videoAnalysis?.syncPoints ?? [];
  }, [project.videoAnalysis?.syncPoints]);

  const canShiftSync = videoAnalysis.syncPoints.length > 0 || eventIndex.clockDomain === 'video';
  const shiftSync = (deltaSeconds: number) => {
    // Only used when no anchor exists yet: the first action, so the new anchor
    // sits before every rally-scoped tap instead of cutting into one.
    const anchorEntry = eventIndex.entries.find((entry) => entry.eventClockSeconds !== null);
    const next = shiftVideoSync(
      latestSyncPointsRef.current,
      deltaSeconds,
      eventIndex.clockDomain,
      anchorEntry && anchorEntry.eventClockSeconds !== null
        ? { touchId: anchorEntry.touchId, label: getEntryCode(anchorEntry), eventClockSeconds: anchorEntry.eventClockSeconds }
        : null,
    );
    if (!next) return;
    latestSyncPointsRef.current = next;
    persistVideoAnalysis({ syncPoints: next });
    setAlignShiftTotal((total) => Math.round((total + deltaSeconds) * 10) / 10);
  };

  // The selected action is where the scout says it really is in this video.
  const selectedEntryVideoSeconds = selectedEntry ? getEntryVideoSeconds(selectedEntry) : null;
  const alignOnSelectedEntry = () => {
    const now = playerRef.current?.getCurrentTime();
    if (selectedEntryVideoSeconds === null || now === null || now === undefined) return;
    shiftSync(now - selectedEntryVideoSeconds);
  };

  // Rapid synchronization (rapid-sync.ts): the video keeps playing, one tap per serve.
  const rapidQueue = useMemo(() => buildRapidSyncQueue(eventIndex.entries), [eventIndex.entries]);
  const rapidEntry = isRapidSync ? rapidQueue[rapidIndex] ?? null : null;
  const rapidUndoStackRef = useRef<Array<{ index: number; syncPoints: typeof videoAnalysis.syncPoints }>>([]);
  // The sync points as they were when the session began: "discard" goes back to them.
  const rapidStartSyncPointsRef = useRef<typeof videoAnalysis.syncPoints>(undefined);
  const startRapidSync = () => {
    rapidStartSyncPointsRef.current = latestSyncPointsRef.current;
    rapidUndoStackRef.current = [];
    setRapidUndoCount(0);
    setRapidIndex(getRapidSyncStartIndex(rapidQueue, latestSyncPointsRef.current, selectedEntry));
    setIsAligning(false);
    setIsCalibrating(false);
    setCalibrationTarget(null);
    setIsRapidSync(true);
  };
  const tapRapidSync = () => {
    const now = playerRef.current?.getCurrentTime();
    if (!rapidEntry || now === null || now === undefined) return;
    const playbackRate = playerRef.current?.getPlaybackRate?.() ?? 1;
    const compensated = compensateRapidSyncVideoSeconds(now, playbackRate);
    // With the experimental detection, a tap close to a detected action is placed exactly on it.
    const snap = sceneCandidates.times.length > 0 ? snapServeSeconds(sceneCandidates.times, compensated) : { seconds: compensated, snapped: false };
    const syncedSeconds = snap.seconds;
    setRapidSnapped(snap.snapped);
    rapidUndoStackRef.current.push({ index: rapidIndex, syncPoints: latestSyncPointsRef.current });
    setRapidUndoCount(rapidUndoStackRef.current.length);
    const next = addRapidSyncPoint(
      latestSyncPointsRef.current,
      rapidEntry,
      getEntryCode(rapidEntry),
      syncedSeconds,
      Date.now(),
      {
        nextEntry: rapidQueue[rapidIndex + 1] ?? null,
        hasBaseline: eventIndex.clockDomain === 'video',
        clockFollowsPlay: eventIndex.clockFollowsPlay,
      },
    );
    latestSyncPointsRef.current = next;
    persistVideoAnalysis({ syncPoints: next });
    // The action is not selected: selecting scrolls the list into view and
    // would take the video off screen while the scout is watching it.
    setRapidIndex(rapidIndex + 1);
  };
  const discardRapidSync = () => {
    const start = rapidStartSyncPointsRef.current ?? latestSyncPointsRef.current;
    latestSyncPointsRef.current = start;
    persistVideoAnalysis({ syncPoints: start });
    rapidUndoStackRef.current = [];
    setRapidUndoCount(0);
    setIsRapidSync(false);
  };
  const undoRapidSync = () => {
    const previous = rapidUndoStackRef.current.pop();
    if (!previous) return;
    setRapidUndoCount(rapidUndoStackRef.current.length);
    latestSyncPointsRef.current = previous.syncPoints;
    persistVideoAnalysis({ syncPoints: previous.syncPoints });
    setRapidIndex(previous.index);
  };

  const isExporting = exportProgress !== null;
  const clipsDurationSeconds = useMemo(() => totalClipDurationSeconds(buildClipIntervals(
    filteredEntries.map((entry) => ({ videoSeconds: getEntryVideoSeconds(entry), label: '' })),
    videoAnalysis.paddingBeforeSeconds,
    videoAnalysis.paddingAfterSeconds,
  )), [filteredEntries, getEntryVideoSeconds, videoAnalysis.paddingBeforeSeconds, videoAnalysis.paddingAfterSeconds]);
  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
    };
  }, []);

  const setsWonBefore = useMemo(() => setsWonBeforeEachSet(eventIndex.entries), [eventIndex.entries]);
  /** The match line of an action: teams, date and championship, sets won and the points of the moment. */
  const getMatchInfoText = (entry: VideoEventEntry): string => {
    const sets = setsWonBefore.get(entry.setNumber) ?? { home: 0, away: 0 };
    return matchCaption({
      homeName: homeTeam.name || t('homeTeam'),
      awayName: awayTeam.name || t('awayTeam'),
      playedAt: project.metadata.playedAt,
      competition: project.metadata.competition,
      locale,
      setsHome: sets.home,
      setsAway: sets.away,
      pointsHome: entry.homeScore,
      pointsAway: entry.awayScore,
    });
  };

  /** The line written for an action: nothing, the DataVolley code, or team - athlete #number - skill - evaluation [other codes]. */
  const getSubtitleText = (entry: VideoEventEntry, mode: ClipSubtitleMode): string => {
    if (mode === 'none') return '';
    const code = getEntryCode(entry);
    if (mode === 'code') return code;
    const player = entry.playerId ? playersById.get(entry.playerId) : undefined;
    return readableSubtitle({
      teamName: (entry.teamSide === 'home' ? homeTeam.name : awayTeam.name) || t(entry.teamSide === 'home' ? 'homeTeam' : 'awayTeam'),
      playerName: player?.name,
      jerseyNumber: player?.jerseyNumber,
      skillLabel: SKILL_LABEL_KEYS[entry.skill] ? t(SKILL_LABEL_KEYS[entry.skill] as TranslationKey) : entry.skill,
      evaluation: entry.evaluation,
      code,
    });
  };

  const startClipExport = async (sources: VideoEventEntry[], fileNameSuffix: string) => {
    if (source?.kind !== 'file' || isExporting) return;
    const intervals = buildClipIntervals(
      sources.map((entry) => ({
        videoSeconds: getEntryVideoSeconds(entry),
        label: getSubtitleText(entry, clipSubtitleMode),
        info: infoExport ? getMatchInfoText(entry) : undefined,
      })),
      videoAnalysis.paddingBeforeSeconds,
      videoAnalysis.paddingAfterSeconds,
    );
    if (intervals.length === 0) return;

    if (!canExportLocalClips(source.path, fileObjectUrl)) return;
    const namePart = [homeTeam.name, awayTeam.name].map(sanitizeFileNamePart).filter(Boolean).join('-');
    const baseName = `${namePart || 'match'}-${fileNameSuffix}`;

    stopSequence();
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportError(false);
    setExportSavedPath(null);
    setExportProgress({ clipIndex: 0, clipCount: intervals.length, fraction: 0 });
    try {
      const wantsBurn = burnIn && (clipSubtitleMode !== 'none' || infoExport);
      const { savedPath, sizePreset, burnedIn } = await runClipExport({
        path: source.path,
        fileObjectUrl,
        intervals,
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
      setExportSizeNote(sizePreset !== clipSize);
    } catch (error) {
      if (!isClipExportAbort(error) && !isSidecarExportCancelled(error)) {
        setExportError(true);
      }
    } finally {
      exportAbortRef.current = null;
      setExportProgress(null);
      setExportBackend(null);
    }
  };

  const cancelClipExport = () => {
    exportAbortRef.current?.abort();
  };

  const calibrationActiveRef = useRef<HTMLDivElement | null>(null);

  const startCalibration = (entry: VideoEventEntry | null) => {
    if (!entry) return;
    setCalibrationTarget(entry);
    setCalibrationVideoError(false);
    setIsCalibrating(true);
    requestAnimationFrame(() => {
      calibrationActiveRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const toggleCalibrationPlayPause = () => {
    const handle = playerRef.current;
    if (!handle) return;
    if (handle.isPaused()) handle.play();
    else handle.pause();
  };

  const seekCalibrationBy = (deltaSeconds: number) => {
    const handle = playerRef.current;
    const now = handle?.getCurrentTime();
    if (!handle || now === null || now === undefined) return;
    handle.seekTo(Math.max(0, now + deltaSeconds), false);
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

    const syncPoint: VideoSyncPoint = {
      id: `sync-${calibrationTarget.touchId}-${Date.now()}`,
      touchId: calibrationTarget.touchId,
      label: getEntryCode(calibrationTarget),
      eventClockSeconds: calibrationTarget.eventClockSeconds,
      videoSeconds,
      scope,
      createdAt: Date.now(),
    };
    persistVideoAnalysis({
      syncPoints: [
        ...videoAnalysis.syncPoints.filter((point) => point.touchId !== syncPoint.touchId),
        syncPoint,
      ],
    });
    setIsCalibrating(false);
    setCalibrationTarget(null);
  };

  // The DVW export always maps video times through the sync points, so the
  // file lines up with this video exactly like the action list above.
  const exportSyncedDataVolley = () => {
    const result = exportMatchToDataVolley(project);
    void downloadDataVolleyFile(result.fileName, result.text);
  };

  const toggleSyncPointScope = (syncPointId: string) => {
    persistVideoAnalysis({
      syncPoints: videoAnalysis.syncPoints.map((point) => {
        if (point.id !== syncPointId) return point;
        // "This rally only" needs something for the other rallies to rely on.
        const entry = eventIndex.entries.find((candidate) => candidate.touchId === point.touchId);
        const hasBaseline = eventIndex.clockDomain === 'video'
          || videoAnalysis.syncPoints.some((other) => other.id !== point.id && isAnchorSyncPoint(other));
        const rallyUntilClock = entry && hasBaseline && rallyScopedSyncApplies(eventIndex)
          ? getRallyScopeEndClock(rapidQueue, entry, point.eventClockSeconds)
          : null;
        return cycleSyncPointScope(point, rallyUntilClock);
      }),
    });
  };

  const deleteSyncPoint = (syncPointId: string) => {
    persistVideoAnalysis({
      syncPoints: videoAnalysis.syncPoints.filter((point) => point.id !== syncPointId),
    });
  };

  const toggleStar = (touchId: string) => {
    persistVideoAnalysis({
      starredTouchIds: toggleStarredTouchId(videoAnalysis.starredTouchIds, touchId),
    });
  };

  const startEditingEntry = (entry: VideoEventEntry) => {
    setEditingTouchId(entry.touchId);
    setEditingCodeDraft(getEntryCode(entry));
    setEditingCodeError(false);
  };

  const saveEditedCode = (entry: VideoEventEntry) => {
    const parsed = parseSingleCode(editingCodeDraft, { defaultTeamSide: entry.teamSide });
    if (!parsed.valid || !parsed.skill || parsed.isAutomatic) {
      setEditingCodeError(true);
      return;
    }
    const nextTouch = applyParsedCodeToTouch(entry.touch, parsed, findPlayerIdByJersey);
    persistProject(replaceTouchInProject(project, nextTouch));
    setEditingTouchId(null);
    setEditingCodeError(false);
  };

  const hasSyncedFilteredEntries = filteredEntries.some((entry) => getEntryVideoSeconds(entry) !== null);
  const hasSyncedStarredEntries = starredEntries.some((entry) => getEntryVideoSeconds(entry) !== null);
  const exportUnavailableReason = source?.kind === 'youtube' || source?.kind === 'url'
    ? t('videoExportYoutubeUnavailable')
    : null;
  const matchTitle = `${homeTeam.name || t('homeTeam')} - ${awayTeam.name || t('awayTeam')}`;
  // Minimal plain-language description for the shared player's action list.
  const getEntryDescription = (entry: VideoEventEntry) => [
    SKILL_LABEL_KEYS[entry.skill] ? t(SKILL_LABEL_KEYS[entry.skill] as TranslationKey) : entry.skill,
    entry.playerId ? getPlayerLabel(entry.playerId) : '',
    entry.evaluation ?? '',
  ].filter(Boolean).join(' · ');
  const youtubeClips = source?.kind === 'youtube' || source?.kind === 'url'
    ? buildYouTubePlaylistClips(
      filteredEntries.map((entry) => ({
        ...(source.kind === 'youtube' ? { videoId: source.videoId } : { videoUrl: source.url }),
        videoSeconds: getEntryVideoSeconds(entry),
        label: getEntryCode(entry),
        description: getEntryDescription(entry),
        caption: `S${entry.setNumber} · ${entry.homeScore}-${entry.awayScore}`,
      })),
      videoAnalysis.paddingBeforeSeconds,
      videoAnalysis.paddingAfterSeconds,
    )
    : [];

  const playlistArchive = videoAnalysis.sharedPlaylistArchive ?? [];
  const renderPlaylistActions = (archiveOnly = false) => (
    <YouTubePlaylistActions
      clips={youtubeClips}
      title={matchTitle}
      subtitle={[project.metadata.competition, formatDisplayDate(project.metadata.playedAt, { withTime: true })].filter(Boolean).join(' · ')}
      fileBaseName={sanitizeFileNamePart(matchTitle) || 'match'}
      archivedPlaylists={playlistArchive}
      onSaveArchivedPlaylist={(entry) => persistVideoAnalysis({
        sharedPlaylistArchive: [...playlistArchive, entry],
      })}
      onDeleteArchivedPlaylist={(id) => persistVideoAnalysis({
        sharedPlaylistArchive: playlistArchive.filter((entry) => entry.id !== id),
      })}
      archiveOnly={archiveOnly}
    />
  );

  const renderSourceSetup = () => (
    <VideoSourceSetup video={video} footer={playlistArchive.length > 0 ? renderPlaylistActions(true) : null} />
  );

  const renderMissingResource = () => <VideoMissingResource video={video} />;

  // ── Fine tuning: nudge the selected action, step frames, save a frame ──────
  // Roles from the base system in the starting lineups, for athletes with none in the team list.
  const rolesFromLineups = useMemo(() => lineupRoles(project.events.flatMap((event) => (
    event.type === 'set_started' ? [event.homeLineup, event.awayLineup] : []
  ))), [project.events]);
  const knownPlayerIds = useMemo(
    () => new Set(eventIndex.entries.flatMap((entry) => (entry.playerId ? [entry.playerId] : []))),
    [eventIndex.entries],
  );
  const nudgeSelected = (deltaSeconds: number) => {
    if (!selectedEntry) return;
    const current = getEntryVideoSeconds(selectedEntry);
    if (current === null) return;
    const next = nudgeActionSyncPoint(
      latestSyncPointsRef.current,
      { touchId: selectedEntry.touchId, label: getEntryCode(selectedEntry), eventClockSeconds: selectedEntry.eventClockSeconds },
      current,
      deltaSeconds,
    );
    latestSyncPointsRef.current = next;
    persistVideoAnalysis({ syncPoints: next });
    playerRef.current?.seekTo(Math.max(0, current + deltaSeconds), false);
  };
  const renderFineTuning = () => (
    <FineTuningBar
      player={playerRef}
      enabled={isPlayable}
      onNudge={selectedEntry ? nudgeSelected : undefined}
      frameFileStem={sanitizeFileNamePart(matchTitle) || 'match'}
    />
  );

  // Shown right under the video: the scout watches and taps without scrolling.
  const renderRapidSync = () => (
        <div className="video-analysis__rapid">
          <h4>{t('videoRapidSyncTitle')}</h4>
          <p>{t('videoRapidSyncIntro')}</p>
          {showNotLiveNotice ? (
            <p className="video-analysis__hint video-analysis__hint--warning">{t('videoNotLiveNotice')}</p>
          ) : null}
          {rapidEntry ? (
            <p className="video-analysis__rapid-next" aria-live="polite">
              {t('videoRapidSyncNext')}{' '}
              <strong>
                {`S${rapidEntry.setNumber} · ${rapidEntry.homeScore}-${rapidEntry.awayScore} · `}
                <code>{getEntryCode(rapidEntry)}</code>
                {rapidEntry.playerId && playersById.get(rapidEntry.playerId)?.name ? ` · ${playersById.get(rapidEntry.playerId)?.name}` : ''}
              </strong>
            </p>
          ) : (
            <p className="video-analysis__rapid-next" role="status">{t('videoRapidSyncFinished')}</p>
          )}
          {autoSyncEnabled && sceneCandidates.times.length > 0 ? (
            <p className="video-analysis__hint" aria-live="polite">{rapidSnapped ? t('videoAutoSyncSnapped') : t('videoAutoSyncNotSnapped')}</p>
          ) : null}
          <button
            type="button"
            className="btn-primary video-analysis__rapid-tap"
            onClick={tapRapidSync}
            disabled={!isPlayable || !rapidEntry}
            autoFocus
          >
            {t('videoRapidSyncTap')}
          </button>
          <div className="video-analysis__missing-actions">
            <button type="button" className="btn-secondary btn-small" onClick={() => setRapidIndex(rapidIndex + 1)} disabled={!rapidEntry}>
              {t('videoRapidSyncSkip')}
            </button>
            <button type="button" className="btn-secondary btn-small" onClick={undoRapidSync} disabled={rapidUndoCount === 0}>
              {t('videoRapidSyncUndo')}
            </button>
            <button type="button" className="btn-secondary btn-small" onClick={() => setIsRapidSync(false)}>
              {t('videoAlignDone')}
            </button>
            <button type="button" className="btn-secondary btn-small" onClick={discardRapidSync} title={t('videoRapidSyncDiscardHint')}>
              {t('videoRapidSyncDiscard')}
            </button>
          </div>
          <p className="video-analysis__hint">
            {t('videoRapidSyncProgress', { current: Math.min(rapidIndex + 1, rapidQueue.length), total: rapidQueue.length })}
          </p>
        </div>
  );

  // Shown right under the video: pause, seek and confirm without scrolling.
  const renderCalibrationActive = () => (
    isCalibrating && calibrationTarget ? (
      <div ref={calibrationActiveRef} className="video-analysis__calibration-active">
        <p>{t('videoCalibrationInstructions', { code: getEntryCode(calibrationTarget) })}</p>
        <div className="video-analysis__missing-actions">
          <button type="button" className="btn-secondary btn-small" onClick={toggleCalibrationPlayPause} disabled={!isPlayable}>
            {`⏯ ${t('videoCalibrationPlayPause')}`}
          </button>
          <button type="button" className="btn-secondary btn-small" onClick={() => seekCalibrationBy(-1)} disabled={!isPlayable}>
            −1 s
          </button>
          <button type="button" className="btn-secondary btn-small" onClick={() => seekCalibrationBy(1)} disabled={!isPlayable}>
            +1 s
          </button>
          {/* Without an anchor (and no trusted DVW video times) the first sync must set the offset. */}
          {anchorCount > 0 || eventIndex.clockDomain === 'video' ? (
            <>
              <button type="button" className="btn-primary btn-small" onClick={() => confirmCalibration('single')} disabled={!isPlayable}>
                {t('videoSyncConfirmSingle')}
              </button>
              <button type="button" className="btn-secondary btn-small" onClick={() => confirmCalibration('anchor')} disabled={!isPlayable}>
                {t('videoSyncConfirmAnchor')}
              </button>
            </>
          ) : (
            <button type="button" className="btn-primary btn-small" onClick={() => confirmCalibration('anchor')} disabled={!isPlayable}>
              {t('videoCalibrationConfirm')}
            </button>
          )}
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={() => {
              setIsCalibrating(false);
              setCalibrationTarget(null);
              setCalibrationVideoError(false);
            }}
          >
            {t('cancel')}
          </button>
        </div>
        {calibrationVideoError ? <p className="video-analysis__error">{t('videoCalibrationNoVideo')}</p> : null}
      </div>
    ) : null
  );

  // Experimental automatic detection of the actions: right under the synchronization buttons, where Rapid sync is.
  const renderAutoSync = () => (autoSyncEnabled ? (
    <SceneAnalysisControls
      candidates={sceneCandidates}
      onNext={() => {
        const next = nextCandidateAfter(sceneCandidates.times, playerRef.current?.getCurrentTime() ?? -1);
        if (next !== null) playerRef.current?.seekTo(Math.max(0, next - 1), true);
      }}
      onCheck={() => {
        if (rapidQueue.length === 0 || resolvedSyncPoints.length === 0) return null;
        return checkSyncAgainstCandidates(rapidQueue.map((entry) => getEntryVideoSeconds(entry)), sceneCandidates.times, undefined, sceneCandidates.reliableUntil);
      }}
      describeServe={(position) => {
        const entry = rapidQueue[position];
        return entry ? `${entry.setNumber}.${entry.rallyNumber}` : null;
      }}
    />
  ) : null);

  const renderCalibration = () => (
    <section className="video-analysis__calibration">
      <div className="video-analysis__calibration-header">
        <h3>{t('videoCalibrationTitle')}</h3>
        {!isCalibrating ? (
          <div className="video-analysis__calibration-actions">
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={() => startCalibration(eventIndex.firstServeEntry)}
              disabled={!eventIndex.firstServeEntry || eventIndex.firstServeEntry.eventClockSeconds === null}
            >
              {t('videoCalibrationStart')}
            </button>
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={() => startCalibration(selectedEntry)}
              disabled={!selectedEntry || selectedEntry.eventClockSeconds === null}
              title={t('videoSyncAddPointHelp')}
            >
              {selectedEntry
                ? t('videoSyncAddPointOn', { code: getEntryCode(selectedEntry) })
                : t('videoSyncAddPoint')}
            </button>
            {!isRapidSync ? (
              <button
                type="button"
                className="btn-primary btn-small"
                onClick={startRapidSync}
                disabled={!isPlayable || rapidQueue.length === 0}
                title={t('videoRapidSyncIntro')}
              >
                {t('videoRapidSyncStart')}
              </button>
            ) : null}
            {canShiftSync && !isAligning ? (
              <button type="button" className="btn-secondary btn-small" onClick={startAligning}>
                {t('videoAlignOpen')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {renderAutoSync()}
      {isAligning ? (
        <div className="video-analysis__align">
          <h4>{t('videoAlignTitle')}</h4>
          <p className="video-analysis__hint video-analysis__hint--warning">{t('videoAlignMovesEverything')}</p>
          <p>{t('videoAlignIntro')}</p>
          <p>{t('videoAlignFromAction')}</p>
          <button
            type="button"
            className="btn-primary btn-small"
            onClick={alignOnSelectedEntry}
            disabled={!isPlayable || selectedEntryVideoSeconds === null}
          >
            {selectedEntry && selectedEntryVideoSeconds !== null
              ? t('videoAlignHere', { code: getEntryCode(selectedEntry) })
              : t('videoAlignPickAction')}
          </button>
          <div className="video-analysis__align-nudge">
            <span>{t('videoAlignManual')}</span>
            {[-1, -0.1, 0.1, 1].map((delta) => (
              <button key={delta} type="button" className="btn-secondary btn-small" onClick={() => shiftSync(delta)} disabled={!canShiftSync}>
                {`${delta > 0 ? '+' : '−'}${Math.abs(delta)} s`}
              </button>
            ))}
          </div>
          <p className="video-analysis__hint">
            {t('videoAlignApplied', { seconds: `${alignShiftTotal > 0 ? '+' : ''}${alignShiftTotal.toFixed(1)}` })}
          </p>
          <p className="video-analysis__hint">{t('videoAlignEditedNote')}</p>
          <div className="video-analysis__missing-actions">
            <button type="button" className="btn-secondary btn-small" onClick={undoAlign} disabled={alignShiftTotal === 0}>
              {t('videoAlignUndo')}
            </button>
            <button type="button" className="btn-secondary btn-small" onClick={() => setIsAligning(false)}>
              {t('videoAlignDone')}
            </button>
          </div>
        </div>
      ) : null}
      {!isCalibrating ? <p className="video-analysis__hint">{t('videoSyncPointsHint')}</p> : null}
      {needsCalibration && !isCalibrating ? (
        <p className="video-analysis__hint">{t('videoCalibrationNeeded')}</p>
      ) : null}
      {anchorCount > 1 ? (
        <label className="video-analysis__sync-mode">
          <span>{t('videoSyncInterpolation')}</span>
          <select
            className="form-select"
            value={syncInterpolation}
            onChange={(event) => persistVideoAnalysis({ syncInterpolation: event.target.value as VideoSyncInterpolation })}
          >
            <option value="step">{t('videoSyncInterpolationStep')}</option>
            <option value="linear">{t('videoSyncInterpolationLinear')}</option>
          </select>
        </label>
      ) : null}
      {eventIndex.clockDomain !== 'video' && eventIndex.clockDomain !== 'none' ? (
        <label className="video-analysis__sync-mode">
          <span>{t('videoRallyTimingMode')}</span>
          <select
            className="form-select"
            value={rallyTimingMode}
            onChange={(event) => persistVideoAnalysis({ rallyTimingMode: event.target.value as VideoRallyTimingMode })}
          >
            <option value="recorded">{t('videoRallyTimingRecorded')}</option>
            <option value="realistic">{t('videoRallyTimingRealistic')}</option>
          </select>
          {videoAnalysis.rallyTimingMode === undefined ? (
            <span className="video-analysis__hint">{t('videoRallyTimingAuto')}</span>
          ) : null}
        </label>
      ) : null}
      {showNotLiveNotice && !isRapidSync ? (
        <p className="video-analysis__hint video-analysis__hint--warning">{t('videoNotLiveNotice')}</p>
      ) : null}
      <SkillOffsetsControl
        offsets={videoAnalysis.skillOffsets ?? {}}
        onChange={(offsets) => persistVideoAnalysis({ skillOffsets: offsets })}
      />
      <SyncPointsTable
        syncPoints={sortedSyncPoints}
        onToggleScope={toggleSyncPointScope}
        onDelete={deleteSyncPoint}
      />
      <div className="video-analysis__sync-export">
        <button
          type="button"
          className="btn-secondary"
          onClick={exportSyncedDataVolley}
          disabled={videoAnalysis.syncPoints.length === 0}
        >
          {t('videoSyncExportDvw')}
        </button>
        {videoAnalysis.syncPoints.length === 0 ? (
          <p className="video-analysis__hint">{t('videoSyncExportDvwDisabledHint')}</p>
        ) : null}
      </div>
    </section>
  );

  const playerChipOptions = (scope: VideoTeamScope) => {
    const sides = scope === 'home' || scope === 'away' ? [scope] : (['home', 'away'] as const);
    return sides.flatMap((side) => (side === 'home' ? homeTeam : awayTeam).players
      .filter((player) => knownPlayerIds.has(player.id))
      .map((player) => ({
        value: player.id,
        label: `#${player.jerseyNumber} ${player.lastName || player.firstName || ''}`.trim(),
        group: (side === 'home' ? homeTeam : awayTeam).name,
        jerseyNumber: player.jerseyNumber,
        firstName: player.firstName,
        lastName: player.lastName,
        rallies: ralliesByPlayer.get(player.id) ?? 0,
        roleGroup: resolveRoleGroup({ role: player.role, lineupRole: rolesFromLineups.get(player.id), isLibero: player.isLibero }),
      })));
  };

  const renderFilters = () => (
    <section className="video-analysis__filters">
      <VideoFilterPresets
        filters={filters}
        knownPlayerIds={knownPlayerIds}
        onApply={setFilters}
      />
      <VideoChainFilterPanel
        filters={filters}
        onChange={setFilters}
        teamOptions={[
          { value: 'home', label: homeTeam.name || t('homeTeam') },
          { value: 'away', label: awayTeam.name || t('awayTeam') },
        ]}
        playerOptions={playerChipOptions}
        setNumbers={eventIndex.setNumbers}
        setterCalls={setterCalls}
        combinationCodes={combinationCodes}
        available={availableFilters}
      />
      <label className="video-analysis__auto-advance">
        <input
          type="checkbox"
          checked={showStarredOnly}
          onChange={(event) => setShowStarredOnly(event.target.checked)}
        />
        <span>{t('videoFilterStarredOnly')}</span>
      </label>
      <label className="video-analysis__auto-advance">
        <input
          type="checkbox"
          checked={showNotesOnly}
          onChange={(event) => setShowNotesOnly(event.target.checked)}
        />
        <span>{t('videoFilterNotesOnly')}</span>
      </label>
    </section>
  );

  // Rows only re-render when their own action changes: a new selected action (every clip of a
  // playlist) repaints two rows, not the whole list.
  const rowActionsRef = useRef<VideoEventRowActions | null>(null);
  rowActionsRef.current = {
    play: (entry) => playEntry(entry, autoAdvance),
    toggleStar: (entry) => toggleStar(entry.touchId),
    calibrate: (entry) => startCalibration(entry),
    openNote: (entry, videoSeconds, note) => setNoteModalState({ entry, videoSeconds, existingNote: note }),
    toggleEdit: (entry, isEditing) => (isEditing ? setEditingTouchId(null) : startEditingEntry(entry)),
    cancelEdit: () => setEditingTouchId(null),
    changeDraft: (value) => {
      setEditingCodeDraft(value);
      setEditingCodeError(false);
    },
    saveEdit: (entry) => saveEditedCode(entry),
    move: (entry, delta) => entrySequence.move(filteredEntriesRef.current, entry, delta),
  };
  const rowActions = useMemo<VideoEventRowActions>(() => ({
    play: (...args) => rowActionsRef.current?.play(...args),
    toggleStar: (...args) => rowActionsRef.current?.toggleStar(...args),
    calibrate: (...args) => rowActionsRef.current?.calibrate(...args),
    openNote: (...args) => rowActionsRef.current?.openNote(...args),
    toggleEdit: (...args) => rowActionsRef.current?.toggleEdit?.(...args),
    cancelEdit: () => rowActionsRef.current?.cancelEdit(),
    changeDraft: (...args) => rowActionsRef.current?.changeDraft(...args),
    saveEdit: (...args) => rowActionsRef.current?.saveEdit(...args),
    move: (...args) => rowActionsRef.current?.move?.(...args),
  }), []);
  const starredSet = useMemo(() => new Set(videoAnalysis.starredTouchIds), [videoAnalysis.starredTouchIds]);
  const syncScopeByTouchId = useMemo(() => {
    const map = new Map<string, 'anchor' | 'single'>();
    for (const point of videoAnalysis.syncPoints) {
      if (point.touchId && !map.has(point.touchId)) map.set(point.touchId, point.scope !== 'single' ? 'anchor' : 'single');
    }
    return map;
  }, [videoAnalysis.syncPoints]);

  const renderEntryRow = (entry: VideoEventEntry, index: number) => {
    const time = entryTimes.get(entry.touchId);
    const isEditing = entry.touchId === editingTouchId;
    return (
      <VideoEventRow
        key={entry.touchId}
        entry={entry}
        item={chainItemByEntry.get(entry)}
        columns={tableColumns}
        teamName={(entry.teamSide === 'home' ? homeTeam.name : awayTeam.name) || t(entry.teamSide === 'home' ? 'homeTeam' : 'awayTeam')}
        videoSeconds={time?.seconds ?? null}
        isApproximate={time?.approximate ?? false}
        playerName={entry.playerId ? playersById.get(entry.playerId)?.name ?? '' : ''}
        code={getEntryCode(entry)}
        isSelected={entry.touchId === selectedTouchId}
        isStarred={starredSet.has(entry.touchId)}
        notes={notesByTouchId.get(entry.touchId) ?? NO_NOTES}
        syncScope={syncScopeByTouchId.get(entry.touchId) ?? null}
        isPlayable={isPlayable}
        editingDraft={isEditing ? editingCodeDraft : null}
        editingError={isEditing && editingCodeError}
        actions={rowActions}
        canMoveUp={index > 0}
        canMoveDown={index < filteredEntries.length - 1}
      />
    );
  };

  /** The line of the action (and the match line) over the picture, or in the page when the video is in another window. */
  const renderSubtitleOverlay = (inline: boolean) => (
    (viewSubtitles || infoView) && selectedEntry && !showMissingResource && entryTimes.get(selectedEntry.touchId)?.seconds != null ? (
            <ClipSubtitleOverlay
              inline={inline}
              scale={subtitleScale}
              playerRef={playerRef}
              text={viewSubtitles ? getSubtitleText(selectedEntry, clipSubtitleMode === 'none' ? 'readable' : clipSubtitleMode) : ''}
              info={infoView ? getMatchInfoText(selectedEntry) : ''}
              startSeconds={(entryTimes.get(selectedEntry.touchId)?.seconds ?? 0) - videoAnalysis.paddingBeforeSeconds}
              endSeconds={(entryTimes.get(selectedEntry.touchId)?.seconds ?? 0) + videoAnalysis.paddingAfterSeconds}
            />
          ) : null
  );

  const playerBlock = (
    <>
        <div className="video-analysis__player">
          {showMissingResource ? renderMissingResource() : (
            <VideoPlayerView
              ref={playerRef}
              source={source as NonNullable<typeof source>}
              fileObjectUrl={fileObjectUrl}
              controls={false}
              muted={soundOff}
              onPlayable={handlePlayable}
            />
          )}
          {renderSubtitleOverlay(false)}
        </div>
        {!showMissingResource ? (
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
      {detached.supported && !detached.win && !showMissingResource ? (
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
        : <div className="video-analysis__sticky-player">{playerBlock}</div>}
    </>
  );

  return (
    <div className="video-analysis">
      <VideoFileInput video={video} />

      {!source ? renderSourceSetup() : (
        <div className="video-analysis__workspace">
          <div className="video-analysis__player-column">
            <VideoCloudStatus video={video} />
            {renderPlayerBlock()}
            {/* Synchronizing: the controls sit right under the player bar, as the scout works on both. */}
            {renderCalibrationActive()}
            {isRapidSync ? renderRapidSync() : null}
            {videoError && (source.kind === 'url' || source.kind === 'youtube') ? (
              <RemoteVideoErrorHelp source={source} youtubeErrorCode={youtubeErrorCode} />
            ) : null}
            <PhoneFold label={t('videoAndSync')} className="video-analysis__setup-fold" defaultOpen={needsCalibration}>
            <section className="video-analysis__padding">
              <VideoPaddingControl label={t('videoPaddingBefore')} value={videoAnalysis.paddingBeforeSeconds}
                onChange={paddingBeforeSeconds => persistVideoAnalysis({ paddingBeforeSeconds })} />
              <VideoPaddingControl label={t('videoPaddingAfter')} value={videoAnalysis.paddingAfterSeconds}
                onChange={paddingAfterSeconds => persistVideoAnalysis({ paddingAfterSeconds })} />
              <label className="video-analysis__auto-advance">
                <input
                  type="checkbox"
                  checked={autoAdvance}
                  onChange={(event) => setAutoAdvance(event.target.checked)}
                />
                <span>{t('videoAutoAdvance')}</span>
              </label>
            </section>
            {renderFineTuning()}
            <div className="video-analysis__source-bar">
              <span
                className="video-analysis__source-label"
                title={
                  source.kind === 'file' ? source.path
                    : source.kind === 'youtube' || source.kind === 'url' ? source.url
                      : source.kind === 'webcam' ? (source.recordingPath ?? source.deviceLabel ?? '')
                        : source.url
                }
              >
                <span aria-hidden="true">🎞 </span>
                {source.kind === 'file'
                  ? (source.fileName ?? source.path)
                  : source.kind === 'youtube' || source.kind === 'url'
                    ? source.url
                    : source.kind === 'webcam'
                      ? (source.deviceLabel ?? t('videoSourceWebcam'))
                      : t('videoSourceRtsp')}
              </span>
              <div className="video-analysis__source-actions">
                {source.kind === 'youtube' ? (
                  <YouTubeSourceHelpButton open={youtubeNotice.open} onToggle={youtubeNotice.toggle} />
                ) : null}
                {source.kind === 'youtube' || source.kind === 'url' ? (
                  <button type="button" className="btn-secondary btn-small" onClick={() => void video.openVideoFilePicker(true)}>
                    {t('videoReplaceWithLocal')}
                  </button>
                ) : null}
                {source.kind === 'file' || source.kind === 'youtube' || source.kind === 'url' ? (
                  <button
                    type="button"
                    className="btn-secondary btn-small"
                    onClick={() => setIsReplacingWithYoutube((value) => !value)}
                    aria-expanded={isReplacingWithYoutube}
                  >
                    {t('videoReplaceWithYoutube')}
                  </button>
                ) : null}
                {source.kind === 'file' && !videoAnalysis.cloudCopy && cloudCopy === 'none'
                  && cloudSyncController.status.state !== 'off' && canUploadVideos() ? (
                  <button type="button" className="btn-secondary btn-small" onClick={() => void askToUploadMatchVideo(project.metadata.id, true)}>
                    {t('videoUploadToCloud')}
                  </button>
                ) : null}
                <button type="button" className="btn-secondary btn-small" onClick={() => void video.removeSource()}>
                  {t('videoRemoveSource')}
                </button>
              </div>
            </div>
            {(source.kind === 'file' || source.kind === 'youtube' || source.kind === 'url') && isReplacingWithYoutube ? (
              <div className="video-analysis__replace-youtube">
                <RemoteVideoForm
                  onLoad={(url) => {
                    const reason = video.loadRemote(url, true);
                    if (!reason) setIsReplacingWithYoutube(false);
                    return reason;
                  }}
                  hint={<p className="video-analysis__hint">{t('videoReplaceKeepsSync')}</p>}
                />
              </div>
            ) : null}
            {(source.kind === 'youtube' || source.kind === 'url') && youtubeNotice.open ? (
              <YouTubeSourceNotice onClose={youtubeNotice.close} />
            ) : null}
            {renderCalibration()}
            </PhoneFold>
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
                <PhoneFold label={t('videoToolbarClips')} className="video-analysis__clips-fold">
                <div className="video-analysis__toolbar-group" role="group" aria-label={t('videoToolbarClips')}>
                  <span className="video-analysis__toolbar-label">{t('videoToolbarClips')}</span>
                  {!isDefaultVideoChainFilters(filters) || entrySequence.isCustom ? (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void startClipExport(filteredEntries, 'clips')}
                      disabled={Boolean(exportUnavailableReason) || isExporting || !isPlayable || !hasSyncedFilteredEntries}
                      title={exportUnavailableReason ?? t('videoExportClips')}
                    >
                      {t('videoExportClips')}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void startClipExport(starredEntries, 'clips-starred')}
                    disabled={Boolean(exportUnavailableReason) || isExporting || !isPlayable || !hasSyncedStarredEntries}
                    title={exportUnavailableReason ?? t('videoExportStarredClips')}
                  >
                    {t('videoExportStarredClips')}
                  </button>
                  <ClipSubtitleControls view={viewSubtitles} onViewChange={setViewSubtitles} mode={clipSubtitleMode} onModeChange={setClipSubtitleMode} infoView={infoView} onInfoViewChange={setInfoView} infoExport={infoExport} onInfoExportChange={setInfoExport} burn={burnIn} onBurnChange={setBurnIn} scale={subtitleScale} onScaleChange={setSubtitleScale} disabled={isExporting} />
                  <ClipSizeSelect value={clipSize} onChange={setClipSize} withAudio={withAudio} onWithAudioChange={setWithAudio} durationSeconds={clipsDurationSeconds} disabled={isExporting} />
                </div>
                </PhoneFold>
                {notes.length > 0 ? (
                  <div className="video-analysis__toolbar-group">
                    <button
                      type="button"
                      className="btn-secondary"
                      aria-pressed={showNotesTable}
                      onClick={() => setShowNotesTable((prev) => !prev)}
                    >
                      {t('pointNoteVideoTableButton', { count: notes.length })}
                    </button>
                  </div>
                ) : null}
              </div>
              {!isPlayable ? <p className="video-analysis__play-hint">{t('videoPlayNeedsVideo')}</p> : null}
            </div>
            {showNotesTable && notes.length > 0 ? (
              <PointNotesTable
                project={project}
                videoMode={{
                  starredTouchIds: videoAnalysis.starredTouchIds,
                  resolveVideoSeconds: (note) => {
                    const targetEntry = note.touchId
                      ? eventIndex.entries.find((entry) => entry.touchId === note.touchId)
                      : eventIndex.entries.find(
                          (entry) => entry.setNumber === note.setNumber && entry.rallyNumber === note.rallyNumber,
                        );
                    const computed = targetEntry ? getEntryVideoSeconds(targetEntry) : null;
                    if (computed !== null) return computed;
                    return typeof note.videoTimeSeconds === 'number' && Number.isFinite(note.videoTimeSeconds)
                      ? note.videoTimeSeconds
                      : null;
                  },
                  onJumpToNote: (note) => {
                    const targetEntry = note.touchId
                      ? eventIndex.entries.find((entry) => entry.touchId === note.touchId)
                      : eventIndex.entries.find(
                          (entry) => entry.setNumber === note.setNumber && entry.rallyNumber === note.rallyNumber,
                        );
                    if (targetEntry && getEntryVideoSeconds(targetEntry) !== null) {
                      playEntry(targetEntry, false);
                      return;
                    }
                    if (typeof note.videoTimeSeconds === 'number' && Number.isFinite(note.videoTimeSeconds) && playerRef.current) {
                      playerRef.current.seekTo(Math.max(0, note.videoTimeSeconds - videoAnalysis.paddingBeforeSeconds), true);
                    }
                  },
                  onToggleStar: (row: PointNoteTableRow) => {
                    if (row.primaryTouchId) {
                      toggleStar(row.primaryTouchId);
                    }
                  },
                }}
              />
            ) : null}
            {exportUnavailableReason ? (
              <p className="video-analysis__hint">
                {exportUnavailableReason}{' '}
                <YouTubeSourceHelpButton open={youtubeNotice.open} onToggle={youtubeNotice.toggle} />
              </p>
            ) : null}
            {exportProgress ? (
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
            ) : null}
            {exportBackend === 'recorder' ? (
              <p className="video-analysis__hint">{t('videoExportKeepTabOpen')}</p>
            ) : null}
            {exportSizeNote && exportSavedPath ? <p className="video-analysis__hint">{t('videoClipSizeNotApplied')}</p> : null}
            {burnNote && exportSavedPath ? <p className="video-analysis__hint">{t('videoBurnNotApplied')}</p> : null}
            {exportSavedPath ? (
              <p className="video-analysis__hint">{t('videoExportSaved', { path: exportSavedPath })}</p>
            ) : null}
            {exportError ? <p className="video-analysis__error">{t('videoExportError')}</p> : null}
            {entrySequence.isCustom ? (
              <p className="video-analysis__sequence-note">
                {t('videoSequenceActive')}
                {' '}
                <button type="button" className="btn-secondary btn-small" onClick={entrySequence.reset}>{t('videoSequenceReset')}</button>
              </p>
            ) : null}
            {filteredEntries.length > 0 ? (
              <VideoEventsTable
                columns={tableColumns}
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

          {/* Sharing comes last: it is used once, when the list is ready, and
              must not sit between the video and the list being worked on. It is outside
              the events column so the sticky video stops following when it is reached. */}
          <div className="video-analysis__share-column">
            {source.kind === 'file' ? <PlaylistFileActions
              fileBaseName={sanitizeFileNamePart(matchTitle) || 'match'}
              playlist={{
                title: matchTitle,
                subtitle: [project.metadata.competition, formatDisplayDate(project.metadata.playedAt, { withTime: true })].filter(Boolean).join(' · '),
                source: { kind: 'file', fileName: source.fileName ?? source.path },
                clips: buildLocalPlaylistClips(filteredEntries.map(entry => ({
                  videoSeconds: getEntryVideoSeconds(entry), label: getEntryCode(entry),
                  description: getEntryDescription(entry), caption: `S${entry.setNumber} · ${entry.homeScore}-${entry.awayScore}`,
                })), videoAnalysis.paddingBeforeSeconds, videoAnalysis.paddingAfterSeconds),
              }}
            /> : null}
            {source.kind === 'youtube' || source.kind === 'url' || playlistArchive.length > 0 ? (
              renderPlaylistActions(source.kind !== 'youtube' && source.kind !== 'url')
            ) : null}
          </div>
        </div>
      )}
      {noteModalState ? (
        <PointNoteModal
          note={noteModalState.existingNote}
          setNumber={noteModalState.entry.setNumber}
          homeScore={noteModalState.entry.homeScore}
          awayScore={noteModalState.entry.awayScore}
          onSave={({ tags, customKeywords, text }: { tags: PointNoteTag[]; customKeywords: string[]; text: string }) => {
            if (noteModalState.existingNote) {
              persistVideoAnalysis({
                notes: updatePointNote(notes, noteModalState.existingNote.id, { tags, customKeywords, text }),
              });
            } else {
              const created = createPointNote({
                touchId: noteModalState.entry.touchId,
                setNumber: noteModalState.entry.setNumber,
                rallyNumber: noteModalState.entry.rallyNumber,
                homeScore: noteModalState.entry.homeScore,
                awayScore: noteModalState.entry.awayScore,
                videoTimeSeconds: noteModalState.videoSeconds ?? undefined,
                tags,
                customKeywords,
                text,
              });
              persistVideoAnalysis({ notes: addPointNote(notes, created) });
            }
            setNoteModalState(null);
          }}
          onDelete={noteModalState.existingNote ? () => {
            persistVideoAnalysis({ notes: deletePointNote(notes, noteModalState.existingNote!.id) });
            setNoteModalState(null);
          } : undefined}
          onClose={() => setNoteModalState(null)}
        />
      ) : null}
    </div>
  );
}
