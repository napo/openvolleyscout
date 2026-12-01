// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from 'react';
import { getVideoSourceKey, type MatchVideoSource } from '@src/domain/video/types';
import { openLocalVideoSource } from '../clip-export-runner';
import { resolveLocalVideoUrl } from '../VideoPlayerView';
import { probeVideoCodecs, type VideoCodecReport } from '../probe-video-codecs';
import { clearSceneCandidates, loadSceneCandidates, saveSceneCandidates } from './candidate-store';
import {
  SceneAnalysisAbort,
  SceneAnalysisUnsupportedError,
  analyseVideoScenes,
  analyseVideoScenesByPlayback,
  canAnalyseVideoScenesByPlayback,
  sceneAnalysisMethod,
  type SceneAnalysis,
} from './scene-analysis';
import { mergeSceneCandidates, resumeStartSeconds } from './scene-motion';

export type SceneCandidatesState = 'off' | 'unavailable' | 'idle' | 'running' | 'ready' | 'failed';

export interface SceneCandidates {
  state: SceneCandidatesState;
  /** 0..1 of the pass that is running. */
  progress: number;
  /** When the running pass started (ms), for the time left. */
  startedAt: number | null;
  /** What the video file says about itself (size, length, formats...), read when an analysis starts. */
  fileInfo: VideoCodecReport | null;
  /** Name of the video file. */
  fileName: string;
  /** How the video is being read: by the decoder of the browser or by playing it fast. */
  method: 'webcodecs' | 'playback' | null;
  /** Seconds of the video where a rally may start, in time order: only the part that can be trusted so far. */
  times: number[];
  /** Up to where the video was looked at and the candidates can be trusted. */
  reliableUntil: number;
  durationSeconds: number;
  /** The whole video was looked at. */
  complete: boolean;
  /** Starts the analysis, or continues it from where an earlier pass stopped. */
  analyse: () => void;
  /** Starts again from the beginning of the video. */
  restart: () => void;
  /** Stops; what was found so far is kept and used. */
  cancel: () => void;
  discard: () => void;
}

