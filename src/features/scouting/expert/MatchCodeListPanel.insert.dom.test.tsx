// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@src/i18n';
import type { MatchEvent } from '@src/domain/events/types';
import type { Player } from '@src/domain/roster/types';
import type { CourtPosition } from '@src/domain/common/enums';
import type { StartingLineup } from '@src/domain/lineup/types';
import { MatchCodeListPanel } from './MatchCodeListPanel';

function makePlayer(id: string, jerseyNumber: number): Player {
  return {
    id, firstName: 'P', lastName: `${jerseyNumber}`, shortName: `P${jerseyNumber}`, playerCode: `P-${jerseyNumber}`,
    jerseyNumber, role: 'outside_hitter', isCaptain: false, isLibero: false,
  };
}

const homePlayers = [1, 2, 3, 4, 5, 6, 7].map((n) => makePlayer(`h${n}`, n));
const awayPlayers = [11, 12, 13, 14, 15, 16].map((n) => makePlayer(`a${n}`, n));

function lineup(teamSide: 'home' | 'away', players: Player[]): StartingLineup {
  return {
    teamSide, displaySide: teamSide === 'home' ? 'left' : 'right', setterPlayerId: players[0].id, liberoPlayerIds: [],
    slots: ([1, 2, 3, 4, 5, 6] as CourtPosition[]).map((courtPosition, idx) => ({ courtPosition, playerId: players[idx].id })),
  };
}

function rally(n: number, server: string): MatchEvent[] {
  return [
    { id: `rs${n}`, type: 'rally_started', setNumber: 1, rallyNumber: n, createdAt: n * 100 } as MatchEvent,
    {
      id: `serve${n}`, type: 'touch_recorded', createdAt: n * 100 + 1,
      touch: { id: `t${n}`, setNumber: 1, rallyNumber: n, sequenceNumber: 1, teamSide: 'home', playerId: server, skill: 'serve', evaluation: '#', source: 'explicit', createdAt: n * 100 + 1 },
    } as MatchEvent,
    { id: `pt${n}`, type: 'point_awarded', setNumber: 1, rallyNumber: n, teamSide: 'home', createdAt: n * 100 + 5 },
    { id: `re${n}`, type: 'rally_ended', setNumber: 1, rallyNumber: n, createdAt: n * 100 + 6 },
  ];
}

const eventLog: MatchEvent[] = [
  {
    id: 'set1', type: 'set_started', setNumber: 1, servingTeam: 'home',
    homeLineup: lineup('home', homePlayers), awayLineup: lineup('away', awayPlayers), createdAt: 1,
  } as MatchEvent,
  ...rally(1, 'h1'),
  ...rally(2, 'h1'),
];

async function openInsertBeforeSecondServe(onReplaceEvents: (events: MatchEvent[]) => boolean) {
  const user = userEvent.setup();
  render(
    <I18nProvider>
      <MatchCodeListPanel eventLog={eventLog} homePlayers={homePlayers} awayPlayers={awayPlayers} onReplaceEvents={onReplaceEvents} />
    </I18nProvider>,
  );
  const serveButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.match-code-list-panel__code-btn'))
    .filter((button) => /^\*01S/.test(button.textContent ?? ''));
  await user.click(serveButtons[1]);
  const insertButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.match-code-list-panel__action-btn'))[0];
  await user.click(insertButton);
  const input = document.querySelector<HTMLInputElement>('.match-code-list-panel__insert-input')!;
  return { user, input };
}

describe('MatchCodeListPanel insert dialog with substitution and timeout codes', () => {
  afterEach(() => { cleanup(); window.localStorage.clear(); });

  it('inserts a substitution as a real event before the rally start', async () => {
    const onReplaceEvents = vi.fn((_events: MatchEvent[]) => true);
    const { user, input } = await openInsertBeforeSecondServe(onReplaceEvents);
    await user.type(input, '*c02:07{Enter}');
    expect(onReplaceEvents).toHaveBeenCalledTimes(1);
    const next = onReplaceEvents.mock.calls[0][0] ;
    const index = next.findIndex((e) => e.type === 'substitution_made');
    expect(next[index]).toMatchObject({ playerOutId: 'h2', playerInId: 'h7', rallyNumber: 2 });
    expect(next[index + 1].id).toBe('rs2');
    expect(document.querySelector('.match-code-list-panel__insert-input')).toBeNull();
  });

  it('explains why a code cannot be inserted and creates nothing', async () => {
    const onReplaceEvents = vi.fn((_events: MatchEvent[]) => true);
    const { user, input } = await openInsertBeforeSecondServe(onReplaceEvents);
    await user.type(input, '*c07:02{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('That player is not on court at this point.');
    await user.clear(input);
    await user.type(input, '*z3{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('This kind of code cannot be inserted here.');
    expect(onReplaceEvents).not.toHaveBeenCalled();
  });

  it('inserts a timeout', async () => {
    const onReplaceEvents = vi.fn((_events: MatchEvent[]) => true);
    const { user, input } = await openInsertBeforeSecondServe(onReplaceEvents);
    await user.type(input, 'aT{Enter}');
    const next = onReplaceEvents.mock.calls[0][0] ;
    expect(next.find((e) => e.type === 'timeout_called')).toMatchObject({ teamSide: 'away', setNumber: 1, rallyNumber: 2 });
  });

  it('inserts a compound code as its touches, in the order typed, before the chosen row', async () => {
    const onReplaceEvents = vi.fn((_events: MatchEvent[]) => true);
    const { user, input } = await openInsertBeforeSecondServe(onReplaceEvents);
    await user.type(input, '*7S+.a13R!{Enter}');
    expect(onReplaceEvents).toHaveBeenCalledTimes(1);
    const next = onReplaceEvents.mock.calls[0][0];
    const serve = next.findIndex((e) => e.type === 'touch_recorded' && e.touch.skill === 'serve' && e.touch.playerId === 'h7');
    expect(serve).toBeGreaterThan(0);
    expect(next[serve + 1]).toMatchObject({ type: 'touch_recorded', touch: { skill: 'receive', teamSide: 'away', playerId: 'a13' } });
    expect(next[serve + 2]).toMatchObject({ type: 'touch_recorded', touch: { skill: 'serve', playerId: 'h1', rallyNumber: 2 } });
  });

  it('deletes the latest point, and a time-out, from the list', async () => {
    const user = userEvent.setup();
    const withTimeout: MatchEvent[] = [
      ...eventLog.slice(0, 5),
      { id: 'to1', type: 'timeout_called', setNumber: 1, rallyNumber: 2, teamSide: 'home', createdAt: 150 } as MatchEvent,
      ...eventLog.slice(5),
    ];
    const onReplaceEvents = vi.fn((_events: MatchEvent[]) => true);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(
      <I18nProvider>
        <MatchCodeListPanel eventLog={withTimeout} homePlayers={homePlayers} awayPlayers={awayPlayers} onReplaceEvents={onReplaceEvents} />
      </I18nProvider>,
    );
    const rowButton = (code: RegExp) => Array.from(document.querySelectorAll<HTMLButtonElement>('.match-code-list-panel__code-btn'))
      .find((button) => code.test(button.textContent ?? ''))!;
    await user.click(rowButton(/^\*T$/));
    const deleteButton = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.match-code-list-panel__action-btn--danger'))[0];
    await user.click(deleteButton());
    await vi.waitFor(() => expect(onReplaceEvents).toHaveBeenCalledTimes(1));
    expect(onReplaceEvents.mock.calls[0][0].some((e) => e.type === 'timeout_called')).toBe(false);
  });
});
