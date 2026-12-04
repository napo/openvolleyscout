import type { CompetitionArchiveEntry } from '../archive/types';
import type { MatchFormat, MatchPhase } from '../common/enums';
import type { MatchEvent } from '../events/types';
import type { Team, TeamStaff, Player } from '../roster/types';
import type { ScoutingMatchConfig, ScoutingSession } from '../scouting/types';
import type { MatchVideoAnalysis } from '../video/types';
import type { DataVolleyCodeTables } from './code-tables';
import type { MatchReferto } from './referto';

/** Schema version written by this build; older projects are normalized up to it. */
export const CURRENT_MATCH_SCHEMA_VERSION = 5;

export type MatchTeamSelectionSource = 'archived_team' | 'manual_entry';
export type MatchRosterPlayerSource = 'archived_roster' | 'manual_entry';
export type MatchTeamSide = 'home' | 'away';
export type MatchTeamSelectionKey = 'homeSelection' | 'awaySelection';

export interface MatchMetadata {
  id: string;
  /** The demo match shipped with the web app: shown with a notice, deletable like any match. */
  isDemo?: boolean;
  title?: string;
  competition?: string;
  competitionEntryId?: CompetitionArchiveEntry['id'];
  matchNumber?: string;
  season?: string;
  round?: string;
  venue?: string;
  playedAt?: string;
  format: MatchFormat;
  notes?: string;
  schemaVersion: number;
  /** Last match data migration applied to this project (see match-migrations.ts). */
  migrationVersion?: number;
}

export interface MatchRosterPlayer extends Player {
  archivedPlayerId?: string;
  archivedTeamId?: string;
  source: MatchRosterPlayerSource;
}

export interface MatchRosterSelectionPlayer extends MatchRosterPlayer {
  isSelectedForMatch?: boolean;
  isFromArchive?: boolean;
}

export interface MatchTeamSelection {
  teamId: string;
  archivedTeamId?: string;
  teamName: string;
  teamCode?: string;
  source: MatchTeamSelectionSource;
  staff: TeamStaff;
  roster: MatchRosterPlayer[];
  /**
   * An opponent left unnamed at match setup ("Opponent"): a different team
   * every match, so it is never linked to or saved in the team archive (a
   * jersey added in one match must not pick up another opponent's name).
   */
  unnamedOpponent?: boolean;
}

export interface MatchProject {
  metadata: MatchMetadata;
  /**
   * Derived read model for UI consumers; never write match edits here.
   * The canonical home team data lives in homeSelection.
   */
  readonly homeTeam: Readonly<Team>;
  /**
   * Derived read model for UI consumers; never write match edits here.
   * The canonical away team data lives in awaySelection.
   */
  readonly awayTeam: Readonly<Team>;
  /**
   * Canonical match-specific source of truth for the home side.
   */
  homeSelection: MatchTeamSelection;
  /**
   * Canonical match-specific source of truth for the away side.
   */
  awaySelection: MatchTeamSelection;
  phase: MatchPhase;
  events: MatchEvent[];
  scoutingConfig?: ScoutingMatchConfig;
  scoutingSession?: ScoutingSession;
  linkedSystemIds?: string[];
  linkedAttackCombinationIds?: string[];
  linkedSetterCallIds?: string[];
  /**
   * DataVolley attack-combination and setter-call tables. Imported matches keep
   * the file's own tables; when absent the standard DataVolley tables apply
   * (see getMatchCodeTables).
   */
  dataVolleyCodeTables?: DataVolleyCodeTables;
  /**
   * Video analysis settings: path/URL of the match video and its sync points.
   * OVS stores only the reference to the video, never the video itself.
   */
  videoAnalysis?: MatchVideoAnalysis;
  /** The FIPAV scoresheet of this match, when one was added (Italy). */
  referto?: MatchReferto;
  createdAt: number;
  updatedAt: number;
}
