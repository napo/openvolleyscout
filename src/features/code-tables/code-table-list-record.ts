// SPDX-License-Identifier: AGPL-3.0-or-later

/** A saved code list as an app asset record (see code-table-list-storage). Pure, no storage. */

import { readTeamCodeTable, type TeamCodeTable } from '@src/domain/code-tables';
import type { AppAssetRecord } from '@src/infrastructure/db/match-project-db';

export const CODE_TABLE_LIST_ASSET_KIND = 'codeTableList' as const;
const ID_PREFIX = 'code-table-list:';

export interface SavedCodeTableList {
  id: string;
  table: TeamCodeTable;
}

export const isCodeTableListAssetId = (id: string): boolean => id.startsWith(ID_PREFIX);

/** A saved list from an app asset record, or null when it is not one this version can read. */
export function readSavedCodeTableList(record: Pick<AppAssetRecord, 'id' | 'kind' | 'value'>): SavedCodeTableList | null {
  if (record.kind !== CODE_TABLE_LIST_ASSET_KIND || !isCodeTableListAssetId(record.id)) return null;
  const table = readTeamCodeTable(record.value);
  return table ? { id: record.id, table } : null;
}

