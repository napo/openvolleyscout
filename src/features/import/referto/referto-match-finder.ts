// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MatchSummaryRecord } from '@src/infrastructure/repositories';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';

/** Words that say what kind of club it is, not which one: "ASD", "Volley", "Pallavolo"... */
const CLUB_WORDS = new Set([
  'asd', 'ssd', 'srl', 'sd', 'volley', 'volleyball', 'pallavolo', 'pall', 'pol', 'polisportiva',
  'club', 'sport', 'sports', 'team', 'us', 'gs', 'sc', 'ac', 'fc', 'societa', 'sportiva', 'dilettantistica',
]);

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokens(value: string, dropClubWords: boolean): string[] {
  // Initials written with points ("B.T.S.", "A.S.D.") are one word.
  const all: string[] = [];
  let previousWasInitial = false;
  for (const word of normalize(value).split(' ').filter(Boolean)) {
    if (word.length === 1 && previousWasInitial) all[all.length - 1] += word;
    else all.push(word);
    previousWasInitial = word.length === 1;
  }
  const kept = dropClubWords ? all.filter((token) => !CLUB_WORDS.has(token)) : all;
  return kept.length > 0 ? kept : all;
}

function levenshteinRatio(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}

/** How alike two names are, 0 to 1: the same words, one inside the other, or a few letters apart. */
export function nameSimilarity(a: string, b: string): number {
  const tokensA = tokens(a, true);
  const tokensB = tokens(b, true);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const joinedA = tokensA.join('');
  const joinedB = tokensB.join('');
  if (joinedA === joinedB) return 1;
  const common = tokensA.filter((token) => tokensB.includes(token)).length;
  const dice = (2 * common) / (tokensA.length + tokensB.length);
  const inside = Math.min(joinedA.length, joinedB.length) >= 4 && (joinedA.includes(joinedB) || joinedB.includes(joinedA)) ? 0.85 : 0;
  return Math.max(dice, inside, levenshteinRatio(joinedA, joinedB));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 1 the same day, less for a day or a few days apart (a scoresheet date can be off by one), 0.5 when one is unknown. */
export function dateSimilarity(a: string | undefined, b: string | undefined): number {
  const first = Date.parse(String(a ?? '').slice(0, 10));
  const second = Date.parse(String(b ?? '').slice(0, 10));
  if (Number.isNaN(first) || Number.isNaN(second)) return 0.5;
  const days = Math.abs(first - second) / DAY_MS;
  return days < 0.5 ? 1 : days <= 1.5 ? 0.7 : days <= 3.5 ? 0.4 : 0;
}

/** 0.5 when one of the two competitions is not written. */
export function competitionSimilarity(a: string | undefined, b: string | undefined): number {
  if (!a?.trim() || !b?.trim()) return 0.5;
  const tokensA = tokens(a, false);
  const tokensB = tokens(b, false);
  const common = tokensA.filter((token) => tokensB.includes(token)).length;
  return (2 * common) / (tokensA.length + tokensB.length);
}

export interface RefertoMatchCandidate {
  match: MatchSummaryRecord;
  /** 0 to 1: teams count most, then the date, then the competition. */
  score: number;
  teams: number;
  date: number;
  competition: number;
}

/** Teams below this are not the same match, whatever the date says. */
const MIN_TEAMS = 0.55;
const MIN_SCORE = 0.6;

/**
 * The matches of the archive that may be the match of a scoresheet, the likeliest first. The two
 * teams are compared in either order (the scoresheet's "team" is not always the home team).
 */
export function findRefertoMatchCandidates(
  data: Pick<RefertoMatch, 'team' | 'opponent' | 'date' | 'championship'>,
  matches: readonly MatchSummaryRecord[],
): RefertoMatchCandidate[] {
  const candidates: RefertoMatchCandidate[] = [];
  for (const match of matches) {
    const straight = (nameSimilarity(data.team, match.homeTeamName) + nameSimilarity(data.opponent, match.awayTeamName)) / 2;
    const swapped = (nameSimilarity(data.team, match.awayTeamName) + nameSimilarity(data.opponent, match.homeTeamName)) / 2;
    const teams = Math.max(straight, swapped);
    if (teams < MIN_TEAMS) continue;
    const date = dateSimilarity(data.date, match.playedAt);
    const competition = competitionSimilarity(data.championship, match.competition);
    const score = teams * 0.6 + date * 0.3 + competition * 0.1;
    if (score >= MIN_SCORE) candidates.push({ match, score, teams, date, competition });
  }
  return candidates.sort((a, b) => b.score - a.score || b.match.updatedAt - a.match.updatedAt);
}

/** The match to take without asking: same teams, same day (or no date to tell), and only one like it. */
export function isSureRefertoMatch(candidates: readonly RefertoMatchCandidate[]): boolean {
  const [best, second] = candidates;
  return !!best && best.teams >= 0.95 && best.date >= 0.5 && (!second || second.score < MIN_SCORE);
}
