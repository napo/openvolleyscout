// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@src/i18n';
import { DEFAULT_DATAVOLLEY_CODE_TABLES } from '@src/domain/match/code-tables';
import type { MatchStats } from '@src/features/scouting/model/match-stats';
import { clearRememberedState } from '@src/lib/hooks/useRememberedState';
import { ZoneAnalysisPanel } from './ZoneAnalysisPanel';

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
    for (const rotation of ['Z1', 'Z6', 'Z5']) await user.click(within(group).getByRole('button', { name: rotation }));
    expect(titles()).toHaveLength(3);
    await user.click(within(group).getByRole('button', { name: 'Draw together' }));
    expect(titles()).toEqual(['Z1 + Z6 + Z512 attacks']);
    await user.click(within(group).getByRole('button', { name: 'Draw separately' }));
    expect(titles()).toHaveLength(3);
  });

  it('names the rotations Z1..Z6 in English and P1..P6 in Italian', async () => {
    renderPanel();
    expect(within(rotationGroup()).getByRole('button', { name: 'Z1' })).toBeTruthy();
    expect(within(rotationGroup()).queryByRole('button', { name: 'P1' })).toBeNull();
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
