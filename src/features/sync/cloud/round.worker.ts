// SPDX-License-Identifier: AGPL-3.0-or-later

/** Web Worker running the heavy part of a cloud sync round (see round-offload.ts). */

import { matchProjectDb } from '@src/infrastructure/db/match-project-db';
import { readLocalSnapshot } from './local-snapshot';
import { createRoundCore, type PrepareRequest } from './round-core';
import type { Presence } from './presence';

type Request =
  | { id: number; op: 'prepare'; request: PrepareRequest }
  | { id: number; op: 'encode'; presence: Presence | null; deviceId: string }
  | { id: number; op: 'release' };

// The page may close the database (a newer version opened in another tab, a restore): open it again.
const core = createRoundCore(async () => {
  if (!matchProjectDb.isOpen()) await matchProjectDb.open();
  return readLocalSnapshot();
});
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

scope.onmessage = (event) => {
  const message = event.data;
  void (async () => {
    try {
      if (message.op === 'prepare') {
        scope.postMessage({ id: message.id, ok: true, result: await core.prepare(message.request) });
      } else if (message.op === 'encode') {
        const bytes = core.encode(message.presence, message.deviceId);
        scope.postMessage({ id: message.id, ok: true, result: bytes }, [bytes.buffer as ArrayBuffer]);
      } else {
        core.release();
        scope.postMessage({ id: message.id, ok: true, result: null });
      }
    } catch (error) {
      scope.postMessage({ id: message.id, ok: false, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
    }
  })();
};
