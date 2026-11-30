// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';
import { parseCodeTableRows, type DataVolleyCodeTables } from '@src/domain/match/code-tables';
import {
  createTeamCodeTableFromBuiltin,
  createTeamCodeTableFromMatch,
  readTeamCodeTable,
  resolveCodeOptionsForMatches,
  type CodeTableMatch,
} from '@src/domain/code-tables';
import { buildCodeFilterView } from './code-filter-view';
import { decideCodeTableConflict, listPendingCodeTableConflicts, settledConflictKey } from './code-table-conflict-list';
import { applyImportedCodeTables } from './apply-imported-code-tables';
import { mergeCodeTableResult, planMergeCodeTable } from './team-merge-code-table';

const tables = (combinations: string[], calls: string[] = []): DataVolleyCodeTables => parseCodeTableRows(combinations, calls);
const TEAM = tables(['X5;4;R;M;Shoot 4;;0;4912;F;;', 'V5;4;R;H;High 4;;0;4912;F;;'], ['K1;;Quick front;;0;0;0;0;;0;', 'K2;;Quick back;;0;0;0;0;;0;']);
const OTHER = tables(['X5;2;L;Q;Something else;;0;4912;B;;', 'V5;4;R;H;High 4;;0;4912;F;;'], ['K1;;Quick front;;0;0;0;0;;0;', 'K2;;Quick back;;0;0;0;0;;0;']);

const match = (id: string, codeTables?: DataVolleyCodeTables, home = 'team-a', away = 'team-b'): CodeTableMatch => ({
  metadata: { id },
  homeSelection: { archivedTeamId: home },
  awaySelection: { archivedTeamId: away },
  ...(codeTables ? { dataVolleyCodeTables: codeTables } : {}),
});

describe('code filter view', () => {
  const options = resolveCodeOptionsForMatches([{ match: match('m1', TEAM), side: 'home' }], []);

  it('shows only the codes of the data by default, counts the hidden ones and names them from the table', () => {
    const view = buildCodeFilterView('setterCalls', options, ['K1'], [], true);
    expect(view.codes).toEqual(['K1']);
    expect(view.hiddenCount).toBe(1);
    expect(view.definitions.get('K1')?.description).toBe('Quick front');
  });

  it('shows no codes (so no filter) when the data has none', () => {
    expect(buildCodeFilterView('setterCalls', options, [], [], true).codes).toEqual([]);
  });

  it('keeps a chosen code without data visible so it can be removed', () => {
    const view = buildCodeFilterView('setterCalls', options, [], ['K2'], true);
    expect(view.codes).toEqual(['K2']);
  });

  it('shows every code of the tables when the option is off', () => {
    const view = buildCodeFilterView('combinationCodes', options, ['X5'], [], false);
    expect(view.codes).toEqual(['V5', 'X5']);
    expect(view.hiddenCount).toBe(0);
  });

  it('gives a data code missing from the tables no name', () => {
    const view = buildCodeFilterView('combinationCodes', options, ['ZZ'], [], true);
    expect(view.definitions.get('ZZ')).toBeNull();
  });

  it('uses the first table name and flags tables that disagree', () => {
    const both = resolveCodeOptionsForMatches([
      { match: match('m1', TEAM, 'team-a', 'team-b'), side: 'home' },
      { match: match('m2', OTHER, 'team-c', 'team-d'), side: 'home' },
    ], []);
    const view = buildCodeFilterView('combinationCodes', both, ['X5'], [], true);
    expect(view.disagreement).toBe(true);
    expect(view.definitions.get('X5')?.description).toBe('Shoot 4');
  });

  it('works without any table scope', () => {
    expect(buildCodeFilterView('setterCalls', null, ['K9'], [], true)).toMatchObject({ codes: ['K9'], hiddenCount: 0 });
  });
});

