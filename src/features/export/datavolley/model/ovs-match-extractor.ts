import { DATA_VOLLEY_SKILL_CODE, formatDataVolleyCodeTail, getDataVolleyCodeFields } from '../../../scouting/model/datavolley-code';
import { getSetVideoDurationMillis } from '../../../../domain/events/set-video-duration';
import { createCourtOpsReader } from '../../../../domain/events/court-ops';
import type { TeamSide } from '@src/domain/common/enums';
import type { DataVolleyRowStamp, MatchEvent } from '@src/domain/events/types';
import type { StartingLineup } from '@src/domain/lineup/types';
import { getMatchCodeTables, getMatchRoster, getMatchTeamSnapshot } from '../../../../domain/match';
import { parseStoredDateTime } from '../../../../lib/utils/local-date';
import { createTouchVideoSecondsResolver } from '../../../analysis/video/video-event-index';
import type { MatchVideoAnalysis, VideoRallyTimingMode, VideoSyncInterpolation, VideoSyncPoint } from '@src/domain/video/types';
import type { MatchProject, MatchRosterPlayer } from '@src/domain/match/types';
import { getCompletedSetsFromEvents, getCompletedSetsWinnerCount } from '../../../../domain/scouting';
import type { BallTouch } from '@src/domain/touch/types';
import { DATA_VOLLEY_EXPORT_DIAGNOSTIC_CODES, createDataVolleyExportDiagnostic } from '../diagnostics';
import type {
  DataVolleyExportDiagnostic,
  DataVolleyExportModel,
  DataVolleyExportPlayer,
  DataVolleyExportSet,
  DataVolleyExportTeam,
  DataVolleyScoutRow,
} from '../types';

type LineupState = {
  home: Array<number | undefined>;
  away: Array<number | undefined>;
  homeSetterPosition?: number;
  awaySetterPosition?: number;
};

type TimedRowInput = Omit<DataVolleyScoutRow, 'time' | 'videoTime' | 'homeLineup' | 'awayLineup' | 'homeSetterPosition' | 'awaySetterPosition'> & {
  timestamp?: number;
  /**
   * The row as the imported file had it: time of day, video file number and video position. An
   * empty object is a row of the file without any of them; undefined is a row the app adds.
   */
  stamp?: DataVolleyRowStamp;
  /** Position in the match video recorded with the touch (live video panel / tag input). */
  videoSeconds?: number;
  lineup: LineupState | null;
};

const RECORDED_TIME_PATTERN = /^\d{2}\.\d{2}\.\d{2}$/;

const MAX_EXPORTED_SETS = 5;
const REAL_TIMESTAMP_MINIMUM = Date.UTC(2000, 0, 1);

const TEAM_MARKER: Record<TeamSide, '*' | 'a'> = {
  home: '*',
  away: 'a',
};

const SKILL_CODE = DATA_VOLLEY_SKILL_CODE;

const ROLE_CODE: Record<string, string> = {
  libero: '1',
  outside_hitter: '2',
  opposite: '3',
  middle_blocker: '4',
  setter: '5',
};

const RECEIVE_TO_SERVE_EVALUATION: Partial<Record<string, string>> = {
  '=': '#',
  '/': '/',
  '-': '+',
  '!': '!',
  '+': '-',
  '#': '-',
};

const ATTACK_TO_BLOCK_EVALUATION: Partial<Record<string, string>> = {
  '/': '#',
  '!': '!',
};

function cleanField(value: string | undefined): string {
  return (value ?? '').trim().replace(/[;\r\n]+/g, ' ');
}

function padNumber(value: number | string | undefined, width = 2): string {
  const cleaned = String(value ?? '').replace(/\D+/g, '');
  return cleaned ? cleaned.padStart(width, '0') : '';
}

function createTeamId(name: string, fallback: string): string {
  const letters = cleanField(name)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '')
    .toUpperCase()
    .slice(0, 3);

  return letters || fallback;
}

// Local getters: playedAt is parsed so that they give the match's wall-clock
// day and time (see parseStoredDateTime), which is what DVW readers expect.
function formatDatePart(date: Date): string {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = String(date.getFullYear());
  return `${day}/${month}/${year}`;
}

function formatTimePart(date: Date): string {
  return [
    String(date.getHours()).padStart(2, '0'),
    String(date.getMinutes()).padStart(2, '0'),
    String(date.getSeconds()).padStart(2, '0'),
  ].join('.');
}

function getMatchDateTime(project: MatchProject): { matchDate?: string; matchTime?: string } {
  if (!project.metadata.playedAt) {
    return {};
  }

  const date = parseStoredDateTime(project.metadata.playedAt);
  if (!date) {
    return {};
  }

  return {
    matchDate: formatDatePart(date),
    matchTime: formatTimePart(date),
  };
}

function isRealTimestamp(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= REAL_TIMESTAMP_MINIMUM;
}

