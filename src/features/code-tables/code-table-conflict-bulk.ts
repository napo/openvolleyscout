// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Helpers of the conflict list in Settings > Code tables: what differs between
 * the two cards of a conflict, the "merge" choice when one name contains the
 * other, the grouping of the list, and the bulk actions with their undo.
 *
 * Nothing here decides on its own: every function only says what a click of
 * the user would do. Names always come from the tables: a merge keeps one of
 * the two names as written, it never builds a new one.
 */

import {
  normalizeCodeName,
  resolveTeamCodeTableUpdate,
  type CodeDefinitionField,
  type CodeTableConflict,
  type CodeTableDecision,
  type CodeTableEntry,
  type TeamCodeTable,
} from '@src/domain/code-tables';
import { settledConflictKey, type TeamCodeTableConflicts } from './code-table-conflict-list';

const words = (name: string | undefined): string[] => normalizeCodeName(name).split(' ').filter(Boolean);

/**
 * The longer of two names when the shorter one is contained in it as whole
 * words, in order, ignoring case ("Pipe" / "Pipe mezza" gives "Pipe mezza").
 * Null when the names are equal, empty, or neither contains the other.
 */
export function containingName(left: string | undefined, right: string | undefined): string | null {
  const a = words(left);
  const b = words(right);
  if (a.length === 0 || b.length === 0 || a.length === b.length) return null;
  const [short, long, longName] = a.length < b.length ? [a, b, right] : [b, a, left];
  for (let start = 0; start + short.length <= long.length; start += 1) {
    if (short.every((word, index) => long[start + index] === word)) return longName!.trim();
  }
  return null;
}

export interface TextPart {
  text: string;
  /** Whether this word is not in the other name. */
  differs: boolean;
}

/** The words of `name`, each marked when the other name does not have it (case-insensitive). */
export function nameDiffParts(name: string | undefined, other: string | undefined): TextPart[] {
  const otherWords = new Set(words(other));
  return (name ?? '').trim().split(/(\s+)/).filter((part) => part !== '').map((part) => (
    /^\s+$/.test(part) ? { text: part, differs: false } : { text: part, differs: !otherWords.has(part.toUpperCase()) }
  ));
}

/** The two entries of a conflict: the team's and the one of the file. */
export function conflictSides(conflict: CodeTableConflict): { current: CodeTableEntry; incoming: CodeTableEntry } {
  return conflict.kind === 'definition'
    ? { current: conflict.current, incoming: conflict.incoming }
    : { current: conflict.existing[0], incoming: conflict.incoming };
}

/** The fields that differ between the two cards (for a new code with a used name: none but the code). */
export function conflictDifferences(conflict: CodeTableConflict): CodeDefinitionField[] {
  return conflict.kind === 'definition' ? conflict.differences : [];
}

/** A definition conflict where zone, ball type and served attacker are the same: only the name changes. */
export function isNameOnlyConflict(conflict: CodeTableConflict): boolean {
  return conflict.kind === 'definition' && conflict.differences.length === 1 && conflict.differences[0] === 'description';
}

/** The merged name a conflict offers, or null: only a name-only conflict where one name contains the other. */
export function mergeNameFor(conflict: CodeTableConflict): string | null {
  if (!isNameOnlyConflict(conflict) || conflict.kind !== 'definition') return null;
  return containingName(conflict.current.description, conflict.incoming.description);
}

/** Whether taking the incoming entry puts its name on a second code: then the user must say how. */
export function incomingNameTaken(conflict: CodeTableConflict): boolean {
  return conflict.kind === 'duplicateName' || conflict.incomingNameUsedBy.length > 0;
}

/**
 * The decision of the merge choice: keep the entry that has the longer name.
 * Null when merging is not offered, or when it would put the name on a second
 * code (then the user goes through the second step: keep both, rename, move).
 */
export function mergeDecision(conflict: CodeTableConflict): CodeTableDecision | null {
  const name = mergeNameFor(conflict);
  if (!name || conflict.kind !== 'definition') return null;
  const incomingIsLonger = normalizeCodeName(name) === normalizeCodeName(conflict.incoming.description);
  if (!incomingIsLonger) return { conflictId: conflict.id, action: 'keepCurrent' };
  return incomingNameTaken(conflict) ? null : { conflictId: conflict.id, action: 'takeIncoming' };
}

export type ConflictGroupKind = 'nameOnly' | 'meaning' | 'usedName';

/**
 * The conflicts in the order of the list: first the ones where only the name
 * changes, then the ones that change zone, ball type or served attacker (the
 * meaning), then new codes whose name another code already has.
 */
