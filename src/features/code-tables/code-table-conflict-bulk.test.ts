// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { parseCodeTableRows, type DataVolleyCodeTables } from '@src/domain/match/code-tables';
import {
  addCodeTableEntry,
  createTeamCodeTableFromMatch,
  customiseBuiltinCodeTable,
  deleteCodeTableEntry,
  editCodeTableEntry,
  getBuiltinCodeTable,
  readTeamCodeTable,
  renameCodeTable,
  restoreCodeTableEntry,
  withEditedCodeTableEntries,
  type CodeTableMatch,
} from '@src/domain/code-tables';
import { listPendingCodeTableConflicts } from './code-table-conflict-list';
import {
  containingName,
  groupConflicts,
  makeBulkUndo,
  mergeDecision,
  mergeNameFor,
  nameDiffParts,
  planBulkAction,
  withoutSettled,
} from './code-table-conflict-bulk';
import { baseCodeTables, diffCodeTables } from './code-table-view';
import { CODE_TABLE_LIST_ASSET_KIND, readSavedCodeTableList } from './code-table-list-record';
import { editFromDraft } from './CodeTableEditor';

const tables = (combinations: string[], calls: string[] = []): DataVolleyCodeTables => parseCodeTableRows(combinations, calls);

describe('name containment', () => {
  it('gives the longer name when the shorter is in it as whole words, ignoring case', () => {
    expect(containingName('Pipe', 'Pipe mezza')).toBe('Pipe mezza');
    expect(containingName('QUICK 4 INSIDE', 'quick 4')).toBe('QUICK 4 INSIDE');
    expect(containingName('Mezza', 'Pipe mezza')).toBe('Pipe mezza');
  });
  it('gives nothing for parts of words, equal names or unrelated names', () => {
    expect(containingName('Pip', 'Pipe mezza')).toBeNull();
    expect(containingName('Pipe', 'pipe')).toBeNull();
    expect(containingName('Quick 4', 'Quick behind 4')).toBeNull();
    expect(containingName('', 'Pipe')).toBeNull();
  });
});

describe('name differences', () => {
  it('marks the words the other name has not', () => {
    const parts = nameDiffParts('Pipe mezza', 'Pipe');
    expect(parts.filter((part) => part.differs).map((part) => part.text)).toEqual(['mezza']);
    expect(parts.map((part) => part.text).join('')).toBe('Pipe mezza');
    expect(nameDiffParts('Pipe', 'Pipe mezza').some((part) => part.differs)).toBe(false);
  });
});

const TEAM = tables([
  'XP;8;C;M;Pipe;;0;4150;P;1;',
  'X5;4;R;M;Shoot 4;;0;4912;F;;',
  'X6;2;L;Q;Quick 2;;0;4988;B;;',
  'X7;4;R;Q;Seven;;0;4932;C;;',
]);
const FILE = tables([
  'XP;8;C;M;Pipe mezza;;0;4150;P;1;',
  'X5;4;R;M;Shoot four;;0;4912;F;;',
  'X6;3;L;Q;Quick 2;;0;4988;B;;',
  'X7;4;R;Q;Shoot 4;;0;4932;C;;',
]);

const match = (id: string, codeTables: DataVolleyCodeTables): CodeTableMatch => ({
  metadata: { id },
  homeSelection: { archivedTeamId: 'team-a' },
  awaySelection: { archivedTeamId: 'team-b' },
  dataVolleyCodeTables: codeTables,
});

function pendingItems() {
  const own = createTeamCodeTableFromMatch(match('m1', TEAM))!;
  return listPendingCodeTableConflicts([match('m1', TEAM), match('m2', FILE)], [{ id: 'team-a', codeTable: own }]);
}

