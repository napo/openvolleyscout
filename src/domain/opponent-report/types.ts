/**
 * Opponent scouting report: several matches of ONE opposing team, gathered
 * to prepare the match against it, printed as a multi-sheet PDF.
 */
import type { AttackSubtype } from '../touch/types';
// Value import must be relative: modules reached by node:test files (ts-node/esm) import these types.
import { isSetterCallCode, splitBaseCodeSelection } from '../match/code-tables';

/** A team referenced by the report: the archived team when linked, else its name. */
export interface OpponentReportTeamRef {
  archivedTeamId?: string;
  name: string;
}

/** Sheets of the report, in their default order. */
export const OPPONENT_REPORT_SHEET_IDS = [
  'team',
  'keys',
  'overview',
  'reception',
  'serveTargets',
  'attackers',
  'setter',
  'zones',
  'serve',
  'board',
] as const;

export type OpponentReportSheetId = (typeof OPPONENT_REPORT_SHEET_IDS)[number];

export interface OpponentReportSheetState {
  id: OpponentReportSheetId;
  enabled: boolean;
}

export type OpponentReportDrawingTeam = 'opponent' | 'own';

export interface OpponentReportPlayerShape {
  id: string;
  kind: 'player';
  team: OpponentReportDrawingTeam;
  number: string;
  label?: string;
  /** Court percentage coordinate (0..100). */
  x: number;
  /** Court percentage coordinate (0..100). */
  y: number;
  /** Optional custom styling when extracted from an analysis court diagram. */
  fillColor?: string;
  strokeColor?: string;
  textColor?: string;
  radius?: number;
  /** Optional details kept from an analysis court diagram; absent = the board's own look. */
  strokeWidth?: number;
  fontSize?: number;
  fontWeight?: OpponentReportFontWeight;
  /** Baseline of the number below the centre, in SVG units (4 when absent). */
  textDy?: number;
  legendLabel?: string;
  /**
   * Seat (0..5) of a dot of a defence scheme on an attacker court, kept when the dot is
   * relabelled; absent on every other player shape.
   */
  defenseSlot?: number;
}

/** Font weights a drawing keeps: 'bold' and 'normal', plus the numeric weights of the report courts. */
export type OpponentReportFontWeight = 'normal' | 'bold' | '500' | '600' | '700' | '800';

/** Arrowhead kept from an analysis court diagram: a marker of `defsSvg`, used while the arrow keeps `color`. */
export interface OpponentReportArrowMarker {
  id: string;
  color: string;
}

export interface OpponentReportArrowShape {
  id: string;
  kind: 'arrow';
  team: OpponentReportDrawingTeam;
  /** Start and end coordinates in court percentage (0..100). */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Optional quadratic Bezier control point in court percentage (0..100). */
  cx?: number;
  cy?: number;
  /** Optional custom styling when extracted from an analysis court diagram. */
  color?: string;
  strokeWidth?: number;
  /** 'move' renders a light dashed arrow with a small head for post-first-touch movement. */
  variant?: 'arrow' | 'move';
  /** Dash pattern (SVG stroke-dasharray); 'none' = solid even for a 'move' arrow; absent = solid, or the dashes of a 'move' arrow. */
  dash?: string;
  /** Line opacity (0..1); absent = opaque, or the opacity of a 'move' arrow. */
  opacity?: number;
  /** Line ends; absent = round. */
  linecap?: 'round' | 'butt' | 'square';
  /** Arrowhead of the analysis court the arrow comes from. */
  marker?: OpponentReportArrowMarker;
  legendLabel?: string;
}

export interface OpponentReportConeShape {
  id: string;
  kind: 'cone';
  team: OpponentReportDrawingTeam;
  /** Apex (attack origin) and base corners in court percentage (0..100). */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  /** More base corners after (x3, y3), for fans that reach a corner of the court. */
  extraPoints?: Array<{ x: number; y: number }>;
  /** Colour of the dot on the apex (absent = the cone colour): the preferred direction of the attack court. */
  dotColor?: string;
  color?: string;
  opacity?: number;
  legendLabel?: string;
}

export interface OpponentReportTextShape {
  id: string;
  kind: 'text';
  text: string;
  /** Court percentage coordinate (0..100). */
  x: number;
  /** Court percentage coordinate (0..100). */
  y: number;
  color?: string;
  fontSize?: number;
  fontWeight?: OpponentReportFontWeight;
  anchor?: 'start' | 'middle' | 'end';
  /** false = drawn without the white outline (absent = with it). */
  halo?: boolean;
  fontStyle?: 'italic';
  isPlayerName?: boolean;
  legendLabel?: string;
}

