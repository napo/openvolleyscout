// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Matchup of a tactical report: the own team against the opponent of the report, on the
// history of the matches chosen for each of them. This file is the only place where the report
// meets the shared matchup module: it reads the saved choices of the coach (defensively: a synced
// report can hold anything), picks the default matches of the own team and prepares the inputs of
// the ranking of the starts. Pure: no React, no storage.

import type { MatchProject } from '@src/domain/match/types';
import type { OpponentReport, OpponentReportMatchup, OpponentReportTeamRef } from '@src/domain/opponent-report/types';
import type { Constraint, ConstraintPriority, ConstraintRotations, BothServeCasesRanking, RbWeight } from '@src/features/analytics/matchup/model/constraints';
import { normalizeRbDistribution, rankStartsBothServeCases } from '@src/features/analytics/matchup/model/constraints';
import type { MatchupDataset } from '@src/features/analytics/matchup/model/dataset';
import { distributionForSet, samplesForSet, type OpponentStartHabits, type PreviousSetStart } from '@src/features/analytics/matchup/model/opponent-start-habits';
import { rotationIndexFromSetterPosition, setterPositionOfRotation } from '@src/features/analytics/matchup/model/types';
import type { RotationIndex, TeamId } from '@src/features/analytics/matchup/model/types';
import { listMatchesOfTeam, teamRefKey, type TeamMatch } from './opponent-matches';
import { matchScopeKey } from './report-scope';

export type ReportMatchupTarget = 25 | 15;
export type ReportMatchupSetStage = 'first' | 'later';

/** The saved choices, checked and with the module's own types. Absent fields stay absent. */
export interface ReportMatchupState {
  ownMatchIds?: string[];
  /** Start of the own team; absent = the recommended one. */
  aStart?: RotationIndex;
  /** Start of the opponent; 'auto' or absent = its most usual one. */
  bStart?: RotationIndex | 'auto';
  firstServe?: TeamId;
  target?: ReportMatchupTarget;
  setStage?: ReportMatchupSetStage;
  /** How the opponent started the set before the one that is prepared; absent = not known. */
  previousStart?: RotationIndex;
  /** Whether the opponent won that set; absent = not known. */
  previousWon?: boolean;
  constraints?: Constraint[];
  savedAt?: number;
}

const MAX_REQUESTS = 24;
const MAX_TEXT = 200;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' && value.length <= MAX_TEXT ? value : null);

function startOf(value: unknown): RotationIndex | undefined {
  return typeof value === 'number' ? rotationIndexFromSetterPosition(value) ?? undefined : undefined;
}

function rotationsOf(value: unknown, allowList: boolean): ConstraintRotations | null {
  if (!isRecord(value)) return null;
  if (allowList && Array.isArray(value.rotations)) {
    const rotations = [...new Set(value.rotations.filter((entry): entry is RotationIndex => Number.isInteger(entry) && entry >= 0 && entry <= 5))];
    return { rotations };
  }
  const n = value.weakestN;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 6 ? { weakestN: n } : null;
}

/** One request of the coach as the module wants it, or null when it cannot be read. */
export function sanitizeMatchupRequest(value: unknown): Constraint | null {
  if (!isRecord(value)) return null;
  const id = textOf(value.id);
  if (!id) return null;
  const priority: ConstraintPriority = value.priority === 1 || value.priority === 3 ? value.priority : 2;
  const label = typeof value.label === 'string' && value.label.trim() ? { label: value.label.slice(0, MAX_TEXT) } : {};
  if (value.kind === 'attack') {
    const myPlayerKey = textOf(value.myPlayerKey);
    const theirPlayerKey = textOf(value.theirPlayerKey);
    if (!myPlayerKey || !theirPlayerKey || (value.role !== 'attacker' && value.role !== 'blocker')) return null;
    return { id, priority, ...label, kind: 'attack', myPlayerKey, theirPlayerKey, role: value.role };
  }
  if (value.kind === 'avoidServer') {
    const theirServerKey = textOf(value.theirServerKey);
    const against = rotationsOf(value.against, true);
    if (!theirServerKey || !against) return null;
    return { id, priority, ...label, kind: 'avoidServer', theirServerKey, against };
  }
  if (value.kind === 'seekServer') {
    const against = rotationsOf(value.against, true);
    if (!against) return null;
    const myServerKey = textOf(value.myServerKey);
    return { id, priority, ...label, kind: 'seekServer', against, ...(myServerKey ? { myServerKey } : {}) };
  }
  return null;
}

