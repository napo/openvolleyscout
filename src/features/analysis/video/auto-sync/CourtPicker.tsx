// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Modal } from '@src/components/Modal';
import { useTranslation } from '@src/i18n';
import { COURT_MARGIN, DEFAULT_COURT, netLine, type CourtCorners, type CourtPoint } from './court';
import { COURT_DETECT_WIDTH, MIN_COURT_CONFIDENCE, detectCourt } from './court-detect';
import { frameToPixels, videoToPixels, type GrabbedFrame } from './video-frame';
import './court-picker.css';

/**
 * Draws the playing court on a picture of the match video: four corners to drag. The search of the
 * actions then measures the movement only inside it, without the spectators, the bench or the referee.
 */
/** Keeps a zoomed picture covering the frame: the shift is a share of the frame, at most what the extra size allows. */
function clampShift(shift: { x: number; y: number }, scale: number): { x: number; y: number } {
  const limit = Math.max(0, (scale - 1) / 2);
  return { x: Math.min(limit, Math.max(-limit, shift.x)), y: Math.min(limit, Math.max(-limit, shift.y)) };
}

/** Width of the stage in picture widths: the picture and the margin on both sides. */
const SPAN = 1 + 2 * COURT_MARGIN;
const MAX_ZOOM = 8;
/** Zooming out shows the margin around the picture, where the corner of a court cut by the frame can be placed. */
const MIN_ZOOM = 1 / SPAN;
/** Speeds of the player (a browser plays little above 16 times). */
const RATES = [1, 2, 4, 8, 16] as const;

