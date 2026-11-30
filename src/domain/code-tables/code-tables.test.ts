// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ATTACK_COMBINATION_ROWS,
  DEFAULT_DATAVOLLEY_CODE_TABLES,
  DEFAULT_SETTER_CALL_ROWS,
  parseCodeTableRows,
  type DataVolleyCodeTables,
} from '../match/code-tables';
import {
  BUILTIN_CODE_TABLES,
  DEFAULT_BUILTIN_CODE_TABLE_ID,
  applyCodeTableDecisions,
  checkMatchCodeTables,
  compareCodeTables,
  createTeamCodeTableFromBuiltin,
  createTeamCodeTableFromMatch,
  editCodeTableEntry,
  findCodeDefinition,
  findDuplicateNames,
  getBuiltinCodeTable,
  newerTeamCodeTable,
  proposeTeamCodeTableUpdate,
  readTeamCodeTable,
  resolveCodeOptionsForMatches,
  resolveMatchSideCode,
  resolveMatchSideCodeTables,
  resolveTeamCode,
  resolveTeamCodeTableUpdate,
  type CodeTableMatch,
} from './index';

const tables = (combinations: string[], calls: string[] = []): DataVolleyCodeTables => parseCodeTableRows(combinations, calls);

// Generic rows in the .dvw layout: code;zone;side;type;name;;colour;coord;attacker;;
const TEAM = tables(
  ['X5;4;R;T;Shoot 4;;0;4912;F;;', 'X6;2;L;T;Shoot 2;;0;4988;B;;', 'V5;4;R;H;High 4;;0;4912;F;;'],
  ['K1;;Quick front;;0;0;0;0;;0;', 'K2;;Quick back;;0;0;0;0;;0;'],
);

const match = (id: string, codeTables?: DataVolleyCodeTables, home = 'team-a', away = 'team-b'): CodeTableMatch => ({
  metadata: { id },
  homeSelection: { archivedTeamId: home, teamId: `${id}-home` },
  awaySelection: { archivedTeamId: away, teamId: `${id}-away` },
  ...(codeTables ? { dataVolleyCodeTables: codeTables } : {}),
});

describe('built-in code tables', () => {
  it('holds the two tables of the sampled files, row for row', () => {
    const lega = getBuiltinCodeTable('lega-volley-femminile');
    const vnl = getBuiltinCodeTable('vnl-2021-male');
    expect(lega.attackCombinationRows).toHaveLength(31);
    expect(lega.setterCallRows).toHaveLength(5);
    expect(vnl.attackCombinationRows).toHaveLength(33);
    expect(vnl.setterCallRows).toHaveLength(5);
    expect(lega.setterCallRows.map((row) => row.split(';').slice(0, 3).join(';'))).toEqual([
      'K1;;1 TEMPO', 'K7;;SEVEN', 'K2;;ZERO', 'KF;;FAST', 'KE;;No First Tempo',
    ]);
    expect(vnl.setterCallRows.map((row) => row.split(';').slice(0, 3).join(';'))).toEqual([
      'K1;;Quick ahead', 'KM;;Push', 'K2;;Quick behind', 'K7;;Gap', 'KS;;Slide',
    ]);
    for (const table of BUILTIN_CODE_TABLES) {
      // Every row is read back into one definition, its fields kept verbatim (without the trailing separator).
      expect(table.tables.attackCombinations.map((d) => `${d.rawFields.join(';')};`)).toEqual([...table.attackCombinationRows]);
      expect(table.tables.setterCalls.map((d) => `${d.rawFields.join(';')};`)).toEqual([...table.setterCallRows]);
      expect(table.tables).toEqual(parseCodeTableRows(table.attackCombinationRows, table.setterCallRows));
      for (const row of [...table.attackCombinationRows, ...table.setterCallRows]) expect(row).not.toContain(String.fromCharCode(0x2014));
    }
  });

  it('uses the women league table as default, the same one matches scouted in the app fall back to', () => {
    expect(DEFAULT_BUILTIN_CODE_TABLE_ID).toBe('lega-volley-femminile');
    expect(getBuiltinCodeTable().tables).toBe(DEFAULT_DATAVOLLEY_CODE_TABLES);
    expect(getBuiltinCodeTable('unknown-id').id).toBe('lega-volley-femminile');
    expect(getBuiltinCodeTable().attackCombinationRows).toBe(DEFAULT_ATTACK_COMBINATION_ROWS);
    expect(getBuiltinCodeTable().setterCallRows).toBe(DEFAULT_SETTER_CALL_ROWS);
  });

  it('gives the same code different meanings in the two tables', () => {
    const lega = getBuiltinCodeTable('lega-volley-femminile').tables;
    const vnl = getBuiltinCodeTable('vnl-2021-male').tables;
    for (const code of ['X1', 'X5', 'X9', 'K7', 'CB']) {
      const left = findCodeDefinition(lega, code);
      const right = findCodeDefinition(vnl, code);
      expect(left && right).toBeTruthy();
      expect(left).not.toEqual(right);
    }
    expect(findCodeDefinition(vnl, 'k7')?.description).toBe('Gap');
    expect(findCodeDefinition(vnl, 'KF')).toBeNull();
  });
});

