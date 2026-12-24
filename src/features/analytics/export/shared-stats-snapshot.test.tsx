// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@src/i18n';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';
import { createDefaultAdvancedFilters } from '../filters/advanced-filters';
import { buildStatsSnapshot, withShortPlayerIds } from './shared-stats-snapshot';
import { buildSharedTrendsSnapshot } from './shared-trends';
import { buildTrendsSnapshot, createLiveTrendsSource, useTrendsViewStore } from '../trends/trends-data-source';
import { buildMatchTabellinoReport } from '@src/features/scouting/model/match-report';
import { getMatchTeamSnapshot } from '@src/domain/match';
import { getCompletedSetsFromEvents, mergeCompletedSets } from '@src/domain/scouting';
import { decodeSharedStats, encodeSharedStats } from './stats-share-link';
import { SharedStatsViewerPage } from './SharedStatsViewerPage';
import { clearRememberedState } from '@src/lib/hooks/useRememberedState';
import type { ZoneAnalysisChoices } from '../zone-analysis/zone-analysis-choices';

class RO { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;

function demoProject() {
  const bytes = readFileSync('public/samples/demo-melodic-spikers-hollywood-blockers.dvw');
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'd.dvw' });
  return mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'd.dvw' }).project;
}

function demoStats() {
  const bytes = readFileSync('public/samples/demo-melodic-spikers-hollywood-blockers.dvw');
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'd.dvw' });
  return buildProjectMatchStats(mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'd.dvw' }).project);
}

vi.mock('../heatmaps', () => ({ HeatmapWidget: () => <div data-testid="heatmap" /> }));

describe('shared Zone analysis tab', () => {
  afterEach(() => { cleanup(); clearRememberedState(); });

  const choices: ZoneAnalysisChoices = {
    filters: { team: 'away', mode: 'served', grid: 9, phase: 'reception', setNumbers: [1, 2], rotations: [1, 6, 5], splitRotations: false, playerId: 'all', roles: ['outside'], evaluations: ['#', '+', '-'] },
    values: ['total', 'killPct', 'efficiency', 'blocked'],
  };
  const link = (zoneAnalysis?: unknown) => {
    const snapshot = { ...buildStatsSnapshot(demoStats(), { filters: createDefaultAdvancedFilters(), selectedPlayerIds: [], scopeToPlayers: false }), ...(zoneAnalysis === undefined ? {} : { zoneAnalysis: zoneAnalysis as ZoneAnalysisChoices }) };
    return encodeSharedStats({ version: 3, tabId: 'zone-analysis', title: 'Zone analysis', matchLabel: 'A - B', snapshot, expiresAt: Date.UTC(2099, 0, 1), generatedAt: Date.UTC(2026, 10, 29) });
  };
  const open = (payload: string) => render(<I18nProvider><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={[`/stats-viewer/${payload}`]}><Routes>
    <Route path="/stats-viewer/:payload" element={<SharedStatsViewerPage />} />
  </Routes></MemoryRouter></I18nProvider>);
  const courtTitles = () => [...document.querySelectorAll('.zone-analysis__court-title strong')].map((title) => title.textContent);
  const chosenValues = () => [...document.querySelectorAll<HTMLSelectElement>('.zone-analysis__value-select select')].map((select) => select.value);

  it('carries the choices of the sender through the link, and the page opens with them', () => {
    const payload = link(choices);
    const decoded = decodeSharedStats(payload);
    expect(decoded?.version === 3 && decoded.snapshot.zoneAnalysis).toEqual(choices);

    open(payload);
    expect(courtTitles()).toEqual(['P1 + P6 + P5']);
    expect(chosenValues()).toEqual(['total', 'killPct', 'efficiency', 'blocked']);
    const summary = document.querySelector('.zone-analysis__court-filters')!.textContent ?? '';
    for (const word of ['Hollywood Blockers', 'Served attacker', '9 zones', 'After reception', 'Set 1, 2', 'OH', '# + -']) expect(summary, word).toContain(word);
    // The reader can still change the filters: they are all there.
    expect(document.querySelectorAll('.zone-analysis__filters .filter-chips__group').length).toBeGreaterThan(5);
  });

  it('opens a link made before the choices were carried with the defaults of the tab', () => {
    const payload = link();
    const decoded = decodeSharedStats(payload);
    expect(decoded?.version).toBe(3);
    expect(decoded?.version === 3 && 'zoneAnalysis' in decoded.snapshot).toBe(false);
    open(payload);
    expect(courtTitles()).toEqual(['P1', 'P6', 'P5', 'P4', 'P3', 'P2']);
    expect(chosenValues()).toEqual(['total', 'totalPct', 'pointsLost', 'pointsWon']);
  });

  it('ignores choices it cannot read and still opens the link, with the defaults', () => {
    for (const broken of [
      'nonsense',
      { filters: { ...choices.filters, rotations: [1, 99] }, values: choices.values },
      { filters: choices.filters, values: ['total', '<script>', 'kills', 'errors'] },
      { filters: { ...choices.filters, team: { toString: 'away' } }, values: choices.values },
    ]) {
      const payload = link(broken);
      const decoded = decodeSharedStats(payload);
      expect(decoded?.version, JSON.stringify(broken).slice(0, 50)).toBe(3);
      expect(decoded?.version === 3 && 'zoneAnalysis' in decoded.snapshot).toBe(false);
      open(payload);
      expect(courtTitles()).toHaveLength(6);
      cleanup();
    }
  });

  it('adds little to the length of the link', () => {
    const without = link().length;
    const withChoices = link(choices).length;
    expect(withChoices).toBeGreaterThan(without);
    expect(withChoices - without).toBeLessThan(400);
    expect((withChoices - without) / without).toBeLessThan(0.01);
  });
});

