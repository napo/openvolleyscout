// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The entries of a code table read one by one: what a code means (for the
 * names and tooltips of the filters), whether two definitions are the same,
 * which names are used twice, and the edit of one entry.
 *
 * Everything shown about a code comes from the fields of its table row:
 * description, start zone, ball type and served attacker. Nothing is invented
 * here: a code that is in no table has no meaning (`findCodeDefinition`
 * gives null) and is shown by its code only.
 *
 * Pure functions, no storage. Runs under ts-node too: relative imports only.
 */

import {
  ATTACK_BALL_TYPES,
  isSetterCallCode,
  normalizeTouchCode,
  type AttackCombinationDefinition,
  type DataVolleyCodeTables,
  type SetterCallDefinition,
} from '../match/code-tables';

/** The two tables: attack combinations (X5, V6, C1, ...) and setter calls (K1, K7, ...). */
export type CodeTableSection = 'attackCombinations' | 'setterCalls';

export const CODE_TABLE_SECTIONS: readonly CodeTableSection[] = ['attackCombinations', 'setterCalls'];

/** The fields that make the meaning of a code. */
export type CodeDefinitionField = 'description' | 'startZone' | 'ballType' | 'targetAttacker';

/** Served attacker letters of DataVolley: front, back, center, pipe, setter, none. */
export const SERVED_ATTACKERS = ['F', 'B', 'C', 'P', 'S', '-'] as const;

/**
 * What a code means, as its table row says. A setter call has only a
 * description; an attack combination also has a start zone, a ball type and a
 * served attacker. A field the row leaves empty is undefined.
 */
export interface CodeTableEntry {
  section: CodeTableSection;
  code: string;
  description?: string;
  /** DataVolley zone the attack starts from (1-9). */
  startZone?: number;
  /** Ball type letter (H, M, Q, T, U, N, O). */
  ballType?: string;
  /** Served attacker letter (F, B, C, P, S or "-"). */
  targetAttacker?: string;
}

type AnyDefinition = AttackCombinationDefinition | SetterCallDefinition;

/** The table a code belongs to: K codes are setter calls, the others attack combinations. */
export function sectionOfCode(code: string | null | undefined): CodeTableSection {
  return isSetterCallCode(code) ? 'setterCalls' : 'attackCombinations';
}

export function toCodeTableEntry(section: CodeTableSection, definition: AnyDefinition): CodeTableEntry {
  const entry: CodeTableEntry = { section, code: definition.code };
  if (definition.description) entry.description = definition.description;
  if (section === 'attackCombinations') {
    const combination = definition as AttackCombinationDefinition;
    if (combination.startZone !== undefined) entry.startZone = combination.startZone;
    if (combination.ballType) entry.ballType = combination.ballType;
    if (combination.targetAttacker) entry.targetAttacker = combination.targetAttacker;
  }
  return entry;
}

/** Every entry of the two tables, attack combinations first, in table order. */
export function listCodeTableEntries(tables: DataVolleyCodeTables): CodeTableEntry[] {
  return CODE_TABLE_SECTIONS.flatMap((section) => (
    (tables[section] as AnyDefinition[]).map((definition) => toCodeTableEntry(section, definition))
  ));
}

/** What `code` means in these tables, or null when they do not have it. */
export function findCodeDefinition(tables: DataVolleyCodeTables, code: string | null | undefined): CodeTableEntry | null {
  const normalized = normalizeTouchCode(code);
  if (!normalized) return null;
  const section = sectionOfCode(normalized);
  const definition = (tables[section] as AnyDefinition[]).find((item) => item.code === normalized);
  return definition ? toCodeTableEntry(section, definition) : null;
}

/**
 * A name as it is compared: trimmed, single spaces, upper case. "Quick 4" and
 * "QUICK  4" are the same name. Empty for a missing name.
 */
export function normalizeCodeName(name: string | null | undefined): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
}

/** The fields in which two definitions of a code differ (names compared as `normalizeCodeName`). */
export function codeDefinitionDifferences(left: CodeTableEntry, right: CodeTableEntry): CodeDefinitionField[] {
  const differences: CodeDefinitionField[] = [];
  if (normalizeCodeName(left.description) !== normalizeCodeName(right.description)) differences.push('description');
  if (left.startZone !== right.startZone) differences.push('startZone');
  if ((left.ballType ?? '') !== (right.ballType ?? '')) differences.push('ballType');
  if ((left.targetAttacker ?? '') !== (right.targetAttacker ?? '')) differences.push('targetAttacker');
  return differences;
}

