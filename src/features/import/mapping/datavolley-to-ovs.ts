import type { CourtPosition, PlayerRole, SkillEvaluation, TeamSide } from '@src/domain/common/enums';
import type { DataVolleyGreenCode, DataVolleyRowStamp, MatchEvent } from '@src/domain/events/types';
import type { StartingLineup } from '@src/domain/lineup/types';
import { buildSetLineupSnapshotsFromEvents } from '@src/domain/lineup';
import {
  normalizeMatchProject,
  parseAttackCombinationFields,
  parseSetterCallFields,
  type AttackCombinationDefinition,
  type DataVolleyCodeTables,
  type SetterCallDefinition,
} from '@src/domain/match';
import type { MatchProject, MatchRosterPlayer, MatchTeamSelection } from '@src/domain/match/types';
import { CURRENT_MATCH_SCHEMA_VERSION } from '../../../domain/match/types';
import { createDefaultMatchVideoAnalysis } from '../../../domain/video/types';
import { resolveRemoteVideoSource } from '../../analysis/video/remote-video-url';
import type { Player, Team } from '@src/domain/roster/types';
import { createDefaultScoutingMatchConfig, getCompletedSetsFromEvents } from '@src/domain/scouting';
import type { ScoutingSession } from '@src/domain/scouting/types';
import { parseNumBlockersCode, parseAttackSubtypeCode, type BallTouch, type TouchInferenceReason } from '@src/domain/touch/types';
import { getLiveMatchReplayStatus, replayLiveMatchFromEvents } from '@src/features/scouting/model/replay';
import type {
  ParsedDataVolleyAction,
  ParsedDataVolleyLineupSnapshot,
  ParsedDataVolleyMatch,
  ParsedDataVolleyPlayer,
  ParsedDataVolleyScoutRow,
  ParsedDataVolleySet,
  ParsedDataVolleyTeam,
} from '../parser';
import { getLineupForSide, getOppositeTeamSide } from '../parser';
import type { ParsedImportWarning } from '../diagnostics';
import type { DataVolleyImportMappingOptions, MappedDataVolleyImport } from './types';
import { dvZonesToBallDirection, type DvDisplaySide } from './datavolley-zone-to-stage';

/** Warning code prefix (`set-score-mismatch:<set>`) for a set whose summary and replayed score differ. */
export const SET_SCORE_MISMATCH_CODE = 'set-score-mismatch';

type TeamPlayerIndex = Map<string, MatchRosterPlayer>;

type TouchDraft = {
  action?: ParsedDataVolleyAction;
  skill: BallTouch['skill'];
  evaluation?: SkillEvaluation;
  teamSide: TeamSide;
  playerNumber?: number;
  source: 'explicit' | 'inferred';
  inferenceReason?: TouchInferenceReason;
  inferredFromRawCode?: string;
};

type ImportClock = {
  value: number;
};

const COURT_POSITIONS: CourtPosition[] = [1, 2, 3, 4, 5, 6];

// DataVolley imports always place home on the left, away on the right.
function getDvDisplaySide(teamSide: TeamSide): DvDisplaySide {
  return teamSide === 'home' ? 'left' : 'right';
}

function getOppositeDvDisplaySide(teamSide: TeamSide): DvDisplaySide {
  return teamSide === 'home' ? 'right' : 'left';
}

const RECEIVE_TO_SERVE_EVALUATION: Partial<Record<SkillEvaluation, SkillEvaluation>> = {
  '=': '#',
  '/': '/',
  '-': '+',
  '!': '!',
  '+': '-',
  '#': '-',
};

const ATTACK_TO_BLOCK_EVALUATION: Partial<Record<SkillEvaluation, SkillEvaluation>> = {
  '/': '#',
  '!': '!',
};

function pushMappingWarning(
  warnings: ParsedImportWarning[],
  warning: ParsedImportWarning,
): void {
  warnings.push(warning);
}

function nextTimestamp(clock: ImportClock): number {
  clock.value += 1;
  return clock.value;
}

function slug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item';
}

function createStableId(...parts: Array<string | number | undefined>): string {
  return parts
    .filter((part): part is string | number => part !== undefined && part !== '')
    .map((part) => slug(String(part)))
    .join('-');
}

function getTeamOrFallback(parsed: ParsedDataVolleyMatch, side: TeamSide): ParsedDataVolleyTeam {
  const found = parsed.teams.find((team) => team.side === side);
  if (found) return found;

  return {
    side,
    marker: side === 'home' ? '*' : 'a',
    teamId: `${side}-team`,
    name: side === 'home' ? 'Home Team' : 'Away Team',
    rawFields: [],
    line: 0,
  };
}

function toRosterRole(player: ParsedDataVolleyPlayer): PlayerRole | undefined {
  switch (player.role) {
    case 'libero':
      return 'libero';
    case 'outside':
      return 'outside_hitter';
    case 'opposite':
      return 'opposite';
    case 'middle':
      return 'middle_blocker';
    case 'setter':
      return 'setter';
    default:
      return undefined;
  }
}

function splitDisplayName(player: ParsedDataVolleyPlayer): { firstName: string; lastName: string } {
  if (player.firstName || player.lastName) {
    return {
      firstName: player.firstName,
      lastName: player.lastName || player.displayName,
    };
  }

  const parts = player.displayName.split(/\s+/).filter(Boolean);
  return {
    firstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : '',
    lastName: parts.at(-1) ?? player.displayName,
  };
}

function toRosterPlayer(projectId: string, player: ParsedDataVolleyPlayer): MatchRosterPlayer {
  const names = splitDisplayName(player);
  const playerCode = player.dataVolleyId ?? `${player.side}-${player.jerseyNumber}`;
  const shortName = [names.firstName.charAt(0) ? `${names.firstName.charAt(0)}.` : '', names.lastName]
    .filter(Boolean)
    .join(' ')
    .trim() || player.displayName;

  return {
    id: createStableId(projectId, player.side, 'player', player.jerseyNumber, player.dataVolleyId),
    jerseyNumber: player.jerseyNumber,
    firstName: names.firstName,
    lastName: names.lastName,
    shortName,
    displayName: player.displayName,
    playerCode,
    role: toRosterRole(player),
    isCaptain: player.isCaptain,
    isLibero: player.isLibero,
    source: 'manual_entry',
  };
}

