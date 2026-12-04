// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { getVideoSourceKey, type MatchVideoSource } from '@src/domain/video/types';
import { openLocalVideoSource } from '../clip-export-runner';
import { resolveLocalVideoUrl } from '../VideoPlayerView';
import { probeVideoCodecs, type VideoCodecReport } from '../probe-video-codecs';
import { clearSceneCandidates, loadCourt, loadDismissed, loadSceneCandidates, saveCourt, saveDismissed, saveSceneCandidates } from './candidate-store';
import { dismiss, emptyHistory, redo, restoreAll, undo, withoutDismissed, type DismissHistory } from './dismissed-actions';
import { courtKey, courtMask, type CourtCorners } from './court';
import { grabVideoFrame, type GrabbedFrame } from './video-frame';
import {
  SceneAnalysisAbort,
  SceneAnalysisUnsupportedError,
  analyseVideoScenes,
  analyseVideoScenesByPlayback,
  canAnalyseVideoScenesByPlayback,
  sceneAnalysisMethod,
  type SceneAnalysis,
} from './scene-analysis';
import { isUserBusy } from './user-activity';
import { mergeSceneCandidates, resumeStartSeconds, type SceneCandidate } from './scene-motion';

export type SceneCandidatesState = 'off' | 'unavailable' | 'idle' | 'running' | 'ready' | 'failed';

export interface SceneCandidates {
  state: SceneCandidatesState;
  /** 0..1 of the whole video looked at: a pass that continues an earlier one starts from where that one arrived. */
  progress: number;
  /** Where the running pass started, on the same 0..1 scale (0 when it starts from the beginning). */
  startProgress: number;
  /** When the running pass started (ms), for the time left. */
  startedAt: number | null;
  /** What the video file says about itself (size, length, formats...), read when an analysis starts. */
  fileInfo: VideoCodecReport | null;
  /** Name of the video file. */
  fileName: string;
  /** How the video is being read: by the decoder of the browser or by playing it fast. */
  method: 'webcodecs' | 'playback' | null;
  /** Seconds of the video where a rally may start, in time order: only the part that can be trusted so far, without the ones the person removed. */
  times: number[];
  /** How long the picture stood still before each of the `times`, in seconds (empty when not known: a result saved by an earlier version). */
  quiet: number[];
  /** How long the court stood empty before each action (time-out, break between sets); -1 for none, and empty when the people on the court were not counted. */
  empty: number[];
  /** Up to where the video was looked at and the candidates can be trusted. */
  reliableUntil: number;
  durationSeconds: number;
  /** The whole video was looked at. */
  complete: boolean;
  /** An analysis of this video was started in this session (what is shown was not found earlier). */
  ranHere: boolean;
  /** The court drawn on the video: the movement is measured only inside it (null = the whole picture). */
  court: CourtCorners | null;
  setCourt: (court: CourtCorners | null) => void;
  /** The result was made with another court (or none) than the one drawn now: doing the search again uses the new one. */
  outdatedCourt: boolean;
  /** A picture of the video at a moment, to draw the court on. */
  grabFrame: (seconds: number) => Promise<GrabbedFrame | null>;
  /** An address the video can be played from, to look through it while drawing the court (null when it cannot be played here). */
  videoUrl: string | null;
  /** The analysis waits whenever the person is tapping or typing, so it never competes with their work. */
  background: boolean;
  setBackground: (background: boolean) => void;
  /** Removes a detected action from the list of this video (it can be taken back). */
  dismissAction: (seconds: number) => void;
  undoDismiss: () => void;
  redoDismiss: () => void;
  /** Brings back every action that was removed (one step for the undo). */
  restoreDismissed: () => void;
  /** How many detected actions are removed from the list now. */
  dismissedCount: number;
  canUndoDismiss: boolean;
  canRedoDismiss: boolean;
  /** Starts the analysis, or continues it from where an earlier pass stopped. First asks the person to check the court (see `courtPending`). */
  analyse: () => void;
  /** Starts again from the beginning of the video (also after the court was checked). */
  restart: () => void;
  /** A search was asked for and waits for the person to check the court drawn on the video. */
  courtPending: boolean;
  /** The court the person confirmed: it is saved and the waiting search starts with it. */
  confirmCourt: (court: CourtCorners | null) => void;
  /** The person gave up checking the court: no search starts. */
  cancelCourt: () => void;
  /** Stops; what was found so far is kept and used. */
  cancel: () => void;
  discard: () => void;
}

