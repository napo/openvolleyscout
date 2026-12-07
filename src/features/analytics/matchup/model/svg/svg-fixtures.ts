// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Shared fixtures of the SVG renderer tests: two hand-built 5-1 teams with a libero, their
// profiles and the analysis of a matchup. Test helper only, never imported by the app.

import { analyzeMatchup, type MatchupAnalysis } from '../incastro';
import { buildTeamProfile, type TeamProfile } from '../profile';
import {
  ROTATION_INDEXES,
  createMatchupParams,
  type CourtPos,
  type EfficiencyFns,
  type MatchupParams,
  type MatchupPlayers,
  type RoleGroup,
  type RotationIndex,
  type SchemeDot,
  type SchemeProvider,
  type SkillCounts,
  type TeamRally,
} from '../types';

/** Plain formulas, enough for drawings: (best - errors) / total. */
const ratio = (counts: SkillCounts): number | null => (counts.total > 0 ? (counts.hash + counts.plus - counts.equal) / counts.total : null);
export const fixtureEfficiency: EfficiencyFns = { serve: ratio, receive: ratio, attack: ratio, block: ratio };

export const FIXTURE_REFERENCE_CP = 0.6;

/** k = 0: the rates of the fixtures are exactly the ones asked for. */
export function fixtureParams(extra: Partial<MatchupParams> = {}): MatchupParams {
  return createMatchupParams({ referenceCp: FIXTURE_REFERENCE_CP, efficiency: fixtureEfficiency, shrinkageK: 0, ...extra });
}

// Court positions 1..6 with the setter in 1 (rotation index 0). In rotation index r the position
// p holds the player who started in position p + r.
export const FIXTURE_ORDER = ['S', 'OH1', 'MB2', 'OPP', 'OH2', 'MB1'] as const;
export type FixtureTag = (typeof FIXTURE_ORDER)[number];
const ROLE_OF: Record<FixtureTag, RoleGroup> = { S: 'setter', OH1: 'outside', MB2: 'middle', OPP: 'opposite', OH2: 'outside', MB1: 'middle' };
const JERSEY_OF: Record<FixtureTag, string> = { S: '1', OH1: '7', MB2: '12', OPP: '9', OH2: '11', MB1: '5' };
export const FIXTURE_LIBERO_JERSEY = '6';

export const fixtureTagAt = (rotation: RotationIndex, position: CourtPos): FixtureTag => FIXTURE_ORDER[(position - 1 + rotation) % 6];

/** The six on court without the libero, court positions 1..6. */
export const fixtureLineup = (prefix: string, rotation: RotationIndex): string[] =>
  ([1, 2, 3, 4, 5, 6] as CourtPos[]).map((position) => `${prefix}${fixtureTagAt(rotation, position)}`);

/** The lineup of a rally: the libero replaces a back-row middle, except the middle who is serving. */
export function fixtureRallyLineup(prefix: string, rotation: RotationIndex, serving: boolean, withLibero: boolean): string[] {
  const lineup = fixtureLineup(prefix, rotation);
  if (!withLibero) return lineup;
  for (const position of [1, 6, 5] as CourtPos[]) {
    const isMiddle = ROLE_OF[fixtureTagAt(rotation, position)] === 'middle';
    if (isMiddle && !(serving && position === 1)) lineup[position - 1] = `${prefix}L`;
  }
  return lineup;
}

export interface FixtureTeamSpec {
  prefix: string;
  /** Names by tag (and "L" for the libero); the others have no name. */
  names?: Partial<Record<FixtureTag | 'L', string>>;
  /** Side-out and break-point rate by rotation (one number = all six). */
  cp?: number | number[];
  bp?: number | number[];
  rallies?: number;
  withLibero?: boolean;
  /** False: a team not recorded by player (no lineup, no player keys). */
  byPlayer?: boolean;
}

export function fixturePlayers(spec: FixtureTeamSpec): MatchupPlayers {
  if (spec.byPlayer === false) return {};
  const players: Record<string, MatchupPlayers[string]> = {};
  for (const tag of FIXTURE_ORDER) {
    const key = `${spec.prefix}${tag}`;
    players[key] = { key, jersey: JERSEY_OF[tag], role: ROLE_OF[tag], ...(spec.names?.[tag] ? { name: spec.names[tag] } : {}) };
  }
  if (spec.withLibero ?? true) {
    const key = `${spec.prefix}L`;
    players[key] = { key, jersey: FIXTURE_LIBERO_JERSEY, role: 'libero', ...(spec.names?.L ? { name: spec.names.L } : {}) };
  }
  return players;
}

