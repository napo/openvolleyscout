// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { VIDEO_COLUMNS, sortVideoEntriesByColumn, type VideoColumnContext } from './video-event-columns';

const column = (id: string) => VIDEO_COLUMNS.find((candidate) => candidate.id === id)!;
const row = (seconds: number | null, playerName: string): VideoColumnContext => ({
  entry: { setNumber: 1, homeScore: 0, awayScore: 0, skill: 'attack', teamSide: 'home' } as never,
  item: undefined, seconds, approximate: false, playerName, teamName: 'A', code: '',
});

describe('video table columns', () => {
  it('sorts by a column in both directions, empty values last, equal values in match order', () => {
    const rows = [row(30, 'Bianchi'), row(null, 'Verdi'), row(10, 'Bianchi'), row(20, '')];
    const byTime = (direction: 'asc' | 'desc') => sortVideoEntriesByColumn(rows, column('time'), direction, (r) => r).map((r) => r.seconds);
    expect(byTime('asc')).toEqual([10, 20, 30, null]);
    expect(byTime('desc')).toEqual([30, 20, 10, null]);
    const byPlayer = sortVideoEntriesByColumn(rows, column('player'), 'asc', (r) => r);
    expect(byPlayer.map((r) => r.playerName)).toEqual(['Bianchi', 'Bianchi', 'Verdi', '']);
    // The two Bianchi keep the order of the match (30 before 10).
    expect(byPlayer.slice(0, 2).map((r) => r.seconds)).toEqual([30, 10]);
  });

  it('has a column for each filter and the time', () => {
    const ids = VIDEO_COLUMNS.map((c) => c.id);
    for (const id of ['time', 'set', 'player', 'skill', 'evaluation', 'phase', 'rotation', 'serveType', 'serveStartZone', 'serveTargetZone', 'attackZone', 'blockers', 'ballType', 'setterCall', 'combination', 'outcome']) {
      expect(ids).toContain(id);
    }
  });
});