function createFallbackRosterPlayer(
  projectId: string,
  side: TeamSide,
  jerseyNumber: number,
): MatchRosterPlayer {
  return {
    id: createStableId(projectId, side, 'unknown-player', jerseyNumber),
    jerseyNumber,
    firstName: '',
    lastName: `#${jerseyNumber}`,
    shortName: `#${jerseyNumber}`,
    playerCode: `${side}-${jerseyNumber}`,
    source: 'manual_entry',
  };
}

function createSelection(
  projectId: string,
  team: ParsedDataVolleyTeam,
  parsedPlayers: readonly ParsedDataVolleyPlayer[],
): MatchTeamSelection {
  const roster = parsedPlayers
    .filter((player) => player.side === team.side)
    .sort((left, right) => left.jerseyNumber - right.jerseyNumber)
    .map((player) => toRosterPlayer(projectId, player));

  return {
    teamId: createStableId(projectId, team.side, team.teamId),
    teamName: team.name,
    teamCode: team.teamId,
    source: 'manual_entry',
    staff: {
      headCoach: team.coach ?? '',
      assistantCoach: team.assistantCoach ?? '',
    },
    roster,
  };
}

function createTeamFromSelection(selection: MatchTeamSelection): Team {
  return {
    id: selection.teamId,
    code: selection.teamCode ?? 'TBD',
    name: selection.teamName,
    players: selection.roster.map((player): Player => ({
      id: player.id,
      jerseyNumber: player.jerseyNumber,
      firstName: player.firstName,
      lastName: player.lastName,
      shortName: player.shortName,
      playerCode: player.playerCode,
      role: player.role,
      isCaptain: player.isCaptain,
      isLibero: player.isLibero,
    })),
    staff: selection.staff,
  };
}

function indexRoster(selection: MatchTeamSelection): TeamPlayerIndex {
  const index = new Map<string, MatchRosterPlayer>();
  selection.roster.forEach((player) => {
    index.set(String(player.jerseyNumber), player);
  });
  return index;
}

function getRosterIndex(indexes: Record<TeamSide, TeamPlayerIndex>, side: TeamSide): TeamPlayerIndex {
  return side === 'home' ? indexes.home : indexes.away;
}

function getPlayerByNumber(indexes: Record<TeamSide, TeamPlayerIndex>, side: TeamSide, number?: number): MatchRosterPlayer | undefined {
  if (!number) return undefined;
  return getRosterIndex(indexes, side).get(String(number));
}

function collectKnownNumbersForSide(parsed: ParsedDataVolleyMatch, side: TeamSide): number[] {
  const numbers = new Set<number>();
  parsed.players
    .filter((player) => player.side === side)
    .forEach((player) => numbers.add(player.jerseyNumber));
  parsed.scoutRows.forEach((row) => {
    getLineupForSide(row.lineup, side).forEach((number) => numbers.add(number));
    if (row.type === 'substitution' && row.teamSide === side) {
      numbers.add(row.playerOutNumber);
      numbers.add(row.playerInNumber);
    }
    if (row.type === 'touch' && row.teamSide === side && row.playerNumber) {
      numbers.add(row.playerNumber);
    }
  });

  return [...numbers].sort((left, right) => left - right);
}

function ensureRosterContainsScoutNumbers(
  projectId: string,
  parsed: ParsedDataVolleyMatch,
  selections: Record<TeamSide, MatchTeamSelection>,
): void {
  (['home', 'away'] as const).forEach((side) => {
    const currentNumbers = new Set(selections[side].roster.map((player) => Number(player.jerseyNumber)));
    collectKnownNumbersForSide(parsed, side).forEach((number) => {
      if (!currentNumbers.has(number)) {
        selections[side].roster.push(createFallbackRosterPlayer(projectId, side, number));
        currentNumbers.add(number);
      }
    });
    selections[side].roster.sort((left, right) => Number(left.jerseyNumber) - Number(right.jerseyNumber));
  });
}

function hasFullLineup(lineup: ParsedDataVolleyLineupSnapshot, side: TeamSide): boolean {
  return getLineupForSide(lineup, side).length >= 6;
}

function findFirstScoutLineup(
  rows: readonly ParsedDataVolleyScoutRow[],
  side: TeamSide,
): number[] {
  const explicitLineupRow = rows.find((row) => row.type === 'lineup' && hasFullLineup(row.lineup, side));
  if (explicitLineupRow) {
    return getLineupForSide(explicitLineupRow.lineup, side).slice(0, 6);
  }

  const rowWithLineup = rows.find((row) => hasFullLineup(row.lineup, side));
  return rowWithLineup ? getLineupForSide(rowWithLineup.lineup, side).slice(0, 6) : [];
}

function findStartingPositionsFromPlayers(
  parsed: ParsedDataVolleyMatch,
  side: TeamSide,
  setNumber: number,
): number[] {
  const numbersByPosition = new Map<number, number>();
  parsed.players
    .filter((player) => player.side === side)
    .forEach((player) => {
      const position = player.startingPositions[setNumber as 1 | 2 | 3 | 4 | 5];
      if (typeof position === 'number') {
        numbersByPosition.set(position, player.jerseyNumber);
      }
    });

  return COURT_POSITIONS
    .map((position) => numbersByPosition.get(position))
    .filter((number): number is number => typeof number === 'number');
}

function getLineupNumbers(
  parsed: ParsedDataVolleyMatch,
  rows: readonly ParsedDataVolleyScoutRow[],
  side: TeamSide,
  setNumber: number,
  warnings: ParsedImportWarning[],
): number[] {
  const fromScout = findFirstScoutLineup(rows, side);
  const fromPlayers = fromScout.length >= 6 ? fromScout : findStartingPositionsFromPlayers(parsed, side, setNumber);
  const lineupNumbers = fromPlayers.slice(0, 6);
  const knownNumbers = collectKnownNumbersForSide(parsed, side);

  // A team entered by name only (no roster, no lineups, no player codes) has
  // no starters to report; the team-only warning is raised once by the caller.
  if (knownNumbers.length === 0) {
    return [];
  }

  knownNumbers.forEach((number) => {
    if (lineupNumbers.length < 6 && !lineupNumbers.includes(number)) {
      lineupNumbers.push(number);
    }
  });

  if (lineupNumbers.length < 6) {
    pushMappingWarning(warnings, {
      severity: 'error',
      message: `Set ${setNumber} ${side} lineup has only ${lineupNumbers.length} players; replay may not be possible.`,
    });
  } else if (fromScout.length < 6 && fromPlayers.length < 6) {
    pushMappingWarning(warnings, {
      severity: 'warning',
      message: `Set ${setNumber} ${side} lineup was completed from roster order because DataVolley starters were incomplete.`,
    });
  }

  return lineupNumbers.slice(0, 6);
}