function formatScoutTime(timestamp: number | undefined, fallbackSeconds: number): { time: string; usedFallback: boolean } {
  if (isRealTimestamp(timestamp)) {
    return {
      time: formatTimePart(new Date(timestamp)),
      usedFallback: false,
    };
  }

  const seconds = Math.max(0, Math.floor(fallbackSeconds));
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;

  return {
    time: [
      String(hours).padStart(2, '0'),
      String(minutes).padStart(2, '0'),
      String(remainingSeconds).padStart(2, '0'),
    ].join('.'),
    usedFallback: true,
  };
}

function getRelativeVideoTime(timestamp: number | undefined, matchStart: number | undefined, fallbackSeconds: number): number {
  if (isRealTimestamp(timestamp) && isRealTimestamp(matchStart)) {
    return Math.max(0, Math.round((timestamp - matchStart) / 1000));
  }

  return Math.max(0, Math.floor(fallbackSeconds));
}

interface VideoSync {
  syncPoints: readonly VideoSyncPoint[];
  interpolation: VideoSyncInterpolation;
  rallyTimingMode?: VideoRallyTimingMode;
  skillOffsets?: MatchVideoAnalysis['skillOffsets'];
}

/**
 * The match's Video analysis sync points, if any. Each touch's video time is
 * then mapped through them (same math as video playback), so the DVW lines up
 * with the synchronized video, key point by key point.
 */
function getVideoSync(project: MatchProject): VideoSync | null {
  const videoAnalysis = project.videoAnalysis;
  if (!videoAnalysis || videoAnalysis.syncPoints.length === 0) return null;
  return {
    syncPoints: videoAnalysis.syncPoints,
    interpolation: videoAnalysis.syncInterpolation ?? 'step',
    rallyTimingMode: videoAnalysis.rallyTimingMode,
    skillOffsets: videoAnalysis.skillOffsets,
  };
}

/** Video position of a touch: through the sync points when present, else as recorded. */
function createTouchVideoResolver(project: MatchProject, videoSync: VideoSync | null) {
  if (!videoSync) {
    return (touch: BallTouch) => touch.videoTimeSeconds;
  }
  // Same intra-rally timing and sync points as the Video tab.
  const resolve = createTouchVideoSecondsResolver(project.events, {
    syncPoints: [...videoSync.syncPoints],
    syncInterpolation: videoSync.interpolation,
    rallyTimingMode: videoSync.rallyTimingMode,
    skillOffsets: videoSync.skillOffsets,
  });
  return (touch: BallTouch) => resolve(touch) ?? touch.videoTimeSeconds;
}

