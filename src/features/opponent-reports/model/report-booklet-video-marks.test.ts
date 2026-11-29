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
const QR = /shape-rendering="crispEdges"/g;

function fixture() {
  const report = createOpponentReport({ id: 'marks', title: 'Prep', opponent: { name: 'Rivals' } });
  const view = buildReportView(report, computeOpponentReportMetrics([]), [], DEFAULT_THRESHOLDS, t, DEFAULT_RECEPTION_SYSTEM_BLOCK, computeAttackingReportMetrics([]));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="270" viewBox="0 0 240 270"><rect width="210" height="210"/><text x="10" y="20">native-marker</text></svg>';
  const player = (key: string) => ({ key, jersey: key, name: `Player ${key}` });
  const table = { columns: [], rows: [] };
  view.attackers = Array.from({ length: 4 }, (_, i) => ({ player: player(String(i + 1)), courtSvg: svg, courtSample: '40 attacks', highlights: table, performance: table, distribution: table, notes: '' }));
  view.serve.servers = view.attackers.map((a) => ({ player: a.player, courtSvg: svg, courtSample: '40 serves', highlights: table, hasDirections: true, textSummary: `${a.player.name} · Jump float 80%` }));
  view.setter.groups = [{ player: player('9'), attempts: 200, bands: (['positive', 'negative'] as const).map((key) => ({ key, title: key, players: [], summary: 'P4: 50% (20/40)', courts: Array.from({ length: 6 }, (_, i) => ({ rotation: i + 1, svg, sample: '20 sets', predictability: { text: '50%' } })) })) }];
  const link = (id: string, skill: 'attack' | 'set' | 'serve') => ({ url: `https://example.org/ovs/#/player/${id}`, expiresAt: new Date(2026, 10, 20).getTime(), clips: 3, actions: 3, totalActions: 4, skill });
  return { report, view, link };
}

const videoPages = (pages: string[]) => pages.filter((page) => page.includes(`>${t('bookletVideoTitle')}<`));
/** Number and caption title of every cell of the video pages, in printed order. */
const videoCells = (pages: string[]) => videoPages(pages).flatMap((page) => [...page.matchAll(/data-video-mark="(\d+)"\/><text[^>]*>\d+<\/text><text[^>]*>([^<]*)<\/text>/g)].map((m) => ({ n: Number(m[1]), title: m[2] })));
/** Marks printed on the chart pages (every page but the video pages). */
const chartMarks = (pages: string[]) => pages.filter((page) => !videoPages(pages).includes(page)).flatMap((page) => [...page.matchAll(/data-video-mark="(\d+)"/g)].map((m) => Number(m[1])));

