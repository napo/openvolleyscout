// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, type ReactNode } from 'react';
import { DraftTextField } from '@src/components/DraftTextField';
import type { OpponentReportNoteRuns, OpponentReportNoteStyle } from '@src/domain/opponent-report/types';
import type { NoteLook } from '../model/note-look';
import { applyNoteRunPatch, noteRunsFor, normalizeNoteRuns, selectionNoteLook, shiftNoteRuns } from '../model/note-runs';
import { normalizeNoteStyle, paragraphAlignOf, setParagraphsAlign, shiftParagraphAlign } from '../model/note-style';
import { NoteStyleToolbar } from './NoteStyleToolbar';

type Align = 'left' | 'center' | 'right' | 'justify';

/**
 * A free text of the report with the toolbar of the look (size, weight, colour, alignment of a paragraph,
 * parts with their own look). The text and its look are handed back together, so the look follows the
 * words when the text is edited. Used wherever a text that is printed in the pages of notes is written.
 */
export function StyledNoteField({ label, text, look, rows = 4, placeholder, onChange, children }: {
  label: ReactNode;
  text: string;
  look: { style?: OpponentReportNoteStyle; runs?: OpponentReportNoteRuns } | undefined;
  rows?: number;
  placeholder?: string;
  onChange: (next: { text: string; look: NoteLook | undefined }) => void;
  children?: ReactNode;
}) {
  // The selection and the place of the cursor survive the field losing the focus to a toolbar button.
  const [selection, setSelection] = useState<{ start: number; end: number; text: string } | null>(null);
  const [caret, setCaret] = useState<{ start: number; end: number; text: string } | null>(null);
  const whole = normalizeNoteStyle(look?.style);
  const parts = noteRunsFor(look?.runs, text);
  const send = (nextText: string, style: OpponentReportNoteStyle | undefined, runs: OpponentReportNoteRuns | undefined) => {
    onChange({ text: nextText, look: style || runs ? { ...(style ? { style } : {}), ...(runs ? { runs } : {}) } : undefined });
  };
  const activeSelection = selection && selection.text === text ? selection : null;
  const activeCaret = caret && caret.text === text ? caret : null;
  const paragraphCount = text.split('\n').length;
  const first = activeCaret ? activeCaret.text.slice(0, activeCaret.start).split('\n').length - 1 : 0;
  const last = activeCaret ? activeCaret.text.slice(0, activeCaret.end > activeCaret.start && activeCaret.text[activeCaret.end - 1] === '\n' ? activeCaret.end - 1 : activeCaret.end).split('\n').length - 1 : 0;
  return (
    <div className="styled-note-field">
      <label className="report-composer__notes">
        {label}
        <DraftTextField
          multiline
          rows={rows}
          value={text}
          placeholder={placeholder}
          onSelect={(event) => {
            const field = event.currentTarget;
            setSelection(field.selectionEnd > field.selectionStart ? { start: field.selectionStart, end: field.selectionEnd, text: field.value } : null);
            setCaret({ start: field.selectionStart, end: field.selectionEnd, text: field.value });
          }}
          onCommit={(value) => {
            // Parts with their own look and alignments of paragraphs follow their words.
            const runs = parts ? shiftNoteRuns(normalizeNoteRuns(look?.runs), value) : undefined;
            const style = whole?.paragraphAlign ? normalizeNoteStyle({ ...whole, paragraphAlign: shiftParagraphAlign(whole.paragraphAlign, text, value) }) : whole;
            send(value, style, runs);
          }}
        />
      </label>
      <NoteStyleToolbar
        style={activeSelection ? selectionNoteLook(parts, activeSelection.text, activeSelection.start, activeSelection.end, whole) : whole}
        hasParts={Boolean(parts)}
        onClearParts={() => send(text, whole, undefined)}
        onSelectionPatch={activeSelection ? (patch) => {
          const aligned = shiftNoteRuns(normalizeNoteRuns(look?.runs), activeSelection.text);
          send(text, whole, applyNoteRunPatch(aligned, activeSelection.text, activeSelection.start, activeSelection.end, whole, patch));
        } : undefined}
        onChange={(next) => send(text, next, parts)}
        paragraphs={paragraphCount > 1 && activeCaret ? {
          current: (paragraphAlignOf(whole, first) ?? 'left') as Align,
          onPick: (align) => send(text, setParagraphsAlign(whole, first, Math.max(first, last), align, paragraphCount), parts),
        } : undefined}
      />
      {children}
    </div>
  );
}
