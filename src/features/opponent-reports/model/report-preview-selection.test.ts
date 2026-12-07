// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { createOpponentReport, type OpponentReport } from '@src/domain/opponent-report/types';
import { DEFAULT_RECEPTION_SYSTEM_BLOCK } from '@src/config/systems/reception-defaults';
import { en } from '@src/i18n/locales/en';
import { computeOpponentReportMetrics } from './report-metrics';
import { computeAttackingReportMetrics } from './attacking-metrics';
import { DEFAULT_THRESHOLDS } from './traffic-light';
import { buildReportView, type ViewT } from './report-view';
import { buildReportBooklet, DEFAULT_BOOKLET } from './report-booklet';
import { boardPieceIdsForAttackerViews, isPieceOnBoard, resolveActiveBoardPieceIds, selectedAttackers, setSelectedAttackers, toggleBoardPiece } from './board-pieces';

const t: ViewT = (key, params) => ((en as Record<string, string>)[key] ?? key).replace(/{{(\w+)}}/g, (_, name) => String(params?.[name] ?? name));
/** The same overrides the editor's preview and exports use. */
const previewPlan = (report: OpponentReport, view: ReturnType<typeof buildReportView>, a4 = true) => buildReportBooklet({ ...report, booklet: {
  ...DEFAULT_BOOKLET, ...report.booklet, format: 'custom', base: 'extended', includeBoardExtras: true,
} }, view, t, '', { a4 });

function fixture() {
  const report = createOpponentReport({ id: 'test', title: 'Prep', opponent: { name: 'Rivals' } });
  const view = buildReportView(report, computeOpponentReportMetrics([]), [], DEFAULT_THRESHOLDS, t, DEFAULT_RECEPTION_SYSTEM_BLOCK, computeAttackingReportMetrics([]));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="270" viewBox="0 0 240 270"><rect width="210" height="210"/><text x="10" y="20">native-marker</text></svg>';
  const player = (key: string) => ({ key, jersey: key, name: `Player ${key}` });
  const table = { columns: [], rows: [] };
  view.attackers = Array.from({ length: 8 }, (_, i) => ({ player: player(String(i + 1)), attempts: 50 - i, courtSvg: svg, courtSample: '40 attacks', highlights: table, performance: table, distribution: table, notes: '' }));
  view.serve.servers = view.attackers.map((a) => ({ player: a.player, courtSvg: svg, courtSample: '40 serves', highlights: table, hasDirections: true, textSummary: `${a.player.name} serve text`, serves: 80 }));
  return { report, view };
}
const mentions = (plan: { pages: string[]; staffNotes?: Array<{ body: string }> }, name: string) =>
  plan.pages.join('').includes(name) || (plan.staffNotes ?? []).some((note) => note.body.includes(name));

