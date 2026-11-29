// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The CPU-heavy part of a sync round (read the local archive, decode the
 * remote file, merge, diff, encode the file to upload), with no network and no
 * writes, so it can run in a Web Worker. It calls exactly the functions the
 * in-thread round calls, in the same order and with the same inputs, so the
 * results are the same.
 */

import { readCloudSyncFile, writeCloudSyncFile } from './file';
import {
  type CloudSnapshot,
  EMPTY_CLOUD_SNAPSHOT,
  type SnapshotDiff,
  type SyncBase,
  diffCloudSnapshots,
  mergeCloudSnapshots,
  snapshotStamps,
} from './merge';
import { EMPTY_PRESENCE, type Presence } from './presence';

export interface PrepareRequest {
  /** The remote file as downloaded, or null when there is none yet. */
  readonly remote: Uint8Array | null;
  readonly base: SyncBase;
  /** ISO time of the round. */
  readonly at: string;
  /** Ids for the conflict copies, used in order. */
  readonly ids: readonly string[];
}

export type PrepareResult =
  | { readonly needIds: number }
  | {
    readonly needIds?: undefined;
    readonly toLocal: SnapshotDiff;
    readonly localStamps: [string, string][];
    readonly remoteStamps: [string, string][];
    readonly remotePresence: Presence;
    readonly nextBase: SyncBase;
    readonly conflicts: number;
    /** True when the merged archive differs from the remote file. */
    readonly remoteChanged: boolean;
  };

export interface RoundCore {
  prepare(request: PrepareRequest): Promise<PrepareResult>;
  /** Encodes the archive merged by the last `prepare`. */
  encode(presence: Presence | null, deviceId: string): Uint8Array;
  release(): void;
}

export function createRoundCore(readSnapshot: () => Promise<CloudSnapshot>): RoundCore {
  let merged: CloudSnapshot | null = null;
  let remotePresence: Presence = EMPTY_PRESENCE;
  return {
    async prepare({ remote: bytes, base, at, ids }) {
      merged = null;
      const remote = bytes ? readCloudSyncFile(bytes) : EMPTY_CLOUD_SNAPSHOT;
      const local = await readSnapshot();
      const when = new Date(at);
      // The merge asks for an id per conflict: count them first, then merge with the real ids.
      let needed = 0;
      const counted = mergeCloudSnapshots(local, remote, base, () => `__count-${needed++}`, when);
      if (needed > ids.length) return { needIds: needed };
      let next = 0;
      const result = needed === 0 ? counted : mergeCloudSnapshots(local, remote, base, () => ids[next++]!, when);
      merged = result.merged;
      remotePresence = remote.presence ?? EMPTY_PRESENCE;
      return {
        toLocal: diffCloudSnapshots(local, result.merged),
        localStamps: [...snapshotStamps(local)],
        remoteStamps: [...snapshotStamps(remote)],
        remotePresence,
        nextBase: result.base,
        conflicts: result.conflicts,
        remoteChanged: diffCloudSnapshots(remote, result.merged).changed,
      };
    },
    encode(presence, deviceId) {
      if (!merged) throw new Error('sync: nothing merged to encode');
      return writeCloudSyncFile(merged, presence ?? remotePresence, deviceId);
    },
    release() {
      merged = null;
    },
  };
}