export function sameCodeDefinition(left: CodeTableEntry, right: CodeTableEntry): boolean {
  return left.section === right.section && codeDefinitionDifferences(left, right).length === 0;
}

export interface DuplicateNameGroup {
  section: CodeTableSection;
  /** The name as written by the first code that has it. */
  name: string;
  /** The codes of that table sharing the name, in table order (two or more). */
  codes: string[];
}

/**
 * The names used by more than one code of the same table. The two tables are
 * looked at apart: a setter call and an attack combination often share a name
 * ("FAST" for KF and CF) and that is not a duplicate. Entries with no name
 * never count.
 */
export function findDuplicateNames(tables: DataVolleyCodeTables): DuplicateNameGroup[] {
  const groups: DuplicateNameGroup[] = [];
  for (const section of CODE_TABLE_SECTIONS) {
    const byName = new Map<string, DuplicateNameGroup>();
    for (const definition of tables[section] as AnyDefinition[]) {
      const key = normalizeCodeName(definition.description);
      if (!key) continue;
      const group = byName.get(key);
      if (group) group.codes.push(definition.code);
      else byName.set(key, { section, name: definition.description!.trim(), codes: [definition.code] });
    }
    for (const group of byName.values()) {
      if (group.codes.length > 1) groups.push(group);
    }
  }
  return groups;
}

/**
 * Whether `code` can be a code of that table: "K" and one letter or digit for
 * a setter call; two letters or digits, not starting with "K", for an attack
 * combination. Expects the code already trimmed and upper-cased.
 */
export function isValidCodeForSection(section: CodeTableSection, code: string): boolean {
  if (section === 'setterCalls') return /^K[A-Z0-9]$/.test(code);
  return /^[A-Z0-9]{2}$/.test(code) && !code.startsWith('K');
}

/**
 * A change to one entry. Only the fields present change; null empties the
 * start zone, the ball type or the served attacker. This is the way out of a
 * conflict that cannot be settled by choosing one of two definitions (the
 * same name on two codes, two meanings wanted for one code): it is not a
 * general editor, and it never changes the tables kept by the matches.
 */
export interface CodeTableEntryEdit {
  /** Moves the entry to another code, which must be free in its table. */
  code?: string;
  /** The typed name. */
  description?: string;
  startZone?: number | null;
  ballType?: string | null;
  targetAttacker?: string | null;
}

export interface CodeTableEditError {
  field: 'entry' | 'code' | CodeDefinitionField;
  reason:
    /** No entry with that code in the table. */
    | 'notFound'
    /** The code is not "K" + one character (setter call) or two characters (attack combination). */
    | 'invalidFormat'
    /** Another entry of the table already has the code. */
    | 'inUse'
    /** A typed name cannot be empty. */
    | 'empty'
    /** Not a zone 1-9, a ball type letter, a served attacker letter, or a name with ";" or a line break. */
    | 'invalidValue'
    /** Setter calls have no start zone, ball type or served attacker. */
    | 'notApplicable';
}

const hasOwn = (edit: CodeTableEntryEdit, field: keyof CodeTableEntryEdit) => edit[field] !== undefined;

/**
 * Checks an edit of an entry of `section`. `takenCodes` are the codes of the
 * other entries of the table (not the entry's own code). Returns the errors;
 * none means the edit can be applied.
 */