function createTimedRowFactory(
  project: MatchProject,
  diagnostics: DataVolleyExportDiagnostic[],
  hasSyncedVideoTimes = false,
) {
  const matchStart = project.events.find((event) => isRealTimestamp(event.createdAt))?.createdAt
    ?? (isRealTimestamp(project.createdAt) ? project.createdAt : undefined);
  let fallbackSeconds = 0;
  // When touches were recorded against the video, their positions are the
  // truth; rows without one (points, lineups) reuse the last known position
  // instead of wall-clock time, which would not match the video.
  const hasTouchVideoTimes = hasSyncedVideoTimes || project.events.some((event) => (
    event.type === 'touch_recorded' && typeof event.touch?.videoTimeSeconds === 'number'
  ));
  // A match read from a file keeps the time of day of its rows (its own timestamps are only the
  // moment of the import): those times are written back, and the rows the file leaves without one
  // (rotations, set end) take the last one, as DataVolley does. Nothing is then made up.
  const usesRecordedClock = project.events.some((event) => (
    event.type === 'touch_recorded'
    && event.touch.dataVolleySource !== undefined
    && RECORDED_TIME_PATTERN.test(event.touch.recordedAtTime ?? '')
  ));
  let lastRecordedTime: string | undefined;
  let lastVideoFile = '';
  const resolveTime = (input: TimedRowInput): { time: string; usedFallback: boolean } => {
    if (usesRecordedClock) {
      if (input.stamp?.time && RECORDED_TIME_PATTERN.test(input.stamp.time)) lastRecordedTime = input.stamp.time;
      return { time: lastRecordedTime ?? '', usedFallback: false };
    }
    return formatScoutTime(input.timestamp, fallbackSeconds);
  };
  // The video file number of a file's rows is written back; the rows the app adds take the last one.
  const resolveVideoFile = (input: TimedRowInput): string => {
    if (!usesRecordedClock) return '1';
    if (input.stamp) lastVideoFile = input.stamp.videoFile ?? '';
    return lastVideoFile;
  };
  let lastVideoSeconds: number | undefined;
  const resolveVideoTime = (input: TimedRowInput): number | undefined => {
    // A row of an imported file without sync points goes back with its own video position.
    const stampVideo = input.stamp?.videoTime !== undefined ? Number(input.stamp.videoTime) : undefined;
    if (!hasSyncedVideoTimes && input.videoSeconds === undefined && stampVideo !== undefined && Number.isFinite(stampVideo)) {
      lastVideoSeconds = Math.max(0, Math.round(stampVideo));
      return lastVideoSeconds;
    }
    // Before any video position of the file (the lineup rows), the file has none.
    if (usesRecordedClock && input.videoSeconds === undefined && lastVideoSeconds === undefined) return undefined;
    if (typeof input.videoSeconds === 'number' && Number.isFinite(input.videoSeconds)) {
      lastVideoSeconds = Math.max(0, Math.round(input.videoSeconds));
      return lastVideoSeconds;
    }
    if (hasTouchVideoTimes && lastVideoSeconds !== undefined) {
      return lastVideoSeconds;
    }
    return getRelativeVideoTime(input.timestamp, matchStart, fallbackSeconds);
  };

  return (input: TimedRowInput): DataVolleyScoutRow => {
    fallbackSeconds += 1;
    const formattedTime = resolveTime(input);
    if (formattedTime.usedFallback) {
      diagnostics.push(createDataVolleyExportDiagnostic({
        severity: 'warning',
        code: DATA_VOLLEY_EXPORT_DIAGNOSTIC_CODES.missingTimestamp,
        message: 'DataVolley export used deterministic fallback time because the OVS timestamp is not an absolute match timestamp.',
        touchId: input.touchId,
        eventId: input.eventId,
        setNumber: input.setNumber,
        rallyNumber: input.rallyNumber,
      }));
    }

    if (!input.lineup) {
      diagnostics.push(createDataVolleyExportDiagnostic({
        severity: 'warning',
        code: DATA_VOLLEY_EXPORT_DIAGNOSTIC_CODES.missingLineup,
        message: 'DataVolley export row has no active lineup context; lineup columns were left blank.',
        touchId: input.touchId,
        eventId: input.eventId,
        setNumber: input.setNumber,
        rallyNumber: input.rallyNumber,
      }));
    }

    const { stamp: _stamp, ...rowInput } = input;
    return {
      ...rowInput,
      time: formattedTime.time,
      videoFileNumber: resolveVideoFile(input),
      videoTime: resolveVideoTime(input),
      homeSetterPosition: input.lineup?.homeSetterPosition,
      awaySetterPosition: input.lineup?.awaySetterPosition,
      homeLineup: input.lineup?.home ?? [],
      awayLineup: input.lineup?.away ?? [],
    };
  };
}

function getTeam(project: MatchProject, side: TeamSide): DataVolleyExportTeam {
  const snapshot = getMatchTeamSnapshot(project, side);
  const setsWon = getCompletedSetsWinnerCount(getCompletedSetsFromEvents(project.events))[side];
  const fallback = side === 'home' ? 'HOM' : 'AWY';

  return {
    side,
    teamId: snapshot.code && snapshot.code !== 'TBD' ? snapshot.code : createTeamId(snapshot.name, fallback),
    name: cleanField(snapshot.name) || (side === 'home' ? 'Home Team' : 'Away Team'),
    setsWon,
    headCoach: cleanField(snapshot.staff.headCoach),
    assistantCoach: cleanField(snapshot.staff.assistantCoach),
  };
}

function getPlayerRoleCode(player: MatchRosterPlayer): string {
  if (player.isLibero) return '1';
  return player.role ? ROLE_CODE[player.role] ?? '' : '';
}

function getSpecialRole(player: MatchRosterPlayer): string {
  return [
    player.isCaptain ? 'C' : '',
    player.isLibero ? 'L' : '',
  ].join('');
}

function getSetLineups(project: MatchProject): Array<Extract<MatchEvent, { type: 'set_started' }>> {
  return project.events
    .filter((event): event is Extract<MatchEvent, { type: 'set_started' }> => event.type === 'set_started')
    .sort((left, right) => left.setNumber - right.setNumber || left.createdAt - right.createdAt);
}

function getStartingPositionsByPlayer(project: MatchProject, side: TeamSide): Map<string, Array<string | undefined>> {
  const positions = new Map<string, Array<string | undefined>>();
  getSetLineups(project).forEach((event) => {
    const lineup = side === 'home' ? event.homeLineup : event.awayLineup;
    lineup.slots.forEach((slot) => {
      const current = positions.get(slot.playerId) ?? [];
      current[event.setNumber - 1] = String(slot.courtPosition);
      positions.set(slot.playerId, current);
    });
    lineup.liberoPlayerIds.forEach((playerId) => {
      const current = positions.get(playerId) ?? [];
      current[event.setNumber - 1] = current[event.setNumber - 1] ?? '*';
      positions.set(playerId, current);
    });
  });
  return positions;
}

