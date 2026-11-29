// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MatchEvent } from '@src/domain/events/types';
import { getAutomaticLiberoReplacementProposal } from '../live/libero';
import type { LiveMatchState } from './index';
import { getLiveMatchReplayStatus, replayLiveMatchFromEvents } from './replay';
import { findUndoLastPointCut } from './score-corrections';

/**
 * Undo without a history of actions (the match was reopened, the history was
 * dropped after a correction, or the last thing recorded has no entry in it):
 * the last thing recorded in the current set is taken back, one step at a time.
 *
 * - a point: the point and the end of its rally, the touches stay;
 * - a touch of the rally being played, or its start;
 * - an event recorded between two rallies (a correction of the score or of
 *   the rotation, a libero exchange, a substitution, a timeout...).
 *
 * The scout must always be able to go back: nothing recorded after the last
 * rally may stand between Undo and that rally.
 */

function findCurrentSetStartIndex(events: readonly MatchEvent[]): number {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index].type === 'set_started') return index;
  }
  return -1;
}

/**
 * A libero exchange the app makes by itself (the libero leaving the front
 * row, the automatic change for the middle blockers): taken back alone it
 * would be made again at once, so Undo goes past it.
 */
function isAutomaticLiberoExchange(projectId: string, events: readonly MatchEvent[], index: number): boolean {
  const event = events[index];
  if (event?.type !== 'libero_replacement_made') return false;

  const before = replayLiveMatchFromEvents(projectId, events.slice(0, index));
  if (!before || before.isRallyActive) return false;

  const proposal = getAutomaticLiberoReplacementProposal(before, event.teamSide);
  return Boolean(
    proposal
    && proposal.action === event.action
    && proposal.playerInId === event.playerInId
    && proposal.playerOutId === event.playerOutId,
  );
}

function computeFallbackUndoEventLog(liveMatch: LiveMatchState): MatchEvent[] | null {
  const events = liveMatch.eventLog;
  const setStartIndex = findCurrentSetStartIndex(events);
  if (setStartIndex < 0) return null;

  let end = events.length;
  while (end - 1 > setStartIndex && isAutomaticLiberoExchange(liveMatch.activeProjectId, events, end - 1)) {
    end -= 1;
  }
  if (end - 1 <= setStartIndex) return null;

  const head = events.slice(0, end);
  const last = head[end - 1];
  const endsWithPoint = last.type === 'point_awarded' || last.type === 'rally_ended' || last.type === 'set_ended';
  let cut = (endsWithPoint ? findUndoLastPointCut(head) : null) ?? end - 1;

  // What is left must still replay; if it does not, go back further.
  while (cut > setStartIndex) {
    const candidate = events.slice(0, cut);
    if (getLiveMatchReplayStatus(liveMatch.activeProjectId, candidate).canReplay) return candidate;
    cut -= 1;
  }
  return null;
}

const fallbackByEventLog = new WeakMap<readonly MatchEvent[], MatchEvent[] | null>();

/** The event log with its last recorded step taken back, or null when the set has nothing to take back. */
export function buildFallbackUndoEventLog(liveMatch: LiveMatchState): MatchEvent[] | null {
  // Asked on every render to enable the Undo buttons: worked out once per event log.
  const cached = fallbackByEventLog.get(liveMatch.eventLog);
  if (cached !== undefined) return cached;

  const result = computeFallbackUndoEventLog(liveMatch);
  fallbackByEventLog.set(liveMatch.eventLog, result);
  return result;
}