const rateOf = (value: number | number[] | undefined, rotation: RotationIndex, fallback: number): number =>
  (Array.isArray(value) ? value[rotation] : value) ?? fallback;

export function fixtureRallies(spec: FixtureTeamSpec): TeamRally[] {
  const rallies: TeamRally[] = [];
  const count = spec.rallies ?? 20;
  const byPlayer = spec.byPlayer ?? true;
  let rallyNumber = 0;
  for (const rotation of ROTATION_INDEXES) {
    for (const serving of [false, true]) {
      const lineup = byPlayer ? fixtureRallyLineup(spec.prefix, rotation, serving, spec.withLibero ?? true) : undefined;
      const wins = Math.round(rateOf(serving ? spec.bp : spec.cp, rotation, serving ? 1 - FIXTURE_REFERENCE_CP : FIXTURE_REFERENCE_CP) * count);
      for (let index = 0; index < count; index += 1) {
        rallyNumber += 1;
        rallies.push({
          matchId: 'm1',
          setNumber: 1,
          rallyNumber,
          rotation,
          serving,
          won: index < wins,
          lineup,
          actions: [{ skill: serving ? 'serve' : 'receive', playerKey: serving && lineup ? lineup[0] : undefined, evaluation: index % 2 === 0 ? '#' : '-' }],
        });
      }
    }
  }
  return rallies;
}

export function fixtureTeam(spec: FixtureTeamSpec, params: MatchupParams = fixtureParams()): TeamProfile {
  return buildTeamProfile(fixtureRallies(spec), fixturePlayers(spec), params);
}

/**
 * A scheme provider with recognisable dots: every court position at a fixed point for each kind,
 * so a test can tell which scheme was drawn and check the mirroring of the upper half.
 */
export const FIXTURE_SCHEME_POINTS: Record<'reception' | 'defense', Record<CourtPos, { x: number; y: number }>> = {
  reception: { 1: { x: 80, y: 70 }, 2: { x: 90, y: 10 }, 3: { x: 50, y: 10 }, 4: { x: 10, y: 10 }, 5: { x: 20, y: 70 }, 6: { x: 50, y: 80 } },
  defense: { 1: { x: 85, y: 60 }, 2: { x: 80, y: 6 }, 3: { x: 50, y: 6 }, 4: { x: 20, y: 6 }, 5: { x: 15, y: 60 }, 6: { x: 50, y: 90 } },
};

export function fixtureSchemeProvider(roleLabelPrefix = 'R'): SchemeProvider {
  return {
    dots(kind, setterPosition) {
      return ([1, 2, 3, 4, 5, 6] as CourtPos[]).map((courtPosition): SchemeDot => ({
        courtPosition,
        ...FIXTURE_SCHEME_POINTS[kind][courtPosition],
        roleLabel: `${roleLabelPrefix}${((courtPosition - setterPosition + 6) % 6) + 1}`,
      }));
    },
  };
}

export interface FixtureAnalysisOptions {
  A?: Partial<FixtureTeamSpec>;
  B?: Partial<FixtureTeamSpec>;
  ra0?: RotationIndex;
  rb0?: RotationIndex;
  aServesFirst?: boolean;
  names?: { A: string; B: string };
  withSchemes?: boolean;
}

export interface FixtureAnalysis {
  analysis: MatchupAnalysis;
  A: TeamProfile;
  B: TeamProfile;
}

/** Team A is strong in break point in P1 and weak in side-out in P4; team B is average. */
export function fixtureAnalysis(options: FixtureAnalysisOptions = {}): FixtureAnalysis {
  const params = fixtureParams();
  const A = fixtureTeam({ prefix: 'a', bp: [0.7, 0.4, 0.4, 0.4, 0.4, 0.4], cp: [0.6, 0.6, 0.6, 0.3, 0.6, 0.6], ...options.A }, params);
  const B = fixtureTeam({ prefix: 'b', ...options.B }, params);
  const analysis = analyzeMatchup({
    A,
    B,
    ra0: options.ra0 ?? 0,
    rb0: options.rb0 ?? 0,
    aServesFirst: options.aServesFirst ?? true,
    params,
    names: options.names,
    ...(options.withSchemes ? { schemes: { A: fixtureSchemeProvider('A'), B: fixtureSchemeProvider('B') } } : {}),
  });
  return { analysis, A, B };
}