export function validateCodeTableEntryEdit(
  section: CodeTableSection,
  edit: CodeTableEntryEdit,
  takenCodes: ReadonlySet<string>,
): CodeTableEditError[] {
  const errors: CodeTableEditError[] = [];
  if (hasOwn(edit, 'code')) {
    const code = normalizeTouchCode(edit.code) ?? '';
    if (!isValidCodeForSection(section, code)) errors.push({ field: 'code', reason: 'invalidFormat' });
    else if (takenCodes.has(code)) errors.push({ field: 'code', reason: 'inUse' });
  }
  if (hasOwn(edit, 'description')) {
    const description = (edit.description ?? '').trim();
    if (!description) errors.push({ field: 'description', reason: 'empty' });
    // The rows are ";" separated: a name with one would not be a single field.
    else if (/[;\r\n]/.test(description)) errors.push({ field: 'description', reason: 'invalidValue' });
  }
  const combinationOnly: Array<[CodeDefinitionField, (value: unknown) => boolean]> = [
    ['startZone', (value) => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 9],
    ['ballType', (value) => typeof value === 'string' && (ATTACK_BALL_TYPES as readonly string[]).includes(value.trim().toUpperCase())],
    ['targetAttacker', (value) => typeof value === 'string' && (SERVED_ATTACKERS as readonly string[]).includes(value.trim().toUpperCase())],
  ];
  for (const [field, isValid] of combinationOnly) {
    if (!hasOwn(edit, field as keyof CodeTableEntryEdit)) continue;
    const value = edit[field as keyof CodeTableEntryEdit];
    if (section === 'setterCalls') errors.push({ field, reason: 'notApplicable' });
    else if (value !== null && !isValid(value)) errors.push({ field, reason: 'invalidValue' });
  }
  return errors;
}

function setRawField(rawFields: string[], index: number, value: string): void {
  while (rawFields.length <= index) rawFields.push('');
  rawFields[index] = value;
}

/**
 * The definition with the edit applied (an edit already checked with
 * `validateCodeTableEntryEdit`). The raw row is kept in step with the fields,
 * so reading the row again gives the same definition.
 */
export function applyCodeTableEntryEdit<T extends AnyDefinition>(
  section: CodeTableSection,
  definition: T,
  edit: CodeTableEntryEdit,
): T {
  const next = { ...definition, rawFields: [...definition.rawFields] } as T;
  if (edit.code !== undefined) {
    next.code = normalizeTouchCode(edit.code) ?? definition.code;
    setRawField(next.rawFields, 0, next.code);
  }
  if (edit.description !== undefined) {
    next.description = edit.description.trim();
    setRawField(next.rawFields, section === 'setterCalls' ? 2 : 4, next.description);
  }
  if (section === 'attackCombinations') {
    const combination = next as AttackCombinationDefinition;
    if (edit.startZone !== undefined) {
      if (edit.startZone === null) delete combination.startZone;
      else combination.startZone = edit.startZone;
      setRawField(combination.rawFields, 1, edit.startZone === null ? '' : String(edit.startZone));
    }
    if (edit.ballType !== undefined) {
      if (edit.ballType === null) delete combination.ballType;
      else combination.ballType = edit.ballType.trim().toUpperCase();
      setRawField(combination.rawFields, 3, combination.ballType ?? '');
    }
    if (edit.targetAttacker !== undefined) {
      if (edit.targetAttacker === null) delete combination.targetAttacker;
      else combination.targetAttacker = edit.targetAttacker.trim().toUpperCase();
      setRawField(combination.rawFields, 8, combination.targetAttacker ?? '');
    }
  }
  return next;
}

export function cloneCodeTables(tables: DataVolleyCodeTables): DataVolleyCodeTables {
  return {
    attackCombinations: tables.attackCombinations.map((definition) => ({ ...definition, rawFields: [...definition.rawFields] })),
    setterCalls: tables.setterCalls.map((definition) => ({ ...definition, rawFields: [...definition.rawFields] })),
  };
}

export type CodeTableEditResult =
  | {
    ok: true;
    /** A new table with the entry changed; the one passed in is not touched. */
    tables: DataVolleyCodeTables;
    entry: CodeTableEntry;
    /** Flagged, not refused: the names now used by more than one code, when the edited entry is one of them. */
    duplicateNames: DuplicateNameGroup[];
  }
  | { ok: false; errors: CodeTableEditError[] };

/**
 * Edits one entry of a table: a new name, another free code, another start
 * zone, ball type or served attacker. Refused (nothing changes) when the code
 * has the wrong form or is taken, the name is empty, or a value is not one
 * DataVolley knows. A name that another code of the table already has is
 * accepted and flagged in `duplicateNames`, for the user to decide.
 */
