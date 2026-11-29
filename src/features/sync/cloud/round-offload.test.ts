// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The sync round done in the worker must give exactly what the round done on
 * the page gives: same local archive, same meta, same uploaded bytes. The
 * worker is stood in for by the same core run here, with its messages copied
 * the way postMessage copies them.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchProject } from '@src/domain/match/types';
import { createEmptyMatchProject } from '@src/domain/match/factories';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { DEMO_MATCH_FILE } from '@src/features/demo/demo-match';
import type { AppAssetRecord } from '@src/infrastructure/db/match-project-db';
import type { CloudAuth } from './auth';
import { META, type SyncOutcome, synchronise } from './engine';
import { CloudFileError } from './file-error';
import { writeCloudSyncFile } from './file';
import { type CloudSnapshot, EMPTY_CLOUD_SNAPSHOT, mergeCloudSnapshots } from './merge';
import { createRoundCore } from './round-core';
import { type RoundOffload, RoundOffloadError, getRoundOffload } from './round-offload';
import { makeMemoryArchive, makeMemoryRemote } from './test-helpers';

const NOW = new Date('2026-11-29T10:00:00.000Z');
const auth: CloudAuth = { token: async () => 'token', invalidate: () => undefined } as unknown as CloudAuth;

function makeMatch(id: string, updatedAt: string, competition = 'League'): MatchProject {
  const project = createEmptyMatchProject();
  project.metadata.id = id;
  project.updatedAt = Date.parse(updatedAt);
  project.metadata.competition = competition;
  return project;
}

let demo: MatchProject | null = null;
function demoMatch(id: string, updatedAt: string): MatchProject {
  if (!demo) {
    const bytes = readFileSync(`public/${DEMO_MATCH_FILE}`);
    const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'demo.dvw' });
    demo = mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'demo.dvw' }).project;
  }
  const copy = structuredClone(demo);
  copy.metadata = { ...copy.metadata, id };
  copy.updatedAt = Date.parse(updatedAt);
  return copy;
}

const photo = (id: string, updatedAt: string, value = 'data:image/png;base64,QUFBQQ=='): AppAssetRecord => ({ id, kind: 'image', value, updatedAt });

interface Scenario {
  local: Partial<CloudSnapshot>;
  /** The file already in the cloud, and the base this device recorded at its last round. */
  remote?: Partial<CloudSnapshot>;
  base?: Partial<CloudSnapshot>;
}

/** A worker stand-in: the real core, with every message copied like postMessage does. */
let workerRounds = 0;
function inProcessOffload(readSnapshot: () => Promise<CloudSnapshot>, fail?: 'prepare' | 'encode'): RoundOffload {
  const core = createRoundCore(async () => structuredClone(await readSnapshot()));
  return {
    async prepare(request) {
      workerRounds += 1;
      if (fail === 'prepare') throw new RoundOffloadError('worker failed');
      return structuredClone(await core.prepare(structuredClone(request)));
    },
    async encode(presence, deviceId) {
      if (fail === 'encode') throw new RoundOffloadError('worker failed');
      return core.encode(structuredClone(presence), deviceId).slice();
    },
    release: () => core.release(),
  };
}

async function run(scenario: Scenario, mode: 'page' | 'worker' | 'prepare-fails' | 'encode-fails') {
  const archive = makeMemoryArchive(structuredClone(scenario.local));
  const remote = makeMemoryRemote();
  if (scenario.remote) {
    await remote.create(writeCloudSyncFile({ ...EMPTY_CLOUD_SNAPSHOT, ...structuredClone(scenario.remote) }));
    await archive.setMeta(META.fileId, remote.file!.id);
  }
  if (scenario.base) {
    const start = { ...EMPTY_CLOUD_SNAPSHOT, ...scenario.base };
    await archive.setMeta(META.base, mergeCloudSnapshots(start, start, {}, () => 'unused', NOW).base);
  }
  if (mode !== 'page') {
    const fail = mode === 'prepare-fails' ? 'prepare' : mode === 'encode-fails' ? 'encode' : undefined;
    (archive as { offload?: () => RoundOffload }).offload = () => inProcessOffload(() => archive.snapshot(), fail);
  }
  let n = 0;
  const outcome: SyncOutcome = await synchronise({
    archive,
    auth,
    storage: () => remote,
    newId: () => `copy-${++n}`,
    now: () => NOW,
  });
  return {
    outcome,
    state: JSON.stringify(archive.state),
    meta: await Promise.all([META.fileId, META.base, META.lastSyncedAt].map((key) => archive.getMeta(key))),
    bytes: remote.file?.bytes ?? null,
  };
}