/** What is known about the analysis of one video source. It lives outside the screens, so it goes on when they change. */
interface Entry {
  state: SceneCandidatesState;
  progress: number;
  startProgress: number;
  startedAt: number | null;
  fileInfo: VideoCodecReport | null;
  times: number[];
  quiet: number[];
  /** How long the court stood empty before each candidate (-1 for none); empty when the people on the court were not counted. */
  empty: number[];
  reliableUntil: number;
  durationSeconds: number;
  background: boolean;
  ranHere: boolean;
  court: CourtCorners | null;
  /** A search waits for the court to be checked; says whether it starts again from the beginning. */
  pendingStart: { fromBeginning: boolean } | null;
  /** The detected actions the person removed from the list, and the history to take it back. */
  removed: DismissHistory;
  /** The court (as `courtKey`) the saved result was made with. */
  resultCourtKey: string;
  controller: AbortController | null;
}

const EMPTY: Entry = { state: 'idle', progress: 0, startProgress: 0, startedAt: null, fileInfo: null, times: [], quiet: [], empty: [], reliableUntil: 0, durationSeconds: 0, background: false, ranHere: false, court: null, pendingStart: null, removed: emptyHistory(), resultCourtKey: '', controller: null };
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function update(key: string, patch: Partial<Entry>): void {
  entries.set(key, { ...(entries.get(key) ?? EMPTY), ...patch });
  listeners.forEach((listener) => listener());
}

/** The result kept for the video, read once when nothing is known about it yet. */
function ensureLoaded(matchId: string, key: string): void {
  if (entries.has(key)) return;
  const stored = loadSceneCandidates(matchId, key);
  const court = loadCourt(key);
  const removed = emptyHistory(loadDismissed(key));
  if (stored) update(key, { state: 'ready', times: stored.times, quiet: stored.quiet ?? [], empty: stored.empty ?? [], reliableUntil: stored.reliableUntil, durationSeconds: stored.durationSeconds, court, resultCourtKey: stored.courtKey ?? '', removed });
  else update(key, { ...(court ? { court } : {}), removed });
}

