/**
 * Team domain models
 * Distinguishes between:
 * - ArchivedTeam: A team with full known roster saved in the archive
 * - ArchivedRoster: All players known for a team across time
 */

import type { PlayerRole } from '../common/enums';
import type { TeamStaff } from '../roster/types';
import type { TeamCodeTable } from '../code-tables/team-code-table';

/**
 * Extended player with match selection flag
 * Used in context of a match to distinguish archived data from match selection
 */
export interface ArchivedPlayer {
  id: string;
  jerseyNumber: number;
  firstName: string;
  lastName: string;
  playerCode: string;
  shortName?: string;
  role?: PlayerRole;
  handedness?: string;
  birthDate?: string;
  /** Birth year when the full date is unknown. */
  birthYear?: number;
  notes?: string;
  isLibero?: boolean;
  isCaptain?: boolean;
}

/**
 * Complete roster for a team across time
 * Contains all known players for the team
 */
export interface ArchivedRoster {
  id: string;
  teamId: string;
  players: ArchivedPlayer[];
}

/**
 * A team saved in the local archive
 * Contains team metadata and full known roster.
 * `id` is the technical unique identifier.
 * `teamCode` is a stable human-readable generated code.
 */
export interface ArchivedTeam {
  id: string;
  teamCode: string;
  name: string;
  shortName?: string;
  federation?: string;
  club?: string;
  staff: TeamStaff;
  rosterIds: string[]; // Historical rosters - currently using only latest
  /**
   * The team's own table of setter calls and attack combinations, used to
   * name and filter its codes. Absent on teams saved before it existed and on
   * teams never configured: they are read with the tables of their matches or
   * the default built-in table. Always read it through `readTeamCodeTable`
   * (the record may come from a backup or another device).
   */
  codeTable?: TeamCodeTable;
  createdAt: number;
  updatedAt: number;
}