export interface OpponentReportAreaShape {
  id: string;
  kind: 'area';
  color?: string;
  opacity?: number;
  x: number;
  y: number;
  rx: number;
  ry: number;
  legendLabel?: string;
}

export type OpponentReportShape =
  | OpponentReportAreaShape
  | OpponentReportPlayerShape
  | OpponentReportArrowShape
  | OpponentReportConeShape
  | OpponentReportTextShape;

/** A free or extracted court drawing sheet (court backdrop, players, arrows, cones, text). */
export interface OpponentReportDrawing {
  id: string;
  title: string;
  note: string;
  court: 'half' | 'full';
  orientation: 'horizontal' | 'vertical';
  shapes: OpponentReportShape[];
  /** Optional SVG backdrop and viewBox dimensions when editing an analysis court diagram. */
  backgroundSvg?: string;
  /** Optional non-editable legend footer preserved outside rotated courts. */
  legendFooter?: string;
  /** Non-editable definitions (arrowheads) of the analysis court diagram the drawing comes from. */
  defsSvg?: string;
  /** Non-editable small marks (start dots) drawn above the shapes, as in the analysis court diagram. */
  overlaySvg?: string;
  /** true = shapes painted in the order listed (the order of the analysis court); absent = by kind. */
  layered?: boolean;
  viewBoxWidth?: number;
  viewBoxHeight?: number;
}

/** User customizations applied to a chosen analysis piece on the board / PDF composer. */
export interface ServeHeatmapCellEdit {
  visible: boolean;
  percent?: number | null;
}

export interface OpponentReportPieceEdit {
  title?: string;
  subtitle?: string;
  itemsTitle?: string;
  items?: string[];
  secondaryItemsTitle?: string;
  secondaryItems?: string[];
  table?: {
    columns?: string[];
    rows?: string[][];
  };
  courtSamples?: Record<string, string>;
  courtBadges?: Record<string, string>;
  courtDrawings?: Record<string, OpponentReportDrawing>;
  /** Quarter turns of a court diagram, labels kept upright. */
  courtRotations?: Record<string, 90 | 180 | 270>;
  serveHeatmapEdits?: Record<string, ServeHeatmapCellEdit>;
  /** Colours of a bar chart (the Team page): every bar, and the highest one. */
  chartColors?: { bar?: string; highlight?: string };
  /** Line-up chosen by the coach: 8 cells (zones 1 to 6, two libero cells), up to two athletes each, left to right. */
  lineupCells?: string[][];
  note?: string;
  /** Look of the printed note beside the court (never the font family). Absent: the usual look. */
  noteStyle?: OpponentReportNoteStyle;
  /** Style of parts of the note, over `noteStyle`. Used only while `text` is the note as it is now. */
  noteRuns?: OpponentReportNoteRuns;
}

/** A stretch of the note text (UTF-16 offsets, `end` excluded) with its own look; a field absent = as the whole note. */
export interface OpponentReportNoteRun {
  start: number;
  end: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  size?: 'small' | 'normal' | 'large' | 'xlarge';
}

/** The runs and the text they were made on: when the note changes elsewhere they are left out, never misplaced. */
export interface OpponentReportNoteRuns {
  text: string;
  runs: OpponentReportNoteRun[];
}

/** Look of a printed note: every field optional, absent = as before. */
export interface OpponentReportNoteStyle {
  /** Absent = normal. */
  size?: 'small' | 'large' | 'xlarge';
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** `#rrggbb`; absent = the ink of the print theme. */
  color?: string;
  /** Absent = left. 'justify' spreads the full lines of a paragraph over the width; its last line and short lines stay left. */
  align?: 'center' | 'right' | 'justify';
  /**
   * Alignment of single paragraphs (the lines between two line breaks of the note), by position in the note:
   * a paragraph with an entry uses it instead of `align`; null or no entry = as the whole note.
   */
  paragraphAlign?: Array<'left' | 'center' | 'right' | 'justify' | null>;
}

/** A key confirmed (possibly edited) from a suggestion, or written by hand. */
export interface OpponentReportKey {
  /** The suggestion id for confirmed ones; a fresh id for custom ones. */
  id: string;
  text: string;
  source: 'auto' | 'custom';
  /** Language-independent automatic wording; text is the coach's override/fallback. */
  suggestion?: { kind: string; params: Record<string, string | number>; sample: number };
  includeInPrint?: boolean;
  /** The look of this priority as printed (size, weight, colour, alignment) and of parts of it. */
  style?: OpponentReportNoteStyle;
  runs?: OpponentReportNoteRuns;
}