function getPlayers(project: MatchProject, side: TeamSide): DataVolleyExportPlayer[] {
  const positionsByPlayer = getStartingPositionsByPlayer(project, side);

  return getMatchRoster(project, side)
    .slice()
    .sort((left, right) => left.jerseyNumber - right.jerseyNumber)
    .map((player) => ({
      id: player.id,
      side,
      jerseyNumber: player.jerseyNumber,
      firstName: cleanField(player.firstName),
      lastName: cleanField(player.lastName),
      playerCode: cleanField(player.playerCode) || `${side}-${player.jerseyNumber}`,
      specialRole: getSpecialRole(player),
      roleCode: getPlayerRoleCode(player),
      startingPositions: positionsByPlayer.get(player.id) ?? [],
    }));
}

/**
 * The partial scores DataVolley writes for each set: the score when a team first reaches 8, 16 and
 * 21 points (5, 10 and 12 in a set to 15). Read from the event log with the shared court reading.
 */
function getSetCheckpoints(project: MatchProject): Map<number, Array<{ home: number; away: number } | undefined>> {
  const progress = new Map<number, Array<{ home: number; away: number }>>();
  const court = createCourtOpsReader();
  let setNumber = 0;
  for (const event of project.events) {
    if (event.type === 'set_started') setNumber = event.setNumber;
    if (court.read(event).some((op) => op.kind === 'score') && setNumber > 0) {
      progress.set(setNumber, [...(progress.get(setNumber) ?? []), { ...court.score }]);
    }
  }
  const checkpoints = new Map<number, Array<{ home: number; away: number } | undefined>>();
  progress.forEach((scores, number) => {
    const final = scores.at(-1);
    const marks = final && Math.max(final.home, final.away) >= 25 ? [8, 16, 21] : [5, 10, 12];
    checkpoints.set(number, marks.map((mark) => scores.find((score) => Math.max(score.home, score.away) >= mark)));
  });
  return checkpoints;
}

function getSets(project: MatchProject): DataVolleyExportSet[] {
  const checkpoints = getSetCheckpoints(project);
  const completedSets = getCompletedSetsFromEvents(project.events);
  const setStartedEvents = getSetLineups(project);
  const setStartedByNumber = new Map(setStartedEvents.map((event) => [event.setNumber, event]));
  const completedByNumber = new Map(completedSets.map((set) => [set.setNumber, set]));

  return Array.from({ length: MAX_EXPORTED_SETS }, (_, index) => {
    const setNumber = index + 1;
    const completedSet = completedByNumber.get(setNumber);
    const setStarted = setStartedByNumber.get(setNumber);
    // A set that came with its own duration (an imported file) keeps it; a scouted one uses the video.
    const hasOwnDuration = project.events.some((event) => event.type === 'set_ended' && event.setNumber === setNumber && typeof event.durationMillis === 'number');
    const videoMillis = completedSet && !hasOwnDuration ? getSetVideoDurationMillis(project.events, setNumber) : null;
    const duration = videoMillis !== null
      ? Math.max(0, Math.round(videoMillis / 60000))
      : completedSet && setStarted && isRealTimestamp(completedSet.completedAt) && isRealTimestamp(setStarted.createdAt)
      ? Math.max(0, Math.round((completedSet.completedAt - setStarted.createdAt) / 60000))
      : undefined;

    return {
      setNumber,
      played: Boolean(completedSet || setStarted),
      homeScore: completedSet?.homeScore,
      awayScore: completedSet?.awayScore,
      durationMinutes: duration,
      checkpoints: completedSet ? checkpoints.get(setNumber) : undefined,
    };
  });
}

function getPlayerById(project: MatchProject, side: TeamSide, playerId?: string): MatchRosterPlayer | undefined {
  if (!playerId) return undefined;
  return getMatchRoster(project, side).find((player) => player.id === playerId || player.archivedPlayerId === playerId);
}

function getJerseyNumber(project: MatchProject, side: TeamSide, playerId?: string): number | undefined {
  return getPlayerById(project, side, playerId)?.jerseyNumber;
}

function getLineupState(project: MatchProject, event: Extract<MatchEvent, { type: 'set_started' }>): LineupState {
  // Index 0..5 = court positions 1..6, as in the DataVolley lineup columns.
  const toJerseys = (lineup: StartingLineup, side: TeamSide) =>
    [...lineup.slots]
      .sort((left, right) => left.courtPosition - right.courtPosition)
      .map((slot) => getJerseyNumber(project, side, slot.playerId));
  const getSetterPosition = (lineup: StartingLineup) =>
    lineup.slots.find((slot) => slot.playerId === lineup.setterPlayerId)?.courtPosition;

  return {
    home: toJerseys(event.homeLineup, 'home'),
    away: toJerseys(event.awayLineup, 'away'),
    homeSetterPosition: getSetterPosition(event.homeLineup),
    awaySetterPosition: getSetterPosition(event.awayLineup),
  };
}

/**
 * One rotation of a team: forward is the side-out rotation (the player in 2
 * moves to 1, the setter's position goes 1 → 6 → 5 ...), backward undoes it.
 */
