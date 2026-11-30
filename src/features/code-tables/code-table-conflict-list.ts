// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The conflict list of Settings > Code tables: for each team, the codes on which the table of one
 * of its .dvw files disagrees with the team's table, and what deciding one of them saves.
 *
 * Nothing changes until the user decides. A conflict settled by keeping the team's entry would be
 * found again on the next look (the file still says otherwise), so settled conflicts are
 * remembered on this device by team, file table and conflict.
 */

import {
  checkMatchCodeTables,
  codeTablesFingerprint,
  createTeamCodeTableFromMatch,
  readTeamCodeTable,
  resolveTeamCodeTableUpdate,
  type CodeTableConflict,
  type CodeTableDecision,
  type CodeTableDecisionError,
  type CodeTableMatch,
  type CodeTableTeam,
  type TeamCodeTable,
} from '@src/domain/code-tables';
import type { DataVolleyCodeTables } from '@src/domain/match/code-tables';

const SETTLED_KEY = 'openvolleyscout.codeTableSettledConflicts';

function hash(text: string): string {
  let value = 5381;
  for (let index = 0; index < text.length; index += 1) value = ((value * 33) ^ text.charCodeAt(index)) >>> 0;
  return value.toString(36);
}

export function settledConflictKey(teamId: string, incoming: DataVolleyCodeTables, conflictId: string): string {
  return `${teamId}|${hash(codeTablesFingerprint(incoming))}|${conflictId}`;
}

export function readSettledConflicts(): Set<string> {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(SETTLED_KEY) : null;
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

export function rememberSettledConflict(key: string): void {
  const settled = readSettledConflicts();
  settled.add(key);
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(SETTLED_KEY, JSON.stringify([...settled]));
  } catch {
    // Private mode: the conflict may come back after the page closes.
  }
}

/** Remembers several settled conflicts at once (a bulk action). */
export function rememberSettledConflicts(keys: readonly string[]): void {
  writeSettledConflicts(new Set([...readSettledConflicts(), ...keys]));
}

/** Replaces the settled list (the undo of a bulk action). */
export function writeSettledConflicts(settled: ReadonlySet<string>): void {
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(SETTLED_KEY, JSON.stringify([...settled]));
  } catch {
    // Private mode: the list lives only until the page closes.
  }
}

export interface TeamCodeTableConflicts {
  teamId: string;
  /** The table the decisions are applied to: the team's, or a first one made from its first file. */
  current: TeamCodeTable;
  /** Whether `current` is still to be saved on the team (the team had no table). */
  currentIsNew: boolean;
  incoming: DataVolleyCodeTables;
  matchIds: string[];
  conflicts: CodeTableConflict[];
}

/** The conflicts still to decide, team by team (one item per different file table of a team). */
export function listPendingCodeTableConflicts(
  matches: readonly CodeTableMatch[],
  teams: readonly CodeTableTeam[],
  settled: ReadonlySet<string> = new Set(),
): TeamCodeTableConflicts[] {
  const check = checkMatchCodeTables(matches, teams);
  const items: TeamCodeTableConflicts[] = [];
  for (const teamCheck of check.teams) {
    const own = readTeamCodeTable(teams.find((team) => team.id === teamCheck.teamId)?.codeTable);
    const referenceMatch = own ? null : matches.find((match) => match.metadata.id === teamCheck.reference.matchId);
    const current = own ?? (referenceMatch ? createTeamCodeTableFromMatch(referenceMatch) : null);
    if (!current) continue;
    for (const incoming of teamCheck.incoming) {
      const conflicts = incoming.comparison.conflicts
        .filter((conflict) => !settled.has(settledConflictKey(teamCheck.teamId, incoming.tables, conflict.id)));
      if (conflicts.length === 0) continue;
      items.push({ teamId: teamCheck.teamId, current, currentIsNew: !own, incoming: incoming.tables, matchIds: incoming.matchIds, conflicts });
    }
  }
  return items;
}

export type ConflictDecisionResult =
  | { ok: true; table: TeamCodeTable; settledKey: string }
  | { ok: false; errors: CodeTableDecisionError[] };

/**
 * The team table after one decision (the codes new to the team are added too, as on import).
 * Refused, with the reasons, when the decision cannot be applied: nothing is saved then.
 */
export function decideCodeTableConflict(item: TeamCodeTableConflicts, decision: CodeTableDecision, now: Date = new Date()): ConflictDecisionResult {
  const { table, resolution } = resolveTeamCodeTableUpdate(item.current, item.incoming, [decision], now);
  const refused = resolution.errors.find((error) => error.conflictId === decision.conflictId);
  if (refused) return { ok: false, errors: refused.errors };
  return { ok: true, table, settledKey: settledConflictKey(item.teamId, item.incoming, decision.conflictId) };
}
