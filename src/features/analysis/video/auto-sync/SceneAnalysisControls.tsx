// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation } from '@src/i18n';
import type { SceneCandidates } from './useSceneCandidates';
import { SYNC_CHECK_TOLERANCE_SECONDS, type SyncCheckResult } from './sync-check';

/** Minutes left for a running analysis, once there is enough done to tell (null before). */
export function analysisMinutesLeft(progress: number, startedAt: number | null, now = Date.now()): number | null {
  if (startedAt === null || progress < 0.03) return null;
  const elapsedSeconds = (now - startedAt) / 1000;
  if (elapsedSeconds < 15) return null;
  return Math.max(1, Math.ceil((elapsedSeconds * (1 - progress)) / progress / 60));
}

/**
 * Experimental automatic detection of the actions of a match video: the analysis (that can be stopped and
 * continued, and whose findings are used as they come), the way to step from one detected action to
 * the next while looking for the first serve, and a check of the current synchronization against what
 * was found. Rapid synchronization taps use the result by themselves.
 */
export function SceneAnalysisControls({ candidates, onNext, onCheck, describeServe }: {
  candidates: SceneCandidates;
  /** Takes the video to the next detected action. */
  onNext: () => void;
  /** Checks the serves placed by the sync points against the detected actions; null when none is placed. */
  onCheck: () => SyncCheckResult | null;
  /** Names the serve at a position of the checked list (for the first one without a detected action). */
  describeServe: (position: number) => string | null;
}) {
  const { t } = useTranslation();
  const [result, setResult] = useState<SyncCheckResult | null | undefined>(undefined);
  const { state, progress, times, complete, reliableUntil } = candidates;
  const firstMiss = result && result.unconfirmed.length > 0 ? describeServe(result.unconfirmed[0]) : null;
  const minutesLeft = state === 'running' ? analysisMinutesLeft(progress, candidates.startedAt) : null;
  const hasPartial = state === 'ready' && !complete && reliableUntil > 0;

  return (
    <section className="video-analysis__auto-sync" aria-label={t('videoAutoSyncTitle')}>
      <h4>{t('videoAutoSyncTitle')}</h4>
      {state === 'unavailable' ? <p className="video-analysis__hint">{t('videoAutoSyncUnavailable')}</p> : null}
      {state === 'failed' ? <p className="video-analysis__hint video-analysis__hint--warning" role="status">{t('videoAutoSyncFailed')}</p> : null}
      {state === 'idle' || state === 'failed' ? <p className="video-analysis__hint">{t('videoAutoSyncTimeNote')}</p> : null}
      {state === 'running' ? (
        <>
          <p className="video-analysis__hint" role="status" aria-live="polite">
            {t('videoAutoSyncAnalyzing', { percent: String(Math.round(progress * 100)) })}
            {minutesLeft !== null ? ` ${t('videoAutoSyncEta', { minutes: String(minutesLeft) })}` : ''}
          </p>
          <p className="video-analysis__hint">{t('videoAutoSyncTimeNote')}</p>
          {times.length > 0 ? <p className="video-analysis__hint">{t('videoAutoSyncPartialUse', { count: String(times.length) })}</p> : null}
        </>
      ) : null}
      {state === 'ready' && complete ? <p className="video-analysis__hint" role="status">{t('videoAutoSyncReady', { count: String(times.length) })}</p> : null}
      {hasPartial ? (
        <p className="video-analysis__hint" role="status">{t('videoAutoSyncPartialReady', { minutes: String(Math.round(reliableUntil / 60)), count: String(times.length) })}</p>
      ) : null}
      <div className="video-analysis__missing-actions">
        {state === 'idle' || state === 'failed' ? (
          <button type="button" className="btn-primary" onClick={candidates.analyse}>{t('videoAutoSyncAnalyze')}</button>
        ) : null}
        {hasPartial ? <button type="button" className="btn-primary" onClick={candidates.analyse}>{t('videoAutoSyncContinue')}</button> : null}
        {state === 'ready' ? (
          <button type="button" className="btn-secondary" onClick={candidates.restart}>{t('videoAutoSyncAgain')}</button>
        ) : null}
        {state === 'running' ? <button type="button" className="btn-secondary" onClick={candidates.cancel}>{t('videoAutoSyncStop')}</button> : null}
        {(state === 'ready' || state === 'running') && times.length > 0 ? (
          <>
            <button type="button" className="btn-secondary" onClick={onNext}>{t('videoAutoSyncNextAction')}</button>
            <button type="button" className="btn-secondary" onClick={() => setResult(onCheck())}>{t('videoAutoSyncCheck')}</button>
          </>
        ) : null}
      </div>
      {result === null ? <p className="video-analysis__hint" role="status">{t('videoAutoSyncCheckNone')}</p> : null}
      {result ? (
        <p className={`video-analysis__hint${result.unconfirmed.length > 0 ? ' video-analysis__hint--warning' : ''}`} role="status">
          {t('videoAutoSyncCheckResult', { confirmed: String(result.confirmed), checked: String(result.checked), seconds: String(SYNC_CHECK_TOLERANCE_SECONDS) })}
          {firstMiss ? ` ${t('videoAutoSyncCheckFirstMiss', { serve: firstMiss })}` : ''}
        </p>
      ) : null}
    </section>
  );
}
