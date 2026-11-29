// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Runs the heavy part of a sync round (see round-core.ts) in a Web Worker so
 * the screen keeps answering while a match is scouted. Every failure (no
 * Worker, script that does not load, error, no answer in time) rejects with
 * `RoundOffloadError`; the round then does the same work on the page itself.
 */

import type { Presence } from './presence';
import type { PrepareRequest, PrepareResult } from './round-core';

export interface RoundOffload {
  prepare(request: PrepareRequest): Promise<PrepareResult>;
  encode(presence: Presence | null, deviceId: string): Promise<Uint8Array>;
  /** Drops the merged archive kept for `encode`. */
  release(): void;
}

export class RoundOffloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoundOffloadError';
  }
}

/** A round of 50 large matches takes a few seconds on a slow computer; far beyond that the worker is stuck. */
const ANSWER_TIMEOUT_MS = 90_000;
/** After this many failures in a row the worker is no longer tried until the app restarts. */
const MAX_FAILURES = 2;

type Reply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

let worker: Worker | null = null;
let failures = 0;
let nextId = 1;
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();

function failAll(reason: string) {
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer);
    entry.reject(new RoundOffloadError(reason));
    pending.delete(id);
  }
}

function dropWorker(reason: string) {
  failures += 1;
  worker?.terminate();
  worker = null;
  failAll(reason);
}

function startWorker(): Worker {
  const created = new Worker(new URL('./round.worker.ts', import.meta.url), { type: 'module' });
  created.onmessage = (event: MessageEvent<Reply>) => {
    const reply = event.data;
    const entry = pending.get(reply.id);
    if (!entry) return;
    pending.delete(reply.id);
    clearTimeout(entry.timer);
    if (reply.ok) {
      failures = 0;
      entry.resolve(reply.result);
    } else {
      entry.reject(new RoundOffloadError(reply.error));
    }
  };
  created.onerror = (event) => {
    event.preventDefault?.();
    if (worker === created) dropWorker(`sync worker: ${event.message || 'failed to load'}`);
  };
  created.onmessageerror = () => {
    if (worker === created) dropWorker('sync worker: unreadable message');
  };
  return created;
}

function call<T>(message: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    try {
      worker ??= startWorker();
    } catch (error) {
      failures += 1;
      reject(new RoundOffloadError(error instanceof Error ? error.message : String(error)));
      return;
    }
    const id = nextId++;
    const timer = setTimeout(() => {
      if (pending.has(id)) dropWorker('sync worker: no answer in time');
    }, ANSWER_TIMEOUT_MS);
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
    try {
      worker.postMessage({ ...message, id }, transfer);
    } catch (error) {
      pending.delete(id);
      clearTimeout(timer);
      reject(new RoundOffloadError(error instanceof Error ? error.message : String(error)));
    }
  });
}

const offload: RoundOffload = {
  prepare: (request) => call<PrepareResult>({ op: 'prepare', request }),
  encode: async (presence, deviceId) => {
    const bytes = await call<Uint8Array>({ op: 'encode', presence, deviceId });
    if (!(bytes instanceof Uint8Array)) throw new RoundOffloadError('sync worker: no file');
    return bytes;
  },
  release: () => {
    if (worker) void call({ op: 'release' }).catch(() => undefined);
  },
};

/** The worker, or null where Web Workers are missing or kept failing. */
export function getRoundOffload(): RoundOffload | null {
  if (typeof Worker === 'undefined' || failures >= MAX_FAILURES) return null;
  return offload;
}
