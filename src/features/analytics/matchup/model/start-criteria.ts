// SPDX-License-Identifier: AGPL-3.0-or-later
//
// "How to choose the start": the coach ticks the criteria that matter and the six starts of the
// team are measured on each of them. Six criteria, all measurable on the engine:
//  - server: my server (the one the coach picked) against their reception rotations (a request of kind seekServer);
//  - receive: the side-out chance (out of 100) in the first rally where my team receives;
//  - attack: front-row attackers in the starting lineup (setter and libero are not attackers);
//  - pairings: my athlete against theirs, in attack or at the block (requests of kind attack);
//  - weakRotation: expected rallies played before my weakest rotation first comes up (later is better);
//  - opponent: their server kept away from some of my rotations (a request of kind avoidServer).
//
// The criteria server, pairings and opponent are driven by the requests of the coach (constraints.ts):
// each request is a column of its own. Every column is read on its own, in whole numbers, and is
// never merged with the others. The best value is the highest one, except for a request to
// minimize (avoidServer), where it is the lowest. The suggestion is the start that is the best for
// the most columns; the strategy only says how ties and the serve cases are read.
//
// Pure module: no React, no browser APIs. Text is never written here.

import { measureConstraint } from './constraints';
import type { Constraint, StartEvaluation } from './constraints';
import type { MatchupPhase } from './incastro';
import type { TeamProfile } from './profile';
import type { MatchupParams, RotationIndex } from './types';
import { FRONT_ROW_POSITIONS, ROTATION_INDEXES } from './types';

export type StartCriterionId = 'server' | 'receive' | 'attack' | 'pairings' | 'weakRotation' | 'opponent';

export const START_CRITERIA: readonly StartCriterionId[] = ['server', 'receive', 'attack', 'pairings', 'weakRotation', 'opponent'];

/** The criteria that are driven by the requests of the coach, and the kind of request of each. */
export const CRITERION_REQUEST_KIND = { server: 'seekServer', pairings: 'attack', opponent: 'avoidServer' } as const satisfies Partial<Record<StartCriterionId, Constraint['kind']>>;

/** What a column of the table is: a criterion, or one request of a criterion driven by requests. */
export interface CriterionColumn {
  /** The criterion id, or `request:<id>` for a request. */
  id: string;
  criterion: StartCriterionId;
  constraint?: Constraint;
}

/** The columns of the ticked criteria: the requests come in the order of their priority (1 first), then as given. */
export function criteriaColumns(criteria: readonly StartCriterionId[], constraints: readonly Constraint[]): CriterionColumn[] {
  const columns: CriterionColumn[] = [];
  for (const criterion of START_CRITERIA.filter((id) => criteria.includes(id))) {
    const kind = (CRITERION_REQUEST_KIND as Partial<Record<StartCriterionId, Constraint['kind']>>)[criterion];
    if (kind === undefined) {
      columns.push({ id: criterion, criterion });
      continue;
    }
    constraints
      .map((constraint, order) => ({ constraint, order }))
      .filter((entry) => entry.constraint.kind === kind)
      .sort((a, b) => a.constraint.priority - b.constraint.priority || a.order - b.order)
      .forEach((entry) => columns.push({ id: `request:${entry.constraint.id}`, criterion, constraint: entry.constraint }));
  }
  return columns;
}

export type StartStrategy = 'fixed' | 'serveDependent' | 'adaptive' | 'statistical';

export const START_STRATEGIES: readonly StartStrategy[] = ['fixed', 'serveDependent', 'adaptive', 'statistical'];

export type CriterionUnit = 'percent' | 'rallies' | 'count';

export const CRITERION_UNIT: Record<StartCriterionId, CriterionUnit> = {
  server: 'rallies', receive: 'percent', attack: 'count', pairings: 'rallies', weakRotation: 'rallies', opponent: 'rallies',
};

/** What the coach chose; this is what is remembered. */
export interface StartCriteriaChoice {
  criteria: StartCriterionId[];
  strategy: StartStrategy;
  /** Fewest attacks an athlete needs to be proposed first as my attacker of a pairing (default 5). */
  minAttacks?: number;
}

/** The choice of the "Suggest for me" button. */
export const SUGGESTED_CHOICE: StartCriteriaChoice = { criteria: ['server', 'receive', 'weakRotation'], strategy: 'serveDependent' };

// The criteria come first by default, so that the suggested start follows the choices of the coach.
export const EMPTY_CHOICE: StartCriteriaChoice = { criteria: [], strategy: 'serveDependent' };

export interface CriterionCell {
  resolved: boolean;
  /** Whole number: percent, expected rallies or athletes. 0 when not resolved. */
  value: number;
  /** The rotation or the athlete the value is about, when there is one (the first receiving rotation, the weakest rotation, the server of a request). */
  rotation: RotationIndex | null;
  playerKey: string | null;
  /** Compared among the six starts: resolved everywhere. */
  compared: boolean;
  /** Reaches the best value of the six starts (ties included). */
  isBest: boolean;
  /** To minimize (a request to keep a server away): the best value is the lowest one. */
  minimize: boolean;
  /** How far from the best value, 0 or negative (in the direction that is better). */
  gap: number;
}

