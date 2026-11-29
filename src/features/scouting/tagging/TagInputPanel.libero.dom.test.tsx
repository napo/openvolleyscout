// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchEvent } from '@src/domain/events/types';
import type { StartingLineup } from '@src/domain/lineup/types';
import type { Team } from '@src/domain/roster/types';
import { PlayerRole } from '@src/domain/systems/types';
import { I18nProvider } from '@src/i18n';
import { en } from '@src/i18n/locales/en';
import { buildLiberoTapEventLog, getLiberoTapProposal } from '../live/libero/libero-tap';
import type { PendingTouch } from '../model/datavolley-flow';
import { replayLiveMatchFromEvents } from '../model/replay';
import { TagInputPanel } from './TagInputPanel';

const ROLES = [
  PlayerRole.SETTER, PlayerRole.OUTSIDE_HITTER_1, PlayerRole.MIDDLE_BLOCKER_2,
  PlayerRole.OPPOSITE, PlayerRole.OUTSIDE_HITTER_2, PlayerRole.MIDDLE_BLOCKER_1,
];
// Jersey numbers by lineup position 1..6, then the two liberos.
const JERSEYS = [1, 2, 3, 4, 5, 6];
const LIBERO_JERSEYS = [39, 41];

function team(teamSide: TeamSide): Team {
  const player = (jerseyNumber: number, isLibero = false) => ({
    id: `${teamSide}-${jerseyNumber}`, jerseyNumber, firstName: '', lastName: `N${jerseyNumber}`, shortName: '', playerCode: '', isLibero,
  });
  return {
    id: teamSide, code: teamSide, name: teamSide === 'home' ? 'Home' : 'Away',
    players: [...JERSEYS.map((jersey) => player(jersey)), ...LIBERO_JERSEYS.map((jersey) => player(jersey, true))],
    staff: { headCoach: '', assistantCoach: '' },
  };
}

function startingLineup(teamSide: TeamSide): StartingLineup {
  return {
    teamSide,
    displaySide: teamSide === 'home' ? 'left' : 'right',
    setterPlayerId: `${teamSide}-1`,
    liberoPlayerIds: LIBERO_JERSEYS.map((jersey) => `${teamSide}-${jersey}`),
    // Set by the scout when entering the lineup (as in the report: chosen by mistake).
    liberoAutoMiddleReplacement: true,
    benchPlayerIds: LIBERO_JERSEYS.map((jersey) => `${teamSide}-${jersey}`),
    slots: JERSEYS.map((jersey, index) => ({
      courtPosition: (index + 1) as 1 | 2 | 3 | 4 | 5 | 6,
      playerId: `${teamSide}-${jersey}`,
      tacticalRole: ROLES[index],
    })),
  };
}

function replay(events: MatchEvent[]) {
  const liveMatch = replayLiveMatchFromEvents('match-1', events);
  if (!liveMatch) throw new Error('replay failed');
  return liveMatch;
}

/** The away team serves: the home libero (39) is on court for the middle in position 6 (jersey 6). */
const startSet = () => replay([{
  id: 'set-1', type: 'set_started', setNumber: 1, createdAt: 1,
  homeLineup: startingLineup('home'), awayLineup: startingLineup('away'), servingTeam: 'away',
}]);

const committed = vi.fn<(touches: PendingTouch[]) => void>();

/** The Tag keyboard on the live match, with the exchange recorded as the scouting screen records it. */
function TagKeyboard() {
  const [liveMatch, setLiveMatch] = useState(startSet);
  return (
    <I18nProvider>
      <TagInputPanel
        homeTeam={team('home')}
        awayTeam={team('away')}
        homeLineup={liveMatch.homeActiveLineup}
        awayLineup={liveMatch.awayActiveLineup}
        servingTeam={liveMatch.servingTeam}
        currentRallyTouches={liveMatch.currentRallyTouches}
        leftTeamSide="home"
        rightTeamSide="away"
        recordTeams="home"
        onRecordTeamsChange={() => undefined}
        onCommitTouches={committed}
        onFinalizeRally={() => undefined}
        onUndo={() => undefined}
        canUndo={false}
        onSubstitute={() => false}
        onLiberoReturn={(teamSide, playerId) => {
          const tap = getLiberoTapProposal(liveMatch, teamSide, playerId);
          if (!tap.ok) return false;
          setLiveMatch(replay(buildLiberoTapEventLog(liveMatch, tap.proposal)));
          return true;
        }}
        onAssignJersey={async () => null}
      />
    </I18nProvider>
  );
}

const playerKeys = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.tag-input__player'))
  .filter((button) => !button.classList.contains('tag-input__player--empty'));
const courtKeys = () => playerKeys().filter((button) => button.classList.contains('tag-court__player'));
const jerseyOf = (button: HTMLElement) => Number(within(button).getByText(/^\d+$/).textContent);

describe('Tag keyboard with the libero on court', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('openvolleyscout-language', 'en');
    committed.mockClear();
  });
  afterEach(cleanup);

  it('keeps a key for the middle blocker the libero replaced', () => {
    render(<TagKeyboard />);
    // On the six keys: the libero 39 in place of the middle 6.
    expect(courtKeys().map(jerseyOf).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 39]);
    // Beside them: the second libero and, new, the middle who is out.
    const replaced = screen.getByTitle(en.liberoReplacedSidelineHint);
    expect(jerseyOf(replaced)).toBe(6);
    expect(replaced.textContent).toContain(en.tagOutForLibero);
  });

  it('a tap on that key brings the middle back and makes them the player of the play', async () => {
    const user = userEvent.setup();
    render(<TagKeyboard />);

    await user.click(screen.getByTitle(en.liberoReplacedSidelineHint));

    // The middle is back on the six keys, the libero is beside them again.
    expect(courtKeys().map(jerseyOf).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(screen.queryByTitle(en.liberoReplacedSidelineHint)).toBeNull();
    const middleKey = courtKeys().find((button) => jerseyOf(button) === 6)!;
    expect(middleKey.getAttribute('aria-pressed')).toBe('true');

    // The play goes to the middle (the opponent's serve is added by itself).
    const outcome = Array.from(document.querySelectorAll<HTMLButtonElement>('.tag-flow__outcome')).find((button) => !button.disabled)!;
    await user.click(outcome);
    expect(committed).toHaveBeenCalledTimes(1);
    const touches = committed.mock.calls[0][0];
    expect(touches.some((touch) => touch.teamSide === 'home' && touch.playerId === 'home-6')).toBe(true);
  });
});
