// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { Modal } from '@src/components/Modal';
import '../../components/point-note-modal.css';
import { useTranslation } from '@src/i18n';
import { formatVideoTime } from './VideoTransportBar';
import type { DetectedActionEntry } from './detected-actions';
import type { TranslationKey } from '@src/i18n';

/**
 * A quick way to move through the detected actions of the video. It only lists times and says which
 * ones already have a scouted serve; the codes themselves are edited in the list of codes.
 */
/** "Time-out", "End of set" when recorded; "Possible time-out", "Possible end of set" when only suggested by the pause in the picture. */
function pauseLabel(entry: DetectedActionEntry, t: (key: TranslationKey) => string): string {
  if (!entry.pause) return '';
  const { kind, confirmed } = entry.pause;
  const key: TranslationKey = kind === 'timeout'
    ? (confirmed ? 'liveVideoActionsTimeout' : 'liveVideoActionsMaybeTimeout')
    : (confirmed ? 'liveVideoActionsSetEnd' : 'liveVideoActionsMaybeSetEnd');
  return `${t(key)}${entry.serve ? ' · ' : ''}`;
}

export function DetectedActionsModal({ entries, currentSeconds, onJump, onClose }: {
  entries: readonly DetectedActionEntry[];
  /** Position of the video now: the nearest action before it is marked. */
  currentSeconds: number;
  onJump: (seconds: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const covered = entries.filter((entry) => entry.serve).length;
  const listRef = useRef<HTMLOListElement>(null);
  // The list opens on the action the video is at, and the arrow keys move between the rows.
  useEffect(() => {
    const current = listRef.current?.querySelector<HTMLElement>('[data-current="true"]');
    current?.scrollIntoView?.({ block: 'center' });
    current?.focus();
  }, []);
  const moveFocus = (event: KeyboardEvent<HTMLOListElement>) => {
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
  const currentIndex = entries.reduce((found, entry, index) => (entry.seconds <= currentSeconds + 0.5 ? index : found), -1);
  return (
    // The same dialog shell as the notes: a click outside closes it, and the panel is above the grey backdrop.
    <Modal onClose={onClose} ariaLabel={t('liveVideoActionsTitle')} className="point-note-backdrop">
      <div className="point-note-modal live-video-actions">
        <h3>{t('liveVideoActionsTitle')}</h3>
        <p className="live-video-panel__hint">{t('liveVideoActionsSummary', { scouted: String(covered), total: String(entries.length) })}</p>
        <ol className="live-video-actions__list" ref={listRef} onKeyDown={moveFocus}>
          {entries.map((entry, index) => (
            <li key={entry.seconds}>
              <button
                type="button"
                data-current={index === currentIndex ? 'true' : undefined}
                className={`live-video-actions__row${index === currentIndex ? ' is-current' : ''}${entry.serve ? '' : ' is-open'}`}
                onClick={() => { onJump(entry.seconds); onClose(); }}
              >
                <span className="live-video-actions__time">{formatVideoTime(entry.seconds)}</span>
                <span className="live-video-actions__code">
                  {pauseLabel(entry, t)}
                  {entry.serve ? `${entry.serve.setNumber}.${entry.serve.rallyNumber}  ${t('liveVideoActionsServe')} ${entry.serve.code}` : entry.pause ? '' : t('liveVideoActionsNotScouted')}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <button type="button" className="btn-secondary" onClick={onClose}>{t('liveVideoActionsClose')}</button>
      </div>
    </Modal>
  );
}