export interface StartCriteriaRow {
  ra0: RotationIndex;
  /** Set win probability 0..1, only used to break ties. */
  winProbA: number;
  /** By column id (see criteriaColumns). */
  cells: Record<string, CriterionCell>;
  /** Columns where this start is the best one (and the column tells the starts apart). */
  bestFor: string[];
}

export interface StartCriteriaInput {
  evaluations: readonly StartEvaluation[];
  A: TeamProfile;
  B: TeamProfile;
  params: Pick<MatchupParams, 'reliability'>;
  aServesFirst: boolean;
  criteria: readonly StartCriterionId[];
  /** The requests of the coach: the columns of the criteria server, pairings and opponent. */
  constraints?: readonly Constraint[];
}

const attackCount = (phase: MatchupPhase | undefined): number | null => {
  if (!phase) return null;
  const front = phase.sides.A.slots.filter((slot) => FRONT_ROW_POSITIONS.includes(slot.courtPosition));
  if (front.length === 0 || front.some((slot) => slot.playerKey === null || slot.role === null)) return null;
  return front.filter((slot) => slot.role !== 'setter' && slot.role !== 'libero').length;
};

/** The player of the team with the most attacks over all its rotations. */
export function mainAttackerOf(profile: TeamProfile): string | null {
  const totals = new Map<string, number>();
  for (const rotation of profile.rotations) {
    for (const attacker of rotation.attackers) totals.set(attacker.playerKey, (totals.get(attacker.playerKey) ?? 0) + attacker.attacks);
  }
  let best: [string, number] | null = null;
  for (const entry of totals) {
    if (best === null || entry[1] > best[1] || (entry[1] === best[1] && entry[0] < best[0])) best = entry;
  }
  return best?.[0] ?? null;
}

/** The rotation of the team with the lowest mean of side-out and break-point rate, among those that were played. Null with no data. */
export function weakestRotationOf(profile: TeamProfile): RotationIndex | null {
  let worst: { rotation: RotationIndex; score: number } | null = null;
  for (const rotation of profile.rotations) {
    if (rotation.rallies <= 0) continue;
    const score = (rotation.cp + rotation.bp) / 2;
    if (worst === null || score < worst.score) worst = { rotation: rotation.rotation, score };
  }
  return worst?.rotation ?? null;
}

type RawCell = Pick<CriterionCell, 'resolved' | 'value' | 'rotation' | 'playerKey'>;
const NONE: RawCell = { resolved: false, value: 0, rotation: null, playerKey: null };

function rawCell(column: CriterionColumn, evaluation: StartEvaluation, input: StartCriteriaInput): RawCell {
  const { analysis } = evaluation;
  const { A, B, params } = input;
  if (column.constraint) {
    const measure = measureConstraint(analysis, column.constraint, { A, B, params });
    return measure.resolved ? { resolved: true, value: measure.n, rotation: null, playerKey: measure.serverKey } : NONE;
  }
  switch (column.criterion) {
    case 'receive': {
      const first = analysis.phases.find((phase) => !phase.aServes);
      return first ? { resolved: true, value: Math.round(first.successA), rotation: first.ra, playerKey: null } : NONE;
    }
    case 'attack': {
      const count = attackCount(analysis.phases[0]);
      return count === null ? NONE : { resolved: true, value: count, rotation: null, playerKey: null };
    }
    case 'weakRotation': {
      const weakest = weakestRotationOf(A);
      if (weakest === null) return NONE;
      // The phases come in the order of the cycle: the rally count before the weakest rotation first comes up.
      const first = analysis.phases.find((phase) => phase.ra === weakest);
      const before = first ? analysis.phases.filter((phase) => phase.index < first.index).reduce((sum, phase) => sum + phase.visits, 0) : 0;
      return { resolved: true, value: Math.round(before), rotation: weakest, playerKey: null };
    }
    default:
      return NONE;
  }
}

/**
 * The six starts on each ticked criterion, side by side. Always six rows in rotation order. A
 * criterion without data in some start is shown where it exists but is not compared.
 */
