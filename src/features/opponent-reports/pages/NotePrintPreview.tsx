// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from '@src/i18n';
import type { ReportNoteCard } from '../model/report-booklet';

export type NotePreviewLayout = 'a4' | 'booklet';
const LAYOUT_STORAGE_KEY = 'openvolleyscout.tacticalNotePreviewLayout';

export function readNotePreviewLayout(): NotePreviewLayout {
  try {
    return window.localStorage.getItem(LAYOUT_STORAGE_KEY) === 'booklet' ? 'booklet' : 'a4';
  } catch {
    return 'a4';
  }
}

export function saveNotePreviewLayout(layout: NotePreviewLayout): void {
  try {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, layout);
  } catch {
    // A private window or blocked storage: the choice lasts until the page is closed.
  }
}

/** The printed page cut down to one card: the same drawing the files get, shown inline. */
export function cropNoteCard(pageSvg: string, card: Pick<ReportNoteCard, 'x' | 'y' | 'width' | 'height'>): string {
  const inner = pageSvg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const pad = 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${card.x - pad} ${card.y - pad} ${card.width + 2 * pad} ${card.height + 2 * pad}" width="100%" role="img" overflow="hidden">${inner}</svg>`;
}

export function NotePrintPreview({ card, pageSvg, layout, onLayout }: {
  card: ReportNoteCard;
  pageSvg: string;
  layout: NotePreviewLayout;
  onLayout: (layout: NotePreviewLayout) => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="note-print-preview" aria-label={t('tacticalNotePreviewTitle')}>
      <div className="note-print-preview__header">
        <strong>{t('tacticalNotePreviewTitle')}</strong>
        <div className="note-print-preview__layouts" role="group" aria-label={t('tacticalNotePreviewLayout')}>
          {(['a4', 'booklet'] as const).map((entry) => (
            <button key={entry} type="button" className="btn-secondary btn-small" aria-pressed={layout === entry} onClick={() => onLayout(entry)}>
              {entry === 'a4' ? 'A4' : t('tacticalNotePreviewBooklet')}
            </button>
          ))}
        </div>
      </div>
      {/* Built by the booklet planner from escaped text only, the same drawing as the printed page. */}
      {/* eslint-disable-next-line react/no-danger */}
      <div className="note-print-preview__drawing" data-testid="note-print-preview" dangerouslySetInnerHTML={{ __html: cropNoteCard(pageSvg, card) }} />
      {!card.fits ? <p className="opponent-report__warning note-print-preview__notice">{t('tacticalNoteNotFit', { written: card.lines, fit: card.capacity })}</p> : null}
    </section>
  );
}
