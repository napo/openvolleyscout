// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from '@src/i18n';
import { isTauri } from '@tauri-apps/api/core';
import { pickRecompressFormat } from './clip-recompress';
import { ffmpegInstallHintKey, readSystemFfmpegStatus, type SystemFfmpegStatus } from './system-ffmpeg';
import { CLIP_SIZE_PRESET_ORDER, estimateClipSizeMegabytes, type ClipSizePreset } from './clip-size-preset';

const LABEL_KEYS: Record<ClipSizePreset, 'videoClipSizeOriginal' | 'videoClipSizeYoutube' | 'videoClipSizeWhatsapp' | 'videoClipSizeSmall'> = {
  original: 'videoClipSizeOriginal',
  youtube: 'videoClipSizeYoutube',
  whatsapp: 'videoClipSizeWhatsapp',
  small: 'videoClipSizeSmall',
};

/** The size of the exported video clips: the original pictures, or smaller for YouTube, WhatsApp or sending. */
export function ClipSizeSelect({ value, onChange, durationSeconds, disabled }: {
  value: ClipSizePreset;
  onChange: (preset: ClipSizePreset) => void;
  /** Length of the clips about to be exported, for the estimate of the file size. */
  durationSeconds: number;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [canShrink, setCanShrink] = useState<boolean | null>(null);
  const [isWebm, setIsWebm] = useState(false);
  // The desktop app can use the ffmpeg of the computer where the web view cannot encode video.
  const [system, setSystem] = useState<SystemFfmpegStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const check = useCallback(async () => {
    setChecking(true);
    const format = await pickRecompressFormat();
    if (format) {
      setCanShrink(true);
      setIsWebm(format.kind === 'webm');
      setSystem(null);
    } else if (isTauri() && !/android|iphone|ipad/i.test(navigator.userAgent)) {
      const status = await readSystemFfmpegStatus();
      setSystem(status);
      setCanShrink(status.canEncode);
      setIsWebm(false);
    } else {
      setCanShrink(false);
    }
    setChecking(false);
  }, []);
  useEffect(() => { void check(); }, [check]);
  const estimate = estimateClipSizeMegabytes(value, durationSeconds);
  return (
    <label className="video-analysis__clip-size" title={canShrink === false ? t('videoClipSizeUnsupported') : undefined}>
      <span>{t('videoClipSize')}</span>
      <select
        value={canShrink === false ? 'original' : value}
        onChange={(event) => onChange(event.target.value as ClipSizePreset)}
        disabled={disabled}
      >
        {CLIP_SIZE_PRESET_ORDER.map((preset) => (
          <option key={preset} value={preset} disabled={preset !== 'original' && canShrink === false}>{t(LABEL_KEYS[preset])}</option>
        ))}
      </select>
      {canShrink === false && system ? (
        <span className="video-analysis__clip-size-help">
          {system.found ? t('videoClipSizeNoH264') : t('videoClipSizeInstall', { how: t(ffmpegInstallHintKey()) })}
          {' '}
          <button type="button" className="btn-secondary btn-small" onClick={() => void check()} disabled={checking}>{t('videoClipSizeRecheck')}</button>
        </span>
      ) : null}
      {isWebm && value !== 'original' ? <span className="video-analysis__clip-size-estimate">{t('videoClipSizeWebm')}</span> : null}
      {estimate !== null && canShrink !== false && durationSeconds > 0
        ? <span className="video-analysis__clip-size-estimate">{t('videoClipSizeEstimate', { size: Math.max(1, Math.round(estimate)) })}</span>
        : null}
    </label>
  );
}
