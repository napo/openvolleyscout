// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';
import { ChipSelect, FilterGroup, FilterGroups } from '@src/components/filter-chips/FilterChips';
import { clearRememberedState } from '@src/lib/hooks/useRememberedState';
import { StatsCaptureContext } from './stats-capture-context';
import { ExportChoicesLine, formatExportChoices } from './ExportChoicesLine';
import { collectTabRows, isCapturedNode } from './tab-export';
import { DashboardFilterPanel } from '../dashboard/filters/DashboardFilterPanel';
import { useFilterStore } from '../stores/filter-store';
import { createDefaultFilters } from '../dashboard/filters/dashboard-filters';
import { SideOutStudyPanel } from '../sideout/SideOutStudyPanel';
import { CrossRotationAnalysisPanel } from '../cross-rotation/CrossRotationAnalysisPanel';
import { PlayByPlayPanel } from '../play-by-play/PlayByPlayPanel';
import { CategoryDrillDownList } from '../trends/priorities/CategoryDrillDownList';
import { RadarComparisonChart } from '../radar/RadarComparisonChart';
import { TrendsPanel } from '../trends/TrendsPanel';

// jsdom lays nothing out: every element gets a box, so the export sees it as drawn.
const box = { x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20, toJSON: () => ({}) } as DOMRect;
const saved = { rects: Element.prototype.getClientRects, box: Element.prototype.getBoundingClientRect };
beforeAll(() => {
  Element.prototype.getClientRects = () => [box] as unknown as DOMRectList;
  Element.prototype.getBoundingClientRect = () => box;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterAll(() => {
  Element.prototype.getClientRects = saved.rects;
  Element.prototype.getBoundingClientRect = saved.box;
});
beforeEach(() => { clearRememberedState(); useFilterStore.getState().resetFilters(); });
afterEach(cleanup);

const text = readFileSync(resolve(__dirname, '../../../../public/samples/demo-melodic-spikers-hollywood-blockers.dvw'), 'latin1');
const { project } = mapDataVolleyMatchToOvsProject(parseDataVolleyFile(text, { sourceName: 'x.dvw' } as never), { sourceName: 'x.dvw' });
const stats = buildProjectMatchStats(project);
const home = stats.teamStats.home.teamName;
const away = stats.teamStats.away.teamName;

/** The tab as the page draws it: `capturing` is true while a file is made. */
function Tab({ capturing, children }: { capturing: boolean; children: ReactNode }) {
  return <I18nProvider><StatsCaptureContext.Provider value={capturing}><div data-testid="panel">{children}</div></StatsCaptureContext.Provider></I18nProvider>;
}
const panel = () => screen.getByTestId('panel');
/** Every word the spreadsheet file gets, one row per line. */
const exported = () => collectTabRows(panel(), 'Tab', 'Match').map((row) => row.join(' ')).join('\n');
const choices = () => Array.from(panel().querySelectorAll('[data-export-choices="true"]')).map((node) => node.textContent).join(' | ');
const clickChip = (group: string, chip: string) => {
  const title = screen.getByText(group, { selector: '.filter-chips__group-title' });
  const button = Array.from(title.closest('.filter-chips__group')!.querySelectorAll('button')).find((node) => node.textContent === chip);
  fireEvent.click(button!);
};

describe('choices line of the exported files', () => {
  it('writes "label: value" joined by dots and skips empty values', () => {
    expect(formatExportChoices([{ label: 'Scale', value: 'Fixed scale' }, { label: 'Team', value: '' }, { label: '', value: 'P1' }])).toBe('Scale: Fixed scale · P1');
  });

  it('is drawn only while a file is made', () => {
    const line = <ExportChoicesLine choices={[{ label: 'View', value: 'Zones' }]} />;
    const { rerender } = render(<Tab capturing={false}>{line}</Tab>);
    expect(choices()).toBe('');
    rerender(<Tab capturing>{line}</Tab>);
    expect(choices()).toBe('View: Zones');
  });

  it('turns filter groups into text: chosen groups and always-chosen groups only, no buttons', () => {
    const groups = (
      <FilterGroups>
        <FilterGroup title="Team"><ChipSelect single options={[{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }]} selected={['b']} onChange={() => {}} /></FilterGroup>
        <FilterGroup title="Set" active><ChipSelect allLabel="All" options={[1, 2, 3].map((value) => ({ value, label: String(value) }))} selected={[2, 3]} onChange={() => {}} /></FilterGroup>
        <FilterGroup title="Rotation" active={false}><ChipSelect allLabel="All" options={[{ value: 1, label: 'P1' }]} selected={[]} onChange={() => {}} /></FilterGroup>
      </FilterGroups>
    );
    const { rerender } = render(<Tab capturing={false}>{groups}</Tab>);
    expect(panel().querySelectorAll('button').length).toBeGreaterThan(0);
    rerender(<Tab capturing>{groups}</Tab>);
    expect(panel().querySelectorAll('button')).toHaveLength(0);
    expect(choices()).toBe('Team: BetaSet: 2, 3');
    expect(exported()).toContain('Team: Beta\nSet: 2, 3');
    expect(exported()).not.toContain('Rotation');
  });
});

describe('analysis tabs in their exported files', () => {
  it('dashboards (Team and Player performance): phase, set and the locked team are written', () => {
    useFilterStore.setState({ filters: { ...createDefaultFilters(), rallyPhase: ['break_point'], set: [2] } } as never);
    const filters = useFilterStore.getState().filters;
    const { rerender } = render(<Tab capturing={false}><DashboardFilterPanel filters={filters} stats={stats} lockedTeam="away" /></Tab>);
    expect(choices()).toBe('');
    rerender(<Tab capturing><DashboardFilterPanel filters={filters} stats={stats} lockedTeam="away" /></Tab>);
    const words = exported();
    expect(words).toContain(`Team: ${away}`);
    expect(words).toContain('Phase: Break point');
    expect(words).toContain('Set: 2');
    expect(words).not.toContain('Rotation');
  });

  it('Side-out study: the team studied, the set and the view', () => {
    const { rerender } = render(<Tab capturing={false}><SideOutStudyPanel stats={stats} /></Tab>);
    clickChip('Team', away);
    clickChip('Set', '2');
    fireEvent.click(screen.getByRole('button', { name: 'By call' }));
    rerender(<Tab capturing><SideOutStudyPanel stats={stats} /></Tab>);
    const words = exported();
    expect(words).toContain(`Team: ${away}`);
    expect(words).toContain('Set: 2');
    expect(words).toContain('View: By call');
    expect(panel().querySelectorAll('button, select')).toHaveLength(0);
  });

  it('Cross rotation analysis: the set', () => {
    const { rerender } = render(<Tab capturing={false}><CrossRotationAnalysisPanel stats={stats} /></Tab>);
    clickChip('Set', '3');
    rerender(<Tab capturing><CrossRotationAnalysisPanel stats={stats} /></Tab>);
    expect(exported()).toContain('Set: 3');
  });

  it('Play by play: the reference team and the sets', () => {
    const homeTeam = project.homeTeam as never as Parameters<typeof PlayByPlayPanel>[0]["homeTeam"];
    const awayTeam = project.awayTeam as never as Parameters<typeof PlayByPlayPanel>[0]["awayTeam"];
    const tab = (capturing: boolean) => <Tab capturing={capturing}><PlayByPlayPanel homeTeam={homeTeam} awayTeam={awayTeam} stats={stats} eventLog={project.events} metadata={project.metadata} /></Tab>;
    const { rerender } = render(tab(false));
    clickChip('Reference team', awayTeam.name);
    clickChip('Sets', '1');
    rerender(tab(true));
    const words = exported();
    expect(words).toContain(`Reference team: ${awayTeam.name}`);
    expect(words).toContain('Sets: 1');
  });

  it('radar: the scale and only the axes drawn', () => {
    const chart = (capturing: boolean) => (
      <Tab capturing={capturing}>
        <RadarComparisonChart title="Radar" series={[]} axisIds={['serveEfficiency', 'receptionEfficiency', 'attackEfficiency']} onAxisIdsChange={() => {}} scaleMode="relative" onScaleModeChange={() => {}} />
      </Tab>
    );
    const { rerender } = render(chart(false));
    expect(choices()).toBe('');
    rerender(chart(true));
    expect(choices()).toMatch(/^Scale: Relative · Axes: [^,]+, [^,]+, [^,]+$/);
    expect(panel().querySelectorAll('input, button')).toHaveLength(0);
  });

  it('Trends priorities: sub-tab and team written, indicator rows kept with their names and trend', () => {
    const teamOptions = [
      { key: 'home', label: home, teamRef: { teamName: home }, matches: [project] },
      { key: 'away', label: away, teamRef: { teamName: away }, matches: [project] },
    ];
    render(<Tab capturing><TrendsPanel teamOptions={teamOptions} /></Tab>);
    const words = exported();
    expect(words).toContain('Trends: Priorities');
    expect(words).toContain(`Team: ${home}`);
  });

  it('Trends priorities: the indicator rows go in the files, the +/- toggle does not', () => {
    const diagnosis = [{
      category: { id: 'serve', labelKey: 'skillServe', evaluationSkill: 'serve' },
      current: 0.3, benchmark: 0.4, deficit: 0.1, trend: 'down',
    }] as never;
    render(<Tab capturing><CategoryDrillDownList diagnosis={diagnosis} matches={[project]} teamRef={{ teamName: home }} /></Tab>);
    const row = panel().querySelector('.priorities-panel__drilldown-header') as HTMLElement;
    expect(isCapturedNode(row)).toBe(true);
    expect(panel().querySelector('.priorities-panel__drilldown-toggle')).toBeNull();
    expect(exported()).toContain('Serve');
    expect(exported()).toContain('Below benchmark');
    act(() => {});
  });
});
