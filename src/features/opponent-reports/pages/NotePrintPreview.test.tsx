// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import { en } from '@src/i18n/locales/en';
import { createOpponentReport, type OpponentReport } from '@src/domain/opponent-report/types';
import { DEFAULT_RECEPTION_SYSTEM_BLOCK } from '@src/config/systems/reception-defaults';
import { DRAFT_COMMIT_DELAY_MS } from '@src/components/DraftTextField';
import { computeOpponentReportMetrics } from '../model/report-metrics';
import { computeAttackingReportMetrics } from '../model/attacking-metrics';
import { DEFAULT_THRESHOLDS } from '../model/traffic-light';
import { buildReportView, type ReportView, type ViewT } from '../model/report-view';
import { buildReportBooklet, buildSharedReportBooklet } from '../model/report-booklet';
import { createTacticalReportDraft } from '../model/report-draft';
import { TacticalBoardSheet } from './TacticalBoardSheet';

const t: ViewT = (key, params) => ((en as Record<string, string>)[key] ?? key).replace(/{{(\w+)}}/g, (_, name) => String(params?.[name] ?? name));
const NOTE_LABEL = en.opponentReportBoardSheetNote;
const words = (count: number) => Array.from({ length: count }, (_, i) => `word${i}`).join(' ');

let planBuilds = 0;
let latest: OpponentReport;

function viewOf(report: OpponentReport): ReportView {
  const view = buildReportView(report, computeOpponentReportMetrics([]), [], DEFAULT_THRESHOLDS, t, DEFAULT_RECEPTION_SYSTEM_BLOCK, computeAttackingReportMetrics([]));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="270" viewBox="0 0 240 270"><rect width="210" height="210"/></svg>';
  const table = { columns: [], rows: [] };
  view.attackers = Array.from({ length: 2 }, (_, i) => ({ player: { key: String(i + 1), jersey: String(i + 1), name: `Player ${i + 1}` }, courtSvg: svg, courtSample: '40 attacks', highlights: table, performance: table, distribution: table, notes: '' }));
  return view;
}

function Harness({ initial }: { initial: OpponentReport }) {
  const [report, setReport] = useState(initial);
  const latestRef = useRef(initial);
  const view = viewOf(report);
  return (
    <I18nProvider>
      <TacticalBoardSheet report={report} plan={buildSharedReportBooklet(report, view, t)} getStaffNotes={() => []} view={view} viewT={t} rosterPlayers={[]} suggestions={[]}
        buildNotePlan={(target, targetView, a4) => { planBuilds += 1; return buildReportBooklet(target, targetView, t, '', { a4, logo: null }); }}
        update={(change) => { latestRef.current = change(latestRef.current); latest = latestRef.current; setReport(latestRef.current); }} />
    </I18nProvider>
  );
}

function setup(edit: Partial<OpponentReport> = {}) {
  const blank: OpponentReport = { ...createOpponentReport({ id: 'preview', title: 'Prep', opponent: { name: 'Rivals' } }), draftStatus: 'preparing' };
  const report = { ...createTacticalReportDraft(blank, viewOf(blank), 'x', 1), ...edit };
  report.booklet = { ...report.booklet!, includeServe: false };
  latest = report;
  render(<Harness initial={report} />);
  openSheet(en.opponentReportSheet_attackers);
}
const openSheet = (name: string) => fireEvent.click(screen.getAllByRole('button').find((button) => button.classList.contains('report-composer__select') && button.textContent?.startsWith(name))!);
const previews = () => screen.queryAllByTestId('note-print-preview');
const previewLines = (preview: HTMLElement) => [...preview.querySelectorAll('text')].map((node) => node.textContent);

beforeEach(() => { vi.useFakeTimers(); window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia; planBuilds = 0; try { window.localStorage.clear(); } catch { /* none */ } });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('"as printed" preview of the sheet note', () => {
  it('appears with text or focus, shows the printed card and follows the text after the pause, not per key', () => {
    setup();
    expect(previews()).toHaveLength(0);
    const field = screen.getAllByLabelText(NOTE_LABEL)[0] as HTMLTextAreaElement;
    act(() => { field.focus(); });
    // Focused but empty: no box is printed yet, so nothing to show; typing then shows it after the pause.
    const builds = planBuilds;
    let text = '';
    for (const character of 'Cover the line') { text += character; fireEvent.change(field, { target: { value: text } }); }
    expect(planBuilds).toBe(builds);
    act(() => { vi.advanceTimersByTime(DRAFT_COMMIT_DELAY_MS); });
    expect(previews()).toHaveLength(1);
    const preview = previews()[0];
    expect(preview.querySelector('svg')?.getAttribute('viewBox')).toMatch(/^[\d.-]+ [\d.-]+ [\d.]+ [\d.]+$/);
    expect(previewLines(preview)).toContain('Cover the line');
    expect(preview.querySelector('[data-court-note="attacker:1:note"]')).not.toBeNull();
    // Blurred with text: still there.
    act(() => { field.blur(); });
    expect(previews()).toHaveLength(1);
  });

  it('the layout switch changes the lines, and a note too long says so with the counts', () => {
    setup({ pieceEdits: { 'attacker:1': { note: words(40) } } });
    const preview = () => previews()[0];
    const a4Lines = previewLines(preview()).filter((line) => line?.startsWith('word'));
    fireEvent.click(screen.getByRole('button', { name: en.tacticalNotePreviewBooklet }));
    const bookletLines = previewLines(preview()).filter((line) => line?.startsWith('word'));
    expect(bookletLines).not.toEqual(a4Lines);
    expect(window.localStorage.getItem('openvolleyscout.tacticalNotePreviewLayout')).toBe('booklet');
    cleanup();
    setup({ pieceEdits: { 'attacker:1': { note: words(200) } } });
    const notice = screen.getByText(/does not fit in the box/);
    expect(notice.textContent).toMatch(/\(\d+ lines, \d+ fit\)/);
    expect(previewLines(preview())).toContain('…');
  });

  it('a sheet without a box gets one help line and no preview', () => {
    setup();
    openSheet(en.opponentReportSheet_keys);
    expect(screen.getAllByText(en.tacticalNoteInStaffNotes).length).toBeGreaterThan(0);
    expect(previews()).toHaveLength(0);
  });

  it('shows the staff notes rewrite, and its button brings back the sheet note', () => {
    setup({ pieceEdits: { 'attacker:1': { note: 'Sheet text' } }, staffNoteEdits: { 'attacker:1:note': 'Rewritten text' } });
    const article = screen.getByText(en.tacticalNoteOverride).closest('article')!;
    expect(previewLines(within(article).getByTestId('note-print-preview'))).toContain('Rewritten text');
    fireEvent.click(within(article).getByRole('button', { name: en.tacticalNoteUseHere }));
    expect(latest.staffNoteEdits?.['attacker:1:note']).toBeUndefined();
    expect(screen.queryByText(en.tacticalNoteOverride)).toBeNull();
    expect(previewLines(within(article).getByTestId('note-print-preview'))).toContain('Sheet text');
  });
});
