// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@src/i18n';
import type { MatchEvent } from '@src/domain/events/types';
import type { Player } from '@src/domain/roster/types';
import type { CourtPosition } from '@src/domain/common/enums';
import type { StartingLineup } from '@src/domain/lineup/types';
import { MatchCodeListPanel } from './MatchCodeListPanel';

const players = (prefix: string, numbers: number[]): Player[] => numbers.map((n) => ({
  id: `${prefix}${n}`, firstName: 'P', lastName: `${n}`, shortName: `P${n}`, playerCode: `P-${n}`,
  jerseyNumber: n, role: 'outside_hitter', isCaptain: false, isLibero: false,
}));
const homePlayers = players('h', [1, 2, 3, 4, 5, 6]);
const awayPlayers = players('a', [11, 12, 13, 14, 15, 16]);
const lineup = (teamSide: 'home' | 'away', list: Player[]): StartingLineup => ({
  teamSide, displaySide: teamSide === 'home' ? 'left' : 'right', setterPlayerId: list[0].id, liberoPlayerIds: [],
  slots: ([1, 2, 3, 4, 5, 6] as CourtPosition[]).map((courtPosition, idx) => ({ courtPosition, playerId: list[idx].id })),
});
const eventLog = [
  { id: 'set1', type: 'set_started', setNumber: 1, servingTeam: 'home', homeLineup: lineup('home', homePlayers), awayLineup: lineup('away', awayPlayers), createdAt: 1 },
  { id: 'rs1', type: 'rally_started', setNumber: 1, rallyNumber: 1, createdAt: 100 },
  { id: 'serve1', type: 'touch_recorded', createdAt: 101, touch: { id: 't1', setNumber: 1, rallyNumber: 1, sequenceNumber: 1, teamSide: 'home', playerId: 'h1', skill: 'serve', evaluation: '#', source: 'explicit', createdAt: 101 } },
  { id: 'pt1', type: 'point_awarded', setNumber: 1, rallyNumber: 1, teamSide: 'home', createdAt: 105 },
  { id: 're1', type: 'rally_ended', setNumber: 1, rallyNumber: 1, createdAt: 106 },
] as MatchEvent[];

describe('MatchCodeListPanel direction court', () => {
  afterEach(() => { cleanup(); window.localStorage.clear(); });

  it('traces a direction on a touch and writes the line and the zones', async () => {
    const onReplaceEvents = vi.fn((_events: MatchEvent[]) => true);
    const user = userEvent.setup();
    render(
      <I18nProvider>
        <MatchCodeListPanel eventLog={eventLog} homePlayers={homePlayers} awayPlayers={awayPlayers} onReplaceEvents={onReplaceEvents} />
      </I18nProvider>,
    );
    const serve = Array.from(document.querySelectorAll<HTMLButtonElement>('.match-code-list-panel__code-btn'))
      .find((button) => /^\*01S/.test(button.textContent ?? ''))!;
    await user.click(serve);
    const open = Array.from(document.querySelectorAll<HTMLButtonElement>('.match-code-list-panel__action-btn'))
      .find((button) => /Direzione|Direction/.test(button.textContent ?? ''))!;
    expect(open).toBeDefined();
    await user.click(open);
    const court = document.querySelector<SVGSVGElement>('.direction-trace__court')!;
    court.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    const press = (clientX: number, clientY: number) => fireEvent(court, new MouseEvent('pointerdown', { clientX, clientY, bubbles: true }));
    press(8, 60);
    press(70, 30);
    await user.click(screen.getByRole('button', { name: /Applica|Apply/ }));
    expect(onReplaceEvents).toHaveBeenCalledTimes(1);
    const touchEvent = onReplaceEvents.mock.calls[0][0].find((event) => event.type === 'touch_recorded') as Extract<MatchEvent, { type: 'touch_recorded' }>;
    expect(touchEvent.touch.ballDirection?.start).toEqual({ x: 8, y: 60 });
    expect(touchEvent.touch.ballDirection?.end).toEqual({ x: 70, y: 30 });
    expect(touchEvent.touch.startZoneCode).toMatch(/^[1-9]$/);
    expect(touchEvent.touch.endZoneCode).toMatch(/^[1-9][A-D]$/);
  });

  it('edits a touch with the guided window: only the boxes of the skill, and the code follows', async () => {
    const onReplaceEvents = vi.fn((_events: MatchEvent[]) => true);
    const user = userEvent.setup();
    render(
      <I18nProvider>
        <MatchCodeListPanel eventLog={eventLog} homePlayers={homePlayers} awayPlayers={awayPlayers} onReplaceEvents={onReplaceEvents} />
      </I18nProvider>,
    );
    const serve = Array.from(document.querySelectorAll<HTMLButtonElement>('.match-code-list-panel__code-btn'))
      .find((button) => /^\*01S/.test(button.textContent ?? ''))!;
    await user.click(serve);
    const open = Array.from(document.querySelectorAll<HTMLButtonElement>('.match-code-list-panel__action-btn'))
      .find((button) => /Maschera|Guided/.test(button.textContent ?? ''))!;
    await user.click(open);
    const dialog = document.querySelector('.guided-code')!;
    // A serve has no blockers or attack subtype box.
    expect(dialog.textContent).not.toMatch(/Muratori|Blockers/);
    const chip = (name: RegExp) => Array.from(dialog.querySelectorAll<HTMLButtonElement>('.guided-code__chips button')).find((button) => name.test(button.textContent ?? ''))!;
    await user.click(chip(/^Q$/));
    await user.click(chip(/^\+/));
    expect(dialog.querySelector('.guided-code__code')!.textContent).toMatch(/^\*01SQ\+/);
    await user.click(screen.getByRole('button', { name: /Applica|Apply/ }));
    const touchEvent = onReplaceEvents.mock.calls[0][0].find((event) => event.type === 'touch_recorded') as Extract<MatchEvent, { type: 'touch_recorded' }>;
    expect(touchEvent.touch).toMatchObject({ skillTypeCode: 'Q', evaluation: '+' });
  });
});