describe('team code table records', () => {
  it('reads older teams with no table, and broken values, as no table', () => {
    expect(readTeamCodeTable(undefined)).toBeNull();
    expect(readTeamCodeTable('x')).toBeNull();
    expect(readTeamCodeTable({ source: { kind: 'builtin' } })).toBeNull();
    const read = readTeamCodeTable({
      attackCombinations: [{ code: ' x5 ', description: 'A', startZone: 12, rawFields: ['X5'] }, { code: 'X5' }, { nope: 1 }],
      setterCalls: 'bad',
      source: { kind: 'builtin', builtinId: 'missing' },
      updatedAt: 'not a date',
    });
    expect(read).toEqual({
      attackCombinations: [{ code: 'X5', description: 'A', rawFields: ['X5'] }],
      setterCalls: [],
      source: { kind: 'unknown' },
      updatedAt: new Date(0).toISOString(),
    });
  });

  it('copies a built-in table or a match table, and a later change always has a later time', () => {
    const now = new Date('2026-11-30T10:00:00.000Z');
    const first = createTeamCodeTableFromBuiltin('vnl-2021-male', now);
    expect(first.source).toEqual({ kind: 'builtin', builtinId: 'vnl-2021-male' });
    expect(first.setterCalls.map((d) => d.code)).toEqual(['K1', 'KM', 'K2', 'K7', 'KS']);
    // The copy does not share arrays with the built-in table.
    first.setterCalls[0].rawFields[0] = 'ZZ';
    expect(getBuiltinCodeTable('vnl-2021-male').tables.setterCalls[0].rawFields[0]).toBe('K1');

    const earlierClock = new Date('2026-11-29T10:00:00.000Z');
    const second = createTeamCodeTableFromMatch({ metadata: { id: 'm1' }, dataVolleyCodeTables: TEAM }, earlierClock, first)!;
    expect(second.source).toEqual({ kind: 'dvw', matchId: 'm1' });
    expect(Date.parse(second.updatedAt)).toBeGreaterThan(Date.parse(first.updatedAt));
    expect(createTeamCodeTableFromMatch({ dataVolleyCodeTables: { attackCombinations: [], setterCalls: [] } })).toBeNull();
  });

  it('keeps the newer table, and a table over none', () => {
    const older = createTeamCodeTableFromBuiltin('lega-volley-femminile', new Date('2026-01-01T00:00:00Z'));
    const newer = createTeamCodeTableFromBuiltin('vnl-2021-male', new Date('2026-02-01T00:00:00Z'));
    expect(newerTeamCodeTable(older, newer)).toBe('right');
    expect(newerTeamCodeTable(newer, older)).toBe('left');
    expect(newerTeamCodeTable(undefined, older)).toBe('right');
    expect(newerTeamCodeTable(undefined, undefined)).toBe('same');
    expect(newerTeamCodeTable(older, structuredClone(older))).toBe('same');
  });
});

