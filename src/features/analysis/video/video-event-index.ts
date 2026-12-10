import type { SkillEvaluation, SkillType, TeamSide } from '@src/domain/common/enums';
import type { MatchEvent } from '@src/domain/events/types';
import type { StartingLineup } from '@src/domain/lineup/types';
import type { PlayerRoleLookup } from '@src/domain/lineup/setter-after-substitution';
// Value import: relative on purpose (these tests run under ts-node, which cannot resolve @src/)
import { resolveSetterAfterSubstitution } from '../../../domain/lineup/setter-after-substitution';
import { createCourtOpsReader } from '../../../domain/events/court-ops';
import type { BallTouch } from '@src/domain/touch/types';
import type { SetterDistributionServeType } from '@src/domain/opponent-report/types';
// Value import: relative on purpose (these tests run under ts-node, which cannot resolve @src/)
import { receptionZone, serveTargetZone, serveTypeGroup } from '../../analytics/serve-attributes';
import type { MatchVideoAnalysis, VideoRallyTimingMode, VideoSyncInterpolation, VideoSyncPoint } from '@src/domain/video/types';
import {
  computeVideoSeconds,
  getTouchEventClockSeconds,
  resolveEventClockDomain,
  resolveSyncPointClocks,
  type EventClockDomain,
} from './video-sync';

/**
 * Rally phase from the perspective of the team performing the touch:
 * - `breakpoint`: the team is serving (a won rally is a break point);
 * - `sideout`: the team is receiving (a won rally is a side out / "point" phase).
 */
export type VideoRallyPhase = 'breakpoint' | 'sideout';

export interface VideoEventEntry {
  touchId: string;
  eventId: string;
  setNumber: number;
  rallyNumber: number;
  /** Score before the rally point is assigned. */
  homeScore: number;
  awayScore: number;
  teamSide: TeamSide;
  playerId?: string;
  skill: SkillType;
  evaluation?: SkillEvaluation;
  servingTeam: TeamSide | null;
  phase: VideoRallyPhase | null;
  homeSetterPosition?: number;
  awaySetterPosition?: number;
  /** Setter position of the team performing the touch. */
  setterPosition?: number;
  rallyWinner?: TeamSide;
  /**
   * DataVolley serve start zone (1, 9, 6, 7 or 5) of the rally's serve, shared by every touch of
   * the rally; missing when the serve has no start zone.
   */
  serveStartZone?: string;
  /** Serve type group of the rally's serve (jump_spin, jump_float, float, other). */
  serveType?: SetterDistributionServeType;
  /** DataVolley zone (1-9) the rally's serve went to: where it was received. */
  serveTargetZone?: string;
  /** Players on court (P1..P6) of each team when the touch happened. */
  homeOnCourt?: string[];
  awayOnCourt?: string[];
  /** The player who received the rally's serve. */
  receiverPlayerId?: string;
  eventClockSeconds: number | null;
  /**
   * The action this one is timed from: a reception from its serve, a block or
   * dig from the attack before it. A correction on that action applies here
   * too, unless this one has its own.
   */
  linkedTouchId?: string;
  touch: BallTouch;
}

export interface VideoEventIndex {
  entries: VideoEventEntry[];
  clockDomain: EventClockDomain;
  /** The intra-rally timing actually applied (the requested one, or the automatic choice). */
  rallyTimingMode: VideoRallyTimingMode;
  /**
   * False when the recorded clocks do not follow the pace of play: the match
   * was scouted from a video with pauses and rewinds, or typed after the fact.
   */
  clockFollowsPlay: boolean;
  /** First serve of the match, the suggested calibration anchor. */
  firstServeEntry: VideoEventEntry | null;
  setNumbers: number[];
}

type RotationState = {
  /** Player ids ordered by court position P1..P6. */
  order: string[];
  setterPlayerId?: string;
};

function createRotationState(lineup: StartingLineup | undefined): RotationState {
  if (!lineup) return { order: [] };
  const order = [...lineup.slots]
    .sort((left, right) => left.courtPosition - right.courtPosition)
    .map((slot) => slot.playerId);
  return { order, setterPlayerId: lineup.setterPlayerId };
}

function rotate(state: RotationState, direction: 'forward' | 'backward'): void {
  if (state.order.length < 6) return;
  if (direction === 'forward') state.order.push(state.order.shift() as string);
  else state.order.unshift(state.order.pop() as string);
}

