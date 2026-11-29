// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchEvent } from '@src/domain/events/types';
import type { StartingLineup } from '@src/domain/lineup/types';
import { PlayerRole } from '@src/domain/systems/types';
import type { LiveMatchState } from '../../model';
import { getLastConfirmedLineups } from '../../model/next-set';
import { replayLiveMatchFromEvents } from '../../model/replay';
import { getAutomaticLiberoReplacementProposal, getManualLiberoReplacementProposals } from './libero-automation';
import { buildLiberoAutomationEvents, insertBetweenRallies, isLiberoAutomationOn } from './libero-automation-toggle';
import { buildLiberoReplacementMadeEvent } from './libero-events';
import { buildLiberoTapEventLog, getLiberoTapProposal, getSidelinePlayers } from './libero-tap';

const ROLES = [
  PlayerRole.SETTER, PlayerRole.OUTSIDE_HITTER_1, PlayerRole.MIDDLE_BLOCKER_2,
  PlayerRole.OPPOSITE, PlayerRole.OUTSIDE_HITTER_2, PlayerRole.MIDDLE_BLOCKER_1,
];
const NAMES = ['S', 'OH1', 'M2', 'OP', 'OH2', 'M1'];

/** Setter in 1, middles in 3 and 6, two liberos, the automatic change on (as the scout chose at set start). */
function startingLineup(teamSide: TeamSide): StartingLineup {
  return {
    teamSide,
    displaySide: teamSide === 'home' ? 'left' : 'right',
    setterPlayerId: `${teamSide}-S`,
    liberoPlayerIds: [`${teamSide}-L1`, `${teamSide}-L2`],
    liberoAutoMiddleReplacement: true,
    benchPlayerIds: [`${teamSide}-L1`, `${teamSide}-L2`, `${teamSide}-B1`],
    slots: NAMES.map((name, index) => ({
      courtPosition: (index + 1) as 1 | 2 | 3 | 4 | 5 | 6,
      playerId: `${teamSide}-${name}`,
      tacticalRole: ROLES[index],
    })),
  };
}

let nextId = 0;
const id = (prefix: string) => `${prefix}-${nextId += 1}`;

function replay(events: MatchEvent[]): LiveMatchState {
  const liveMatch = replayLiveMatchFromEvents('match-1', events);
  if (!liveMatch) throw new Error('replay failed');
  return liveMatch;
}

/** The set starts with the away team serving: the home libero is on court for M1 (position 6). */
function startSet(): LiveMatchState {
  return replay([{
    id: id('set'), type: 'set_started', setNumber: 1, createdAt: 1,
    homeLineup: startingLineup('home'), awayLineup: startingLineup('away'), servingTeam: 'away',
  }]);
}

/** What the scouting screen does between rallies: the exchanges the app makes by itself. */
function applyAutomaticExchanges(liveMatch: LiveMatchState): LiveMatchState {
  let current = liveMatch;
  for (let step = 0; step < 6; step += 1) {
    const proposal = (['away', 'home'] as TeamSide[])
      .map((teamSide) => getAutomaticLiberoReplacementProposal(current, teamSide))
      .find(Boolean);
    if (!proposal) return current;
    current = replay([...current.eventLog, buildLiberoReplacementMadeEvent(current, proposal)]);
  }
  return current;
}

function playRally(liveMatch: LiveMatchState, winner: TeamSide): LiveMatchState {
  const { currentSetNumber: setNumber, currentRallyNumber: rallyNumber } = liveMatch;
  return applyAutomaticExchanges(replay([
    ...liveMatch.eventLog,
    { id: id('rally'), type: 'rally_started', createdAt: 2 },
    { id: id('point'), type: 'point_awarded', createdAt: 2, setNumber, rallyNumber, teamSide: winner },
    { id: id('end'), type: 'rally_ended', createdAt: 2, setNumber, rallyNumber },
  ]));
}

const home = (liveMatch: LiveMatchState) => liveMatch.homeActiveLineup!;
const positionOf = (liveMatch: LiveMatchState, playerId: string) => (
  home(liveMatch).slots.find((slot) => slot.playerId === playerId)?.courtPosition
);
const liberoOnCourt = (liveMatch: LiveMatchState) => home(liveMatch).personnelState.activeLiberoState?.liberoPlayerId;