function createStartingLineup(input: {
  parsed: ParsedDataVolleyMatch;
  rows: readonly ParsedDataVolleyScoutRow[];
  side: TeamSide;
  setNumber: number;
  indexes: Record<TeamSide, TeamPlayerIndex>;
  warnings: ParsedImportWarning[];
}): StartingLineup {
  const roster = [...getRosterIndex(input.indexes, input.side).values()];
  const lineupNumbers = getLineupNumbers(input.parsed, input.rows, input.side, input.setNumber, input.warnings);

  // Exclude liberos from the starting lineup (they must stay on the bench),
  // replacing any libero in-place so the other five court positions do not shift.
  const liberoIds = new Set(roster.filter((p) => p.isLibero).map((p) => p.id));
  const isNonLiberoNumber = (number: number): boolean => {
    const player = getPlayerByNumber(input.indexes, input.side, number);
    return Boolean(player && !liberoIds.has(player.id));
  };
  const onCourtNumbers = new Set(lineupNumbers.filter(isNonLiberoNumber));
  const benchNumbers = [...getRosterIndex(input.indexes, input.side).keys()]
    .map((num) => parseInt(num, 10))
    .filter((num) => {
      const player = getPlayerByNumber(input.indexes, input.side, num);
      return player && !liberoIds.has(player.id) && !onCourtNumbers.has(num);
    });
  let benchCursor = 0;
  const finalLineupNumbers = lineupNumbers
    .map((number) => {
      if (isNonLiberoNumber(number)) return number;
      const replacement = benchNumbers[benchCursor];
      benchCursor += 1;
      return replacement ?? number;
    })
    .filter(isNonLiberoNumber);
  while (finalLineupNumbers.length < 6 && benchCursor < benchNumbers.length) {
    finalLineupNumbers.push(benchNumbers[benchCursor]);
    benchCursor += 1;
  }

  const slots = finalLineupNumbers.slice(0, 6).map((number, index) => {
    const player = getPlayerByNumber(input.indexes, input.side, number);
    return {
      courtPosition: COURT_POSITIONS[index],
      playerId: player?.id ?? createStableId('missing', input.side, number),
    };
  });
  const onCourtPlayerIds = new Set(slots.map((slot) => slot.playerId));
  const liberoPlayerIds = roster
    .filter((player) => player.isLibero)
    .map((player) => player.id);
  // The setter declared for the set ("*P14>LUp") wins over the roster role, which a file may get wrong.
  const declaredNumber = input.rows
    .map((row) => (input.side === 'home' ? row.lineup?.homeSetterNumber : row.lineup?.awaySetterNumber))
    .find((value): value is number => value !== undefined);
  const declaredSetter = declaredNumber !== undefined ? getPlayerByNumber(input.indexes, input.side, declaredNumber) : undefined;
  const setterPlayer = (declaredSetter && !declaredSetter.isLibero ? declaredSetter : undefined)
    ?? roster.find((player) => player.role === 'setter' && onCourtPlayerIds.has(player.id))
    ?? roster.find((player) => player.role === 'setter');

  return {
    teamSide: input.side,
    setterPlayerId: setterPlayer?.id,
    liberoPlayerIds,
    liberoAutoMiddleReplacement: false,
    benchPlayerIds: roster
      .filter((player) => !onCourtPlayerIds.has(player.id))
      .map((player) => player.id),
    slots,
    displaySide: input.side === 'home' ? 'left' : 'right',
  };
}

function getSetNumbers(parsed: ParsedDataVolleyMatch): number[] {
  const setNumbers = new Set<number>();
  parsed.sets.filter((set) => set.played).forEach((set) => setNumbers.add(set.setNumber));
  parsed.scoutRows.forEach((row) => {
    if (row.setNumber) setNumbers.add(row.setNumber);
    if (row.type === 'end_set') setNumbers.add(row.endSetNumber);
  });
  if (setNumbers.size === 0) {
    setNumbers.add(1);
  }
  return [...setNumbers].sort((left, right) => left - right);
}

function rowsForSet(parsed: ParsedDataVolleyMatch, setNumber: number): ParsedDataVolleyScoutRow[] {
  return parsed.scoutRows.filter((row) => row.setNumber === setNumber || (row.type === 'end_set' && row.endSetNumber === setNumber));
}

function findSetSummary(parsed: ParsedDataVolleyMatch, setNumber: number): ParsedDataVolleySet | undefined {
  return parsed.sets.find((set) => set.setNumber === setNumber);
}

function findServingTeam(rows: readonly ParsedDataVolleyScoutRow[], setSummary?: ParsedDataVolleySet): TeamSide {
  const firstServe = rows.find((row): row is ParsedDataVolleyAction & { type: 'touch' } => (
    row.type === 'touch' && row.skill === 'serve'
  ));
  return firstServe?.teamSide ?? setSummary?.firstServingSide ?? 'home';
}

function hasExplicitNextBlock(actions: readonly ParsedDataVolleyAction[], index: number, teamSide: TeamSide): boolean {
  const next = actions[index + 1];
  return !!next && next.skill === 'block' && next.teamSide === teamSide;
}

function hasExplicitServeBefore(actions: readonly ParsedDataVolleyAction[], index: number): boolean {
  for (let actionIndex = index - 1; actionIndex >= 0; actionIndex -= 1) {
    const action = actions[actionIndex];
    if (action.skill === 'serve') return true;
    if (action.skill === 'receive') return false;
  }
  return false;
}

