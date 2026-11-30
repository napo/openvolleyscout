// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What happens when a team already has a code table and another one arrives
 * (another .dvw of that team, several matches at once).
 *
 * `compareCodeTables` sorts the entries of the incoming table into:
 * - added: a code the team does not have, with a name no other code has. It
 *   is merged without asking.
 * - identical: the same code with the same meaning. Nothing to do.
 * - conflicts, which only the user can settle:
 *   (a) `definition`: the same code with another meaning (name, start zone,
 *       ball type or served attacker). Keep the team's, take the incoming
 *       one, or keep both by moving one of them to a free code.
 *   (b) `duplicateName`: a new code whose name another code of the same table
 *       already has. Keep both, rename one (a typed name), move one to a
 *       free code, or leave the incoming entry out.
 *
 * `applyCodeTableDecisions` gives the table that results from a list of
 * decisions. A conflict with no decision, or with a decision that cannot be
 * applied, changes nothing: the team keeps its entry as it is, and the
 * conflict comes back as pending. Nothing is ever changed silently.
 *
 * These functions work on the team table only. The tables each match keeps
 * (the ones written back to a .dvw) are never touched.
 *
 * Pure functions, no storage. Runs under ts-node too: relative imports only.
 */

import type {
  AttackCombinationDefinition,
  DataVolleyCodeTables,
  SetterCallDefinition,
} from '../match/code-tables';
import {
  CODE_TABLE_SECTIONS,
  applyCodeTableEntryEdit,
  cloneCodeTables,
  codeDefinitionDifferences,
  findDuplicateNames,
  normalizeCodeName,
  toCodeTableEntry,
  validateCodeTableEntryEdit,
  type CodeDefinitionField,
  type CodeTableEditError,
  type CodeTableEntry,
  type CodeTableEntryEdit,
  type CodeTableSection,
  type DuplicateNameGroup,
} from './code-table-entries';

type AnyDefinition = AttackCombinationDefinition | SetterCallDefinition;

/** (a) The same code with another meaning in the incoming table. */
export interface CodeTableDefinitionConflict {
  kind: 'definition';
  id: string;
  section: CodeTableSection;
  code: string;
  /** The team's entry. */
  current: CodeTableEntry;
  incoming: CodeTableEntry;
  differences: CodeDefinitionField[];
  /**
   * Other codes of the team table that already have the incoming name: taking
   * the incoming definition as it is would put that name on two codes.
   */
  incomingNameUsedBy: string[];
}

/** (b) A new code whose name is already the name of another code of the same table. */
export interface CodeTableDuplicateNameConflict {
  kind: 'duplicateName';
  id: string;
  section: CodeTableSection;
  name: string;
  /** The entry that arrives, under a code the team table does not have. */
  incoming: CodeTableEntry;
  /**
   * The entries that already have the name: the team's, or an entry of the
   * incoming table merged just before this one.
   */
  existing: CodeTableEntry[];
}

export type CodeTableConflict = CodeTableDefinitionConflict | CodeTableDuplicateNameConflict;

export interface CodeTableComparison {
  /** New codes, merged without asking. */
  added: CodeTableEntry[];
  /** Codes with the same meaning in both tables. */
  identical: CodeTableEntry[];
  conflicts: CodeTableConflict[];
}

export const definitionConflictId = (section: CodeTableSection, code: string) => `definition:${section}:${code}`;
export const duplicateNameConflictId = (section: CodeTableSection, incomingCode: string) => `duplicateName:${section}:${incomingCode}`;

