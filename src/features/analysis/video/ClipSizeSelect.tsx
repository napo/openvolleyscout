// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from '@src/i18n';
import { ffmpegInstallHintKey } from './system-ffmpeg';
import { useClipRecodeSupport } from './use-clip-recode-support';
import { CLIP_SIZE_PRESET_ORDER, estimateClipSizeMegabytes, type ClipSizePreset } from './clip-size-preset';

const LABEL_KEYS: Record<ClipSizePreset, 'videoClipSizeOriginal' | 'videoClipSizeYoutube' | 'videoClipSizeWhatsapp' | 'videoClipSizeSmall'> = {
  original: 'videoClipSizeOriginal',
  youtube: 'videoClipSizeYoutube',
  whatsapp: 'videoClipSizeWhatsapp',
  small: 'videoClipSizeSmall',
};

/** The size of the exported video clips: the original pictures, or smaller for YouTube, WhatsApp or sending. */
export function ClipSizeSelect({ value, onChange, withAudio, onWithAudioChange, durationSeconds, disabled }: {
  value: ClipSizePreset;
  onChange: (preset: ClipSizePreset) => void;
  /** Keep the sound of the video in the exported clips. */
  withAudio: boolean;
  onWithAudioChange: (on: boolean) => void;
  /** Length of the clips about to be exported, for the estimate of the file size. */
  durationSeconds: number;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const support = useClipRecodeSupport();
  const canShrink = support.recode;
  const isWebm = support.webm;
  const system = support.system;
  const checking = support.checking;
  const check = support.check;
  const estimate = estimateClipSizeMegabytes(value, durationSeconds);
  return (
    <>
    <label className="video-analysis__subtitle-controls" title={t('videoClipWithAudioHint')}>
      <input type="checkbox" checked={withAudio} onChange={(event) => onWithAudioChange(event.target.checked)} disabled={disabled} />
      <span>{t('videoClipWithAudio')}</span>
    </label>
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
    </>
  );
}
