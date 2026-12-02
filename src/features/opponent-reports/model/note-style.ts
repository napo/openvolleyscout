// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The look of a note printed beside a court: size steps, bold, italic, underline, strikethrough,
 * colour and alignment. The font family never changes. A note without a style prints as always.
 */
import type { OpponentReportNoteStyle } from '@src/domain/opponent-report/types';
import { UBUNTU_ADVANCES_FIRST, UBUNTU_BOLD_ADVANCES, UBUNTU_BOLD_ITALIC_ADVANCES, UBUNTU_ITALIC_ADVANCES, UBUNTU_REGULAR_ADVANCES } from './ubuntu-metrics';

export type NoteSize = 'small' | 'normal' | 'large' | 'xlarge';
export const NOTE_SIZES: readonly NoteSize[] = ['small', 'normal', 'large', 'xlarge'];
/** Size of each step compared with the usual note size. */
export const NOTE_SIZE_SCALE: Record<NoteSize, number> = { small: 0.85, normal: 1, large: 1.25, xlarge: 1.5 };
/** The short palette offered beside the free colour picker. */
export const NOTE_COLORS = [
  { id: 'black', value: '#000000' },
  { id: 'grey', value: '#6b7280' },
  { id: 'red', value: '#dc2626' },
  { id: 'blue', value: '#1d4ed8' },
  { id: 'green', value: '#15803d' },
  { id: 'orange', value: '#ea580c' },
] as const;

const COLOR = /^#[0-9a-f]{6}$/i;

/** Only the known fields with valid values; undefined when nothing is left (the usual look). */
export function normalizeNoteStyle(style: unknown): OpponentReportNoteStyle | undefined {
  if (!style || typeof style !== 'object') return undefined;
  const s = style as Record<string, unknown>;
  const out: OpponentReportNoteStyle = {};
  if (s.size === 'small' || s.size === 'large' || s.size === 'xlarge') out.size = s.size;
  for (const key of ['bold', 'italic', 'underline', 'strike'] as const) if (s[key] === true) out[key] = true;
  if (typeof s.color === 'string' && COLOR.test(s.color)) out.color = s.color.toLowerCase();
  if (s.align === 'center' || s.align === 'right' || s.align === 'justify') out.align = s.align;
  const paragraphs = normalizeParagraphAlign(s.paragraphAlign);
  if (paragraphs) out.paragraphAlign = paragraphs;
  return Object.keys(out).length ? out : undefined;
}

type ParagraphAlign = NonNullable<OpponentReportNoteStyle['paragraphAlign']>;
const ALIGNS = ['left', 'center', 'right', 'justify'] as const;

/** Only valid entries; trailing "as the whole note" entries dropped; undefined when none is left. */
export function normalizeParagraphAlign(raw: unknown): ParagraphAlign | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list: ParagraphAlign = raw.map((entry) => ((ALIGNS as readonly unknown[]).includes(entry) ? (entry as ParagraphAlign[number]) : null));
  while (list.length && list[list.length - 1] === null) list.pop();
  return list.length ? list : undefined;
}

/** How a paragraph of the note is aligned: its own setting, else the whole note's. */
export function paragraphAlignOf(style: OpponentReportNoteStyle | undefined, paragraph: number): OpponentReportNoteStyle['align'] {
  const own = style?.paragraphAlign?.[paragraph];
  if (own) return own === 'left' ? undefined : own;
  return style?.align;
}

/** The alignment of the paragraphs from `first` to `last` set to `align` (the whole note's alignment is kept as it is). */
export function setParagraphsAlign(style: OpponentReportNoteStyle | undefined, first: number, last: number, align: 'left' | 'center' | 'right' | 'justify', paragraphCount: number): OpponentReportNoteStyle | undefined {
  const list: Array<ParagraphAlign[number]> = Array.from({ length: Math.max(paragraphCount, last + 1) }, (_, index) => style?.paragraphAlign?.[index] ?? null);
  for (let index = first; index <= last; index += 1) list[index] = align;
  return normalizeNoteStyle({ ...style, paragraphAlign: list });
}

/**
 * The paragraph alignment after the text was edited: paragraphs before the edit keep their place, those after
 * it follow the lines added or removed, and an edit inside one paragraph changes nothing.
 */
export function shiftParagraphAlign(aligns: OpponentReportNoteStyle['paragraphAlign'], before: string, after: string): OpponentReportNoteStyle['paragraphAlign'] {
  if (!aligns?.length || before === after) return aligns;
  const previous = before.split('\n'), next = after.split('\n');
  let head = 0;
  while (head < previous.length && head < next.length && previous[head] === next[head]) head += 1;
  let tail = 0;
  while (tail < previous.length - head && tail < next.length - head && previous[previous.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1;
  const middleAfter = next.length - head - tail;
  const shifted: ParagraphAlign = Array.from({ length: next.length }, () => null);
  aligns.forEach((entry, index) => {
    if (entry === null || index >= previous.length) return;
    if (index < head) shifted[index] = entry;
    else if (index >= previous.length - tail) shifted[index + next.length - previous.length] = entry;
    else if (index - head < middleAfter) shifted[index] = entry;
  });
  return normalizeParagraphAlign(shifted);
}

export const noteSizeOf = (style: OpponentReportNoteStyle | undefined): NoteSize => style?.size ?? 'normal';

/** Changes one field; a field back to its usual value is removed, so the style stays minimal. */
export function patchNoteStyle(style: OpponentReportNoteStyle | undefined, patch: Partial<Record<keyof OpponentReportNoteStyle, unknown>>): OpponentReportNoteStyle | undefined {
  const next: Record<string, unknown> = { ...style, ...patch };
  if (next.size === 'normal') delete next.size;
  if (next.align === 'left') delete next.align;
  return normalizeNoteStyle(next);
}

function advancesFor(bold: boolean, italic: boolean): readonly number[] {
  if (bold) return italic ? UBUNTU_BOLD_ITALIC_ADVANCES : UBUNTU_BOLD_ADVANCES;
  return italic ? UBUNTU_ITALIC_ADVANCES : UBUNTU_REGULAR_ADVANCES;
}

/**
 * The measure of a styled note: the real widths of the Ubuntu face it prints in, with the same safety
 * margin as the regular measure. Characters outside the tables fall back to `fallback` (the conservative
 * estimate), made wider for bold.
 */
export function styledUbuntuMeasure(style: OpponentReportNoteStyle | undefined, safety: number, fallback: (value: string, size: number) => number): (value: string, size: number) => number {
  const table = advancesFor(Boolean(style?.bold), Boolean(style?.italic));
  return (value, size) => {
    const real = [...value].map((ch) => table[ch.codePointAt(0)! - UBUNTU_ADVANCES_FIRST]);
    return real.every(Boolean) ? real.reduce((n, w) => n + w * safety * size, 0) : fallback(value, size) * (style?.bold ? 1.12 : 1);
  };
}