describe('comparing a team table with an incoming one', () => {
  const incoming = tables(
    [
      'X5;4;R;T;Shoot 4;;99;1111;F;;', // identical meaning (colour and coordinates do not count)
      'X6;2;L;Q;Shoot 2;;0;4988;B;;', // same code, other ball type
      'X7;4;R;Q;Seven;;0;4932;C;;', // new
      'X8;9;C;T;High 4;;0;4186;B;;', // new code, name already used by V5
    ],
    ['K1;;Quick front;;0;0;0;0;;0;', 'K7;;Gap;;0;0;0;0;;0;'],
  );

  it('sorts the entries into added, identical and the two kinds of conflict', () => {
    const comparison = compareCodeTables(TEAM, incoming);
    expect(comparison.added.map((e) => e.code)).toEqual(['X7', 'K7']);
    expect(comparison.identical.map((e) => e.code)).toEqual(['X5', 'K1']);
    expect(comparison.conflicts).toHaveLength(2);
    const [definition, duplicate] = comparison.conflicts;
    expect(definition).toMatchObject({ kind: 'definition', code: 'X6', differences: ['ballType'] });
    expect(duplicate).toMatchObject({ kind: 'duplicateName', name: 'High 4', incoming: { code: 'X8' } });
    if (duplicate.kind === 'duplicateName') expect(duplicate.existing.map((e) => e.code)).toEqual(['V5']);
  });

  it('merges only the new codes until the user decides', () => {
    const result = applyCodeTableDecisions(TEAM, incoming);
    expect(result.pending).toHaveLength(2);
    expect(result.changed).toBe(true);
    expect(result.tables.attackCombinations.map((d) => d.code)).toEqual(['X5', 'X6', 'V5', 'X7']);
    expect(findCodeDefinition(result.tables, 'X6')?.ballType).toBe('T');
    // The inputs are untouched.
    expect(TEAM.attackCombinations).toHaveLength(3);
  });

  it('applies decisions: take the incoming meaning, or keep both with a typed name', () => {
    const result = applyCodeTableDecisions(TEAM, incoming, [
      { conflictId: 'definition:attackCombinations:X6', action: 'takeIncoming' },
      { conflictId: 'duplicateName:attackCombinations:X8', action: 'keepBoth', editIncoming: { description: 'High D' } },
    ]);
    expect(result.errors).toEqual([]);
    expect(result.pending).toEqual([]);
    expect(findCodeDefinition(result.tables, 'X6')?.ballType).toBe('Q');
    expect(findCodeDefinition(result.tables, 'X8')?.description).toBe('High D');
    // The raw row follows the edit.
    expect(result.tables.attackCombinations.find((d) => d.code === 'X8')?.rawFields[4]).toBe('High D');
    expect(result.duplicateNames).toEqual([]);
  });

  it('keeps both meanings of one code only when one moves to a free code', () => {
    const refused = applyCodeTableDecisions(TEAM, incoming, [{ conflictId: 'definition:attackCombinations:X6', action: 'keepBoth' }]);
    expect(refused.errors[0].errors).toContainEqual({ target: 'decision', field: 'code', reason: 'inUse' });
    expect(refused.pending.map((c) => c.id)).toContain('definition:attackCombinations:X6');

    const taken = applyCodeTableDecisions(TEAM, incoming, [
      { conflictId: 'definition:attackCombinations:X6', action: 'keepBoth', editIncoming: { code: 'X5', description: 'Fast 2' } },
    ]);
    expect(taken.errors[0].errors).toContainEqual({ target: 'incoming', field: 'code', reason: 'inUse' });

    const moved = applyCodeTableDecisions(TEAM, incoming, [
      { conflictId: 'definition:attackCombinations:X6', action: 'keepBoth', editIncoming: { code: 'XQ', description: 'Fast 2' } },
    ]);
    expect(moved.errors).toEqual([]);
    expect(findCodeDefinition(moved.tables, 'X6')?.ballType).toBe('T');
    expect(findCodeDefinition(moved.tables, 'XQ')).toMatchObject({ ballType: 'Q', description: 'Fast 2' });
  });

  it('refuses a taken-over name that another code has, unless allowed, and flags it', () => {
    const current = tables(['X1;3;R;Q;Quick;;0;0;C;;', 'X2;2;L;Q;Back quick;;0;0;C;;']);
    const other = tables(['X1;3;R;Q;Back quick;;0;0;C;;']);
    const refused = applyCodeTableDecisions(current, other, [{ conflictId: 'definition:attackCombinations:X1', action: 'takeIncoming' }]);
    expect(refused.errors[0].errors).toEqual([{ target: 'decision', field: 'description', reason: 'duplicate' }]);
    const allowed = applyCodeTableDecisions(current, other, [
      { conflictId: 'definition:attackCombinations:X1', action: 'takeIncoming', allowDuplicateName: true },
    ]);
    expect(allowed.duplicateNames).toEqual([{ section: 'attackCombinations', name: 'Back quick', codes: ['X1', 'X2'] }]);
  });

  it('reports decisions for conflicts that do not exist', () => {
    const result = applyCodeTableDecisions(TEAM, TEAM, [{ conflictId: 'definition:setterCalls:K9', action: 'keepCurrent' }]);
    expect(result.changed).toBe(false);
    expect(result.errors).toEqual([{ conflictId: 'definition:setterCalls:K9', errors: [{ target: 'decision', field: 'entry', reason: 'notFound' }] }]);
  });
});