/** The scout sends the player out for the libero back on court (tap beside the court, or the events window). */
function returnByHand(liveMatch: LiveMatchState, playerId: string): LiveMatchState {
  const tap = getLiberoTapProposal(liveMatch, 'home', playerId);
  if (!tap.ok) throw new Error(tap.reason);
  return replay(buildLiberoTapEventLog(liveMatch, tap.proposal));
}

describe('libero exchanges by hand', () => {
  it('are offered right after an exchange, with the libero on court and the middle out', () => {
    // The libero came in at the start of the set: no rally was played since.
    const liveMatch = startSet();
    expect(liberoOnCourt(liveMatch)).toBe('home-L1');
    expect(getSidelinePlayers(liveMatch, 'home').map((player) => player.playerId)).toContain('home-M1');

    // It used to answer "No libero change available" until a rally was played.
    const proposals = getManualLiberoReplacementProposals(liveMatch, 'home');
    expect(proposals.map((proposal) => proposal.action)).toEqual(['regular_returns', 'second_libero_enters']);
    expect(proposals[0]).toMatchObject({ playerOutId: 'home-L1', playerInId: 'home-M1' });
  });

  it('are offered again right after the middle came back by hand', () => {
    const back = returnByHand(startSet(), 'home-M1');
    expect(liberoOnCourt(back)).toBeUndefined();
    expect(positionOf(back, 'home-M1')).toBe(6);

    const proposals = getManualLiberoReplacementProposals(back, 'home');
    expect(proposals.length).toBeGreaterThan(0);
    expect(proposals.every((proposal) => proposal.action === 'libero_enters')).toBe(true);
    expect(proposals.map((proposal) => proposal.replacedPlayerId)).toContain('home-M1');
  });

  it('are offered after the app made an exchange by itself in the same pause', () => {
    // Home wins two side-outs: the libero reaches the front row and the app sends M1 back.
    let liveMatch = playRally(startSet(), 'home');
    liveMatch = playRally(liveMatch, 'away');
    liveMatch = playRally(liveMatch, 'home');
    expect(liveMatch.eventLog.at(-1)).toMatchObject({ type: 'libero_replacement_made', action: 'regular_returns', reason: 'front_row_exit' });

    expect(getManualLiberoReplacementProposals(liveMatch, 'home').length).toBeGreaterThan(0);
  });
});

