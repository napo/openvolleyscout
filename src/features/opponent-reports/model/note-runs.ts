// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Style on a part of a printed note. The note stays plain text everywhere (staff notes, exports);
 * the stretches with their own look are kept apart, with the text they were made on. A stretch field
 * that is absent means "as the whole note" (the note style), so a note without runs prints as always.
 */
import type { OpponentReportNoteRun, OpponentReportNoteRuns, OpponentReportNoteStyle } from '@src/domain/opponent-report/types';
import { NOTE_SIZE_SCALE, noteSizeOf, styledUbuntuMeasure, type NoteSize } from './note-style';

export type NoteRunStyle = Omit<OpponentReportNoteRun, 'start' | 'end'>;
const FLAGS = ['bold', 'italic', 'underline', 'strike'] as const;
const COLOR = /^#[0-9a-f]{6}$/i;

const cleanStyle = (raw: Record<string, unknown>): NoteRunStyle => {
  const out: NoteRunStyle = {};
  for (const key of FLAGS) if (typeof raw[key] === 'boolean') out[key] = raw[key] as boolean;
  if (typeof raw.color === 'string' && COLOR.test(raw.color)) out.color = raw.color.toLowerCase();
  if (raw.size === 'small' || raw.size === 'normal' || raw.size === 'large' || raw.size === 'xlarge') out.size = raw.size;
  return out;
};
const sameStyle = (a: NoteRunStyle, b: NoteRunStyle) => JSON.stringify(a, Object.keys(a).sort()) === JSON.stringify(b, Object.keys(b).sort());
const isEmpty = (style: NoteRunStyle) => Object.keys(style).length === 0;

/** The style of every UTF-16 unit of the text ({} where there is none). */
export function noteCharStyles(rich: OpponentReportNoteRuns | undefined, length: number): NoteRunStyle[] {
  const styles: NoteRunStyle[] = Array.from({ length }, () => ({}));
  for (const run of rich?.runs ?? []) {
    const style = cleanStyle(run as unknown as Record<string, unknown>);
    for (let i = Math.max(0, run.start); i < Math.min(length, run.end); i += 1) styles[i] = { ...styles[i], ...style };
  }
  return styles;
}

/** Runs from per-unit styles: adjacent equal styles merge, plain stretches are left out; undefined when nothing is left. */
export function noteRunsFromStyles(text: string, styles: readonly NoteRunStyle[]): OpponentReportNoteRuns | undefined {
  const runs: OpponentReportNoteRun[] = [];
  let i = 0;
  while (i < styles.length) {
    if (isEmpty(styles[i])) { i += 1; continue; }
    let j = i + 1;
    while (j < styles.length && sameStyle(styles[i], styles[j])) j += 1;
    runs.push({ start: i, end: j, ...styles[i] });
    i = j;
  }
  return runs.length ? { text, runs } : undefined;
}

/** What was stored, read back: only valid stretches inside the text, in order; undefined when there are none. */
export function normalizeNoteRuns(raw: unknown): OpponentReportNoteRuns | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { text, runs } = raw as { text?: unknown; runs?: unknown };
  if (typeof text !== 'string' || !Array.isArray(runs)) return undefined;
  const valid = runs.filter((run): run is OpponentReportNoteRun => Boolean(run) && typeof run === 'object'
    && Number.isInteger((run as OpponentReportNoteRun).start) && Number.isInteger((run as OpponentReportNoteRun).end));
  return noteRunsFromStyles(text, noteCharStyles({ text, runs: valid }, text.length));
}

/** The runs to use for this note text: none when they were made on another text. */
export function noteRunsFor(raw: unknown, text: string): OpponentReportNoteRuns | undefined {
  const rich = normalizeNoteRuns(raw);
  return rich && rich.text === text ? rich : undefined;
}

/** The same runs for the note without its leading and trailing white space (as the printed note is cut). */
export function trimNoteRuns(rich: OpponentReportNoteRuns): { text: string; runs?: OpponentReportNoteRuns } {
  const lead = rich.text.length - rich.text.trimStart().length;
  const text = rich.text.trim();
  return { text, runs: noteRunsFromStyles(text, noteCharStyles(rich, rich.text.length).slice(lead, lead + text.length)) };
}