function rotateLineupState(lineup: LineupState | null, side: TeamSide, direction: 'forward' | 'backward'): LineupState | null {
  if (!lineup) {
    return lineup;
  }

  const players = side === 'home' ? lineup.home : lineup.away;
  const shift = direction === 'forward' ? 1 : players.length - 1;
  const rotated = players.map((_, index) => players[(index + shift) % players.length]);
  const setterKey = side === 'home' ? 'homeSetterPosition' : 'awaySetterPosition';
  const setterPosition = lineup[setterKey];
  const nextSetterPosition = setterPosition === undefined
    ? undefined
    : direction === 'forward'
      ? (setterPosition === 1 ? 6 : setterPosition - 1)
      : (setterPosition === 6 ? 1 : setterPosition + 1);

  return {
    ...lineup,
    [side]: rotated,
    [setterKey]: nextSetterPosition,
  };
}

function applyLineupReplacement(lineup: LineupState | null, side: TeamSide, outNumber?: number, inNumber?: number): LineupState | null {
  if (!lineup || !outNumber || !inNumber) {
    return lineup;
  }

  const next: LineupState = {
    ...lineup,
    home: [...lineup.home],
    away: [...lineup.away],
  };
  const target = side === 'home' ? next.home : next.away;
  const index = target.findIndex((number) => number === outNumber);
  if (index >= 0) {
    target[index] = inNumber;
  }
  return next;
}

function createTouchCode(input: {
  project: MatchProject;
  touch: BallTouch;
  diagnostics: DataVolleyExportDiagnostic[];
  synthetic?: boolean;
  syntheticJersey?: string;
}): string {
  const { project, touch, diagnostics } = input;
  const skillCode = SKILL_CODE[touch.skill] ?? '?';
  const marker = TEAM_MARKER[touch.teamSide];
  const player = getPlayerById(project, touch.teamSide, touch.playerId);
  // A serve without a known server (Basic input) is written as player 00:
  // video tools build each rally from its serve row and skip "$$".
  const unknownJersey = touch.skill === 'serve' ? '00' : '$$';
  const jersey = input.syntheticJersey ?? (player?.jerseyNumber ? padNumber(player.jerseyNumber) : unknownJersey);

  if (!input.synthetic && (!touch.playerId || !player?.jerseyNumber)) {
    diagnostics.push(createDataVolleyExportDiagnostic({
      severity: 'warning',
      code: DATA_VOLLEY_EXPORT_DIAGNOSTIC_CODES.missingPlayerJersey,
      message: 'Touch has no matching player jersey; DataVolley row uses unknown player marker.',
      touchId: touch.id,
      setNumber: touch.setNumber,
      rallyNumber: touch.rallyNumber,
    }));
  }

  const evaluation = touch.evaluation ?? '!';
  if (!touch.evaluation) {
    diagnostics.push(createDataVolleyExportDiagnostic({
      severity: 'warning',
      code: DATA_VOLLEY_EXPORT_DIAGNOSTIC_CODES.missingEvaluation,
      message: 'Touch has no evaluation; DataVolley row uses neutral "!" evaluation.',
      touchId: touch.id,
      setNumber: touch.setNumber,
      rallyNumber: touch.rallyNumber,
    }));
  }

  if (!input.synthetic && (touch.source === 'explicit' || touch.touchOrigin === 'live_scouting') && touch.customCode) {
    diagnostics.push(createDataVolleyExportDiagnostic({
      severity: 'info',
      code: DATA_VOLLEY_EXPORT_DIAGNOSTIC_CODES.regeneratedImportedCode,
      message: 'DataVolley export regenerated the action code from OVS fields; original full raw DataVolley action code is not stored on this touch.',
      touchId: touch.id,
      setNumber: touch.setNumber,
      rallyNumber: touch.rallyNumber,
    }));
  }

  // Every field of the code comes from the same builder as the on-screen code, so a touch
  // reads the same in the code list and in the exported file.
  return `${marker}${jersey}${skillCode}${formatDataVolleyCodeTail(getDataVolleyCodeFields(touch), evaluation, { cones: true })}`;
}

function createSyntheticTouch(base: BallTouch, input: {
  teamSide: TeamSide;
  skill: BallTouch['skill'];
  evaluation: BallTouch['evaluation'];
  sequenceOffset: number;
}): BallTouch {
  return {
    ...base,
    id: `${base.id}-synthetic-${input.skill}-${input.sequenceOffset}`,
    teamSide: input.teamSide,
    playerId: undefined,
    skill: input.skill,
    evaluation: input.evaluation,
    sequenceNumber: base.sequenceNumber + input.sequenceOffset,
    source: 'inferred',
    touchOrigin: 'implicit_inference',
  };
}

function getOppositeTeamSide(side: TeamSide): TeamSide {
  return side === 'home' ? 'away' : 'home';
}