describe('editing one entry', () => {
  it('validates the code format, a free code and the values', () => {
    expect(editCodeTableEntry(TEAM, 'setterCalls', 'K1', { code: 'X1' })).toMatchObject({ ok: false, errors: [{ field: 'code', reason: 'invalidFormat' }] });
    expect(editCodeTableEntry(TEAM, 'setterCalls', 'K1', { code: 'K2' })).toMatchObject({ ok: false, errors: [{ field: 'code', reason: 'inUse' }] });
    expect(editCodeTableEntry(TEAM, 'attackCombinations', 'X5', { code: 'KX' })).toMatchObject({ ok: false, errors: [{ field: 'code', reason: 'invalidFormat' }] });
    expect(editCodeTableEntry(TEAM, 'attackCombinations', 'X5', { code: 'X55' })).toMatchObject({ ok: false });
    expect(editCodeTableEntry(TEAM, 'attackCombinations', 'X5', { description: ' ' })).toMatchObject({ ok: false, errors: [{ field: 'description', reason: 'empty' }] });
    expect(editCodeTableEntry(TEAM, 'attackCombinations', 'X5', { description: 'a;b' })).toMatchObject({ ok: false });
    expect(editCodeTableEntry(TEAM, 'attackCombinations', 'X5', { startZone: 10, ballType: 'Z', targetAttacker: 'Q' })).toMatchObject({ ok: false });
    expect(editCodeTableEntry(TEAM, 'setterCalls', 'K1', { startZone: 3 })).toMatchObject({ ok: false, errors: [{ reason: 'notApplicable' }] });
    expect(editCodeTableEntry(TEAM, 'setterCalls', 'K9', { description: 'x' })).toMatchObject({ ok: false, errors: [{ reason: 'notFound' }] });
  });

  it('moves an entry to a free code, keeps the raw row in step and flags a duplicate name', () => {
    const moved = editCodeTableEntry(TEAM, 'setterCalls', 'K2', { code: 'kb', description: 'Quick front' });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.entry).toEqual({ section: 'setterCalls', code: 'KB', description: 'Quick front' });
    expect(moved.tables.setterCalls[1].rawFields.slice(0, 3)).toEqual(['KB', '', 'Quick front']);
    expect(moved.duplicateNames).toEqual([{ section: 'setterCalls', name: 'Quick front', codes: ['K1', 'KB'] }]);
    expect(TEAM.setterCalls[1].code).toBe('K2');

    const zone = editCodeTableEntry(TEAM, 'attackCombinations', 'X5', { startZone: null, ballType: 'q' });
    expect(zone.ok && zone.entry).toEqual({ section: 'attackCombinations', code: 'X5', description: 'Shoot 4', ballType: 'Q', targetAttacker: 'F' });
  });

  it('looks at the two tables apart for duplicate names', () => {
    expect(findDuplicateNames(tables(['CF;2;L;N;FAST;;0;0;C;;'], ['KF;;FAST;;0;0;0;0;;0;']))).toEqual([]);
  });
});