describe('numbered play marks instead of small QR codes on the charts', () => {
  it('prints the number of the video cell on the chart, with no QR code on the chart page', () => {
    const { report, view, link } = fixture();
    view.attackers[1] = { ...view.attackers[1], videoLink: link('a2', 'attack') };
    for (const a4 of [false, true]) {
      const pages = buildReportBooklet(report, view, t, '', { a4, logo: null }).pages;
      const attackerPage = pages.find((page) => page.includes('Player 2<') && page.includes('native-marker'))!;
      expect(attackerPage.match(QR), `a4=${a4}`).toBeNull();
      const [mark] = [...attackerPage.matchAll(/data-video-mark="(\d+)"/g)].map((m) => Number(m[1]));
      expect(mark).toBe(1);
      // The triangle is a shape in the accent colour, the number ordinary text.
      expect(attackerPage).toMatch(/<path d="M[\d.]+ [\d.]+L[\d.]+ [\d.]+L[\d.]+ [\d.]+Z" fill="[^"]+" data-video-mark="1"\/><text[^>]*>1<\/text>/);
      const cells = videoCells(pages);
      expect(cells[mark - 1].n).toBe(1);
      expect(cells[mark - 1].title).toMatch(/Player 2$/);
      expect(videoPages(pages).join('').match(QR)).toHaveLength(1);
    }
  });

  it('keeps the title row of a chart with video as high as one without', () => {
    const { report, view, link } = fixture();
    view.attackers[0] = { ...view.attackers[0], videoLink: link('a1', 'attack') };
    for (const a4 of [false, true]) {
      const page = buildReportBooklet(report, view, t, '', { a4, logo: null }).pages.find((entry) => entry.includes('Player 1<') && entry.includes('native-marker'))!;
      // First row: Player 1 (with video) and Player 2 (without) side by side.
      const courtTops = [...page.matchAll(/<g transform="translate\([\d.]+ ([\d.]+)\) scale\([\d.]+\)"><svg[^>]*><rect width="210" height="210"\/><text x="10" y="20">native-marker/g)].map((m) => Number(m[1]));
      expect(courtTops.length, `a4=${a4}`).toBeGreaterThanOrEqual(2);
      expect(courtTops[0]).toBe(courtTops[1]);
    }
  });

  it('numbers follow the video page, skip charts left off it, and mark a setter piece once', () => {
    const { report, view, link } = fixture();
    report.booklet = { ...report.booklet!, includeServe: false };
    view.attackers = view.attackers.map((a, i) => ({ ...a, videoLink: link(`a${i}`, 'attack') }));
    view.serve.servers = view.serve.servers.map((s, i) => ({ ...s, videoLink: link(`s${i}`, 'serve') }));
    view.setter.groups[0].bands = view.setter.groups[0].bands.map((band) => ({ ...band, videoLink: link(`set-${band.key}`, 'set') }));
    for (const a4 of [false, true]) {
      const pages = buildReportBooklet(report, view, t, '', { a4, logo: null }).pages;
      const cells = videoCells(pages);
      // Serves are not printed, so they are not on the video page either: 4 attackers + 2 setter bands.
      expect(cells.map((cell) => cell.n), `a4=${a4}`).toEqual([1, 2, 3, 4, 5, 6]);
      const marks = chartMarks(pages);
      expect([...marks].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
      // One mark per setter piece (two bands), not one per court.
      const setterPages = pages.filter((page) => page.includes(`>${t('opponentReportSheet_setter')}`) && !videoPages(pages).includes(page));
      expect(setterPages.join('').match(/data-video-mark=/g)).toHaveLength(2);
      for (const cell of cells.filter((entry) => /Player [1-4]$/.test(entry.title))) {
        const page = pages.find((entry) => entry.includes(`data-video-mark="${cell.n}"`) && !videoPages(pages).includes(entry))!;
        expect(page).toContain(`>${cell.title}<`);
      }
    }
    // Attackers left out of the booklet: their cells and marks go, the others are renumbered.
    report.booklet = { ...report.booklet!, includeAttackers: false };
    const pages = buildReportBooklet(report, view, t, '', { logo: null }).pages;
    expect(videoCells(pages).map((cell) => cell.n)).toEqual([1, 2]);
    expect([...chartMarks(pages)].sort()).toEqual([1, 2]);
  });

  it('keeps a numbered cell for a link too long for a QR code, so the chart number stays valid', () => {
    const { report, view, link } = fixture();
    view.attackers[0] = { ...view.attackers[0], videoLink: { ...link('a1', 'attack'), url: `https://example.org/ovs/#/player/${'x'.repeat(3100)}` } };
    view.attackers[1] = { ...view.attackers[1], videoLink: link('a2', 'attack') };
    const pages = buildReportBooklet(report, view, t, '', { a4: true, logo: null }).pages;
    expect(videoCells(pages).map((cell) => [cell.n, cell.title.replace(/^#\d+ /, '')])).toEqual([[1, 'Player 1'], [2, 'Player 2']]);
    expect(videoPages(pages).join('').match(QR)).toHaveLength(1);
    expect([...chartMarks(pages)].sort()).toEqual([1, 2]);
  });
});
