// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Modal } from '@src/components/Modal';
import { useTranslation } from '@src/i18n';
import { COURT_MARGIN, DEFAULT_COURT, netLine, type CourtCorners, type CourtPoint } from './court';
import { COURT_DETECT_WIDTH, MIN_COURT_CONFIDENCE, detectCourt } from './court-detect';
import { frameToPixels, type GrabbedFrame } from './video-frame';
import './court-picker.css';

/**
 * Draws the playing court on a picture of the match video: four corners to drag. The search of the
 * actions then measures the movement only inside it, without the spectators, the bench or the referee.
 */
/** Keeps a zoomed picture covering the frame: the shift is a share of the frame, at most what the extra size allows. */
function clampShift(shift: { x: number; y: number }, scale: number): { x: number; y: number } {
  const limit = (scale - 1) / 2;
  return { x: Math.min(limit, Math.max(-limit, shift.x)), y: Math.min(limit, Math.max(-limit, shift.y)) };
}

/** Width of the stage in picture widths: the picture and the margin on both sides. */
const SPAN = 1 + 2 * COURT_MARGIN;

export function CourtPicker({ initial, grabFrame, onSave, onClose, confirm = false }: {
  initial: CourtCorners | null;
  /**
   * The step before a search: the court is a first guess to correct (or keep as it is), and saving it
   * starts the search. Without it the picker only edits the saved court.
   */
  confirm?: boolean;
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
  const panning = useRef<{ x: number; y: number } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  // The guess made from the lines of the picture, and whether the person already moved a corner (then it is theirs).
  const [recognised, setRecognised] = useState<CourtCorners | null>(null);
  const touched = useRef(false);
  const [large, setLarge] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [shift, setShift] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [netAcross, setNetAcross] = useState(true);
  const net = netLine(corners as unknown as CourtCorners, netAcross);

  // The picture can be enlarged around its middle; the shift keeps it from leaving the frame.
  const applyZoom = (next: number) => {
    const scale = Math.min(6, Math.max(1, next));
    setZoom(scale);
    setShift((current) => clampShift(current, scale));
  };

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

  // A court saved for this video is kept; otherwise the corners start where the lines of the picture say.
  useEffect(() => {
    if (!frame) return undefined;
    let current = true;
    void frameToPixels(frame.dataUrl, COURT_DETECT_WIDTH).then((picture) => {
      if (!current) return;
      const found = picture ? detectCourt(picture.rgba, picture.width, picture.height) : null;
      const guess = found && found.confidence >= MIN_COURT_CONFIDENCE ? found.court : null;
      setRecognised(guess);
      if (!initial && !touched.current) setCorners([...(guess ?? DEFAULT_COURT)]);
    });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame]);

  const move = (event: ReactPointerEvent<SVGElement>) => {
    const index = dragging.current;
    const box = stage.current?.getBoundingClientRect();
    if (index === null && panning.current && box && box.width > 0) {
      const last = panning.current;
      panning.current = { x: event.clientX, y: event.clientY };
      setShift((current) => clampShift({ x: current.x + (event.clientX - last.x) / box.width, y: current.y + (event.clientY - last.y) / box.height }, zoom));
      return;
    }
    if (index === null || !box || box.width === 0) return;
    touched.current = true;
    // The stage is the picture with a margin all around it, where a corner of a court cut by the frame can be placed.
    const x = Math.min(1 + COURT_MARGIN, Math.max(-COURT_MARGIN, ((event.clientX - box.left) / box.width) * SPAN - COURT_MARGIN));
    const y = Math.min(1 + COURT_MARGIN, Math.max(-COURT_MARGIN, ((event.clientY - box.top) / box.height) * SPAN - COURT_MARGIN));
    setCorners((current) => current.map((point, at) => (at === index ? [x, y] as CourtPoint : point)));
  };

  const guessed = initial !== null || recognised !== null;
  const help = confirm ? t(guessed ? 'courtConfirmHelp' : 'courtConfirmHelpDefault') : t('courtHelp');
  const stopDrag = () => { dragging.current = null; panning.current = null; };

  return (
    <Modal onClose={onClose} ariaLabel={t('courtTitle')} className="point-note-backdrop">
      <div className={`point-note-modal court-picker${large ? ' court-picker--large' : ''}`}>
        <h3>{t('courtTitle')}</h3>
        <p className="court-picker__help">{help} {t('courtNetHelp')}</p>
        <div className="court-picker__tools" role="group" aria-label={t('courtZoomLabel')}>
          <button type="button" className="btn-secondary btn-small" onClick={() => applyZoom(zoom / 1.5)} disabled={zoom <= 1} aria-label={t('courtZoomOut')}>-</button>
          <button type="button" className="btn-secondary btn-small" onClick={() => applyZoom(zoom * 1.5)} disabled={zoom >= 6} aria-label={t('courtZoomIn')}>+</button>
          <button type="button" className="btn-secondary btn-small" onClick={() => { setZoom(1); setShift({ x: 0, y: 0 }); }} disabled={zoom === 1}>{t('courtZoomReset')}</button>
          <button type="button" className="btn-secondary btn-small" onClick={() => setNetAcross((current) => !current)}>{t('courtNetTurn')}</button>
          <button type="button" className="btn-secondary btn-small" aria-pressed={large} onClick={() => setLarge((current) => !current)}>{large ? t('courtSmaller') : t('courtLarger')}</button>
        </div>
        {failed ? <p className="court-picker__error" role="alert">{t('courtFrameError')}</p> : null}
        <div className="court-picker__stage" ref={stage} style={frame ? { aspectRatio: `${frame.width} / ${frame.height}` } : undefined}
          onWheel={(event) => { if (frame) applyZoom(zoom * (event.deltaY < 0 ? 1.2 : 1 / 1.2)); }}>
          {frame ? null : <span className="court-picker__loading">{t('courtLoading')}</span>}
          {frame ? (
            <div className="court-picker__view" style={{ transform: `translate(${shift.x * 100}%, ${shift.y * 100}%) scale(${zoom})` }}>
              <img src={frame.dataUrl} alt="" draggable={false} style={{ left: `${(COURT_MARGIN / SPAN) * 100}%`, top: `${(COURT_MARGIN / SPAN) * 100}%`, width: `${100 / SPAN}%`, height: `${100 / SPAN}%` }} />
              <svg
                viewBox={`${-COURT_MARGIN} ${-COURT_MARGIN} ${SPAN} ${SPAN}`}
                preserveAspectRatio="none"
                onPointerDown={(event) => { if (zoom > 1 && dragging.current === null) panning.current = { x: event.clientX, y: event.clientY }; }}
                onPointerMove={move}
                onPointerUp={stopDrag}
                onPointerLeave={stopDrag}
              >
                <polygon points={corners.map(([x, y]) => `${x},${y}`).join(' ')} className="court-picker__area" />
                {net ? <line x1={net[0][0]} y1={net[0][1]} x2={net[1][0]} y2={net[1][1]} className="court-picker__net" /> : null}
                {corners.map(([x, y], index) => (
                  <circle
                    key={index}
                    cx={x}
                    cy={y}
                    r={0.014 / Math.sqrt(zoom)}
                    className="court-picker__handle"
                    onPointerDown={(event) => { event.stopPropagation(); dragging.current = index; (event.currentTarget as SVGCircleElement).setPointerCapture?.(event.pointerId); }}
                  />
                ))}
              </svg>
            </div>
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
          <button type="button" className="btn-primary" disabled={!frame} onClick={() => { onSave(corners as unknown as CourtCorners); onClose(); }}>{t(confirm ? 'courtConfirmStart' : 'courtSave')}</button>
          <button type="button" className="btn-secondary" onClick={() => { touched.current = false; setCorners([...(recognised ?? initial ?? DEFAULT_COURT)]); }}>{t('courtReset')}</button>
          {initial && !confirm ? <button type="button" className="btn-secondary" onClick={() => { onSave(null); onClose(); }}>{t('courtRemove')}</button> : null}
          <button type="button" className="btn-secondary" onClick={onClose}>{t('cancel')}</button>
        </div>
      </div>
    </Modal>
  );
}