/**
 * The Matchup choices saved on a report, read defensively: every field that is not what it
 * should be is dropped, never guessed. Undefined when nothing usable is there.
 */
export function sanitizeReportMatchup(value: unknown): ReportMatchupState | undefined {
  if (!isRecord(value)) return undefined;
  const state: ReportMatchupState = {};
  if (Array.isArray(value.ownMatchIds)) {
    state.ownMatchIds = [...new Set(value.ownMatchIds.filter((entry): entry is string => typeof entry === 'string' && entry !== ''))];
  }
  const aStart = startOf(value.aStart);
  if (aStart !== undefined) state.aStart = aStart;
  if (value.bStart === 'auto') state.bStart = 'auto';
  else {
    const bStart = startOf(value.bStart);
    if (bStart !== undefined) state.bStart = bStart;
  }
  if (value.firstServe === 'A' || value.firstServe === 'B') state.firstServe = value.firstServe;
  if (value.target === 25 || value.target === 15) state.target = value.target;
  if (value.setStage === 'first' || value.setStage === 'later') state.setStage = value.setStage;
  const previousStart = startOf(value.previousStart);
  if (previousStart !== undefined) {
    state.previousStart = previousStart;
    if (typeof value.previousWon === 'boolean') state.previousWon = value.previousWon;
  }
  if (Array.isArray(value.constraints)) {
    const seen = new Set<string>();
    const constraints: Constraint[] = [];
    for (const entry of value.constraints) {
      const constraint = sanitizeMatchupRequest(entry);
      if (!constraint || seen.has(constraint.id) || constraints.length >= MAX_REQUESTS) continue;
      seen.add(constraint.id);
      constraints.push(constraint);
    }
    state.constraints = constraints;
  }
  if (typeof value.savedAt === 'number' && Number.isFinite(value.savedAt) && value.savedAt > 0) state.savedAt = value.savedAt;
  return Object.keys(state).length ? state : undefined;
}

/** The checked choices as they are stored on the report (starts as setter positions 1..6). */
export function serializeReportMatchup(state: ReportMatchupState, now?: number): OpponentReportMatchup {
  const stored: OpponentReportMatchup = {};
  if (state.ownMatchIds) stored.ownMatchIds = [...state.ownMatchIds];
  if (state.aStart !== undefined) stored.aStart = setterPositionOfRotation(state.aStart);
  if (state.bStart !== undefined) stored.bStart = state.bStart === 'auto' ? 'auto' : setterPositionOfRotation(state.bStart);
  if (state.firstServe) stored.firstServe = state.firstServe;
  if (state.target) stored.target = state.target;
  if (state.setStage) stored.setStage = state.setStage;
  if (state.previousStart !== undefined) {
    stored.previousStart = setterPositionOfRotation(state.previousStart);
    if (state.previousWon !== undefined) stored.previousWon = state.previousWon;
  }
  if (state.constraints) {
    stored.constraints = state.constraints.map((constraint) => {
      if (constraint.kind !== 'avoidServer' || !('rotations' in constraint.against)) return { ...constraint } as NonNullable<OpponentReportMatchup['constraints']>[number];
      return { ...constraint, against: { rotations: [...constraint.against.rotations] } };
    });
  }
  const savedAt = now ?? state.savedAt;
  if (savedAt !== undefined) stored.savedAt = savedAt;
  return stored;
}