function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const rest = `${String(Math.floor((total % 3600) / 60)).padStart(hours > 0 ? 2 : 1, '0')}:${String(total % 60).padStart(2, '0')}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

export function CourtPicker({ initial, grabFrame, videoUrl = null, onSave, onClose, confirm = false }: {
  initial: CourtCorners | null;
  /**
   * The step before a search: the court is a first guess to correct (or keep as it is), and saving it
   * starts the search. Without it the picker only edits the saved court.
   */
  confirm?: boolean;
  grabFrame: (seconds: number) => Promise<GrabbedFrame | null>;
  /** Where the video can be played from: the picture is then the video itself, with a player to look through it. Without it (or when it does not play here) the picture is a still one. */
  videoUrl?: string | null;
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
  /** A press on the picture itself: it pans when it goes on (zoomed in), and places the selected corner when it is only a tap. */
  const press = useRef<{ x: number; y: number; lastX: number; lastY: number; moved: boolean } | null>(null);
  /** A press on a corner: whether it was already the selected one, and whether it has been dragged since. */
  const grab = useRef<{ x: number; y: number; wasSelected: boolean; moved: boolean } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  // The picture is fitted to the room the window leaves it (both ways), whatever size the person gives the window.
  const room = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ width: number; height: number } | null>(null);
  const view = useRef<HTMLDivElement>(null);
  // The corner picked to be moved (shown in yellow): it follows the drag, a tap on the picture or the arrow keys.
  const [selected, setSelected] = useState<number | null>(null);
  // The player: the picture is the video itself once it plays here; until then (or when it never does) it is the still picture.
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playable, setPlayable] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState<(typeof RATES)[number]>(1);
  const [clockSeconds, setClockSeconds] = useState(0);
  const [lengthSeconds, setLengthSeconds] = useState(0);
  // The guess made from the lines of the picture, and whether the person already moved a corner (then it is theirs).
  const [recognised, setRecognised] = useState<CourtCorners | null>(null);
  const touched = useRef(false);
  useLayoutEffect(() => {
    const box = room.current;
    if (!box || !frame || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const availableWidth = box.clientWidth;
      const availableHeight = box.clientHeight;
      if (availableWidth <= 0 || availableHeight <= 0) return;
      // The picture itself fills the room; the margin around it lies beyond the edges until the person zooms out.
      const scale = Math.min(availableWidth / frame.width, availableHeight / frame.height) * SPAN;
      setFit({ width: Math.floor(frame.width * scale), height: Math.floor(frame.height * scale) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [frame]);
  const [zoom, setZoom] = useState(1);
  const [shift, setShift] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [netAcross, setNetAcross] = useState(true);
  const [fillArea, setFillArea] = useState(false);
  const net = netLine(corners as unknown as CourtCorners, netAcross);

  // The picture is enlarged around its middle, or around the pointer (the wheel), so what is looked at stays under it.
  // The shift keeps the picture from leaving the frame.
  const applyZoom = (next: number, around?: { x: number; y: number }) => {
    const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    setShift((current) => {
      if (!around) return clampShift(current, scale);
      const picked = 0.5 + (around.x - 0.5 - current.x) / zoom;
      const pickedY = 0.5 + (around.y - 0.5 - current.y) / zoom;
      return clampShift({ x: around.x - 0.5 - scale * (picked - 0.5), y: around.y - 0.5 - scale * (pickedY - 0.5) }, scale);
    });
    setZoom(scale);
  };

  /** A point of the screen as a share of the picture (the margin around it counts: a corner can lie outside it). */
  const toPoint = (clientX: number, clientY: number): CourtPoint | null => {
    const box = view.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return null;
    const clamp = (value: number) => Math.min(1 + COURT_MARGIN, Math.max(-COURT_MARGIN, value));
    return [clamp(((clientX - box.left) / box.width) * SPAN - COURT_MARGIN), clamp(((clientY - box.top) / box.height) * SPAN - COURT_MARGIN)];
  };
  const placeCorner = (index: number, point: CourtPoint) => {
    touched.current = true;
    setCorners((current) => current.map((entry, at) => (at === index ? point : entry)));
  };
  /** Selects a corner and brings it to the middle of the view, so it can be found again after zooming and panning. */
  const pickCorner = (index: number) => {
    setSelected(index);
    const [x, y] = corners[index];
    setShift(clampShift({ x: -zoom * ((x + COURT_MARGIN) / SPAN - 0.5), y: -zoom * ((y + COURT_MARGIN) / SPAN - 0.5) }, zoom));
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
  const recognise = (picture: { rgba: Uint8ClampedArray; width: number; height: number } | null) => {
    const found = picture ? detectCourt(picture.rgba, picture.width, picture.height) : null;
    const guess = found && found.confidence >= MIN_COURT_CONFIDENCE ? found.court : null;
    setRecognised(guess);
    if (!initial && !touched.current) setCorners([...(guess ?? DEFAULT_COURT)]);
  };
  useEffect(() => {
    if (!frame || playable) return undefined;
    let current = true;
    void frameToPixels(frame.dataUrl, COURT_DETECT_WIDTH).then((picture) => { if (current) recognise(picture); });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame, playable]);

  // The first picture of the player: a tenth of the way in, as for the still one. Looking again at a stopped picture
  // recognises the court there (unless the person already moved a corner).
  const onVideoReady = () => {
    const video = videoRef.current;
    if (!video || playable) return;
    setPlayable(true);
    setLengthSeconds(video.duration || 0);
    if (video.duration > 5) video.currentTime = video.duration * 0.1; else recognise(videoToPixels(video, COURT_DETECT_WIDTH));
  };
  const onVideoStopped = () => {
    const video = videoRef.current;
    if (video && video.paused) recognise(videoToPixels(video, COURT_DETECT_WIDTH));
  };
  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) { video.playbackRate = rate; void video.play(); } else video.pause();
  };
  const chooseRate = (next: (typeof RATES)[number]) => {
    setRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  };

  // Like a map: dragging the picture moves it, two fingers pinch it, a tap with a corner selected puts the corner there.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinching = useRef(false);
  const stageFraction = (clientX: number, clientY: number) => {
    const box = stage.current?.getBoundingClientRect();
    return box && box.width > 0 && box.height > 0 ? { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height, box } : null;
  };

  const pressStart = (event: ReactPointerEvent<HTMLElement>) => {
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size >= 2) { pinching.current = true; press.current = null; return; }
    if (dragging.current === null) {
      press.current = { x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, moved: false };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
  };

  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const known = pointers.current.get(event.pointerId);
    if (known && pinching.current && pointers.current.size >= 2) {
      const [first, second] = [...pointers.current.values()];
      const before = Math.hypot(first.x - second.x, first.y - second.y);
      const beforeMid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const [nextFirst, nextSecond] = [...pointers.current.values()];
      const after = Math.hypot(nextFirst.x - nextSecond.x, nextFirst.y - nextSecond.y);
      const mid = { x: (nextFirst.x + nextSecond.x) / 2, y: (nextFirst.y + nextSecond.y) / 2 };
      const at = stageFraction(mid.x, mid.y);
      if (at && before > 0) {
        applyZoom(zoom * (after / before), { x: at.x, y: at.y });
        setShift((now) => clampShift({ x: now.x + (mid.x - beforeMid.x) / at.box.width, y: now.y + (mid.y - beforeMid.y) / at.box.height }, Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * (after / before)))));
      }
      return;
    }
    if (known) pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const index = dragging.current;
    if (index !== null) {
      if (grab.current && Math.hypot(event.clientX - grab.current.x, event.clientY - grab.current.y) > 3) grab.current.moved = true;
      const point = toPoint(event.clientX, event.clientY);
      if (point) placeCorner(index, point);
      return;
    }
    const current = press.current;
    const at = stageFraction(event.clientX, event.clientY);
    if (!current || !at) return;
    if (Math.hypot(event.clientX - current.x, event.clientY - current.y) > 4) current.moved = true;
    if (current.moved && zoom > 1) {
      const dx = event.clientX - current.lastX;
      const dy = event.clientY - current.lastY;
      setShift((now) => clampShift({ x: now.x + dx / at.box.width, y: now.y + dy / at.box.height }, zoom));
    }
    current.lastX = event.clientX;
    current.lastY = event.clientY;
  };

  const release = (event: ReactPointerEvent<HTMLElement>) => {
    pointers.current.delete(event.pointerId);
    if (pinching.current) {
      // The fingers of a pinch never place a corner.
      if (pointers.current.size === 0) pinching.current = false;
      press.current = null;
      return;
    }
    if (dragging.current !== null) {
      // A tap on the corner that was already selected lets it go.
      if (grab.current && !grab.current.moved && grab.current.wasSelected) setSelected(null);
    } else if (press.current && !press.current.moved && selected !== null) {
      const point = toPoint(event.clientX, event.clientY);
      if (point) placeCorner(selected, point);
    }
    dragging.current = null;
    grab.current = null;
    press.current = null;
  };

  // The arrow keys move the selected corner by a hair (Shift: a bit more), where a hand cannot.
  const nudge = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = keys[event.key];
    const box = view.current?.getBoundingClientRect();
    if (!direction || selected === null || !box || box.width === 0) return;
    event.preventDefault();
    const pixels = event.shiftKey ? 10 : 2;
    const [x, y] = corners[selected];
    const clamp = (value: number) => Math.min(1 + COURT_MARGIN, Math.max(-COURT_MARGIN, value));
    placeCorner(selected, [clamp(x + (direction[0] * pixels * SPAN) / box.width), clamp(y + (direction[1] * pixels * SPAN) / box.height)]);
  };

  const pictureBox = { left: `${(COURT_MARGIN / SPAN) * 100}%`, top: `${(COURT_MARGIN / SPAN) * 100}%`, width: `${100 / SPAN}%`, height: `${100 / SPAN}%` };
  const guessed = initial !== null || recognised !== null;
  const help = confirm ? t(guessed ? 'courtConfirmHelp' : 'courtConfirmHelpDefault') : t('courtHelp');

  return (
    <Modal onClose={onClose} ariaLabel={t('courtTitle')} className="point-note-backdrop">
      <div className="point-note-modal court-picker">
        <h3>{t('courtTitle')}</h3>
        <p className="court-picker__help">{help}</p>
        <details className="court-picker__tips">
          <summary>{t('courtTips')}</summary>
          <p>{t('courtSelectHelp')} {t('courtNetHelp')}</p>
        </details>
        {failed ? <p className="court-picker__error" role="alert">{t('courtFrameError')}</p> : null}
        <div className="court-picker__work">
          <div className="court-picker__main">
            <div className="court-picker__room" ref={room}>
            <div
              className="court-picker__stage"
              ref={stage}
              tabIndex={0}
              style={frame ? (fit ? { width: fit.width, height: fit.height } : { width: '100%', aspectRatio: `${frame.width} / ${frame.height}` }) : undefined}
              onKeyDown={nudge}
              onWheel={(event) => {
                const at = stageFraction(event.clientX, event.clientY);
                if (frame && at) applyZoom(zoom * (event.deltaY < 0 ? 1.2 : 1 / 1.2), { x: at.x, y: at.y });
              }}
              onDoubleClick={(event) => {
                if ((event.target as HTMLElement).closest('.court-picker__zoom, .court-picker__handle')) return;
                const at = stageFraction(event.clientX, event.clientY);
                if (frame && at) applyZoom(zoom * 2, { x: at.x, y: at.y });
              }}
            >
              {frame ? null : <span className="court-picker__loading">{t('courtLoading')}</span>}
              {frame ? (
                <div
                  className="court-picker__view"
                  ref={view}
                  style={{ transform: `translate(${shift.x * 100}%, ${shift.y * 100}%) scale(${zoom})` }}
                  onPointerDown={pressStart}
                  onPointerMove={move}
                  onPointerUp={release}
                  onPointerCancel={release}
                >
                  {playable ? null : <img src={frame.dataUrl} alt="" draggable={false} style={pictureBox} />}
                  {videoUrl ? (
                    <video
                      ref={videoRef}
                      src={videoUrl}
                      muted
                      playsInline
                      preload="auto"
                      style={{ ...pictureBox, visibility: playable ? 'visible' : 'hidden' }}
                      onLoadedData={onVideoReady}
                      onError={() => setPlayable(false)}
                      onTimeUpdate={(event) => setClockSeconds(event.currentTarget.currentTime)}
                      onPlay={() => setPlaying(true)}
                      onPause={() => setPlaying(false)}
                      onSeeked={onVideoStopped}
                    />
                  ) : null}
                  <svg viewBox={`${-COURT_MARGIN} ${-COURT_MARGIN} ${SPAN} ${SPAN}`} preserveAspectRatio="none">
                    <polygon points={corners.map(([x, y]) => `${x},${y}`).join(' ')} className={`court-picker__area${fillArea ? ' is-filled' : ''}`} />
                    {net ? <line x1={net[0][0]} y1={net[0][1]} x2={net[1][0]} y2={net[1][1]} className="court-picker__net" /> : null}
                  </svg>
                  {corners.map(([x, y], index) => (
                    <div
                      key={index}
                      role="button"
                      aria-label={t('courtCornerSelect', { number: String(index + 1) })}
                      aria-pressed={selected === index}
                      className={`court-picker__handle${selected === index ? ' is-selected' : ''}`}
                      // The pin keeps its size on the screen whatever the zoom is.
                      style={{ left: `${((x + COURT_MARGIN) / SPAN) * 100}%`, top: `${((y + COURT_MARGIN) / SPAN) * 100}%`, transform: `translate(-50%, -50%) scale(${1 / zoom})` }}
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        grab.current = { x: event.clientX, y: event.clientY, wasSelected: selected === index, moved: false };
                        dragging.current = index;
                        setSelected(index);
                        stage.current?.focus({ preventScroll: true });
                        event.currentTarget.setPointerCapture?.(event.pointerId);
                      }}
                    >{index + 1}</div>
                  ))}
                </div>
              ) : null}
            </div>
              <div className="court-picker__zoom" role="group" aria-label={t('courtZoomLabel')}>
                <button type="button" onClick={() => applyZoom(zoom * 1.5)} disabled={zoom >= MAX_ZOOM} aria-label={t('courtZoomIn')} title={t('courtZoomIn')}>+</button>
                <button type="button" onClick={() => applyZoom(zoom / 1.5)} disabled={zoom <= MIN_ZOOM + 1e-6} aria-label={t('courtZoomOut')} title={t('courtZoomOut')}>&minus;</button>
                <button type="button" onClick={() => { setZoom(1); setShift({ x: 0, y: 0 }); }} disabled={zoom === 1 && shift.x === 0 && shift.y === 0} aria-label={t('courtZoomReset')} title={t('courtZoomReset')}><FitIcon /></button>
                <span className="court-picker__zoom-level" aria-hidden="true">{zoom.toFixed(1)}x</span>
              </div>
            </div>
            {playable ? (
              <div className="court-picker__player" role="group" aria-label={t('courtFrame')}>
                <button type="button" className="court-picker__play" onClick={togglePlay} aria-label={playing ? t('courtPause') : t('courtPlay')} title={playing ? t('courtPause') : t('courtPlay')}>
                  {playing ? <PauseIcon /> : <PlayIcon />}
                </button>
                <div className="court-picker__rates" role="group" aria-label={t('courtSpeed')}>
                  {RATES.map((value) => (
                    <button key={value} type="button" className={rate === value ? 'is-selected' : undefined} aria-pressed={rate === value} onClick={() => chooseRate(value)}>{value}x</button>
                  ))}
                </div>
                <input
                  type="range"
                  aria-label={t('courtFrame')}
                  min={0}
                  max={Math.max(1, Math.floor(lengthSeconds))}
                  step={0.1}
                  value={Math.min(clockSeconds, Math.max(1, Math.floor(lengthSeconds)))}
                  onChange={(event) => { const next = Number(event.target.value); setClockSeconds(next); if (videoRef.current) videoRef.current.currentTime = next; }}
                />
                <span className="court-picker__clock">{clock(clockSeconds)} / {clock(lengthSeconds)}</span>
              </div>
            ) : frame && frame.durationSeconds > 0 ? (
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
          </div>
          <aside className="court-picker__side">
            <div className="court-picker__box" role="group" aria-label={t('courtCorners')}>
              <strong>{t('courtCorners')}</strong>
              {/* The four corners as a rectangle, numbered as on the picture: a tap selects one and brings it to the middle. */}
              <div className={`court-picker__map${netAcross ? '' : ' is-net-along'}`}>
                <span className="court-picker__map-net" aria-hidden="true" />
                {corners.map((_, index) => (
                  <button
                    key={index}
                    type="button"
                    className={`court-picker__map-corner court-picker__map-corner--${index}${selected === index ? ' is-selected' : ''}`}
                    aria-pressed={selected === index}
                    aria-label={t('courtCornerSelect', { number: String(index + 1) })}
                    title={t('courtCornerSelect', { number: String(index + 1) })}
                    onClick={() => pickCorner(index)}
                  >{index + 1}</button>
                ))}
              </div>
              <small>{t('courtMapNote')}</small>
            </div>
            <div className="court-picker__box">
              <strong>{t('courtNet')}</strong>
              <button type="button" className="btn-secondary btn-small court-picker__net-button" onClick={() => setNetAcross((current) => !current)}>
                <TurnIcon /> {t('courtNetTurn')}
              </button>
            </div>
          </aside>
        </div>
        <div className="court-picker__actions">
          <button type="button" className="btn-primary" disabled={!frame} onClick={() => { onSave(corners as unknown as CourtCorners); onClose(); }}>{t(confirm ? 'courtConfirmStart' : 'courtSave')}</button>
          <button type="button" className="btn-secondary" onClick={() => { touched.current = false; setCorners([...(recognised ?? initial ?? DEFAULT_COURT)]); }}>{t('courtReset')}</button>
          {initial && !confirm ? <button type="button" className="btn-secondary" onClick={() => { onSave(null); onClose(); }}>{t('courtRemove')}</button> : null}
          <button type="button" className="btn-secondary" onClick={onClose}>{t('cancel')}</button>
          <label><input type="checkbox" checked={fillArea} onChange={(event) => setFillArea(event.target.checked)} /> {t('courtFillArea')}</label>
        </div>
      </div>
    </Modal>
  );
}

const iconProps = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
const PlayIcon = () => <svg {...iconProps} fill="currentColor" stroke="none"><path d="M4 2.5v11l9-5.5z" /></svg>;
const PauseIcon = () => <svg {...iconProps} fill="currentColor" stroke="none"><rect x="3.5" y="2.5" width="3" height="11" rx="0.6" /><rect x="9.5" y="2.5" width="3" height="11" rx="0.6" /></svg>;
const FitIcon = () => <svg {...iconProps}><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></svg>;
const TurnIcon = () => <svg {...iconProps}><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v2.8h-2.8" /></svg>;
