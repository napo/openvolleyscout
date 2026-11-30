// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { MatchEvent } from '@src/domain/events/types';
import type { Player } from '@src/domain/roster/types';
import type { CourtPosition } from '@src/domain/common/enums';
import type { StartingLineup } from '@src/domain/lineup/types';
import { createEmptyMatchProject } from '@src/domain/match/factories';
import { exportMatchToDataVolley } from '@src/features/export/datavolley';
import { replayLiveMatchFromEvents } from '@src/features/scouting/model/replay';
import { parseSingleCode } from './code-parser';
import { insertAutomaticCodeInEventLog, renumberRallySequences } from './code-list-mutations';

function makePlayer(id: string, jerseyNumber: number): Player {
  return {
    id,
    firstName: 'Player',
    lastName: `${jerseyNumber}`,
    shortName: `P${jerseyNumber}`,
    playerCode: `P-${jerseyNumber}`,
    jerseyNumber,
    role: jerseyNumber === 1 || jerseyNumber === 11 ? 'setter' : 'outside_hitter',
    isCaptain: false,
    isLibero: false,
  };
}

const homePlayers = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => makePlayer(`h${n}`, n));
const awayPlayers = [11, 12, 13, 14, 15, 16, 17].map((n) => makePlayer(`a${n}`, n));

function lineup(teamSide: 'home' | 'away', players: Player[]): StartingLineup {
  return {
    teamSide,
    displaySide: teamSide === 'home' ? 'left' : 'right',
    setterPlayerId: players[0].id,
    liberoPlayerIds: [],
    slots: ([1, 2, 3, 4, 5, 6] as CourtPosition[]).map((courtPosition, idx) => ({ courtPosition, playerId: players[idx].id })),
  };
}

function rally(rallyNumber: number, extra: MatchEvent[] = []): MatchEvent[] {
  const t = rallyNumber * 100;
  return [
    { id: `rs${rallyNumber}`, type: 'rally_started', setNumber: 1, rallyNumber, createdAt: t } as MatchEvent,
    {
      id: `serve${rallyNumber}`,
      type: 'touch_recorded',
      createdAt: t + 1,
      touch: {
        id: `t${rallyNumber}`, setNumber: 1, rallyNumber, sequenceNumber: 1, teamSide: 'home', playerId: 'h1',
        skill: 'serve', evaluation: '#', source: 'explicit', createdAt: t + 1,
      },
    } as MatchEvent,
    ...extra,
    { id: `pt${rallyNumber}`, type: 'point_awarded', setNumber: 1, rallyNumber, teamSide: 'home', createdAt: t + 5 },
    { id: `re${rallyNumber}`, type: 'rally_ended', setNumber: 1, rallyNumber, createdAt: t + 6 },
  ];
}

function baseLog(rally3Extra: MatchEvent[] = [], beforeRally3: MatchEvent[] = []): MatchEvent[] {
  return [
    {
      id: 'set1', type: 'set_started', setNumber: 1, servingTeam: 'home',
      homeLineup: lineup('home', homePlayers), awayLineup: lineup('away', awayPlayers), createdAt: 1,
    },
    ...rally(1),
    ...rally(2),
    ...beforeRally3,
    ...rally(3, rally3Extra),
  ];
}

function insert(log: MatchEvent[], code: string, targetId: string | null) {
  const targetEventIndex = targetId === null ? null : log.findIndex((e) => e.id === targetId);
  return insertAutomaticCodeInEventLog({
    eventLog: log, targetEventIndex, parsed: parseSingleCode(code), homePlayers, awayPlayers, now: 5000,
  });
}

function homeOnCourt(log: MatchEvent[]) {
  const state = replayLiveMatchFromEvents('p', log);
  return state?.homeActiveLineup?.slots.map((s) => s.playerId) ?? null;
}

