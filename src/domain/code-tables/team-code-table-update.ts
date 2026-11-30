// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a just-imported .dvw means for the code table of one of its teams,
 * and the team table that results once the user has decided.
 *
 * `proposeTeamCodeTableUpdate` changes nothing: it tells the caller whether
 * the team gets a first table (a copy of the file's), whether nothing changes,
 * or which codes would be added and which conflicts need a decision.
 * `resolveTeamCodeTableUpdate` gives the new team table for a list of
 * decisions. The caller saves it on the team; the match keeps its own tables.
 *
 * Pure functions, no storage, no hooks. Runs under ts-node too: relative imports only.
 */

import type { DataVolleyCodeTables } from '../match/code-tables';
import {
  applyCodeTableDecisions,
  compareCodeTables,
  type CodeTableComparison,
  type CodeTableDecision,
  type CodeTableResolution,
} from './code-table-conflicts';
import {
  createTeamCodeTableFromMatch,
  hasOwnCodeTables,
  readTeamCodeTable,
  withCodeTableEntries,
  type TeamCodeTable,
} from './team-code-table';

export type TeamCodeTableUpdateProposal =
  /** The match carries no tables (scouted in the app, or a format without them): nothing to propose. */
  | { kind: 'none' }
  /** The team has no table yet: it gets a copy of the file's tables. */
  | { kind: 'create'; table: TeamCodeTable }
  /** The file's tables give every code the team has the same meaning and add none. */
  | { kind: 'unchanged'; comparison: CodeTableComparison }
  /**
   * New codes and/or conflicts. `merged` is the team table with only the new
   * codes added (what can be saved without asking); with `hasConflicts` the
   * user must decide (see `resolveTeamCodeTableUpdate`) before anything else changes.
   */
  | {
    kind: 'merge';
    current: TeamCodeTable;
    incoming: DataVolleyCodeTables;
    comparison: CodeTableComparison;
    merged: TeamCodeTable;
    hasConflicts: boolean;
  };

/**
 * The proposed change to a team's table after importing `match`. `team` is the
 * stored team record (or just its `codeTable`), read defensively.
 */
export function proposeTeamCodeTableUpdate(
  team: { codeTable?: unknown } | null | undefined,
  match: { metadata?: { id?: string }; dataVolleyCodeTables?: DataVolleyCodeTables },
  now: Date = new Date(),
): TeamCodeTableUpdateProposal {
  if (!hasOwnCodeTables(match)) return { kind: 'none' };
  const current = readTeamCodeTable(team?.codeTable);
  if (!current) {
    const table = createTeamCodeTableFromMatch(match, now);
    return table ? { kind: 'create', table } : { kind: 'none' };
  }
  const incoming = match.dataVolleyCodeTables;
  const comparison = compareCodeTables(current, incoming);
  if (comparison.added.length === 0 && comparison.conflicts.length === 0) return { kind: 'unchanged', comparison };
  const automatic = applyCodeTableDecisions(current, incoming);
  return {
    kind: 'merge',
    current,
    incoming,
    comparison,
    merged: automatic.changed ? withCodeTableEntries(current, automatic.tables, now) : current,
    hasConflicts: comparison.conflicts.length > 0,
  };
}

export interface TeamCodeTableUpdateResult {
  /** The table to save on the team (the same object as `current` when nothing changed). */
  table: TeamCodeTable;
  resolution: CodeTableResolution;
}

/**
 * The team table after merging `incoming` with the user's decisions. Codes
 * new to the team are always added; conflicts without a valid decision stay
 * as they were and are listed in `resolution.pending`.
 */
export function resolveTeamCodeTableUpdate(
  current: TeamCodeTable,
  incoming: DataVolleyCodeTables,
  decisions: readonly CodeTableDecision[] = [],
  now: Date = new Date(),
): TeamCodeTableUpdateResult {
  const resolution = applyCodeTableDecisions(current, incoming, decisions);
  return {
    table: resolution.changed ? withCodeTableEntries(current, resolution.tables, now) : current,
    resolution,
  };
}