function getSetterPosition(state: RotationState): number | undefined {
  if (!state.setterPlayerId) return undefined;
  const index = state.order.indexOf(state.setterPlayerId);
  return index >= 0 ? index + 1 : undefined;
}

function replacePlayer(state: RotationState, playerOutId: string, playerInId: string, roleOf?: PlayerRoleLookup): void {
  const index = state.order.indexOf(playerOutId);
  if (index >= 0) {
    state.order[index] = playerInId;
  }
  // The setter follows the substitution, as in the live replay (see resolveSetterAfterSubstitution).
  state.setterPlayerId = resolveSetterAfterSubstitution({
    lineup: {
      setterPlayerId: state.setterPlayerId,
      slots: state.order.map((playerId, slotIndex) => ({ courtPosition: (slotIndex + 1) as 1, playerId })),
    },
    playerOutId,
    playerInId,
    roleOf,
  });
}

/**
 * Apply DataVolley Smart Time rules within a completed rally.
 *
 * Smart Time compensates for operator input lag in live scouting sessions.
 * It applies only to touches that carry no DV-provided timestamp
 * (no `recordedAtTime` and no `videoTimeSeconds`), so imported DVW files -
 * where DV itself has already applied Smart Time - are left untouched.
 *
 * Rules (matching DataVolley §6 Smart Time):
 *   • Receive  → serve's event clock
 *   • Set      → nearest following attack's event clock − 1 s
 *   • Block/Dig → same attack's event clock
 */
function applySmartTime(rallyEntries: VideoEventEntry[]): void {
  const qualifies = (entry: VideoEventEntry): boolean =>
    entry.touch.recordedAtTime === undefined
    && entry.touch.videoTimeSeconds === undefined
    && entry.eventClockSeconds !== null;

  if (!rallyEntries.some(qualifies)) return;

  const sorted = [...rallyEntries].sort((a, b) => a.touch.sequenceNumber - b.touch.sequenceNumber);

  // Serve group: every receive after the serve inherits the serve's timecode.
  const serveEntry = sorted.find((e) => e.skill === 'serve' && qualifies(e));
  if (serveEntry !== undefined) {
    const serveT = serveEntry.eventClockSeconds as number;
    for (const entry of sorted) {
      if (entry.skill === 'receive' && qualifies(entry)) {
        entry.eventClockSeconds = serveT;
      }
    }
  }

  // Attack cycles: for each qualifying attack, fix the preceding set and the
  // following block/dig touches to the attack's timecode (set gets attack − 1 s).
  for (let i = 0; i < sorted.length; i++) {
    const attackEntry = sorted[i];
    if (attackEntry.skill !== 'attack' || !qualifies(attackEntry)) continue;
    const attackT = attackEntry.eventClockSeconds as number;

    // The nearest set before this attack (stop scanning at the previous attack).
    for (let j = i - 1; j >= 0; j--) {
      if (sorted[j].skill === 'attack') break;
      if (sorted[j].skill === 'set' && qualifies(sorted[j])) {
        sorted[j].eventClockSeconds = Math.max(0, attackT - 1);
        break;
      }
    }

    // Block/dig immediately after this attack (stop at the next attack).
    for (let j = i + 1; j < sorted.length; j++) {
      if (sorted[j].skill === 'attack') break;
      if ((sorted[j].skill === 'block' || sorted[j].skill === 'dig') && qualifies(sorted[j])) {
        sorted[j].eventClockSeconds = attackT;
      }
    }
  }
}

const SECONDS_PER_DAY = 24 * 60 * 60;

/** Typical attack-to-counter-attack time (dig, set, attack) when the recorded gaps cannot be trusted. */
const DEFAULT_COUNTER_ATTACK_STEP_SECONDS = 3.5;

/** Rallies needed before judging whether the recorded clocks follow the pace of play. */
const CLOCK_CHECK_MINIMUM_RALLIES = 5;
const CLOCK_CHECK_OFF_PACE_SHARE = 0.3;

/**
 * Whether the recorded clocks follow the pace of play. A match scouted from a
 * video (pauses, rewinds) or typed after the fact has rallies that last far
 * too long, or no time at all, for the touches they hold; the gaps between
 * touches then say nothing about where the action is in the video.
 */
