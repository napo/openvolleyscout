// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The code table of a team: the configuration the filters start from to name
 * the setter calls (Base, K codes) and the attack combinations of that team.
 *
 * One table per team, kept on the team record (`ArchivedTeam.codeTable`), so
 * it is saved, backed up and synced with the team. It starts from a built-in
 * table or from the tables of an imported .dvw file; names and meanings are
 * never written by the app. It is only used to name and filter: each match
 * keeps its own original tables, and those are what a .dvw export writes.
 *
 * A team with no table (every team saved before this existed) is not an
 * error: see `resolveTeamCodeTables` in code-table-resolver.ts.
 *
 * Pure functions, no storage. Runs under ts-node too: relative imports only.
 */

import type {
  AttackCombinationDefinition,
  DataVolleyCodeTables,
  SetterCallDefinition,
} from '../match/code-tables';
import { getBuiltinCodeTable, isBuiltinCodeTableId, type BuiltinCodeTableId } from './builtin-code-tables';
import { cloneCodeTables } from './code-table-entries';

/** Where a team table started from. Later merges and edits do not change it. */
export type TeamCodeTableSource =
  | { kind: 'builtin'; builtinId: BuiltinCodeTableId }
  /** The tables of an imported .dvw file (the match they came with, when known). */
  | { kind: 'dvw'; matchId?: string }
  /** Not known (a table read from data that does not say). */
  | { kind: 'unknown' }
  /** Changed by the user in the table editor; `basedOn` is where it started from. */
  | { kind: 'custom'; basedOn: TeamCodeTableBase };

/** Where a custom table started from (any source but another custom one). */
export type TeamCodeTableBase =
  | { kind: 'builtin'; builtinId: BuiltinCodeTableId }
  | { kind: 'dvw'; matchId?: string }
  | { kind: 'unknown' };

export interface TeamCodeTable extends DataVolleyCodeTables {
  source: TeamCodeTableSource;
  /** ISO time of the last change: when two devices changed the table, cloud sync keeps the newer one. */
  updatedAt: string;
  /** The name the user gave a changed table (e.g. "Standard italiano volley femminile (modified)"). */
  name?: string;
}

const EPOCH = new Date(0).toISOString();