function materializeComposedTouches(actions: readonly ParsedDataVolleyAction[]): TouchDraft[] {
  const drafts: TouchDraft[] = [];

  actions.forEach((action, index) => {
    if (action.skill === 'receive' && action.evaluation && !hasExplicitServeBefore(actions, index)) {
      const serveEvaluation = RECEIVE_TO_SERVE_EVALUATION[action.evaluation];
      if (serveEvaluation) {
        drafts.push({
          action,
          skill: 'serve',
          evaluation: serveEvaluation,
          teamSide: getOppositeTeamSide(action.teamSide),
          source: 'inferred',
          inferenceReason: 'serve_from_reception',
          inferredFromRawCode: action.rawCode,
        });
      }
    }

    drafts.push({
      action,
      skill: action.skill,
      evaluation: action.evaluation,
      teamSide: action.teamSide,
      playerNumber: action.playerNumber,
      source: 'explicit',
    });

    if (
      action.skill === 'attack'
      && action.evaluation
      && ATTACK_TO_BLOCK_EVALUATION[action.evaluation]
      && !hasExplicitNextBlock(actions, index, getOppositeTeamSide(action.teamSide))
    ) {
      drafts.push({
        action,
        skill: 'block',
        evaluation: ATTACK_TO_BLOCK_EVALUATION[action.evaluation],
        teamSide: getOppositeTeamSide(action.teamSide),
        source: 'inferred',
        inferenceReason: 'block_from_attack',
        inferredFromRawCode: action.rawCode,
      });
    }
  });

  return drafts.map((draft, index) => (isCoverDig(drafts, index) ? { ...draft, skill: 'cover' } : draft));
}

/**
 * DataVolley has no cover skill: a cover is recorded as a dig ("D"). Following the
 * DataVolley 4 handbook, a dig is a cover when its type of hit is C ("spike cover"),
 * when it is rated "!" ("positive cover"), or when the attacking team digs right after
 * the opponent's block (attack "!" and block "!": the blocked ball is covered by the
 * team that attacked). A cover always belongs to the team that attacked: a "!" dig by
 * the blocking team (after its own "M!") is a real dig.
 */
function isCoverDig(drafts: readonly TouchDraft[], index: number): boolean {
  const draft = drafts[index];
  if (draft.skill !== 'dig') return false;
  if (draft.action?.skillSubtypeCode?.toUpperCase() === 'C') return true;
  if (draft.evaluation === '!') {
    const lastAttack = drafts.slice(0, index).reverse().find((item) => item.skill === 'attack');
    return lastAttack !== undefined && lastAttack.teamSide === draft.teamSide;
  }
  const block = drafts[index - 1];
  const attack = drafts[index - 2];
  return block?.skill === 'block' && block.teamSide !== draft.teamSide
    && attack?.skill === 'attack' && attack.teamSide === draft.teamSide;
}

function parseVideoTimeSeconds(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function pruneUndefinedFields<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== '')) as T;
}

function rowStampOf(row: { time?: string; videoFileNumber?: string; videoTime?: string }): DataVolleyRowStamp {
  return pruneUndefinedFields({ time: row.time, videoFile: row.videoFileNumber, videoTime: row.videoTime });
}