export function recordedClockFollowsPlay(touches: readonly BallTouch[], domain: EventClockDomain): boolean {
  if (domain !== 'time-of-day') return true;
  const rallies = new Map<string, BallTouch[]>();
  touches.forEach((touch) => {
    const key = `${touch.setNumber}:${touch.rallyNumber}`;
    const rally = rallies.get(key);
    if (rally) rally.push(touch);
    else rallies.set(key, [touch]);
  });
  let checked = 0;
  let offPace = 0;
  rallies.forEach((rally) => {
    const clocks = [...rally]
      .sort((left, right) => left.sequenceNumber - right.sequenceNumber)
      .map((touch) => getTouchEventClockSeconds(touch, domain))
      .filter((clock): clock is number => clock !== null);
    if (clocks.length < 3) return;
    let duration = clocks[clocks.length - 1] - clocks[0];
    if (duration < -SECONDS_PER_DAY / 2) duration += SECONDS_PER_DAY;
    checked += 1;
    const tooLong = duration > clocks.length * 3 + 10;
    const tooShort = duration < 0 || (clocks.length >= 4 && duration < 2);
    if (tooLong || tooShort) offPace += 1;
  });
  return checked < CLOCK_CHECK_MINIMUM_RALLIES || offPace / checked < CLOCK_CHECK_OFF_PACE_SHARE;
}

/**
 * Option B: realistic intra-rally timing anchored to the rally's serve (`T0`).
 * Never overrides native DVW `videoTimeSeconds`. With `trustRecordedGaps`
 * false, counter-attacks follow a fixed cadence instead of the recorded gaps.
 */
function applyRealisticRallyTiming(rallyEntries: VideoEventEntry[], trustRecordedGaps: boolean): void {
  const qualifies = (entry: VideoEventEntry): boolean =>
    entry.touch.videoTimeSeconds === undefined && entry.eventClockSeconds !== null;

  if (!rallyEntries.some(qualifies)) return;

  const sorted = [...rallyEntries].sort((a, b) => a.touch.sequenceNumber - b.touch.sequenceNumber);
  const originalClock = new Map<VideoEventEntry, number>();
  for (const entry of sorted) {
    if (qualifies(entry)) {
      originalClock.set(entry, entry.eventClockSeconds as number);
    }
  }

  const serveEntry = sorted.find((e) => e.skill === 'serve' && qualifies(e));
  const firstQualifying = sorted.find(qualifies);
  if (!firstQualifying) return;
  const baseT = (serveEntry ?? firstQualifying).eventClockSeconds as number;

  if (serveEntry) {
    serveEntry.eventClockSeconds = baseT;
    for (const entry of sorted) {
      if (entry.skill === 'receive' && qualifies(entry)) {
        entry.eventClockSeconds = baseT + 1;
      }
    }
  }

  const assigned = new Set<VideoEventEntry>();
  if (serveEntry) assigned.add(serveEntry);
  for (const entry of sorted) {
    if (entry.skill === 'receive' && qualifies(entry)) assigned.add(entry);
  }

  let prevAttackOrig: number | null = null;
  let prevAttackT: number | null = null;
  const hasServeOrReceive = Boolean(serveEntry || sorted.some((e) => e.skill === 'receive' && qualifies(e)));

  for (let i = 0; i < sorted.length; i++) {
    const attackEntry = sorted[i];
    if (attackEntry.skill !== 'attack' || !qualifies(attackEntry)) continue;

    const origT = originalClock.get(attackEntry) as number;
    let attackT: number;
    if (prevAttackT === null) {
      attackT = hasServeOrReceive ? baseT + 3 : baseT + 1;
    } else if (!trustRecordedGaps) {
      attackT = prevAttackT + DEFAULT_COUNTER_ATTACK_STEP_SECONDS;
    } else {
      let rawDelta = origT - (prevAttackOrig as number);
      if (rawDelta < -SECONDS_PER_DAY / 2) rawDelta += SECONDS_PER_DAY;
      const step = Number.isFinite(rawDelta) && rawDelta >= 0 ? Math.min(5, Math.max(2, rawDelta)) : 3;
      attackT = prevAttackT + step;
    }

    attackEntry.eventClockSeconds = attackT;
    assigned.add(attackEntry);
    prevAttackOrig = origT;
    prevAttackT = attackT;

    // Preceding set -> attack - 1 s (never earlier than baseT).
    for (let j = i - 1; j >= 0; j--) {
      const candidate = sorted[j];
      if (candidate.skill === 'attack' || candidate.skill === 'serve' || candidate.skill === 'receive') break;
      if (candidate.skill === 'set' && qualifies(candidate)) {
        candidate.eventClockSeconds = Math.max(baseT, attackT - 1);
        assigned.add(candidate);
        break;
      }
    }

    // Following block/dig -> same second as the attack.
    for (let j = i + 1; j < sorted.length; j++) {
      const candidate = sorted[j];
      if (candidate.skill === 'attack') break;
      if ((candidate.skill === 'block' || candidate.skill === 'dig') && qualifies(candidate)) {
        candidate.eventClockSeconds = attackT;
        assigned.add(candidate);
      }
    }
  }

  // Ensure any remaining ungrouped touches (e.g. freeball, cover, trailing set) stay monotonic.
  // They never run past the next touch that already has its place.
  const timed = sorted.filter(qualifies);
  let cursor = baseT;
  timed.forEach((entry, index) => {
    if (assigned.has(entry)) {
      cursor = Math.max(cursor, entry.eventClockSeconds as number);
      return;
    }
    const nextAssigned = timed.slice(index + 1).find((candidate) => assigned.has(candidate));
    const ceiling = nextAssigned ? (nextAssigned.eventClockSeconds as number) : Number.POSITIVE_INFINITY;
    cursor = Math.max(cursor, Math.min(cursor + 1, ceiling));
    entry.eventClockSeconds = cursor;
  });
}

