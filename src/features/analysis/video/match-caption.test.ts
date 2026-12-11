// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { formatCaptionDate, matchCaption, setsWonBeforeEachSet } from './match-caption';

describe('match caption', () => {
  it('writes teams, date and championship, then sets and points', () => {
    expect(matchCaption({
      homeName: 'Marzola', awayName: 'C9', playedAt: '2026-11-26', competition: 'Serie C', locale: 'it',
      setsHome: 2, setsAway: 1, pointsHome: 14, pointsAway: 12,
    })).toBe('Marzola - C9\n26/11/26 Serie C\n2 - 1 (14 - 12)');
  });
  it('follows the language of the app for the date', () => {
    expect(formatCaptionDate('2026-11-26', 'it')).toBe('26/11/26');
    expect(formatCaptionDate('2026-11-26T18:00', 'en-US')).toBe('11/26/26');
    expect(formatCaptionDate(undefined, 'it')).toBe('');
  });
  it('leaves the date line out when there is neither date nor championship', () => {
    expect(matchCaption({ homeName: 'A', awayName: 'B', locale: 'it', setsHome: 0, setsAway: 0, pointsHome: 3, pointsAway: 1 }))
      .toBe('A - B\n0 - 0 (3 - 1)');
  });
  it('counts the sets won before each set from the last action of the sets', () => {
    const entries = [
      { setNumber: 1, rallyNumber: 1, homeScore: 0, awayScore: 0 },
      { setNumber: 1, rallyNumber: 25, homeScore: 24, awayScore: 20, rallyWinner: 'home' as const },
      { setNumber: 2, rallyNumber: 1, homeScore: 0, awayScore: 0 },
      { setNumber: 2, rallyNumber: 30, homeScore: 22, awayScore: 24, rallyWinner: 'away' as const },
      { setNumber: 3, rallyNumber: 1, homeScore: 0, awayScore: 0 },
    ];
    const result = setsWonBeforeEachSet(entries);
    expect(result.get(1)).toEqual({ home: 0, away: 0 });
    expect(result.get(2)).toEqual({ home: 1, away: 0 });
    expect(result.get(3)).toEqual({ home: 1, away: 1 });
  });
});