function createTouch(input: {
  projectId: string;
  setNumber: number;
  rallyNumber: number;
  sequenceNumber: number;
  draft: TouchDraft;
  indexes: Record<TeamSide, TeamPlayerIndex>;
  timestamp: number;
}): BallTouch {
  const player = getPlayerByNumber(input.indexes, input.draft.teamSide, input.draft.playerNumber);
  const action = input.draft.action;
  const getSetterPlayerId = (side: TeamSide): string | undefined => {
    if (!action) return undefined;
    // The setter declared by "*P"/"aP" wins over position and roster role (a setter may be
    // listed as another role in the file's roster).
    const declaredNumber = side === 'home' ? action.lineup.homeSetterNumber : action.lineup.awaySetterNumber;
    const declared = declaredNumber !== undefined ? getPlayerByNumber(input.indexes, side, declaredNumber) : undefined;
    if (declared && !declared.isLibero && declared.role !== 'libero') return declared.id;
    const position = side === 'home'
      ? action.lineup.homeSetterPosition
      : action.lineup.awaySetterPosition;
    const lineup = side === 'home' ? action.lineup.home : action.lineup.away;
    if (!position || position < 1 || position > 6 || lineup.length !== 6) return undefined;
    const canBeSetter = (entry: MatchRosterPlayer | undefined): boolean => Boolean(
      entry && !entry.isLibero && entry.role !== 'libero' && entry.role !== 'middle_blocker',
    );
    const atPosition = getPlayerByNumber(input.indexes, side, lineup[position - 1]);
    if (atPosition && canBeSetter(atPosition)) return atPosition.id;
    for (const jerseyNumber of lineup) {
      const candidate = getPlayerByNumber(input.indexes, side, jerseyNumber);
      if (candidate && candidate.role === 'setter' && canBeSetter(candidate)) return candidate.id;
    }
    for (const jerseyNumber of lineup) {
      const candidate = getPlayerByNumber(input.indexes, side, jerseyNumber);
      if (candidate && canBeSetter(candidate)) return candidate.id;
    }
    return atPosition?.id;
  };
  const touchId = createStableId(
    input.projectId,
    's',
    input.setNumber,
    'r',
    input.rallyNumber,
    't',
    input.sequenceNumber,
    input.draft.source,
    action?.rawCode,
    input.draft.inferenceReason,
  );

  // Generate synthetic ballDirection from DataVolley zone codes.
  // Inferred blocks derive zones from the attack action (attacker's perspective),
  // so skip direction generation for those to avoid misleading coordinates.
  // Test case-insensitive: DataVolley exports endSubzone in uppercase (A-D, B, R, etc.)
  const isValidSubzone = action?.endSubzone && /^[a-dA-D]$/i.test(action.endSubzone);

  // Extract cone number if present (DataVolley uses cones as alternative to subzones)
  const endCone = action?.endSubzone && /^[0-9]$/.test(action.endSubzone) ? action.endSubzone : undefined;

  // Convert cone to subzone letter for display (A/B/C/D)
  let displaySubzone = '';
  if (isValidSubzone && action.endSubzone) {
    // Normalize to lowercase for storage
    displaySubzone = action.endSubzone.toLowerCase();
  } else if (endCone) {
    // Simple cone-to-subzone mapping: cone 1-9 → A/B/C/D
    const coneNum = parseInt(endCone);
    const coneMap: Record<number, string> = { 1: 'A', 2: 'A', 3: 'A', 4: 'B', 5: 'B', 6: 'A', 7: 'A', 8: 'A', 9: 'D', 0: 'B' };
    displaySubzone = coneMap[coneNum] || '';
  }

  const combinedEndZone = action?.endZone && displaySubzone
    ? `${action.endZone}${displaySubzone}`
    : action?.endZone;

  const hasDvZones = Boolean(action?.startZone || combinedEndZone);
  const skipDirection = input.draft.inferenceReason === 'block_from_attack';
  const dvDirection = hasDvZones && !skipDirection
    ? dvZonesToBallDirection({
        skill: input.draft.skill,
        startZone: action?.startZone,
        endZone: combinedEndZone,
        selfDisplaySide: getDvDisplaySide(input.draft.teamSide),
        oppositeDisplaySide: getOppositeDvDisplaySide(input.draft.teamSide),
        endCone,
      })
    : null;

  const dvAttackType = input.draft.skill === 'attack'
    ? (input.draft.evaluation === '#' && action?.specialCode?.toUpperCase() === 'F'
      ? 'block_out'
      : action?.skillSubtypeCode?.toUpperCase() === 'T'
        ? 'tip'
        : action?.skillSubtypeCode?.toUpperCase() === 'P'
          ? 'roll_shot'
        : action?.skillSubtypeCode?.toUpperCase() === 'H'
          ? 'power'
          : undefined)
    : undefined;

  return {
    id: touchId,
    setNumber: input.setNumber,
    rallyNumber: input.rallyNumber,
    sequenceNumber: input.sequenceNumber,
    teamSide: input.draft.teamSide,
    playerId: player?.id,
    skill: input.draft.skill,
    evaluation: input.draft.evaluation,
    combinationCode: action?.attackCode,
    setterCallCode: action?.setCode,
    customCode: action?.customCode,
    createdAt: input.timestamp,
    recordedAtTime: action?.time,
    videoTimeSeconds: parseVideoTimeSeconds(action?.videoTime),
    homeSetterPosition: action?.lineup.homeSetterPosition,
    awaySetterPosition: action?.lineup.awaySetterPosition,
    homeSetterPlayerId: getSetterPlayerId('home'),
    awaySetterPlayerId: getSetterPlayerId('away'),
    attackType: input.draft.skill === 'attack' ? action?.skillTypeCode : undefined,
    ...(dvAttackType ? { advancedDetails: { attack: { type: dvAttackType } } } : {}),
    setType: input.draft.skill === 'set' ? action?.setTypeCode ?? action?.skillTypeCode : undefined,
    serveType: input.draft.skill === 'serve' ? action?.skillTypeCode : undefined,
    skillTypeCode: action?.skillTypeCode,
    startZoneCode: action?.startZone,
    endZoneCode: combinedEndZone,
    numBlockers: parseNumBlockersCode(input.draft.skill, action?.playersCode),
    attackSubtype: parseAttackSubtypeCode(input.draft.skill, action?.skillSubtypeCode),
    // What the file says beyond the app's own model, kept to write the file back unchanged.
    // Touches the importer adds itself (inferred) are not in the file and carry none.
    ...(action && input.draft.source !== 'inferred' ? {
      dataVolleySource: pruneUndefinedFields({
        skillSubtypeCode: action.skillSubtypeCode,
        playersCode: action.playersCode,
        specialCode: action.specialCode,
        endCone,
        endConeSubzone: endCone ? displaySubzone : undefined,
        videoFileNumber: action.videoFileNumber,
        pointPhase: action.pointPhase,
        attackPhase: action.attackPhase,
        startCoordinate: action.startCoordinate,
        midCoordinate: action.midCoordinate,
        endCoordinate: action.endCoordinate,
      }),
    } : {}),
    ballDirection: dvDirection?.direction ?? undefined,
    source: input.draft.source,
    touchOrigin: input.draft.source === 'inferred' ? 'implicit_inference' : 'live_scouting',
    inferenceReason: input.draft.inferenceReason,
  };
}

function appendRallyEvents(input: {
  projectId: string;
  events: MatchEvent[];
  clock: ImportClock;
  setNumber: number;
  rallyNumber: number;
  actions: ParsedDataVolleyAction[];
  pointWinner: TeamSide;
  indexes: Record<TeamSide, TeamPlayerIndex>;
  reason: string;
  /** Time and video position of the point row, and the green codes read since the previous point. */
  rowStamp?: DataVolleyRowStamp;
  greenCodes?: DataVolleyGreenCode[];
}): void {
  input.events.push({
    id: createStableId(input.projectId, 'set', input.setNumber, 'rally', input.rallyNumber, 'started'),
    type: 'rally_started',
    createdAt: nextTimestamp(input.clock),
  });

  const drafts = materializeComposedTouches(input.actions);
  drafts.forEach((draft, index) => {
    const timestamp = nextTimestamp(input.clock);
    const touch = createTouch({
      projectId: input.projectId,
      setNumber: input.setNumber,
      rallyNumber: input.rallyNumber,
      sequenceNumber: index + 1,
      draft,
      indexes: input.indexes,
      timestamp,
    });
    input.events.push({
      id: createStableId(touch.id, 'recorded'),
      type: 'touch_recorded',
      createdAt: timestamp,
      touch,
    });
  });

  input.events.push({
    id: createStableId(input.projectId, 'set', input.setNumber, 'rally', input.rallyNumber, 'point'),
    type: 'point_awarded',
    createdAt: nextTimestamp(input.clock),
    setNumber: input.setNumber,
    rallyNumber: input.rallyNumber,
    teamSide: input.pointWinner,
    reason: input.reason,
    ...(input.rowStamp ? { dataVolleyRow: input.rowStamp } : {}),
    ...(input.greenCodes?.length ? { dataVolleyGreenCodes: input.greenCodes } : {}),
  });

  input.events.push({
    id: createStableId(input.projectId, 'set', input.setNumber, 'rally', input.rallyNumber, 'ended'),
    type: 'rally_ended',
    createdAt: nextTimestamp(input.clock),
    setNumber: input.setNumber,
    rallyNumber: input.rallyNumber,
  });
}