/** The five DataVolley serve start zones (manual 13.2). */
export const VIDEO_SERVE_START_ZONES = ['1', '9', '6', '7', '5'] as const;

function toServeStartZone(code: string | undefined): string | undefined {
  const digit = code?.trim().charAt(0);
  return digit && (VIDEO_SERVE_START_ZONES as readonly string[]).includes(digit) ? digit : undefined;
}

/**
 * Where the rally's serve started: from the serve itself, or - for files that only carry it on
 * the reception (DataVolley writes the serve origin there) - from the first reception.
 */
export function getRallyServeStartZone(rallyEntries: readonly VideoEventEntry[]): string | undefined {
  const sorted = [...rallyEntries].sort((a, b) => a.touch.sequenceNumber - b.touch.sequenceNumber);
  const serve = sorted.find((entry) => entry.skill === 'serve');
  const fromServe = serve && (toServeStartZone(serve.touch.startZoneCode) ?? toServeStartZone(serve.touch.advancedDetails?.serve?.startZone));
  if (fromServe) return fromServe;
  return toServeStartZone(sorted.find((entry) => entry.skill === 'receive')?.touch.startZoneCode);
}

/**
 * What the rally's serve says about itself, shared by every touch of the rally so the video
 * filters keep whole rallies: where it started, how it was served, where it went and who received.
 */
export function getRallyServeContext(rallyEntries: readonly VideoEventEntry[]): {
  serveStartZone?: string;
  serveType?: SetterDistributionServeType;
  serveTargetZone?: string;
  receiverPlayerId?: string;
} {
  const sorted = [...rallyEntries].sort((a, b) => a.touch.sequenceNumber - b.touch.sequenceNumber);
  const serve = sorted.find((entry) => entry.skill === 'serve')?.touch;
  const receive = sorted.find((entry) => entry.skill === 'receive')?.touch;
  const serveLike = serve ?? receive;
  return {
    serveStartZone: getRallyServeStartZone(rallyEntries),
    serveType: serveLike ? serveTypeGroup(serveLike, receive) : undefined,
    serveTargetZone: (serve ? serveTargetZone(serve, receive) : receive ? receptionZone(receive, undefined) : null) ?? undefined,
    receiverPlayerId: receive?.playerId,
  };
}

/** Receptions follow their serve, blocks and digs the attack before them. */
function linkRallyEntries(rallyEntries: VideoEventEntry[]): void {
  const sorted = [...rallyEntries].sort((a, b) => a.touch.sequenceNumber - b.touch.sequenceNumber);
  let serve: VideoEventEntry | undefined;
  let attack: VideoEventEntry | undefined;
  for (const entry of sorted) {
    if (entry.skill === 'serve') serve = entry;
    else if (entry.skill === 'attack') attack = entry;
    else if (entry.skill === 'receive' && serve) entry.linkedTouchId = serve.touchId;
    else if ((entry.skill === 'block' || entry.skill === 'dig') && attack) entry.linkedTouchId = attack.touchId;
    if (entry.skill === 'set' || entry.skill === 'freeball') attack = undefined;
  }
}