/**
 * The detected actions of a match video, for the experimental automatic synchronization. Only a
 * video file saved on this device can be read ('unavailable' for a YouTube or web link, or when the
 * window cannot decode or play video). The analysis is incremental: what is found is usable while it
 * goes on, a stopped analysis keeps its part and can be continued, and a result is kept for the same
 * video source and found again only on request.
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
  const [times, setTimes] = useState<number[]>([]);
  const [reliableUntil, setReliableUntil] = useState(0);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [state, setState] = useState<SceneCandidatesState>('off');
  const [progress, setProgress] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [fileInfo, setFileInfo] = useState<VideoCodecReport | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const latest = useRef({ times, reliableUntil, durationSeconds });
  latest.current = { times, reliableUntil, durationSeconds };

  useEffect(() => {
    abortRef.current?.abort();
    if (!enabled) { setState('off'); setTimes([]); setReliableUntil(0); return; }
    if (!readable) { setState('unavailable'); setTimes([]); setReliableUntil(0); return; }
    const stored = loadSceneCandidates(matchId, sourceKey);
    setTimes(stored?.times ?? []);
    setReliableUntil(stored?.reliableUntil ?? 0);
    setDurationSeconds(stored?.durationSeconds ?? 0);
    setState(stored ? 'ready' : 'idle');
    setProgress(0);
  }, [enabled, readable, matchId, sourceKey]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback((fromBeginning: boolean) => {
    if (!readable || !source || source.kind !== 'file') return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const before = latest.current;
    const complete = before.durationSeconds > 0 && before.reliableUntil >= before.durationSeconds - 1;
    const startSeconds = !fromBeginning && before.reliableUntil > 0 && !complete ? resumeStartSeconds(before.reliableUntil) : 0;
    const earlier = startSeconds > 0 ? before.times : [];
    const keep = (candidates: Array<{ seconds: number }>, until: number, duration: number) => {
      const merged = mergeSceneCandidates(earlier, candidates.map((entry) => entry.seconds), startSeconds);
      setTimes(merged);
      setReliableUntil(until);
      if (duration > 0) setDurationSeconds(duration);
      saveSceneCandidates(matchId, { sourceKey, times: merged, durationSeconds: duration || before.durationSeconds, reliableUntil: until, analysedAt: Date.now() });
    };
    setState('running');
    setProgress(0);
    setStartedAt(Date.now());
    setFileInfo(null);
    if (!startSeconds) { setTimes([]); setReliableUntil(0); }
    void (async () => {
      try {
        const run = {
          signal: controller.signal,
          startSeconds,
          onProgress: setProgress,
          // What is found so far already helps the rapid synchronization, before the end.
          onPartial: (partial: { candidates: Array<{ seconds: number }>; reliableUntil: number }) => {
            setTimes(mergeSceneCandidates(earlier, partial.candidates.map((entry) => entry.seconds), startSeconds));
            setReliableUntil(partial.reliableUntil);
          },
        };
        // What the file says about itself is shown while the analysis runs (a failure here changes nothing).
        void (async () => {
          try {
            const infoSource = await openLocalVideoSource(source.path, fileObjectUrl);
            if (infoSource) setFileInfo(await probeVideoCodecs(infoSource, { facts: true }));
          } catch { /* the facts are only a help */ }
        })();
        const playbackUrl = resolveLocalVideoUrl(source.path, fileObjectUrl);
        let result: SceneAnalysis;
        if (sceneAnalysisMethod() === 'webcodecs') {
          const video = await openLocalVideoSource(source.path, fileObjectUrl);
          if (!video) { setState('unavailable'); return; }
          try {
            result = await analyseVideoScenes(video, run);
          } catch (error) {
            // A codec this window cannot decode: the slower way through the player may still read it.
            if (!(error instanceof SceneAnalysisUnsupportedError) || !playbackUrl || !canAnalyseVideoScenesByPlayback()) throw error;
            result = await analyseVideoScenesByPlayback(playbackUrl, run);
          }
        } else {
          if (!playbackUrl) { setState('unavailable'); return; }
          result = await analyseVideoScenesByPlayback(playbackUrl, run);
        }
        keep(result.candidates, result.reliableUntil, result.durationSeconds);
        setState('ready');
      } catch (error) {
        if (error instanceof SceneAnalysisAbort || controller.signal.aborted) {
          // Stopped: the part that was looked at is kept and can be continued.
          const partial = error instanceof SceneAnalysisAbort ? error.partial : null;
          if (partial) keep(partial.candidates, partial.reliableUntil, latest.current.durationSeconds);
          setState(partial || latest.current.times.length > 0 ? 'ready' : 'idle');
          return;
        }
        console.warn('Video scene analysis failed', error);
        setState('failed');
      } finally {
        setStartedAt(null);
      }
    })();
  }, [readable, source, fileObjectUrl, matchId, sourceKey]);

  const analyse = useCallback(() => run(false), [run]);
  const restart = useCallback(() => run(true), [run]);
  const cancel = useCallback(() => abortRef.current?.abort(), []);
  const discard = useCallback(() => {
    clearSceneCandidates(matchId);
    setTimes([]);
    setReliableUntil(0);
    setState(readable ? 'idle' : 'unavailable');
  }, [matchId, readable]);

  const complete = durationSeconds > 0 && reliableUntil >= durationSeconds - 1;
  return { state, progress, startedAt, fileInfo, fileName: source?.kind === 'file' ? (source.fileName ?? source.path.split(/[\\/]/).pop() ?? source.path) : '', method: readable ? sceneAnalysisMethod() : null, times, reliableUntil, durationSeconds, complete, analyse, restart, cancel, discard };
}