function startAnalysis(key: string, source: Extract<MatchVideoSource, { kind: 'file' }>, fileObjectUrl: string | null, fromBeginning: boolean): void {
  const before = entries.get(key) ?? EMPTY;
  before.controller?.abort();
  const controller = new AbortController();
  const complete = before.durationSeconds > 0 && before.reliableUntil >= before.durationSeconds - 1;
  const sameCourt = courtKey(before.court) === before.resultCourtKey;
  // A result made before the people on the court were counted is not continued: it starts again from the beginning.
  const hasPauses = before.empty.length === before.times.length;
  const startSeconds = !fromBeginning && sameCourt && hasPauses && before.reliableUntil > 0 && !complete ? resumeStartSeconds(before.reliableUntil) : 0;
  // A search continued with another court than the one that made the earlier part starts again from the beginning.
  const usedCourtKey = courtKey(before.court);
  // The people on the court are counted when the court is known (it always is: the search waits for it).
  const counted = before.court !== null;
  const earlier = startSeconds > 0 ? before.times.map((seconds, index) => ({ seconds, quietSeconds: before.quiet[index] ?? -1, emptySeconds: before.empty[index] ?? -1 })) : [];
  const latest = () => entries.get(key) ?? EMPTY;
  const merge = (candidates: SceneCandidate[]) => {
    const merged = mergeSceneCandidates(earlier, candidates.map((entry) => ({ ...entry, emptySeconds: entry.emptySeconds ?? -1 })), startSeconds);
    return {
      times: merged.map((entry) => entry.seconds),
      quiet: merged.map((entry) => entry.quietSeconds),
      empty: counted ? merged.map((entry) => entry.emptySeconds ?? -1) : [],
    };
  };
  const keep = (candidates: SceneCandidate[], until: number, duration: number) => {
    const { times, quiet, empty } = merge(candidates);
    update(key, { times, quiet, empty, reliableUntil: until, ...(duration > 0 ? { durationSeconds: duration } : {}) });
    saveSceneCandidates({ sourceKey: key, times, quiet, ...(counted ? { empty } : {}), courtKey: usedCourtKey, durationSeconds: duration || before.durationSeconds, reliableUntil: until, analysedAt: Date.now() });
  };
  // A pass that continues an earlier one shows the progress of the whole video, from where that one arrived.
  const startProgress = before.durationSeconds > 0 ? Math.min(1, startSeconds / before.durationSeconds) : 0;
  update(key, {
    state: 'running', ranHere: true, resultCourtKey: usedCourtKey, progress: startProgress, startProgress, startedAt: Date.now(), fileInfo: null, controller,
    ...(startSeconds ? {} : { times: [], quiet: [], empty: [], reliableUntil: 0 }),
  });
  void (async () => {
    try {
      const run = {
        signal: controller.signal,
        startSeconds,
        onProgress: (fraction: number) => update(key, { progress: startProgress + fraction * (1 - startProgress) }),
        yieldWhile: () => latest().background && isUserBusy(),
        ...(before.court ? { courtMask: courtMask(before.court), court: before.court } : {}),
        // What is found so far already helps the rapid synchronization, before the end.
        onPartial: (partial: { candidates: SceneCandidate[]; reliableUntil: number }) => {
          update(key, { ...merge(partial.candidates), reliableUntil: partial.reliableUntil });
        },
      };
      // What the file says about itself is shown while the analysis runs (a failure here changes nothing).
      void (async () => {
        try {
          const infoSource = await openLocalVideoSource(source.path, fileObjectUrl);
          if (infoSource) update(key, { fileInfo: await probeVideoCodecs(infoSource, { facts: true }) });
        } catch { /* the facts are only a help */ }
      })();
      const playbackUrl = resolveLocalVideoUrl(source.path, fileObjectUrl);
      let result: SceneAnalysis;
      if (sceneAnalysisMethod() === 'webcodecs') {
        const video = await openLocalVideoSource(source.path, fileObjectUrl);
        if (!video) { update(key, { state: 'unavailable' }); return; }
        try {
          result = await analyseVideoScenes(video, run);
        } catch (error) {
          // A codec this window cannot decode: the slower way through the player may still read it.
          if (!(error instanceof SceneAnalysisUnsupportedError) || !playbackUrl || !canAnalyseVideoScenesByPlayback()) throw error;
          result = await analyseVideoScenesByPlayback(playbackUrl, run);
        }
      } else {
        if (!playbackUrl) { update(key, { state: 'unavailable' }); return; }
        result = await analyseVideoScenesByPlayback(playbackUrl, run);
      }
      keep(result.candidates, result.reliableUntil, result.durationSeconds);
      update(key, { state: 'ready' });
    } catch (error) {
      if (error instanceof SceneAnalysisAbort || controller.signal.aborted) {
        // Stopped: the part that was looked at is kept and can be continued.
        const partial = error instanceof SceneAnalysisAbort ? error.partial : null;
        if (partial) keep(partial.candidates, partial.reliableUntil, latest().durationSeconds);
        update(key, { state: partial || latest().times.length > 0 ? 'ready' : 'idle' });
        return;
      }
      console.warn('Video scene analysis failed', error);
      update(key, { state: 'failed' });
    } finally {
      update(key, { startedAt: null, controller: null });
    }
  })();
}

/**
 * The detected actions of a match video, for the experimental automatic synchronization and the
 * jumps between actions. Only a video file saved on this device can be read ('unavailable' for a
 * YouTube or web link, or when the window cannot decode or play video). The analysis belongs to the
 * video, not to the screen: it goes on when the person moves from the match setup to the scouting
 * or to Video analysis, what is found is usable while it goes on, a stopped analysis keeps its part
 * and can be continued, and a result is kept for the same video source and found again only on request.
 */