describe('resolver', () => {
  const vnlTeam = { id: 'team-a', codeTable: createTeamCodeTableFromBuiltin('vnl-2021-male', new Date('2026-11-01T00:00:00Z')) };
  const plainTeam = { id: 'team-b' };

  it('uses the team table, then the match tables, then the default', () => {
    const fileMatch = match('m1', TEAM);
    expect(resolveMatchSideCodeTables(fileMatch, 'home', [vnlTeam, plainTeam]).origin).toBe('team');
    expect(resolveMatchSideCodeTables(fileMatch, 'away', [vnlTeam, plainTeam]).origin).toBe('match');
    expect(resolveMatchSideCodeTables(match('m2'), 'away', [vnlTeam, plainTeam])).toMatchObject({ origin: 'builtin', builtinId: 'lega-volley-femminile' });
    expect(resolveMatchSideCode(fileMatch, 'home', [vnlTeam], 'K7')?.description).toBe('Gap');
    expect(resolveMatchSideCode(fileMatch, 'away', [vnlTeam], 'K7')).toBeNull();
    expect(resolveTeamCode(plainTeam, 'K7')?.description).toBe('SEVEN');
    expect(resolveTeamCode(vnlTeam, 'ZZ')).toBeNull();
  });

  it('never links an unnamed opponent to a team', () => {
    const unnamed: CodeTableMatch = { ...match('m1'), awaySelection: { teamId: 'team-a', unnamedOpponent: true } };
    expect(resolveMatchSideCodeTables(unnamed, 'away', [vnlTeam]).origin).toBe('builtin');
  });

  it('offers the codes with names, which are in the data, and where tables disagree', () => {
    const options = resolveCodeOptionsForMatches(
      [{ match: match('m1'), side: 'home' }, { match: match('m1'), side: 'away' }],
      [vnlTeam, plainTeam],
      { setterCalls: ['k7', 'KZ'], combinationCodes: ['X5'] },
    );
    const k7 = options.setterCalls.find((o) => o.code === 'K7')!;
    expect(k7.disagreement).toBe(true);
    expect(k7.definition).toBeNull();
    expect(k7.definitions.map((v) => v.definition.description).sort()).toEqual(['Gap', 'SEVEN']);
    const kz = options.setterCalls.find((o) => o.code === 'KZ')!;
    expect(kz).toMatchObject({ inTable: false, inData: true, definition: null, disagreement: false });
    const km = options.setterCalls.find((o) => o.code === 'KM')!;
    expect(km).toMatchObject({ inTable: true, inData: false, disagreement: false });
    expect(km.definition?.description).toBe('Push');
    expect(options.disagreeingTeamIds.sort()).toEqual(['team-a', 'team-b']);
    expect(options.hasData).toEqual({ setterCalls: true, combinationCodes: true });
    const vRow = options.rows.find((r) => r.section === 'attackCombinations' && r.letter === 'V')!;
    expect(vRow.inData).toBe(false);
    expect(options.rows.find((r) => r.letter === 'X')?.codesInData).toEqual(['X5']);
  });

  it('says there is no data when no used codes are given', () => {
    const options = resolveCodeOptionsForMatches([{ match: match('m1'), side: 'home' }], []);
    expect(options.dataKnown).toBe(false);
    expect(options.hasData).toEqual({ setterCalls: false, combinationCodes: false });
    expect(options.disagreements).toEqual([]);
  });

  it('tells whether the files of a list of matches conflict with their teams', () => {
    const otherFile = tables(['X5;4;R;Q;Other;;0;0;F;;']);
    const quiet = checkMatchCodeTables([match('m1', TEAM), match('m2', TEAM)], [{ id: 'team-a' }, { id: 'team-b' }]);
    expect(quiet.hasTeamConflicts).toBe(false);
    expect(quiet.teams).toEqual([]);

    const noisy = checkMatchCodeTables([match('m1', TEAM), match('m2', otherFile)], [{ id: 'team-a' }, { id: 'team-b' }]);
    expect(noisy.hasTeamConflicts).toBe(true);
    expect(noisy.hasConflicts).toBe(true);
    expect(noisy.teams.map((t) => t.teamId).sort()).toEqual(['team-a', 'team-b']);
    expect(noisy.teams[0].incoming[0].matchIds).toEqual(['m2']);

    // Teams not in the archive are left out when the archive is given.
    expect(checkMatchCodeTables([match('m1', TEAM), match('m2', otherFile)], [{ id: 'team-a' }]).teams.map((t) => t.teamId)).toEqual(['team-a']);
  });
});