const SCENARIOS: Record<string, Scenario> = {
  'one match, no cloud file yet': { local: { matches: [demoMatch('d1', '2026-11-28T10:00:00.000Z')] } },
  'many matches': {
    local: { matches: Array.from({ length: 8 }, (_, i) => demoMatch(`d${i}`, `2026-11-2${i % 9}T10:00:00.000Z`)) },
    remote: { matches: Array.from({ length: 8 }, (_, i) => demoMatch(`d${i}`, `2026-11-2${i % 9}T10:00:00.000Z`)) },
  },
  'remote newer than local': {
    base: { matches: [makeMatch('m1', '2026-11-01T10:00:00.000Z')] },
    local: { matches: [makeMatch('m1', '2026-11-01T10:00:00.000Z')] },
    remote: { matches: [makeMatch('m1', '2026-11-03T10:00:00.000Z', 'Remote'), makeMatch('m2', '2026-11-03T10:00:00.000Z')] },
  },
  'local change newer than remote': {
    base: { matches: [makeMatch('m1', '2026-11-01T10:00:00.000Z')] },
    local: { matches: [demoMatch('m1', '2026-11-05T10:00:00.000Z')], deletions: {} },
    remote: { matches: [makeMatch('m1', '2026-11-01T10:00:00.000Z')] },
  },
  'conflict on two matches': {
    base: { matches: [makeMatch('m1', '2026-11-01T10:00:00.000Z'), makeMatch('m2', '2026-11-01T10:00:00.000Z')] },
    local: { matches: [makeMatch('m1', '2026-11-04T10:00:00.000Z', 'Here'), makeMatch('m2', '2026-11-02T10:00:00.000Z', 'Here')] },
    remote: { matches: [makeMatch('m1', '2026-11-03T10:00:00.000Z', 'There'), makeMatch('m2', '2026-11-05T10:00:00.000Z', 'There')] },
  },
  'athlete photos and club logo': {
    local: {
      matches: [makeMatch('m1', '2026-11-01T10:00:00.000Z')],
      appAssets: [photo('image:clubLogo', '2026-11-04T10:00:00.000Z'), photo('photo:p1', '2026-11-04T10:00:00.000Z', 'data:image/jpeg;base64,/9j/AAAA')],
    },
    remote: { appAssets: [photo('photo:p2', '2026-11-03T10:00:00.000Z')] },
  },
  'deletion of a match': {
    base: { matches: [makeMatch('m1', '2026-11-01T10:00:00.000Z'), makeMatch('m2', '2026-11-01T10:00:00.000Z')] },
    local: { matches: [makeMatch('m1', '2026-11-01T10:00:00.000Z')], deletions: { 'matches:m2': '2026-11-02T10:00:00.000Z' } },
    remote: { matches: [makeMatch('m1', '2026-11-01T10:00:00.000Z'), makeMatch('m2', '2026-11-01T10:00:00.000Z')] },
  },
};

describe('sync round in the worker gives what the round on the page gives', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    it(name, async () => {
      workerRounds = 0;
      const page = await run(scenario, 'page');
      expect(workerRounds).toBe(0);
      for (const mode of ['worker', 'prepare-fails', 'encode-fails'] as const) {
        const before = workerRounds;
        const other = await run(scenario, mode);
        expect(workerRounds, mode).toBeGreaterThan(before);
        expect(other.outcome, mode).toEqual(page.outcome);
        expect(other.state, mode).toBe(page.state);
        expect(other.meta, mode).toEqual(page.meta);
        expect(other.bytes === null, mode).toBe(page.bytes === null);
        if (page.bytes && other.bytes) expect(Buffer.compare(Buffer.from(other.bytes), Buffer.from(page.bytes)), mode).toBe(0);
      }
      // The large scenario runs four rounds over many matches: on a slow CI machine it needs far more than the default 5 s.
    }, 60_000);
  }

  it('a conflict round really made conflict copies with the ids asked here', async () => {
    const result = await run(SCENARIOS['conflict on two matches']!, 'worker');
    expect(result.outcome.conflicts).toBe(2);
    expect(result.state).toContain('"copy-1"');
    expect(result.state).toContain('"copy-2"');
  });

  it('a round that fails leaves the local archive and the cloud file untouched', async () => {
    const archive = makeMemoryArchive({ matches: [makeMatch('m1', '2026-11-01T10:00:00.000Z')] });
    const remote = makeMemoryRemote();
    await remote.create(new Uint8Array([1, 2, 3]));
    await archive.setMeta(META.fileId, remote.file!.id);
    (archive as { offload?: () => RoundOffload }).offload = () => inProcessOffload(() => archive.snapshot());
    const before = JSON.stringify(archive.state);
    const beforeBytes = remote.file!.bytes;
    await expect(synchronise({ archive, auth, storage: () => remote, now: () => NOW })).rejects.toBeInstanceOf(CloudFileError);
    expect(JSON.stringify(archive.state)).toBe(before);
    expect(remote.file!.bytes).toBe(beforeBytes);
    expect(await archive.getMeta(META.lastSyncedAt)).toBeNull();
  });

  it('without Web Workers the round runs on the page', () => {
    expect(typeof Worker).toBe('undefined');
    expect(getRoundOffload()).toBeNull();
  });
});
