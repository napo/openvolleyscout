// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * After a .dvw import: what its code tables mean for the tables of its teams.
 *
 * A .dvw does not say which of its two teams was scouted, so the proposal is made for both
 * archived teams of the match (an unnamed opponent has none). For each team:
 * - no table yet: it gets a copy of the file's tables;
 * - same meanings, nothing new: nothing changes;
 * - new codes only: they are added (phase A rule: a new code with a name no other code has);
 * - conflicts: the new codes are added, the conflicting entries stay as they were, and the team
 *   is reported so the user can be told that Settings > Code tables has a decision waiting.
 * The import itself is never blocked or undone by this step.
 */

import {
  matchSideTeamId,
  proposeTeamCodeTableUpdate,
  type CodeTableMatch,
  type TeamCodeTable,
} from '@src/domain/code-tables';
import type { DataVolleyCodeTables } from '@src/domain/match/code-tables';

export interface CodeTableTeamStore {
  getArchivedTeamById(teamId: string): Promise<{ id: string; name: string; codeTable?: unknown } | null>;
  update(teamId: string, updates: { codeTable?: TeamCodeTable | null }): Promise<unknown>;
}

export interface ImportedCodeTablesOutcome {
  /** Teams whose table was created or got new codes. */
  updatedTeamIds: string[];
  /** Teams with a conflict waiting in Settings > Code tables. */
  conflictTeams: Array<{ teamId: string; teamName: string }>;
}

export async function applyImportedCodeTables(
  match: CodeTableMatch & { dataVolleyCodeTables?: DataVolleyCodeTables },
  store: CodeTableTeamStore,
  now: Date = new Date(),
): Promise<ImportedCodeTablesOutcome> {
  const outcome: ImportedCodeTablesOutcome = { updatedTeamIds: [], conflictTeams: [] };
  const teamIds = [...new Set((['home', 'away'] as const).map((side) => matchSideTeamId(match, side)).filter((id): id is string => Boolean(id)))];
  for (const teamId of teamIds) {
    const team = await store.getArchivedTeamById(teamId);
    if (!team) continue;
    const proposal = proposeTeamCodeTableUpdate(team, match, now);
    if (proposal.kind === 'create') {
      await store.update(teamId, { codeTable: proposal.table });
      outcome.updatedTeamIds.push(teamId);
    } else if (proposal.kind === 'merge') {
      if (proposal.merged !== proposal.current) {
        await store.update(teamId, { codeTable: proposal.merged });
        outcome.updatedTeamIds.push(teamId);
      }
      if (proposal.hasConflicts) outcome.conflictTeams.push({ teamId, teamName: team.name });
    }
  }
  return outcome;
}

/** The import step never fails the import: a problem with the tables is only logged. */
export async function applyImportedCodeTablesSafely(
  match: Parameters<typeof applyImportedCodeTables>[0],
  store: CodeTableTeamStore,
): Promise<ImportedCodeTablesOutcome> {
  try {
    return await applyImportedCodeTables(match, store);
  } catch (error) {
    console.warn('Could not update the code tables of the imported teams', error);
    return { updatedTeamIds: [], conflictTeams: [] };
  }
}

/**
 * The teams of this session's imports with a code table decision waiting, for the non-blocking
 * message of the Data page. Cleared when the user closes the message.
 */
let waiting: Array<{ teamId: string; teamName: string }> = [];
const listeners = new Set<() => void>();

export function reportCodeTableConflicts(teams: ImportedCodeTablesOutcome['conflictTeams']): void {
  const fresh = teams.filter((team) => !waiting.some((item) => item.teamId === team.teamId));
  if (fresh.length === 0) return;
  waiting = [...waiting, ...fresh];
  listeners.forEach((listener) => listener());
}

export function getCodeTableConflictReports(): ReadonlyArray<{ teamId: string; teamName: string }> {
  return waiting;
}

export function clearCodeTableConflictReports(): void {
  waiting = [];
  listeners.forEach((listener) => listener());
}

export function subscribeCodeTableConflictReports(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