function hasExplicitServeBefore(touches: readonly BallTouch[], index: number): boolean {
  for (let touchIndex = index - 1; touchIndex >= 0; touchIndex -= 1) {
    const touch = touches[touchIndex];
    if (touch.skill === 'serve') return true;
    if (touch.skill === 'receive') return false;
  }
  return false;
}

function hasExplicitNextBlock(touches: readonly BallTouch[], index: number, teamSide: TeamSide): boolean {
  const next = touches[index + 1];
  return Boolean(next && next.skill === 'block' && next.teamSide === teamSide);
}

function materializeComposedTouches(recorded: readonly BallTouch[]): BallTouch[] {
  const rows: BallTouch[] = [];
  // A rally read from a file is written back as the file had it: the touches the importer added
  // itself (an inferred block, for instance) are left out, and none is made up below.
  const fromFile = recorded.some((touch) => touch.dataVolleySource !== undefined);
  const touches = fromFile
    ? recorded.filter((touch) => touch.dataVolleySource !== undefined || touch.source !== 'inferred')
    : recorded;

  touches.forEach((touch, index) => {
    if (touch.dataVolleySource) {
      rows.push(touch);
      return;
    }
    if (touch.skill === 'receive' && touch.evaluation && !hasExplicitServeBefore(touches, index)) {
      const serveEvaluation = RECEIVE_TO_SERVE_EVALUATION[touch.evaluation];
      if (serveEvaluation) {
        rows.push(createSyntheticTouch(touch, {
          teamSide: getOppositeTeamSide(touch.teamSide),
          skill: 'serve',
          evaluation: serveEvaluation as BallTouch['evaluation'],
          sequenceOffset: -0.2,
        }));
      }
    }

    rows.push(touch);

    if (
      touch.skill === 'attack'
      && touch.evaluation
      && ATTACK_TO_BLOCK_EVALUATION[touch.evaluation]
      && !hasExplicitNextBlock(touches, index, getOppositeTeamSide(touch.teamSide))
    ) {
      rows.push(createSyntheticTouch(touch, {
        teamSide: getOppositeTeamSide(touch.teamSide),
        skill: 'block',
        evaluation: ATTACK_TO_BLOCK_EVALUATION[touch.evaluation] as BallTouch['evaluation'],
        sequenceOffset: 0.2,
      }));
    }
  });

  return rows;
}

function getRallyTouches(events: readonly MatchEvent[], setNumber: number, rallyNumber: number): BallTouch[] {
  return events
    .filter((event): event is Extract<MatchEvent, { type: 'touch_recorded' }> => (
      event.type === 'touch_recorded'
      && event.touch.setNumber === setNumber
      && event.touch.rallyNumber === rallyNumber
    ))
    .map((event) => event.touch)
    .sort((left, right) => left.sequenceNumber - right.sequenceNumber || left.createdAt - right.createdAt);
}