function appendDeadBallEvent(input: {
  projectId: string;
  events: MatchEvent[];
  row: ParsedDataVolleyScoutRow;
  clock: ImportClock;
  setNumber: number;
  rallyNumber: number;
  indexes: Record<TeamSide, TeamPlayerIndex>;
  warnings: ParsedImportWarning[];
  includeSubstitutions: boolean;
}): void {
  if (input.row.type === 'timeout') {
    input.events.push({
      id: createStableId(input.projectId, 'set', input.setNumber, 'row', input.row.scoutSequence, 'timeout'),
      type: 'timeout_called',
      createdAt: nextTimestamp(input.clock),
      setNumber: input.setNumber,
      rallyNumber: input.rallyNumber,
      teamSide: input.row.teamSide,
      dataVolleyRow: rowStampOf(input.row),
    });
    return;
  }

  if (input.row.type === 'setter_change' && input.includeSubstitutions) {
    const setter = getPlayerByNumber(input.indexes, input.row.teamSide, input.row.setterNumber);
    if (!setter) {
      pushMappingWarning(input.warnings, {
        line: input.row.line,
        code: input.row.rawCode,
        severity: 'warning',
        message: 'Setter change references a player that is not in the roster; row was preserved but not replayed.',
      });
      return;
    }

    input.events.push({
      id: createStableId(input.projectId, 'set', input.setNumber, 'row', input.row.scoutSequence, 'setter'),
      type: 'setter_assigned',
      createdAt: nextTimestamp(input.clock),
      setNumber: input.setNumber,
      teamSide: input.row.teamSide,
      setterPlayerId: setter.id,
    });
    return;
  }

  if (input.row.type !== 'substitution' || !input.includeSubstitutions) {
    return;
  }

  const playerOut = getPlayerByNumber(input.indexes, input.row.teamSide, input.row.playerOutNumber);
  const playerIn = getPlayerByNumber(input.indexes, input.row.teamSide, input.row.playerInNumber);
  if (!playerOut || !playerIn) {
    pushMappingWarning(input.warnings, {
      line: input.row.line,
      code: input.row.rawCode,
      severity: 'warning',
      message: 'Substitution references a player that is not in the roster; row was preserved but not replayed.',
    });
    return;
  }

  const event: Extract<MatchEvent, { type: 'substitution_made' }> = {
    id: createStableId(input.projectId, 'set', input.setNumber, 'row', input.row.scoutSequence, 'substitution'),
    type: 'substitution_made',
    createdAt: nextTimestamp(input.clock),
    setNumber: input.setNumber,
    rallyNumber: input.rallyNumber,
    teamSide: input.row.teamSide,
    playerOutId: playerOut.id,
    playerInId: playerIn.id,
    canReenterOnlyForPlayerId: playerIn.id,
    hasReentered: false,
    dataVolleyRow: rowStampOf(input.row),
  };
  // Vendor lineups and substitution rows can disagree. Keep the diagnostic
  // instead of adding an event that makes the whole imported set unreplayable.
  if (!getLiveMatchReplayStatus(input.projectId, [...input.events, event]).canReplay) {
    pushMappingWarning(input.warnings, {
      line: input.row.line,
      code: input.row.rawCode,
      severity: 'warning',
      message: 'Substitution could not be applied to the imported on-court lineup; row was preserved but not replayed.',
    });
    return;
  }
  input.events.push(event);
}

function getMappedSetFinalScore(input: {
  score: Record<TeamSide, number>;
  setSummary?: ParsedDataVolleySet;
  setNumber: number;
  warnings: ParsedImportWarning[];
}): { home: number; away: number } {
  if (!input.setSummary?.score) {
    return {
      home: input.score.home,
      away: input.score.away,
    };
  }

  if (
    input.setSummary.score.home !== input.score.home
    || input.setSummary.score.away !== input.score.away
  ) {
    pushMappingWarning(input.warnings, {
      line: input.setSummary.line,
      code: `${SET_SCORE_MISMATCH_CODE}:${input.setNumber}`,
      severity: 'warning',
      message: `Set ${input.setNumber} summary score ${input.setSummary.score.home}-${input.setSummary.score.away} differs from replayed points ${input.score.home}-${input.score.away}; using replayed score for OVS events.`,
    });
  }

  return {
    home: input.score.home,
    away: input.score.away,
  };
}

