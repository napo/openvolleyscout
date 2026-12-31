// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The one role of an athlete over several matches. Each match keeps its own copy of the roster
 * (from the file it was imported from, or from the day it was scouted), so the roles can disagree:
 * the team list wins, as the coach keeps it up to date; without a role there, the role she has in
 * most of the matches.
 */
import type { PlayerRole } from '@src/domain/common/enums';
import type { MatchRosterPlayer } from '@src/domain/match/types';
import type { ArchivedPlayer } from '@src/domain/team/types';
import { mostFrequent } from '@src/components/player-role/player-role';
import { toReportPlayer } from './report-metrics';

/** Roles of the team list, by ReportPlayer.key. */
export type TeamListRoles = ReadonlyMap<string, PlayerRole>;

/** Each athlete under her archive id and, for matches not linked to the archive, under jersey and surname. */
export function teamListRoles(players: readonly ArchivedPlayer[] | null | undefined): TeamListRoles {
  const roles = new Map<string, PlayerRole>();
  for (const player of players ?? []) {
    if (!player.role) continue;
    roles.set(player.id, player.role);
    const unlinkedKey = toReportPlayer({ ...player, archivedPlayerId: undefined } as unknown as MatchRosterPlayer).key;
    if (!roles.has(unlinkedKey)) roles.set(unlinkedKey, player.role);
  }
  return roles;
}

/** ReportPlayer.key -> role. On a tie, the role of the first match of the list. */
export function athleteRoles(rosters: ReadonlyArray<readonly MatchRosterPlayer[]>, teamRoles?: TeamListRoles): Map<string, PlayerRole> {
  const seen = new Map<string, PlayerRole[]>();
  const roles = new Map<string, PlayerRole>();
  for (const entry of rosters.flat()) {
    const { key } = toReportPlayer(entry);
    const fromTeam = teamRoles?.get(key);
    if (fromTeam) roles.set(key, fromTeam);
    if (entry.role) seen.set(key, [...(seen.get(key) ?? []), entry.role]);
  }
  for (const [key, values] of seen) {
    const role = roles.get(key) ?? mostFrequent(values);
    if (role) roles.set(key, role);
  }
  return roles;
}
