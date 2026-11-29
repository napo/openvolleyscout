// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchEvent } from '@src/domain/events/types';
import type { LiberoLiveMatchSnapshot } from './libero-automation';
import { buildLiberoReplacementMadeEvent } from './libero-events';
import { getLineupForTeamSide } from './libero-rules';

type LiveMatchForInsertion = {
  isRallyActive: boolean;
  eventLog: MatchEvent[];
};

function createEventId() {
  return `event-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * Event log with events that belong between two rallies (a libero exchange,
 * a substitution, a change of the automatic libero setting). Between rallies
 * they are appended. During a rally they happened before it started (the
 * player is evidently already on court), so they go just before its start:
 * recorded after the touches they would be out of order and the rally could
 * not be read back.
 *
 * `insertedAt` is the index of the first inserted event when they were not
 * appended, for the undo history (see shiftUndoEntriesForInsertion).
 */
export function insertBetweenRallies(
  liveMatch: LiveMatchForInsertion,
  events: readonly MatchEvent[],
): { eventLog: MatchEvent[]; insertedAt: number | null } {
  const log = liveMatch.eventLog;
  if (!liveMatch.isRallyActive) {
    return { eventLog: [...log, ...events], insertedAt: null };
  }

  let rallyStartIndex = -1;
  for (let index = log.length - 1; index >= 0; index -= 1) {
    if (log[index].type === 'rally_started') {
      rallyStartIndex = index;
      break;
    }
  }
  if (rallyStartIndex < 0) {
    return { eventLog: [...log, ...events], insertedAt: null };
  }

  const rallyStart = log[rallyStartIndex];
  return {
    eventLog: [
      ...log.slice(0, rallyStartIndex),
      ...events.map((event) => ({ ...event, createdAt: Math.min(event.createdAt, rallyStart.createdAt) })),
      ...log.slice(rallyStartIndex),
    ],
    insertedAt: rallyStartIndex,
  };
}

/** True when the app makes the libero change for the middle blockers of this team by itself. */
export function isLiberoAutomationOn(liveMatch: LiberoLiveMatchSnapshot | null | undefined, teamSide: TeamSide): boolean {
  const lineup = liveMatch ? getLineupForTeamSide(liveMatch, teamSide) : null;
  return lineup?.personnelState?.liberoAutoMiddleReplacement ?? true;
}

/**
 * The events that turn the automatic libero change on or off for one team
 * during the set.
 *
 * Turning it off means the scout takes care of the libero: the six players
 * of the lineup stay on court (and on the keys), and the libero is tapped
 * beside the court when they play the ball. So a libero who is on court at
 * that moment leaves, and the player they replaced comes back.
 */
export function buildLiberoAutomationEvents(
  liveMatch: LiberoLiveMatchSnapshot & { currentSetNumber: number },
  teamSide: TeamSide,
  enabled: boolean,
): MatchEvent[] {
  const lineup = getLineupForTeamSide(liveMatch, teamSide);
  if (!lineup) {
    return [];
  }

  const events: MatchEvent[] = [];
  const active = lineup.personnelState.activeLiberoState;
  if (!enabled && active) {
    events.push(buildLiberoReplacementMadeEvent(liveMatch, {
      teamSide,
      action: 'regular_returns',
      liberoPlayerId: active.liberoPlayerId,
      replacedPlayerId: active.replacedPlayerId,
      replacedPlayerRole: active.replacedPlayerRole,
      playerOutId: active.liberoPlayerId,
      playerInId: active.replacedPlayerId,
      reason: 'manual',
    }));
  }
  events.push({
    id: createEventId(),
    type: 'dead_ball_event_recorded',
    createdAt: Date.now(),
    setNumber: liveMatch.currentSetNumber,
    rallyNumber: liveMatch.currentRallyNumber,
    teamSide,
    reason: 'other',
    liberoAutoMiddleReplacement: enabled,
  });

  return events;
}
