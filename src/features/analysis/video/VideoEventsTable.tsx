// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from '@src/i18n';
import {
  ALL_VIDEO_COLUMNS,
  DEFAULT_VIDEO_COLUMNS,
  VIDEO_COLUMNS,
  type VideoColumnId,
} from './video-event-columns';

const COLUMNS_KEY = 'ovs.videoTable.columns';

/** The columns chosen last time, kept only when they are all known. */
export function readVideoColumns(): VideoColumnId[] {
  try {
    const raw = window.localStorage.getItem(COLUMNS_KEY);
    if (!raw) return [...DEFAULT_VIDEO_COLUMNS];
    const known = new Set<string>(VIDEO_COLUMNS.map((column) => column.id));
    const chosen = (JSON.parse(raw) as unknown[]).filter((id): id is VideoColumnId => typeof id === 'string' && known.has(id));
    return chosen.length > 0 ? chosen : [...DEFAULT_VIDEO_COLUMNS];
  } catch {
    return [...DEFAULT_VIDEO_COLUMNS];
  }
}

function saveVideoColumns(columns: readonly VideoColumnId[]) {
  try {
    window.localStorage.setItem(COLUMNS_KEY, JSON.stringify(columns));
  } catch { /* storage unavailable */ }
}

interface VideoEventsTableProps {
  columns: readonly VideoColumnId[];
  onColumnsChange: (columns: VideoColumnId[]) => void;
  sortKey: VideoColumnId;
  sortDirection: 'asc' | 'desc';
  onSort: (column: VideoColumnId) => void;
  /** The rows (`<tr>`), already sorted. */
  children: ReactNode;
}

/**
 * The actions of the filtered list as a table: one column for each thing the filters know (and
 * the time, which the filters lack), sorted by clicking a heading. The first column is the one the
 * action is played from; the last holds the buttons of the row.
 */
export function VideoEventsTable({ columns, onColumnsChange, sortKey, sortDirection, onSort, children }: VideoEventsTableProps) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const shown = ALL_VIDEO_COLUMNS.filter((column) => columns.includes(column.id));

  const toggleColumn = (id: VideoColumnId) => {
    const next = columns.includes(id) ? columns.filter((column) => column !== id) : [...columns, id];
    // The time column is the way to play an action: it always stays.
    if (!next.includes('time')) next.unshift('time');
    saveVideoColumns(next);
    onColumnsChange(next);
  };

  return (
    <div className="video-events">
      <div className="video-events__bar">
        <span className="video-events__legend" title={t('videoTableLegend')}>{t('videoTableLegend')}</span>
        <div className="video-events__columns">
          <button
            type="button"
            className={`btn-secondary btn-small${menuOpen ? ' is-active' : ''}`}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            {t('videoColumns')}
          </button>
          {menuOpen ? (
            <div className="video-events__columns-menu" role="group" aria-label={t('videoColumns')}>
              {VIDEO_COLUMNS.map((column) => (
                <label key={column.id}>
                  <input
                    type="checkbox"
                    checked={columns.includes(column.id)}
                    disabled={column.id === 'time'}
                    onChange={() => toggleColumn(column.id)}
                  />
                  <span>{t(column.labelKey)}</span>
                </label>
              ))}
              <button
                type="button"
                className="btn-secondary btn-small"
                onClick={() => { saveVideoColumns(DEFAULT_VIDEO_COLUMNS); onColumnsChange([...DEFAULT_VIDEO_COLUMNS]); }}
              >
                {t('videoColumnsDefault')}
              </button>
            </div>
          ) : null}
        </div>
      </div>
      <div className="video-events__scroll">
        <table className="video-events__table">
          <thead>
            <tr>
              {shown.map((column) => {
                const active = column.id === sortKey;
                return (
                  <th key={column.id} scope="col" aria-sort={active ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}>
                    <button type="button" className="video-events__sort" onClick={() => onSort(column.id)} title={t('videoTableSortHint')}>
                      {t(column.labelKey)}
                      <span aria-hidden="true">{active ? (sortDirection === 'asc' ? ' ▲' : ' ▼') : ''}</span>
                    </button>
                  </th>
                );
              })}
              <th scope="col" className="video-events__actions-head"><span className="video-events__sr">{t('videoTableActions')}</span></th>
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  );
}
