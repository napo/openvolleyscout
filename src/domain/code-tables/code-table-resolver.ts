// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which code table names the codes of a team or of a match side, and which
 * codes a filter offers for a set of matches.
 *
 * The table in use for a match side is, in this order:
 * 1. the table of the team (`ArchivedTeam.codeTable`), when the side is linked
 *    to an archived team that has one;
 * 2. otherwise the tables the match itself carries (an imported .dvw);
 * 3. otherwise the default built-in table.
 * A team on its own (no match) has its table or the default built-in one.
 * Older data has no team table at all and keeps working through 2 and 3.
 *
 * A code found in the data but in no table has no meaning here: it is offered
 * by its code only (`definition: null`). When the tables in use for the
 * chosen matches give a code different meanings, no meaning is picked: the
 * option lists each one with the teams and matches behind it.
 *
 * Pure functions, no storage. Runs under ts-node too: relative imports only.
 */

import type { TeamSide } from '../common/enums';
import { normalizeTouchCode, type DataVolleyCodeTables } from '../match/code-tables';
import {
  DEFAULT_BUILTIN_CODE_TABLE_ID,
  getBuiltinCodeTable,
  type BuiltinCodeTableId,
} from './builtin-code-tables';
import { compareCodeTables, type CodeTableComparison } from './code-table-conflicts';
import {
  CODE_TABLE_SECTIONS,
  compareCodes,
  findCodeDefinition,
  listCodeTableEntries,
  normalizeCodeName,
  sameCodeDefinition,
  sectionOfCode,
  type CodeTableEntry,
  type CodeTableSection,
} from './code-table-entries';
import { hasOwnCodeTables, readTeamCodeTable } from './team-code-table';

/** A team as the resolver needs it: its id and whatever is stored as its table. */
export interface CodeTableTeam {
  id: string;
  codeTable?: unknown;
}

/** A match as the resolver needs it (a `MatchProject` fits). */
export interface CodeTableMatch {
  metadata: { id: string };
  homeSelection?: { archivedTeamId?: string; teamId?: string; unnamedOpponent?: boolean };
  awaySelection?: { archivedTeamId?: string; teamId?: string; unnamedOpponent?: boolean };
  homeTeam?: { id?: string };
  awayTeam?: { id?: string };
  dataVolleyCodeTables?: DataVolleyCodeTables;
}

export type CodeTableTeams = ReadonlyMap<string, CodeTableTeam> | readonly CodeTableTeam[];

export type CodeTableOrigin = 'team' | 'match' | 'builtin';

/** A table in use and where it comes from. */
export interface ResolvedCodeTables {
  tables: DataVolleyCodeTables;
  origin: CodeTableOrigin;
  /** The team the table is used for, when known (also when the table is not the team's own). */
  teamId?: string;
  /** The match whose own tables these are (`origin: 'match'`), or the match the table is used for. */
  matchId?: string;
  /** Which built-in table (`origin: 'builtin'`). */
  builtinId?: BuiltinCodeTableId;
}

function findTeam(teams: CodeTableTeams | null | undefined, teamId: string | undefined): CodeTableTeam | undefined {
  if (!teams || !teamId) return undefined;
  if (Array.isArray(teams)) return (teams as readonly CodeTableTeam[]).find((team) => team.id === teamId);
  return (teams as ReadonlyMap<string, CodeTableTeam>).get(teamId);
}

function builtinTables(): Pick<ResolvedCodeTables, 'tables' | 'origin' | 'builtinId'> {
  return { tables: getBuiltinCodeTable(DEFAULT_BUILTIN_CODE_TABLE_ID).tables, origin: 'builtin', builtinId: DEFAULT_BUILTIN_CODE_TABLE_ID };
}

/** The table of a team: its own, or the default built-in one when it has none (or none that can be read). */
export function resolveTeamCodeTables(team: CodeTableTeam | null | undefined): ResolvedCodeTables {
  const own = readTeamCodeTable(team?.codeTable);
  if (own) return { tables: own, origin: 'team', teamId: team!.id };
  return { ...builtinTables(), ...(team?.id ? { teamId: team.id } : {}) };
}

/**
 * The team id of a match side, read as the rest of the app does (archived
 * team first). None for an unnamed opponent, which is never an archived team.
 */
export function matchSideTeamId(match: CodeTableMatch, side: TeamSide): string | undefined {
  const selection = side === 'home' ? match.homeSelection : match.awaySelection;
  if (selection?.unnamedOpponent) return undefined;
  const team = side === 'home' ? match.homeTeam : match.awayTeam;
  return selection?.archivedTeamId || selection?.teamId || team?.id || undefined;
}

