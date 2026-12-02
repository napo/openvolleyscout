// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from 'react';
import { CourtPicker } from './CourtPicker';
import { useTranslation } from '@src/i18n';
import { formatBytes } from '@src/features/sync/cloud/video-sync';
import { codecDisplayName, type VideoCodecReport } from '../probe-video-codecs';
import type { SceneCandidates } from './useSceneCandidates';
import { SYNC_CHECK_TOLERANCE_SECONDS, type SyncCheckResult } from './sync-check';

/** Seconds left for a running analysis, once there is enough done to tell (null before). */
export function analysisSecondsLeft(progress: number, startedAt: number | null, now = Date.now(), startedFrom = 0): number | null {
  // `progress` is the share of the whole video looked at; a pass that continues an earlier one started at `startedFrom`.
  const done = progress - startedFrom;
  if (startedAt === null || done < 0.02) return null;
  const elapsedSeconds = (now - startedAt) / 1000;
  if (elapsedSeconds < 10) return null;
  return Math.max(1, Math.round((elapsedSeconds * (1 - progress)) / done));
}

/** 75 -> "1:15", 4000 -> "1:06:40". */
export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/** The time left is shown to the ten seconds: a guess that jumps every second looks more exact than it is. */
const roundForDisplay = (seconds: number) => (seconds < 60 ? Math.max(10, Math.round(seconds / 10) * 10) : seconds);

/** What the video file says about itself: size, length, formats, the way it is being read. */
function VideoFileFacts({ info, method, fileName }: { info: VideoCodecReport; method: SceneCandidates['method']; fileName: string }) {
  const { t, locale } = useTranslation();
  const facts = info.facts;
  const rows: Array<[string, string]> = [];
  if (fileName) rows.push([t('videoFactFile'), fileName]);
  if (facts?.sizeBytes) rows.push([t('videoFactSize'), formatBytes(facts.sizeBytes, locale)]);
  if (facts?.durationSeconds) rows.push([t('videoFactLength'), formatClock(facts.durationSeconds)]);
  if (info.container) rows.push([t('videoFactFormat'), info.container]);
  if (info.video) {
    const parts = [codecDisplayName(info.video.codec), `${info.video.width}x${info.video.height}`];
    if (facts?.fps) parts.push(`${Math.round(facts.fps * 100) / 100} fps`);
    if (facts?.videoBitrate) parts.push(`${Math.round((facts.videoBitrate / 1_000_000) * 10) / 10} Mbit/s`);
    if (facts?.rotation) parts.push(`${facts.rotation}\u00b0`);
    rows.push([t('videoFactPicture'), parts.join(', ')]);
  }
  const sound = info.audio
    ? [codecDisplayName(info.audio.codec), facts?.audioChannels ? `${facts.audioChannels} ch` : '', facts?.audioSampleRate ? `${Math.round(facts.audioSampleRate / 100) / 10} kHz` : '',
      facts?.audioBitrate ? `${Math.round(facts.audioBitrate / 1000)} kbit/s` : ''].filter(Boolean).join(', ')
    : t('videoFormatNoSound');
  rows.push([t('videoFactSound'), sound]);
  if (facts?.title) rows.push([t('videoFactTitleTag'), facts.title]);
  if (facts?.date) rows.push([t('videoFactDate'), facts.date]);
  if (method) rows.push([t('videoFactMethod'), t(method === 'webcodecs' ? 'videoFactMethodDecoder' : 'videoFactMethodPlayback')]);
  return (
    <details className="video-analysis__file-facts" open>
      <summary>{t('videoFactsTitle')}</summary>
      <dl>
        {rows.map(([label, value]) => (<div key={label}><dt>{label}</dt><dd>{value}</dd></div>))}
      </dl>
    </details>
  );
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
  const [courtOpen, setCourtOpen] = useState(false);
  const { state, progress, times, complete, reliableUntil } = candidates;
  const firstMiss = result && result.unconfirmed.length > 0 ? describeServe(result.unconfirmed[0]) : null;
  // Ticks every second while the analysis runs, so the elapsed time and the time left move on their own.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (state !== 'running') return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [state]);
  const secondsLeft = state === 'running' ? analysisSecondsLeft(progress, candidates.startedAt, now, candidates.startProgress) : null;
  const elapsed = candidates.startedAt !== null ? (now - candidates.startedAt) / 1000 : 0;
  const hasPartial = state === 'ready' && !complete && reliableUntil > 0;

  return (
    <section className="video-analysis__auto-sync" aria-label={t('videoAutoSyncTitle')}>
      <h4>{t('videoAutoSyncTitle')}</h4>
      {state === 'unavailable' ? <p className="video-analysis__hint">{t('videoAutoSyncUnavailable')}</p> : null}
      {state === 'failed' ? <p className="video-analysis__hint video-analysis__hint--warning" role="status">{t('videoAutoSyncFailed')}</p> : null}
      {state === 'idle' || state === 'failed' ? <p className="video-analysis__hint">{t('videoAutoSyncTimeNote')}</p> : null}
      {state === 'running' ? (
        <>
          <progress className="video-analysis__auto-sync-bar" max={1} value={progress} aria-label={t('videoAutoSyncAnalyzing', { percent: String(Math.round(progress * 100)) })} />
          <p className="video-analysis__hint" role="status" aria-live="polite">
            {t('videoAutoSyncAnalyzing', { percent: String(Math.round(progress * 100)) })}
            {' '}{t('videoAutoSyncElapsed', { time: formatClock(elapsed) })}
            {' '}{secondsLeft !== null ? t('videoAutoSyncEta', { time: formatClock(roundForDisplay(secondsLeft)) }) : t('videoAutoSyncEtaWait')}
          </p>
          {candidates.fileInfo ? <VideoFileFacts info={candidates.fileInfo} method={candidates.method} fileName={candidates.fileName} /> : null}
          <p className="video-analysis__hint">{t('videoAutoSyncTimeNote')}</p>
          {times.length > 0 ? <p className="video-analysis__hint">{t('videoAutoSyncPartialUse', { count: String(times.length) })}</p> : null}
        </>
      ) : null}
      {state === 'ready' && complete ? <p className="video-analysis__hint" role="status">{t('videoAutoSyncReady', { count: String(times.length) })}</p> : null}
      {hasPartial ? (
        <p className="video-analysis__hint" role="status">{t('videoAutoSyncPartialReady', { minutes: String(Math.round(reliableUntil / 60)), count: String(times.length) })}</p>
      ) : null}
      {state !== 'unavailable' ? (
        <p className="video-analysis__hint" role="status">
          {candidates.court ? t('courtSetNote') : null}
          {candidates.outdatedCourt ? ` ${t('courtOutdated')}` : null}
        </p>
      ) : null}
      <div className="video-analysis__missing-actions">
        {state !== 'unavailable' && state !== 'running' ? (
          <button type="button" className="btn-secondary" onClick={() => setCourtOpen(true)}>{candidates.court ? t('courtEdit') : t('courtButton')}</button>
        ) : null}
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
      {courtOpen ? <CourtPicker initial={candidates.court} grabFrame={candidates.grabFrame} onSave={candidates.setCourt} onClose={() => setCourtOpen(false)} /> : null}
    </section>
  );
}