/** Compares the team table with an incoming one. Changes nothing. */
export function compareCodeTables(current: DataVolleyCodeTables, incoming: DataVolleyCodeTables): CodeTableComparison {
  const comparison: CodeTableComparison = { added: [], identical: [], conflicts: [] };
  for (const section of CODE_TABLE_SECTIONS) {
    const currentEntries = (current[section] as AnyDefinition[]).map((definition) => toCodeTableEntry(section, definition));
    const byCode = new Map<string, CodeTableEntry>();
    for (const entry of currentEntries) {
      if (!byCode.has(entry.code)) byCode.set(entry.code, entry);
    }
    // The names in the table as the incoming entries are merged one by one.
    const byName = new Map<string, CodeTableEntry[]>();
    const remember = (entry: CodeTableEntry) => {
      const key = normalizeCodeName(entry.description);
      if (key) byName.set(key, [...(byName.get(key) ?? []), entry]);
    };
    byCode.forEach(remember);

    const seen = new Set<string>();
    for (const definition of incoming[section] as AnyDefinition[]) {
      if (seen.has(definition.code)) continue;
      seen.add(definition.code);
      const entry = toCodeTableEntry(section, definition);
      const mine = byCode.get(entry.code);
      const nameKey = normalizeCodeName(entry.description);
      if (mine) {
        const differences = codeDefinitionDifferences(mine, entry);
        if (differences.length === 0) {
          comparison.identical.push(entry);
        } else {
          comparison.conflicts.push({
            kind: 'definition',
            id: definitionConflictId(section, entry.code),
            section,
            code: entry.code,
            current: mine,
            incoming: entry,
            differences,
            incomingNameUsedBy: (byName.get(nameKey) ?? []).map((other) => other.code).filter((code) => code !== entry.code),
          });
        }
        continue;
      }
      const sameName = nameKey ? byName.get(nameKey) ?? [] : [];
      if (sameName.length > 0) {
        comparison.conflicts.push({
          kind: 'duplicateName',
          id: duplicateNameConflictId(section, entry.code),
          section,
          name: entry.description!.trim(),
          incoming: entry,
          existing: sameName,
        });
        continue;
      }
      comparison.added.push(entry);
      remember(entry);
    }
  }
  return comparison;
}

/**
 * The user's choice for one conflict.
 *
 * For a `definition` conflict (the same code, two meanings):
 * - `keepCurrent`: the team keeps its entry (optionally changed by `editCurrent`).
 * - `takeIncoming`: the incoming definition takes its place (optionally
 *   changed by `editIncoming`, without changing the code).
 * - `keepBoth`: both stay; `editCurrent.code` or `editIncoming.code` must move
 *   one of them to a free code.
 *
 * For a `duplicateName` conflict (a new code, a name already used):
 * - `keepCurrent`: the incoming entry is left out.
 * - `keepBoth`: the incoming entry is added. With no edit, the two codes share
 *   the name. `editCurrent` / `editIncoming` rename one (a typed name) or move
 *   it to a free code.
 *
 * A name typed or taken over that another code of the table already has is
 * refused unless `allowDuplicateName` is set. The exception is `keepBoth` on
 * a `duplicateName` conflict with no typed name: sharing the name is what was
 * chosen.
 */
export interface CodeTableDecision {
  conflictId: string;
  action: 'keepCurrent' | 'takeIncoming' | 'keepBoth';
  /** A change to the team's entry (for `duplicateName`: to the entry that already has the name). */
  editCurrent?: CodeTableEntryEdit;
  /** A change to the incoming entry. */
  editIncoming?: CodeTableEntryEdit;
  /** For a `duplicateName` conflict with several entries already having the name: the one `editCurrent` changes (default: the first). */
  currentCode?: string;
  allowDuplicateName?: boolean;
}

export interface CodeTableDecisionError {
  /** Which entry of the decision is wrong; 'decision' for the decision as a whole. */
  target: 'decision' | 'current' | 'incoming';
  field: CodeTableEditError['field'];
  reason:
    | CodeTableEditError['reason']
    /** The resulting name is already the name of another code (see `allowDuplicateName`). */
    | 'duplicate';
}

export interface CodeTableResolution {
  /**
   * The team table with the new codes merged and the valid decisions applied.
   * Entries of conflicts still pending are as they were.
   */
  tables: DataVolleyCodeTables;
  comparison: CodeTableComparison;
  /** Ids of the conflicts settled by a decision. */
  applied: string[];
  /** Conflicts with no decision, or whose decision was refused: nothing changed for them. */
  pending: CodeTableConflict[];
  /** Why a decision was refused, by conflict id. A decision for a conflict that does not exist is listed too. */
  errors: Array<{ conflictId: string; errors: CodeTableDecisionError[] }>;
  /** Every name the resulting table has on more than one code (accepted ones included), to flag them. */
  duplicateNames: DuplicateNameGroup[];
  /** Whether `tables` differs from the table passed in. */
  changed: boolean;
}

const fromEdit = (target: 'current' | 'incoming', errors: CodeTableEditError[]): CodeTableDecisionError[] => (
  errors.map((error) => ({ target, field: error.field, reason: error.reason }))
);

const notApplicable = (target: CodeTableDecisionError['target'], field: CodeTableDecisionError['field'] = 'entry'): CodeTableDecisionError => (
  { target, field, reason: 'notApplicable' }
);