export function editCodeTableEntry(
  tables: DataVolleyCodeTables,
  section: CodeTableSection,
  code: string,
  edit: CodeTableEntryEdit,
): CodeTableEditResult {
  const current = normalizeTouchCode(code);
  const definitions = tables[section] as AnyDefinition[];
  const index = definitions.findIndex((definition) => definition.code === current);
  if (index < 0) return { ok: false, errors: [{ field: 'entry', reason: 'notFound' }] };
  const takenCodes = new Set(definitions.filter((_, position) => position !== index).map((definition) => definition.code));
  const errors = validateCodeTableEntryEdit(section, edit, takenCodes);
  if (errors.length > 0) return { ok: false, errors };
  const next = cloneCodeTables(tables);
  const edited = applyCodeTableEntryEdit(section, (next[section] as AnyDefinition[])[index], edit);
  (next[section] as AnyDefinition[])[index] = edited;
  return {
    ok: true,
    tables: next,
    entry: toCodeTableEntry(section, edited),
    duplicateNames: findDuplicateNames(next).filter((group) => group.section === section && group.codes.includes(edited.code)),
  };
}

/** Codes in display order, as the filter chips sort them (K2 before K10, X5 before X9). */
export function compareCodes(left: string, right: string): number {
  return left.localeCompare(right, undefined, { numeric: true });
}

/**
 * Adds an entry to a table (the table editor). `edit.code` is required, and
 * for a name `edit.description`. Refused like `editCodeTableEntry`: a code of
 * the wrong form or already taken, an empty name, an unknown value. A name
 * already used by another code is accepted and flagged.
 */
export function addCodeTableEntry(
  tables: DataVolleyCodeTables,
  section: CodeTableSection,
  edit: CodeTableEntryEdit,
): CodeTableEditResult {
  const definitions = tables[section] as AnyDefinition[];
  const errors = validateCodeTableEntryEdit(
    section,
    { ...edit, code: edit.code ?? '', description: edit.description ?? '' },
    new Set(definitions.map((definition) => definition.code)),
  );
  if (errors.length > 0) return { ok: false, errors };
  const code = normalizeTouchCode(edit.code) ?? '';
  const next = cloneCodeTables(tables);
  const added = applyCodeTableEntryEdit(section, { code, rawFields: [code] } as AnyDefinition, { ...edit, code });
  (next[section] as AnyDefinition[]).push(added);
  return {
    ok: true,
    tables: next,
    entry: toCodeTableEntry(section, added),
    duplicateNames: findDuplicateNames(next).filter((group) => group.section === section && group.codes.includes(added.code)),
  };
}

export type CodeTableRemoveResult =
  | { ok: true; tables: DataVolleyCodeTables }
  | { ok: false; errors: CodeTableEditError[] };

/** Removes an entry from a table (the table editor). Refused when the code is not there. */
export function deleteCodeTableEntry(
  tables: DataVolleyCodeTables,
  section: CodeTableSection,
  code: string,
): CodeTableRemoveResult {
  const normalized = normalizeTouchCode(code);
  if (!(tables[section] as AnyDefinition[]).some((definition) => definition.code === normalized)) {
    return { ok: false, errors: [{ field: 'entry', reason: 'notFound' }] };
  }
  const next = cloneCodeTables(tables);
  (next as unknown as Record<CodeTableSection, AnyDefinition[]>)[section] = (next[section] as AnyDefinition[])
    .filter((definition) => definition.code !== normalized);
  return { ok: true, tables: next };
}

/**
 * Puts back the row of `base` (the table the team table started from) for
 * `code`: replaces the team's entry with that code, or adds it when the team
 * table no longer has it. Refused when the base has no such code.
 */
export function restoreCodeTableEntry(
  tables: DataVolleyCodeTables,
  base: DataVolleyCodeTables,
  section: CodeTableSection,
  code: string,
): CodeTableEditResult {
  const normalized = normalizeTouchCode(code);
  const original = (base[section] as AnyDefinition[]).find((definition) => definition.code === normalized);
  if (!original) return { ok: false, errors: [{ field: 'entry', reason: 'notFound' }] };
  const next = cloneCodeTables(tables);
  const copy = { ...original, rawFields: [...original.rawFields] };
  const list = next[section] as AnyDefinition[];
  const index = list.findIndex((definition) => definition.code === normalized);
  if (index >= 0) list[index] = copy;
  else list.push(copy);
  return {
    ok: true,
    tables: next,
    entry: toCodeTableEntry(section, copy),
    duplicateNames: findDuplicateNames(next).filter((group) => group.section === section && group.codes.includes(copy.code)),
  };
}
