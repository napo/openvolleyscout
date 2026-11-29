// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchEvent } from '@src/domain/events/types';
import { createDefaultScoutingMatchConfig } from '@src/domain/scouting';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import {
  buildLiberoReplacementMadeEvent,
  buildLiberoTapEventLog,
  getAutomaticLiberoReplacementProposal,
  getLiberoTapProposal,
  getSidelinePlayers,
} from '../live/libero';
import { deleteTouchFromEventLog } from '../expert/code-list-mutations';
import type { LiveMatchState } from './index';
import { realignUndoEntries, type LiveUndoEntry } from './live-undo-entry';
import { buildGroupedUndoResult, getGroupedUndoAvailability } from './live-undo-stack';
import { replayLiveMatchFromEvents } from './replay';
import { buildManualCorrectionEventLog, getUndoLastPointAvailability } from './score-corrections';

const ROOT = resolve(__dirname, '../../../..');
const config = createDefaultScoutingMatchConfig('best_of_5');

function liveMatchAfter(rallies: number): LiveMatchState {
  const text = readFileSync(resolve(ROOT, 'public/samples/demo-melodic-spikers-hollywood-blockers.dvw'), 'latin1');
  const project = mapDataVolleyMatchToOvsProject(parseDataVolleyFile(text, {} as never), {}).project;
  let seen = 0;
  const end = project.events.findIndex((event) => event.type === 'rally_ended' && ++seen === rallies);
  return replay(project.metadata.id, project.events.slice(0, end + 1));
}

function replay(projectId: string, events: MatchEvent[]): LiveMatchState {
  const liveMatch = replayLiveMatchFromEvents(projectId, events);
  if (!liveMatch) throw new Error('replay failed');
  return liveMatch;
}

/** One undo with no history of actions, as after reopening the match or correcting a code. */
function undo(liveMatch: LiveMatchState): LiveMatchState {
  const result = buildGroupedUndoResult(liveMatch, []);
  if (!result) throw new Error('nothing to undo');
  return replay(liveMatch.activeProjectId, result.nextEventLog);
}

const types = (liveMatch: LiveMatchState, count: number) => liveMatch.eventLog.slice(-count).map((event) => event.type);

/**
 * The libero comes in by hand for the player in position 5 of the receiving
 * team, the team wins the rally and rotates: the libero is in the front row
 * and the app sends the regular player back by itself.
 */
function withAutomaticLiberoExit(base: LiveMatchState): { liveMatch: LiveMatchState; teamSide: TeamSide } {
  const teamSide: TeamSide = base.servingTeam === 'home' ? 'away' : 'home';
  const lineup = teamSide === 'home' ? base.homeActiveLineup! : base.awayActiveLineup!;
  const libero = getSidelinePlayers(base, teamSide)[0].playerId;
  const target = lineup.slots.find((slot) => slot.courtPosition === 5)!.playerId;
  const entry = getLiberoTapProposal(base, teamSide, libero, target);
  if (!entry.ok) throw new Error(entry.reason);
  const withLibero = replay(base.activeProjectId, buildLiberoTapEventLog(base, entry.proposal));

  const now = Date.now();
  const afterRally = replay(base.activeProjectId, [
    ...withLibero.eventLog,
    { id: 'rally-x', type: 'rally_started', createdAt: now },
    { id: 'point-x', type: 'point_awarded', createdAt: now, setNumber: base.currentSetNumber, rallyNumber: base.currentRallyNumber, teamSide },
    { id: 'end-x', type: 'rally_ended', createdAt: now, setNumber: base.currentSetNumber, rallyNumber: base.currentRallyNumber },
  ]);
  const exit = getAutomaticLiberoReplacementProposal(afterRally, teamSide);
  if (!exit) throw new Error('no automatic exit');
  expect(exit.reason).toBe('front_row_exit');
  return {
    liveMatch: replay(base.activeProjectId, [...afterRally.eventLog, buildLiberoReplacementMadeEvent(afterRally, exit)]),
    teamSide,
  };
}

