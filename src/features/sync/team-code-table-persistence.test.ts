// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ArchivedRoster, ArchivedTeam } from '@src/domain/team/types';
import { createTeamCodeTableFromBuiltin } from '@src/domain/code-tables/team-code-table';
import { resolveTeamCodeTables } from '@src/domain/code-tables/code-table-resolver';
import { matchProjectDb } from '@src/infrastructure/db/match-project-db';
import { teamRepository } from '@src/infrastructure/repositories/team-repository';
import { buildOvsBackupBundle, readOvsBackupBundle } from './backup-bundle/zip-backup-bundle';
import { EMPTY_CLOUD_SNAPSHOT, mergeCloudSnapshots, recordStamp, type CloudSnapshot } from './cloud/merge';
import { mergeArchives } from './merge/archive-merge';
import type { OvsBackupImportPreview } from './import/build-ovs-backup-preview';
import { confirmOvsBackupImport } from './import/confirm-ovs-backup-import';

const STAFF = { headCoach: '', assistantCoach: '' };
const OLD_TABLE = createTeamCodeTableFromBuiltin('lega-volley-femminile', new Date('2026-11-01T00:00:00.000Z'));
const NEW_TABLE = createTeamCodeTableFromBuiltin('vnl-2021-male', new Date('2026-11-20T00:00:00.000Z'));

const team = (overrides: Partial<ArchivedTeam> = {}): ArchivedTeam => ({
  id: 'team-1', teamCode: 'TST-0001', name: 'Team One', staff: STAFF, rosterIds: [], createdAt: 1, updatedAt: 1_000, ...overrides,
});

beforeEach(async () => {
  await Promise.all(matchProjectDb.tables.map((table) => table.clear()));
});

describe('team code table storage', () => {
  it('loads a team saved before tables existed, which reads the default table', async () => {
    // A record as older versions wrote it: no codeTable field at all (no database upgrade is needed: the field is not indexed).
    await matchProjectDb.archivedTeams.put(team());
    const stored = await teamRepository.getArchivedTeamById('team-1');
    expect(stored).not.toBeNull();
    expect(stored!.codeTable).toBeUndefined();
    expect(resolveTeamCodeTables(stored)).toMatchObject({ origin: 'builtin', builtinId: 'lega-volley-femminile', teamId: 'team-1' });
  });

  it('saves, replaces and removes the table, dating the team', async () => {
    const created = await teamRepository.create({ name: 'Team Two', staff: STAFF, players: [] });
    const saved = await teamRepository.update(created.team.id, { codeTable: NEW_TABLE });
    expect(saved.team.codeTable).toEqual(NEW_TABLE);
    expect(saved.team.updatedAt).toBeGreaterThanOrEqual(created.team.updatedAt);
    expect((await matchProjectDb.archivedTeams.get(created.team.id))!.codeTable).toEqual(NEW_TABLE);
    // An update of other fields keeps it.
    await teamRepository.update(created.team.id, { name: 'Team Two B' });
    expect((await matchProjectDb.archivedTeams.get(created.team.id))!.codeTable).toEqual(NEW_TABLE);
    await teamRepository.update(created.team.id, { codeTable: null });
    expect('codeTable' in (await matchProjectDb.archivedTeams.get(created.team.id))!).toBe(false);
  });
});