export interface OpponentReportBooklet {
  format: 'compact' | 'extended' | 'custom';
  base: 'compact' | 'extended';
  includeServe: boolean;
  /** Legacy switch: charts for the servers beyond the six main ones. Read only while serveChartKeys is absent. */
  includeServeReserves?: boolean;
  /** Servers (ReportPlayer.key) printed with their serve chart; the others as text. Absent = the six main ones. */
  serveChartKeys?: string[];
  /** Leaves the club logo (chosen in Settings) out of this report. */
  hideClubLogo?: boolean;
  /** This report's print theme; absent = the default chosen in Settings. */
  printTheme?: { id: 'ovs' | 'ovs-blue' | 'club' | 'black-white' | 'high-contrast'; club?: { primary: string; accent: string } };
  /** "Block and defence" attack-direction sheet; included unless false. */
  includeAttackers?: boolean;
  /** Offers the "draw our defence positions" button on the sheets of the report; off unless true. */
  includeDefenseDrawing?: boolean;
  /** Legacy switch: charts for every setter. Read only while setterChartKeys is absent. */
  includeSecondSetter: boolean;
  /** Setters (ReportPlayer.key) printed with charts; the others as text. Absent = the setter with most touches. */
  setterChartKeys?: string[];
  /** "Team" page: roster and starting rotations. On for new reports, off unless true for older ones. */
  includeTeam?: boolean;
  /** "Zone analysis" pages (after reception, in transition); off unless true. */
  includeZones?: boolean;
  /** Coach-selected attackers retained in text without direction drawings. */
  textOnlyAttackerKeys?: string[];
  includeBoardExtras: boolean;
}

export type OpponentReportComponentId = OpponentReportSheetId | 'notes';

/** Custom setter distribution view filter (serve type, serve start zone, reception band, rotation, base, set type). */
export type SetterDistributionServeType = 'jump_spin' | 'jump_float' | 'float' | 'other';
export type SetterDistributionReceptionBand = 'all' | 'positive' | 'negative';
export type SetterDistributionReceptionEval = '#' | '+' | '!' | '-';

export interface SetterDistributionViewConfig {
  id: string;
  label: string;
  receptionBand: SetterDistributionReceptionBand;
  /** Optional fine-grained reception evaluation filter; when non-empty, overrides receptionBand. */
  receptionEvaluations?: SetterDistributionReceptionEval[];
  /** Empty or omitted = all serve types. */
  serveTypes?: SetterDistributionServeType[];
  /** Empty or omitted = all serve start zones ('1', '9', '6', '7', '5': DataVolley manual 13.2). */
  serveStartZones?: string[];
  /** Empty or omitted = all reception zones (e.g. '1', '5', '6'). */
  receptionZones?: string[];
  /** Empty or omitted = all receivers (ReportPlayer.key). */
  receiverKeys?: string[];
  /** Setter calls ('K1', 'KC', ...) the set was called with (the "Base"). Empty or omitted = every set, called or not. */
  setterCalls?: string[];
  /**
   * Set type: the ball type letter (H, M, Q, T, U, N, O) of the attack that follows the set.
   * Empty or omitted = every set, with or without an attack.
   */
  attackBallTypes?: string[];
  /** Draw one card per value of this filter ("draw separately"); omitted = one card ("draw together"). */
  splitBy?: 'serveStartZones' | 'receptionZones' | 'serveTypes' | 'setterCalls' | 'attackBallTypes';
  /** Rotations (setter position, 1..6) the view keeps. Empty or omitted = all six. */
  rotations?: number[];
  /**
   * True = ONE court that sums the chosen rotations (all six when none is chosen).
   * Omitted or false = one court per rotation. Independent of `splitBy`: a view split by Base
   * with the rotations drawn together gives one summed court per base.
   */
  rotationsTogether?: boolean;
}

/** Custom attacker direction view filter (phase, reception, rotation, zone, subtype, set type, base, combination, blockers, evaluation). */
export type AttackerDirectionPhase = 'after_receive' | 'after_dig' | 'high_ball' | 'late_set';
export type AttackerDirectionEvaluation = '#' | '+' | '!' | '-' | '/' | '=';

