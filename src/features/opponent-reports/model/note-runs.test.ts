// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { applyNoteRunPatch, layoutNoteRuns, noteRunsFor, normalizeNoteRuns, selectionNoteLook, shiftNoteRuns, trimNoteRuns } from './note-runs';
import { bookletTextWidth, UBUNTU_MEASURE_SAFETY } from './report-booklet';

const text = 'Block the line and dig the cross';

describe('style on parts of a note', () => {
  it('styles only the selected words and keeps the rest as the whole note', () => {
    const runs = applyNoteRunPatch(undefined, text, 10, 14, undefined, { bold: true, color: '#DC2626' })!;
    expect(runs).toEqual({ text, runs: [{ start: 10, end: 14, bold: true, color: '#dc2626' }] });
    // Bold on a second stretch, next to the first one with a different colour.
    const more = applyNoteRunPatch(runs, text, 14, 18, undefined, { bold: true })!;
    expect(more.runs).toEqual([{ start: 10, end: 14, bold: true, color: '#dc2626' }, { start: 14, end: 18, bold: true }]);
    // Taking the style off goes back to nothing.
    const none = applyNoteRunPatch(applyNoteRunPatch(more, text, 10, 18, undefined, { bold: false }), text, 10, 18, undefined, { color: undefined });
    expect(none).toBeUndefined();
  });

  it('keeps a value equal to the whole note\'s out of the runs, and lets a part turn the note\'s style off', () => {
    expect(applyNoteRunPatch(undefined, text, 0, 5, { bold: true }, { bold: true })).toBeUndefined();
    expect(applyNoteRunPatch(undefined, text, 0, 5, { bold: true }, { bold: false })!.runs).toEqual([{ start: 0, end: 5, bold: false }]);
    expect(selectionNoteLook(undefined, text, 0, 5, { bold: true, align: 'center' })).toEqual({ bold: true, align: 'center' });
  });

  it('shows a flag on in the toolbar only when the whole selection has it', () => {
    const runs = applyNoteRunPatch(undefined, text, 0, 5, undefined, { italic: true });
    expect(selectionNoteLook(runs, text, 0, 5, undefined)).toEqual({ italic: true });
    expect(selectionNoteLook(runs, text, 0, 9, undefined)).toBeUndefined();
  });

  it('moves the styled parts with their words when the text changes, and ignores runs made on another text', () => {
    const runs = applyNoteRunPatch(undefined, text, 10, 14, undefined, { bold: true })!; // "line"
    const moved = shiftNoteRuns(runs, `Hard ${text}`)!;
    expect(moved.text).toBe(`Hard ${text}`);
    expect(moved.runs).toEqual([{ start: 15, end: 19, bold: true }]);
    // Typed inside the styled word takes its look; deleting all of it drops the run.
    expect(shiftNoteRuns(runs, text.replace('line', 'liXne'))!.runs).toEqual([{ start: 10, end: 15, bold: true }]);
    expect(shiftNoteRuns(runs, text.replace('line', ''))).toBeUndefined();
    expect(noteRunsFor(runs, text)).toBeDefined();
    expect(noteRunsFor(runs, `${text}!`)).toBeUndefined();
    expect(normalizeNoteRuns({ text, runs: [{ start: -4, end: 99, bold: true }, { start: 'x' }, null] })!.runs).toEqual([{ start: 0, end: text.length, bold: true }]);
  });

  it('follows the note when it is cut of its white space', () => {
    const padded = `  ${text}\n`;
    const runs = applyNoteRunPatch(undefined, padded, 2, 7, undefined, { bold: true })!;
    const trimmed = trimNoteRuns(runs);
    expect(trimmed.text).toBe(text);
    expect(trimmed.runs!.runs).toEqual([{ start: 0, end: 5, bold: true }]);
  });

  it('breaks lines like the plain wrapping when there is no style, and gives larger words more room', () => {
    const plain = layoutNoteRuns({ text, runs: [] }, undefined, 7, 60, UBUNTU_MEASURE_SAFETY, bookletTextWidth);
    expect(plain.map((line) => line.segments.map((segment) => segment.text).join(''))).toEqual(plain.map((line) => line.segments.map((s) => s.text).join('')));
    expect(plain.length).toBeGreaterThan(1);
    expect(plain.every((line) => line.size === 7)).toBe(true);
    const big = applyNoteRunPatch(undefined, text, 0, 5, undefined, { size: 'xlarge' })!;
    const laid = layoutNoteRuns(big, undefined, 7, 400, UBUNTU_MEASURE_SAFETY, bookletTextWidth);
    expect(laid).toHaveLength(1);
    expect(laid[0].size).toBeCloseTo(7 * 1.5);
    expect(laid[0].segments.map((segment) => segment.text)).toEqual(['Block', ' the line and dig the cross']);
    expect(laid[0].width).toBeCloseTo(laid[0].segments.reduce((n, segment) => n + segment.width, 0));
  });
});