describe('grouping and merge choice', () => {
  it('lists name-only conflicts before the ones that change the meaning', () => {
    const groups = groupConflicts(pendingItems());
    expect(groups.map((group) => [group.kind, group.conflicts.map(({ conflict }) => conflict.id)])).toEqual([
      ['nameOnly', ['definition:attackCombinations:XP', 'definition:attackCombinations:X5', 'definition:attackCombinations:X7']],
      ['meaning', ['definition:attackCombinations:X6']],
    ]);
  });
  it('offers a merge only when one name contains the other', () => {
    const conflicts = pendingItems()[0].conflicts;
    const byId = (id: string) => conflicts.find((conflict) => conflict.id === `definition:attackCombinations:${id}`)!;
    expect(mergeNameFor(byId('XP'))).toBe('Pipe mezza');
    expect(mergeDecision(byId('XP'))).toEqual({ conflictId: byId('XP').id, action: 'takeIncoming' });
    expect(mergeNameFor(byId('X5'))).toBeNull();
    expect(mergeNameFor(byId('X6'))).toBeNull();
    // "Shoot 4" is already the name of X5: the merge goes through the second step.
    expect(mergeDecision(byId('X7'))).toBeNull();
  });
});

describe('bulk actions', () => {
  it('keeps every team entry, settling every conflict', () => {
    const plan = planBulkAction(pendingItems(), 'keepTeam', new Date('2026-01-01'));
    expect(plan.applied).toBe(4);
    expect(plan.pending).toEqual([]);
    expect(plan.updates[0].table.attackCombinations.find((item) => item.code === 'XP')?.description).toBe('Pipe');
  });
  it('takes the file, leaving the duplicate names to the user', () => {
    const plan = planBulkAction(pendingItems(), 'takeFile', new Date('2026-01-01'));
    expect(plan.applied).toBe(3);
    expect(plan.pending.map(({ conflict }) => conflict.id)).toEqual(['definition:attackCombinations:X7']);
    const table = plan.updates[0].table;
    expect(table.attackCombinations.find((item) => item.code === 'X6')?.startZone).toBe(3);
    expect(table.attackCombinations.find((item) => item.code === 'X7')?.description).toBe('Seven');
  });
  it('merges only where a name contains the other', () => {
    const plan = planBulkAction(pendingItems(), 'merge', new Date('2026-01-01'));
    expect(plan.applied).toBe(1);
    expect(plan.updates[0].table.attackCombinations.find((item) => item.code === 'XP')?.description).toBe('Pipe mezza');
    expect(plan.pending).toHaveLength(3);
  });
  it('keeps what is needed to undo', () => {
    const items = pendingItems();
    const plan = planBulkAction(items, 'keepTeam');
    const undo = makeBulkUndo('keepTeam', plan, () => items[0].current);
    expect(undo.tables).toEqual([{ teamId: 'team-a', previous: items[0].current }]);
    expect(undo.settledKeys).toHaveLength(4);
    expect(withoutSettled(new Set([...undo.settledKeys, 'other']), undo.settledKeys)).toEqual(new Set(['other']));
  });
});