function createScoutRows(project: MatchProject, diagnostics: DataVolleyExportDiagnostic[]): DataVolleyScoutRow[] {
  const rows: DataVolleyScoutRow[] = [];
  const videoSync = getVideoSync(project);
  const createTimedRow = createTimedRowFactory(project, diagnostics, videoSync !== null);
  const resolveTouchVideoSeconds = createTouchVideoResolver(project, videoSync);
  let currentSetNumber = 1;
  let currentLineup: LineupState | null = null;
  // Score, serve and rotations follow the shared reading of the events (domain/events/court-ops).
  const court = createCourtOpsReader();
  const emittedRallies = new Set<string>();

  const pushScoreRow = (
    teamSide: TeamSide,
    event: { createdAt: number; setNumber: number; id: string; rallyNumber?: number; videoTimeSeconds?: number; dataVolleyRow?: DataVolleyRowStamp },
  ) => {
    rows.push(createTimedRow({
      code: `${TEAM_MARKER[teamSide]}p${padNumber(court.score.home)}:${padNumber(court.score.away)}`,
      timestamp: event.createdAt,
      stamp: event.dataVolleyRow,
      // Recorded against the open video: where the rally ends (sync points,
      // when present, place the touches and the point follows them).
      videoSeconds: videoSync ? undefined : event.videoTimeSeconds,
      setNumber: event.setNumber,
      eventId: event.id,
      rallyNumber: event.rallyNumber,
      lineup: currentLineup,
    }));
  };

  // DataVolley writes the new setter position ("*z4") right after a rotation.
  const rotate = (
    teamSide: TeamSide,
    direction: 'forward' | 'backward',
    event: { createdAt: number; setNumber: number; id: string; rallyNumber?: number; dataVolleyRotationRow?: DataVolleyRowStamp },
  ) => {
    currentLineup = rotateLineupState(currentLineup, teamSide, direction);
    const setterPosition = teamSide === 'home' ? currentLineup?.homeSetterPosition : currentLineup?.awaySetterPosition;
    if (setterPosition === undefined) {
      return;
    }
    rows.push(createTimedRow({
      code: `${TEAM_MARKER[teamSide]}z${setterPosition}`,
      timestamp: event.createdAt,
      stamp: event.dataVolleyRotationRow,
      setNumber: event.setNumber,
      eventId: event.id,
      rallyNumber: event.rallyNumber,
      lineup: currentLineup,
    }));
  };

  // The set-ending point does not rotate: the next set starts from its own lineup.
  const endsSet = (index: number) => (
    project.events.slice(index + 1).find((next) => next.type !== 'rally_ended')?.type === 'set_ended'
  );

  project.events.forEach((event, index) => {
    if (event.type === 'match_created' || event.type === 'rally_started' || event.type === 'rally_ended') {
      return;
    }

    if (event.type === 'set_started') {
      currentSetNumber = event.setNumber;
      currentLineup = getLineupState(project, event);
      court.read(event);
      // "P" declares the setter of the set (the same code a setter change writes): the player
      // in the setter's position, else the captain or the first player of the lineup.
      const setterOrFallback = (side: TeamSide) => {
        const players = side === 'home' ? currentLineup?.home : currentLineup?.away;
        const setterPosition = side === 'home' ? currentLineup?.homeSetterPosition : currentLineup?.awaySetterPosition;
        return (setterPosition ? players?.[setterPosition - 1] : undefined)
          ?? getMatchRoster(project, side).find((player) => player.isCaptain)?.jerseyNumber
          ?? players?.find((jersey): jersey is number => typeof jersey === 'number');
      };
      rows.push(createTimedRow({
        code: `*P${padNumber(setterOrFallback('home'))}>LUp`,
        timestamp: event.createdAt,
        setNumber: event.setNumber,
        eventId: event.id,
        lineup: currentLineup,
      }));
      rows.push(createTimedRow({
        code: `*z${currentLineup.homeSetterPosition ?? 5}>LUp`,
        timestamp: event.createdAt,
        setNumber: event.setNumber,
        eventId: event.id,
        lineup: currentLineup,
      }));
      rows.push(createTimedRow({
        code: `aP${padNumber(setterOrFallback('away'))}>LUp`,
        timestamp: event.createdAt,
        setNumber: event.setNumber,
        eventId: event.id,
        lineup: currentLineup,
      }));
      rows.push(createTimedRow({
        code: `az${currentLineup.awaySetterPosition ?? 5}>LUp`,
        timestamp: event.createdAt,
        setNumber: event.setNumber,
        eventId: event.id,
        lineup: currentLineup,
      }));
      return;
    }

    if (event.type === 'touch_recorded') {
      const rallyKey = `${event.touch.setNumber}:${event.touch.rallyNumber}`;
      if (emittedRallies.has(rallyKey)) {
        return;
      }
      emittedRallies.add(rallyKey);
      const rallyTouches = materializeComposedTouches(getRallyTouches(project.events, event.touch.setNumber, event.touch.rallyNumber));
      rallyTouches.forEach((touch) => {
        rows.push(createTimedRow({
          code: createTouchCode({
            project,
            touch,
            diagnostics,
            synthetic: touch.id.includes('-synthetic-'),
          }),
          // The scout row columns of an imported touch are written back as read.
          pointPhase: touch.dataVolleySource ? touch.dataVolleySource.pointPhase : touch.skill === 'serve' ? 's' : undefined,
          attackPhase: touch.dataVolleySource?.attackPhase,
          startCoordinate: touch.dataVolleySource?.startCoordinate,
          midCoordinate: touch.dataVolleySource?.midCoordinate,
          endCoordinate: touch.dataVolleySource?.endCoordinate,
          stamp: touch.dataVolleySource
            ? { time: touch.recordedAtTime, videoFile: touch.dataVolleySource.videoFileNumber }
            : undefined,
          timestamp: touch.createdAt,
          videoSeconds: resolveTouchVideoSeconds(touch),
          setNumber: touch.setNumber,
          touchId: touch.id,
          rallyNumber: touch.rallyNumber,
          lineup: currentLineup,
        }));
      });
      return;
    }

    if (event.type === 'point_awarded' || event.type === 'red_card_point' || event.type === 'manual_correction') {
      // A point writes its score row, then the rotation it causes ("*z4"). A manual correction
      // writes the score or the rotation it changes; a new serving team has no DataVolley row:
      // the next serve code says who serves.
      // Green codes of an imported rally (a team point or error without a player) go before its point.
      if (event.type === 'point_awarded') {
        for (const green of event.dataVolleyGreenCodes ?? []) {
          rows.push(createTimedRow({
            code: green.code,
            pointPhase: green.pointPhase,
            timestamp: event.createdAt,
            stamp: green,
            setNumber: event.setNumber,
            eventId: event.id,
            rallyNumber: event.rallyNumber,
            lineup: currentLineup,
          }));
        }
      }
      const holdRotation = event.type !== 'manual_correction' && endsSet(index);
      for (const op of court.read(event, { skipRotation: holdRotation })) {
        if (op.kind === 'score') pushScoreRow(op.teamSide, event);
        else if (op.kind === 'rotate') rotate(op.teamSide, op.direction, event);
      }
      return;
    }

    if (event.type === 'substitution_made') {
      const playerOutNumber = getJerseyNumber(project, event.teamSide, event.playerOutId);
      const playerInNumber = getJerseyNumber(project, event.teamSide, event.playerInId);
      if (!playerOutNumber || !playerInNumber) {
        diagnostics.push(createDataVolleyExportDiagnostic({
          severity: 'warning',
          code: DATA_VOLLEY_EXPORT_DIAGNOSTIC_CODES.missingPlayerJersey,
          message: 'Substitution references a player without a jersey; substitution row was not exported.',
          eventId: event.id,
          setNumber: event.setNumber,
          rallyNumber: event.rallyNumber,
        }));
        return;
      }
      currentLineup = applyLineupReplacement(currentLineup, event.teamSide, playerOutNumber, playerInNumber);
      rows.push(createTimedRow({
        code: `${TEAM_MARKER[event.teamSide]}c${padNumber(playerOutNumber)}:${padNumber(playerInNumber)}`,
        timestamp: event.createdAt,
        stamp: event.dataVolleyRow,
        setNumber: event.setNumber,
        eventId: event.id,
        rallyNumber: event.rallyNumber,
        lineup: currentLineup,
      }));
      return;
    }

    if (event.type === 'setter_assigned') {
      const setterNumber = getJerseyNumber(project, event.teamSide, event.setterPlayerId);
      const players = event.teamSide === 'home' ? currentLineup?.home : currentLineup?.away;
      const index = setterNumber === undefined ? -1 : players?.indexOf(setterNumber) ?? -1;
      if (!currentLineup || setterNumber === undefined || index < 0) {
        return;
      }
      currentLineup = {
        ...currentLineup,
        [event.teamSide === 'home' ? 'homeSetterPosition' : 'awaySetterPosition']: index + 1,
      };
      rows.push(createTimedRow({
        code: `${TEAM_MARKER[event.teamSide]}P${setterNumber}`,
        timestamp: event.createdAt,
        setNumber: event.setNumber,
        eventId: event.id,
        lineup: currentLineup,
      }));
      rows.push(createTimedRow({
        code: `${TEAM_MARKER[event.teamSide]}z${index + 1}`,
        timestamp: event.createdAt,
        setNumber: event.setNumber,
        eventId: event.id,
        lineup: currentLineup,
      }));
      return;
    }

    if (event.type === 'libero_replacement_made') {
      // DataVolley does not record libero exchanges: the libero is never in
      // the lineup columns and their touches simply carry their jersey.
      return;
    }

    if (event.type === 'timeout_called') {
      rows.push(createTimedRow({
        code: `${TEAM_MARKER[event.teamSide]}T`,
        timestamp: event.createdAt,
        stamp: event.dataVolleyRow,
        setNumber: event.setNumber,
        eventId: event.id,
        rallyNumber: event.rallyNumber,
        lineup: currentLineup,
      }));
      return;
    }

    if (event.type === 'set_ended') {
      rows.push(createTimedRow({
        code: `**${event.setNumber}set`,
        timestamp: event.createdAt,
        stamp: event.dataVolleyRow,
        setNumber: event.setNumber,
        eventId: event.id,
        lineup: currentLineup,
      }));
      currentSetNumber = event.setNumber + 1;
      return;
    }

    diagnostics.push(createDataVolleyExportDiagnostic({
      severity: 'warning',
      code: DATA_VOLLEY_EXPORT_DIAGNOSTIC_CODES.unsupportedEvent,
      message: `Event type "${event.type}" is not represented in DataVolley export v1.`,
      eventId: event.id,
      setNumber: 'setNumber' in event ? event.setNumber : currentSetNumber,
      rallyNumber: 'rallyNumber' in event ? event.rallyNumber : undefined,
    }));
  });

  return rows;
}

export function extractOvsMatchForDataVolley(project: MatchProject): {
  model: DataVolleyExportModel;
  diagnostics: DataVolleyExportDiagnostic[];
} {
  const diagnostics: DataVolleyExportDiagnostic[] = [];
  const generatedAt = Date.now();
  const matchDateTime = getMatchDateTime(project);
  const teams = {
    home: getTeam(project, 'home'),
    away: getTeam(project, 'away'),
  };
  const players = {
    home: getPlayers(project, 'home'),
    away: getPlayers(project, 'away'),
  };

  return {
    model: {
      projectId: project.metadata.id,
      metadata: project.metadata,
      generatedAt,
      matchDate: matchDateTime.matchDate,
      matchTime: matchDateTime.matchTime,
      teams,
      players,
      sets: getSets(project),
      scoutRows: createScoutRows(project, diagnostics),
      codeTables: getMatchCodeTables(project),
    },
    diagnostics,
  };
}