describe('proposing the update after a .dvw import', () => {
  const now = new Date('2026-11-30T12:00:00.000Z');

  it('proposes nothing for a match without tables, and a first table for a team with none', () => {
    expect(proposeTeamCodeTableUpdate({}, { metadata: { id: 'm' } }, now)).toEqual({ kind: 'none' });
    const created = proposeTeamCodeTableUpdate({ codeTable: undefined }, { metadata: { id: 'm' }, dataVolleyCodeTables: TEAM }, now);
    expect(created.kind).toBe('create');
    if (created.kind === 'create') expect(created.table.source).toEqual({ kind: 'dvw', matchId: 'm' });
  });

  it('proposes unchanged, or a merge with the added codes and the conflicts', () => {
    const team = { codeTable: createTeamCodeTableFromMatch({ dataVolleyCodeTables: TEAM }, new Date('2026-11-01T00:00:00Z'))! };
    expect(proposeTeamCodeTableUpdate(team, { dataVolleyCodeTables: TEAM }, now).kind).toBe('unchanged');

    const incoming = tables(['X5;4;R;Q;Shoot 4;;0;0;F;;', 'X7;4;R;Q;Seven;;0;0;C;;']);
    const proposal = proposeTeamCodeTableUpdate(team, { dataVolleyCodeTables: incoming }, now);
    expect(proposal.kind).toBe('merge');
    if (proposal.kind !== 'merge') return;
    expect(proposal.hasConflicts).toBe(true);
    expect(proposal.merged.attackCombinations.map((d) => d.code)).toEqual(['X5', 'X6', 'V5', 'X7']);
    expect(findCodeDefinition(proposal.merged, 'X5')?.ballType).toBe('T');
    expect(proposal.merged.updatedAt).toBe(now.toISOString());

    const resolved = resolveTeamCodeTableUpdate(proposal.current, incoming, [
      { conflictId: proposal.comparison.conflicts[0].id, action: 'takeIncoming' },
    ], now);
    expect(resolved.resolution.pending).toEqual([]);
    expect(findCodeDefinition(resolved.table, 'X5')?.ballType).toBe('Q');
    expect(resolved.table.source).toEqual({ kind: 'dvw' });

    const untouched = resolveTeamCodeTableUpdate(team.codeTable, TEAM, [], now);
    expect(untouched.table).toBe(team.codeTable);
  });
});
