// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MatchEvent } from '../../../domain/events/types';
import type { Player } from '../../../domain/roster/types';
import type { BallTouch } from '../../../domain/touch/types';
import type { ParsedTouchCode } from './code-parser';
import { formatDataVolleyTime } from './pending-touch-builder';
import { replayLiveMatchFromEvents } from '../model/replay';
import { applyNormalSubstitutionToLineup } from '../model/personnel';

export interface CodeListInsertionContext {
  setNumber: number;
  rallyNumber: number;
  insertAt: number;
}

export type CodeListFitWarning = 'second_serve' | null;

/**
 * Resolves the target set, rally, and eventLog splice index when inserting
 * before `targetEventIndex` (or appending at the end when `null`).
 */
export function resolveCodeListInsertionContext(
  eventLog: readonly MatchEvent[],
  targetEventIndex: number | null,
): CodeListInsertionContext {
  if (targetEventIndex !== null && targetEventIndex >= 0 && targetEventIndex < eventLog.length) {
    const target = eventLog[targetEventIndex];
    if (target.type === 'touch_recorded') {
      return {
        setNumber: target.touch.setNumber,
        rallyNumber: target.touch.rallyNumber ?? 1,
        insertAt: targetEventIndex,
      };
    }
    if (target.type === 'set_started') {
      return {
        setNumber: target.setNumber,
        rallyNumber: 1,
        insertAt: targetEventIndex + 1,
      };
    }
    if ('setNumber' in target && typeof target.setNumber === 'number') {
      const rally = 'rallyNumber' in target && typeof target.rallyNumber === 'number'
        ? target.rallyNumber
        : 1;
      return {
        setNumber: target.setNumber,
        rallyNumber: rally > 0 ? rally : 1,
        insertAt: targetEventIndex,
      };
    }
    return { setNumber: 1, rallyNumber: 1, insertAt: targetEventIndex };
  }

  // Appending at the end: find the last set/rally context.
  let setNumber = 1;
  let rallyNumber = 1;
  let insertAt = eventLog.length;

  for (let i = eventLog.length - 1; i >= 0; i -= 1) {
    const ev = eventLog[i];
    if (ev.type === 'touch_recorded') {
      setNumber = ev.touch.setNumber;
      rallyNumber = ev.touch.rallyNumber ?? 1;
      break;
    }
    if (ev.type === 'point_awarded' || ev.type === 'rally_ended') {
      setNumber = ev.setNumber ?? 1;
      rallyNumber = ev.rallyNumber && ev.rallyNumber > 0 ? ev.rallyNumber : 1;
      // When adding at the end of a just-finished rally, place before the point/rally_ended row
      // if no new touches followed it; otherwise append at the end of the log.
      if (i === eventLog.length - 1) {
        let j = i;
        while (j > 0 && (eventLog[j - 1].type === 'point_awarded' || eventLog[j - 1].type === 'rally_ended')) {
          j -= 1;
        }
        insertAt = j;
      }
      break;
    }
    if (ev.type === 'set_started') {
      setNumber = ev.setNumber;
      rallyNumber = 1;
      break;
    }
  }

  return { setNumber, rallyNumber, insertAt };
}

/**
 * Non-blocking check: warns if the inserted code is a second serve in the same rally,
 * without ever blocking the scout from recording it.
 */
export function checkInsertedCodeRallyFit(
  eventLog: readonly MatchEvent[],
  context: CodeListInsertionContext,
  parsed: ParsedTouchCode,
): CodeListFitWarning {
  if (!parsed.valid || parsed.skill !== 'serve') return null;
  const hasServeInRally = eventLog.some(
    (ev) => ev.type === 'touch_recorded'
      && ev.touch.setNumber === context.setNumber
      && (ev.touch.rallyNumber ?? 1) === context.rallyNumber
      && ev.touch.skill === 'serve',
  );
  return hasServeInRally ? 'second_serve' : null;
}

