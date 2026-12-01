// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { createOpponentReport } from '@src/domain/opponent-report/types';
import { DEFAULT_RECEPTION_SYSTEM_BLOCK } from '@src/config/systems/reception-defaults';
import { en } from '@src/i18n/locales/en';
import { computeOpponentReportMetrics } from './report-metrics';
import { computeAttackingReportMetrics } from './attacking-metrics';
import { DEFAULT_THRESHOLDS } from './traffic-light';
import { buildReportView, type ViewT } from './report-view';
import { bookletTextWidth, buildReportBooklet, styledNoteLine, ubuntuTextWidth, UBUNTU_MEASURE_SAFETY, wrapBookletText } from './report-booklet';
import { NOTE_SIZE_SCALE, normalizeNoteStyle, patchNoteStyle, styledUbuntuMeasure } from './note-style';

const t: ViewT = (key, params) => ((en as Record<string, string>)[key] ?? key).replace(/{{(\w+)}}/g, (_, name) => String(params?.[name] ?? name));
const NOTE = 'Hits line when the block is late, tips over the middle blocker in transition';
function fixture() {
  const report = createOpponentReport({ id: 'test', title: 'Prep', opponent: { name: 'Rivals' } });
  report.booklet = { ...report.booklet!, includeServe: false };
  const view = buildReportView(report, computeOpponentReportMetrics([]), [], DEFAULT_THRESHOLDS, t, DEFAULT_RECEPTION_SYSTEM_BLOCK, computeAttackingReportMetrics([]));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="270" viewBox="0 0 240 270"><rect width="210" height="210"/></svg>';
  const table = { columns: [], rows: [] };
  view.attackers = Array.from({ length: 3 }, (_, i) => ({ player: { key: String(i + 1), jersey: String(i + 1), name: `Player ${i + 1}` }, courtSvg: svg, courtSample: '40 attacks', highlights: table, performance: table, distribution: table, notes: '' }));
  view.setter.groups = [];
  report.pieceEdits = { 'attacker:1': { note: NOTE } };
  return { report, view };
}
const notePart = (page: string) => page.slice(page.indexOf('data-court-note='), page.indexOf('data-court-note=') + 4000);