describe('conflict list', () => {
  const teamTable = createTeamCodeTableFromMatch(match('m1', TEAM))!;
  const teams = [{ id: 'team-a', codeTable: teamTable }];
  const matches = [match('m1', TEAM, 'team-a', 'x'), match('m2', OTHER, 'team-a', 'x')];

  it('lists the conflicts of a team file with the team table', () => {
    const list = listPendingCodeTableConflicts(matches, teams);
    expect(list).toHaveLength(1);
    expect(list[0].conflicts.map((conflict) => conflict.id)).toEqual(['definition:attackCombinations:X5']);
  });

  it('applies one decision and hides a settled conflict', () => {
    const [item] = listPendingCodeTableConflicts(matches, teams);
    const taken = decideCodeTableConflict(item, { conflictId: item.conflicts[0].id, action: 'takeIncoming' });
    expect(taken.ok).toBe(true);
    if (!taken.ok) return;
    expect(taken.table.attackCombinations.find((entry) => entry.code === 'X5')?.description).toBe('Something else');
    const kept = decideCodeTableConflict(item, { conflictId: item.conflicts[0].id, action: 'keepCurrent' });
    expect(kept.ok).toBe(true);
    const settled = new Set([settledConflictKey('team-a', OTHER, item.conflicts[0].id)]);
    expect(listPendingCodeTableConflicts(matches, teams, settled)).toEqual([]);
  });

  it('refuses a move to a code already taken', () => {
    const [item] = listPendingCodeTableConflicts(matches, teams);
    const result = decideCodeTableConflict(item, { conflictId: item.conflicts[0].id, action: 'keepBoth', editIncoming: { code: 'V5' } });
    expect(result.ok).toBe(false);
  });
});

describe('import of a .dvw', () => {
  const store = (initial: Record<string, unknown>) => {
    const saved: Record<string, unknown> = {};
    return {
      saved,
      getArchivedTeamById: vi.fn(async (id: string) => ({ id, name: id.toUpperCase(), codeTable: saved[id] ?? initial[id] })),
      update: vi.fn(async (id: string, updates: { codeTable?: unknown }) => { saved[id] = updates.codeTable; }),
    };
  };

  it('gives both teams a first table when they have none', async () => {
    const repo = store({});
    const outcome = await applyImportedCodeTables(match('m1', TEAM), repo);
    expect(outcome.updatedTeamIds).toEqual(['team-a', 'team-b']);
    expect(readTeamCodeTable(repo.saved['team-a'])?.source.kind).toBe('dvw');
  });

  it('changes nothing for a match without tables', async () => {
    const repo = store({});
    expect(await applyImportedCodeTables(match('m1'), repo)).toEqual({ updatedTeamIds: [], conflictTeams: [] });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('reports a conflict without changing the conflicting entry', async () => {
    const repo = store({ 'team-a': createTeamCodeTableFromMatch(match('m0', TEAM)), 'team-b': createTeamCodeTableFromMatch(match('m0', OTHER)) });
    const outcome = await applyImportedCodeTables(match('m1', OTHER), repo);
    expect(outcome.conflictTeams).toEqual([{ teamId: 'team-a', teamName: 'TEAM-A' }]);
    expect(repo.update).not.toHaveBeenCalled();
  });
});

describe('team merge code table', () => {
  const lega = createTeamCodeTableFromBuiltin('lega-volley-femminile');
  const vnl = createTeamCodeTableFromBuiltin('vnl-2021-male');

  it('asks nothing when neither or one team has a table, or the two are equal', () => {
    expect(planMergeCodeTable({}, {}).kind).toBe('none');
    expect(planMergeCodeTable({ codeTable: lega }, {})).toEqual({ kind: 'automatic', table: null });
    expect(planMergeCodeTable({}, { codeTable: vnl })).toEqual({ kind: 'automatic', table: vnl });
    expect(planMergeCodeTable({ codeTable: lega }, { codeTable: createTeamCodeTableFromBuiltin('lega-volley-femminile') }).kind).toBe('automatic');
  });

  it('asks when the two tables differ and saves the chosen one', () => {
    const plan = planMergeCodeTable({ codeTable: lega }, { codeTable: vnl });
    expect(plan.kind).toBe('ask');
    expect(mergeCodeTableResult(plan, 'keep')).toBeNull();
    expect(mergeCodeTableResult(plan, 'discard')?.setterCalls.map((call) => call.code)).toEqual(vnl.setterCalls.map((call) => call.code));
    expect(mergeCodeTableResult(plan, 'vnl-2021-male')?.source).toEqual({ kind: 'builtin', builtinId: 'vnl-2021-male' });
  });
});