/**
 * Re-numbers `touch.sequenceNumber` sequentially (1..N) inside every rally.
 */
export function renumberRallySequences(eventLog: readonly MatchEvent[]): MatchEvent[] {
  const counts = new Map<string, number>();
  return eventLog.map((ev) => {
    if (ev.type !== 'touch_recorded') return ev;
    const key = `${ev.touch.setNumber}:${ev.touch.rallyNumber ?? 1}`;
    const nextSeq = (counts.get(key) ?? 0) + 1;
    counts.set(key, nextSeq);
    if (ev.touch.sequenceNumber === nextSeq) return ev;
    return {
      ...ev,
      touch: {
        ...ev.touch,
        sequenceNumber: nextSeq,
      },
    };
  });
}

/**
 * Builds a `touch_recorded` MatchEvent from a parsed DataVolley code.
 * Compound codes are not applied automatically on insertion; existing in-place
 * edits in MatchCodeListPanel also replace only the edited touch.
 */
export function buildInsertedTouchEvent(input: {
  parsed: ParsedTouchCode;
  homePlayers: readonly Player[];
  awayPlayers: readonly Player[];
  setNumber: number;
  rallyNumber: number;
  now?: number;
}): Extract<MatchEvent, { type: 'touch_recorded' }> {
  const { parsed, homePlayers, awayPlayers, setNumber, rallyNumber } = input;
  const now = input.now ?? Date.now();
  const recordedAtIso = new Date(now).toISOString();
  const recordedAtTime = formatDataVolleyTime(recordedAtIso);
  const teamSide = parsed.teamSide ?? 'home';
  const players = teamSide === 'home' ? homePlayers : awayPlayers;
  const player = parsed.jerseyNumber !== undefined
    ? players.find((p) => p.jerseyNumber === parsed.jerseyNumber)
    : undefined;

  const suffix = Math.random().toString(36).slice(2, 9);
  const touch: BallTouch = {
    id: `touch-${now}-${suffix}`,
    setNumber,
    rallyNumber,
    sequenceNumber: 1,
    teamSide,
    playerId: player?.id,
    skill: parsed.skill ?? 'attack',
    evaluation: parsed.evaluation ?? '+',
    ...(parsed.skillType ? { skillTypeCode: parsed.skillType } : {}),
    ...(parsed.customCode ? { customCode: parsed.customCode } : {}),
    ...(parsed.startZone ? { startZoneCode: parsed.startZone } : {}),
    ...(parsed.endZone ? { endZoneCode: parsed.endZone } : {}),
    source: 'explicit',
    touchOrigin: 'live_scouting',
    createdAt: now,
    recordedAtIso,
    recordedAtTime,
  };

  return {
    id: `event-${now}-${suffix}`,
    type: 'touch_recorded',
    createdAt: now,
    touch,
    location: {
      teamSide,
    },
  };
}

export function insertCodeInEventLog(input: {
  eventLog: readonly MatchEvent[];
  targetEventIndex: number | null;
  parsed: ParsedTouchCode;
  homePlayers: readonly Player[];
  awayPlayers: readonly Player[];
  now?: number;
}): MatchEvent[] {
  const context = resolveCodeListInsertionContext(input.eventLog, input.targetEventIndex);
  const newEvent = buildInsertedTouchEvent({
    parsed: input.parsed,
    homePlayers: input.homePlayers,
    awayPlayers: input.awayPlayers,
    setNumber: context.setNumber,
    rallyNumber: context.rallyNumber,
    now: input.now,
  });
  const nextLog = [
    ...input.eventLog.slice(0, context.insertAt),
    newEvent,
    ...input.eventLog.slice(context.insertAt),
  ];
  return renumberRallySequences(nextLog);
}

