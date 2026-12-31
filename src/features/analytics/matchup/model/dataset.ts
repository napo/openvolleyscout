// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The single assembly point of the matchup: two lists of matches (the matches of team A and those
// of team B) become everything the shared UI reads: the parameters of the context, the profile of
// each team by rotation, the athletes, the systems and the rallies behind the numbers.
//
// It does not know where the matches come from: a history chosen for a report (several matches for
// each team) and the current match (one match, the sets already played) are the same input.
//
// Rules:
// - every match goes through teamRalliesOfMatch (from-match.ts): nothing of a match is read here;
// - m (params.referenceCp) is the pooled side-out rate of the rallies of both teams (referenceCpOf),
//   DEFAULT_REFERENCE_CP when no rally was received; the other parameters are the module defaults
//   (shrinkage k included), unless the caller overrides them;
// - an athlete keeps ONE key across the matches of a team. teamRalliesOfMatch already gives the id
//   of the archive, or jersey + surname when the match is not linked to the archive. When a team
//   has matches of both kinds, the unlinked name is renamed to the archive id it belongs to (only
//   when exactly one athlete of the archive carries that jersey and surname in the other matches);
// - a match listed twice for a team counts once.
import type { TeamSide } from '@src/domain/common/enums';
import { getMatchRoster } from '@src/domain/match/helpers';
import type { MatchProject } from '@src/domain/match/types';
import type { RoleLabelLocale } from '@src/domain/systems/role-labels';
import { mostFrequent, roleGroupOf } from '@src/components/player-role/player-role';
import type { TeamListRoles } from '@src/features/opponent-reports/model/athlete-roles';
import { toReportPlayer } from '@src/features/opponent-reports/model/report-metrics';
import { getIndicatorSettingsVersion } from '@src/features/scouting/model/indicator-settings';
import { efficiencyFnsFromIndicators, mergeMatchupPlayers, teamRalliesOfMatch } from './from-match';
import type { AnalyzeMatchupInput } from './incastro';
import { buildTeamProfile, referenceCpOf, type TeamProfile } from './profile';
import { buildSchemeProvider, fitSchemesToObservedRoles, matchupSchemesSignature, type MatchupTeamSchemes, type ObservedRotationRoles } from './scheme-provider';
import {
  createMatchupParams,
  setterPositionOfRotation,
  type CourtPos,
  type EfficiencyFns,
  type MatchupParams,
  type MatchupPlayer,
  type MatchupPlayers,
  type SchemeProvider,
  type TeamId,
  type TeamRally,
} from './types';

/** The m of a context where no rally was received (nothing to pool): a usual side-out rate. */
export const DEFAULT_REFERENCE_CP = 0.6;

export interface MatchupMatchInput {
  project: MatchProject;
  /** The side the team plays on in this match. */
  side: TeamSide;
  /** Only these sets of this match; wins over the team-wide `setNumbers`. */
  setNumbers?: readonly number[];
}

export interface MatchupTeamInput {
  /** The name shown for the team. */
  label: string;
  matches: ReadonlyArray<MatchupMatchInput>;
  /** The Systems blocks of the team; with none the team has no scheme and no system roles. */
  schemes?: MatchupTeamSchemes | null;
  /** Roles of the team list, by player key: they win over the roles written in the matches. */
  teamRoles?: TeamListRoles;
  /** Only these sets of every match (the current match: the sets already completed). */
  setNumbers?: readonly number[];
}

export interface BuildMatchupDatasetInput {
  /** The team whose start the coach chooses. */
  teamA: MatchupTeamInput;
  /** The other team. */
  teamB: MatchupTeamInput;
  /** The efficiency formulas; the active ones of the app (Settings) when omitted. */
  efficiency?: EfficiencyFns;
  /** Values that replace the computed parameters (undefined entries are ignored). */
  overrides?: Partial<MatchupParams>;
  /** Language of the role labels on the scheme dots. English when omitted. */
  locale?: RoleLabelLocale;
}