export interface AttackerDirectionViewConfig {
  id: string;
  label: string;
  /** Empty or omitted = all phases. */
  phases?: AttackerDirectionPhase[];
  /** Empty or omitted = all reception evaluations (only matches attacks preceded by reception). */
  receptionEvaluations?: SetterDistributionReceptionEval[];
  /** Empty or omitted = all rotations (1..6). */
  rotations?: number[];
  /** Empty or omitted = all attack start zones ('4', '3', '2', '6', '1', '5'). */
  attackZones?: string[];
  /** Empty or omitted = all attack evaluations ('#', '+', '!', '-', '/', '='). */
  evaluations?: AttackerDirectionEvaluation[];
  /** Empty or omitted = all blocker counts (0 to 3, and 4 = open block). */
  blockers?: number[];
  /** Empty or omitted = all attack subtypes ('H' hard, 'P' placed, 'T' tip). */
  attackSubtypes?: AttackSubtype[];
  /** Setter calls (K1, KC, ...) of the set just before the attack (the "Base"). Empty or omitted = all. */
  setterCalls?: string[];
  /**
   * The attack's own combination codes (e.g. 'X5', 'V5', 'XP'). Empty or omitted = all. Reports
   * saved before the Base had its own filter may hold K codes here: read views through
   * `normalizeAttackerDirectionView`, which moves them to `setterCalls`.
   */
  combinationCodes?: string[];
  /** Empty or omitted = all set types (DataVolley ball type letter of the attack: H, M, Q, T, U, N, O). */
  attackBallTypes?: string[];
  /** Draw one card per value of this filter ("draw separately"); omitted = one card ("draw together"). */
  splitBy?: 'attackZones' | 'rotations' | 'phases' | 'attackBallTypes';
}

/**
 * Reads an attacker view saved by older versions, where setter calls (K1, KC, ...) and attack
 * combinations shared `combinationCodes`: the K codes move to `setterCalls` (merged with the ones
 * already there), the other codes stay. Returns the same object when there is nothing to move, so
 * it is idempotent and can run on every read.
 */
export function normalizeAttackerDirectionView(view: AttackerDirectionViewConfig): AttackerDirectionViewConfig {
  if (!view.combinationCodes?.some((code) => isSetterCallCode(code))) return view;
  const split = splitBaseCodeSelection(undefined, { setterCalls: view.setterCalls, combinationCodes: view.combinationCodes });
  return {
    ...view,
    setterCalls: split.setterCalls.length > 0 ? split.setterCalls : undefined,
    combinationCodes: split.combinationCodes.length > 0 ? split.combinationCodes : undefined,
  };
}

/**
 * Custom view of the "Zone analysis" sheet: the choices of the Zone analysis tab of the Analysis
 * page (same words and values), made for the report's opponent. The rotations and the athletes use
 * the report's own names (`rotations` + `rotationsTogether` as on the setter views, athlete keys).
 */
export type ReportZoneViewPhase = 'all' | 'reception' | 'transition';
export type ReportZoneViewMode = 'classic' | 'served';
export type ReportZoneViewRole = 'setter' | 'outside' | 'opposite' | 'middle' | 'libero';
export type ReportZoneViewValue = 'total' | 'totalPct' | 'kills' | 'killPct' | 'errors' | 'blocked' | 'efficiency' | 'pointsWon' | 'pointsLost';

export interface ReportZoneViewConfig {
  /** Stable id: the board piece is `zones:<id>`, so the coach's edits follow the view. */
  id: string;
  label: string;
  /** Attacks after reception, in transition, or both together ('all'). */
  phase: ReportZoneViewPhase;
  /** Where an attack counts: the zone it started from, or the zone of the served attacker. */
  mode: ReportZoneViewMode;
  /** 6 zones as DataVolley draws them (7, 8, 9 counted in 5, 6, 1), or all 9. */
  grid: 6 | 9;
  /** Empty or omitted = every set. */
  setNumbers?: number[];
  /** Rotations (setter position, 1..6) the view keeps. Empty or omitted = all six. */
  rotations?: number[];
  /** True = ONE court that sums the chosen rotations (all six when none is chosen); omitted or false = one court per rotation. */
  rotationsTogether?: boolean;
  /** Attacker roles kept. Empty or omitted = every role. */
  roles?: ReportZoneViewRole[];
  /** Attackers kept (ReportPlayer.key). Empty or omitted = everyone. */
  playerKeys?: string[];
  /** Attack results kept. Empty or omitted = every result. */
  evaluations?: AttackerDirectionEvaluation[];
  /** The four values of each box, in their order. Omitted = attacks, share, errors, kill rate. */
  values?: ReportZoneViewValue[];
}