export function useSceneCandidates(options: {
  enabled: boolean;
  matchId: string;
  source: MatchVideoSource | undefined;
  fileObjectUrl: string | null;
}): SceneCandidates {
  const { enabled, matchId, source, fileObjectUrl } = options;
  const sourceKey = getVideoSourceKey(source);
  const readable = enabled && source?.kind === 'file' && sceneAnalysisMethod() !== null;
  const entry = useSyncExternalStore(subscribe, () => entries.get(sourceKey) ?? EMPTY);
  useEffect(() => { if (readable && sourceKey) ensureLoaded(matchId, sourceKey); }, [readable, matchId, sourceKey]);

  const fileSource = source?.kind === 'file' ? source : null;
  // The search never starts without the person checking the court first: it waits for `confirmCourt`.
  const run = useCallback((fromBeginning: boolean) => {
    if (readable && fileSource) update(sourceKey, { pendingStart: { fromBeginning } });
  }, [readable, fileSource, sourceKey]);
  const analyse = useCallback(() => run(false), [run]);
  const restart = useCallback(() => run(true), [run]);
  const confirmCourt = useCallback((court: CourtCorners | null) => {
    const waiting = entries.get(sourceKey)?.pendingStart;
    saveCourt(sourceKey, court);
    update(sourceKey, { court, pendingStart: null });
    if (waiting && readable && fileSource) startAnalysis(sourceKey, fileSource, fileObjectUrl, waiting.fromBeginning);
  }, [readable, fileSource, sourceKey, fileObjectUrl]);
  const cancelCourt = useCallback(() => update(sourceKey, { pendingStart: null }), [sourceKey]);
  const cancel = useCallback(() => entries.get(sourceKey)?.controller?.abort(), [sourceKey]);
  const setCourt = useCallback((court: CourtCorners | null) => {
    saveCourt(sourceKey, court);
    update(sourceKey, { court });
  }, [sourceKey]);
  const grabFrame = useCallback((seconds: number) => (fileSource ? grabVideoFrame(fileSource.path, fileObjectUrl, seconds) : Promise.resolve(null)), [fileSource, fileObjectUrl]);
  const changeRemoved = useCallback((change: (history: DismissHistory) => DismissHistory) => {
    const next = change((entries.get(sourceKey) ?? EMPTY).removed);
    saveDismissed(sourceKey, next.current);
    update(sourceKey, { removed: next });
  }, [sourceKey]);
  const dismissAction = useCallback((seconds: number) => changeRemoved((history) => dismiss(history, seconds)), [changeRemoved]);
  const undoDismiss = useCallback(() => changeRemoved(undo), [changeRemoved]);
  const redoDismiss = useCallback(() => changeRemoved(redo), [changeRemoved]);
  const restoreDismissed = useCallback(() => changeRemoved(restoreAll), [changeRemoved]);
  const setBackground = useCallback((background: boolean) => update(sourceKey, { background }), [sourceKey]);
  const discard = useCallback(() => {
    entries.get(sourceKey)?.controller?.abort();
    clearSceneCandidates(matchId, sourceKey);
    update(sourceKey, { state: 'idle', times: [], quiet: [], empty: [], reliableUntil: 0, durationSeconds: 0, progress: 0 });
  }, [matchId, sourceKey]);

  const state: SceneCandidatesState = !enabled ? 'off' : !readable ? 'unavailable' : entry.state;
  const complete = entry.durationSeconds > 0 && entry.reliableUntil >= entry.durationSeconds - 1;
  const shown = withoutDismissed(entry.times, entry.quiet, entry.removed.current, entry.empty);
  return {
    state, progress: entry.progress, startProgress: entry.startProgress, startedAt: entry.startedAt, fileInfo: entry.fileInfo,
    fileName: fileSource ? (fileSource.fileName ?? fileSource.path.split(/[\\/]/).pop() ?? fileSource.path) : '',
    method: readable ? sceneAnalysisMethod() : null,
    times: readable ? shown.times : [], quiet: readable ? shown.quiet : [], empty: readable ? (shown.empty ?? []) : [], reliableUntil: entry.reliableUntil, durationSeconds: entry.durationSeconds, complete, ranHere: entry.ranHere,
    court: readable ? entry.court : null, setCourt, grabFrame,
    videoUrl: readable && fileSource ? resolveLocalVideoUrl(fileSource.path, fileObjectUrl) : null,
    outdatedCourt: readable && entry.times.length > 0 && entry.state !== 'running' && courtKey(entry.court) !== entry.resultCourtKey,
    background: entry.background, setBackground, analyse, restart, cancel, discard,
    courtPending: readable && entry.pendingStart !== null, confirmCourt, cancelCourt,
    dismissAction, undoDismiss, redoDismiss, restoreDismissed, dismissedCount: entry.removed.current.length, canUndoDismiss: entry.removed.undo.length > 0, canRedoDismiss: entry.removed.redo.length > 0,
  };
}