export function deleteTouchFromEventLog(
  eventLog: readonly MatchEvent[],
  eventIndex: number,
): MatchEvent[] {
  if (eventIndex < 0 || eventIndex >= eventLog.length) return [...eventLog];
  if (eventLog[eventIndex].type !== 'touch_recorded') return [...eventLog];
  const nextLog = [
    ...eventLog.slice(0, eventIndex),
    ...eventLog.slice(eventIndex + 1),
  ];
  return renumberRallySequences(nextLog);
}

/** Removes a substitution or a time-out typed or recorded earlier; later events are kept (the lineup is not rechecked). */
export function deleteBreakEventFromEventLog(
  eventLog: readonly MatchEvent[],
  eventIndex: number,
): MatchEvent[] {
  const event = eventLog[eventIndex];
  if (!event || (event.type !== 'substitution_made' && event.type !== 'timeout_called')) return [...eventLog];
  return [...eventLog.slice(0, eventIndex), ...eventLog.slice(eventIndex + 1)];
}

/**
 * Takes a point back: only the latest one, when nothing but the end of its rally follows. The rally then
 * stays open and the scout can go on (the same as pressing Undo on the point).
 */
export function deletePointFromEventLog(
  eventLog: readonly MatchEvent[],
  eventIndex: number,
): MatchEvent[] | null {
  const event = eventLog[eventIndex];
  if (!event || event.type !== 'point_awarded') return null;
  const later = eventLog.slice(eventIndex + 1);
  if (!later.every((entry) => entry.type === 'rally_ended' || entry.type === 'rally_started')) return null;
  return eventLog.slice(0, eventIndex);
}

/**
 * Takes a point back from the middle of a set (DataVolley deletes any code, then Verify shows what
 * no longer fits). The rally it ended stays open and the next rally's codes continue it: the score
 * loses the point and the rotations that follow come from the points that remain. Refused (null) when
 * a substitution, a set boundary or anything else but a time-out sits between this rally and the next,
 * because the log could not be replayed.
 */
export interface MidPointDeletionPlan {
  eventLog: MatchEvent[];
  /** Substitutions and time-outs that sat between the two rallies and had to move. */
  moved: Array<{ event: MatchEvent; placement: 'before' | 'after' }>;
}

/**
 * Same as `deleteMidPointFromEventLog`, with the detail of what moved. DataVolley just removes the line;
 * here a substitution or a time-out between the two rallies cannot stay inside the merged rally, so it goes
 * to the nearest edge of the rally where nobody changes the part they played: before the rally when the
 * player going out did not touch the ball in its first part, otherwise after it when the player coming in
 * did not touch the ball in its second part. Nothing safe: refused (null).
 */
