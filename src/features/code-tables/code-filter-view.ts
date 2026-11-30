// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a Base (setter calls) or Combination filter shows, from the codes the team tables offer
 * and the codes found in the chosen data.
 *
 * - With `onlyCodesInData` (the default) a code is shown when it occurs in the data; the codes of
 *   the tables that do not are hidden and counted, so the filter can say so.
 * - Without it every code of the tables is shown, plus the codes of the data no table has.
 * - A chosen code is always shown, so a filter never keeps filtering on something hidden.
 *
 * The meaning of each code comes only from the tables. When the tables in use disagree, the first
 * table's meaning is used and `disagreement` is set, so the filter can point to the conflict list.
 */

import type { CodeOptions, CodeTableEntry } from '@src/domain/code-tables';
import { sortAttackCodes } from '@src/features/analytics/attack-context/attack-codes';

export type CodeFilterSection = 'setterCalls' | 'combinationCodes';

export interface CodeFilterView {
  codes: string[];
  definitions: ReadonlyMap<string, CodeTableEntry | null>;
  /** Codes of the tables not shown because the data has none of them. */
  hiddenCount: number;
  /** The tables in use give some shown code different meanings. */
  disagreement: boolean;
}

export function buildCodeFilterView(
  section: CodeFilterSection,
  options: CodeOptions | null,
  dataCodes: readonly string[],
  selected: readonly string[],
  onlyCodesInData: boolean,
): CodeFilterView {
  const offered = options ? options[section] : [];
  const inData = new Set(dataCodes);
  const shown = new Set<string>([...dataCodes, ...selected]);
  let hiddenCount = 0;
  for (const option of offered) {
    if (shown.has(option.code)) continue;
    if (onlyCodesInData) hiddenCount += 1;
    else shown.add(option.code);
  }
  const codes = sortAttackCodes(shown);
  const definitions = new Map<string, CodeTableEntry | null>();
  let disagreement = false;
  for (const code of codes) {
    const option = offered.find((item) => item.code === code);
    definitions.set(code, option?.definition ?? option?.definitions[0]?.definition ?? null);
    if (option?.disagreement && (inData.has(code) || !onlyCodesInData)) disagreement = true;
  }
  return { codes, definitions, hiddenCount, disagreement };
}
