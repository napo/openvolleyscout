// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Core cloud synchronisation round:
 * download the remote `.ovs` archive, merge it with the local archive against
 * the recorded base, apply incoming changes locally, and upload the merged
 * archive conditionally when it differs from the remote version. If another
 * device updated the remote file in the meantime, retry up to 3 times.
 */

import type { CloudAuth } from './auth';
import {
  type CloudSnapshot,
  EMPTY_CLOUD_SNAPSHOT,
  type SnapshotDiff,
  type SyncBase,
  diffCloudSnapshots,
  mergeCloudSnapshots,
  snapshotStamps,
} from './merge';
import type { DeviceInfo } from './device';
import { EMPTY_PRESENCE, type PresenceResult, type ScoutingIntent, resolvePresence } from './presence';
import { type RemoteFile, type RemoteStorage, StorageError } from './storage';
import type { RoundOffload } from './round-offload';
import type { Presence } from './presence';
import { getOrCreateDeviceId } from '../ovs-bundle/device-id';

// The `.ovs` codec (Arrow tables in a zip) is several hundred KB and only needed
// once a sync round actually runs, so it is fetched then instead of at startup.
let cloudFileCodec: Promise<typeof import('./file')> | null = null;
function loadCloudFileCodec(): Promise<typeof import('./file')> {
  cloudFileCodec ??= import('./file').catch((error) => {
    cloudFileCodec = null;
    throw error;
  });
  return cloudFileCodec;
}

export interface CloudSyncArchive {
  /** Everything sync copies, read in one transaction. */
  snapshot(): Promise<CloudSnapshot>;
  /**
   * Writes what a round brought. A record whose stamp on this device differs
   * from `read` (changed or deleted here after the snapshot) is left alone:
   * the next round passes it on. Returns how many changes were written.
   */
  applySync(diff: SnapshotDiff, read: ReadonlyMap<string, string>): Promise<number>;
  getMeta<T>(key: string): Promise<T | null>;
  setMeta(key: string, value: unknown): Promise<void>;
  /**
   * Where the heavy part of a round can run off the page (a Web Worker that
   * reads the same database). Null or missing: the round does it here.
   */
  offload?: () => RoundOffload | null;
}

export interface SyncDependencies {
  readonly archive: CloudSyncArchive;
  readonly auth: CloudAuth;
  readonly storage: (accessToken: string) => RemoteStorage;
  readonly newId?: () => string;
  readonly now?: () => Date;
  /** Scouting claims and the device list; without it the file's presence is kept as is. */
  readonly presence?: PresenceDependencies;
}

export interface PresenceDependencies {
  readonly self: () => Promise<DeviceInfo>;
  readonly intent: () => ScoutingIntent;
  readonly takeoverMs: () => number;
  /** Called with the claims as written to (or found in) the file at the end of the round. */
  readonly onResolved: (result: PresenceResult) => void;
}

export interface SyncOutcome {
  /** False when no access token could be obtained without prompting the user. */
  readonly done: boolean;
  /** Number of local record changes applied from remote. */
  readonly received: number;
  readonly uploaded: boolean;
  /** Matches edited on two devices concurrently: older version kept as a copy. */
  readonly conflicts: number;
}

export const META = {
  enabled: 'sync.enabled',
  base: 'sync.base',
  fileId: 'sync.fileId',
  lastSyncedAt: 'sync.lastSyncedAt',
  provider: 'sync.provider',
} as const;

const ATTEMPTS = 3;