export function planMidPointDeletion(
  eventLog: readonly MatchEvent[],
  eventIndex: number,
): MidPointDeletionPlan | null {
  const point = eventLog[eventIndex];
  if (!point || point.type !== 'point_awarded') return null;
  let nextStart = -1;
  const breakIndexes: number[] = [];
  for (let i = eventIndex + 1; i < eventLog.length; i += 1) {
    const type = eventLog[i].type;
    if (type === 'rally_started') { nextStart = i; break; }
    if (type === 'substitution_made' || type === 'timeout_called') breakIndexes.push(i);
    else if (type !== 'rally_ended') return null;
  }
  if (nextStart < 0) return null;
  const { setNumber, rallyNumber } = point;
  let firstStart = -1;
  for (let i = eventIndex - 1; i >= 0; i -= 1) {
    if (eventLog[i].type === 'rally_started') { firstStart = i; break; }
  }
  if (firstStart < 0) return null;
  const firstPlayers = new Set<string>();
  const secondPlayers = new Set<string>();
  eventLog.forEach((event, index) => {
    if (event.type !== 'touch_recorded' || event.touch.setNumber !== setNumber) return;
    if (index < eventIndex && event.touch.rallyNumber === rallyNumber) { if (event.touch.playerId) firstPlayers.add(event.touch.playerId); }
    if (index > nextStart && event.touch.rallyNumber === rallyNumber + 1) { if (event.touch.playerId) secondPlayers.add(event.touch.playerId); }
  });
  let secondEnd = -1;
  for (let i = nextStart + 1; i < eventLog.length; i += 1) {
    if (eventLog[i].type === 'rally_ended') { secondEnd = i; break; }
  }
  const moved: MidPointDeletionPlan['moved'] = [];
  for (const index of breakIndexes) {
    const event = eventLog[index];
    if (event.type === 'timeout_called') { moved.push({ event, placement: 'before' }); continue; }
    if (event.type !== 'substitution_made') return null;
    if (!firstPlayers.has(event.playerOutId)) moved.push({ event, placement: 'before' });
    else if (secondEnd >= 0 && !secondPlayers.has(event.playerInId)) moved.push({ event, placement: 'after' });
    else return null;
  }
  const removed = new Set<number>([eventIndex, nextStart, ...breakIndexes]);
  for (let i = eventIndex + 1; i < nextStart; i += 1) {
    if (eventLog[i].type === 'rally_ended') removed.add(i);
  }
  const placed = (placement: 'before' | 'after') => moved.filter((entry) => entry.placement === placement).map((entry) => entry.event);
  // The later rallies of the set move up by one.
  const shifted: MatchEvent[] = [];
  eventLog.forEach((event, index) => {
    if (index === firstStart) shifted.push(...placed('before'));
    if (!removed.has(index)) {
      if (index < nextStart) {
        shifted.push(event);
      } else if (event.type === 'touch_recorded') {
        const touch = event.touch;
        shifted.push(touch.setNumber === setNumber && touch.rallyNumber > rallyNumber
          ? { ...event, touch: { ...touch, rallyNumber: touch.rallyNumber - 1 } }
          : event);
      } else if ('rallyNumber' in event && 'setNumber' in event && event.setNumber === setNumber
        && typeof event.rallyNumber === 'number' && event.rallyNumber > rallyNumber) {
        shifted.push({ ...event, rallyNumber: event.rallyNumber - 1 } as MatchEvent);
      } else {
        shifted.push(event);
      }
    }
    if (index === secondEnd) shifted.push(...placed('after'));
  });
  return { eventLog: renumberRallySequences(shifted), moved };
}

export function deleteMidPointFromEventLog(
  eventLog: readonly MatchEvent[],
  eventIndex: number,
): MatchEvent[] | null {
  const plan = planMidPointDeletion(eventLog, eventIndex);
  return plan && plan.moved.length === 0 ? plan.eventLog : null;
}

export type AutomaticCodeInsertError =
  | 'unsupported_code'
  | 'invalid_code'
  | 'unknown_player'
  | 'player_not_on_court'
  | 'player_already_on_court'
  | 'cannot_place';

export type AutomaticCodeInsertWarning =
  | { kind: 'later_substitution_conflict'; code: string }
  | { kind: 'later_touches_off_court'; jerseyNumber: number; count: number };

export type AutomaticCodeInsertResult =
  | { ok: true; eventLog: MatchEvent[]; insertedAt: number; warnings: AutomaticCodeInsertWarning[] }
  | { ok: false; error: AutomaticCodeInsertError };

const SUBSTITUTION_CODE_PATTERN = /^[*a]c(\d{1,2}):(\d{1,2})$/i;

/**
 * Substitutions and timeouts happen between rallies: when the chosen row is
 * inside a rally, the event goes before that rally's start, as the live flow does.
 */
