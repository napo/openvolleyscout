// Types of the scoresheet parser copied into this folder (see scripts/sync-referto.mjs). Written here, not
// copied: the copied files are plain JavaScript. Keep it in line with webapp/src/pdf-parser.js upstream.

export type RefertoTeam = 'own' | 'other';

export interface RefertoRosterEntry {
  number: number;
  name: string;
}

export interface RefertoSubstitution {
  in: string;
  scoreIn: string;
  scoreOut: string;
}

export interface RefertoImportWarning {
  [key: string]: unknown;
  message?: string;
}

export interface RefertoSet {
  number: number;
  /** Service-turn grids: the final score of each turn, 'X' on the first box of the receiving team. */
  own: Array<number | string>;
  other: Array<number | string>;
  lineup: string[];
  opponentLineup: string[];
  substitutions: RefertoSubstitution[];
  opponentSubstitutions: RefertoSubstitution[];
  timeouts: string[];
  opponentTimeouts: string[];
  scoreOwn: number;
  scoreOther: number;
  durationMinutes: number | '';
}

export interface RefertoMatch {
  id?: string;
  sourceFormat?: string;
  championship: string;
  gender: string;
  team: string;
  opponent: string;
  /** ISO date, YYYY-MM-DD. */
  date: string;
  location: string;
  venue: string;
  number: string;
  notes: string;
  sets: RefertoSet[];
  roster: RefertoRosterEntry[];
  opponentRoster: RefertoRosterEntry[];
  importWarnings: RefertoImportWarning[];
  [key: string]: unknown;
}

export interface RefertoRally {
  index: number;
  own: number;
  other: number;
  winner: RefertoTeam;
  servingTeam: RefertoTeam;
}

export function importPdf(
  file: File,
  options?: { onProgress?: (message: string) => void; onNotice?: (message: string) => void },
): Promise<RefertoMatch>;
export function setRallies(set: RefertoSet): { servesFirst: RefertoTeam; rallies: RefertoRally[]; complete: boolean };
export const SUPPORTED_SOFTWARE: string[];