export function conflictGroup(conflict: CodeTableConflict): ConflictGroupKind {
  if (conflict.kind === 'duplicateName') return 'usedName';
  return isNameOnlyConflict(conflict) ? 'nameOnly' : 'meaning';
}

export const CONFLICT_GROUP_ORDER: readonly ConflictGroupKind[] = ['nameOnly', 'meaning', 'usedName'];

export interface ListedConflict {
  item: TeamCodeTableConflicts;
  conflict: CodeTableConflict;
}

export function groupConflicts(items: readonly TeamCodeTableConflicts[]): Array<{ kind: ConflictGroupKind; conflicts: ListedConflict[] }> {
  const groups = new Map<ConflictGroupKind, ListedConflict[]>(CONFLICT_GROUP_ORDER.map((kind) => [kind, []]));
  for (const item of items) {
    for (const conflict of item.conflicts) groups.get(conflictGroup(conflict))!.push({ item, conflict });
  }
  return CONFLICT_GROUP_ORDER.map((kind) => ({ kind, conflicts: groups.get(kind)! })).filter((group) => group.conflicts.length > 0);
}

export type BulkMode = 'keepTeam' | 'takeFile' | 'merge';

/** The decision a bulk action gives a conflict, or null when it leaves it to the user. */
export function bulkDecision(conflict: CodeTableConflict, mode: BulkMode): CodeTableDecision | null {
  if (mode === 'keepTeam') return { conflictId: conflict.id, action: 'keepCurrent' };
  if (mode === 'merge') return mergeDecision(conflict);
  // A new code with a used name, or a name another code has: a duplicate name, the user says how.
  if (conflict.kind !== 'definition' || incomingNameTaken(conflict)) return null;
  return { conflictId: conflict.id, action: 'takeIncoming' };
}

export interface BulkTeamUpdate {
  teamId: string;
  table: TeamCodeTable;
  settledKeys: string[];
}

export interface BulkPlan {
  updates: BulkTeamUpdate[];
  /** How many conflicts the action settles. */
  applied: number;
  /** Conflicts the action leaves to the user (a duplicate name, or not offered by the action). */
  pending: ListedConflict[];
}

/**
 * What a bulk action would save, computed without saving. The files of one
 * team are applied one after the other, each on the table left by the one
 * before. A decision the tables refuse leaves its conflict pending.
 */
export function planBulkAction(items: readonly TeamCodeTableConflicts[], mode: BulkMode, now: Date = new Date()): BulkPlan {
  const plan: BulkPlan = { updates: [], applied: 0, pending: [] };
  const byTeam = new Map<string, BulkTeamUpdate>();
  for (const item of items) {
    const decisions: CodeTableDecision[] = [];
    for (const conflict of item.conflicts) {
      const decision = bulkDecision(conflict, mode);
      if (decision) decisions.push(decision);
      else plan.pending.push({ item, conflict });
    }
    if (decisions.length === 0) continue;
    const previous = byTeam.get(item.teamId);
    const current = previous?.table ?? item.current;
    const { table, resolution } = resolveTeamCodeTableUpdate(current, item.incoming, decisions, now);
    const refused = new Set(resolution.errors.map((error) => error.conflictId));
    for (const conflict of item.conflicts) {
      if (refused.has(conflict.id)) plan.pending.push({ item, conflict });
    }
    const settledKeys = resolution.applied.map((id) => settledConflictKey(item.teamId, item.incoming, id));
    if (settledKeys.length === 0) continue;
    plan.applied += settledKeys.length;
    if (previous) {
      previous.table = table;
      previous.settledKeys.push(...settledKeys);
    } else {
      const update = { teamId: item.teamId, table, settledKeys };
      byTeam.set(item.teamId, update);
      plan.updates.push(update);
    }
  }
  return plan;
}

/** What is needed to undo a bulk action: each team's table before it (undefined: none) and the conflicts it settled. */
export interface BulkUndo {
  mode: BulkMode;
  tables: Array<{ teamId: string; previous: unknown }>;
  settledKeys: string[];
}

export function makeBulkUndo(
  mode: BulkMode,
  plan: BulkPlan,
  previousTable: (teamId: string) => unknown,
): BulkUndo {
  return {
    mode,
    tables: plan.updates.map((update) => ({ teamId: update.teamId, previous: previousTable(update.teamId) })),
    settledKeys: plan.updates.flatMap((update) => update.settledKeys),
  };
}

/** The settled list without the conflicts an undone bulk action had settled. */
export function withoutSettled(settled: ReadonlySet<string>, keys: readonly string[]): Set<string> {
  const next = new Set(settled);
  for (const key of keys) next.delete(key);
  return next;
}