export function resolveBreakInsertionIndex(
  eventLog: readonly MatchEvent[],
  targetEventIndex: number | null,
): number {
  let insertAt = eventLog.length;
  if (targetEventIndex !== null && targetEventIndex >= 0 && targetEventIndex < eventLog.length) {
    insertAt = eventLog[targetEventIndex].type === 'set_started' ? targetEventIndex + 1 : targetEventIndex;
  }
  for (let index = insertAt - 1; index >= 0; index -= 1) {
    const event = eventLog[index];
    if (event.type === 'rally_started') return index;
    if (event.type === 'rally_ended' || event.type === 'set_started' || event.type === 'set_ended') break;
  }
  return insertAt;
}

function createInsertedEventId(now: number): string {
  return `event-${now}-${Math.random().toString(36).slice(2, 9)}`;
}

function collectLaterLineupWarnings(input: {
  eventLog: readonly MatchEvent[];
  insertedAt: number;
  teamSide: 'home' | 'away';
  onCourtPlayerIds: Iterable<string>;
  liberoPlayerIds: ReadonlySet<string>;
  players: readonly Player[];
}): AutomaticCodeInsertWarning[] {
  const onCourt = new Set(input.onCourtPlayerIds);
  const jerseyOf = (playerId: string) => input.players.find((p) => p.id === playerId)?.jerseyNumber;
  const warnings: AutomaticCodeInsertWarning[] = [];
  const offCourtTouches = new Map<number, number>();
  const marker = input.teamSide === 'home' ? '*' : 'a';

  for (let index = input.insertedAt + 1; index < input.eventLog.length; index += 1) {
    const event = input.eventLog[index];
    if (event.type === 'set_started' || event.type === 'set_ended') break;
    if (event.type === 'substitution_made' && event.teamSide === input.teamSide) {
      if (!onCourt.has(event.playerOutId)) {
        const outJersey = jerseyOf(event.playerOutId);
        const inJersey = jerseyOf(event.playerInId);
        warnings.push({
          kind: 'later_substitution_conflict',
          code: `${marker}c${String(outJersey ?? '?').padStart(2, '0')}:${String(inJersey ?? '?').padStart(2, '0')}`,
        });
        continue;
      }
      onCourt.delete(event.playerOutId);
      onCourt.add(event.playerInId);
      continue;
    }
    if (event.type === 'touch_recorded' && event.touch.teamSide === input.teamSide && event.touch.playerId) {
      const playerId = event.touch.playerId;
      if (onCourt.has(playerId) || input.liberoPlayerIds.has(playerId)) continue;
      const jersey = jerseyOf(playerId);
      if (jersey === undefined) continue;
      offCourtTouches.set(jersey, (offCourtTouches.get(jersey) ?? 0) + 1);
    }
  }

  offCourtTouches.forEach((count, jerseyNumber) => {
    warnings.push({ kind: 'later_touches_off_court', jerseyNumber, count });
  });
  return warnings;
}

/**
 * Inserts a substitution (`*cNN:MM` / `acNN:MM`) or a timeout (`*T` / `aT`)
 * typed in the code list, as the same events the live flow records. Volleyball
 * rules (substitution limits, re-entry pairs) are never checked: only that the
 * players exist and that the player going out is on court at that point. Later
 * events that no longer fit the lineup are kept and reported as warnings.
 */
