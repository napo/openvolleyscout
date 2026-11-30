// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What Settings > Code tables shows about a table: the differences between two
 * tables (to compare a team's table with a built-in one) and the table a
 * team's table started from (for "restore"). Pure functions.
 */

import {
  CODE_TABLE_SECTIONS,
  codeDefinitionDifferences,
  compareCodes,
  getBuiltinCodeTable,
  listCodeTableEntries,
  type CodeDefinitionField,
  type CodeTableEntry,
  type CodeTableSection,
  type TeamCodeTableBase,
} from '@src/domain/code-tables';
import type { DataVolleyCodeTables } from '@src/domain/match/code-tables';

export interface CodeTableDiffRow {
  section: CodeTableSection;
  code: string;
  /** The entry of the first table, missing when only the second has the code. */
  left?: CodeTableEntry;
  right?: CodeTableEntry;
  differences: CodeDefinitionField[];
}

/** The codes that one table has and the other has not, or that mean something else, in code order. */
export function diffCodeTables(left: DataVolleyCodeTables, right: DataVolleyCodeTables): CodeTableDiffRow[] {
  const rows: CodeTableDiffRow[] = [];
  const leftEntries = listCodeTableEntries(left);
  const rightEntries = listCodeTableEntries(right);
  for (const section of CODE_TABLE_SECTIONS) {
    const byCode = (entries: CodeTableEntry[]) => new Map(entries.filter((entry) => entry.section === section).map((entry) => [entry.code, entry]));
    const leftByCode = byCode(leftEntries);
    const rightByCode = byCode(rightEntries);
    const codes = [...new Set([...leftByCode.keys(), ...rightByCode.keys()])].sort(compareCodes);
    for (const code of codes) {
      const a = leftByCode.get(code);
      const b = rightByCode.get(code);
      if (a && b) {
        const differences = codeDefinitionDifferences(a, b);
        if (differences.length > 0) rows.push({ section, code, left: a, right: b, differences });
      } else {
        rows.push({ section, code, ...(a ? { left: a } : {}), ...(b ? { right: b } : {}), differences: [] });
      }
    }
  }
  return rows;
}

/**
 * The tables a team table started from, to restore entries: the built-in
 * table, or the tables of the match file it came from when that match is
 * still there. Null when they are not known.
 */
export function baseCodeTables(
  base: TeamCodeTableBase,
  findMatchTables: (matchId: string) => DataVolleyCodeTables | null | undefined,
): DataVolleyCodeTables | null {
  if (base.kind === 'builtin') return getBuiltinCodeTable(base.builtinId).tables;
  if (base.kind === 'dvw' && base.matchId) return findMatchTables(base.matchId) ?? null;
  return null;
}