describe('insertAutomaticCodeInEventLog', () => {
  it('inserts a substitution before the start of the chosen rally and changes the later lineup', () => {
    const log = baseLog();
    const result = insert(log, '*c02:07', 'serve2');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const rallyStartIndex = log.findIndex((e) => e.id === 'rs2');
    expect(result.insertedAt).toBe(rallyStartIndex);
    const event = result.eventLog[rallyStartIndex];
    expect(event).toMatchObject({
      type: 'substitution_made', setNumber: 1, rallyNumber: 2, teamSide: 'home',
      playerOutId: 'h2', playerInId: 'h7', canReenterOnlyForPlayerId: 'h7', hasReentered: false,
    });
    expect(result.eventLog).toHaveLength(log.length + 1);
    expect(result.warnings).toEqual([]);
    expect(homeOnCourt(result.eventLog)).toEqual(['h1', 'h7', 'h3', 'h4', 'h5', 'h6']);
    // Same result as a substitution made live during that break.
    const liveLog = baseLog([], [{
      id: 'live-sub', type: 'substitution_made', createdAt: 250, setNumber: 1, rallyNumber: 3, teamSide: 'home',
      playerOutId: 'h2', playerInId: 'h7', canReenterOnlyForPlayerId: 'h7', hasReentered: false,
    }]);
    expect(homeOnCourt(result.eventLog)).toEqual(homeOnCourt(liveLog));
    // Touch sequence numbers stay valid.
    expect(renumberRallySequences(result.eventLog)).toEqual(result.eventLog);
  });

  it('records a re-entry like the live flow', () => {
    const first = insert(baseLog(), '*c02:07', 'serve2');
    if (!first.ok) throw new Error('first insert failed');
    const second = insert(first.eventLog, '*c07:02', 'serve3');
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.eventLog[second.insertedAt]).toMatchObject({ canReenterOnlyForPlayerId: 'h7', hasReentered: true });
    expect(homeOnCourt(second.eventLog)).toEqual(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
  });

  it('refuses a player who is not on court, an unknown jersey and a player already on court', () => {
    expect(insert(baseLog(), '*c07:08', 'serve2')).toEqual({ ok: false, error: 'player_not_on_court' });
    expect(insert(baseLog(), '*c02:99', 'serve2')).toEqual({ ok: false, error: 'unknown_player' });
    expect(insert(baseLog(), '*c02:03', 'serve2')).toEqual({ ok: false, error: 'player_already_on_court' });
  });

  it('never checks substitution limits', () => {
    let log = baseLog();
    const codes = ['*c02:07', '*c03:08', '*c07:02'];
    codes.forEach((code, i) => {
      const result = insert(log, code, `serve${(i % 2) + 2}`);
      expect(result.ok).toBe(true);
      if (result.ok) log = result.eventLog;
    });
  });

  it('keeps later events that no longer fit and warns about them', () => {
    const laterSub: MatchEvent = {
      id: 'later-sub', type: 'substitution_made', createdAt: 290, setNumber: 1, rallyNumber: 3, teamSide: 'home',
      playerOutId: 'h2', playerInId: 'h8', canReenterOnlyForPlayerId: 'h8', hasReentered: false,
    };
    const touchByH2: MatchEvent = {
      id: 'touch-h2', type: 'touch_recorded', createdAt: 302,
      touch: {
        id: 'th2', setNumber: 1, rallyNumber: 3, sequenceNumber: 2, teamSide: 'home', playerId: 'h2',
        skill: 'attack', evaluation: '#', source: 'explicit', createdAt: 302,
      },
    } as MatchEvent;
    const log = baseLog([touchByH2], [laterSub]);
    const result = insert(log, '*c02:07', 'serve2');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual([
      { kind: 'later_substitution_conflict', code: '*c02:08' },
      { kind: 'later_touches_off_court', jerseyNumber: 2, count: 1 },
    ]);
    expect(result.eventLog.some((e) => e.id === 'later-sub')).toBe(true);
    expect(result.eventLog.some((e) => e.id === 'touch-h2')).toBe(true);
    // The log still replays: the later substitution is kept and leaves the lineup as it is.
    expect(homeOnCourt(result.eventLog)).toEqual(['h1', 'h7', 'h3', 'h4', 'h5', 'h6']);
  });

  it('exports an inserted substitution like a live one', () => {
    const result = insert(baseLog(), '*c02:07', 'serve2');
    if (!result.ok) throw new Error('insert failed');
    const liveLog = baseLog();
    liveLog.splice(liveLog.findIndex((e) => e.id === 'rs2'), 0, {
      ...result.eventLog[result.insertedAt],
    } as MatchEvent);
    const base = createEmptyMatchProject();
    const project = (events: MatchEvent[]) => ({
      ...base,
      homeTeam: { ...base.homeTeam, id: 'h', name: 'Home', code: 'HOM', players: homePlayers },
      awayTeam: { ...base.awayTeam, id: 'a', name: 'Away', code: 'AWY', players: awayPlayers },
      homeSelection: { ...base.homeSelection, roster: homePlayers.map((p) => ({ ...p, source: 'manual_entry' as const })) },
      awaySelection: { ...base.awaySelection, roster: awayPlayers.map((p) => ({ ...p, source: 'manual_entry' as const })) },
      events,
    });
    const dvw = exportMatchToDataVolley(project(result.eventLog)).text.split('[3SCOUT]')[1];
    expect(dvw).toContain('*c02:07');
    expect(dvw).toBe(exportMatchToDataVolley(project(liveLog)).text.split('[3SCOUT]')[1]);
  });

  it('inserts a timeout between rallies', () => {
    const log = baseLog();
    const result = insert(log, 'aT', 'serve3');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.eventLog[result.insertedAt]).toMatchObject({ type: 'timeout_called', teamSide: 'away', setNumber: 1, rallyNumber: 3 });
    expect(result.eventLog[result.insertedAt + 1].id).toBe('rs3');
    expect(replayLiveMatchFromEvents('p', result.eventLog)?.homeScore).toBe(3);
  });

  it('refuses automatic codes that cannot be inserted', () => {
    expect(insert(baseLog(), '*z3', 'serve2')).toEqual({ ok: false, error: 'unsupported_code' });
    expect(insert(baseLog(), '*p', 'serve2')).toEqual({ ok: false, error: 'unsupported_code' });
    expect(insert(baseLog(), '*c2', 'serve2')).toEqual({ ok: false, error: 'invalid_code' });
  });

  it('still refuses a newest substitution that cannot be applied', () => {
    const log = [...baseLog(), {
      id: 'bad', type: 'substitution_made', createdAt: 900, setNumber: 1, rallyNumber: 4, teamSide: 'home',
      playerOutId: 'h8', playerInId: 'h7',
    } as MatchEvent];
    expect(replayLiveMatchFromEvents('p', log)).toBeNull();
  });
});
