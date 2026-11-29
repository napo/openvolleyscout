// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What the user chose on the Zone analysis tab: the filters and the four values of each box.
 * A shared link carries it, so the reader's page opens as the sender left it.
 *
 * Runs under ts-node too: relative and type-only imports only.
 */
import type { SkillEvaluation } from '../../../domain/common/enums';
import type { RotationNumber } from '../../scouting/model/match-stats';
import { ROLE_GROUPS, type RoleGroup } from '../../../components/player-role/player-role';
import { ZONE_ANALYSIS_VALUES, type ZoneAnalysisFilters, type ZoneAnalysisValue } from './zone-analysis';

export interface ZoneAnalysisChoices {
  filters: ZoneAnalysisFilters;
  /** The four values drawn in every box, in their order. */
  values: ZoneAnalysisValue[];
}

/** The attack results the tab can filter by. */
export const ZONE_ANALYSIS_EVALUATIONS: readonly SkillEvaluation[] = ['#', '+', '!', '-', '/', '='];

const MAX_ATTACKERS = 60;
const MAX_ID_LENGTH = 200;
const MAX_SET_NUMBER = 20;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;

/** A list whose items are all among `allowed`, without repeats; null when it is anything else. */
function listOf<T>(value: unknown, allowed: readonly T[], max = allowed.length): T[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  if (!value.every((item) => allowed.includes(item as T)) || new Set(value).size !== value.length) return null;
  return [...value] as T[];
}

/**
 * Reads the choices found in a shared link, which anyone can write: every field must hold a
 * value the tab knows, or the whole of it is left out (the page then opens with its defaults).
 * Returns a clean copy with nothing but the known fields.
 */
export function sanitizeZoneAnalysisChoices(raw: unknown): ZoneAnalysisChoices | undefined {
  if (!isRecord(raw) || !isRecord(raw.filters)) return undefined;
  const { filters } = raw;
  const values = Array.isArray(raw.values) && raw.values.length === 4 && raw.values.every((value) => ZONE_ANALYSIS_VALUES.includes(value as ZoneAnalysisValue))
    ? [...raw.values] as ZoneAnalysisValue[]
    : null;
  const team = filters.team === 'home' || filters.team === 'away' ? filters.team : null;
  const mode = filters.mode === 'classic' || filters.mode === 'served' ? filters.mode : null;
  const grid = filters.grid === 6 || filters.grid === 9 ? filters.grid : null;
  const phase = filters.phase === 'all' || filters.phase === 'reception' || filters.phase === 'transition' ? filters.phase : null;
  const setNumbers = listOf(filters.setNumbers, Array.from({ length: MAX_SET_NUMBER }, (_, index) => index + 1));
  const rotations = listOf<RotationNumber>(filters.rotations, [1, 2, 3, 4, 5, 6]);
  const roles = listOf<RoleGroup>(filters.roles, ROLE_GROUPS);
  const evaluations = listOf<SkillEvaluation>(filters.evaluations, ZONE_ANALYSIS_EVALUATIONS);
  const playerId = filters.playerId === 'all' || isId(filters.playerId) ? filters.playerId
    : Array.isArray(filters.playerId) && filters.playerId.length <= MAX_ATTACKERS && filters.playerId.every(isId) ? [...filters.playerId] as string[]
      : null;
  const splitKnown = filters.splitRotations === undefined || typeof filters.splitRotations === 'boolean';
  if (!values || !team || !mode || !grid || !phase || !setNumbers || !rotations || !roles || !evaluations || playerId === null || !splitKnown) return undefined;
  return {
    filters: {
      team, mode, grid, phase, setNumbers, rotations, playerId, roles, evaluations,
      // Only "draw together" is written: one court each is what an absent field means.
      ...(filters.splitRotations === false ? { splitRotations: false } : {}),
    },
    values,
  };
}