function appendSetEvents(input: {
  projectId: string;
  parsed: ParsedDataVolleyMatch;
  setNumber: number;
  rows: ParsedDataVolleyScoutRow[];
  events: MatchEvent[];
  clock: ImportClock;
  indexes: Record<TeamSide, TeamPlayerIndex>;
  warnings: ParsedImportWarning[];
  includeSubstitutions: boolean;
}): void {
  const servingTeam = findServingTeam(input.rows, findSetSummary(input.parsed, input.setNumber));
  const homeLineup = createStartingLineup({
    parsed: input.parsed,
    rows: input.rows,
    side: 'home',
    setNumber: input.setNumber,
    indexes: input.indexes,
    warnings: input.warnings,
  });
  const awayLineup = createStartingLineup({
    parsed: input.parsed,
    rows: input.rows,
    side: 'away',
    setNumber: input.setNumber,
    indexes: input.indexes,
    warnings: input.warnings,
  });

  // Capture the set_started timestamp so set_ended can use the DVW duration offset
  const setStartedAt = nextTimestamp(input.clock);

  input.events.push({
    id: createStableId(input.projectId, 'set', input.setNumber, 'started'),
    type: 'set_started',
    setNumber: input.setNumber,
    createdAt: setStartedAt,
    homeLineup,
    awayLineup,
    servingTeam,
  });

  let rallyNumber = 1;
  const score: Record<TeamSide, number> = {
    home: 0,
    away: 0,
  };
  let pendingActions: ParsedDataVolleyAction[] = [];
  let pendingGreenCodes: DataVolleyGreenCode[] = [];
  let sawEndSet = false;
  let endSetStamp: DataVolleyRowStamp | undefined;

  input.rows.forEach((row) => {
    if (row.type === 'touch') {
      pendingActions.push(row);
      return;
    }

    if (row.type === 'setter_position') {
      // The rotation row a point causes ("*z4"): its time and video position go back with the point.
      let lastEvent: MatchEvent | undefined;
      for (let index = input.events.length - 1; index >= 0 && !lastEvent; index -= 1) {
        if (input.events[index].type !== 'rally_ended') lastEvent = input.events[index];
      }
      if (lastEvent?.type === 'point_awarded' && lastEvent.setNumber === input.setNumber && !lastEvent.dataVolleyRotationRow) {
        lastEvent.dataVolleyRotationRow = rowStampOf(row);
      }
      return;
    }

    if (row.type === 'green_code') {
      pendingGreenCodes.push({ code: row.rawCode, ...pruneUndefinedFields({ pointPhase: row.pointPhase }), ...rowStampOf(row) });
      return;
    }

    if (row.type === 'point') {
      // A point row that leaves the file's score unchanged closes a rally that did not count
      // (annulled and replayed, e.g. after a video check): its actions are not scored.
      if (row.score.home === score.home && row.score.away === score.away) {
        pushMappingWarning(input.warnings, {
          line: row.line,
          code: row.rawCode,
          severity: 'info',
          message: `Set ${input.setNumber}: point row repeats the score ${row.score.home}-${row.score.away} (rally annulled and replayed); its actions were not counted.`,
        });
        pendingActions = [];
        pendingGreenCodes = [];
        return;
      }

      // Points the file counts but never scouted (e.g. awarded by the referee for a red card or a
      // rotation fault): the file's score jumps. Add them as empty rallies before this one, so the
      // score, the serve and the rotations follow the official count.
      const missing: Record<TeamSide, number> = {
        home: row.score.home - score.home - (row.pointWinnerSide === 'home' ? 1 : 0),
        away: row.score.away - score.away - (row.pointWinnerSide === 'away' ? 1 : 0),
      };
      if (missing.home >= 0 && missing.away >= 0 && missing.home + missing.away > 0) {
        for (const side of ['home', 'away'] as const) {
          for (let index = 0; index < missing[side]; index += 1) {
            appendRallyEvents({
              projectId: input.projectId,
              events: input.events,
              clock: input.clock,
              setNumber: input.setNumber,
              rallyNumber,
              actions: [],
              pointWinner: side,
              indexes: input.indexes,
              reason: 'datavolley_import',
            });
            score[side] += 1;
            rallyNumber += 1;
          }
        }
        pushMappingWarning(input.warnings, {
          line: row.line,
          code: row.rawCode,
          severity: 'info',
          message: `Set ${input.setNumber}: the score jumps to ${row.score.home}-${row.score.away} without scouted rallies (e.g. points awarded by the referee); ${missing.home + missing.away} point(s) added without actions.`,
        });
      }

      // A match made from a scoresheet has points and no actions by nature: not worth a warning per point.
      if (pendingActions.length === 0 && !input.parsed.referto) {
        pushMappingWarning(input.warnings, {
          line: row.line,
          code: row.rawCode,
          severity: 'warning',
          message: `Point row in set ${input.setNumber} had no rally actions; an empty OVS rally was created.`,
        });
      }

      appendRallyEvents({
        projectId: input.projectId,
        events: input.events,
        clock: input.clock,
        setNumber: input.setNumber,
        rallyNumber,
        actions: pendingActions,
        pointWinner: row.pointWinnerSide,
        indexes: input.indexes,
        reason: 'datavolley_import',
        rowStamp: rowStampOf(row),
        greenCodes: pendingGreenCodes,
      });
      pendingActions = [];
      pendingGreenCodes = [];
      score[row.pointWinnerSide] += 1;
      if (row.score.home !== score.home || row.score.away !== score.away) {
        pushMappingWarning(input.warnings, {
          line: row.line,
          code: row.rawCode,
          severity: 'warning',
          message: `DataVolley point score ${row.score.home}-${row.score.away} differs from replayed score ${score.home}-${score.away}.`,
        });
      }
      rallyNumber += 1;
      return;
    }

    if (row.type === 'timeout' || row.type === 'substitution' || row.type === 'setter_change') {
      appendDeadBallEvent({
        projectId: input.projectId,
        events: input.events,
        row,
        clock: input.clock,
        setNumber: input.setNumber,
        rallyNumber,
        indexes: input.indexes,
        warnings: input.warnings,
        includeSubstitutions: input.includeSubstitutions,
      });
      return;
    }

    if (row.type === 'end_set') {
      sawEndSet = true;
      endSetStamp = rowStampOf(row);
    }
  });

  if (pendingActions.length > 0) {
    pushMappingWarning(input.warnings, {
      line: pendingActions.at(-1)?.line,
      severity: 'warning',
      message: `Set ${input.setNumber} ended with ${pendingActions.length} unscored action(s); they were not converted to OVS touches.`,
    });
  }

  const setSummary = findSetSummary(input.parsed, input.setNumber);
  if (sawEndSet || (setSummary?.played && score.home !== score.away)) {
    const finalScore = getMappedSetFinalScore({
      score,
      setSummary,
      setNumber: input.setNumber,
      warnings: input.warnings,
    });
    if (finalScore.home === finalScore.away) {
      pushMappingWarning(input.warnings, {
        severity: 'warning',
        message: `Set ${input.setNumber} was not closed because the replayed score is tied.`,
      });
      return;
    }

    // Use the DVW set duration (in minutes) to assign a realistic createdAt to set_ended,
    // so that getSetDurationLabel() can compute the correct duration from timestamps.
    const dvwDurationMs = typeof setSummary?.duration === 'number' && setSummary.duration > 0
      ? setSummary.duration * 60 * 1000
      : undefined;
    const setEndedAt = dvwDurationMs !== undefined
      ? setStartedAt + dvwDurationMs
      : nextTimestamp(input.clock);
    // Advance the global clock past the set_ended timestamp so subsequent events stay ordered.
    if (setEndedAt > input.clock.value) {
      input.clock.value = setEndedAt;
    }

    input.events.push({
      id: createStableId(input.projectId, 'set', input.setNumber, 'ended'),
      type: 'set_ended',
      createdAt: setEndedAt,
      setNumber: input.setNumber,
      winningTeam: finalScore.home > finalScore.away ? 'home' : 'away',
      homeScore: finalScore.home,
      awayScore: finalScore.away,
      // Store the real duration directly so getSetDurationLabel() can read it
      // even on older events where createdAt was set by the synthetic ms-clock.
      durationMillis: dvwDurationMs,
      ...(endSetStamp ? { dataVolleyRow: endSetStamp } : {}),
    });
  }
}

