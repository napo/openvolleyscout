// SPDX-License-Identifier: AGPL-3.0-or-later
import { memo, useState } from 'react';
import type { PointNote } from '@src/domain/video/types';
import { getPointNoteTagLabelKey } from '@src/features/scouting/components/PointNoteModal';
import { useTranslation } from '@src/i18n';
import { ALL_VIDEO_COLUMNS, type VideoColumnContext, type VideoColumnId } from './video-event-columns';
import type { VideoChainEntry } from './video-chain-filters';
import type { VideoEventEntry } from './video-event-index';

export const NO_NOTES: PointNote[] = [];

export interface VideoEventRowActions {
  play: (entry: VideoEventEntry) => void;
  toggleStar: (entry: VideoEventEntry) => void;
  calibrate: (entry: VideoEventEntry) => void;
  openNote: (entry: VideoEventEntry, videoSeconds: number | null, note: PointNote | undefined) => void;
  /** The code editor of the row; absent where codes are not edited here (several matches). */
  toggleEdit?: (entry: VideoEventEntry, isEditing: boolean) => void;
  cancelEdit: () => void;
  changeDraft: (value: string) => void;
  saveEdit: (entry: VideoEventEntry) => void;
  /** Moves the action one place up (-1) or down (+1) in the list: the order the user chooses. */
  move?: (entry: VideoEventEntry, delta: -1 | 1) => void;
}

interface VideoEventRowProps {
  entry: VideoEventEntry;
  item: VideoChainEntry | undefined;
  columns: readonly VideoColumnId[];
  teamName: string;
  /** Several matches: the match of the action, for the match column. */
  matchLabel?: string;
  videoSeconds: number | null;
  isApproximate: boolean;
  playerName: string;
  code: string;
  isSelected: boolean;
  isStarred: boolean;
  notes: PointNote[];
  syncScope: 'anchor' | 'single' | null;
  isPlayable: boolean;
  /** The code being edited on this row; null when the row is not being edited. */
  editingDraft: string | null;
  editingError: boolean;
  actions: VideoEventRowActions;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
}