export interface OpponentReport {
  /** One-time recovery of sheets omitted by archived DVW setter references. */
  setterDistributionRecovered?: boolean;
  id: string;
  title: string;
  opponent: OpponentReportTeamRef;
  /** Made by the Matchup tab of the Tactical study: only the Matchup, no booklet yet. Cleared when the coach turns it into a full report. */
  matchupOnly?: boolean;
  /** The team that will face the opponent: drives the "similar to us" index. */
  ownTeam?: OpponentReportTeamRef;
  /** Match ids included in the analysis, chosen by the user. */
  matchIds: string[];
  /** General notes. */
  notes: string;
  /** The look of the general notes as printed (size, weight, colour, alignment) and of parts of them. */
  notesStyle?: OpponentReportNoteStyle;
  notesRuns?: OpponentReportNoteRuns;
  /** Show receiver names under the dots in "Where to serve" (default: true). */
  showServeTargetNames?: boolean;
  /** Coach overrides for automatically collected staff notes; empty text excludes a note. */
  staffNoteEdits?: Record<string, string>;
  /** The look of a staff note as printed, by note id (the style of the whole note and of parts of it). */
  staffNoteLooks?: Record<string, { style?: OpponentReportNoteStyle; runs?: OpponentReportNoteRuns }>;
  /** Free notes keyed by subject (e.g. `attacker:<player key>`), filled in later phases. */
  freeTexts: Record<string, string>;
  drawings: OpponentReportDrawing[];
  /** Ordered list of analysis/extra piece ids selected for the board and PDF. */
  boardPieceIds?: string[];
  /** Component order shared by the editor navigator and all export layouts. */
  componentOrder?: OpponentReportComponentId[];
  /** Per-piece text, table, and court-drawing overrides edited on the board. */
  pieceEdits?: Record<string, OpponentReportPieceEdit>;
  /** Duplicated analysis pieces: instance id -> original catalog id. */
  pieceCopies?: Record<string, string>;
  /** Custom setter distribution views configured by the coach; absent = default positive/negative bands. */
  setterViews?: SetterDistributionViewConfig[];
  /** Attack cones: directions under this share (%) are not drawn; absent or 0 = all directions. */
  attackDirectionMinPercent?: number;
  /** Custom attacker direction views configured by the coach; absent = single default view (all attacks). */
  attackerViews?: AttackerDirectionViewConfig[];
  /**
   * Custom zone analysis views configured by the coach; absent or empty = the two default pages
   * (after reception, in transition; one court per rotation, served attacker, 6 zones).
   * Always read through `readReportZoneViews`: a synced report can hold anything here.
   */
  zoneViews?: ReportZoneViewConfig[];
  /** Absent on legacy reports, which retain their original selection. */
  draftCreatedAt?: number;
  draftStatus?: 'preparing' | 'editing';
  sourceScopeKey?: string;
  /** The Matchup of the report (own team against the opponent); absent until the coach opens it. */
  matchup?: OpponentReportMatchup;
  /** "The 5 keys" kept by the user, in print order. Absent in reports saved before keys existed. */
  keys?: OpponentReportKey[];
  /** Absent on legacy reports; the original A4 export remains available. */
  booklet?: OpponentReportBooklet;
  /** Suggestions the user removed: not proposed again. */
  dismissedKeyIds?: string[];
  /** Sheets in print order, each on or off. */
  sheets: OpponentReportSheetState[];
  createdAt: number;
  updatedAt: number;
}

/**
 * A request of the coach in the Matchup of a report, as plain data (the Constraint of the matchup
 * module). Kept loose here: the report model reads it through its own sanitize function.
 */
export interface OpponentReportMatchupRequest {
  id: string;
  kind: 'attack' | 'avoidServer' | 'seekServer';
  priority: 1 | 2 | 3;
  label?: string;
  myPlayerKey?: string;
  theirPlayerKey?: string;
  role?: 'attacker' | 'blocker';
  theirServerKey?: string;
  /** seekServer only: the server of the own team the coach picked (absent = the best one). */
  myServerKey?: string;
  against?: { rotations: number[] } | { weakestN: number };
}

/**
 * What the coach chose in the Matchup page of a report. Every field is optional and a synced
 * report can hold anything here: always read it through `sanitizeReportMatchup` (report model).
 */
