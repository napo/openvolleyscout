// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@src/i18n';
import { DEFAULT_DATAVOLLEY_CODE_TABLES } from '@src/domain/match/code-tables';
import type { MatchStats } from '@src/features/scouting/model/match-stats';
import { clearRememberedState } from '@src/lib/hooks/useRememberedState';
import { createRef, type MutableRefObject } from 'react';
import { StatsCaptureContext } from '@src/features/analytics/export/stats-capture-context';
import { ZoneAnalysisPanel } from './ZoneAnalysisPanel';
import type { ZoneAnalysisChoices } from './zone-analysis-choices';

let n = 0;
const touch = (teamSide: string, skill: string, rallyNumber: number, extra: Record<string, unknown> = {}) => {
  n += 1;
  return { id: `t${n}`, setNumber: 1, rallyNumber, sequenceNumber: n, teamSide, skill, evaluation: '+', createdAt: n, ...extra };
};
// Rotation r gets r attacks, so every rotation has a different total (1..6, 21 in all).
const rallies = [1, 2, 3, 4, 5, 6].flatMap((rotation) => Array.from({ length: rotation }, (_, i) => {
  const rallyNumber = rotation * 10 + i;
  return {
    setNumber: 1, rallyNumber, servingTeam: 'away', pointWinner: 'home', terminalReason: null,
    rotations: { home: rotation, away: 1 },
    touches: [
      touch('away', 'serve', rallyNumber),
      touch('home', 'receive', rallyNumber),
      touch('home', 'attack', rallyNumber, { startZoneCode: '4', playerId: 'oh' }),
    ],
  };
}));

const stats = {
  setStats: [{ setNumber: 1 }],
  playerStats: [{ playerId: 'oh', teamSide: 'home', playerName: 'Rita', jerseyNumber: 3, role: 'outside_hitter' }],
  teamStats: { home: { teamName: 'Home' }, away: { teamName: 'Away' } },
  rallyStats: rallies,
} as unknown as MatchStats;

const renderPanel = () => render(<I18nProvider><ZoneAnalysisPanel stats={stats} codeTables={DEFAULT_DATAVOLLEY_CODE_TABLES} lockedTeam="home" /></I18nProvider>);
const titles = () => [...document.querySelectorAll('.zone-analysis__court-title')].map((el) => el.textContent ?? '');
const rotationGroup = () => screen.getByText('Rotation', { selector: '.filter-chips__group-title' }).closest('.filter-chips__group') as HTMLElement;

describe('ZoneAnalysisPanel rotation courts', () => {
  afterEach(() => { cleanup(); clearRememberedState(); });

  it('by default draws one court per rotation', () => {
    renderPanel();
    expect(titles()).toHaveLength(6);
  });

  it('draw together with no rotation chosen sums all six on one court', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(within(rotationGroup()).getByRole('button', { name: 'Draw together' }));
    expect(titles()).toEqual(['All rotations21 attacks']);
  });

  it('draw together with several rotations sums them on one court titled with the rotations', async () => {
    const user = userEvent.setup();
    renderPanel();
    const group = rotationGroup();
    for (const rotation of ['P1', 'P6', 'P5']) await user.click(within(group).getByRole('button', { name: rotation }));
    expect(titles()).toHaveLength(3);
    await user.click(within(group).getByRole('button', { name: 'Draw together' }));
    expect(titles()).toEqual(['P1 + P6 + P512 attacks']);
    await user.click(within(group).getByRole('button', { name: 'Draw separately' }));
    expect(titles()).toHaveLength(3);
  });

  it('names the rotations P1..P6 in English and in Italian', async () => {
    renderPanel();
    expect(within(rotationGroup()).getByRole('button', { name: 'P1' })).toBeTruthy();
    expect(within(rotationGroup()).queryByRole('button', { name: 'Z1' })).toBeNull();
    cleanup();
    window.localStorage.setItem('openvolleyscout.locale', 'it');
    try {
      renderPanel();
      const italianGroup = (await screen.findByText('Rotazione', { selector: '.filter-chips__group-title' })).closest('.filter-chips__group') as HTMLElement;
      expect(within(italianGroup).getByRole('button', { name: 'P1' })).toBeTruthy();
      expect(within(italianGroup).queryByRole('button', { name: 'Z1' })).toBeNull();
    } finally {
      window.localStorage.removeItem('openvolleyscout.locale');
    }
  });
});

