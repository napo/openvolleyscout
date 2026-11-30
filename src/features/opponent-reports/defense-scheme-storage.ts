// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The coach's last defence scheme layout of each group, kept among the app assets of the
 * database, so it is saved in backups and passed on by cloud sync (the newer change wins).
 */
import { notifyLocalDataChanged } from '@src/features/sync/cloud/local-change-bus';
import { matchProjectDb } from '@src/infrastructure/db/match-project-db';
import { deleteAppAsset, putAppAsset } from '@src/infrastructure/storage/app-asset-storage';
import {
  DEFENSE_SCHEME_ASSET_KIND,
  defenseSchemeAssetId,
  mergeDefenseSchemeSlots,
  parseDefenseSchemeSlots,
  type DefenseSchemeGroup,
  type DefenseSchemeSlot,
} from './model/defense-scheme';

/** The saved slots of a group (empty when the factory layout is used). */
export async function loadDefenseSchemeSlots(group: DefenseSchemeGroup): Promise<DefenseSchemeSlot[]> {
  const record = await matchProjectDb.appAssets.get(defenseSchemeAssetId(group));
  return record && record.kind === DEFENSE_SCHEME_ASSET_KIND ? parseDefenseSchemeSlots(record.value) : [];
}

/** Saves these slots over the saved layout of the group, no question asked. Returns whether it wrote. */
export async function saveDefenseSchemeSlots(group: DefenseSchemeGroup, changed: readonly DefenseSchemeSlot[]): Promise<boolean> {
  if (changed.length === 0) return false;
  const slots = mergeDefenseSchemeSlots(await loadDefenseSchemeSlots(group), changed);
  const written = await putAppAsset({ id: defenseSchemeAssetId(group), kind: DEFENSE_SCHEME_ASSET_KIND, value: { slots } });
  if (written) notifyLocalDataChanged();
  return written;
}

/** Back to the factory layout for new schemes of the group (drawings already made keep theirs). */
export async function resetDefenseScheme(group: DefenseSchemeGroup): Promise<boolean> {
  const removed = await deleteAppAsset(defenseSchemeAssetId(group));
  if (removed) notifyLocalDataChanged();
  return removed;
}