describe('undo with no history of actions', () => {
  it('takes back the last point, then the touches of its rally one at a time', () => {
    const liveMatch = liveMatchAfter(5);
    expect(getGroupedUndoAvailability(liveMatch, []).canApply).toBe(true);

    const withoutPoint = undo(liveMatch);
    expect(withoutPoint.isRallyActive).toBe(true);
    expect(withoutPoint.homeScore + withoutPoint.awayScore).toBe(liveMatch.homeScore + liveMatch.awayScore - 1);
    const touches = withoutPoint.currentRallyTouches.length;
    expect(touches).toBeGreaterThan(0);

    const withoutLastTouch = undo(withoutPoint);
    expect(withoutLastTouch.currentRallyTouches.length).toBe(touches - 1);
  });

  it('goes on to the rally before once a rally is emptied', () => {
    let liveMatch = liveMatchAfter(5);
    const pointsBefore = liveMatch.homeScore + liveMatch.awayScore;
    // The point, every touch, the start of the rally, then the point before.
    for (let step = 0; step < 40 && liveMatch.homeScore + liveMatch.awayScore > pointsBefore - 2; step += 1) {
      expect(getGroupedUndoAvailability(liveMatch, []).canApply).toBe(true);
      liveMatch = undo(liveMatch);
    }
    expect(liveMatch.homeScore + liveMatch.awayScore).toBe(pointsBefore - 2);
  });

  it('is still there after points were removed by hand (it used to be greyed out)', () => {
    const base = liveMatchAfter(8);
    const side: TeamSide = base.homeScore > 0 ? 'home' : 'away';
    const corrected = replay(base.activeProjectId, buildManualCorrectionEventLog({
      liveMatch: base, config, teamSide: side, correction: 'point_removed',
    })!);
    expect(types(corrected, 1)).toEqual(['manual_correction']);

    expect(getGroupedUndoAvailability(corrected, []).canApply).toBe(true);
    const back = undo(corrected);
    expect(back.eventLog.map((event) => event.id)).toEqual(base.eventLog.map((event) => event.id));
    // And from there the last rally can be taken back as usual.
    expect(undo(back).isRallyActive).toBe(true);
  });

  it('goes past a libero exchange the app made by itself after the rally', () => {
    const base = liveMatchAfter(5);
    const { liveMatch } = withAutomaticLiberoExit(base);
    expect(types(liveMatch, 2)).toEqual(['rally_ended', 'libero_replacement_made']);

    // The undo buttons of the two teams work too (they used to be greyed out).
    expect(getUndoLastPointAvailability(liveMatch).canApply).toBe(true);
    expect(getGroupedUndoAvailability(liveMatch, []).canApply).toBe(true);

    const back = undo(liveMatch);
    // The exchange would be made again at once if it were taken back alone: the point goes with it.
    // (A point with no touches is taken back with the start of its rally.)
    expect(back.eventLog.some((event) => event.id === 'point-x' || event.id === 'rally-x')).toBe(false);
    expect(back.eventLog.length).toBe(liveMatch.eventLog.length - 4);
    // What is left ends with the entry of the libero made by hand before the rally.
    expect(back.eventLog.at(-1)).toMatchObject({ type: 'libero_replacement_made', action: 'libero_enters' });
  });

  it('takes back alone a libero exchange made by hand', () => {
    const base = liveMatchAfter(5);
    const teamSide: TeamSide = base.servingTeam === 'home' ? 'away' : 'home';
    const libero = getSidelinePlayers(base, teamSide)[0].playerId;
    const entry = getLiberoTapProposal(base, teamSide, libero);
    if (!entry.ok) throw new Error(entry.reason);
    const withLibero = replay(base.activeProjectId, buildLiberoTapEventLog(base, entry.proposal));

    const back = undo(withLibero);
    expect(back.eventLog.map((event) => event.id)).toEqual(base.eventLog.map((event) => event.id));
  });

  it('has nothing to take back at the start of a set', () => {
    const base = liveMatchAfter(1);
    const setStart = base.eventLog.findIndex((event) => event.type === 'set_started');
    const atStart = replay(base.activeProjectId, base.eventLog.slice(0, setStart + 1));
    expect(getGroupedUndoAvailability(atStart, []).canApply).toBe(false);
    expect(buildGroupedUndoResult(atStart, [])).toBeNull();
  });
});

describe('history of actions after a correction in the code list', () => {
  const entry = (eventCountBefore: number): LiveUndoEntry => ({
    id: `undo-${eventCountBefore}`, label: 'test', createdAt: 0, actionType: 'touch', eventCountBefore,
  });
  const log = (...ids: string[]) => ids.map((id) => ({ id }));

  it('is kept when a code is edited in place', () => {
    const stack = [entry(1), entry(3)];
    expect(realignUndoEntries(stack, log('a', 'b', 'c', 'd'), log('a', 'b', 'c', 'd'))).toEqual(stack);
  });

  it('follows the events when a code before them is deleted or inserted', () => {
    const stack = [entry(1), entry(3)];
    expect(realignUndoEntries(stack, log('a', 'b', 'c', 'd'), log('b', 'c', 'd')).map((item) => item.eventCountBefore))
      .toEqual([0, 2]);
    expect(realignUndoEntries(stack, log('a', 'b', 'c', 'd'), log('a', 'x', 'b', 'c', 'd')).map((item) => item.eventCountBefore))
      .toEqual([2, 4]);
  });

  it('keeps an action whose first code was deleted, and drops one left with no codes', () => {
    const stack = [entry(1), entry(3)];
    // "b" (first event of the first action) deleted: the action now starts at "c".
    expect(realignUndoEntries(stack, log('a', 'b', 'c', 'd'), log('a', 'c', 'd')).map((item) => item.eventCountBefore))
      .toEqual([1, 2]);
    // "d" (the only event of the last action) deleted: its entry goes.
    expect(realignUndoEntries(stack, log('a', 'b', 'c', 'd'), log('a', 'b', 'c')).map((item) => item.eventCountBefore))
      .toEqual([1]);
  });

  it('lets the last action be undone after a code of an earlier rally was deleted', () => {
    const liveMatch = liveMatchAfter(5);
    const events = liveMatch.eventLog;
    const lastRallyStart = events.map((event) => event.type).lastIndexOf('rally_started');
    const stack = [entry(lastRallyStart)];
    const earlierTouch = events.findIndex((event, index) => event.type === 'touch_recorded'
      && index < lastRallyStart - 3 && events[index - 1]?.type === 'touch_recorded');

    const nextLog = deleteTouchFromEventLog(events, earlierTouch);
    const edited = replay(liveMatch.activeProjectId, nextLog);
    const realigned = realignUndoEntries(stack, events, nextLog);
    expect(realigned.map((item) => item.eventCountBefore)).toEqual([lastRallyStart - 1]);

    const result = buildGroupedUndoResult(edited, realigned)!;
    expect(result.diagnostics.source).toBe('stack');
    // Exactly the last rally is taken back, as the action recorded it.
    expect(result.nextEventLog.map((event) => event.id)).toEqual(nextLog.slice(0, lastRallyStart - 1).map((event) => event.id));
  });
});