/** One action of the table. Memoised: a row repaints only when one of its own props changes. */
export const VideoEventRow = memo(function VideoEventRow({
  entry, item, columns, teamName, matchLabel, videoSeconds, isApproximate, playerName, code, isSelected, isStarred, notes, syncScope, isPlayable,
  editingDraft, editingError, actions, canMoveUp = false, canMoveDown = false,
}: VideoEventRowProps) {
  const { t } = useTranslation();
  const isEditing = editingDraft !== null;
  // On a phone the buttons of the row stay behind one button: the row shows what the action is.
  const [menuOpen, setMenuOpen] = useState(false);
  const shown = ALL_VIDEO_COLUMNS.filter((column) => columns.includes(column.id));
  const context: VideoColumnContext = { entry, item, seconds: videoSeconds, approximate: isApproximate, playerName, teamName, code, matchLabel };
  const primaryNote = notes[0];
  // A point on this action explains a jump in the time column from here on.
  const syncPointTitle = syncScope
    ? t(syncScope === 'anchor' ? 'videoRowHasAnchor' : 'videoRowHasCorrection')
    : t('videoAnchorAction');

  const playable = videoSeconds !== null && isPlayable;
  return (
    <>
      <tr
        className={`video-events__row${isSelected ? ' is-selected' : ''}${syncScope ? ' has-sync-point' : ''}${playable ? ' is-playable' : ''}`}
        onClick={(event) => {
          // A click on a button of the row does its own thing; anywhere else plays the action.
          if (playable && !(event.target as HTMLElement).closest('button, input')) actions.play(entry);
        }}
      >
        {shown.map((column) => (
          <td
            key={column.id}
            className={`video-events__cell video-events__cell--${column.id}${column.id === 'time' && isApproximate ? ' is-approximate' : ''}`}
            title={column.id === 'time' ? (videoSeconds === null ? t('videoNotSyncable') : isApproximate ? t('videoRowApproximate') : t('videoPlayAction')) : undefined}
          >
            {column.id === 'code' ? <code>{column.text(context, t)}</code> : column.text(context, t)}
          </td>
        ))}
        <td className={`video-events__cell video-events__cell--actions${menuOpen ? ' is-open' : ''}`}>
          <button
            type="button"
            className="video-events__row-menu"
            aria-expanded={menuOpen}
            aria-label={t('videoRowMenu')}
            title={t('videoRowMenu')}
            onClick={() => setMenuOpen((open) => !open)}
          >
            {isStarred ? '★' : '⋯'}
          </button>
          <div className="video-analysis__event-actions">
            {actions.move ? (
              <>
                <button
                  type="button"
                  className="video-analysis__icon-button"
                  onClick={() => actions.move?.(entry, -1)}
                  disabled={!canMoveUp}
                  title={t('videoRowMoveUp')}
                  aria-label={t('videoRowMoveUp')}
                >
                  ▲
                </button>
                <button
                  type="button"
                  className="video-analysis__icon-button"
                  onClick={() => actions.move?.(entry, 1)}
                  disabled={!canMoveDown}
                  title={t('videoRowMoveDown')}
                  aria-label={t('videoRowMoveDown')}
                >
                  ▼
                </button>
              </>
            ) : null}
            <button
              type="button"
              className={`video-analysis__icon-button${isStarred ? ' video-analysis__icon-button--active' : ''}`}
              onClick={() => actions.toggleStar(entry)}
              title={isStarred ? t('videoUnstarAction') : t('videoStarAction')}
              aria-label={isStarred ? t('videoUnstarAction') : t('videoStarAction')}
              aria-pressed={isStarred}
            >
              {isStarred ? '★' : '☆'}
            </button>
            <button
              type="button"
              className={`video-analysis__icon-button${syncScope ? ' video-analysis__icon-button--active' : ''}`}
              onClick={() => actions.calibrate(entry)}
              disabled={entry.eventClockSeconds === null}
              title={syncPointTitle}
              aria-label={syncPointTitle}
            >
              ⌖
            </button>
            <button
              type="button"
              className={`video-analysis__icon-button${primaryNote ? ' video-analysis__icon-button--active' : ''}`}
              onClick={() => actions.openNote(entry, videoSeconds, primaryNote)}
              title={primaryNote ? t('pointNoteEditTitle') : t('pointNoteTitle')}
              aria-label={primaryNote ? t('pointNoteEditTitle') : t('pointNoteTitle')}
              aria-pressed={Boolean(primaryNote)}
            >
              📝
            </button>
            {actions.toggleEdit ? (
            <button
                type="button"
                className="video-analysis__icon-button"
                onClick={() => actions.toggleEdit?.(entry, isEditing)}
                title={t('edit')}
                aria-label={t('edit')}
              >
                ✎
              </button>
            ) : null}
          </div>
        </td>
      </tr>
      {notes.length > 0 || isEditing ? (
        <tr className={`video-events__detail${isSelected ? ' is-selected' : ''}`}>
          <td colSpan={shown.length + 1}>
            {notes.length > 0 ? (
              <div className="video-analysis__event-notes">
                {notes.map((note) => {
                  const tagsText = [
                    ...note.tags.map((tag) => t(getPointNoteTagLabelKey(tag))),
                    ...(note.customKeywords ?? []),
                  ].join(', ');
                  const summary = [tagsText, note.text].filter(Boolean).join(' - ') || t('pointNoteButton');
                  return (
                    <button
                      key={note.id}
                      type="button"
                      className="video-analysis__event-note-pill"
                      onClick={() => actions.openNote(entry, videoSeconds, note)}
                      title={t('pointNoteEditTitle')}
                    >
                      {summary}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {isEditing ? (
              <div className="video-analysis__event-editor">
                <input
                  type="text"
                  value={editingDraft}
                  onChange={(event) => actions.changeDraft(event.target.value)}
                  spellCheck={false}
                />
                <button type="button" className="btn-primary" onClick={() => actions.saveEdit(entry)}>
                  {t('confirm')}
                </button>
                <button type="button" className="btn-secondary" onClick={actions.cancelEdit}>
                  {t('cancel')}
                </button>
                {editingError ? <p className="video-analysis__error">{t('videoCodeInvalid')}</p> : null}
              </div>
            ) : null}
          </td>
        </tr>
      ) : null}
    </>
  );
});
