// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Experimental, Italy only: a match started from (or carrying) a FIPAV scoresheet already knows, for every
 * set, who starts in each position, who serves first and which substitutions happen at which score.
 * This module turns that into the starting lineups of the set and the list of substitutions to apply
 * when the live score reaches the scoresheet score. Pure functions, no React.
 */
import type { TeamSide } from '@src/domain/common/enums';
import type { StartingLineup } from '@src/domain/lineup/types';
import type { MatchProject } from '@src/domain/match/types';
import type { Team } from '@src/domain/roster/types';
import { PlayerRole } from '@src/domain/systems';
import { refertoOwnSide } from '@src/features/analytics/referto/referto-analysis';
import { setRallies } from '@src/vendor/referto/rallies.js';
import type { RefertoMatch, RefertoSet } from '@src/vendor/referto/parser-api';
import {
  COURT_POSITIONS,
  REQUIRED_TACTICAL_ROLES,
  assignTacticalRole,
  buildStartingLineup,
  createEmptySetStartSetupState,
  syncTeamSetSetupLiberos,
  type TeamSetSetupState,
} from './set-start';
import { isUnscoutedTeam } from './unscouted-team';

/** A substitution of the scoresheet: it happens when `teamPoints`-`otherPoints` is on the scoreboard. */
export interface RefertoPlannedChange {
  teamSide: TeamSide;
  outJersey: number;
  inJersey: number;
  teamPoints: number;
  otherPoints: number;
}

/** A time-out of the scoresheet: called by `teamSide` at `teamPoints`-`otherPoints`; `order` = nth of that team in the set. */
export interface RefertoPlannedTimeout {
  teamSide: TeamSide;
  teamPoints: number;
  otherPoints: number;
  order: number;
}

export interface RefertoSetPlan {
  /** Final score of the set on the scoresheet, by side. */
  finalScore: { home: number; away: number };
  /** Every score ("home-away") the scoresheet went through in the set, 0-0 included. */
  reachedScores: ReadonlySet<string>;
  timeouts: RefertoPlannedTimeout[];
  servingTeam: TeamSide;
  home: StartingLineup;
  away: StartingLineup;
  changes: RefertoPlannedChange[];
}

const jersey = (value: unknown): number | null => {
  const text = String(value ?? '').trim();
  return /^\d+$/.test(text) ? Number(text) : null;
};

const parsePair = (text: unknown): [number, number] | null => {
  const match = String(text ?? '').match(/^\s*(\d+)\s*:\s*(\d+)\s*$/);
  return match ? [Number(match[1]), Number(match[2])] : null;
};

/** The scoresheet set `setNumber` seen from the match, or null when the match has none or it is unusable. */
function resolveSet(project: MatchProject, setNumber: number): { set: RefertoSet; ownSide: TeamSide } | null {
  const data = project.referto?.data as RefertoMatch | undefined;
  const ownSide = refertoOwnSide(project);
  if (!data || !ownSide) return null;
  const set = data.sets.find((entry) => entry.number === setNumber) ?? data.sets[setNumber - 1];
  return set ? { set, ownSide } : null;
}

/** True when the scoresheet has this set (so its lineups need not be asked). */
export function hasRefertoSet(project: MatchProject | null | undefined, setNumber: number): boolean {
  return Boolean(project && resolveSet(project, setNumber));
}

function teamLineup(
  team: Team,
  starters: ReadonlyArray<number | null>,
  base: TeamSetSetupState,
  roleSequence: readonly PlayerRole[],
  fallbackSetterId: string | undefined,
  markedSetters: ReadonlySet<number>,
): TeamSetSetupState | null {
  let state: TeamSetSetupState = { ...base, slots: { ...base.slots } };
  const used = new Set<string>();
  for (let index = 0; index < COURT_POSITIONS.length; index += 1) {
    const number = starters[index];
    if (number === null || number === undefined) return null;
    const player = team.players.find((entry) => entry.jerseyNumber === number && !used.has(entry.id));
    if (!player) return null;
    state.slots[COURT_POSITIONS[index]] = player.id;
    used.add(player.id);
  }
  const setterPosition = COURT_POSITIONS.find((position) => {
    const player = team.players.find((entry) => entry.id === state.slots[position]);
    return (player?.role as string | undefined) === 'setter' || (player !== undefined && markedSetters.has(player.jerseyNumber));
  }) ?? COURT_POSITIONS.find((position) => fallbackSetterId && state.slots[position] === fallbackSetterId);
  if (setterPosition) state = assignTacticalRole(state, setterPosition, PlayerRole.SETTER, roleSequence);
  const liberos = team.players.filter((player) => player.isLibero && !used.has(player.id)).map((player) => player.id).slice(0, 2);
  return syncTeamSetSetupLiberos(team, { ...state, liberoPlayerIds: liberos });
}

function plannedChanges(set: RefertoSet, referto: 'own' | 'other', teamSide: TeamSide): RefertoPlannedChange[] {
  const lineup = (referto === 'own' ? set.lineup : set.opponentLineup) ?? [];
  const cells = (referto === 'own' ? set.substitutions : set.opponentSubstitutions) ?? [];
  const changes: RefertoPlannedChange[] = [];
  for (let column = 0; column < COURT_POSITIONS.length; column += 1) {
    const starter = jersey(lineup[column]);
    const cell = cells[column];
    const substitute = jersey(cell?.in);
    const entry = parsePair(cell?.scoreIn);
    if (starter === null || substitute === null || !entry) continue;
    changes.push({ teamSide, outJersey: starter, inJersey: substitute, teamPoints: entry[0], otherPoints: entry[1] });
    const exit = parsePair(cell?.scoreOut);
    if (exit) changes.push({ teamSide, outJersey: substitute, inJersey: starter, teamPoints: exit[0], otherPoints: exit[1] });
  }
  return changes;
}

