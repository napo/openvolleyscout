import type { CourtPosition, SkillEvaluation, SkillType, TeamSide } from '@src/domain/common/enums';
import type { ParsedImportWarning } from '../diagnostics';
import type { MatchReferto } from '@src/domain/match/referto';

export type DataVolleyTeamMarker = '*' | 'a';
export type ParsedDataVolleySkillCode = 'S' | 'R' | 'E' | 'A' | 'B' | 'D' | 'F';
export type ParsedDataVolleySkill = Extract<
  SkillType,
  'serve' | 'receive' | 'set' | 'attack' | 'block' | 'dig' | 'freeball'
>;

export interface ParsedDataVolleyMetadata {
  fileType?: string;
  sourceName?: string;
  encoding?: string;
  date?: string;
  time?: string;
  playedAt?: string;
  season?: string;
  league?: string;
  phase?: string;
  matchNumber?: string;
  dayNumber?: string;
  regulation?: string;
  zonesOrCones?: string;
  venue?: string;
  rawMatchFields?: string[];
}

export interface ParsedDataVolleyTeam {
  side: TeamSide;
  marker: DataVolleyTeamMarker;
  teamId: string;
  name: string;
  setsWon?: number;
  coach?: string;
  assistantCoach?: string;
  shirtColor?: string;
  rawFields: string[];
  line: number;
}

export type ParsedDataVolleyRole =
  | 'libero'
  | 'outside'
  | 'opposite'
  | 'middle'
  | 'setter'
  | 'unknown';

export interface ParsedDataVolleyPlayer {
  side: TeamSide;
  teamId?: string;
  jerseyNumber: number;
  dataVolleyId?: string;
  firstName: string;
  lastName: string;
  nickname?: string;
  displayName: string;
  specialRole?: string;
  roleCode?: number;
  role?: ParsedDataVolleyRole;
  isCaptain: boolean;
  isLibero: boolean;
  startingPositions: Partial<Record<1 | 2 | 3 | 4 | 5, CourtPosition | '*'>>;
  rawFields: string[];
  line: number;
}

export interface ParsedDataVolleySet {
  setNumber: number;
  played: boolean;
  score?: {
    home: number;
    away: number;
  };
  duration?: number;
  /**
   * Who serves first, for sources that carry no touches (a scoresheet). With touches the first serve
   * decides; without either the home team is assumed.
   */
  firstServingSide?: TeamSide;
  checkpoints: Array<{ home: number; away: number } | null>;
  rawFields: string[];
  line: number;
}

export interface ParsedDataVolleyCodeDefinition {
  code: string;
  fields: string[];
  line: number;
  description?: string;
}

export interface ParsedDataVolleyLineupSnapshot {
  home: number[];
  away: number[];
  homeSetterPosition?: number;
  awaySetterPosition?: number;
  /** Setter declared by the latest "*P"/"aP" row of the set (more reliable than the roster role). */
  homeSetterNumber?: number;
  awaySetterNumber?: number;
}

export interface ParsedDataVolleyScoutContext {
  pointPhase?: string;
  attackPhase?: string;
  startCoordinate?: string;
  midCoordinate?: string;
  endCoordinate?: string;
  time?: string;
  setNumber?: number;
  videoFileNumber?: string;
  videoTime?: string;
  lineup: ParsedDataVolleyLineupSnapshot;
}

export interface ParsedDataVolleyAction extends ParsedDataVolleyScoutContext {
  kind: 'touch';
  line: number;
  scoutSequence: number;
  rawLine: string;
  rawCode: string;
  teamSide: TeamSide;
  teamMarker: DataVolleyTeamMarker;
  playerNumber?: number;
  playerId?: string;
  unknownPlayer?: boolean;
  skill: ParsedDataVolleySkill;
  dataVolleySkill: ParsedDataVolleySkillCode;
  skillTypeCode?: string;
  evaluation?: SkillEvaluation;
  evaluationLabel?: string;
  attackCode?: string;
  setCode?: string;
  setTypeCode?: string;
  startZone?: string;
  endZone?: string;
  endSubzone?: string;
  skillSubtypeCode?: string;
  playersCode?: string;
  specialCode?: string;
  customCode?: string;
}

export type ParsedDataVolleyScoutRow =
  | (ParsedDataVolleyAction & { type: 'touch' })
  | (ParsedDataVolleyScoutContext & {
      type: 'point';
      line: number;
      scoutSequence: number;
      rawLine: string;
      rawCode: string;
      pointWinnerSide: TeamSide;
      score: { home: number; away: number };
    })
  | (ParsedDataVolleyScoutContext & {
      type: 'substitution';
      line: number;
      scoutSequence: number;
      rawLine: string;
      rawCode: string;
      teamSide: TeamSide;
      teamMarker: DataVolleyTeamMarker;
      playerOutNumber: number;
      playerInNumber: number;
    })
  | (ParsedDataVolleyScoutContext & {
      type: 'timeout';
      line: number;
      scoutSequence: number;
      rawLine: string;
      rawCode: string;
      teamSide: TeamSide;
      teamMarker: DataVolleyTeamMarker;
    })
  | (ParsedDataVolleyScoutContext & {
      /** "*P8" / "aP8": a new setter on court (e.g. after a double substitution). */
      type: 'setter_change';
      line: number;
      scoutSequence: number;
      rawLine: string;
      rawCode: string;
      teamSide: TeamSide;
      teamMarker: DataVolleyTeamMarker;
      setterNumber: number;
    })
  | (ParsedDataVolleyScoutContext & {
      type: 'setter_position';
      line: number;
      scoutSequence: number;
      rawLine: string;
      rawCode: string;
      teamSide: TeamSide;
      teamMarker: DataVolleyTeamMarker;
      setterPosition: number;
    })
  | (ParsedDataVolleyScoutContext & {
      type: 'lineup';
      line: number;
      scoutSequence: number;
      rawLine: string;
      rawCode: string;
    })
  | (ParsedDataVolleyScoutContext & {
      type: 'green_code' | 'unsupported' | 'unknown' | 'administrative';
      line: number;
      scoutSequence: number;
      rawLine: string;
      rawCode: string;
    })
  | (ParsedDataVolleyScoutContext & {
      type: 'end_set';
      line: number;
      scoutSequence: number;
      rawLine: string;
      rawCode: string;
      endSetNumber: number;
    });

export interface ParsedDataVolleyMatch {
  metadata: ParsedDataVolleyMetadata;
  teams: ParsedDataVolleyTeam[];
  players: ParsedDataVolleyPlayer[];
  sets: ParsedDataVolleySet[];
  attackCombinations: ParsedDataVolleyCodeDefinition[];
  setterCalls: ParsedDataVolleyCodeDefinition[];
  videoUrl?: string;
  scoutRows: ParsedDataVolleyScoutRow[];
  actions: ParsedDataVolleyAction[];
  warnings: ParsedImportWarning[];
  /** The FIPAV scoresheet the match was made from (Italy): kept on the match for its analysis. */
  referto?: MatchReferto;
}

export interface ParseDataVolleyOptions {
  sourceName?: string;
  /** Auto resolves unambiguous dates and otherwise keeps the DD/MM convention. */
  dateOrder?: 'auto' | 'day-first' | 'month-first';
}
