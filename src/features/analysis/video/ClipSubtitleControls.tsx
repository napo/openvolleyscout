// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from '@src/i18n';
import { CLIP_SUBTITLE_MODES, type ClipSubtitleMode } from './clip-subtitle';
import { SubtitleSizeControl } from './SubtitleSizeControl';
import { useClipRecodeSupport } from './use-clip-recode-support';

const MODE_KEYS: Record<ClipSubtitleMode, 'videoSubtitleModeNone' | 'videoSubtitleModeCode' | 'videoSubtitleModeReadable'> = {
  none: 'videoSubtitleModeNone',
  code: 'videoSubtitleModeCode',
  readable: 'videoSubtitleModeReadable',
};

/** The subtitles of the video clips: shown over the video on request, and what goes into an exported file. */
export function ClipSubtitleControls({ view, onViewChange, mode, onModeChange, infoView, onInfoViewChange, infoExport, onInfoExportChange, burn, onBurnChange, scale, onScaleChange, disabled }: {
  view: boolean;
  onViewChange: (on: boolean) => void;
  mode: ClipSubtitleMode;
  onModeChange: (mode: ClipSubtitleMode) => void;
  /** The match line over the video, top-right. */
  infoView: boolean;
  onInfoViewChange: (on: boolean) => void;
  /** The match line inside the exported file. */
  infoExport: boolean;
  onInfoExportChange: (on: boolean) => void;
  /** Write the lines onto the picture (the video is made again) instead of a subtitle track in the file. */
  burn: boolean;
  onBurnChange: (on: boolean) => void;
  /** Size of the subtitles (1 is the usual one). */
  scale: number;
  onScaleChange: (scale: number) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const support = useClipRecodeSupport();
  const anyLine = mode !== 'none' || infoExport;
  return (
    <>
      <label className="video-analysis__subtitle-controls" title={t('videoSubtitleViewHint')}>
        <input type="checkbox" checked={view} onChange={(event) => onViewChange(event.target.checked)} />
        <span>{t('videoSubtitleView')}</span>
      </label>
      <label className="video-analysis__subtitle-controls">
        <span>{t('videoSubtitleExport')}</span>
        <select value={mode} onChange={(event) => onModeChange(event.target.value as ClipSubtitleMode)} disabled={disabled}>
          {CLIP_SUBTITLE_MODES.map((option) => (
            <option key={option} value={option}>{t(MODE_KEYS[option])}</option>
          ))}
        </select>
      </label>
      <SubtitleSizeControl scale={scale} onChange={onScaleChange} />
      <label className="video-analysis__subtitle-controls" title={t('videoMatchInfoHint')}>
        <input type="checkbox" checked={infoView} onChange={(event) => onInfoViewChange(event.target.checked)} />
        <span>{t('videoMatchInfoView')}</span>
      </label>
      <label className="video-analysis__subtitle-controls" title={t('videoMatchInfoHint')}>
        <input type="checkbox" checked={infoExport} onChange={(event) => onInfoExportChange(event.target.checked)} disabled={disabled} />
        <span>{t('videoMatchInfoExport')}</span>
      </label>
      {anyLine ? (
        <label className="video-analysis__subtitle-controls" title={support.burn === false ? t('videoBurnUnsupported') : t('videoBurnHint')}>
          <span>{t('videoBurnWhere')}</span>
          <select value={burn && support.burn !== false ? 'picture' : 'file'} onChange={(event) => onBurnChange(event.target.value === 'picture')} disabled={disabled}>
            <option value="file">{t('videoBurnFile')}</option>
            <option value="picture" disabled={support.burn === false}>{t('videoBurnPicture')}</option>
          </select>
        </label>
      ) : null}
    </>
  );
}