export interface BuildVideoEventIndexOptions {
  /** Roster roles by player id: lets a setter be told from a stand-in after a substitution. */
  roleOf?: PlayerRoleLookup;
  /**
   * Missing: 'realistic' when the recorded clocks do not follow the pace of
   * play (see `recordedClockFollowsPlay`), otherwise 'recorded'.
   */
  rallyTimingMode?: VideoRallyTimingMode;
}

function collectTouches(events: readonly MatchEvent[]): BallTouch[] {
  const touches: BallTouch[] = [];
  events.forEach((event) => {
    if (event.type === 'touch_recorded') {
      touches.push(event.touch);
    }
  });
  return touches;
}

/**
 * Walk the project event log and build a flat, video-oriented list of touches
 * enriched with rally context (score, serving team, phase, setter positions).
 */
export function buildVideoEventIndex(
  events: readonly MatchEvent[],
  options?: BuildVideoEventIndexOptions,
): VideoEventIndex {
  const allTouches = collectTouches(events);
  const clockDomain = resolveEventClockDomain(allTouches);
  const clockFollowsPlay = recordedClockFollowsPlay(allTouches, clockDomain);
  const rallyTimingMode = options?.rallyTimingMode ?? (clockFollowsPlay ? 'recorded' : 'realistic');
  const applyRallyTiming = (rally: VideoEventEntry[]) => {
    if (rallyTimingMode === 'realistic') {
      applyRealisticRallyTiming(rally, clockFollowsPlay);
    } else {
      applySmartTime(rally);
    }
  };
  const entries: VideoEventEntry[] = [];
  const setNumbers = new Set<number>();

  // Score, serve and rotations follow the shared reading of the events (domain/events/court-ops):
  // red-card points, points without rotation and manual corrections count here as in the match report.
  const court = createCourtOpsReader();
  let rotations: Record<TeamSide, RotationState> = {
    home: { order: [] },
    away: { order: [] },
  };
  let currentRallyEntries: VideoEventEntry[] = [];
  const applyToCourt = (event: MatchEvent) => {
    for (const op of court.read(event)) {
      switch (op.kind) {
        case 'set_start':
          rotations = {
            home: createRotationState(op.event.homeLineup),
            away: createRotationState(op.event.awayLineup),
          };
          break;
        case 'rotate':
          rotate(rotations[op.teamSide], op.direction);
          break;
        case 'substitution':
          replacePlayer(rotations[op.event.teamSide], op.event.playerOutId, op.event.playerInId, options?.roleOf);
          break;
        case 'libero': {
          // A libero swap never changes the setter: swap the court slot only.
          const rotation = rotations[op.event.teamSide];
          const slot = rotation.order.indexOf(op.event.playerOutId);
          if (slot >= 0) rotation.order[slot] = op.event.playerInId;
          break;
        }
        case 'setter':
          rotations[op.event.teamSide].setterPlayerId = op.event.setterPlayerId;
          break;
        default:
          break;
      }
    }
  };

  events.forEach((event) => {
    switch (event.type) {
      case 'set_started': {
        applyToCourt(event);
        setNumbers.add(event.setNumber);
        currentRallyEntries = [];
        break;
      }
      case 'touch_recorded': {
        const touch = event.touch;
        const servingTeam = court.servingTeam;
        const homeSetterPosition = touch.homeSetterPosition ?? getSetterPosition(rotations.home);
        const awaySetterPosition = touch.awaySetterPosition ?? getSetterPosition(rotations.away);
        const entry: VideoEventEntry = {
          touchId: touch.id,
          eventId: event.id,
          setNumber: touch.setNumber,
          rallyNumber: touch.rallyNumber,
          homeScore: court.score.home,
          awayScore: court.score.away,
          teamSide: touch.teamSide,
          playerId: touch.playerId,
          skill: touch.skill,
          evaluation: touch.evaluation,
          servingTeam,
          phase: servingTeam ? (touch.teamSide === servingTeam ? 'breakpoint' : 'sideout') : null,
          homeSetterPosition,
          awaySetterPosition,
          setterPosition: touch.teamSide === 'home' ? homeSetterPosition : awaySetterPosition,
          homeOnCourt: rotations.home.order.length > 0 ? [...rotations.home.order] : undefined,
          awayOnCourt: rotations.away.order.length > 0 ? [...rotations.away.order] : undefined,
          eventClockSeconds: getTouchEventClockSeconds(touch, clockDomain),
          touch,
        };
        setNumbers.add(touch.setNumber);
        entries.push(entry);
        currentRallyEntries.push(entry);
        break;
      }
      case 'point_awarded': {
        const serveContext = getRallyServeContext(currentRallyEntries);
        currentRallyEntries.forEach((entry) => {
          entry.rallyWinner = event.teamSide;
          if (serveContext.serveStartZone) entry.serveStartZone = serveContext.serveStartZone;
          if (serveContext.serveType) entry.serveType = serveContext.serveType;
          if (serveContext.serveTargetZone) entry.serveTargetZone = serveContext.serveTargetZone;
          if (serveContext.receiverPlayerId) entry.receiverPlayerId = serveContext.receiverPlayerId;
        });
        applyRallyTiming(currentRallyEntries);
        linkRallyEntries(currentRallyEntries);
        currentRallyEntries = [];
        applyToCourt(event);
        break;
      }
      default:
        // Substitutions, libero exchanges, setter changes, red-card points and manual corrections.
        applyToCourt(event);
        break;
    }
  });

  // Handle the last rally if no point_awarded was recorded.
  applyRallyTiming(currentRallyEntries);
  linkRallyEntries(currentRallyEntries);

  const firstServeEntry = entries.find((entry) => entry.skill === 'serve') ?? null;

  return {
    entries,
    clockDomain,
    rallyTimingMode,
    clockFollowsPlay,
    firstServeEntry,
    setNumbers: [...setNumbers].sort((left, right) => left - right),
  };
}