/** What the numbers of a team rest on. */
export interface MatchupSample {
  /** Matches that gave at least one rally. */
  matches: number;
  /** Sets that gave at least one rally. */
  sets: number;
  rallies: number;
  /** Matches of the input that gave no rally (team entered by name only, no rotation known, sets filtered out). */
  matchesWithoutData: number;
}

export type MatchupReferenceSource = 'rallies' | 'fallback' | 'override';

export interface MatchupDataset {
  /** referenceCp is the pooled CP of both teams; no shared `scheme` here: see `schemes`. */
  params: MatchupParams;
  /** Where params.referenceCp comes from: the rallies, DEFAULT_REFERENCE_CP, or the caller's override. */
  referenceSource: MatchupReferenceSource;
  profiles: { A: TeamProfile; B: TeamProfile };
  players: { A: MatchupPlayers; B: MatchupPlayers };
  /** The systems of each team, to be passed to analyzeMatchup as `schemes` (see matchupAnalysisInput). */
  schemes: { A: SchemeProvider | undefined; B: SchemeProvider | undefined };
  sample: { A: MatchupSample; B: MatchupSample };
  names: { A: string; B: string };
  /**
   * The rally records behind the profiles, in the order of the input matches, then by set and
   * rally. Each record carries its match id: a reader of one match (the start habits of
   * opponent-start-habits.ts, for instance) can be given the whole list.
   */
  rallies: { A: readonly TeamRally[]; B: readonly TeamRally[] };
}

const matchSideKey = (match: MatchupMatchInput): string => `${match.project.metadata.id}|${match.side}`;

