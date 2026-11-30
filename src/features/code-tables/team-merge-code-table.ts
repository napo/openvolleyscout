// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which code table a merged team keeps (owner decision): when both teams have a table and the two
 * differ, the user chooses (either team's table or a built-in one), warned that the same code may
 * mean different things in the two tables. Equal tables, or a table on one team only, need no
 * question: that table is kept.
 */

import {
  BUILTIN_CODE_TABLES,
  codeTablesFingerprint,
  createTeamCodeTableFromBuiltin,
  readTeamCodeTable,
  type BuiltinCodeTableId,
  type TeamCodeTable,
} from '@src/domain/code-tables';

export type MergeCodeTablePlan =
  /** Neither team has a table: nothing to do. */
  | { kind: 'none' }
  /** The kept team ends with this table, no question asked (null: it keeps its own as it is). */
  | { kind: 'automatic'; table: TeamCodeTable | null }
  /** Both have different tables: ask. */
  | { kind: 'ask'; keepTable: TeamCodeTable; discardTable: TeamCodeTable };

export function planMergeCodeTable(keep: { codeTable?: unknown }, discard: { codeTable?: unknown }): MergeCodeTablePlan {
  const keepTable = readTeamCodeTable(keep.codeTable);
  const discardTable = readTeamCodeTable(discard.codeTable);
  if (!keepTable && !discardTable) return { kind: 'none' };
  if (!discardTable) return { kind: 'automatic', table: null };
  if (!keepTable) return { kind: 'automatic', table: discardTable };
  if (codeTablesFingerprint(keepTable) === codeTablesFingerprint(discardTable)) return { kind: 'automatic', table: null };
  return { kind: 'ask', keepTable, discardTable };
}

export type MergeCodeTableChoice = 'keep' | 'discard' | BuiltinCodeTableId;

export const MERGE_CODE_TABLE_CHOICES: readonly MergeCodeTableChoice[] = ['keep', 'discard', ...BUILTIN_CODE_TABLES.map((table) => table.id)];

/** The table to save on the kept team for a plan and a choice (null: leave it as it is). */
export function mergeCodeTableResult(plan: MergeCodeTablePlan, choice: MergeCodeTableChoice, now: Date = new Date()): TeamCodeTable | null {
  if (plan.kind === 'none') return null;
  if (plan.kind === 'automatic') return plan.table ? { ...plan.table, updatedAt: new Date(Math.max(now.getTime(), Date.parse(plan.table.updatedAt) + 1 || 0)).toISOString() } : null;
  if (choice === 'keep') return null;
  if (choice === 'discard') return { ...plan.discardTable, updatedAt: new Date(Math.max(now.getTime(), Date.parse(plan.keepTable.updatedAt) + 1 || 0)).toISOString() };
  return createTeamCodeTableFromBuiltin(choice, now, plan.keepTable);
}