/**
 * Whether a tap bounded to its own rally makes sense: only where the rallies
 * around it can rely on the clock (DVW video times, or a clock that follows
 * the pace of play). Elsewhere every tap applies from its rally on.
 */
export function rallyScopedSyncApplies(index: Pick<VideoEventIndex, 'clockDomain' | 'clockFollowsPlay'>): boolean {
  return index.clockDomain === 'video' || index.clockFollowsPlay;
}

/**
 * The sync points as playback uses them: clocks re-read from the index and,
 * where rally-scoped taps do not apply, older bounded taps treated as "from
 * here on" so the rallies after them follow the nearest tap. Stored points
 * are left untouched.
 */
export function resolveIndexSyncPoints(
  syncPoints: readonly VideoSyncPoint[],
  index: VideoEventIndex,
  clocks: ReadonlyMap<string, number | null> = buildTouchClockMap(index),
): VideoSyncPoint[] {
  const resolved = resolveSyncPointClocks(syncPoints, clocks);
  const scoped = rallyScopedSyncApplies(index)
    ? resolved
    : resolved.map((point) => {
      if (typeof point.untilEventClockSeconds !== 'number') return point;
      const { untilEventClockSeconds: _until, ...rest } = point;
      return rest;
    });
  // A correction on a serve or an attack carries to its reception, block or dig.
  const corrections = new Map(scoped.filter((point) => point.scope === 'single').map((point) => [point.touchId, point]));
  if (corrections.size === 0) return scoped;
  const pointTouchIds = new Set(scoped.map((point) => point.touchId));
  const derived: VideoSyncPoint[] = [];
  index.entries.forEach((entry) => {
    const source = entry.linkedTouchId ? corrections.get(entry.linkedTouchId) : undefined;
    if (!source || pointTouchIds.has(entry.touchId)) return;
    derived.push({ ...source, id: `${source.id}:${entry.touchId}`, touchId: entry.touchId, label: undefined });
  });
  return derived.length > 0 ? [...scoped, ...derived] : scoped;
}

/**
 * Video position of an action: its sync points, then the per-skill offset
 * (not applied to an action that carries a point of its own, which the user
 * placed exactly).
 */