/** The matches of a team, each (match, side) once: the first entry wins. */
function uniqueMatches(matches: ReadonlyArray<MatchupMatchInput>): MatchupMatchInput[] {
  const seen = new Set<string>();
  return matches.filter((match) => {
    const key = matchSideKey(match);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Unlinked key (jersey + surname) -> archive id, over the rosters of every match of the team.
 * Only when the answer is one: a name that two athletes of the archive carry is left alone.
 */
function archiveAliasesOf(matches: ReadonlyArray<MatchupMatchInput>): Map<string, string> {
  const candidates = new Map<string, Set<string>>();
  for (const match of matches) {
    for (const entry of getMatchRoster(match.project, match.side)) {
      if (!entry.archivedPlayerId) continue;
      // The key the same athlete has in a match that is not linked to the archive.
      const unlinkedKey = toReportPlayer({ ...entry, archivedPlayerId: undefined }).key;
      const ids = candidates.get(unlinkedKey) ?? new Set<string>();
      ids.add(entry.archivedPlayerId);
      candidates.set(unlinkedKey, ids);
    }
  }
  const aliases = new Map<string, string>();
  for (const [unlinkedKey, ids] of candidates) {
    if (ids.size === 1) aliases.set(unlinkedKey, [...ids][0]);
  }
  return aliases;
}

function renameKeys(
  rallies: readonly TeamRally[],
  players: MatchupPlayers,
  aliases: ReadonlyMap<string, string>,
): { rallies: TeamRally[]; players: MatchupPlayers } {
  if (!Object.keys(players).some((key) => aliases.has(key))) return { rallies: [...rallies], players };
  const rename = (key: string): string => aliases.get(key) ?? key;
  const renamedPlayers: Record<string, MatchupPlayer> = {};
  for (const player of Object.values(players)) {
    const key = rename(player.key);
    if (!renamedPlayers[key]) renamedPlayers[key] = { ...player, key };
  }
  const renamedRallies = rallies.map((rally): TeamRally => ({
    ...rally,
    ...(rally.lineup ? { lineup: rally.lineup.map((key) => (key === null ? null : rename(key))) } : {}),
    actions: rally.actions.map((action) => (action.playerKey ? { ...action, playerKey: rename(action.playerKey) } : action)),
  }));
  return { rallies: renamedRallies, players: renamedPlayers };
}

interface TeamData {
  rallies: TeamRally[];
  players: MatchupPlayers;
  matchCount: number;
}

function collectTeam(team: MatchupTeamInput): TeamData {
  const matches = uniqueMatches(team.matches);
  const aliases = archiveAliasesOf(matches);
  const rallies: TeamRally[] = [];
  const playerLists: MatchupPlayers[] = [];
  for (const match of matches) {
    const setNumbers = match.setNumbers ?? team.setNumbers;
    const result = teamRalliesOfMatch(match.project, match.side, setNumbers ? { setNumbers } : {});
    const renamed = renameKeys(result.rallies, result.players, aliases);
    rallies.push(...renamed.rallies);
    playerLists.push(renamed.players);
  }
  // One role per athlete: a libero stays one, then the team list, then the role she has in most matches.
  const players: Record<string, MatchupPlayer> = {};
  for (const player of Object.values(mergeMatchupPlayers(...playerLists))) {
    const role = mostFrequent(playerLists.flatMap((list) => list[player.key]?.role ?? [])) ?? null;
    players[player.key] = { ...player, role: role === 'libero' ? role : roleGroupOf(team.teamRoles?.get(player.key)) ?? role };
  }
  return { rallies, players, matchCount: matches.length };
}

function sampleOf(data: TeamData): MatchupSample {
  const matches = new Set<string>();
  const sets = new Set<string>();
  for (const rally of data.rallies) {
    matches.add(rally.matchId);
    sets.add(`${rally.matchId}|${rally.setNumber}`);
  }
  return {
    matches: matches.size,
    sets: sets.size,
    rallies: data.rallies.length,
    matchesWithoutData: Math.max(0, data.matchCount - matches.size),
  };
}

function definedOnly<T extends object>(value: T | undefined): Partial<T> {
  const result: Partial<T> = {};
  if (!value) return result;
  for (const key of Object.keys(value) as Array<keyof T>) {
    if (value[key] !== undefined) result[key] = value[key];
  }
  return result;
}

/** The role of the athlete of each court position in the usual lineup of each rotation of a team. */
export function observedRolesOf(profile: Pick<TeamProfile, 'rotations' | 'players'>): ObservedRotationRoles[] {
  return profile.rotations.flatMap((rotation): ObservedRotationRoles[] => {
    const slots = rotation.usualLineup?.slots;
    if (!slots) return [];
    const roles: ObservedRotationRoles['roles'] = {};
    slots.forEach((key, index) => {
      if (index < 6 && key !== null) roles[(index + 1) as CourtPos] = profile.players[key]?.role ?? null;
    });
    return [{ setterPosition: setterPositionOfRotation(rotation.rotation), roles }];
  });
}

/**
 * Builds the dataset of a matchup. The profiles are shrunk towards each team's own average over
 * its matches (buildTeamProfile), with the same parameters for both teams.
 */
export function buildMatchupDataset(input: BuildMatchupDatasetInput): MatchupDataset {
  const dataA = collectTeam(input.teamA);
  const dataB = collectTeam(input.teamB);

  const overrides = definedOnly(input.overrides);
  const pooled = referenceCpOf(dataA.rallies, dataB.rallies);
  const params = createMatchupParams({
    referenceCp: pooled ?? DEFAULT_REFERENCE_CP,
    efficiency: input.efficiency ?? efficiencyFnsFromIndicators(),
    ...overrides,
  });
  const referenceSource: MatchupReferenceSource = overrides.referenceCp !== undefined
    ? 'override'
    : pooled === null ? 'fallback' : 'rallies';

  const locale = input.locale;
  const profiles = {
    A: buildTeamProfile(dataA.rallies, dataA.players, params),
    B: buildTeamProfile(dataB.rallies, dataB.players, params),
  };
  // The blocks are checked against the roles the team really lines up with: see fitSchemesToObservedRoles.
  const providerOf = (team: MatchupTeamInput, profile: TeamProfile): SchemeProvider | undefined => {
    const schemes = team.schemes ? fitSchemesToObservedRoles(team.schemes, observedRolesOf(profile)) : null;
    return schemes ? buildSchemeProvider({ ...schemes, ...(locale ? { locale } : {}) }) : undefined;
  };

  return {
    params,
    referenceSource,
    profiles,
    players: { A: dataA.players, B: dataB.players },
    schemes: { A: providerOf(input.teamA, profiles.A), B: providerOf(input.teamB, profiles.B) },
    sample: { A: sampleOf(dataA), B: sampleOf(dataB) },
    names: { A: input.teamA.label, B: input.teamB.label },
    rallies: { A: dataA.rallies, B: dataB.rallies },
  };
}

/** How many sets the numbers of each team rest on. */
export function setsPlayed(dataset: Pick<MatchupDataset, 'sample'>): Record<TeamId, number> {
  return { A: dataset.sample.A.sets, B: dataset.sample.B.sets };
}

/**
 * The input of analyzeMatchup for a start, with everything the dataset knows already in place
 * (profiles, parameters, the systems of each team, the names).
 */
export function matchupAnalysisInput(
  dataset: Pick<MatchupDataset, 'profiles' | 'params' | 'schemes' | 'names'>,
  start: Pick<AnalyzeMatchupInput, 'ra0' | 'rb0' | 'aServesFirst' | 'target'>,
): AnalyzeMatchupInput {
  const schemes: NonNullable<AnalyzeMatchupInput['schemes']> = {};
  if (dataset.schemes.A) schemes.A = dataset.schemes.A;
  if (dataset.schemes.B) schemes.B = dataset.schemes.B;
  return {
    A: dataset.profiles.A,
    B: dataset.profiles.B,
    ra0: start.ra0,
    rb0: start.rb0,
    aServesFirst: start.aServesFirst,
    params: dataset.params,
    schemes,
    names: { ...dataset.names },
    ...(start.target !== undefined ? { target: start.target } : {}),
  };
}

function matchKeyPart(match: MatchupMatchInput): string {
  const { project } = match;
  const events = project.events;
  const lastEventId = events.length > 0 ? events[events.length - 1].id : '';
  const sets = match.setNumbers ? `[${[...match.setNumbers].sort((a, b) => a - b).join(',')}]` : '';
  return `${project.metadata.id}:${match.side}:${project.updatedAt}:${events.length}:${lastEventId}${sets}`;
}

function teamKeyPart(team: MatchupTeamInput): string {
  const sets = team.setNumbers ? [...team.setNumbers].sort((a, b) => a - b).join(',') : '*';
  return [
    JSON.stringify(team.label),
    `sets=${sets}`,
    `systems=${matchupSchemesSignature(team.schemes)}`,
    `roles=${[...(team.teamRoles ?? [])].map(([key, role]) => `${key}:${role}`).sort().join(',')}`,
    // The order of the matches is part of the key: it decides whose jersey and name are shown first.
    uniqueMatches(team.matches).map(matchKeyPart).join(','),
  ].join(';');
}

function overridesKeyPart(overrides: Partial<MatchupParams> | undefined): string {
  // Functions (formulas, a shared scheme) have no content to compare: the caller tells them apart with `extra`.
  const valuePart = (key: string, value: unknown): string => {
    if (typeof value === 'number') return String(value);
    return key === 'reliability' ? JSON.stringify(value) : 'custom';
  };
  return Object.entries(definedOnly(overrides))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${valuePart(key, value)}`)
    .join(',');
}

/**
 * A string that is the same for two inputs that give the same dataset, to memoize
 * buildMatchupDataset (it reads every event of every match: not something to run at each render).
 *
 * It changes with: the matches of each team and their order, a saved change of a match (updatedAt,
 * number of events, last event), the sets in use, the team names, the systems (also when edited
 * under the same id), the language of the role labels, the number overrides and, when the formulas
 * are the app's own, the efficiency rules of Settings. Formulas passed by the caller cannot be
 * compared: use `extra` to tell them apart.
 */
export function matchupDatasetCacheKey(input: BuildMatchupDatasetInput, extra: string | number = ''): string {
  return [
    `A{${teamKeyPart(input.teamA)}}`,
    `B{${teamKeyPart(input.teamB)}}`,
    `eff=${input.efficiency ? 'custom' : `settings-v${getIndicatorSettingsVersion()}`}`,
    `ov=${overridesKeyPart(input.overrides)}`,
    `loc=${input.locale ?? ''}`,
    `x=${extra}`,
  ].join('|');
}