/** The report with these Matchup choices; no other field is touched. */
export function withReportMatchup(report: OpponentReport, change: Partial<ReportMatchupState>, now: number): OpponentReport {
  const current = sanitizeReportMatchup(report.matchup) ?? {};
  const next: ReportMatchupState = { ...current };
  for (const [key, value] of Object.entries(change) as Array<[keyof ReportMatchupState, unknown]>) {
    if (value === undefined) delete next[key];
    else (next as Record<string, unknown>)[key] = value;
  }
  return { ...report, matchup: serializeReportMatchup(next, now) };
}

/**
 * The stored report with the two fields the Matchup page owns (own team and Matchup choices)
 * taken from the page's copy. Every other field stays as it is stored: the page never writes
 * back what the report editor may have changed in the meantime.
 */
export function withMatchupFieldsOf(stored: OpponentReport, page: Pick<OpponentReport, 'ownTeam' | 'matchup'>): OpponentReport {
  const { ownTeam: _ownTeam, matchup: _matchup, ...rest } = stored;
  return {
    ...rest,
    ...(page.ownTeam !== undefined ? { ownTeam: page.ownTeam } : {}),
    ...(page.matchup !== undefined ? { matchup: page.matchup } : {}),
  };
}

const hasTeam = (team: OpponentReportTeamRef | null | undefined): team is OpponentReportTeamRef => Boolean(team && (team.archivedTeamId || team.name.trim()));

/** True when the two references name the same team (same archive id, or same name when one has no id). */
export function isSameTeam(left: OpponentReportTeamRef | null | undefined, right: OpponentReportTeamRef | null | undefined): boolean {
  if (!hasTeam(left) || !hasTeam(right)) return false;
  if (left.archivedTeamId && right.archivedTeamId) return left.archivedTeamId === right.archivedTeamId;
  return left.name.trim().toLowerCase() === right.name.trim().toLowerCase();
}

/** The teams the coach can pick as the own team: every team of the matches but the opponent. */
export function ownTeamCandidates<T extends OpponentReportTeamRef>(teams: readonly T[], opponent: OpponentReportTeamRef): T[] {
  return teams.filter((team) => !isSameTeam(team, opponent));
}

/** The own team of the report, or null when none is saved or the saved one is the opponent itself. */
export function ownTeamOfReport(report: Pick<OpponentReport, 'ownTeam' | 'opponent'>): OpponentReportTeamRef | null {
  const team: unknown = report.ownTeam;
  if (!isRecord(team) || typeof team.name !== 'string') return null;
  const ref: OpponentReportTeamRef = typeof team.archivedTeamId === 'string' && team.archivedTeamId
    ? { archivedTeamId: team.archivedTeamId, name: team.name }
    : { name: team.name };
  return hasTeam(ref) && !isSameTeam(ref, report.opponent) ? ref : null;
}

/**
 * The matches of the opponent the report works on. A report still being prepared, with no match
 * chosen yet, uses the matches of the opponent's latest competition and season: the same rule the
 * report editor applies when it opens (and saves only at the first change).
 */
export function opponentMatchesOfReport(report: Pick<OpponentReport, 'opponent' | 'matchIds' | 'draftStatus' | 'sourceScopeKey'>, projects: readonly MatchProject[]): { matches: TeamMatch[]; scopeKey: string | undefined } {
  if (!hasTeam(report.opponent)) return { matches: [], scopeKey: report.sourceScopeKey };
  const all = listMatchesOfTeam(projects, report.opponent);
  const matchIds = Array.isArray(report.matchIds) ? report.matchIds : [];
  if (report.draftStatus === 'preparing' && matchIds.length === 0) {
    const scopeKey = all[0] ? matchScopeKey(all[0].project) : undefined;
    return { matches: all.filter(({ project }) => matchScopeKey(project) === scopeKey), scopeKey };
  }
  const chosen = new Set(matchIds);
  const matches = all.filter(({ project }) => chosen.has(project.metadata.id));
  return { matches, scopeKey: report.sourceScopeKey ?? (matches[0] ? matchScopeKey(matches[0].project) : undefined) };
}

/**
 * The matches of the own team used when the coach chose none: its matches of the competition and
 * season of the report. When it played none there, its latest competition and season instead, so
 * that the page never opens empty for a team that has matches.
 */