/** The table in use for one side of a match (team table, then the match's own tables, then the default). */
export function resolveMatchSideCodeTables(
  match: CodeTableMatch,
  side: TeamSide,
  teams?: CodeTableTeams | null,
): ResolvedCodeTables {
  const teamId = matchSideTeamId(match, side);
  const matchId = match.metadata.id;
  const own = readTeamCodeTable(findTeam(teams, teamId)?.codeTable);
  if (own) return { tables: own, origin: 'team', teamId, matchId };
  if (hasOwnCodeTables(match)) return { tables: match.dataVolleyCodeTables, origin: 'match', teamId, matchId };
  return { ...builtinTables(), teamId, matchId };
}

/** What `code` means for a team, or null when its table does not have it. */
export function resolveTeamCode(team: CodeTableTeam | null | undefined, code: string | null | undefined): CodeTableEntry | null {
  return findCodeDefinition(resolveTeamCodeTables(team).tables, code);
}

/** What `code` means for one side of a match, or null when the table in use does not have it. */
export function resolveMatchSideCode(
  match: CodeTableMatch,
  side: TeamSide,
  teams: CodeTableTeams | null | undefined,
  code: string | null | undefined,
): CodeTableEntry | null {
  return findCodeDefinition(resolveMatchSideCodeTables(match, side, teams).tables, code);
}

/**
 * A text that is the same for two tables exactly when they give every code
 * the same meaning (colours, coordinates and the order of the rows do not count).
 */
export function codeTablesFingerprint(tables: DataVolleyCodeTables): string {
  return listCodeTableEntries(tables)
    .map((entry) => [
      entry.section, entry.code, normalizeCodeName(entry.description), entry.startZone ?? '', entry.ballType ?? '', entry.targetAttacker ?? '',
    ].join('|'))
    .sort()
    .join('\n');
}

/** The tables behind a meaning: whose they are and for which matches they are in use. */
export interface CodeTableSourceRef {
  origin: CodeTableOrigin;
  teamId?: string;
  builtinId?: BuiltinCodeTableId;
  /** The matches the table is in use for (empty when it was resolved for a team alone). */
  matchIds: string[];
}

export interface CodeDefinitionVariant {
  definition: CodeTableEntry;
  sources: CodeTableSourceRef[];
}

/** One code a filter can offer. */
export interface CodeOption {
  code: string;
  section: CodeTableSection;
  /** The first character: the row of the code in the filter (K, X, V, C, ...). */
  letter: string;
  /**
   * What the code means, when every table in use that has it agrees. Null
   * when no table has it (shown by its code only) or when they disagree.
   */
  definition: CodeTableEntry | null;
  /** Each different meaning found, with the tables behind it. More than one is a disagreement. */
  definitions: CodeDefinitionVariant[];
  disagreement: boolean;
  /** Whether a table in use has the code. */
  inTable: boolean;
  /** Whether the code occurs in the data (always false when no used codes were given). */
  inData: boolean;
}

/** One row of a filter: the codes sharing a first character. */
export interface CodeLetterRow {
  section: CodeTableSection;
  letter: string;
  codes: string[];
  /** The codes of the row that occur in the data. */
  codesInData: string[];
  /** Whether any code of the row occurs in the data: a row with none can be hidden. */
  inData: boolean;
}

export interface CodeOptions {
  /** The Base filter (K codes). */
  setterCalls: CodeOption[];
  /** The Combination filter. */
  combinationCodes: CodeOption[];
  rows: CodeLetterRow[];
  /** Whether used codes were given, so `inData` says something. */
  dataKnown: boolean;
  /** Whether any setter call / any combination occurs in the data: a filter with none can be hidden. */
  hasData: { setterCalls: boolean; combinationCodes: boolean };
  /** The codes the tables in use give different meanings. */
  disagreements: CodeOption[];
  /** The teams whose tables are part of a disagreement. */
  disagreeingTeamIds: string[];
}

/** The codes found in the data, as `collectAttackCodeOptions` gives them. */
export interface UsedCodes {
  setterCalls?: Iterable<string>;
  combinationCodes?: Iterable<string>;
}

function sourceKey(resolved: ResolvedCodeTables): string {
  if (resolved.origin === 'team') return `team:${resolved.teamId ?? ''}`;
  if (resolved.origin === 'builtin') return `builtin:${resolved.builtinId ?? ''}:${resolved.teamId ?? ''}`;
  return `match:${resolved.teamId ?? ''}:${codeTablesFingerprint(resolved.tables)}`;
}