export function insertAutomaticCodeInEventLog(input: {
  eventLog: readonly MatchEvent[];
  targetEventIndex: number | null;
  parsed: ParsedTouchCode;
  homePlayers: readonly Player[];
  awayPlayers: readonly Player[];
  now?: number;
}): AutomaticCodeInsertResult {
  const { parsed, eventLog } = input;
  if (!parsed.valid || !parsed.isAutomatic) return { ok: false, error: 'invalid_code' };
  if (parsed.automaticType !== 'substitution' && parsed.automaticType !== 'timeout') {
    return { ok: false, error: 'unsupported_code' };
  }

  const now = input.now ?? Date.now();
  const teamSide = parsed.teamSide ?? 'home';
  const insertAt = resolveBreakInsertionIndex(eventLog, input.targetEventIndex);
  const prefix = eventLog.slice(0, insertAt);
  const stateAtPoint = replayLiveMatchFromEvents('code-list-insert', [...prefix]);
  const fallback = resolveCodeListInsertionContext(eventLog, input.targetEventIndex);
  const setNumber = stateAtPoint?.currentSetNumber ?? fallback.setNumber;
  const rallyNumber = stateAtPoint?.currentRallyNumber ?? fallback.rallyNumber;

  if (parsed.automaticType === 'timeout') {
    if (!/^[*a]T$/.test(parsed.rawCode.trim())) return { ok: false, error: 'invalid_code' };
    const event: MatchEvent = {
      id: createInsertedEventId(now),
      type: 'timeout_called',
      createdAt: now,
      setNumber,
      rallyNumber,
      teamSide,
    };
    return {
      ok: true,
      eventLog: [...prefix, event, ...eventLog.slice(insertAt)],
      insertedAt: insertAt,
      warnings: [],
    };
  }

  const match = SUBSTITUTION_CODE_PATTERN.exec(parsed.rawCode.trim());
  if (!match) return { ok: false, error: 'invalid_code' };
  const outJersey = Number(match[1]);
  const inJersey = Number(match[2]);
  if (outJersey === inJersey) return { ok: false, error: 'invalid_code' };

  const players = teamSide === 'home' ? input.homePlayers : input.awayPlayers;
  const playerOut = players.find((p) => p.jerseyNumber === outJersey);
  const playerIn = players.find((p) => p.jerseyNumber === inJersey);
  if (!playerOut || !playerIn) return { ok: false, error: 'unknown_player' };

  const lineup = stateAtPoint
    ? (teamSide === 'home' ? stateAtPoint.homeActiveLineup : stateAtPoint.awayActiveLineup)
    : null;
  if (!lineup) return { ok: false, error: 'cannot_place' };
  if (!lineup.slots.some((slot) => slot.playerId === playerOut.id && !slot.isLibero)) {
    return { ok: false, error: 'player_not_on_court' };
  }
  if (lineup.slots.some((slot) => slot.playerId === playerIn.id || slot.replacedPlayerId === playerIn.id)) {
    return { ok: false, error: 'player_already_on_court' };
  }

  const reentryPair = lineup.personnelState.substitutionPairs.find((pair) => (
    pair.playerOutId === playerIn.id && pair.playerInId === playerOut.id && !pair.hasReentered
  ));
  const event: Extract<MatchEvent, { type: 'substitution_made' }> = {
    id: createInsertedEventId(now),
    type: 'substitution_made',
    createdAt: now,
    setNumber,
    rallyNumber,
    teamSide,
    playerOutId: playerOut.id,
    playerInId: playerIn.id,
    canReenterOnlyForPlayerId: reentryPair ? playerOut.id : playerIn.id,
    hasReentered: Boolean(reentryPair),
  };
  const nextLineup = applyNormalSubstitutionToLineup(lineup, event);
  if (!nextLineup) return { ok: false, error: 'player_not_on_court' };

  const nextLog = [...prefix, event, ...eventLog.slice(insertAt)];
  const liberoPlayerIds = new Set<string>([
    ...players.filter((p) => p.isLibero).map((p) => p.id),
    ...[nextLineup.personnelState.liberoPlayerId, nextLineup.personnelState.secondLiberoPlayerId]
      .filter((id): id is string => Boolean(id)),
  ]);
  const onCourtPlayerIds = nextLineup.slots.flatMap((slot) => (
    slot.isLibero ? (slot.replacedPlayerId ? [slot.replacedPlayerId] : []) : [slot.playerId]
  ));
  return {
    ok: true,
    eventLog: nextLog,
    insertedAt: insertAt,
    warnings: collectLaterLineupWarnings({
      eventLog: nextLog,
      insertedAt: insertAt,
      teamSide,
      onCourtPlayerIds,
      liberoPlayerIds,
      players,
    }),
  };
}