describe('the preview prints the athletes the coach picked', () => {
  it('attackers', () => {
    const { report, view } = fixture();
    const picked = setSelectedAttackers({ ...report, booklet: { ...DEFAULT_BOOKLET, includeServe: false } }, view, [undefined], ['7', '8']);
    const plan = previewPlan(picked, view);
    expect(mentions(plan, 'Player 7')).toBe(true);
    expect(mentions(plan, 'Player 1')).toBe(false);
  });
  it('servers', () => {
    const { report, view } = fixture();
    const picked: OpponentReport = { ...report, booklet: { ...DEFAULT_BOOKLET, ...report.booklet, includeAttackers: false, serveChartKeys: ['8', '7'] } };
    const plan = previewPlan(picked, view);
    const reserves = plan.staffNotes?.find((note) => note.id === 'serve-reserves')?.body ?? '';
    expect(reserves).toContain('Player 1');
    expect(reserves).not.toContain('Player 8');
    expect(plan.pages.join('').match(/native-marker/g)?.length).toBe(2);
  });
  it('a server ticked off in the list of sheets leaves the serve charts, and comes back when ticked again', () => {
    const { report, view } = fixture();
    const base: OpponentReport = { ...report, booklet: { ...DEFAULT_BOOKLET, ...report.booklet, includeAttackers: false } };
    const markers = (plan: ReturnType<typeof previewPlan>) => plan.pages.join('').match(/native-marker/g)?.length ?? 0;
    expect(markers(previewPlan(base, view))).toBe(6);
    const off = toggleBoardPiece(base, view, 'serve:3');
    expect(isPieceOnBoard(off, view, 'serve:3')).toBe(false);
    expect(markers(previewPlan(off, view))).toBe(5);
    expect(previewPlan(off, view).staffNotes?.find((note) => note.id === 'serve-reserves')?.body).toContain('Player 3');
    const on = toggleBoardPiece(off, view, 'serve:3');
    expect(isPieceOnBoard(on, view, 'serve:3')).toBe(true);
    expect(markers(previewPlan(on, view))).toBe(6);
    // A seventh server, off by default, is added by ticking it.
    expect(isPieceOnBoard(base, view, 'serve:7')).toBe(false);
    expect(isPieceOnBoard(toggleBoardPiece(base, view, 'serve:7'), view, 'serve:7')).toBe(true);
  });
  it('setters', () => {
    const { report, view } = fixture();
    const group = (key: string, touches: number) => ({ ...structuredClone(view.setter.groups[0]), player: { key, jersey: key, name: `Setter ${key}` }, attempts: touches, touches });
    const base = view.setter.groups[0] ?? ({} as never);
    const svg = view.attackers[0].courtSvg;
    const bands = (['positive', 'negative'] as const).map((key) => ({ key, title: key, players: [], summary: 's', courts: Array.from({ length: 6 }, (_, i) => ({ rotation: i + 1, svg, sample: '20 sets', predictability: { text: '50%' } })) }));
    view.setter.groups = [{ ...base, player: { key: 'a', jersey: 'a', name: 'Setter A' }, attempts: 300, touches: 300, bands }, { ...base, player: { key: 'b', jersey: 'b', name: 'Setter B' }, attempts: 100, touches: 100, bands }] as never;
    void group;
    const only = (keys: string[]) => previewPlan({ ...report, booklet: { ...DEFAULT_BOOKLET, ...report.booklet, setterChartKeys: keys } }, view);
    const pagesOf = (plan: ReturnType<typeof previewPlan>, name: string) => plan.pages.filter((page) => page.includes(`${en.opponentReportSheet_setter} · #${name}`)).length;
    expect(pagesOf(only(['b']), 'b')).toBeGreaterThan(0);
    expect(pagesOf(only(['b']), 'a')).toBe(0);
  });
  it('receivers', () => {
    const { report, view } = fixture();
    const table = { columns: ['a'], rows: [[{ text: 'x' }]] };
    view.reception.individual = ['r1', 'r2', 'r3'].map((key) => ({ player: { key, jersey: key, name: `Receiver ${key}` }, table, receptions: 30 })) as never;
    const base = { ...report, booklet: { ...DEFAULT_BOOKLET, ...report.booklet, includeServe: false, includeAttackers: false } };
    const all = previewPlan(toggleBoardPiece(toggleBoardPiece(toggleBoardPiece(base, view, 'receiver:r1'), view, 'receiver:r2'), view, 'receiver:r3'), view);
    expect(mentions(all, 'Receiver r1') && mentions(all, 'Receiver r3')).toBe(true);
    const picked = toggleBoardPiece(toggleBoardPiece(toggleBoardPiece(toggleBoardPiece(base, view, 'receiver:r1'), view, 'receiver:r2'), view, 'receiver:r3'), view, 'receiver:r1');
    const plan = previewPlan(picked, view);
    expect(mentions(plan, 'Receiver r1')).toBe(false);
    expect(mentions(plan, 'Receiver r2')).toBe(true);
  });
  it('text-only attackers', () => {
    const { report, view } = fixture();
    const picked = setSelectedAttackers({ ...report, booklet: { ...DEFAULT_BOOKLET, includeServe: false, textOnlyAttackerKeys: ['7'] } }, view, [undefined], ['7', '8']);
    const plan = previewPlan(picked, view);
    expect(mentions(plan, 'Player 7')).toBe(true);
    expect(mentions(plan, 'Player 1')).toBe(false);
  });
  it('an athlete unticked from the default attackers leaves the preview, and stays out', () => {
    const { report, view } = fixture();
    const base = { ...report, booklet: { ...DEFAULT_BOOKLET, includeServe: false } };
    // The preview prints all eight before any choice, so the picker shows all eight ticked.
    expect(mentions(previewPlan(base, view), 'Player 1')).toBe(true);
    expect(selectedAttackers(base, view, undefined).size).toBe(8);
    const off = setSelectedAttackers(base, view, [undefined], [...selectedAttackers(base, view, undefined)].filter((key) => key !== '1'));
    expect(mentions(previewPlan(off, view), 'Player 1')).toBe(false);
    expect(mentions(previewPlan(off, view), 'Player 2')).toBe(true);
    expect(selectedAttackers(setSelectedAttackers(base, view, [undefined], ['7']), view, undefined).size).toBe(1);
  });
  it('picking athletes removes the cards of athletes the picker does not list (no attacks)', () => {
    const { report, view } = fixture();
    view.attackers[0].attempts = 0;
    const picked = setSelectedAttackers({ ...report, booklet: { ...DEFAULT_BOOKLET, includeServe: false } }, view, [undefined], ['7', '8']);
    expect(resolveActiveBoardPieceIds(picked, view)).not.toContain('attacker:1');
  });
  it('changing the attacker views keeps the athletes the coach picked and does not bring the others back', () => {
    const { report, view } = fixture();
    const picked = setSelectedAttackers({ ...report, booklet: { ...DEFAULT_BOOKLET, includeServe: false } }, view, [undefined], ['7', '8']);
    const ids = boardPieceIdsForAttackerViews(picked, view, ['a', 'b']) ?? [];
    expect(ids.filter((id) => id.startsWith('attacker:')).sort()).toEqual(['attacker:7:a', 'attacker:7:b', 'attacker:8:a', 'attacker:8:b']);
    expect(boardPieceIdsForAttackerViews(report, view, ['a'])).toBeUndefined();
  });
});
