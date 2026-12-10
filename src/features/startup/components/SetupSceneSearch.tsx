// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useState } from 'react';
import { useExperimentalFeaturesStore } from '@src/app/store/experimental-features-store';
import { useTranslation } from '@src/i18n';
import type { MatchVideoSource } from '@src/domain/video/types';
import { analysisSecondsLeft, formatClock } from '@src/features/analysis/video/auto-sync/SceneAnalysisControls';
import { useSceneCandidates, type SceneCandidates } from '@src/features/analysis/video/auto-sync/useSceneCandidates';
import type { SetupVideoFile } from './SetupVideoField';
import { compareActionsWithRecord, type RecordedPlay } from '@src/features/analysis/video/auto-sync/record-comparison';
import { CourtCheck } from '@src/features/analysis/video/auto-sync/CourtCheck';

/**
 * Experimental: the search for the actions of the match video, started while the match is being
 * prepared. Call it once in the component that stays mounted through all the steps, so the search
 * goes on while the next steps are filled in; what it finds is kept for the video file, and the
 * scouting and Video analysis use it without searching again.
 */
export function useSetupSceneSearch(file: SetupVideoFile | null): SceneCandidates | null {
  const enabled = useExperimentalFeaturesStore((state) => state.scoutingFeatures['video-auto-sync']);
  const source = useMemo<MatchVideoSource | undefined>(
    () => (file ? { kind: 'file', path: file.path, fileName: file.fileName } : undefined),
    [file?.path, file?.fileName], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // A file chosen in the browser can only be read through an address of its own.
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file?.file) { setObjectUrl(null); return undefined; }
    const url = URL.createObjectURL(file.file);
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file?.file]);
  const candidates = useSceneCandidates({ enabled: enabled && file !== null, matchId: '', source, fileObjectUrl: objectUrl });
  return enabled && file ? candidates : null;
}

/** The buttons to start the search, and what it has found so far. */
export function SetupSceneSearch({ candidates, recordedPlay }: { candidates: SceneCandidates; /** The points of the scoresheet, when the match comes from one: the search is checked against them. */ recordedPlay?: RecordedPlay | null }) {
  const { t } = useTranslation();
  const { state, progress, times, complete } = candidates;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (state !== 'running') return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [state]);
  if (state === 'off') return null;
  if (state === 'unavailable') return <p className="quick-start__video-hint">{t('videoAutoSyncUnavailable')}</p>;
  const left = state === 'running' ? analysisSecondsLeft(progress, candidates.startedAt, now, candidates.startProgress) : null;
  const canStart = state === 'idle' || state === 'failed' || (state === 'ready' && !complete && candidates.reliableUntil > 0);

  return (
    <div className="quick-start__scene-search" role="group" aria-label={t('videoAutoSyncTitle')}>
      <strong>{t('videoAutoSyncTitle')}</strong>
      {state === 'failed' ? <p className="quick-start__video-hint" role="status">{t('videoAutoSyncFailed')}</p> : null}
      <p className="quick-start__video-hint">{t('setupSceneSearchHint')}</p>
      {state === 'running' ? (
        <>
          <progress max={1} value={progress} aria-label={t('videoAutoSyncAnalyzing', { percent: String(Math.round(progress * 100)) })} />
          <p className="quick-start__video-hint" role="status" aria-live="polite">
            {t('videoAutoSyncAnalyzing', { percent: String(Math.round(progress * 100)) })}
            {' '}{t('liveVideoAutoFound', { count: String(times.length) })}
            {' '}{left !== null ? t('videoAutoSyncEta', { time: formatClock(left) }) : t('videoAutoSyncEtaWait')}
          </p>
          <p className="quick-start__video-hint">{candidates.background ? t('setupSceneSearchContinues') : t('setupSceneSearchWaiting')}</p>
        </>
      ) : null}
      {state === 'ready' && complete ? <p className="quick-start__video-hint" role="status">{candidates.ranHere ? t('liveVideoAutoDone', { count: String(times.length) }) : t('liveVideoAutoAlreadyDone', { count: String(times.length) })}</p> : null}
      {state === 'ready' && complete && recordedPlay ? (() => {
        const verdict = compareActionsWithRecord(times.length, recordedPlay);
        const key = verdict === 'enough' ? 'videoActionsEnough' : 'videoActionsFewer';
        return <p className="quick-start__video-hint" role="status">{t(key, { found: String(times.length), points: String(recordedPlay.points), source: t(recordedPlay.source === 'referto' ? 'videoActionsSourceReferto' : 'videoActionsSourceRecord') })}</p>;
      })() : null}
      {candidates.court || candidates.outdatedCourt ? (
        <p className="quick-start__video-hint" role="status">{candidates.court ? t('courtSetNote') : ''}{candidates.outdatedCourt ? ` ${t('courtOutdated')}` : ''}</p>
      ) : null}
      <div className="quick-start__scene-search-actions">
        {canStart ? (
          <>
            <button type="button" className="btn-primary btn-small" onClick={() => { candidates.setBackground(false); candidates.analyse(); }}>
              {t('setupSceneSearchStartWait')}
            </button>
            <button type="button" className="btn-secondary btn-small" onClick={() => { candidates.setBackground(true); candidates.analyse(); }}>
              {t('setupSceneSearchStartBackground')}
            </button>
          </>
        ) : null}
        {state === 'ready' && complete ? (
          <button type="button" className="btn-secondary btn-small" onClick={() => { candidates.setBackground(false); candidates.restart(); }}>
            {t('liveVideoAutoRedo')}
          </button>
        ) : null}
        {state === 'running' && !candidates.background ? (
          <button type="button" className="btn-secondary btn-small" onClick={() => candidates.setBackground(true)}>{t('liveVideoAutoToBackground')}</button>
        ) : null}
        {state === 'running' ? <button type="button" className="btn-secondary btn-small" onClick={candidates.cancel}>{t('videoAutoSyncStop')}</button> : null}
      </div>
      <CourtCheck candidates={candidates} />
    </div>
  );
}