const defaultNewId = () => `match-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export async function synchronise(deps: SyncDependencies, interactive = false): Promise<SyncOutcome> {
  const { archive, auth, storage } = deps;
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? defaultNewId;

  for (let retryAuth = true; ; retryAuth = false) {
    const token = await auth.token(interactive);
    if (!token) return { done: false, received: 0, uploaded: false, conflicts: 0 };
    try {
      return await round(storage(token));
    } catch (e) {
      // An access token refused before expiry: invalidate and retry once.
      if (e instanceof StorageError && e.status === 401 && retryAuth) {
        auth.invalidate();
        continue;
      }
      throw e;
    }
  }

  async function round(client: RemoteStorage): Promise<SyncOutcome> {
    const { readCloudSyncFile, writeCloudSyncFile } = await loadCloudFileCodec();
    const self = deps.presence ? await deps.presence.self() : null;
    let received = 0;
    let conflicts = 0;
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const knownId = await archive.getMeta<string>(META.fileId);
      const knownVersion = knownId ? await client.version(knownId) : null;
      let file: RemoteFile | null = knownId && knownVersion
        ? { id: knownId, version: knownVersion }
        : await client.findArchive();
      const remoteBytes = file ? await client.download(file.id) : null;
      const base = (await archive.getMeta<SyncBase>(META.base)) ?? {};
      const at = now();
      const resolve = (remotePresence: Presence) => (deps.presence && self
        ? resolvePresence(remotePresence, self, deps.presence.intent(), at, deps.presence.takeoverMs())
        : null);

      // Everything is worked out (and the file to upload written) before anything is saved,
      // so a failure of the worker leaves no half-applied round: the page then does it all.
      // Ids made for the worker's conflict copies are used again, in order, if the page takes over.
      const ids: string[] = [];
      const offload = archive.offload?.() ?? null;
      const work = (offload && await computeOffloaded(offload, ids, remoteBytes, base, at, resolve, !file))
        ?? await computeHere(readCloudSyncFile, writeCloudSyncFile, ids.slice(), remoteBytes, base, at, resolve, !file);
      conflicts += work.conflicts;

      const { toLocal, presence, upload, bytes } = work;
      if (toLocal.changed) received += await archive.applySync(toLocal, work.localStamps);

      if (upload) {
        // Record remote stamps as merged even if the upload fails later, so they do not re-conflict.
        await archive.setMeta(META.base, { ...base, ...Object.fromEntries(work.remoteStamps) });
        if (file) {
          const updated = await client.update(file.id, bytes!, file.version);
          if (!updated) continue;
          file = updated;
        } else {
          file = await client.create(bytes!);
        }
      }
      await archive.setMeta(META.fileId, file!.id);
      await archive.setMeta(META.base, work.nextBase);
      await archive.setMeta(META.lastSyncedAt, at.toISOString());
      if (presence) deps.presence!.onResolved(presence);
      return { done: true, received, uploaded: upload, conflicts };
    }
    throw new Error('sync: the remote file keeps changing');
  }

  /** The round's work on this page: what rounds always did, in the same order. */
  async function computeHere(
    readCloudSyncFile: (bytes: Uint8Array) => CloudSnapshot,
    writeCloudSyncFile: (snapshot: CloudSnapshot, presence: Presence) => Uint8Array,
    madeIds: string[],
    remoteBytes: Uint8Array | null,
    base: SyncBase,
    at: Date,
    resolve: (remotePresence: Presence) => PresenceResult | null,
    noFile: boolean,
  ): Promise<RoundWork> {
    const remote = remoteBytes ? readCloudSyncFile(remoteBytes) : EMPTY_CLOUD_SNAPSHOT;
    const local = await archive.snapshot();
    const { merged, base: nextBase, conflicts } = mergeCloudSnapshots(local, remote, base, () => madeIds.shift() ?? newId(), at);
    const toLocal = diffCloudSnapshots(local, merged);
    const remotePresence = remote.presence ?? EMPTY_PRESENCE;
    const presence = resolve(remotePresence);
    const upload = noFile || diffCloudSnapshots(remote, merged).changed || Boolean(presence?.changed);
    return {
      toLocal,
      localStamps: snapshotStamps(local),
      remoteStamps: snapshotStamps(remote),
      nextBase,
      conflicts,
      presence,
      upload,
      bytes: upload ? writeCloudSyncFile(merged, presence?.presence ?? remotePresence) : null,
    };
  }

  /** The same work in the worker; null when the worker is unavailable or failed. */
  async function computeOffloaded(
    offload: RoundOffload,
    ids: string[],
    remoteBytes: Uint8Array | null,
    base: SyncBase,
    at: Date,
    resolve: (remotePresence: Presence) => PresenceResult | null,
    noFile: boolean,
  ): Promise<RoundWork | null> {
    try {
      for (let tries = 0; tries < 3; tries += 1) {
        const result = await offload.prepare({ remote: remoteBytes, base, at: at.toISOString(), ids });
        if (result.needIds !== undefined) {
          // Conflict copies need new ids: made here, in the order the merge asks for them.
          while (ids.length < result.needIds) ids.push(newId());
          continue;
        }
        const presence = resolve(result.remotePresence);
        const upload = noFile || result.remoteChanged || Boolean(presence?.changed);
        const bytes = upload
          ? await offload.encode(presence?.presence ?? result.remotePresence, getOrCreateDeviceId())
          : null;
        return {
          toLocal: result.toLocal,
          localStamps: new Map(result.localStamps),
          remoteStamps: new Map(result.remoteStamps),
          nextBase: result.nextBase,
          conflicts: result.conflicts,
          presence,
          upload,
          bytes,
        };
      }
      return null;
    } catch (error) {
      console.warn('[OpenVolleyScout] Sync worker unavailable, syncing on the page:', error);
      return null;
    } finally {
      offload.release();
    }
  }
}

interface RoundWork {
  readonly toLocal: SnapshotDiff;
  readonly localStamps: ReadonlyMap<string, string>;
  readonly remoteStamps: ReadonlyMap<string, string>;
  readonly nextBase: SyncBase;
  readonly conflicts: number;
  readonly presence: PresenceResult | null;
  readonly upload: boolean;
  readonly bytes: Uint8Array | null;
}

/** Forgets remote file id, sync base, and provider so the next connection starts fresh. */
export async function forgetSync(archive: CloudSyncArchive): Promise<void> {
  await archive.setMeta(META.fileId, null);
  await archive.setMeta(META.base, {});
  await archive.setMeta(META.lastSyncedAt, null);
  await archive.setMeta(META.provider, null);
}