describe('shared statistics snapshot', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('ships only the picked athlete and the viewer redraws the real player page', () => {
    const stats = demoStats();
    const player = stats.playerStats.find((p) => p.totalTouches > 20)!;
    const filters = { ...createDefaultAdvancedFilters(), player: player.playerId };
    const snapshot = buildStatsSnapshot(stats, { filters, selectedPlayerIds: [player.playerId], scopeToPlayers: true });
    expect(snapshot.stats.playerStats.map((p) => p.playerId)).toEqual([player.playerId]);
    expect(snapshot.stats.rallyStats.length).toBeLessThan(stats.rallyStats.length);

    const payload = encodeSharedStats({ version: 3, tabId: 'player-performance', title: 'Player', matchLabel: 'A - B', snapshot, expiresAt: Date.UTC(2099, 0, 1) });
    const decoded = decodeSharedStats(payload);
    expect(decoded?.version).toBe(3);
    if (decoded?.version !== 3) return;
    expect(decoded.snapshot.stats!.setStats.flatMap((s) => s.rallies)).toHaveLength(snapshot.stats.rallyStats.length);

    render(<I18nProvider><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={[`/stats-viewer/${payload}`]}><Routes>
      <Route path="/stats-viewer/:payload" element={<SharedStatsViewerPage />} />
    </Routes></MemoryRouter></I18nProvider>);
    expect(document.querySelector('.perf-dashboard__player-block')).toBeTruthy();
    expect(screen.getAllByText(new RegExp(player.playerName)).length).toBeGreaterThan(0);
    expect(document.querySelector('.perf-dashboard__filters input[type="text"], .perf-dashboard__filters [role="combobox"]')).toBeNull();
  });

  it('ships the Match report scoresheet and the viewer draws the same tables', () => {
    const project = demoProject();
    const report = buildMatchTabellinoReport({
      homeTeam: getMatchTeamSnapshot(project, 'home'),
      awayTeam: getMatchTeamSnapshot(project, 'away'),
      metadata: project.metadata,
      scoutingConfig: project.scoutingConfig,
      eventLog: project.events,
      completedSets: mergeCompletedSets(project.scoutingSession?.completedSets, getCompletedSetsFromEvents(project.events)),
      stats: buildProjectMatchStats(project),
      lineupSnapshots: project.scoutingSession?.lineupSnapshots,
    });
    const payload = encodeSharedStats({ version: 3, tabId: 'report', title: 'Match report', matchLabel: 'A - B', snapshot: { report, filters: createDefaultAdvancedFilters(), selectedPlayerIds: [] }, expiresAt: Date.UTC(2099, 0, 1) });
    const decoded = decodeSharedStats(payload);
    expect(decoded?.version === 3 && decoded.snapshot.report).toEqual(report);
    // Half of what it was as plain JSON (about 8,000 characters for this match).
    const shortIds = encodeSharedStats({ version: 3, tabId: 'report', title: 'Match report', matchLabel: 'A - B', snapshot: { report: withShortPlayerIds(report), filters: createDefaultAdvancedFilters(), selectedPlayerIds: [] }, expiresAt: Date.UTC(2099, 0, 1) });
    expect(shortIds.length).toBeLessThan(4600);
    render(<I18nProvider><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={[`/stats-viewer/${payload}`]}><Routes>
      <Route path="/stats-viewer/:payload" element={<SharedStatsViewerPage />} />
    </Routes></MemoryRouter></I18nProvider>);
    expect(document.querySelectorAll('.match-report-table__tabelline table').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(report.homeTeamName).length).toBeGreaterThan(0);
  });

  it('ships Trends results only and the viewer redraws Priorities without any match', () => {
    const project = demoProject();
    const teamRef = { teamName: getMatchTeamSnapshot(project, 'home').name };
    const source = createLiveTrendsSource([project], teamRef);
    const playerId = source.availablePlayers()[0]?.playerId;
    const trends = { ...buildTrendsSnapshot(source, playerId ? [playerId] : []), teamLabel: teamRef.teamName, subTab: 'priorities' as const, seasonAxis: 'attackEfficiency' as const, priorityPlayerIds: playerId ? [playerId] : [] };
    expect(trends.players.length).toBe(playerId ? 1 : 0);
    const payload = encodeSharedStats({ version: 3, tabId: 'trends', title: 'Trends', matchLabel: 'A - B', snapshot: { trends, filters: createDefaultAdvancedFilters(), selectedPlayerIds: [] }, expiresAt: Date.UTC(2099, 0, 1) });
    expect(JSON.stringify(decodeSharedStats(payload))).not.toContain('touch_recorded');
    render(<I18nProvider><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={[`/stats-viewer/${payload}`]}><Routes>
      <Route path="/stats-viewer/:payload" element={<SharedStatsViewerPage />} />
    </Routes></MemoryRouter></I18nProvider>);
    expect(document.querySelector('.priorities-panel')).toBeTruthy();
    expect(screen.getByText(teamRef.teamName)).toBeTruthy();
  });

  it('returns null for experimental Trends sub-tabs so sharing falls back to v2 blocks', () => {
    const project = demoProject();
    const teamName = getMatchTeamSnapshot(project, 'home').name;
    useTrendsViewStore.setState({ subTab: 'competition', teamKey: 'home' });
    const snapshot = buildSharedTrendsSnapshot([{ key: 'home', label: teamName, teamRef: { teamName }, matches: [project] }]);
    expect(snapshot).toBeNull();
    useTrendsViewStore.setState({ subTab: undefined, teamKey: undefined });
  });
});