export function measureStartCriteria(input: StartCriteriaInput): StartCriteriaRow[] {
  const columns = criteriaColumns(input.criteria, input.constraints ?? []);
  const rows: StartCriteriaRow[] = ROTATION_INDEXES.map((ra0) => {
    const evaluation = input.evaluations.find((entry) => entry.ra0 === ra0);
    const cells: StartCriteriaRow['cells'] = {};
    if (evaluation) {
      for (const column of columns) {
        const minimize = column.constraint?.kind === 'avoidServer';
        cells[column.id] = { ...rawCell(column, evaluation, input), compared: false, isBest: false, minimize, gap: 0 };
      }
    }
    return { ra0, winProbA: evaluation?.winProbA ?? 0, cells, bestFor: [] };
  });
  for (const { id } of columns) {
    const cells = rows.map((row) => row.cells[id]);
    const compared = cells.every((cell) => cell !== undefined && cell.resolved);
    const minimize = cells[0]?.minimize ?? false;
    const values = cells.map((cell) => cell?.value ?? 0);
    const best = compared ? (minimize ? Math.min(...values) : Math.max(...values)) : 0;
    const differs = compared && values.some((value) => value !== best);
    for (const row of rows) {
      const cell = row.cells[id];
      if (!cell) continue;
      cell.compared = compared;
      if (!compared) continue;
      cell.gap = minimize ? best - cell.value : cell.value - best;
      cell.isBest = cell.gap === 0;
      if (cell.isBest && differs) row.bestFor.push(id);
    }
  }
  return rows;
}

export interface StartSuggestion {
  ra0: RotationIndex;
  /** Ticked criteria where the start is the best one. */
  bestFor: string[];
  /** Ticked, compared columns where it is not, with how far from the best it is (negative). */
  compromises: Array<{ id: string; gap: number }>;
  /** Compared criteria that can tell the starts apart; 0 means the suggestion rests on the win probability alone. */
  deciding: number;
}

/**
 * The suggested start: the one that is the best for the most criteria. Ties go to the higher set
 * win probability. With the 'statistical' strategy the win probability (which the engine builds
 * from the side-out and break-point rates of every rotation) comes first and the criteria break
 * ties. Null when there are no rows.
 */
export function suggestStart(rows: readonly StartCriteriaRow[], strategy: StartStrategy = 'statistical'): StartSuggestion | null {
  if (rows.length === 0) return null;
  const tenths = (row: StartCriteriaRow): number => Math.round(row.winProbA * 1000);
  const ranked = [...rows].sort((a, b) => {
    const wins = b.bestFor.length - a.bestFor.length;
    const prob = tenths(b) - tenths(a);
    return (strategy === 'statistical' ? prob || wins : wins || prob) || a.ra0 - b.ra0;
  });
  const top = ranked[0];
  const compared = Object.entries(top.cells).filter(([, cell]) => cell.compared);
  const compromises = compared.filter(([, cell]) => !cell.isBest).map(([id, cell]) => ({ id, gap: cell.gap }));
  return { ra0: top.ra0, bestFor: top.bestFor, compromises, deciding: rows.filter((row) => row.bestFor.length > 0).length > 0 ? top.bestFor.length : 0 };
}

/** The start that is best over both first serves together: criteria wins added, then the mean win probability. */
export function suggestFixedStart(
  serving: readonly StartCriteriaRow[],
  receiving: readonly StartCriteriaRow[],
): StartSuggestion | null {
  if (serving.length === 0 || receiving.length === 0) return null;
  const merged = serving.map((row): StartCriteriaRow => {
    const other = receiving.find((entry) => entry.ra0 === row.ra0) ?? row;
    return { ra0: row.ra0, winProbA: (row.winProbA + other.winProbA) / 2, cells: row.cells, bestFor: [...row.bestFor, ...other.bestFor] };
  });
  const top = [...merged].sort((a, b) => b.bestFor.length - a.bestFor.length || Math.round(b.winProbA * 1000) - Math.round(a.winProbA * 1000) || a.ra0 - b.ra0)[0];
  const bestFor = [...new Set(top.bestFor)];
  const ticked = Object.keys(top.cells);
  return {
    ra0: top.ra0,
    bestFor,
    compromises: ticked.filter((id) => !bestFor.includes(id) && top.cells[id]?.compared).map((id) => ({ id, gap: top.cells[id]?.gap ?? 0 })),
    deciding: bestFor.length,
  };
}

const isCriterion = (value: unknown): value is StartCriterionId => START_CRITERIA.includes(value as StartCriterionId);
const isStrategy = (value: unknown): value is StartStrategy => START_STRATEGIES.includes(value as StartStrategy);

/** Reads a stored choice; anything unexpected gives the empty choice. */
export function parseStartCriteriaChoice(raw: unknown): StartCriteriaChoice {
  if (typeof raw !== 'object' || raw === null) return EMPTY_CHOICE;
  const { criteria, strategy, minAttacks } = raw as { criteria?: unknown; strategy?: unknown; minAttacks?: unknown };
  return {
    ...(typeof minAttacks === 'number' && Number.isFinite(minAttacks) && minAttacks >= 1 && minAttacks <= 100 ? { minAttacks: Math.round(minAttacks) } : {}),
    // 'block' (the old criterion of the middle blockers) is now one of the pairings.
    criteria: Array.isArray(criteria) ? START_CRITERIA.filter((id) => (criteria.includes(id) || (id === 'pairings' && criteria.includes('block'))) && isCriterion(id)) : [],
    strategy: isStrategy(strategy) ? strategy : EMPTY_CHOICE.strategy,
  };
}