/**
 * The plan of set `setNumber` from the scoresheet of the match, or null when the scoresheet cannot give
 * the six starters of a team that is scouted by player (the normal lineup step then asks for it).
 * `reference` carries the court sides and the setters of the previous set, when there is one.
 */
export function buildRefertoSetPlan(
  project: MatchProject,
  setNumber: number,
  homeTeam: Team,
  awayTeam: Team,
  roleSequences: Partial<Record<TeamSide, readonly PlayerRole[]>>,
  reference?: { homeStartingLineup: StartingLineup; awayStartingLineup: StartingLineup } | null,
): RefertoSetPlan | null {
  const found = resolveSet(project, setNumber);
  if (!found) return null;
  const { set, ownSide } = found;
  const data = project.referto?.data as RefertoMatch;
  const otherSide: TeamSide = ownSide === 'home' ? 'away' : 'home';
  const rallies = setRallies(set);
  const servingTeam: TeamSide = rallies.servesFirst === 'own' ? ownSide : otherSide;

  const empty = createEmptySetStartSetupState();
  const built = {} as Record<TeamSide, StartingLineup>;
  const changes: RefertoPlannedChange[] = [];
  for (const side of [ownSide, otherSide] as const) {
    const team = side === 'home' ? homeTeam : awayTeam;
    const referto = side === ownSide ? 'own' : 'other';
    const previous = side === 'home' ? reference?.homeStartingLineup : reference?.awayStartingLineup;
    const base = side === 'home' ? empty.home : empty.away;
    const state: TeamSetSetupState = { ...base, displaySide: previous?.displaySide ?? base.displaySide };
    if (isUnscoutedTeam(team)) {
      built[side] = buildStartingLineup(side, state, team);
      continue;
    }
    const roster = ((referto === 'own' ? data.roster : data.opponentRoster) ?? []) as Array<{ number: number; isSetter?: boolean; setterRole?: string }>;
    const markedSetters = new Set(roster.filter((entry) => entry.isSetter || entry.setterRole === 'P1' || entry.setterRole === 'P2').map((entry) => Number(entry.number)));
    const starters = ((referto === 'own' ? set.lineup : set.opponentLineup) ?? []).map(jersey);
    const lineup = teamLineup(team, starters, state, roleSequences[side] ?? REQUIRED_TACTICAL_ROLES, previous?.setterPlayerId, markedSetters);
    if (!lineup) return null;
    built[side] = buildStartingLineup(side, lineup, team);
    changes.push(...plannedChanges(set, referto, side));
  }
  const timeouts: RefertoPlannedTimeout[] = [];
  for (const side of [ownSide, otherSide] as const) {
    const cells = (side === ownSide ? set.timeouts : set.opponentTimeouts) ?? [];
    let order = 0;
    for (const cell of cells) {
      const pair = parsePair(cell);
      if (!pair) continue;
      timeouts.push({ teamSide: side, teamPoints: pair[0], otherPoints: pair[1], order });
      order += 1;
    }
  }
  const reachedScores = new Set<string>(['0-0']);
  for (const rally of rallies.rallies as Array<{ own: number; other: number }>) {
    reachedScores.add(ownSide === 'home' ? `${rally.own}-${rally.other}` : `${rally.other}-${rally.own}`);
  }
  const finalScore = ownSide === 'home' ? { home: set.scoreOwn, away: set.scoreOther } : { home: set.scoreOther, away: set.scoreOwn };
  return { servingTeam, home: built.home, away: built.away, changes, timeouts, finalScore, reachedScores };
}

/**
 * The changes of the plan that are due at this score for `teamSide` and not yet on court: the player to
 * leave is on court, the player to enter is not. `onCourtJerseys` are the jerseys of that team on court.
 */
export function dueRefertoChanges(
  changes: readonly RefertoPlannedChange[],
  teamSide: TeamSide,
  teamPoints: number,
  otherPoints: number,
  onCourtJerseys: ReadonlySet<number>,
): RefertoPlannedChange[] {
  return changes.filter((change) => (
    change.teamSide === teamSide
    && change.teamPoints === teamPoints
    && change.otherPoints === otherPoints
    && onCourtJerseys.has(change.outJersey)
    && !onCourtJerseys.has(change.inJersey)
  ));
}

/** The time-out due at this score for `teamSide` that is not yet recorded (`recorded` = time-outs of the team so far in the set). */
export function dueRefertoTimeout(
  timeouts: readonly RefertoPlannedTimeout[],
  teamSide: TeamSide,
  teamPoints: number,
  otherPoints: number,
  recorded: number,
): RefertoPlannedTimeout | undefined {
  return timeouts.find((timeout) => (
    timeout.teamSide === teamSide
    && timeout.teamPoints === teamPoints
    && timeout.otherPoints === otherPoints
    && timeout.order === recorded
  ));
}