describe('ZoneAnalysisPanel while a file is being made', () => {
  afterEach(() => { cleanup(); clearRememberedState(); });

  const renderFor = (capturing: boolean, choices?: ZoneAnalysisChoices) => render(
    <I18nProvider><StatsCaptureContext.Provider value={capturing}>
      <ZoneAnalysisPanel stats={stats} codeTables={DEFAULT_DATAVOLLEY_CODE_TABLES} lockedTeam="home" initialChoices={choices} />
    </StatsCaptureContext.Provider></I18nProvider>,
  );
  const pooledBackRow: ZoneAnalysisChoices = {
    filters: { team: 'home', mode: 'served', grid: 6, phase: 'reception', setNumbers: [1], rotations: [1, 6, 5], splitRotations: false, playerId: ['oh'], roles: ['outside'], evaluations: ['+'] },
    values: ['total', 'killPct', 'efficiency', 'blocked'],
  };

  it('marks the zone boxes as content, so the files keep them although they are buttons', () => {
    renderFor(false);
    const boxes = [...document.querySelectorAll<HTMLElement>('.zone-analysis__box')];
    expect(boxes).toHaveLength(54);
    expect(boxes.every((box) => box.tagName === 'BUTTON' && box.dataset.exportContent === 'true' && box.dataset.exportFrame === 'true')).toBe(true);
    // The real controls carry no such mark.
    expect(document.querySelectorAll('.zone-analysis__filters [data-export-content], .zone-analysis__values-picker [data-export-content]')).toHaveLength(0);
    expect(document.querySelector('.zone-analysis__court-card')!.hasAttribute('data-export-rows')).toBe(false);
  });

  it('leaves the controls out of the page and keeps the courts, the line of the filters and the legend', async () => {
    const user = userEvent.setup();
    const view = renderFor(false, pooledBackRow);
    // A zone list left open on the page.
    await user.click(document.querySelector<HTMLElement>('.zone-analysis__box:not([disabled])')!);
    expect(document.querySelector('.zone-analysis__list')).toBeTruthy();
    expect(document.querySelector('.zone-analysis__box.is-selected')).toBeTruthy();
    const pageBoxes = [...document.querySelectorAll('.zone-analysis__box')].map((box) => box.textContent);
    const pageSummary = document.querySelector('.zone-analysis__court-filters')!.textContent;

    view.rerender(
      <I18nProvider><StatsCaptureContext.Provider value>
        <ZoneAnalysisPanel stats={stats} codeTables={DEFAULT_DATAVOLLEY_CODE_TABLES} lockedTeam="home" initialChoices={pooledBackRow} />
      </StatsCaptureContext.Provider></I18nProvider>,
    );
    for (const control of ['.zone-analysis__filters', '.zone-analysis__values-picker', 'select', '.zone-analysis__hint', '.zone-analysis__list', '.zone-analysis__box.is-selected', '.filter-chips__chip']) {
      expect(document.querySelector(control), control).toBeNull();
    }
    // Same courts, same boxes, same words.
    expect(titles()).toEqual(['P1 + P6 + P512 attacks']);
    expect([...document.querySelectorAll('.zone-analysis__box')].map((box) => box.textContent)).toEqual(pageBoxes);
    // The page is about one team, named in its heading; the file names it under the court.
    const fileSummary = `Home · ${pageSummary}`;
    expect(document.querySelector('.zone-analysis__court-filters')!.textContent).toBe(fileSummary);
    // Every choice is written under the court; the rotations drawn together are its title.
    for (const word of ['Served attacker', '6 zones', 'After reception', 'Set 1', 'OH', 'Rita', '+']) expect(pageSummary, word).toContain(word);
    expect([...document.querySelectorAll('.zone-analysis__legend-item')].map((item) => item.textContent).slice(0, 4)).toEqual(['Total attacks', 'Kill %', 'Efficiency', 'Blocked']);

    // The spreadsheet gets one row per zone with the same four values.
    const rows = JSON.parse(document.querySelector<HTMLElement>('.zone-analysis__court-card')!.dataset.exportRows!) as string[][];
    expect(rows[0]).toEqual(['P1 + P6 + P5', '12 attacks']);
    expect(rows[1]).toEqual(['Zone', 'Total attacks', 'Kill %', 'Efficiency', 'Blocked', 'Attacker', '']);
    expect(rows.slice(2, 9).map((row) => row[0])).toEqual(['4', '3', '2', '5', '6', '1', 'Setter']);
    const zone4 = document.querySelector('.zone-analysis__box')!;
    expect(rows[2].slice(1, 5)).toEqual([...zone4.querySelectorAll('.zone-analysis__value')].map((value) => value.textContent));
    expect(rows[2][5]).toBe('Rita 12');
    expect(rows[rows.length - 1]).toEqual([fileSummary]);
  });

  it('writes one rotation without the buttons that step to the next one', () => {
    renderFor(true, { ...pooledBackRow, filters: { ...pooledBackRow.filters, rotations: [3], splitRotations: undefined } });
    expect(document.querySelector('.zone-analysis__rotation-bar strong')!.textContent).toBe('P3');
    expect(document.querySelectorAll('.zone-analysis__rotation-bar button')).toHaveLength(0);
    expect(titles()).toEqual(['P33 attacks']);
  });
});