describe('table editor', () => {
  const lega = getBuiltinCodeTable().tables;
  it('adds, edits, deletes and restores entries', () => {
    const added = addCodeTableEntry(lega, 'setterCalls', { code: 'kz', description: 'New call' });
    expect(added.ok && added.entry).toEqual({ section: 'setterCalls', code: 'KZ', description: 'New call' });
    if (!added.ok) throw new Error('refused');
    expect(addCodeTableEntry(added.tables, 'setterCalls', { code: 'KZ', description: 'Again' })).toMatchObject({ ok: false, errors: [{ field: 'code', reason: 'inUse' }] });
    expect(addCodeTableEntry(lega, 'attackCombinations', { code: 'K9', description: 'x' })).toMatchObject({ ok: false });
    expect(addCodeTableEntry(lega, 'attackCombinations', { code: 'Z9', description: 'x', startZone: 12 })).toMatchObject({ ok: false, errors: [{ field: 'startZone' }] });
    expect(addCodeTableEntry(lega, 'attackCombinations', { code: 'Z9', description: '' })).toMatchObject({ ok: false, errors: [{ reason: 'empty' }] });

    const first = lega.attackCombinations[0];
    const edited = editCodeTableEntry(lega, 'attackCombinations', first.code, { description: 'Renamed', ballType: 'q' });
    if (!edited.ok) throw new Error('refused');
    expect(edited.entry.ballType).toBe('Q');
    const restored = restoreCodeTableEntry(edited.tables, lega, 'attackCombinations', first.code);
    expect(restored.ok && restored.tables.attackCombinations[0]).toEqual(first);

    const removed = deleteCodeTableEntry(lega, 'attackCombinations', first.code);
    expect(removed.ok && removed.tables.attackCombinations.some((item) => item.code === first.code)).toBe(false);
    expect(deleteCodeTableEntry(lega, 'attackCombinations', 'ZZ')).toMatchObject({ ok: false });
    if (!removed.ok) throw new Error('refused');
    const back = restoreCodeTableEntry(removed.tables, lega, 'attackCombinations', first.code);
    expect(back.ok && back.tables.attackCombinations.some((item) => item.code === first.code)).toBe(true);
  });
  it('flags a name already used, without refusing it', () => {
    const [a, b] = lega.attackCombinations;
    const edited = editCodeTableEntry(lega, 'attackCombinations', b.code, { description: a.description });
    expect(edited.ok && edited.duplicateNames[0]?.codes).toEqual([a.code, b.code]);
  });
  it('makes a custom table that remembers its base and is read back', () => {
    const copy = customiseBuiltinCodeTable('vnl-2021-male', new Date('2026-01-01'));
    expect(copy.source).toEqual({ kind: 'custom', basedOn: { kind: 'builtin', builtinId: 'vnl-2021-male' } });
    const changed = withEditedCodeTableEntries(copy, copy, new Date('2026-01-02'));
    expect(readTeamCodeTable(JSON.parse(JSON.stringify(changed)))?.source).toEqual(copy.source);
    expect(baseCodeTables({ kind: 'builtin', builtinId: 'vnl-2021-male' }, () => null)).toBe(getBuiltinCodeTable('vnl-2021-male').tables);
    const fromFile = createTeamCodeTableFromMatch(match('m1', TEAM))!;
    expect(withEditedCodeTableEntries(fromFile, fromFile).source).toEqual({ kind: 'custom', basedOn: { kind: 'dvw', matchId: 'm1' } });
  });
  it('compares two tables', () => {
    const rows = diffCodeTables(TEAM, FILE);
    expect(rows.map((row) => row.code)).toEqual(['X5', 'X6', 'X7', 'XP']);
    expect(diffCodeTables(lega, lega)).toEqual([]);
  });
});

describe('saved lists', () => {
  it('keeps a name, reads a saved list back and refuses other records', () => {
    const copy = { ...customiseBuiltinCodeTable('lega-volley-femminile', new Date('2026-01-01')), name: 'Lega (modified)' };
    const renamed = renameCodeTable(copy, '  My   list ', new Date('2026-01-02'));
    expect(renamed.name).toBe('My list');
    expect(renamed.updatedAt > copy.updatedAt).toBe(true);
    const edited = withEditedCodeTableEntries(renamed, renamed);
    expect(edited.name).toBe('My list');
    const record = { id: 'code-table-list:1', kind: CODE_TABLE_LIST_ASSET_KIND, value: JSON.parse(JSON.stringify(edited)) };
    expect(readSavedCodeTableList(record)?.table.name).toBe('My list');
    expect(readSavedCodeTableList({ ...record, kind: 'image' as const })).toBeNull();
    expect(readSavedCodeTableList({ ...record, id: 'logo' })).toBeNull();
    expect(readSavedCodeTableList({ ...record, value: 'broken' })).toBeNull();
  });
  it('turns a filled form into an edit of only the changed fields', () => {
    const entry = { section: 'attackCombinations' as const, code: 'X5', description: 'Shoot', startZone: 4, ballType: 'M', targetAttacker: 'F' };
    expect(editFromDraft('attackCombinations', { code: 'x5', description: 'Shoot', startZone: '4', ballType: 'M', targetAttacker: 'F' }, entry)).toEqual({});
    expect(editFromDraft('attackCombinations', { code: 'X6', description: 'Shoot 2', startZone: '', ballType: 'Q', targetAttacker: 'F' }, entry))
      .toEqual({ code: 'X6', description: 'Shoot 2', startZone: null, ballType: 'Q' });
  });
});
