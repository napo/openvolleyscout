// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from '@src/i18n';
import { formatVideoTime } from './VideoTransportBar';
import type { DetectedActionEntry } from './detected-actions';
import type { TranslationKey } from '@src/i18n';
import { clampToViewport, placePanel, type Box } from './actions-panel-placement';

/** "Time-out", "End of set" when recorded; "Possible time-out", "Possible end of set" when only suggested by the pause in the picture. */
function pauseLabel(entry: DetectedActionEntry, t: (key: TranslationKey) => string): string {
  if (!entry.pause) return '';
  const { kind, confirmed } = entry.pause;
  const key: TranslationKey = kind === 'timeout'
    ? (confirmed ? 'liveVideoActionsTimeout' : 'liveVideoActionsMaybeTimeout')
    : (confirmed ? 'liveVideoActionsSetEnd' : 'liveVideoActionsMaybeSetEnd');
  return `${t(key)}${entry.serve ? ' · ' : ''}`;
}

/** Where the person left the list: it comes back there the next time, in this session. */
let lastPosition: { x: number; y: number } | null = null;

const PANEL_WIDTH = 360;
const PANEL_MARGIN = 8;

/**
 * A quick way to move through the detected actions of the video. It lists times and says which ones
 * already have a scouted serve; the codes themselves are edited in the list of codes.
 *
 * It is not a dialog: it floats over the page without a backdrop, so the video and the scouting stay
 * usable beside it. It first appears beside the video (not over it, when the window has room), it can
 * be moved by its title bar, it stays open while the person jumps from one action to another and it
 * follows the video, and only the person closes it.
 */
