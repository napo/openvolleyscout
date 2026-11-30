// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The code lists the user saved without giving them to a team (a changed copy
 * of a built-in list made with no team chosen). They are kept among the app
 * assets of the database, so backups save them and cloud sync passes them on
 * (the newer change wins), like the tables of the teams.
 */

import { notifyLocalDataChanged } from '@src/features/sync/cloud/local-change-bus';
import { CODE_TABLE_LIST_ASSET_KIND, readSavedCodeTableList, type SavedCodeTableList } from './code-table-list-record';
import { deleteAppAsset, loadAppAssets, putAppAsset } from '@src/infrastructure/storage/app-asset-storage';

export function newCodeTableListId(): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `code-table-list:${random}`;
}

export async function loadSavedCodeTableLists(): Promise<SavedCodeTableList[]> {
  const records = await loadAppAssets();
  return records
    .map(readSavedCodeTableList)
    .filter((item): item is SavedCodeTableList => item !== null)
    .sort((a, b) => (a.table.name ?? '').localeCompare(b.table.name ?? ''));
}

export async function saveCodeTableList(list: SavedCodeTableList): Promise<void> {
  const written = await putAppAsset({ id: list.id, kind: CODE_TABLE_LIST_ASSET_KIND, value: list.table });
  if (written) notifyLocalDataChanged();
}

export async function deleteCodeTableList(id: string): Promise<void> {
  if (await deleteAppAsset(id)) notifyLocalDataChanged();
}

export type { SavedCodeTableList };