describe('automatic libero change for the middle blockers', () => {
  it('leaves on court a middle the scout sent back by hand, for that turn in the back row', () => {
    let liveMatch = returnByHand(startSet(), 'home-M1');

    // The away team scores: nothing rotates for the home team, M1 is still in position 6.
    liveMatch = playRally(liveMatch, 'away');
    expect(positionOf(liveMatch, 'home-M1')).toBe(6);
    // It used to put the libero in for M1 again after every rally.
    expect(liberoOnCourt(liveMatch)).toBeUndefined();

    // Home side-out: M1 moves to 5, still in the back row and still on court.
    liveMatch = playRally(liveMatch, 'home');
    expect(positionOf(liveMatch, 'home-M1')).toBe(5);
    expect(liberoOnCourt(liveMatch)).toBeUndefined();
  });

  it('goes on by itself once that middle has been through the front row', () => {
    let liveMatch = returnByHand(startSet(), 'home-M1');
    liveMatch = playRally(liveMatch, 'home');
    liveMatch = playRally(liveMatch, 'away');
    liveMatch = playRally(liveMatch, 'home');
    // M1 in the front row; M2 serves in position 1.
    expect(positionOf(liveMatch, 'home-M1')).toBe(4);
    expect(positionOf(liveMatch, 'home-M2')).toBe(1);
    expect(home(liveMatch).personnelState.liberoHeldOutForPlayerId).toBeUndefined();

    // Home loses the serve: M2 stays in the back row and the libero comes in for them.
    liveMatch = playRally(liveMatch, 'away');
    expect(liberoOnCourt(liveMatch)).toBe('home-L1');
    expect(home(liveMatch).personnelState.activeLiberoState?.replacedPlayerId).toBe('home-M2');
  });

  it('can be turned off during the set: the libero goes out and no longer comes in by itself', () => {
    const liveMatch = startSet();
    expect(isLiberoAutomationOn(liveMatch, 'home')).toBe(true);

    const events = buildLiberoAutomationEvents(liveMatch, 'home', false);
    expect(events.map((event) => event.type)).toEqual(['libero_replacement_made', 'dead_ball_event_recorded']);
    let off = replay(insertBetweenRallies(liveMatch, events).eventLog);

    expect(isLiberoAutomationOn(off, 'home')).toBe(false);
    expect(isLiberoAutomationOn(off, 'away')).toBe(true);
    // The six players of the lineup are on court: M1 is back, the liberos are beside the court.
    expect(positionOf(off, 'home-M1')).toBe(6);
    expect(getSidelinePlayers(off, 'home').map((player) => player.kind)).toEqual(['libero', 'libero']);

    for (const winner of ['away', 'home', 'away', 'home', 'away', 'home'] as TeamSide[]) {
      off = playRally(off, winner);
      expect(liberoOnCourt(off)).toBeUndefined();
    }
    // The away team keeps its own choice.
    expect(off.awayActiveLineup!.personnelState.liberoAutoMiddleReplacement).toBe(true);
  });

  it('can be turned on again during the set', () => {
    const liveMatch = startSet();
    const off = replay(insertBetweenRallies(liveMatch, buildLiberoAutomationEvents(liveMatch, 'home', false)).eventLog);
    const afterRally = playRally(off, 'away');
    expect(liberoOnCourt(afterRally)).toBeUndefined();

    const on = applyAutomaticExchanges(
      replay(insertBetweenRallies(afterRally, buildLiberoAutomationEvents(afterRally, 'home', true)).eventLog),
    );
    expect(isLiberoAutomationOn(on, 'home')).toBe(true);
    // M1 was sent back by the app, not by the scout: the libero comes in for them again.
    expect(home(on).personnelState.activeLiberoState?.replacedPlayerId).toBeDefined();
  });

  it('is turned off before the start of the rally when a rally is being played', () => {
    const base = startSet();
    const inRally = replay([...base.eventLog, { id: id('rally'), type: 'rally_started', createdAt: 5 }]);
    const events = buildLiberoAutomationEvents(inRally, 'home', false);
    const { eventLog, insertedAt } = insertBetweenRallies(inRally, events);

    expect(insertedAt).toBe(base.eventLog.length);
    expect(eventLog.at(-1)?.type).toBe('rally_started');
    const off = replay(eventLog);
    expect(off.isRallyActive).toBe(true);
    expect(isLiberoAutomationOn(off, 'home')).toBe(false);
    expect(positionOf(off, 'home-M1')).toBe(6);
  });

  it('starts the next set with the choice made during the set', () => {
    const liveMatch = startSet();
    const off = replay(insertBetweenRallies(liveMatch, buildLiberoAutomationEvents(liveMatch, 'home', false)).eventLog);
    const lineups = getLastConfirmedLineups(off.eventLog, 2)!;
    expect(lineups.homeStartingLineup.liberoAutoMiddleReplacement).toBe(false);
    expect(lineups.awayStartingLineup.liberoAutoMiddleReplacement).toBe(true);
    // The set that was played keeps the lineup it started with.
    const setStart = off.eventLog[0];
    expect(setStart.type === 'set_started' && setStart.homeLineup.liberoAutoMiddleReplacement).toBe(true);
  });

  it('reads back a match saved before these changes (no reason on the exchanges)', () => {
    const liveMatch = startSet();
    const legacyExit = { ...buildLiberoReplacementMadeEvent(liveMatch, getManualLiberoReplacementProposals(liveMatch, 'home')[0]) };
    delete (legacyExit as { reason?: string }).reason;
    const afterExit = replay([...liveMatch.eventLog, legacyExit]);
    expect(positionOf(afterExit, 'home-M1')).toBe(6);
    expect(afterExit.homeActiveLineup!.personnelState.liberoHeldOutForPlayerId).toBeUndefined();
    // With no reason recorded the automatic change behaves as before.
    expect(liberoOnCourt(playRally(afterExit, 'away'))).toBe('home-L1');
  });
});