const hasEdit = (edit: CodeTableEntryEdit | undefined): edit is CodeTableEntryEdit => (
  edit !== undefined && Object.values(edit).some((value) => value !== undefined)
);

function codesOf(definitions: readonly AnyDefinition[], except?: string): Set<string> {
  return new Set(definitions.map((definition) => definition.code).filter((code) => code !== except));
}

/** Codes of `touched` whose name another entry of the list also has. */
function sharesName(definitions: readonly AnyDefinition[], touched: readonly AnyDefinition[]): boolean {
  return touched.some((entry) => {
    const key = normalizeCodeName(entry.description);
    return key !== '' && definitions.some((other) => other !== entry && normalizeCodeName(other.description) === key);
  });
}

/**
 * Applies one decision to the definitions of a table (already holding the
 * automatic additions). Returns the new list, or the errors.
 */
function applyDecision(
  definitions: readonly AnyDefinition[],
  conflict: CodeTableConflict,
  decision: CodeTableDecision,
  incoming: AnyDefinition,
): { definitions: AnyDefinition[] } | { errors: CodeTableDecisionError[] } {
  const section = conflict.section;
  const errors: CodeTableDecisionError[] = [];
  const next = [...definitions];
  const touched: AnyDefinition[] = [];
  const typedName = decision.editCurrent?.description !== undefined || decision.editIncoming?.description !== undefined;
  let checkNames = true;

  if (conflict.kind === 'definition') {
    const index = next.findIndex((definition) => definition.code === conflict.code);
    if (index < 0) return { errors: [{ target: 'current', field: 'entry', reason: 'notFound' }] };
    const others = codesOf(next, conflict.code);
    if (decision.action === 'keepCurrent') {
      if (hasEdit(decision.editIncoming)) errors.push(notApplicable('incoming'));
      if (hasEdit(decision.editCurrent)) {
        errors.push(...fromEdit('current', validateCodeTableEntryEdit(section, decision.editCurrent, others)));
        if (errors.length === 0) {
          next[index] = applyCodeTableEntryEdit(section, next[index], decision.editCurrent);
          touched.push(next[index]);
        }
      }
    } else if (decision.action === 'takeIncoming') {
      if (hasEdit(decision.editCurrent)) errors.push(notApplicable('current'));
      // Another code for the incoming entry would leave the team's entry in place: that is `keepBoth`.
      if (decision.editIncoming?.code !== undefined) errors.push(notApplicable('incoming', 'code'));
      const edit = decision.editIncoming ?? {};
      errors.push(...fromEdit('incoming', validateCodeTableEntryEdit(section, { ...edit, code: undefined }, others)));
      if (errors.length === 0) {
        next[index] = applyCodeTableEntryEdit(section, incoming, edit);
        touched.push(next[index]);
      }
    } else {
      const editCurrent = decision.editCurrent ?? {};
      const editIncoming = decision.editIncoming ?? {};
      errors.push(...fromEdit('current', validateCodeTableEntryEdit(section, editCurrent, others)));
      const movedCurrent = applyCodeTableEntryEdit(section, next[index], editCurrent);
      // The incoming entry must end on a code that neither the table nor the team's entry has.
      const takenForIncoming = new Set([...others, movedCurrent.code]);
      const incomingErrors = validateCodeTableEntryEdit(section, editIncoming, takenForIncoming);
      errors.push(...fromEdit('incoming', incomingErrors));
      if (editIncoming.code === undefined && takenForIncoming.has(incoming.code)) {
        // Neither entry was moved to another code: one code cannot keep two meanings.
        errors.push({ target: 'decision', field: 'code', reason: 'inUse' });
      }
      if (errors.length === 0) {
        const addedIncoming = applyCodeTableEntryEdit(section, incoming, editIncoming);
        next[index] = movedCurrent;
        next.push(addedIncoming);
        touched.push(movedCurrent, addedIncoming);
      }
    }
  } else {
    if (decision.action === 'takeIncoming') return { errors: [notApplicable('decision')] };
    if (decision.action === 'keepCurrent') {
      // The incoming entry is left out: there is nothing to change.
      if (hasEdit(decision.editCurrent)) errors.push(notApplicable('current'));
      if (hasEdit(decision.editIncoming)) errors.push(notApplicable('incoming'));
    } else {
      const targetCode = decision.currentCode?.trim().toUpperCase() ?? conflict.existing[0]?.code;
      const index = next.findIndex((definition) => definition.code === targetCode);
      const isHolder = conflict.existing.some((entry) => entry.code === targetCode);
      let current = index >= 0 ? next[index] : undefined;
      if (hasEdit(decision.editCurrent)) {
        if (!current || !isHolder) {
          errors.push({ target: 'current', field: 'entry', reason: 'notFound' });
        } else {
          // The incoming code counts as taken: the incoming entry is about to use it.
          const taken = codesOf(next, current.code);
          if (decision.editIncoming?.code === undefined) taken.add(incoming.code);
          const currentErrors = validateCodeTableEntryEdit(section, decision.editCurrent, taken);
          errors.push(...fromEdit('current', currentErrors));
          if (currentErrors.length === 0) current = applyCodeTableEntryEdit(section, current, decision.editCurrent);
        }
      }
      const takenForIncoming = codesOf(next, index >= 0 ? next[index].code : undefined);
      if (current) takenForIncoming.add(current.code);
      const editIncoming = decision.editIncoming ?? {};
      errors.push(...fromEdit('incoming', validateCodeTableEntryEdit(section, editIncoming, takenForIncoming)));
      if (editIncoming.code === undefined && takenForIncoming.has(incoming.code)) {
        errors.push({ target: 'incoming', field: 'code', reason: 'inUse' });
      }
      if (errors.length === 0) {
        const addedIncoming = applyCodeTableEntryEdit(section, incoming, editIncoming);
        if (current && index >= 0 && current !== next[index]) {
          next[index] = current;
          touched.push(current);
        }
        next.push(addedIncoming);
        touched.push(addedIncoming);
        // Sharing the name is the choice itself, unless a name was typed.
        checkNames = typedName;
      }
    }
  }

  if (errors.length > 0) return { errors };
  if (checkNames && !decision.allowDuplicateName && sharesName(next, touched)) {
    return { errors: [{ target: 'decision', field: 'description', reason: 'duplicate' }] };
  }
  return { definitions: next };
}

