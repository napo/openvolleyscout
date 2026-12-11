// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The match line shown in the top-right corner of the video clips and written in an exported file:
 *
 *   Team A - Team B
 *   26/11/25 Championship
 *   2 - 1 (14 - 12)
 *
 * The second line is the date in the format of the app language; the last one is the sets won by each
 * team and, in brackets, the points of the set at the moment of the action.
 */
export interface MatchCaptionInput {
  homeName: string;
  awayName: string;
  /** Stored date (YYYY-MM-DD, or a date-time); empty when unknown. */
  playedAt?: string;
  competition?: string;
  locale: string;
  setsHome: number;
  setsAway: number;
  pointsHome: number;
  pointsAway: number;
}

/** "2026-11-26" -> "26/11/26" (Italian), in the order and with the separator of the language. */
export function formatCaptionDate(stored: string | undefined, locale: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(stored ?? '');
  if (!match) return '';
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: '2-digit' }).format(date);
}

export function matchCaption(input: MatchCaptionInput): string {
  const teams = `${input.homeName.trim()} - ${input.awayName.trim()}`;
  const dateAndCompetition = [formatCaptionDate(input.playedAt, input.locale), input.competition?.trim() ?? '']
    .filter(Boolean)
    .join(' ');
  const score = `${input.setsHome} - ${input.setsAway} (${input.pointsHome} - ${input.pointsAway})`;
  return [teams, dateAndCompetition, score].filter(Boolean).join('\n');
}

interface ScoredEntry {
  setNumber: number;
  rallyNumber: number;
  homeScore: number;
  awayScore: number;
  rallyWinner?: 'home' | 'away';
}

/**
 * Sets won by each team before every set of the match, from the score the actions carry: the last
 * action of a set, with the point of its rally, is the end of that set.
 */
export function setsWonBeforeEachSet(entries: readonly ScoredEntry[]): Map<number, { home: number; away: number }> {
  const last = new Map<number, ScoredEntry>();
  for (const entry of entries) {
    const current = last.get(entry.setNumber);
    if (!current || entry.rallyNumber >= current.rallyNumber) last.set(entry.setNumber, entry);
  }
  const result = new Map<number, { home: number; away: number }>();
  let home = 0;
  let away = 0;
  for (const setNumber of [...last.keys()].sort((a, b) => a - b)) {
    result.set(setNumber, { home, away });
    const end = last.get(setNumber) as ScoredEntry;
    const endHome = end.homeScore + (end.rallyWinner === 'home' ? 1 : 0);
    const endAway = end.awayScore + (end.rallyWinner === 'away' ? 1 : 0);
    if (endHome > endAway) home += 1;
    else if (endAway > endHome) away += 1;
  }
  return result;
}
