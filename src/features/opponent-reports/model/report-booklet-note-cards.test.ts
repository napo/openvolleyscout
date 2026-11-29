// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { createOpponentReport } from '@src/domain/opponent-report/types';
import { DEFAULT_RECEPTION_SYSTEM_BLOCK } from '@src/config/systems/reception-defaults';
import { en } from '@src/i18n/locales/en';
import { computeOpponentReportMetrics } from './report-metrics';
import { computeAttackingReportMetrics } from './attacking-metrics';
import { DEFAULT_THRESHOLDS } from './traffic-light';
import { buildReportView, type ViewT } from './report-view';
import { buildReportBooklet } from './report-booklet';

const t: ViewT = (key, params) => ((en as Record<string, string>)[key] ?? key).replace(/{{(\w+)}}/g, (_, name) => String(params?.[name] ?? name));

function noteFixture() {
  const report = createOpponentReport({ id: 'notes', title: 'Prep', opponent: { name: 'Rivals' } });
  report.booklet = { ...report.booklet!, includeServe: false };
  const view = buildReportView(report, computeOpponentReportMetrics([]), [], DEFAULT_THRESHOLDS, t, DEFAULT_RECEPTION_SYSTEM_BLOCK, computeAttackingReportMetrics([]));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="270" viewBox="0 0 240 270"><rect width="210" height="210"/></svg>';
  const table = { columns: [], rows: [] };
  view.attackers = Array.from({ length: 4 }, (_, i) => ({ player: { key: String(i + 1), jersey: String(i + 1), name: `Player ${i + 1}` }, courtSvg: svg, courtSample: '40 attacks', highlights: table, performance: table, distribution: table, notes: '' }));
  return { report, view };
}

const plan = (report: ReturnType<typeof noteFixture>['report'], view: ReturnType<typeof noteFixture>['view'], a4: boolean) => buildReportBooklet(report, view, t, '', { a4, logo: null });
const words = (count: number) => Array.from({ length: count }, (_, i) => `word${i}`).join(' ');

describe('note cards recorded for the "as printed" preview', () => {
  it('lists the card of an attacker note with its page and a rectangle inside the page', () => {
    const { report, view } = noteFixture();
    report.pieceEdits = { 'attacker:2': { note: 'Cover the short diagonal' } };
    for (const a4 of [false, true]) {
      const built = plan(report, view, a4);
      expect(built.noteCards, `a4=${a4}`).toHaveLength(1);
      const [card] = built.noteCards!;
      expect(card).toMatchObject({ id: 'attacker:2:note', fits: true, lines: 1 });
      const page = built.pages[card.page];
      // The page holds the note box of this card, inside the rectangle.
      expect(page).toContain('data-court-note="attacker:2:note"');
      expect(page).toContain('>Cover the short diagonal<');
      const box = page.match(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"[^>]*data-court-note="attacker:2:note"/)!.slice(1).map(Number);
      expect(box[0]).toBeGreaterThanOrEqual(card.x);
      expect(box[1]).toBeGreaterThanOrEqual(card.y);
      expect(box[0] + box[2]).toBeLessThanOrEqual(card.x + card.width + 0.01);
      expect(box[1] + box[3]).toBeLessThanOrEqual(card.y + card.height + 0.01);
      expect(card.x + card.width).toBeLessThanOrEqual(built.width!);
      expect(card.y + card.height).toBeLessThanOrEqual(built.height!);
    }
  });

  it('says when a long note does not fit, with its lines and the lines of the box', () => {
    const { report, view } = noteFixture();
    report.pieceEdits = { 'attacker:1': { note: words(160) } };
    const [card] = plan(report, view, true).noteCards!;
    expect(card.fits).toBe(false);
    expect(card.lines).toBeGreaterThan(card.capacity);
    expect(card.capacity).toBeGreaterThan(1);
  });

  it('a note can fit in A4 and not in the booklet', () => {
    const { report, view } = noteFixture();
    let found = false;
    for (let count = 10; count < 200 && !found; count += 2) {
      report.pieceEdits = { 'attacker:1': { note: words(count) } };
      const a4 = plan(report, view, true).noteCards![0];
      const booklet = plan(report, view, false).noteCards![0];
      if (a4.fits && !booklet.fits) {
        found = true;
        expect(booklet.lines).toBeGreaterThan(booklet.capacity);
      }
    }
    expect(found).toBe(true);
  });

  it('records nothing for a note that is not printed in a box, and no note no card', () => {
    const { report, view } = noteFixture();
    expect(plan(report, view, true).noteCards).toEqual([]);
    report.pieceEdits = { 'keys:main': { note: 'Printed in the staff notes' } };
    expect(plan(report, view, true).noteCards).toEqual([]);
  });

  it('prints the staff notes rewrite in the box while it exists', () => {
    const { report, view } = noteFixture();
    report.pieceEdits = { 'attacker:1': { note: 'Sheet text' } };
    report.staffNoteEdits = { 'attacker:1:note': 'Rewritten text' };
    const built = plan(report, view, true);
    const page = built.pages[built.noteCards![0].page];
    expect(page).toContain('>Rewritten text<');
    expect(page).not.toContain('>Sheet text<');
  });
});