function timeOf(value: string | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * A change time for a table that replaces `previous`: now, and always later
 * than the one it replaces, so a device whose clock is behind still wins with
 * its newer change.
 */
function nextUpdatedAt(previous: TeamCodeTable | null | undefined, now: Date): string {
  return new Date(Math.max(now.getTime(), previous ? timeOf(previous.updatedAt) + 1 : 0)).toISOString();
}

/** A team table that is a copy of a built-in one. */
export function createTeamCodeTableFromBuiltin(
  builtinId: BuiltinCodeTableId,
  now: Date = new Date(),
  previous?: TeamCodeTable | null,
): TeamCodeTable {
  const builtin = getBuiltinCodeTable(builtinId);
  return {
    ...cloneCodeTables(builtin.tables),
    source: { kind: 'builtin', builtinId: builtin.id },
    updatedAt: nextUpdatedAt(previous, now),
  };
}

/** Whether a match carries tables of its own (an imported .dvw with at least one row). */
export function hasOwnCodeTables(
  match: { dataVolleyCodeTables?: DataVolleyCodeTables } | null | undefined,
): match is { dataVolleyCodeTables: DataVolleyCodeTables } {
  const tables = match?.dataVolleyCodeTables;
  return Boolean(tables && (tables.attackCombinations?.length > 0 || tables.setterCalls?.length > 0));
}

/**
 * A team table that is a copy of the tables of an imported match, or null
 * when the match has none of its own (scouted in the app, or imported from a
 * format without tables). The match is not changed.
 */
export function createTeamCodeTableFromMatch(
  match: { metadata?: { id?: string }; dataVolleyCodeTables?: DataVolleyCodeTables },
  now: Date = new Date(),
  previous?: TeamCodeTable | null,
): TeamCodeTable | null {
  const matchId = match.metadata?.id;
  if (!hasOwnCodeTables(match)) return null;
  return {
    ...cloneCodeTables(match.dataVolleyCodeTables),
    source: matchId ? { kind: 'dvw', matchId } : { kind: 'dvw' },
    updatedAt: nextUpdatedAt(previous, now),
  };
}

/** The base of a table: its own source, or what a custom table started from. */
export function teamCodeTableBase(source: TeamCodeTableSource): TeamCodeTableBase {
  return source.kind === 'custom' ? source.basedOn : source;
}

/**
 * The team table with entries changed by the user in the table editor, dated
 * now. The source becomes 'custom', remembering what it started from.
 */
export function withEditedCodeTableEntries(
  table: TeamCodeTable,
  tables: DataVolleyCodeTables,
  now: Date = new Date(),
): TeamCodeTable {
  return {
    ...cloneCodeTables(tables),
    source: { kind: 'custom', basedOn: teamCodeTableBase(table.source) },
    updatedAt: nextUpdatedAt(table, now),
    ...(table.name ? { name: table.name } : {}),
  };
}

/** The same table under another name (a renamed list), dated now. */
export function renameCodeTable(table: TeamCodeTable, name: string, now: Date = new Date()): TeamCodeTable {
  const trimmed = name.trim().replace(/\s+/g, ' ').slice(0, 80);
  return { ...table, ...cloneCodeTables(table), updatedAt: nextUpdatedAt(table, now), ...(trimmed ? { name: trimmed } : {}) };
}

/** A copy of a table as a new list with its own name, dated now (a saved list given to a team, or the reverse). */
export function copyCodeTable(table: TeamCodeTable, now: Date = new Date(), previous?: TeamCodeTable | null): TeamCodeTable {
  return { ...table, ...cloneCodeTables(table), updatedAt: nextUpdatedAt(previous, now) };
}

/** A team's own copy of a built-in table, to be changed in the table editor. */
export function customiseBuiltinCodeTable(
  builtinId: BuiltinCodeTableId,
  now: Date = new Date(),
  previous?: TeamCodeTable | null,
): TeamCodeTable {
  const copy = createTeamCodeTableFromBuiltin(builtinId, now, previous);
  return { ...copy, source: { kind: 'custom', basedOn: { kind: 'builtin', builtinId } } };
}

/**
 * The team table with other entries (after a merge, a conflict decision or an
 * edit of one entry), dated now. The source stays the one it started from.
 */
export function withCodeTableEntries(
  table: TeamCodeTable,
  tables: DataVolleyCodeTables,
  now: Date = new Date(),
): TeamCodeTable {
  return { ...cloneCodeTables(tables), source: table.source, updatedAt: nextUpdatedAt(table, now), ...(table.name ? { name: table.name } : {}) };
}

const text = (value: unknown): string | undefined => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed ? trimmed : undefined;
};

function readRawFields(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((field) => typeof field === 'string') ? [...value] : null;
}

function readAttackCombination(raw: unknown): AttackCombinationDefinition | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<Record<keyof AttackCombinationDefinition, unknown>>;
  const code = text(item.code)?.toUpperCase();
  if (!code) return null;
  const definition: AttackCombinationDefinition = { code, rawFields: readRawFields(item.rawFields) ?? [code] };
  const description = text(item.description);
  if (description) definition.description = description;
  if (typeof item.startZone === 'number' && Number.isInteger(item.startZone) && item.startZone >= 1 && item.startZone <= 9) {
    definition.startZone = item.startZone;
  }
  const ballType = text(item.ballType)?.toUpperCase();
  if (ballType) definition.ballType = ballType;
  const targetAttacker = text(item.targetAttacker)?.toUpperCase();
  if (targetAttacker) definition.targetAttacker = targetAttacker;
  return definition;
}

