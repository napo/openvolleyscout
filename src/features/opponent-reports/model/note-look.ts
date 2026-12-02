// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The look (size, weight, colour, alignment, parts with their own look) of a free text of the report
 * that is printed in the pages of notes: the general notes and the staff notes. A text without a look
 * prints as always, so a report made before this existed is unchanged.
 */
import type { OpponentReport, OpponentReportNoteRuns, OpponentReportNoteStyle } from '@src/domain/opponent-report/types';
import { noteRunsFor } from './note-runs';
import { normalizeNoteStyle } from './note-style';

export interface NoteLook { style?: OpponentReportNoteStyle; runs?: OpponentReportNoteRuns }

/** The id of the general notes among the notes of the pages of notes. */
export const MANUAL_NOTE_ID = 'manual';

/**
 * The look of a printed note, for the text it has now: undefined when it has none (or the parts were
 * made on another text). A note of a chart (`<piece>:note`) without a look of its own keeps the look it
 * has beside its chart.
 */
export function storedNoteLook(report: OpponentReport, id: string): { style?: OpponentReportNoteStyle; runs?: OpponentReportNoteRuns } | undefined {
  if (id === MANUAL_NOTE_ID) return { style: report.notesStyle, runs: report.notesRuns };
  return report.staffNoteLooks?.[id] ?? (id.endsWith(':note')
    ? { style: report.pieceEdits?.[id.slice(0, -':note'.length)]?.noteStyle, runs: report.pieceEdits?.[id.slice(0, -':note'.length)]?.noteRuns }
    : undefined);
}

export function noteLookOf(report: OpponentReport, id: string, body: string): NoteLook | undefined {
  const stored = storedNoteLook(report, id);
  if (!stored) return undefined;
  const style = normalizeNoteStyle(stored.style);
  const runs = noteRunsFor(stored.runs, body);
  return style || runs ? { ...(style ? { style } : {}), ...(runs ? { runs } : {}) } : undefined;
}
