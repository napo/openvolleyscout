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
  cleanDefenseSchemeName,
  defenseSchemeAssetId,
  mergeDefenseSchemeSlots,
  parseDefenseSchemeObjects,
  namedDefenseSchemeAssetId,
  parseDefenseSchemeName,
  parseDefenseSchemeSlots,
  type DefenseSchemeGroup,
  type DefenseSchemeObject,
  type DefenseSchemeSlot,
} from './model/defense-scheme';

/** The saved slots of a group (empty when the factory layout is used). */
export async function loadDefenseSchemeSlots(group: DefenseSchemeGroup): Promise<DefenseSchemeSlot[]> {
  const record = await matchProjectDb.appAssets.get(defenseSchemeAssetId(group));
  return record && record.kind === DEFENSE_SCHEME_ASSET_KIND ? parseDefenseSchemeSlots(record.value) : [];
}

/** The default of a group: the dots and the objects the coach chose to keep (the factory dots when nothing was saved). */
export async function loadDefenseSchemeDefault(group: DefenseSchemeGroup): Promise<{ slots: DefenseSchemeSlot[]; objects: DefenseSchemeObject[] }> {
  const record = await matchProjectDb.appAssets.get(defenseSchemeAssetId(group));
  const valid = record && record.kind === DEFENSE_SCHEME_ASSET_KIND;
  return { slots: valid ? parseDefenseSchemeSlots(record.value) : [], objects: valid ? parseDefenseSchemeObjects(record.value) : [] };
}

/** Makes this layout the default of the group, replacing the previous one. Only on the coach's request. */
export async function saveDefenseSchemeDefault(group: DefenseSchemeGroup, slots: readonly DefenseSchemeSlot[], objects: readonly DefenseSchemeObject[]): Promise<boolean> {
  if (slots.length === 0) return false;
  const written = await putAppAsset({ id: defenseSchemeAssetId(group), kind: DEFENSE_SCHEME_ASSET_KIND, value: { slots: [...slots], objects: [...objects] } });
  if (written) notifyLocalDataChanged();
  return written;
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

/** A scheme saved under a name. */
export interface NamedDefenseScheme {
  id: string;
  name: string;
  slots: DefenseSchemeSlot[];
  /** Text, areas and arrows saved with the scheme (none for older ones). */
  objects: DefenseSchemeObject[];
}

/** The schemes saved under a name for a group, by name. The last layout of the group is not among them. */
export async function listNamedDefenseSchemes(group: DefenseSchemeGroup): Promise<NamedDefenseScheme[]> {
  const prefix = `${defenseSchemeAssetId(group)}:`;
  const records = await matchProjectDb.appAssets.where('id').startsWith(prefix).toArray();
  return records
    .filter((record) => record.kind === DEFENSE_SCHEME_ASSET_KIND)
    .flatMap((record) => {
      const name = parseDefenseSchemeName(record.value);
      return name ? [{ id: record.id, name, slots: parseDefenseSchemeSlots(record.value), objects: parseDefenseSchemeObjects(record.value) }] : [];
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

/** Saves the slots under a name for the group (the same name replaces the scheme). Returns the id, or null without a name. */
export async function saveNamedDefenseScheme(group: DefenseSchemeGroup, rawName: string, slots: readonly DefenseSchemeSlot[], objects: readonly DefenseSchemeObject[] = []): Promise<string | null> {
  const name = cleanDefenseSchemeName(rawName);
  if (!name || slots.length === 0) return null;
  const id = namedDefenseSchemeAssetId(group, name);
  await putAppAsset({ id, kind: DEFENSE_SCHEME_ASSET_KIND, value: { name, slots: [...slots], objects: [...objects] } });
  notifyLocalDataChanged();
  return id;
}

export async function deleteNamedDefenseScheme(id: string): Promise<boolean> {
  const removed = await deleteAppAsset(id);
  if (removed) notifyLocalDataChanged();
  return removed;
}