/**
 * The table that results from the incoming one and the user's decisions.
 * With no decisions it is the automatic merge: the new codes are added and
 * every conflict stays pending, the team's entries untouched.
 *
 * Neither table passed in is changed. Decisions are applied in the order of
 * the conflicts; a refused decision leaves its conflict pending and is
 * explained in `errors`.
 */
export function applyCodeTableDecisions(
  current: DataVolleyCodeTables,
  incoming: DataVolleyCodeTables,
  decisions: readonly CodeTableDecision[] = [],
): CodeTableResolution {
  const comparison = compareCodeTables(current, incoming);
  const tables = cloneCodeTables(current);
  const incomingCopy = cloneCodeTables(incoming);
  const incomingDefinition = (section: CodeTableSection, code: string) => (
    (incomingCopy[section] as AnyDefinition[]).find((definition) => definition.code === code)!
  );

  for (const entry of comparison.added) {
    (tables[entry.section] as AnyDefinition[]).push(incomingDefinition(entry.section, entry.code));
  }

  const decisionsById = new Map(decisions.map((decision) => [decision.conflictId, decision] as const));
  const applied: string[] = [];
  const pending: CodeTableConflict[] = [];
  const errors: CodeTableResolution['errors'] = [];

  for (const conflict of comparison.conflicts) {
    const decision = decisionsById.get(conflict.id);
    if (!decision) {
      pending.push(conflict);
      continue;
    }
    const incomingCode = conflict.kind === 'definition' ? conflict.code : conflict.incoming.code;
    const result = applyDecision(
      tables[conflict.section] as AnyDefinition[],
      conflict,
      decision,
      incomingDefinition(conflict.section, incomingCode),
    );
    if ('errors' in result) {
      errors.push({ conflictId: conflict.id, errors: result.errors });
      pending.push(conflict);
      continue;
    }
    (tables as unknown as Record<CodeTableSection, AnyDefinition[]>)[conflict.section] = result.definitions;
    applied.push(conflict.id);
  }

  const known = new Set(comparison.conflicts.map((conflict) => conflict.id));
  for (const decision of decisions) {
    if (!known.has(decision.conflictId)) {
      errors.push({ conflictId: decision.conflictId, errors: [{ target: 'decision', field: 'entry', reason: 'notFound' }] });
    }
  }

  return {
    tables,
    comparison,
    applied,
    pending,
    errors,
    duplicateNames: findDuplicateNames(tables),
    changed: JSON.stringify(tables) !== JSON.stringify(cloneCodeTables(current)),
  };
}