function readSetterCall(raw: unknown): SetterCallDefinition | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<Record<keyof SetterCallDefinition, unknown>>;
  const code = text(item.code)?.toUpperCase();
  if (!code) return null;
  const definition: SetterCallDefinition = { code, rawFields: readRawFields(item.rawFields) ?? [code] };
  const description = text(item.description);
  if (description) definition.description = description;
  return definition;
}

function readDefinitions<T extends { code: string }>(raw: unknown, read: (item: unknown) => T | null): T[] {
  if (!Array.isArray(raw)) return [];
  const byCode = new Map<string, T>();
  for (const item of raw) {
    const definition = read(item);
    // A code listed twice keeps its first row, as a table lookup would.
    if (definition && !byCode.has(definition.code)) byCode.set(definition.code, definition);
  }
  return [...byCode.values()];
}

function readBase(raw: unknown): TeamCodeTableBase {
  if (raw && typeof raw === 'object') {
    const source = raw as { kind?: unknown; builtinId?: unknown; matchId?: unknown };
    if (source.kind === 'builtin' && isBuiltinCodeTableId(source.builtinId)) return { kind: 'builtin', builtinId: source.builtinId };
    if (source.kind === 'dvw') return typeof source.matchId === 'string' && source.matchId ? { kind: 'dvw', matchId: source.matchId } : { kind: 'dvw' };
  }
  return { kind: 'unknown' };
}

function readSource(raw: unknown): TeamCodeTableSource {
  if (raw && typeof raw === 'object' && (raw as { kind?: unknown }).kind === 'custom') {
    return { kind: 'custom', basedOn: readBase((raw as { basedOn?: unknown }).basedOn) };
  }
  return readBase(raw);
}

/**
 * The table stored on a team record, checked: a valid `TeamCodeTable`, or
 * null when there is none or it cannot be read. Team records come from the
 * database, from backups and from other devices, written by older or later
 * versions, so nothing is assumed: an older team has no table at all, a
 * broken one is treated as none, unreadable rows are left out. The stored
 * value itself is never rewritten by reading it.
 */
export function readTeamCodeTable(raw: unknown): TeamCodeTable | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Partial<Record<keyof TeamCodeTable, unknown>>;
  if (!Array.isArray(value.attackCombinations) && !Array.isArray(value.setterCalls)) return null;
  return {
    attackCombinations: readDefinitions(value.attackCombinations, readAttackCombination),
    setterCalls: readDefinitions(value.setterCalls, readSetterCall),
    source: readSource(value.source),
    updatedAt: typeof value.updatedAt === 'string' && Number.isFinite(Date.parse(value.updatedAt)) ? value.updatedAt : EPOCH,
    ...(text(value.name) ? { name: text(value.name)!.slice(0, 80) } : {}),
  };
}

/** When a stored table was last changed, in milliseconds; 0 when there is none or it has no valid date. */
export function teamCodeTableTime(raw: unknown): number {
  if (!raw || typeof raw !== 'object') return 0;
  const updatedAt = (raw as { updatedAt?: unknown }).updatedAt;
  return typeof updatedAt === 'string' ? timeOf(updatedAt) : 0;
}

/**
 * Which of two versions of a team (changed on two devices) holds the table to
 * keep: the one changed last. A table always wins over no table, so a table
 * is never lost because the team was renamed elsewhere. Returns 'same' when
 * there is nothing to choose.
 */
export function newerTeamCodeTable(left: unknown, right: unknown): 'left' | 'right' | 'same' {
  const hasLeft = readTeamCodeTable(left) !== null;
  const hasRight = readTeamCodeTable(right) !== null;
  if (!hasLeft && !hasRight) return 'same';
  if (hasLeft !== hasRight) return hasLeft ? 'left' : 'right';
  const leftTime = teamCodeTableTime(left);
  const rightTime = teamCodeTableTime(right);
  if (leftTime === rightTime) return JSON.stringify(left) === JSON.stringify(right) ? 'same' : 'left';
  return leftTime > rightTime ? 'left' : 'right';
}
