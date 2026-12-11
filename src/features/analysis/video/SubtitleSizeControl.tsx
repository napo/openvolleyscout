// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@src/i18n';
import { clampSubtitleScale, SUBTITLE_SCALE_MAX, SUBTITLE_SCALE_MIN } from './clip-subtitle';

/**
 * The size of the subtitles: a button with letters from large to small that opens a cone, narrow
 * where the type is small and wide where it is large. The preview over the video changes as the
 * handle moves; the exported clips use the same size, in the same place of the picture.
 */
export function SubtitleSizeControl({ scale, onChange }: { scale: number; onChange: (scale: number) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const toPosition = (value: number) => ((value - SUBTITLE_SCALE_MIN) / (SUBTITLE_SCALE_MAX - SUBTITLE_SCALE_MIN)) * 100;
  const position = toPosition(scale);
  const normalPosition = toPosition(1);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="subtitle-size" ref={rootRef}>
      <button
        type="button"
        className="btn-secondary btn-small subtitle-size__button"
        aria-expanded={open}
        aria-label={t('videoSubtitleSize')}
        title={t('videoSubtitleSize')}
        onClick={() => setOpen((current) => !current)}
      >
        <svg viewBox="0 0 28 18" width="28" height="18" aria-hidden="true" focusable="false">
          <text x="0" y="17" fontSize="18" fontWeight="700" fill="currentColor">A</text>
          <text x="10" y="17" fontSize="13" fontWeight="700" fill="currentColor">A</text>
          <text x="19" y="17" fontSize="9" fontWeight="700" fill="currentColor">A</text>
        </svg>
      </button>
      {open ? (
        <div className="subtitle-size__popover" role="dialog" aria-label={t('videoSubtitleSize')}>
          <span className="subtitle-size__end subtitle-size__end--small" aria-hidden="true">A</span>
          <div className="subtitle-size__cone">
            <svg className="subtitle-size__shape" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true" focusable="false">
              <polygon className="subtitle-size__track" points="0,22 100,2 100,30 0,30" />
              <polygon className="subtitle-size__fill" points={`0,22 ${position},${22 - (20 * position) / 100} ${position},30 0,30`} />
              <line className="subtitle-size__mark" x1={normalPosition} x2={normalPosition} y1={22 - (20 * normalPosition) / 100} y2="30" />
            </svg>
            <span className="subtitle-size__thumb" style={{ left: `${position}%` }} aria-hidden="true" />
            <input
              type="range"
              min={SUBTITLE_SCALE_MIN}
              max={SUBTITLE_SCALE_MAX}
              step={0.05}
              value={scale}
              aria-label={t('videoSubtitleSize')}
              onChange={(event) => onChange(clampSubtitleScale(Number(event.target.value)))}
            />
          </div>
          <span className="subtitle-size__end subtitle-size__end--large" aria-hidden="true">A</span>
          <span className="subtitle-size__value">{Math.round(scale * 100)}%</span>
          <button type="button" className="btn-secondary btn-small" onClick={() => onChange(1)} disabled={scale === 1}>
            {t('videoSubtitleSizeReset')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
