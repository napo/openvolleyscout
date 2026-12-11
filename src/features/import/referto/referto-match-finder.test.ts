// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { MatchSummaryRecord } from '@src/infrastructure/repositories';
import { dateSimilarity, findRefertoMatchCandidates, isSureRefertoMatch, nameSimilarity } from './referto-match-finder';

const match = (id: string, home: string, away: string, playedAt?: string, competition?: string): MatchSummaryRecord => ({
  id, homeTeamName: home, awayTeamName: away, playedAt, competition, updatedAt: 1,
} as MatchSummaryRecord);
const referto = { team: 'MARZOLA BTS', opponent: 'C9 PAPILLON MODA', date: '2026-11-14', championship: 'Serie C Femminile' };

describe('names of clubs that are written differently', () => {
  it('sees through club words, case and accents', () => {
    expect(nameSimilarity('MARZOLA BTS', 'Marzola B.T.S.')).toBeGreaterThan(0.9);
    expect(nameSimilarity('A.S.D. Volley Papillon', 'PAPILLON')).toBeGreaterThanOrEqual(0.85);
    expect(nameSimilarity('Marzola', 'Papillon Moda')).toBeLessThan(0.4);
  });
  it('allows a day or two of difference, not a month', () => {
    expect(dateSimilarity('2026-11-14', '2026-11-14T18:00')).toBe(1);
    expect(dateSimilarity('2026-11-14', '2026-11-15')).toBe(0.7);
    expect(dateSimilarity('2026-11-14', '2026-12-14')).toBe(0);
    expect(dateSimilarity('2026-11-14', undefined)).toBe(0.5);
  });
});

describe('finding the match of a scoresheet in the archive', () => {
  it('takes without asking a match with the same teams on the same day', () => {
    const found = findRefertoMatchCandidates(referto, [match('a', 'MARZOLA BTS', 'C9 PAPILLON MODA', '2026-11-14'), match('b', 'Altro', 'Altra', '2026-11-14')]);
    expect(found.map((c) => c.match.id)).toEqual(['a']);
    expect(isSureRefertoMatch(found)).toBe(true);
  });
  it('proposes, but does not take, similar names or a date a few days off', () => {
    const similar = findRefertoMatchCandidates(referto, [match('a', 'Marzola B.T.S.', 'C9 Papillon', '2026-11-14', 'Serie C Femminile')]);
    expect(similar).toHaveLength(1);
    expect(isSureRefertoMatch(similar)).toBe(false);
    const dateOff = findRefertoMatchCandidates(referto, [match('a', 'MARZOLA BTS', 'C9 PAPILLON MODA', '2026-11-16')]);
    expect(dateOff).toHaveLength(1);
    expect(isSureRefertoMatch(dateOff)).toBe(false);
  });
  it('finds the teams swapped, and nothing when the teams are others', () => {
    expect(findRefertoMatchCandidates(referto, [match('a', 'C9 PAPILLON MODA', 'MARZOLA BTS', '2026-11-14')])).toHaveLength(1);
    expect(findRefertoMatchCandidates(referto, [match('a', 'Trento', 'Bolzano', '2026-11-14')])).toHaveLength(0);
  });
  it('asks when two matches look alike', () => {
    const found = findRefertoMatchCandidates(referto, [match('a', 'MARZOLA BTS', 'C9 PAPILLON MODA', '2026-11-14'), match('b', 'MARZOLA BTS', 'C9 PAPILLON MODA', '2026-11-14')]);
    expect(isSureRefertoMatch(found)).toBe(false);
  });
});