function createImportedScoutingSession(
  projectId: string,
  events: MatchEvent[],
): ScoutingSession | undefined {
  const replayed = replayLiveMatchFromEvents(projectId, events);
  if (!replayed) return undefined;

  const { eventLog: _eventLog, ...session } = replayed;
  return {
    ...session,
    completedSets: getCompletedSetsFromEvents(events),
    lineupSnapshots: buildSetLineupSnapshotsFromEvents(events),
    matchStatus: replayed.isSetStarted ? 'in_progress' : 'completed',
    matchWinner: null,
    goldenSetScore: null,
  };
}

// DataVolley rows end with ";", which the parser's split turns into a trailing
// empty field; drop it so the row is written back byte-identical on export.
function withoutRowTerminator(fields: readonly string[]): string[] {
  return fields.length > 0 && fields[fields.length - 1] === '' ? fields.slice(0, -1) : [...fields];
}

function mapCodeTables(parsed: ParsedDataVolleyMatch): DataVolleyCodeTables {
  return {
    attackCombinations: parsed.attackCombinations
      .map((definition) => parseAttackCombinationFields(withoutRowTerminator(definition.fields)))
      .filter((definition): definition is AttackCombinationDefinition => definition !== null),
    setterCalls: parsed.setterCalls
      .map((definition) => parseSetterCallFields(withoutRowTerminator(definition.fields)))
      .filter((definition): definition is SetterCallDefinition => definition !== null),
  };
}

export function mapDataVolleyMatchToOvsProject(
  parsed: ParsedDataVolleyMatch,
  options: DataVolleyImportMappingOptions = {},
): MappedDataVolleyImport {
  const warnings: ParsedImportWarning[] = [];
  const createdAt = options.createdAt ?? Date.now();
  const projectId = options.importId ?? createStableId('datavolley', parsed.metadata.sourceName ?? 'match', createdAt);
  const homeParsedTeam = getTeamOrFallback(parsed, 'home');
  const awayParsedTeam = getTeamOrFallback(parsed, 'away');
  const selections: Record<TeamSide, MatchTeamSelection> = {
    home: createSelection(projectId, homeParsedTeam, parsed.players),
    away: createSelection(projectId, awayParsedTeam, parsed.players),
  };

  ensureRosterContainsScoutNumbers(projectId, parsed, selections);
  (['home', 'away'] as const).forEach((side) => {
    if (selections[side].roster.length === 0) {
      pushMappingWarning(warnings, {
        severity: 'warning',
        message: `${selections[side].teamName} has no players in the file (team name only): imported without lineups, so its player and rotation stats are empty.`,
      });
    }
  });
  const indexes: Record<TeamSide, TeamPlayerIndex> = {
    home: indexRoster(selections.home),
    away: indexRoster(selections.away),
  };

  const homeTeam = createTeamFromSelection(selections.home);
  const awayTeam = createTeamFromSelection(selections.away);
  const events: MatchEvent[] = [
    {
      id: createStableId(projectId, 'match-created'),
      type: 'match_created',
      createdAt,
    },
  ];
  const clock: ImportClock = {
    value: createdAt,
  };

  getSetNumbers(parsed).forEach((setNumber) => {
    appendSetEvents({
      projectId,
      parsed,
      setNumber,
      rows: rowsForSet(parsed, setNumber),
      events,
      clock,
      indexes,
      warnings,
      includeSubstitutions: options.includeSubstitutions ?? true,
    });
  });

  const title = `${homeParsedTeam.name} vs ${awayParsedTeam.name}`;
  const sourceName = options.sourceName ?? parsed.metadata.sourceName;
  const notes = [
    'Imported from DataVolley.',
    sourceName ? `Source file: ${sourceName}.` : undefined,
    'Original DataVolley action codes are preserved in the parsed import model and mapped touch detail fields where OVS has native fields.',
  ].filter(Boolean).join(' ');

  const resolvedVideo = parsed.videoUrl ? resolveRemoteVideoSource(parsed.videoUrl) : null;

  const baseProject: MatchProject = {
    metadata: {
      id: projectId,
      title,
      competition: parsed.metadata.league,
      matchNumber: parsed.metadata.matchNumber,
      season: parsed.metadata.season,
      round: parsed.metadata.phase,
      playedAt: parsed.metadata.playedAt,
      venue: parsed.metadata.venue,
      format: 'best_of_5',
      notes,
      schemaVersion: CURRENT_MATCH_SCHEMA_VERSION,
    },
    homeTeam,
    awayTeam,
    homeSelection: selections.home,
    awaySelection: selections.away,
    phase: events.some((event) => event.type === 'set_ended') ? 'closed' : 'analysis',
    events,
    scoutingConfig: createDefaultScoutingMatchConfig('best_of_5'),
    scoutingSession: createImportedScoutingSession(projectId, events),
    linkedSystemIds: [],
    linkedAttackCombinationIds: [],
    linkedSetterCallIds: [],
    dataVolleyCodeTables: mapCodeTables(parsed),
    ...(parsed.referto ? { referto: parsed.referto } : {}),
    ...(resolvedVideo?.ok
      ? {
          videoAnalysis: {
            ...createDefaultMatchVideoAnalysis(),
            source: resolvedVideo.source,
            updatedAt: createdAt,
          },
        }
      : {}),
    createdAt,
    updatedAt: clock.value,
  };

  return {
    project: normalizeMatchProject(baseProject),
    warnings,
  };
}

export function convertDataVolleyMatchToMatchProject(
  parsed: ParsedDataVolleyMatch,
  options: DataVolleyImportMappingOptions = {},
): MatchProject {
  return mapDataVolleyMatchToOvsProject(parsed, options).project;
}
