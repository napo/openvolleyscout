// SPDX-License-Identifier: AGPL-3.0-or-later
import { Modal } from '@src/components/Modal';
import { useTranslation } from '@src/i18n';
import { formatVideoTime } from './VideoTransportBar';
import type { DetectedActionEntry } from './detected-actions';

/**
 * A quick way to move through the detected actions of the video. It only lists times and says which
 * ones already have a scouted serve; the codes themselves are edited in the list of codes.
 */
export function DetectedActionsModal({ entries, currentSeconds, onJump, onClose }: {
  entries: readonly DetectedActionEntry[];
  /** Position of the video now: the nearest action before it is marked. */
  currentSeconds: number;
  onJump: (seconds: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const covered = entries.filter((entry) => entry.serve).length;
  const currentIndex = entries.reduce((found, entry, index) => (entry.seconds <= currentSeconds + 0.5 ? index : found), -1);
  return (
    <Modal onClose={onClose} ariaLabel={t('liveVideoActionsTitle')} backdropClassName="point-note-backdrop" className="live-video-actions__overlay">
      <div className="point-note-modal live-video-actions">
        <h3>{t('liveVideoActionsTitle')}</h3>
        <p className="live-video-panel__hint">{t('liveVideoActionsSummary', { scouted: String(covered), total: String(entries.length) })}</p>
        <ol className="live-video-actions__list">
          {entries.map((entry, index) => (
            <li key={entry.seconds}>
              <button
                type="button"
                className={`live-video-actions__row${index === currentIndex ? ' is-current' : ''}${entry.serve ? '' : ' is-open'}`}
                onClick={() => { onJump(entry.seconds); onClose(); }}
              >
                <span className="live-video-actions__time">{formatVideoTime(entry.seconds)}</span>
                <span className="live-video-actions__code">
                  {entry.serve ? `${entry.serve.setNumber}.${entry.serve.rallyNumber}  ${entry.serve.code}` : t('liveVideoActionsNotScouted')}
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