/**
 * The codes a filter offers, given the tables in use (one per team or match
 * side in scope, see `resolveTeamCodeTables` / `resolveMatchSideCodeTables`)
 * and, when known, the codes found in the data.
 *
 * Offered are the codes of the tables plus the codes of the data that no
 * table has. Each says whether it is in a table and whether it is in the
 * data, so a screen can hide the codes, rows and filters with no data, or
 * show the whole table.
 */
export function resolveCodeOptions(
  resolvedTables: readonly ResolvedCodeTables[],
  usedCodes?: UsedCodes | null,
): CodeOptions {
  // The same table in use for many matches counts once, with all its matches.
  const sources = new Map<string, { tables: DataVolleyCodeTables; ref: CodeTableSourceRef }>();
  for (const resolved of resolvedTables) {
    const key = sourceKey(resolved);
    let source = sources.get(key);
    if (!source) {
      const ref: CodeTableSourceRef = { origin: resolved.origin, matchIds: [] };
      if (resolved.teamId) ref.teamId = resolved.teamId;
      if (resolved.builtinId) ref.builtinId = resolved.builtinId;
      source = { tables: resolved.tables, ref };
      sources.set(key, source);
    }
    if (resolved.matchId && !source.ref.matchIds.includes(resolved.matchId)) source.ref.matchIds.push(resolved.matchId);
  }

  const used = new Set<string>();
  for (const list of [usedCodes?.setterCalls, usedCodes?.combinationCodes]) {
    for (const raw of list ?? []) {
      const code = normalizeTouchCode(raw);
      if (code) used.add(code);
    }
  }

  const variantsByCode = new Map<string, CodeDefinitionVariant[]>();
  for (const { tables, ref } of sources.values()) {
    for (const entry of listCodeTableEntries(tables)) {
      // A K code is always a setter call and never a combination, whatever table lists it.
      if (entry.section !== sectionOfCode(entry.code)) continue;
      const variants = variantsByCode.get(entry.code) ?? [];
      const same = variants.find((variant) => sameCodeDefinition(variant.definition, entry));
      if (same) {
        if (!same.sources.includes(ref)) same.sources.push(ref);
      } else {
        variants.push({ definition: entry, sources: [ref] });
      }
      variantsByCode.set(entry.code, variants);
    }
  }

  const options: CodeOption[] = [...new Set([...variantsByCode.keys(), ...used])].sort(compareCodes).map((code) => {
    const definitions = variantsByCode.get(code) ?? [];
    return {
      code,
      section: sectionOfCode(code),
      letter: code.charAt(0),
      definition: definitions.length === 1 ? definitions[0].definition : null,
      definitions,
      disagreement: definitions.length > 1,
      inTable: definitions.length > 0,
      inData: used.has(code),
    };
  });

  const rows: CodeLetterRow[] = [];
  for (const section of CODE_TABLE_SECTIONS) {
    const byLetter = new Map<string, CodeLetterRow>();
    for (const option of options) {
      if (option.section !== section) continue;
      let row = byLetter.get(option.letter);
      if (!row) {
        row = { section, letter: option.letter, codes: [], codesInData: [], inData: false };
        byLetter.set(option.letter, row);
      }
      row.codes.push(option.code);
      if (option.inData) {
        row.codesInData.push(option.code);
        row.inData = true;
      }
    }
    rows.push(...byLetter.values());
  }

  const disagreements = options.filter((option) => option.disagreement);
  const disagreeingTeamIds = new Set<string>();
  for (const option of disagreements) {
    for (const variant of option.definitions) {
      for (const source of variant.sources) {
        if (source.teamId) disagreeingTeamIds.add(source.teamId);
      }
    }
  }
  const setterCalls = options.filter((option) => option.section === 'setterCalls');
  const combinationCodes = options.filter((option) => option.section === 'attackCombinations');
  return {
    setterCalls,
    combinationCodes,
    rows,
    dataKnown: Boolean(usedCodes),
    hasData: {
      setterCalls: setterCalls.some((option) => option.inData),
      combinationCodes: combinationCodes.some((option) => option.inData),
    },
    disagreements,
    disagreeingTeamIds: [...disagreeingTeamIds],
  };
}

/** One side of a match a filter looks at. */
export interface CodeTableScope {
  match: CodeTableMatch;
  side: TeamSide;
}