describe('ZoneAnalysisPanel opened from a shared link', () => {
  afterEach(() => { cleanup(); clearRememberedState(); });

  const choices: ZoneAnalysisChoices = {
    filters: { team: 'home', mode: 'classic', grid: 9, phase: 'all', setNumbers: [], rotations: [1, 6, 5], splitRotations: false, playerId: 'all', roles: [], evaluations: [] },
    values: ['blocked', 'totalPct', 'pointsWon', 'efficiency'],
  };
  const renderShared = (initial: ZoneAnalysisChoices | undefined, shareRef?: MutableRefObject<ZoneAnalysisChoices | null>) => render(
    <I18nProvider><ZoneAnalysisPanel stats={stats} codeTables={DEFAULT_DATAVOLLEY_CODE_TABLES} lockedTeam="home" initialChoices={initial} shareRef={shareRef} /></I18nProvider>,
  );
  const chosenValues = () => [...document.querySelectorAll<HTMLSelectElement>('.zone-analysis__value-select select')].map((select) => select.value);

  it('starts from the choices of the sender and can still be changed by hand', async () => {
    const user = userEvent.setup();
    renderShared(choices);
    expect(titles()).toEqual(['P1 + P6 + P512 attacks']);
    expect(chosenValues()).toEqual(['blocked', 'totalPct', 'pointsWon', 'efficiency']);
    expect(within(rotationGroup()).getAllByRole('button', { pressed: true }).map((chip) => chip.textContent)).toEqual(['P1', 'P6', 'P5', 'Draw together']);
    await user.click(within(rotationGroup()).getByRole('button', { name: 'Draw separately' }));
    expect(titles()).toHaveLength(3);
    // "Reset filters" goes back to the defaults of the tab: all six rotations, one court each.
    await user.click(screen.getByRole('button', { name: /Reset filters/ }));
    expect(titles()).toHaveLength(6);
  });

  it('opens with the defaults when the link carries no choices', () => {
    renderShared(undefined);
    expect(titles()).toHaveLength(6);
    expect(chosenValues()).toEqual(['total', 'totalPct', 'pointsLost', 'pointsWon']);
  });

  it('starts another link of the same match from its own choices, not from what was left on the page', async () => {
    const user = userEvent.setup();
    renderShared(choices);
    await user.click(within(rotationGroup()).getByRole('button', { name: 'P4' }));
    expect(titles()).toEqual(['P1 + P6 + P5 + P416 attacks']);
    cleanup();
    renderShared({ ...choices, filters: { ...choices.filters, rotations: [2] } });
    expect(titles()).toEqual(['P22 attacks']);
    cleanup();
    // The same link again: the reader finds the page as they left it.
    renderShared(choices);
    expect(titles()).toEqual(['P1 + P6 + P5 + P416 attacks']);
  });

  it('hands the choices on screen to the page that makes the share link', async () => {
    const user = userEvent.setup();
    const shareRef = createRef<ZoneAnalysisChoices | null>() as MutableRefObject<ZoneAnalysisChoices | null>;
    renderShared(undefined, shareRef);
    expect(shareRef.current).toEqual({ filters: { team: 'home', mode: 'classic', grid: 9, phase: 'all', setNumbers: [], rotations: [], playerId: 'all', roles: [], evaluations: [] }, values: ['total', 'totalPct', 'pointsLost', 'pointsWon'] });
    const group = rotationGroup();
    for (const rotation of ['P1', 'P6', 'P5']) await user.click(within(group).getByRole('button', { name: rotation }));
    await user.click(within(group).getByRole('button', { name: 'Draw together' }));
    await user.selectOptions(document.querySelectorAll<HTMLSelectElement>('.zone-analysis__value-select select')[3], 'efficiency');
    expect(shareRef.current?.filters).toMatchObject({ rotations: [1, 6, 5], splitRotations: false });
    expect(shareRef.current?.values).toEqual(['total', 'totalPct', 'pointsLost', 'efficiency']);
  });
});