export function defaultOwnMatchIds(ownMatches: readonly TeamMatch[], scopeKey: string | undefined): string[] {
  const inScope = scopeKey === undefined ? [] : ownMatches.filter(({ project }) => matchScopeKey(project) === scopeKey);
  if (inScope.length) return inScope.map(({ project }) => project.metadata.id);
  const latest = ownMatches[0] ? matchScopeKey(ownMatches[0].project) : undefined;
  return ownMatches.filter(({ project }) => matchScopeKey(project) === latest).map(({ project }) => project.metadata.id);
}

/** The chosen matches of the own team: the saved ones that still exist, else the default ones. */
export function resolveOwnMatches(ownMatches: readonly TeamMatch[], savedIds: readonly string[] | undefined, scopeKey: string | undefined): TeamMatch[] {
  const ids = new Set(savedIds ?? defaultOwnMatchIds(ownMatches, scopeKey));
  return ownMatches.filter(({ project }) => ids.has(project.metadata.id));
}

/** A key of a team choice, for select values. */
export const ownTeamKey = (team: OpponentReportTeamRef | null): string => (team ? teamRefKey(team) : '');

/** The set number the habits of the opponent are read for: 1, a later set, or the tie-break. */
export function habitsSetNumber(target: ReportMatchupTarget, setStage: ReportMatchupSetStage): number {
  if (target === 15) return 5;
  return setStage === 'later' ? 2 : 1;
}

/** The start of the set before as the habits want it, or null when the coach did not say it. */
export function previousSetOf(state: Pick<ReportMatchupState, 'previousStart' | 'previousWon'>): PreviousSetStart | null {
  if (state.previousStart === undefined) return null;
  return { startRotation: state.previousStart, won: state.previousWon ?? null };
}

/** The most likely start of a distribution (the first one in rotation order on a tie); P1 when empty. */
export function mostLikelyStart(distribution: ReadonlyArray<RbWeight>): RotationIndex {
  let best: { rb0: RotationIndex; probability: number } | null = null;
  for (const entry of normalizeRbDistribution(distribution)) {
    if (best === null || entry.probability > best.probability) best = entry;
  }
  return best?.rb0 ?? 0;
}

export interface ReportMatchupRanking {
  /** How likely each start of the opponent is in the set that is prepared. */
  distribution: RbWeight[];
  /** The six starts of the own team for both first serves, and whether the best one is the same. */
  both: BothServeCasesRanking;
  /** Sets of the opponent the distribution rests on. */
  sets: number;
  /** True when those sets are too few to trust the habits. */
  lowSample: boolean;
  mostLikelyOpponentStart: RotationIndex;
}

/**
 * The ranking of the starts of the own team when the start of the opponent is not known: the
 * habits of the opponent's coach give how likely each of its starts is (its usual starts and, when
 * the start of the set before is given, how often it keeps or changes it), and each own start is
 * judged on average over them and in the worst case, whoever serves first.
 */
export function buildReportMatchupRanking(input: {
  dataset: Pick<MatchupDataset, 'profiles' | 'params'>;
  habits: OpponentStartHabits;
  target: ReportMatchupTarget;
  setStage: ReportMatchupSetStage;
  /**
   * How the opponent started the set before (and whether it won it), when the coach says it: the
   * estimate then also counts how often the opponent keeps its start, or changes it after a lost
   * set. Never used for the first set.
   */
  previous?: PreviousSetStart | null;
}): ReportMatchupRanking {
  const setNumber = habitsSetNumber(input.target, input.setStage);
  const distribution = distributionForSet(input.habits, setNumber, setNumber > 1 ? input.previous ?? null : null);
  const sets = samplesForSet(input.habits, setNumber);
  const both = rankStartsBothServeCases({
    A: input.dataset.profiles.A,
    B: input.dataset.profiles.B,
    rbDistribution: distribution,
    params: input.dataset.params,
    target: input.target,
    samples: sets,
  });
  return { distribution, both, sets, lowSample: input.habits.lowSample, mostLikelyOpponentStart: mostLikelyStart(distribution) };
}
