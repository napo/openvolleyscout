// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Shared contract of the matchup module: rotation indexes, the normalized rally records every
// function reads, the parameters of a context (history of a report, or the current match) and the
// small interfaces the module needs from the rest of the app (efficiency formulas, systems).
//
// The module never knows whether it works on a history or on the current match: it only sees the
// rallies and the parameters it is given. Pure TypeScript, type-only imports, no browser APIs.

/** The six rotations of a team, indexed in rotation order: 0 = P1, 1 = P6, 2 = P5, 3 = P4, 4 = P3, 5 = P2. */
export type RotationIndex = 0 | 1 | 2 | 3 | 4 | 5;

export const ROTATION_INDEXES: readonly RotationIndex[] = [0, 1, 2, 3, 4, 5];

/** Court position 1..6 (volleyball numbering). */
export type CourtPos = 1 | 2 | 3 | 4 | 5 | 6;

/** Setter position (P1..P6) of each rotation index, in rotation order. */
export const ROTATION_SETTER_POSITIONS: readonly CourtPos[] = [1, 6, 5, 4, 3, 2];

/** Front row positions as seen from the net: 4 (left), 3, 2 (right). */
export const FRONT_ROW_POSITIONS: readonly CourtPos[] = [4, 3, 2];

/** The rotation after a side-out won by the team (setter P1 -> P6 -> P5 ... -> P2 -> P1). */
export const nextRotation = (rotation: RotationIndex): RotationIndex => ((rotation + 1) % 6) as RotationIndex;

export function rotationIndexFromSetterPosition(position: number): RotationIndex | null {
  const index = ROTATION_SETTER_POSITIONS.indexOf(position as CourtPos);
  return index < 0 ? null : (index as RotationIndex);
}

export function setterPositionOfRotation(rotation: RotationIndex): CourtPos {
  return ROTATION_SETTER_POSITIONS[rotation];
}

/** The two teams of a matchup: A is the one whose start the coach chooses, B the other. */
export type TeamId = 'A' | 'B';

export const otherTeam = (team: TeamId): TeamId => (team === 'A' ? 'B' : 'A');

/** Same groups as components/player-role: setter, outside hitter, opposite, middle, libero. */
export type RoleGroup = 'setter' | 'outside' | 'opposite' | 'middle' | 'libero';

export interface MatchupPlayer {
  /** Stable key inside one team (the app uses the player id, or the jersey when ids differ between matches). */
  key: string;
  jersey: string;
  name?: string;
  role: RoleGroup | null;
}

export type MatchupPlayers = Readonly<Record<string, MatchupPlayer>>;

export type EvaluationSymbol = '#' | '+' | '!' | '-' | '/' | '=';

/** Counters of one skill: the subset of the app's SkillStats the efficiency formulas read. */
export interface SkillCounts {
  total: number;
  hash: number;
  plus: number;
  exclamation: number;
  minus: number;
  slash: number;
  equal: number;
}

export const emptySkillCounts = (): SkillCounts => ({ total: 0, hash: 0, plus: 0, exclamation: 0, minus: 0, slash: 0, equal: 0 });

/** Efficiency formulas, supplied by the caller (the app's active DataVolley/ov1 indicators): the module never defines its own. */
export interface EfficiencyFns {
  serve(counts: SkillCounts): number | null;
  receive(counts: SkillCounts): number | null;
  attack(counts: SkillCounts): number | null;
  block(counts: SkillCounts): number | null;
}

export type AttackPhase = 'side_out' | 'transition';

export type MatchupSkill = 'serve' | 'receive' | 'attack' | 'block';

/** One touch of the team of the record (never of the opponent). */
export interface MatchupAction {
  skill: MatchupSkill;
  playerKey?: string;
  evaluation?: EvaluationSymbol;
  /** Attacks only: first attack after reception (side-out) or attack in transition. */
  attackPhase?: AttackPhase;
}

/** A rally seen from one team. History and current match are both lists of these. */
export interface TeamRally {
  matchId: string;
  setNumber: number;
  rallyNumber: number;
  /** The team's rotation when the rally starts. */
  rotation: RotationIndex;
  /** The opponent's rotation, when known. */
  opponentRotation?: RotationIndex;
  /** True when the team serves the rally (break point chance); false when it receives (side-out chance). */
  serving: boolean;
  won: boolean;
  /** Player keys at the start of the rally, index 0..5 = court positions 1..6 (libero included when the file records it); null = unknown. */
  lineup?: ReadonlyArray<string | null>;
  actions: readonly MatchupAction[];
  /** Points of the team and of the opponent before the rally. */
  scoreBefore?: { own: number; opponent: number };
}

/** A dot of a reception or defence scheme: where the player of a court position stands. Coordinates are those stored in the Systems blocks, passed through unchanged. */
export interface SchemeDot {
  courtPosition: CourtPos;
  x: number;
  y: number;
  /** Role of the system at that position (label as the Systems page shows it). */
  roleLabel: string;
}

export type SchemeKind = 'reception' | 'defense';

/** What the module needs from the Systems of the app: schemes and roles by rotation. All optional. */
export interface SchemeProvider {
  /** The six dots of the scheme when the team's setter is in `setterPosition`; null when no scheme exists. */
  dots(kind: SchemeKind, setterPosition: CourtPos): ReadonlyArray<SchemeDot> | null;
  /** The role group of each court position when the setter is in `setterPosition` (from the system's role sequence). */
  roleByPosition?(setterPosition: CourtPos): Readonly<Record<CourtPos, RoleGroup>> | null;
}

export type StrengthLabel = 'strong' | 'weak' | 'neutral';

export type Reliability = 'low' | 'medium' | 'high';

export interface MatchupParams {
  /** m: reference CP% of the context (average side-out rate of the rallies in use), 0..1. */
  referenceCp: number;
  /** Shrinkage weight k: adj = (wins + k * teamAverage) / (rallies + k). */
  shrinkageK: number;
  /** Minimum attacks of a player in a rotation to be named the strong point. */
  minAttacks: number;
  /** Minimum serves of the zone-1 server in a rotation to be named. */
  minServes: number;
  /** Below this number of rallies in the rotation a CP/BP label is always neutral. */
  minRalliesForLabel: number;
  /** Absolute difference (0..1) between a rotation's adjusted rate and the team's own average needed for strong/weak. */
  labelThreshold: number;
  /** Success value (0..100) distance from the phase baseline needed for positive/negative. */
  outcomeThreshold: number;
  /** Rally counts behind a phase: below `mediumFrom` low, from `highFrom` high. */
  reliability: { mediumFrom: number; highFrom: number };
  efficiency: EfficiencyFns;
  scheme?: SchemeProvider;
}

export const DEFAULT_MATCHUP_PARAMS = {
  shrinkageK: 10,
  minAttacks: 10,
  minServes: 8,
  minRalliesForLabel: 6,
  labelThreshold: 0.05,
  outcomeThreshold: 3,
  reliability: { mediumFrom: 8, highFrom: 20 },
} as const;

export function createMatchupParams(
  input: Pick<MatchupParams, 'referenceCp' | 'efficiency'> & Partial<Omit<MatchupParams, 'referenceCp' | 'efficiency'>>,
): MatchupParams {
  return { ...DEFAULT_MATCHUP_PARAMS, reliability: { ...DEFAULT_MATCHUP_PARAMS.reliability }, ...input };
}

/** A sentence of the analysis, as data: the UI turns `key` + `params` into text in the user's language. */
export interface MatchupMessage {
  key: string;
  params: Record<string, string | number>;
  tone: 'pro' | 'con' | 'info';
}