/** `resolveCodeOptions` for the sides of the matches in scope. */
export function resolveCodeOptionsForMatches(
  scopes: readonly CodeTableScope[],
  teams?: CodeTableTeams | null,
  usedCodes?: UsedCodes | null,
): CodeOptions {
  return resolveCodeOptions(scopes.map(({ match, side }) => resolveMatchSideCodeTables(match, side, teams)), usedCodes);
}

/** A file table of a team that is not the same as the table the team is read with. */
export interface IncomingMatchCodeTables {
  /** The matches of the team carrying this table. */
  matchIds: string[];
  tables: DataVolleyCodeTables;
  /** Against the team's reference table: new codes, same codes, conflicts. */
  comparison: CodeTableComparison;
}

export interface TeamCodeTablesCheck {
  teamId: string;
  /**
   * What the files are compared with: the team's own table, or, for a team
   * with none, the tables of the first of its matches that has some.
   */
  reference: ResolvedCodeTables;
  /** The different file tables of the team, each compared with the reference. */
  incoming: IncomingMatchCodeTables[];
  /** Whether any of them has a conflict the user must settle. */
  hasConflicts: boolean;
}

export interface MatchCodeTablesCheck {
  /** Teams whose files carry a table other than the one the team is read with. */
  teams: TeamCodeTablesCheck[];
  /** A file table conflicts with the table of its team (or two files of a team conflict): the user must decide. */
  hasTeamConflicts: boolean;
  /** Codes the tables in use for these matches give different meanings (between teams). */
  disagreements: CodeOption[];
  hasDisagreements: boolean;
  /** Either of the two: there is something to ask the user. */
  hasConflicts: boolean;
}

/**
 * For a list of matches: whether the tables of their files and of their
 * teams conflict, for the "ask the user" step. Each match's own tables are
 * compared with the table of each of its two teams; equal file tables of a
 * team are compared once. Matches without tables of their own bring nothing
 * to compare. Changes nothing.
 */
export function checkMatchCodeTables(
  matches: readonly CodeTableMatch[],
  teams?: CodeTableTeams | null,
): MatchCodeTablesCheck {
  interface FileTables { fingerprint: string; tables: DataVolleyCodeTables; matchIds: string[] }
  const filesByTeam = new Map<string, FileTables[]>();
  for (const match of matches) {
    if (!hasOwnCodeTables(match)) continue;
    const fingerprint = codeTablesFingerprint(match.dataVolleyCodeTables);
    const teamIds = new Set((['home', 'away'] as const).map((side) => matchSideTeamId(match, side)).filter((id): id is string => Boolean(id)));
    for (const teamId of teamIds) {
      // With the archive given, only its teams can get a table.
      if (teams && !findTeam(teams, teamId)) continue;
      const files = filesByTeam.get(teamId) ?? [];
      const same = files.find((file) => file.fingerprint === fingerprint);
      if (same) same.matchIds.push(match.metadata.id);
      else files.push({ fingerprint, tables: match.dataVolleyCodeTables, matchIds: [match.metadata.id] });
      filesByTeam.set(teamId, files);
    }
  }

  const checks: TeamCodeTablesCheck[] = [];
  for (const [teamId, files] of filesByTeam) {
    const own = readTeamCodeTable(findTeam(teams, teamId)?.codeTable);
    const reference: ResolvedCodeTables = own
      ? { tables: own, origin: 'team', teamId }
      : { tables: files[0].tables, origin: 'match', teamId, matchId: files[0].matchIds[0] };
    const referenceFingerprint = codeTablesFingerprint(reference.tables);
    const incoming = files
      .filter((file) => file.fingerprint !== referenceFingerprint)
      .map((file) => ({ matchIds: file.matchIds, tables: file.tables, comparison: compareCodeTables(reference.tables, file.tables) }))
      .filter((item) => item.comparison.added.length > 0 || item.comparison.conflicts.length > 0);
    if (incoming.length === 0) continue;
    checks.push({ teamId, reference, incoming, hasConflicts: incoming.some((item) => item.comparison.conflicts.length > 0) });
  }

  const scopes = matches.flatMap((match) => (['home', 'away'] as const).map((side) => ({ match, side })));
  const { disagreements } = resolveCodeOptionsForMatches(scopes, teams);
  const hasTeamConflicts = checks.some((check) => check.hasConflicts);
  return {
    teams: checks,
    hasTeamConflicts,
    disagreements,
    hasDisagreements: disagreements.length > 0,
    hasConflicts: hasTeamConflicts || disagreements.length > 0,
  };
}
