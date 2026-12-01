// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { useTranslation } from '@src/i18n';
import { openLocalVideoSource, openTauriFileSource } from './clip-export-runner';
import { codecDisplayName, probeVideoCodecs, videoCodecVerdict, type VideoCodecReport } from './probe-video-codecs';
import { isContentUri } from './video-playback-errors';

/** The local video as a source to read its codecs: on Android the copy in the app cache, as the player uses. */
async function openForCheck(path: string, fileObjectUrl: string | null) {
  if (isTauri() && isContentUri(path)) {
    const { ensureAppCacheVideoCopy } = await import('./android-video-cache');
    return openTauriFileSource(await ensureAppCacheVideoCopy(path, () => undefined, new AbortController().signal));
  }
  return openLocalVideoSource(path, fileObjectUrl);
}

/**
 * Shown when a local video will not play: reads the file's own codecs and says what this device cannot
 * play (the picture or only the sound) and what to do, so a video whose only problem is its sound is not
 * re-encoded for half an hour.
 */
export function VideoFormatCheck({ path, fileObjectUrl }: { path: string; fileObjectUrl: string | null }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'idle' | 'checking' | 'failed'>('idle');
  const [report, setReport] = useState<VideoCodecReport | null>(null);

  const check = () => {
    setState('checking');
    void (async () => {
      try {
        const source = await openForCheck(path, fileObjectUrl);
        if (!source) { setState('failed'); return; }
        setReport(await probeVideoCodecs(source));
        setState('idle');
      } catch (error) {
        console.warn('Video format check failed', error);
        setState('failed');
      }
    })();
  };

  const verdict = report ? videoCodecVerdict(report) : null;
  const video = report?.video ? `${codecDisplayName(report.video.codec)}, ${report.video.width}x${report.video.height}` : '-';
  const audio = report?.audio ? codecDisplayName(report.audio.codec) : t('videoFormatNoSound');
  return (
    <div className="video-analysis__format-check">
      {!report ? (
        <button type="button" className="btn-secondary" disabled={state === 'checking'} onClick={check}>
          {state === 'checking' ? t('videoFormatChecking') : t('videoFormatCheck')}
        </button>
      ) : null}
      {state === 'failed' ? <p className="video-analysis__hint video-analysis__hint--warning" role="status">{t('videoFormatCheckFailed')}</p> : null}
      {report && verdict ? (
        <>
          <p className="video-analysis__hint">{t('videoFormatReport', { video, audio })}</p>
          <p role="status">{t(verdict === 'video-unsupported' ? 'videoFormatVerdictVideo'
            : verdict === 'audio-unsupported' ? 'videoFormatVerdictAudio'
              : verdict === 'supported' ? 'videoFormatVerdictSupported' : 'videoFormatVerdictUnreadable')}</p>
          {verdict === 'audio-unsupported' ? <p className="video-analysis__hint"><code>ffmpeg -i video.mp4 -c:v copy -c:a aac video-aac.mp4</code></p> : null}
        </>
      ) : null}
    </div>
  );
}