export function DetectedActionsPanel({ entries, getCurrentSeconds, onJump, onClose, getAvoidBox, onRemove, onUndo, onRedo, onRestoreAll, removedCount = 0, canUndo = false, canRedo = false }: {
  entries: readonly DetectedActionEntry[];
  /** Position of the video now: the nearest action before it is marked. */
  getCurrentSeconds: () => number;
  onJump: (seconds: number, play?: boolean) => void;
  onClose: () => void;
  /** Where the video is on the screen, so the list does not open over it (null when it is elsewhere). */
  getAvoidBox?: () => Box | null;
  /** Removes an action from the list (a false find). With `onUndo` and `onRedo` the person can take it back. */
  onRemove?: (seconds: number) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  /** Brings back every removed action; offered while some are removed. */
  onRestoreAll?: () => void;
  /** How many actions are removed from the list now. */
  removedCount?: number;
  canUndo?: boolean;
  canRedo?: boolean;
}) {
  const { t } = useTranslation();
  const covered = entries.filter((entry) => entry.serve).length;
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(lastPosition);
  const [currentSeconds, setCurrentSeconds] = useState(getCurrentSeconds);

  // The first time, beside the video; later where the person left it.
  useLayoutEffect(() => {
    if (position) return;
    const box = panelRef.current?.getBoundingClientRect();
    const size = { width: box?.width || PANEL_WIDTH, height: box?.height || 400 };
    const put = placePanel({ width: window.innerWidth, height: window.innerHeight }, size, getAvoidBox?.() ?? null, PANEL_MARGIN);
    setPosition({ x: put.x, y: put.y });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A smaller window never leaves the list out of reach.
  useEffect(() => {
    const keepInside = () => setPosition((current) => {
      const box = panelRef.current?.getBoundingClientRect();
      if (!current || !box) return current;
      const inside = clampToViewport({ x: current.x, y: current.y, width: box.width, height: box.height }, { width: window.innerWidth, height: window.innerHeight });
      return inside.x === current.x && inside.y === current.y ? current : { x: inside.x, y: inside.y };
    });
    window.addEventListener('resize', keepInside);
    return () => window.removeEventListener('resize', keepInside);
  }, []);

  // The marked row follows the video while it plays.
  useEffect(() => {
    const timer = window.setInterval(() => setCurrentSeconds(getCurrentSeconds()), 500);
    return () => window.clearInterval(timer);
  }, [getCurrentSeconds]);
  const currentIndex = entries.reduce((found, entry, index) => (entry.seconds <= currentSeconds + 0.5 ? index : found), -1);

  // Opens on the action the video is at, and keeps it in view when the video moves on.
  const firstRun = useRef(true);
  useEffect(() => {
    const current = listRef.current?.querySelector<HTMLElement>('[data-current="true"]');
    current?.scrollIntoView?.({ block: firstRun.current ? 'center' : 'nearest' });
    if (firstRun.current) current?.focus();
    firstRun.current = false;
  }, [currentIndex]);

  const dragStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    const box = panelRef.current?.getBoundingClientRect();
    if (!box) return;
    event.preventDefault();
    const offsetX = event.clientX - box.left;
    const offsetY = event.clientY - box.top;
    const move = (moveEvent: PointerEvent) => {
      const next = clampToViewport({ x: moveEvent.clientX - offsetX, y: moveEvent.clientY - offsetY, width: box.width, height: box.height }, { width: window.innerWidth, height: window.innerHeight });
      lastPosition = { x: next.x, y: next.y };
      setPosition(lastPosition);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  /** Removes a row and leaves the focus on the next one (or the one before), so the keyboard can go on. */
  const removeAt = (row: HTMLElement) => {
    const seconds = Number(row.dataset.seconds);
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-seconds]') ?? [])];
    const neighbour = rows[rows.indexOf(row) + 1] ?? rows[rows.indexOf(row) - 1];
    if (neighbour) neighbour.querySelector<HTMLElement>('.live-video-actions__row')?.focus();
    onRemove?.(seconds);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Only while the focus is in the list: Escape elsewhere belongs to the scouting.
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); return; }
    // Undo and redo of the removals while the focus is in the list (the scouting has its own undo, kept apart).
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) {
      const redoKey = event.key.toLowerCase() === 'y' || event.shiftKey;
      event.preventDefault();
      event.stopPropagation();
      if (redoKey) { if (canRedo) onRedo?.(); } else if (canUndo) onUndo?.();
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && onRemove) {
      const row = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-seconds]');
      if (!row) return;
      event.preventDefault();
      event.stopPropagation();
      removeAt(row);
      return;
    }
    const keys: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8, Home: -Infinity, End: Infinity };
    if (!(event.key in keys)) return;
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('.live-video-actions__row') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const step = keys[event.key];
    const target = rows[Math.max(0, Math.min(rows.length - 1, Number.isFinite(step) ? (at < 0 ? 0 : at + step) : step < 0 ? 0 : rows.length - 1))];
    if (!target) return;
    event.preventDefault();
    target.focus();
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-label={t('liveVideoActionsTitle')}
      className="live-video-actions live-video-actions--floating"
      style={{ left: position?.x ?? 0, top: position?.y ?? 0, visibility: position ? 'visible' : 'hidden' }}
      onKeyDown={onKeyDown}
    >
      <div className="live-video-actions__bar" onPointerDown={dragStart} title={t('liveVideoActionsDrag')}>
        <h3>{t('liveVideoActionsTitle')}</h3>
        <div className="live-video-actions__bar-buttons">
          {onUndo ? <button type="button" className="live-video-actions__tool" onClick={onUndo} disabled={!canUndo} aria-label={t('liveVideoActionsUndo')} title={t('liveVideoActionsUndo')}>&#8630;</button> : null}
          {onRedo ? <button type="button" className="live-video-actions__tool" onClick={onRedo} disabled={!canRedo} aria-label={t('liveVideoActionsRedo')} title={t('liveVideoActionsRedo')}>&#8631;</button> : null}
          <button type="button" className="live-video-actions__close" aria-label={t('liveVideoActionsClose')} onClick={onClose}>x</button>
        </div>
      </div>
      <p className="live-video-panel__hint">{t('liveVideoActionsSummary', { scouted: String(covered), total: String(entries.length) })}</p>
      <ol className="live-video-actions__list" ref={listRef}>
        {entries.map((entry, index) => (
          <li key={entry.seconds} data-seconds={entry.seconds} className="live-video-actions__item">
            <button
              type="button"
              data-current={index === currentIndex ? 'true' : undefined}
              className={`live-video-actions__row${index === currentIndex ? ' is-current' : ''}${entry.serve ? '' : ' is-open'}`}
              onClick={() => onJump(entry.seconds)}
              onDoubleClick={() => onJump(entry.seconds, true)}
            >
              <span className="live-video-actions__time">{formatVideoTime(entry.seconds)}</span>
              <span className="live-video-actions__code">
                {pauseLabel(entry, t)}
                {entry.serve ? `${entry.serve.setNumber}.${entry.serve.rallyNumber}  ${t('liveVideoActionsServe')} ${entry.serve.code}` : entry.pause ? '' : t('liveVideoActionsMaybeStart')}
              </span>
              {entry.emptySeconds !== undefined ? (
                <span className="live-video-actions__quiet">{t('liveVideoActionsEmpty', { seconds: String(Math.round(entry.emptySeconds)) })}</span>
              ) : entry.quietSeconds !== undefined && entry.quietSeconds >= 1 ? (
                <span className="live-video-actions__quiet">{t('liveVideoActionsQuiet', { seconds: String(Math.round(entry.quietSeconds)) })}</span>
              ) : null}
            </button>
            {onRemove ? (
              <button
                type="button"
                className="live-video-actions__remove"
                aria-label={t('liveVideoActionsRemove', { time: formatVideoTime(entry.seconds) })}
                title={t('liveVideoActionsRemove', { time: formatVideoTime(entry.seconds) })}
                onClick={(event) => removeAt(event.currentTarget.closest<HTMLElement>('[data-seconds]') as HTMLElement)}
              >&times;</button>
            ) : null}
          </li>
        ))}
      </ol>
      {onRestoreAll && removedCount > 0 ? (
        <button type="button" className="btn-secondary btn-small live-video-actions__restore" onClick={onRestoreAll}>
          {t('liveVideoActionsRestoreAll', { count: String(removedCount) })}
        </button>
      ) : null}
    </div>
  );
}