export function computeEntryVideoSeconds(
  entry: Pick<VideoEventEntry, 'touchId' | 'skill' | 'eventClockSeconds'>,
  syncPoints: readonly VideoSyncPoint[],
  domain: EventClockDomain,
  interpolation: VideoSyncInterpolation,
  skillOffsets?: Partial<Record<SkillType, number>>,
): number | null {
  const seconds = computeVideoSeconds(entry.eventClockSeconds, syncPoints, domain, interpolation, entry.touchId);
  if (seconds === null) return null;
  const offset = skillOffsets?.[entry.skill];
  if (!offset || !Number.isFinite(offset) || syncPoints.some((point) => point.touchId === entry.touchId)) return seconds;
  return Math.max(0, seconds + offset);
}

/**
 * Tells the actions whose video time is only a guess: on a match whose clock
 * does not follow the pace of play, those of a rally with no sync point in it
 * (and no correction of their own).
 */
export function createApproximateTimeCheck(
  index: VideoEventIndex,
  syncPoints: readonly VideoSyncPoint[],
): (entry: Pick<VideoEventEntry, 'touchId' | 'setNumber' | 'rallyNumber'>) => boolean {
  if (index.clockFollowsPlay || index.clockDomain !== 'time-of-day' || syncPoints.length === 0) return () => false;
  const pointTouchIds = new Set(syncPoints.map((point) => point.touchId));
  const syncedRallies = new Set<string>();
  const rallyPointTouchIds = new Set(syncPoints.filter((point) => point.scope !== 'single').map((point) => point.touchId));
  index.entries.forEach((entry) => {
    if (rallyPointTouchIds.has(entry.touchId)) syncedRallies.add(`${entry.setNumber}:${entry.rallyNumber}`);
  });
  return (entry) => !pointTouchIds.has(entry.touchId) && !syncedRallies.has(`${entry.setNumber}:${entry.rallyNumber}`);
}

/** The event clock of every action of the index, by touch id. */
export function buildTouchClockMap(index: VideoEventIndex): Map<string, number | null> {
  return new Map(index.entries.map((entry) => [entry.touchId, entry.eventClockSeconds]));
}

/**
 * Video position of a touch exactly as the Video tab plays it: same intra-rally
 * timing, same sync points. For exports and links built outside the tab.
 * A touch missing from the event log is timed from its own recorded clock.
 */
export function createTouchVideoSecondsResolver(
  events: readonly MatchEvent[],
  analysis: Pick<MatchVideoAnalysis, 'syncPoints' | 'syncInterpolation' | 'rallyTimingMode' | 'skillOffsets'>,
): (touch: BallTouch) => number | null {
  const index = buildVideoEventIndex(events, { rallyTimingMode: analysis.rallyTimingMode });
  const clocks = buildTouchClockMap(index);
  const syncPoints = resolveIndexSyncPoints(analysis.syncPoints, index, clocks);
  return (touch) => computeEntryVideoSeconds(
    {
      touchId: touch.id,
      skill: touch.skill,
      eventClockSeconds: clocks.has(touch.id) ? clocks.get(touch.id) ?? null : getTouchEventClockSeconds(touch, index.clockDomain),
    },
    syncPoints,
    index.clockDomain,
    analysis.syncInterpolation ?? 'step',
    analysis.skillOffsets,
  );
}

/**
 * Where a touch of several matches is on video: the match it belongs to and the second of its
 * video, or null when that match has no video or the touch is not timed. For lists built over
 * more matches (the team data study) that open the video of the right match.
 */
export function createProjectsTouchVideoLocator(
  projects: ReadonlyArray<{ metadata: { id: string }; events: readonly MatchEvent[]; videoAnalysis?: MatchVideoAnalysis }>,
): (touch: BallTouch) => { projectId: string; seconds: number } | null {
  const owners = new Map<string, { projectId: string; seconds: (touch: BallTouch) => number | null }>();
  for (const project of projects) {
    const analysis = project.videoAnalysis;
    if (!analysis?.source) continue;
    const seconds = createTouchVideoSecondsResolver(project.events, analysis);
    const index = buildVideoEventIndex(project.events, { rallyTimingMode: analysis.rallyTimingMode });
    index.entries.forEach((entry) => owners.set(entry.touchId, { projectId: project.metadata.id, seconds }));
  }
  return (touch) => {
    const owner = owners.get(touch.id);
    if (!owner) return null;
    const seconds = owner.seconds(touch);
    return seconds === null || !Number.isFinite(seconds) ? null : { projectId: owner.projectId, seconds };
  };
}
