// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Modal } from '@src/components/Modal';
import { useTranslation } from '@src/i18n';
import { DEFAULT_COURT, type CourtCorners, type CourtPoint } from './court';
import type { GrabbedFrame } from './video-frame';
import './court-picker.css';

/**
 * Draws the playing court on a picture of the match video: four corners to drag. The search of the
 * actions then measures the movement only inside it, without the spectators, the bench or the referee.
 */
export function CourtPicker({ initial, grabFrame, onSave, onClose }: {
  initial: CourtCorners | null;
  grabFrame: (seconds: number) => Promise<GrabbedFrame | null>;
  /** The court drawn, or null to use the whole picture again. */
  onSave: (court: CourtCorners | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [frame, setFrame] = useState<GrabbedFrame | null>(null);
  const [failed, setFailed] = useState(false);
  const [corners, setCorners] = useState<CourtPoint[]>(() => [...(initial ?? DEFAULT_COURT)]);
  const [moment, setMoment] = useState(0);
  const dragging = useRef<number | null>(null);
  const stage = useRef<HTMLDivElement>(null);

  const load = (seconds: number) => {
    setFailed(false);
    void grabFrame(seconds).then((grabbed) => {
      if (grabbed) setFrame(grabbed); else setFailed(true);
    });
  };
  // A picture from a tenth of the way in: players on the court, not the empty one of the start.
  useEffect(() => {
    void grabFrame(1).then((first) => {
      if (!first) { setFailed(true); return; }
      const middle = first.durationSeconds * 0.1;
      setMoment(middle);
      if (middle > 5) load(middle); else setFrame(first);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const move = (event: ReactPointerEvent<SVGElement>) => {
    const index = dragging.current;
    const box = stage.current?.getBoundingClientRect();
    if (index === null || !box || box.width === 0) return;
    const x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    const y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height));
    setCorners((current) => current.map((point, at) => (at === index ? [x, y] as CourtPoint : point)));
  };

  return (
    <Modal onClose={onClose} ariaLabel={t('courtTitle')} className="point-note-backdrop">
      <div className="point-note-modal court-picker">
        <h3>{t('courtTitle')}</h3>
        <p className="court-picker__help">{t('courtHelp')}</p>
        {failed ? <p className="court-picker__error" role="alert">{t('courtFrameError')}</p> : null}
        <div className="court-picker__stage" ref={stage} style={frame ? { aspectRatio: `${frame.width} / ${frame.height}` } : undefined}>
          {frame ? <img src={frame.dataUrl} alt="" draggable={false} /> : <span className="court-picker__loading">{t('courtLoading')}</span>}
          {frame ? (
            <svg
              viewBox="0 0 1 1"
              preserveAspectRatio="none"
              onPointerMove={move}
              onPointerUp={() => { dragging.current = null; }}
              onPointerLeave={() => { dragging.current = null; }}
            >
              <polygon points={corners.map(([x, y]) => `${x},${y}`).join(' ')} className="court-picker__area" />
              {corners.map(([x, y], index) => (
                <circle
                  key={index}
                  cx={x}
                  cy={y}
                  r={0.014}
                  className="court-picker__handle"
                  onPointerDown={(event) => { dragging.current = index; (event.currentTarget as SVGCircleElement).setPointerCapture?.(event.pointerId); }}
                />
              ))}
            </svg>
          ) : null}
        </div>
        {frame && frame.durationSeconds > 0 ? (
          <label className="court-picker__moment">
            <span>{t('courtFrame')}</span>
            <input
              type="range"
              min={0}
              max={Math.floor(frame.durationSeconds)}
              step={1}
              value={Math.round(moment)}
              onChange={(event) => setMoment(Number(event.target.value))}
              onPointerUp={() => load(moment)}
              onKeyUp={() => load(moment)}
            />
          </label>
        ) : null}
        <div className="court-picker__actions">
          <button type="button" className="btn-primary" disabled={!frame} onClick={() => { onSave(corners as unknown as CourtCorners); onClose(); }}>{t('courtSave')}</button>
          <button type="button" className="btn-secondary" onClick={() => setCorners([...DEFAULT_COURT])}>{t('courtReset')}</button>
          {initial ? <button type="button" className="btn-secondary" onClick={() => { onSave(null); onClose(); }}>{t('courtRemove')}</button> : null}
          <button type="button" className="btn-secondary" onClick={onClose}>{t('cancel')}</button>
        </div>
      </div>
    </Modal>
  );
}
