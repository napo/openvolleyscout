// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import { en } from '@src/i18n/locales/en';
import { createOpponentReport, type OpponentReport } from '@src/domain/opponent-report/types';
import { DEFAULT_RECEPTION_SYSTEM_BLOCK } from '@src/config/systems/reception-defaults';
import { DRAFT_COMMIT_DELAY_MS, flushDraftFields } from '@src/components/DraftTextField';
import { computeOpponentReportMetrics } from '../model/report-metrics';
import { computeAttackingReportMetrics } from '../model/attacking-metrics';
import { DEFAULT_THRESHOLDS } from '../model/traffic-light';
import { buildReportView, type ViewT } from '../model/report-view';
import { buildReportBooklet, buildSharedReportBooklet } from '../model/report-booklet';
import { resolveBoardPieces } from '../model/board-pieces';
import { TacticalBoardSheet } from './TacticalBoardSheet';

const t: ViewT = (key, params) => ((en as Record<string, string>)[key] ?? key).replace(/{{(\w+)}}/g, (_, name) => String(params?.[name] ?? name));
const NOTE_LABEL = en.opponentReportBoardSheetNote;

let updates = 0;
let latest: OpponentReport;

function Harness({ initial }: { initial: OpponentReport }) {
  const [report, setReport] = useState(initial);
  const latestRef = useRef(initial);
  const view = buildReportView(report, computeOpponentReportMetrics([]), [], DEFAULT_THRESHOLDS, t, DEFAULT_RECEPTION_SYSTEM_BLOCK, computeAttackingReportMetrics([]));
  const plan = buildSharedReportBooklet(report, view, t);
  return (
    <I18nProvider>
      <TacticalBoardSheet report={report} plan={plan} getStaffNotes={() => []} view={view} viewT={t} rosterPlayers={[]} suggestions={[]}
        update={(change) => { updates += 1; latestRef.current = change(latestRef.current); latest = latestRef.current; setReport(latestRef.current); }} />
    </I18nProvider>
  );
}

function setup() {
  const report = createOpponentReport({ id: 'drafts', title: 'Prep', opponent: { name: 'Rivals' } });
  latest = report;
  render(<Harness initial={report} />);
  const field = screen.getAllByLabelText(NOTE_LABEL)[0] as HTMLTextAreaElement;
  return { field };
}

beforeEach(() => { vi.useFakeTimers(); updates = 0; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('sheet note typing in the tactical report editor', () => {
  it('does not change the report on every key; it does once after the pause', () => {
    const { field } = setup();
    act(() => { field.focus(); });
    let text = '';
    for (const character of 'Block the pipe') {
      text += character;
      fireEvent.change(field, { target: { value: text } });
      expect(field.value).toBe(text);
    }
    expect(updates).toBe(0);
    act(() => { vi.advanceTimersByTime(DRAFT_COMMIT_DELAY_MS); });
    expect(updates).toBe(1);
    const piece = resolveBoardPieces(latest, buildReportView(latest, computeOpponentReportMetrics([]), [], DEFAULT_THRESHOLDS, t, DEFAULT_RECEPTION_SYSTEM_BLOCK, computeAttackingReportMetrics([])), t).find((entry) => entry.note === text);
    expect(piece).toBeDefined();
  });

  it('an export right after typing (drafts flushed first) prints the full text', () => {
    const { field } = setup();
    act(() => { field.focus(); });
    fireEvent.change(field, { target: { value: 'Serve short on rotation 4 every time' } });
    // What every export, the preview and the share link do before reading the report.
    act(() => { flushDraftFields(); });
    expect(updates).toBe(1);
    const view = buildReportView(latest, computeOpponentReportMetrics([]), [], DEFAULT_THRESHOLDS, t, DEFAULT_RECEPTION_SYSTEM_BLOCK, computeAttackingReportMetrics([]));
    const plan = buildReportBooklet({ ...latest, booklet: { ...latest.booklet!, format: 'custom', base: 'extended', includeBoardExtras: true } }, view, t, '', { a4: true, logo: null });
    expect(plan.pages.join('') + (plan.staffNotes ?? []).map((note) => note.body).join('\n')).toContain('Serve short on rotation 4');
  });
});