/**
 * The runs after the note text changed: stretches before the change and after it stay with their
 * characters; what is typed takes the look of the character before it.
 */
export function shiftNoteRuns(previous: OpponentReportNoteRuns | undefined, nextText: string): OpponentReportNoteRuns | undefined {
  if (!previous) return undefined;
  const old = previous.text;
  if (old === nextText) return previous;
  let prefix = 0;
  while (prefix < old.length && prefix < nextText.length && old[prefix] === nextText[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < old.length - prefix && suffix < nextText.length - prefix && old[old.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]) suffix += 1;
  const before = noteCharStyles(previous, old.length);
  const styles: NoteRunStyle[] = [];
  for (let i = 0; i < nextText.length; i += 1) {
    if (i < prefix) styles.push(before[i]);
    else if (i >= nextText.length - suffix) styles.push(before[i - nextText.length + old.length]);
    else styles.push(prefix > 0 ? { ...before[prefix - 1] } : {});
  }
  return noteRunsFromStyles(nextText, styles);
}

export type NoteRunPatch = Partial<Record<keyof NoteRunStyle, unknown>>;

/** A look field as it reads on the characters: the run's own value, else the whole note's. */
function effectiveOf(style: NoteRunStyle, base: OpponentReportNoteStyle | undefined) {
  return {
    bold: style.bold ?? Boolean(base?.bold),
    italic: style.italic ?? Boolean(base?.italic),
    underline: style.underline ?? Boolean(base?.underline),
    strike: style.strike ?? Boolean(base?.strike),
    color: style.color ?? base?.color,
    size: (style.size ?? noteSizeOf(base)) as NoteSize,
  };
}
export type ResolvedNoteLook = ReturnType<typeof effectiveOf>;

/** The look of a selection as the toolbar shows it: a flag is on when every character has it; colour and size only when shared. */
export function selectionNoteLook(rich: OpponentReportNoteRuns | undefined, text: string, start: number, end: number, base: OpponentReportNoteStyle | undefined): OpponentReportNoteStyle | undefined {
  const looks = noteCharStyles(rich?.text === text ? rich : undefined, text.length).slice(start, end).map((style) => effectiveOf(style, base));
  if (looks.length === 0) return base;
  const out: Record<string, unknown> = { ...(base?.align ? { align: base.align } : {}) };
  for (const key of FLAGS) if (looks.every((look) => look[key])) out[key] = true;
  const colors = new Set(looks.map((look) => look.color));
  if (colors.size === 1 && looks[0].color) out.color = looks[0].color;
  const sizes = new Set(looks.map((look) => look.size));
  if (sizes.size === 1 && looks[0].size !== 'normal') out.size = looks[0].size;
  return Object.keys(out).length ? out as OpponentReportNoteStyle : undefined;
}

/**
 * Puts a change (`{ bold: true }`, `{ color: '#dc2626' }`, `{ size: 'large' }`; a colour of undefined
 * and a size of 'normal' go back to the note's own) on the characters from `start` to `end`.
 * A value equal to the whole note's is not kept, so the runs stay minimal.
 */
export function applyNoteRunPatch(rich: OpponentReportNoteRuns | undefined, text: string, start: number, end: number, base: OpponentReportNoteStyle | undefined, patch: NoteRunPatch): OpponentReportNoteRuns | undefined {
  const styles = noteCharStyles(rich?.text === text ? rich : undefined, text.length);
  const baseLook = effectiveOf({}, base);
  for (let i = Math.max(0, start); i < Math.min(text.length, end); i += 1) {
    const next: Record<string, unknown> = { ...styles[i] };
    for (const key of FLAGS) {
      if (!(key in patch)) continue;
      if (patch[key] === baseLook[key]) delete next[key]; else next[key] = Boolean(patch[key]);
    }
    if ('color' in patch) {
      if (typeof patch.color === 'string' && COLOR.test(patch.color) && patch.color.toLowerCase() !== baseLook.color) next.color = patch.color.toLowerCase(); else delete next.color;
    }
    if ('size' in patch) {
      if ((patch.size === 'small' || patch.size === 'large' || patch.size === 'xlarge' || patch.size === 'normal') && patch.size !== baseLook.size) next.size = patch.size; else delete next.size;
    }
    styles[i] = cleanStyle(next);
  }
  return noteRunsFromStyles(text, styles);
}

// ── Layout of a note with runs ──

export interface NoteSegment { text: string; bold: boolean; italic: boolean; underline: boolean; strike: boolean; color?: string; size: number; width: number }
export interface NoteLayoutLine { segments: NoteSegment[]; /** Width as printed, without the safety margin. */ width: number; /** The largest size on the line. */ size: number; /** The paragraph of the note this line belongs to (counting from 0). */ paragraph: number; /** The last line of its paragraph. */ endsParagraph: boolean }

interface Glyph { ch: string; look: ResolvedNoteLook; size: number; width: number }

/**
 * The note broken into lines with the same rules as the plain wrapping (words, long words by character,
 * manual line breaks), each character measured in its own face and size.
 */
export function layoutNoteRuns(
  rich: OpponentReportNoteRuns,
  base: OpponentReportNoteStyle | undefined,
  baseSize: number,
  width: number,
  safety: number,
  fallback: (value: string, size: number) => number,
): NoteLayoutLine[] {
  const styles = noteCharStyles(rich, rich.text.length);
  const glyphs: Glyph[] = [];
  for (let i = 0; i < rich.text.length;) {
    const ch = String.fromCodePoint(rich.text.codePointAt(i)!);
    const look = effectiveOf(styles[i], base);
    const size = baseSize * NOTE_SIZE_SCALE[look.size] / NOTE_SIZE_SCALE[noteSizeOf(base)];
    glyphs.push({ ch, look, size, width: styledUbuntuMeasure({ bold: look.bold, italic: look.italic }, safety, fallback)(ch, size) });
    i += ch.length;
  }
  const lines: Glyph[][] = [];
  const lineParagraph: Array<{ paragraph: number; ends: boolean }> = [];
  const trimEnd = (line: Glyph[]) => { while (line.length && /\s/.test(line[line.length - 1].ch)) line.pop(); return line; };
  const paragraphs: Glyph[][] = [[]];
  for (const glyph of glyphs) { if (glyph.ch === '\n') paragraphs.push([]); else paragraphs[paragraphs.length - 1].push(glyph); }
  paragraphs.forEach((paragraph, paragraphIndex) => {
    const firstLine = lines.length;
    let line: Glyph[] = [], used = 0;
    const tokens: Glyph[][] = [];
    for (const glyph of paragraph) {
      const last = tokens[tokens.length - 1];
      if (last && /\s/.test(last[0].ch) === /\s/.test(glyph.ch)) last.push(glyph); else tokens.push([glyph]);
    }
    for (const token of tokens) {
      const weight = token.reduce((n, g) => n + g.width, 0);
      if (used + weight > width && line.some((g) => !/\s/.test(g.ch))) { lines.push(trimEnd(line)); line = []; used = 0; }
      for (const glyph of token) {
        if (used + glyph.width > width && line.length) { lines.push(trimEnd(line)); line = []; used = 0; }
        if (!line.length && /\s/.test(glyph.ch)) continue;
        line.push(glyph); used += glyph.width;
      }
    }
    lines.push(trimEnd(line));
    for (let index = firstLine; index < lines.length; index += 1) lineParagraph[index] = { paragraph: paragraphIndex, ends: index === lines.length - 1 };
  });
  return lines.map((line, lineIndex) => {
    const segments: NoteSegment[] = [];
    for (const glyph of line) {
      const last = segments[segments.length - 1];
      const { bold, italic, underline, strike, color } = glyph.look;
      if (last && last.bold === bold && last.italic === italic && last.underline === underline && last.strike === strike && last.color === color && last.size === glyph.size) {
        last.text += glyph.ch; last.width += glyph.width / safety;
      } else segments.push({ text: glyph.ch, bold, italic, underline, strike, ...(color ? { color } : {}), size: glyph.size, width: glyph.width / safety });
    }
    return { segments, width: segments.reduce((n, s) => n + s.width, 0), size: line.length ? Math.max(...line.map((g) => g.size)) : baseSize, paragraph: lineParagraph[lineIndex].paragraph, endsParagraph: lineParagraph[lineIndex].ends };
  });
}
