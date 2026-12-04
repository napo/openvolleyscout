import type { RefertoRallyState } from './rally-state';

export interface CourtSlot { number: number | null; libero: boolean; replaced: number | null; certain: boolean }
export interface FormationGroup { positions: Array<number | null>; setter: number | null; rallies: number; won: number; lost: number; percent: number | null; key: string }
export interface CourtGroup { positions: CourtSlot[]; setter: number | null; server: number | string | null; rallies: number; won: number; lost: number; percent: number | null; key: string }
export interface DoubleChangeStretch {
  team: 'own' | 'other';
  matchId: string | null;
  set: number;
  players: number[];
  from: { own: number; other: number };
  to: { own: number; other: number };
  P: number[];
  rallies: number;
  won: number;
  lost: number;
}

export function formations(states: readonly RefertoRallyState[], team: 'own' | 'other'): FormationGroup[];
export function courtsOnField(states: readonly RefertoRallyState[], team: 'own' | 'other'): CourtGroup[];
export function doubleChangeStretches(states: readonly RefertoRallyState[]): DoubleChangeStretch[];