describe('team code table in backups', () => {
  it('survives a backup round trip, and older backups have none', () => {
    const archives = { teams: [team({ codeTable: NEW_TABLE }), team({ id: 'team-2' })], rosters: [], competitions: [] };
    const parsed = readOvsBackupBundle(buildOvsBackupBundle([], archives, {}, 'device-1'));
    expect(parsed.archives.teams[0].codeTable).toEqual(NEW_TABLE);
    expect(parsed.archives.teams[1].codeTable).toBeUndefined();
  });

  it('is merged by the backup 3-way merge like any other team change', () => {
    const base = { teams: [team()], rosters: [], competitions: [] };
    const remote = { teams: [team({ codeTable: NEW_TABLE })], rosters: [], competitions: [] };
    expect(mergeArchives(base, base, remote).merged.teams[0].codeTable).toEqual(NEW_TABLE);
  });

  function backupOf(incoming: ArchivedTeam): OvsBackupImportPreview {
    const roster: ArchivedRoster = { id: 'roster-x', teamId: incoming.id, players: [] };
    const snapshot = { teams: [incoming], rosters: [roster], competitions: [], opponentReports: [] };
    return {
      peerDeviceId: 'device-a',
      matchPreviews: [],
      archivePreview: { local: { teams: [], rosters: [], competitions: [] }, remote: snapshot, result: { merged: snapshot, conflicts: [] } },
      systemsPreview: { receptionSystems: [], defenseSystems: [], added: 0, unchanged: 0 },
      appAssetsPreview: { records: [], added: 0, unchanged: 0 },
    };
  }

  it('restores a team with its table, and gives a team here under another id the newer table', async () => {
    await confirmOvsBackupImport(backupOf(team({ codeTable: NEW_TABLE })));
    expect((await matchProjectDb.archivedTeams.get('team-1'))!.codeTable).toEqual(NEW_TABLE);

    await Promise.all(matchProjectDb.tables.map((table) => table.clear()));
    const here = await teamRepository.create({ name: 'Team Three', staff: STAFF, players: [] });
    await teamRepository.update(here.team.id, { codeTable: OLD_TABLE });
    await confirmOvsBackupImport(backupOf({ ...here.team, id: 'team-from-a', codeTable: NEW_TABLE }));
    expect((await matchProjectDb.archivedTeams.get(here.team.id))!.codeTable).toEqual(NEW_TABLE);

    // An older table in the backup does not replace the one here.
    const older = createTeamCodeTableFromBuiltin('lega-volley-femminile', new Date('2020-01-01T00:00:00.000Z'));
    await confirmOvsBackupImport(backupOf({ ...here.team, id: 'team-from-b', codeTable: older }));
    expect((await matchProjectDb.archivedTeams.get(here.team.id))!.codeTable).toEqual(NEW_TABLE);
  });
});

describe('team code table in cloud sync', () => {
  const snapshot = (teams: ArchivedTeam[], deletions: Record<string, string> = {}): CloudSnapshot => ({ ...EMPTY_CLOUD_SNAPSHOT, teams, deletions });

  it('keeps the stamp of teams without a table, and changes it when only the table changes', () => {
    expect(recordStamp('teams', team())).toBe('t:1000');
    expect(recordStamp('teams', team({ codeTable: OLD_TABLE }))).not.toBe(recordStamp('teams', team({ codeTable: NEW_TABLE })));
  });

  it('sends a table added on one side', () => {
    const start = snapshot([team()]);
    const { base } = mergeCloudSnapshots(start, start, {}, () => 'x', new Date('2026-11-01T00:00:00Z'));
    const result = mergeCloudSnapshots(snapshot([team({ codeTable: NEW_TABLE })]), start, base, () => 'x', new Date('2026-11-21T00:00:00Z'));
    expect(result.merged.teams[0].codeTable).toEqual(NEW_TABLE);
  });

  it('keeps the newer table when both devices changed the team', () => {
    const start = snapshot([team({ codeTable: OLD_TABLE })]);
    const { base } = mergeCloudSnapshots(start, start, {}, () => 'x', new Date('2026-11-01T00:00:00Z'));
    // Here the table changed; there the team was renamed later.
    const local = snapshot([team({ codeTable: NEW_TABLE, updatedAt: 2_000 })]);
    const remote = snapshot([team({ codeTable: OLD_TABLE, name: 'Renamed', updatedAt: 3_000 })]);
    const result = mergeCloudSnapshots(local, remote, base, () => 'x', new Date('2026-11-21T00:00:00Z'));
    expect(result.merged.teams).toHaveLength(1);
    expect(result.merged.teams[0].name).toBe('Renamed');
    expect(result.merged.teams[0].codeTable).toEqual(NEW_TABLE);
  });

  it('honours a deletion of the team (tombstone)', () => {
    const start = snapshot([team({ codeTable: OLD_TABLE })]);
    const { base } = mergeCloudSnapshots(start, start, {}, () => 'x', new Date('2026-11-01T00:00:00Z'));
    const local = snapshot([], { 'teams:team-1': '2026-11-20T00:00:00.000Z' });
    const result = mergeCloudSnapshots(local, start, base, () => 'x', new Date('2026-11-21T00:00:00Z'));
    expect(result.merged.teams).toEqual([]);
    expect(result.merged.deletions['teams:team-1']).toBe('2026-11-20T00:00:00.000Z');
  });
});