export interface OpponentReportMatchup {
  /** Matches of the own team; absent = its matches of the competition and season of the report. */
  ownMatchIds?: string[];
  /** Start of the own team, as the setter position 1..6; absent = the recommended one. */
  aStart?: number;
  /** Start of the opponent as the setter position 1..6, or 'auto' = its most usual one. */
  bStart?: number | 'auto';
  /** Who serves first: 'A' is the own team, 'B' the opponent. */
  firstServe?: 'A' | 'B';
  /** 25 for a normal set, 15 for the tie-break. */
  target?: 25 | 15;
  /** Which set is prepared: the first one or a later one (the opponent may start differently). */
  setStage?: 'first' | 'later';
  /** For a later set or the tie-break: how the opponent started the set before, as the setter position 1..6. */
  previousStart?: number;
  /** Whether the opponent won that set; absent = not known. Read only with `previousStart`. */
  previousWon?: boolean;
  constraints?: OpponentReportMatchupRequest[];
  savedAt?: number;
}

/** A report whose attacker views are read through `normalizeAttackerDirectionView`; the same object when nothing changes. */
export function normalizeOpponentReportViews(report: OpponentReport): OpponentReport {
  if (!report.attackerViews?.length) return report;
  const attackerViews = report.attackerViews.map(normalizeAttackerDirectionView);
  return attackerViews.every((view, index) => view === report.attackerViews![index]) ? report : { ...report, attackerViews };
}

/** The default ("quick") report includes Keys, Overview, Reception, Serve Targets, and Board. */
export const DEFAULT_ENABLED_SHEETS: ReadonlySet<OpponentReportSheetId> = new Set([
  'keys',
  'overview',
  'reception',
  'serveTargets',
  'board',
]);

export function createDefaultOpponentReportSheets(): OpponentReportSheetState[] {
  return OPPONENT_REPORT_SHEET_IDS.map((id) => ({ id, enabled: DEFAULT_ENABLED_SHEETS.has(id) }));
}

const KNOWN_SHEET_IDS: ReadonlySet<OpponentReportSheetId> = new Set(OPPONENT_REPORT_SHEET_IDS);

/** Preserves the saved sheet order and enabled flags while ensuring every known sheet is present once. */
export function normalizeOpponentReportSheets(
  sheets: readonly OpponentReportSheetState[] | undefined,
): OpponentReportSheetState[] {
  if (!sheets || sheets.length === 0) return createDefaultOpponentReportSheets();
  const seen = new Set<OpponentReportSheetId>();
  const result: OpponentReportSheetState[] = [];
  for (const entry of sheets) {
    if (!KNOWN_SHEET_IDS.has(entry.id) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    result.push({ id: entry.id, enabled: Boolean(entry.enabled) });
  }
  for (const id of OPPONENT_REPORT_SHEET_IDS) {
    if (!seen.has(id)) {
      result.push({ id, enabled: DEFAULT_ENABLED_SHEETS.has(id) });
    }
  }
  return result;
}

export function createOpponentReport(input: {
  id: string;
  title: string;
  opponent: OpponentReportTeamRef;
  ownTeam?: OpponentReportTeamRef;
  matchIds?: string[];
  now?: number;
}): OpponentReport {
  const now = input.now ?? Date.now();
  return {
    id: input.id,
    title: input.title,
    opponent: input.opponent,
    ...(input.ownTeam ? { ownTeam: input.ownTeam } : {}),
    matchIds: input.matchIds ?? [],
    notes: '',
    freeTexts: {},
    drawings: [],
    draftStatus: 'preparing',
    booklet: { format: 'extended', base: 'extended', includeServe: true, includeServeReserves: false, includeAttackers: true, includeSecondSetter: false, includeBoardExtras: false, includeTeam: true },
    sheets: createDefaultOpponentReportSheets(),
    createdAt: now,
    updatedAt: now,
  };
}

/** A copy with a new id and title, as a fresh report. */
export function duplicateOpponentReport(report: OpponentReport, id: string, title: string, now = Date.now()): OpponentReport {
  return {
    ...structuredClone(report),
    id,
    title,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * A report opened from "Create tactical report" and left before any choice:
 * still preparing, with no opponent, matches, drawings or created draft.
 */
export function isAbandonedOpponentReportDraft(report: OpponentReport): boolean {
  return report.draftStatus === 'preparing'
    && !report.opponent.name
    && report.matchIds.length === 0
    && report.drawings.length === 0
    && !report.boardPieceIds
    && !report.draftCreatedAt;
}
