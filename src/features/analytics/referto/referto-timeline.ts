// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchProject } from '@src/domain/match/types';
import type { BallTouch } from '@src/domain/touch/types';
import { buildMatchStats } from '@src/features/scouting/model/match-stats';
import { setStates } from '@src/vendor/referto/rally-state.js';
import type { RefertoSet } from '@src/vendor/referto/parser-api';
import { refertoForTeam } from './referto-analysis';
import { classifyPointEnding, type PointEnding } from './referto-point-endings';
import { reconcileWithReferto } from './referto-reconciliation';

/**
 * The scoresheet and the scouting of a match put on one line: every rally of every set with the
 * scoresheet's rotation, phase and server, what ended it (when the scouting of that set lines up with
 * the scoresheet) and the time-outs and substitutions of the scoresheet placed where they happened.
 * Always seen from `own`, the studied team. The base of the analyses of time-outs, runs and set closings.
 */
export type Team = 'own' | 'other';

export interface TimelineRally {
  /** 1-based number in the set. */
  index: number;
  /** Score after the rally. */
  own: number;
  other: number;
  winner: Team;
  phase: 'BP' | 'CP';
  rotation: number | null;
  /** Rotation of the other team (setter position), null when not known. */
  opponentRotation: number | null;
  serverNumber: number | null;
  servingTeam: Team;
  /** What ended it; null when this set was not scouted or does not line up with the scoresheet. */
  ending: PointEnding | null;
  /** The team that lost the rally by its own serve, reception or attack error (scouted sets only). */
  errorBy: Team | null;
  /** The scouted touches of the rally (empty when not scouted). */
  touches: BallTouch[];
}

export interface TimelineEvent {
  type: 'timeout' | 'substitution';
  team: Team;
  /** Rallies already played when it happened (0 = before the first). */
  after: number;
  score: { own: number; other: number };
  /** Substitution only: the player who comes on and the one who leaves, and whether it is the return of the starter. */
  playerIn?: number;
  playerOut?: number;
  returning?: boolean;
}

export interface SetTimeline {
  setNumber: number;
  scouted: boolean;
  rallies: TimelineRally[];
  events: TimelineEvent[];
}

const ERROR_ENDINGS: readonly PointEnding[] = ['serve_error', 'receive_error', 'attack_error'];

const toNumber = (value: unknown): number | null => {
  const parsed = Number(String(value ?? '').trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

function parsePair(text: unknown): [number, number] | null {
  const match = String(text ?? '').match(/^\s*(\d+)\s*:\s*(\d+)\s*$/);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

/** Rallies already played when the score (written with the requesting team's points first) was reached; -1 if never. */
function placeAfter(rallies: readonly TimelineRally[], team: Team, pair: [number, number]): number {
  const own = team === 'own' ? pair[0] : pair[1];
  const other = team === 'own' ? pair[1] : pair[0];
  if (own === 0 && other === 0) return 0;
  const found = rallies.findIndex((rally) => rally.own === own && rally.other === other);
  return found < 0 ? -1 : found + 1;
}

function placeEvents(set: RefertoSet, rallies: readonly TimelineRally[]): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  const scoreAt = (after: number) => (after === 0 ? { own: 0, other: 0 } : { own: rallies[after - 1].own, other: rallies[after - 1].other });
  const teams = [
    { team: 'own' as const, timeouts: set.timeouts, subs: set.substitutions, starters: set.lineup },
    { team: 'other' as const, timeouts: set.opponentTimeouts, subs: set.opponentSubstitutions, starters: set.opponentLineup },
  ];
  for (const { team, timeouts, subs, starters } of teams) {
    for (const text of timeouts ?? []) {
      const pair = parsePair(text);
      const after = pair ? placeAfter(rallies, team, pair) : -1;
      if (after >= 0) events.push({ type: 'timeout', team, after, score: scoreAt(after) });
    }
    (subs ?? []).forEach((cell, column) => {
      const starter = toNumber(starters?.[column]);
      const substitute = toNumber(cell?.in);
      if (!starter || !substitute) return;
      const enter = parsePair(cell.scoreIn);
      const enterAfter = enter ? placeAfter(rallies, team, enter) : -1;
      if (enterAfter < 0) return;
      events.push({ type: 'substitution', team, after: enterAfter, score: scoreAt(enterAfter), playerIn: substitute, playerOut: starter });
      const leave = parsePair(cell.scoreOut);
      const leaveAfter = leave ? placeAfter(rallies, team, leave) : -1;
      if (leaveAfter >= enterAfter) {
        events.push({ type: 'substitution', team, after: leaveAfter, score: scoreAt(leaveAfter), playerIn: starter, playerOut: substitute, returning: true });
      }
    });
  }
  return events.sort((a, b) => a.after - b.after);
}

/** The timelines of the sets of a match seen from `side`; null when the match has no scoresheet or its teams are not recognized. */
export function buildTimelines(project: MatchProject, side: TeamSide): SetTimeline[] | null {
  const found = refertoForTeam(project, side);
  const reconciliation = reconcileWithReferto(project);
  if (!found || found.issues.some((issue) => issue.code === 'team-not-recognized')) return null;
  const stats = reconciliation
    ? buildMatchStats({ homeTeam: project.homeTeam, awayTeam: project.awayTeam, eventLog: project.events, completedSets: project.scoutingSession?.completedSets })
    : null;
  const opposite: TeamSide = side === 'home' ? 'away' : 'home';
  return found.referto.sets.map((set, setIndex): SetTimeline => {
    const setNumber = setIndex + 1;
    const { states } = setStates(found.referto, setIndex);
    const aligned = reconciliation?.sets[setIndex]?.status === 'consistent';
    const scoutedRallies = aligned && stats
      ? stats.rallyStats.filter((rally) => rally.setNumber === setNumber).sort((a, b) => a.rallyNumber - b.rallyNumber)
      : [];
    const rallies = states.map((state, index): TimelineRally => {
      const touches = scoutedRallies[index]?.touches ?? [];
      const winnerSide: TeamSide = state.winner === 'own' ? side : opposite;
      const ending = scoutedRallies[index] ? classifyPointEnding(touches, winnerSide) : null;
      return {
        index: state.rally,
        own: state.score.own,
        other: state.score.other,
        winner: state.winner,
        phase: state.phase,
        rotation: state.teams.own.P,
        opponentRotation: state.teams.other.P,
        serverNumber: toNumber(state.teams[state.servingTeam].server),
        servingTeam: state.servingTeam,
        ending,
        errorBy: ending && ERROR_ENDINGS.includes(ending) ? (state.winner === 'own' ? 'other' : 'own') : null,
        touches,
      };
    });
    return { setNumber, scouted: aligned, rallies, events: placeEvents(set, rallies) };
  });
}

export const opponentOf = (team: Team): Team => (team === 'own' ? 'other' : 'own');