describe('note style', () => {
  it('keeps only valid fields and drops the usual values', () => {
    expect(normalizeNoteStyle(undefined)).toBeUndefined();
    expect(normalizeNoteStyle({})).toBeUndefined();
    expect(normalizeNoteStyle({ size: 'huge', bold: 'yes', color: 'red', align: 'diagonal' })).toBeUndefined();
    expect(normalizeNoteStyle({ size: 'large', bold: true, color: '#AABBCC', align: 'right', font: 'Comic' })).toEqual({ size: 'large', bold: true, color: '#aabbcc', align: 'right' });
    expect(patchNoteStyle({ size: 'large', align: 'center' }, { size: 'normal', align: 'left' })).toBeUndefined();
    expect(patchNoteStyle(undefined, { italic: true })).toEqual({ italic: true });
    expect(patchNoteStyle({ italic: true }, { italic: false })).toBeUndefined();
  });

  it('measures bold wider than regular, with the real Ubuntu widths', () => {
    const regular = styledUbuntuMeasure({ italic: true }, UBUNTU_MEASURE_SAFETY, bookletTextWidth);
    const bold = styledUbuntuMeasure({ bold: true }, UBUNTU_MEASURE_SAFETY, bookletTextWidth);
    expect(bold(NOTE, 7)).toBeGreaterThan(ubuntuTextWidth(NOTE, 7));
    expect(regular(NOTE, 7)).toBeGreaterThan(0);
    // Larger sizes wrap on more lines, and no line is wider than the box.
    const lines = (size: number, measure = bold) => wrapBookletText(NOTE, 90, size, measure);
    expect(lines(7 * NOTE_SIZE_SCALE.xlarge).length).toBeGreaterThan(lines(7 * NOTE_SIZE_SCALE.small).length);
    for (const size of Object.values(NOTE_SIZE_SCALE)) for (const line of lines(7 * size)) expect(bold(line, 7 * size)).toBeLessThanOrEqual(90);
  });

  it('prints a note without a style exactly as before, in A5 and in A4', () => {
    for (const a4 of [false, true]) {
      const { report, view } = fixture();
      const before = buildReportBooklet(report, view, t, '', { a4 }).pages.join('');
      report.pieceEdits!['attacker:1'] = { ...report.pieceEdits!['attacker:1'], noteStyle: {} };
      expect(buildReportBooklet(report, view, t, '', { a4 }).pages.join('')).toBe(before);
    }
  });

  it('prints the style: size, bold, italic, colour, underline and strikethrough as lines, alignment inside the box', () => {
    for (const a4 of [false, true]) {
      const { report, view } = fixture();
      report.pieceEdits!['attacker:1'].noteStyle = { size: 'xlarge', bold: true, italic: true, underline: true, strike: true, color: '#dc2626', align: 'right' };
      const plan = buildReportBooklet(report, view, t, '', { a4 });
      const page = plan.pages.find((entry) => entry.includes('data-court-note='))!;
      const box = notePart(page);
      const size = Number(((a4 ? 7 : 6) * 1.5).toFixed(2));
      expect(box).toContain(`font-size="${size}" font-weight="bold" font-style="italic" fill="#dc2626"`);
      expect(box).not.toContain('font-family');
      expect(box).not.toContain('text-anchor');
      const rect = page.match(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)"[^>]*data-court-note=/)!;
      const right = Number(rect[1]) + Number(rect[2]);
      const rules = [...box.matchAll(/<line x1="([\d.]+)" y1="[\d.]+" x2="([\d.]+)"[^>]*stroke="#dc2626"/g)];
      expect(rules.length).toBeGreaterThanOrEqual(2);
      for (const rule of rules) expect(Number(rule[2])).toBeLessThanOrEqual(right);
      const card = plan.noteCards!.find((entry) => entry.id === 'attacker:1:note')!;
      expect(card.lines).toBeGreaterThan(1);
    }
  });

  it('centres a line in its width', () => {
    const measure = styledUbuntuMeasure({ align: 'center' }, UBUNTU_MEASURE_SAFETY, bookletTextWidth);
    const markup = styledNoteLine('Late', 10, 100, 20, 7, { align: 'center' }, measure, '#142e42');
    const x = Number(markup.match(/x="([\d.]+)"/)![1]);
    const width = measure('Late', 7) / UBUNTU_MEASURE_SAFETY;
    expect(Math.abs(x - (10 + (100 - width) / 2))).toBeLessThan(0.01);
    expect(markup).toContain('fill="#142e42"');
  });

  it('justifies a nearly full line to the full width and leaves short or last lines alone', () => {
    const measure = styledUbuntuMeasure({ align: 'justify' }, UBUNTU_MEASURE_SAFETY, bookletTextWidth);
    const line = 'one two three four five six';
    const natural = measure(line, 7) / UBUNTU_MEASURE_SAFETY;
    const full = styledNoteLine(line, 10, natural + 6, 20, 7, { align: 'justify' }, measure, '#000');
    const xs = [...full.matchAll(/<text x="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(xs).toHaveLength(6);
    expect(xs[0]).toBe(10);
    const lastWord = 'six';
    const lastWidth = measure(lastWord, 7) / UBUNTU_MEASURE_SAFETY;
    expect(Math.abs(xs[5] + lastWidth - (10 + natural + 6))).toBeLessThan(0.1);
    // The last line of the note and a short line keep their natural look (one text, at the left).
    expect(styledNoteLine(line, 10, natural + 6, 20, 7, { align: 'justify' }, measure, '#000', true).match(/<text /g)).toHaveLength(1);
    expect(styledNoteLine(line, 10, natural * 2, 20, 7, { align: 'justify' }, measure, '#000').match(/<text /g)).toHaveLength(1);
  });
});
