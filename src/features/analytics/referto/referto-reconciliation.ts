import type { TeamSide } from '@src/domain/common/enums';
import type { MatchProject } from '@src/domain/match/types';
import { buildMatchStats } from '@src/features/scouting/model/match-stats';
import { setRallies } from '@src/vendor/referto/rallies.js';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import { refertoOwnSide } from './referto-analysis';

/**
 * Scouting against the scoresheet, set by set: who won each rally in the official record and in the
 * scouted match. It only reports; it never corrects either side.
 */
export type SetReconciliationStatus =
  | 'consistent'
  /** The scouting lost a rally the scoresheet has (the scouted set is shorter). */
  | 'missing-in-scouting'
  /** The scouting has a rally the scoresheet does not (the scouted set is longer). */
  | 'extra-in-scouting'
  /** Same number of rallies, but a point went to the other team. */
  | 'different-winner'
  | 'not-scouted';

export interface SetReconciliation {
  setNumber: number;
  status: SetReconciliationStatus;
  official: { home: number; away: number };
  scouted: { home: number; away: number };
  /** First rally (1-based) where the two records part ways, with the score before it, when they differ. */
  firstDifference?: { rally: number; scoreBefore: { home: number; away: number }; official: TeamSide | null; scouted: TeamSide | null };
}

export interface MatchReconciliation {
  sets: SetReconciliation[];
  /** True when every set of the scoresheet is consistent with the scouting. */
  consistent: boolean;
}

const sameRest = (a: readonly TeamSide[], b: readonly TeamSide[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);

function compareWinners(official: readonly TeamSide[], scouted: readonly TeamSide[]): { status: SetReconciliationStatus; index: number } {
  const limit = Math.min(official.length, scouted.length);
  let index = 0;
  while (index < limit && official[index] === scouted[index]) index += 1;
  if (index === official.length && index === scouted.length) return { status: 'consistent', index: -1 };
  // One rally missing or added at `index`: the rest lines up once it is skipped.
  if (sameRest(official.slice(index + 1), scouted.slice(index))) return { status: 'missing-in-scouting', index };
  if (sameRest(official.slice(index), scouted.slice(index + 1))) return { status: 'extra-in-scouting', index };
  if (official.length === scouted.length) return { status: 'different-winner', index };
  return { status: official.length > scouted.length ? 'missing-in-scouting' : 'extra-in-scouting', index };
}

const count = (winners: readonly TeamSide[]): { home: number; away: number } => ({
  home: winners.filter((side) => side === 'home').length,
  away: winners.filter((side) => side === 'away').length,
});

/** Null when the match has no scoresheet or its teams cannot be told apart. */
export function reconcileWithReferto(project: MatchProject): MatchReconciliation | null {
  const referto = project.referto?.data as RefertoMatch | undefined;
  const ownSide = refertoOwnSide(project);
  if (!referto || !ownSide) return null;

  const stats = buildMatchStats({
    homeTeam: project.homeTeam,
    awayTeam: project.awayTeam,
    eventLog: project.events,
    completedSets: project.scoutingSession?.completedSets,
  });
  const toSide = (team: 'own' | 'other'): TeamSide => (team === 'own' ? ownSide : ownSide === 'home' ? 'away' : 'home');

  const sets = referto.sets.map((set, index): SetReconciliation => {
    const setNumber = index + 1;
    const official = setRallies(set).rallies.map((rally) => toSide(rally.winner));
    const scoutedRallies = stats.rallyStats
      .filter((rally) => rally.setNumber === setNumber)
      .sort((a, b) => a.rallyNumber - b.rallyNumber);
    const scouted = scoutedRallies.map((rally) => rally.pointWinner).filter((side): side is TeamSide => side !== null);
    // Points without any touch (a match made from the scoresheet) are not a scouting to check.
    if (scouted.length === 0 || scoutedRallies.every((rally) => rally.touches.length === 0)) {
      return { setNumber, status: 'not-scouted', official: count(official), scouted: { home: 0, away: 0 } };
    }
    const { status, index: at } = compareWinners(official, scouted);
    const before = count(official.slice(0, Math.max(at, 0)));
    return {
      setNumber,
      status,
      official: count(official),
      scouted: count(scouted),
      ...(status === 'consistent' ? {} : {
        firstDifference: { rally: at + 1, scoreBefore: before, official: official[at] ?? null, scouted: scouted[at] ?? null },
      }),
    };
  });

  return { sets, consistent: sets.every((set) => set.status === 'consistent') };
}
