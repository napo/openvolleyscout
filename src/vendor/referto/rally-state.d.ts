import type { RefertoMatch } from './parser-api';

export interface RefertoRallyState {
  matchId?: string | null;
  set: number;
  /** 1-based number of the rally in the set. */
  rally: number;
  scoreBefore: { own: number; other: number };
  score: { own: number; other: number };
  /** 'BP' when the team called "own" serves, 'CP' when it receives. */
  phase: 'BP' | 'CP';
  winner: 'own' | 'other';
  servingTeam: 'own' | 'other';
  teams: Record<'own' | 'other', {
    /** Players on court in positions 1-6 (null: libero exchange not certain). */
    positions: Array<number | string | null>;
    /** Rotation of the team: the position (1-6) of its setter, null when not known. */
    P: number | null;
    /** Jersey number of the team's server (the one in position 1). */
    server: number | string | null;
    setter?: { number: number | null } | null;
    doubleChange?: boolean;
    doubleChangePlayers?: number[];
  }>;
}

/** Players on court rally by rally, as Referto Volley computes them (the reference the OVS importer is tested against). */
export function setStates(match: RefertoMatch, setIndex: number): { states: RefertoRallyState[] };
