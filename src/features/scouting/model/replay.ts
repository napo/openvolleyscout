import { createActiveLineup } from '@src/domain/lineup';
import { moveSetterRoleToSetter, type PlayerRoleLookup } from '@src/domain/lineup/setter-after-substitution';
import { buildSetLineupSnapshotsFromEvents } from '@src/domain/lineup';
import type { MatchEvent } from '@src/domain/events/types';
import type { BallTouch } from '@src/domain/touch/types';
import { normalizeBallTouchDirection } from '@src/domain/trajectory';
import { getCompletedSetsFromEvents } from '@src/domain/scouting';
import type { LiveMatchState } from './index';
import { rotateLineupBackward, rotateLineupForSideOut, shouldRotateLineupAfterPoint } from './rally-transition';
import {
  applyNormalSubstitutionToLineup,
} from './personnel';
import {
  applyLiberoReplacementToLineup,
  updateLiberoFrontRowStatus,
} from '../live/libero';

export type ReplayFailureReason = 'unsupported_event' | 'invalid_sequence';

export interface ReplayStatus {
  canReplay: boolean;
  reason?: ReplayFailureReason;
  eventType?: MatchEvent['type'];
}

function normalizeTouchSequence(touch: BallTouch, sequenceNumber: number): BallTouch {
  return normalizeBallTouchDirection({
    ...touch,
    sequenceNumber,
  });
}

function createBaseLiveMatchState(
  activeProjectId: string,
  setStartedEvent: Extract<MatchEvent, { type: 'set_started' }>,
  previousEvents: MatchEvent[],
): LiveMatchState {
  const previousCompletedSets = getCompletedSetsFromEvents(previousEvents);

  return {
    activeProjectId,
    currentSetNumber: setStartedEvent.setNumber,
    currentRallyNumber: 1,
    homeScore: 0,
    awayScore: 0,
    servingTeam: setStartedEvent.servingTeam,
    homeActiveLineup: createActiveLineup(setStartedEvent.homeLineup, { servingTeam: setStartedEvent.servingTeam }),
    awayActiveLineup: createActiveLineup(setStartedEvent.awayLineup, { servingTeam: setStartedEvent.servingTeam }),
    isSetStarted: true,
    isRallyActive: false,
    currentRallyTouches: [],
    currentRallyPointWinner: null,
    currentBallPath: null,
    completedSets: previousCompletedSets,
    lineupSnapshots: buildSetLineupSnapshotsFromEvents([...previousEvents, setStartedEvent]),
    startedAt: setStartedEvent.createdAt,
    updatedAt: setStartedEvent.createdAt,
    eventLog: [...previousEvents, setStartedEvent],
  };
}

function isReplayableEvent(event: MatchEvent): boolean {
  return (
    event.type === 'set_started'
    || event.type === 'rally_started'
    || event.type === 'touch_recorded'
    || event.type === 'point_awarded'
    || event.type === 'timeout_called'
    || event.type === 'substitution_made'
    || event.type === 'libero_replacement_made'
    || event.type === 'red_card_point'
    || event.type === 'replay_action'
    || event.type === 'video_check_correction'
    || event.type === 'sanction_recorded'
    || event.type === 'dead_ball_event_recorded'
    || event.type === 'setter_assigned'
    || event.type === 'manual_correction'
    || event.type === 'set_ended'
    || event.type === 'rally_ended'
  );
}

function findLastEventIndex(
  events: readonly MatchEvent[],
  predicate: (event: MatchEvent) => boolean,
): number {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (predicate(events[index])) {
      return index;
    }
  }

  return -1;
}

function getActiveSetEvents(events: MatchEvent[]) {
  const lastSetStartedIndex = findLastEventIndex(events, (event) => event.type === 'set_started');
  if (lastSetStartedIndex === -1) {
    return null;
  }

  return {
    index: lastSetStartedIndex,
    events: events.slice(lastSetStartedIndex),
  };
}

export function getLiveMatchReplayStatus(activeProjectId: string, events: MatchEvent[]): ReplayStatus {
  const activeSet = getActiveSetEvents(events);
  if (!activeSet) {
    return {
      canReplay: false,
      reason: 'invalid_sequence',
    };
  }

  const [setStartedEvent, ...remainingEvents] = activeSet.events;
  if (setStartedEvent.type !== 'set_started') {
    return {
      canReplay: false,
      reason: 'invalid_sequence',
    };
  }

  if (!activeProjectId) {
    return {
      canReplay: false,
      reason: 'invalid_sequence',
    };
  }

  for (const event of remainingEvents) {
    if (!isReplayableEvent(event)) {
      return {
        canReplay: false,
        reason: 'unsupported_event',
        eventType: event.type,
      };
    }
  }

  let liveMatch = createBaseLiveMatchState(activeProjectId, setStartedEvent, events.slice(0, activeSet.index));

  for (const [index, event] of remainingEvents.entries()) {
    const nextLiveMatch = applyReplayEvent(liveMatch, event)
      ?? keepUnappliedEarlierSubstitution(liveMatch, event, index === remainingEvents.length - 1);
    if (!nextLiveMatch) {
      return {
        canReplay: false,
        reason: 'invalid_sequence',
        eventType: event.type,
      };
    }

    liveMatch = nextLiveMatch;
  }

  return {
    canReplay: true,
  };
}

export function replayLiveMatchFromEvents(
  activeProjectId: string,
  events: MatchEvent[],
  roleOf?: PlayerRoleLookup,
): LiveMatchState | null {
  const activeSet = getActiveSetEvents(events);
  if (!activeSet) {
    return null;
  }

  const status = getLiveMatchReplayStatus(activeProjectId, events);
  if (!status.canReplay) {
    return null;
  }

  const [setStartedEvent, ...remainingEvents] = activeSet.events;
  if (setStartedEvent.type !== 'set_started') {
    return null;
  }

  let liveMatch = createBaseLiveMatchState(activeProjectId, setStartedEvent, events.slice(0, activeSet.index));

  for (const [index, event] of remainingEvents.entries()) {
    const nextLiveMatch = applyReplayEvent(liveMatch, event, roleOf)
      ?? keepUnappliedEarlierSubstitution(liveMatch, event, index === remainingEvents.length - 1);
    if (!nextLiveMatch) {
      return null;
    }

    liveMatch = nextLiveMatch;
  }

  return {
    ...liveMatch,
    lineupSnapshots: buildSetLineupSnapshotsFromEvents(liveMatch.eventLog),
  };
}

/**
 * A substitution already in the log whose player going out is no longer on
 * court (for example after an earlier substitution was inserted from the code
 * list) is kept without changing the lineup: OVS records, it does not referee.
 * The newest event is still refused, so a live substitution is never stored
 * when it cannot be applied.
 */
function keepUnappliedEarlierSubstitution(
  liveMatch: LiveMatchState,
  event: MatchEvent,
  isLastEvent: boolean,
): LiveMatchState | null {
  if (isLastEvent || event.type !== 'substitution_made' || liveMatch.isRallyActive) return null;
  const lineup = event.teamSide === 'home' ? liveMatch.homeActiveLineup : liveMatch.awayActiveLineup;
  if (!lineup) return null;
  return { ...liveMatch, updatedAt: event.createdAt, eventLog: [...liveMatch.eventLog, event] };
}

function applyReplayEvent(liveMatch: LiveMatchState, event: MatchEvent, roleOf?: PlayerRoleLookup): LiveMatchState | null {
  switch (event.type) {
    case 'rally_started':
      if (liveMatch.isRallyActive) {
        return null;
      }

      return {
        ...liveMatch,
        updatedAt: event.createdAt,
        isRallyActive: true,
        currentRallyTouches: [],
        currentRallyPointWinner: null,
        currentBallPath: null,
        eventLog: [...liveMatch.eventLog, event],
      };
    case 'touch_recorded':
      if (!liveMatch.isRallyActive || liveMatch.currentRallyPointWinner) {
        return null;
      }

      return {
        ...liveMatch,
        updatedAt: event.createdAt,
        currentRallyTouches: [
          ...liveMatch.currentRallyTouches,
          normalizeTouchSequence(event.touch, liveMatch.currentRallyTouches.length + 1),
        ],
        currentBallPath: liveMatch.currentBallPath,
        eventLog: [...liveMatch.eventLog, event],
      };
    case 'point_awarded':
      if (!liveMatch.isRallyActive || liveMatch.currentRallyPointWinner) {
        return null;
      }

      const shouldRotateForSideOut = !event.skipRotation
        && liveMatch.servingTeam
        && shouldRotateLineupAfterPoint(liveMatch.servingTeam, event.teamSide);

      return {
        ...liveMatch,
        homeScore: event.teamSide === 'home' ? liveMatch.homeScore + 1 : liveMatch.homeScore,
        awayScore: event.teamSide === 'away' ? liveMatch.awayScore + 1 : liveMatch.awayScore,
        servingTeam: event.teamSide,
        homeActiveLineup: shouldRotateForSideOut && event.teamSide === 'home' && liveMatch.homeActiveLineup
          ? rotateLineupForSideOut(liveMatch.homeActiveLineup)
          : liveMatch.homeActiveLineup,
        awayActiveLineup: shouldRotateForSideOut && event.teamSide === 'away' && liveMatch.awayActiveLineup
          ? rotateLineupForSideOut(liveMatch.awayActiveLineup)
          : liveMatch.awayActiveLineup,
        currentRallyPointWinner: event.teamSide,
        currentBallPath: liveMatch.currentBallPath,
        updatedAt: event.createdAt,
        eventLog: [...liveMatch.eventLog, event],
      };
    case 'timeout_called':
    case 'replay_action':
    case 'video_check_correction':
    case 'sanction_recorded':
      return {
        ...liveMatch,
        updatedAt: event.createdAt,
        eventLog: [...liveMatch.eventLog, event],
      };
    case 'dead_ball_event_recorded': {
      const base = { ...liveMatch, updatedAt: event.createdAt, eventLog: [...liveMatch.eventLog, event] };
      if (typeof event.liberoAutoMiddleReplacement !== 'boolean') {
        return base;
      }

      // The scout turned the automatic libero change on or off for this team.
      const lineupKey = event.teamSide === 'home' ? 'homeActiveLineup' : 'awayActiveLineup';
      const lineup = liveMatch[lineupKey];
      if (!lineup) {
        return base;
      }

      // A fresh start for the automatic change: it no longer leaves alone a
      // player sent back by hand before (the libero going out when it is
      // turned off is recorded as such an exchange).
      const { liberoHeldOutForPlayerId: _released, ...personnelState } = lineup.personnelState;
      return {
        ...base,
        [lineupKey]: {
          ...lineup,
          personnelState: {
            ...personnelState,
            liberoAutoMiddleReplacement: event.liberoAutoMiddleReplacement,
          },
        },
      };
    }
    case 'manual_correction': {
      // Between rallies only, like the scorer's corrections in DataVolley.
      if (!liveMatch.isSetStarted || liveMatch.isRallyActive) {
        return null;
      }

      const scoreKey = event.teamSide === 'home' ? 'homeScore' : 'awayScore';
      const lineupKey = event.teamSide === 'home' ? 'homeActiveLineup' : 'awayActiveLineup';
      const base = { ...liveMatch, updatedAt: event.createdAt, eventLog: [...liveMatch.eventLog, event] };

      switch (event.correction) {
        case 'point_added':
          return { ...base, [scoreKey]: liveMatch[scoreKey] + 1 };
        case 'point_removed':
          return liveMatch[scoreKey] > 0 ? { ...base, [scoreKey]: liveMatch[scoreKey] - 1 } : null;
        case 'rotation_forward':
        case 'rotation_backward': {
          const lineup = liveMatch[lineupKey];
          if (!lineup) return null;
          return {
            ...base,
            [lineupKey]: event.correction === 'rotation_forward'
              ? rotateLineupForSideOut(lineup)
              : rotateLineupBackward(lineup),
          };
        }
        case 'serve_assigned':
          return { ...base, servingTeam: event.teamSide };
        default:
          return null;
      }
    }
    case 'setter_assigned': {
      const currentLineup = event.teamSide === 'home' ? liveMatch.homeActiveLineup : liveMatch.awayActiveLineup;
      if (!currentLineup) return null;
      // The chosen setter takes the setter role; whoever held it takes the chosen player's role.
      const nextLineup = {
        ...currentLineup,
        setterPlayerId: event.setterPlayerId,
        slots: moveSetterRoleToSetter(currentLineup.slots, event.setterPlayerId),
      };
      return {
        ...liveMatch,
        homeActiveLineup: event.teamSide === 'home' ? nextLineup : liveMatch.homeActiveLineup,
        awayActiveLineup: event.teamSide === 'away' ? nextLineup : liveMatch.awayActiveLineup,
        updatedAt: event.createdAt,
        eventLog: [...liveMatch.eventLog, event],
      };
    }
    case 'substitution_made': {
      const currentLineup = event.teamSide === 'home' ? liveMatch.homeActiveLineup : liveMatch.awayActiveLineup;
      if (!currentLineup || liveMatch.isRallyActive) {
        return null;
      }

      const nextLineup = applyNormalSubstitutionToLineup(currentLineup, event, roleOf);
      if (!nextLineup) {
        return null;
      }

      return {
        ...liveMatch,
        homeActiveLineup: event.teamSide === 'home' ? nextLineup : liveMatch.homeActiveLineup,
        awayActiveLineup: event.teamSide === 'away' ? nextLineup : liveMatch.awayActiveLineup,
        updatedAt: event.createdAt,
        eventLog: [...liveMatch.eventLog, event],
      };
    }
    case 'libero_replacement_made': {
      const currentLineup = event.teamSide === 'home' ? liveMatch.homeActiveLineup : liveMatch.awayActiveLineup;
      if (!currentLineup || liveMatch.isRallyActive) {
        return null;
      }

      const nextLineup = applyLiberoReplacementToLineup(currentLineup, event);
      if (!nextLineup) {
        return null;
      }

      return {
        ...liveMatch,
        homeActiveLineup: event.teamSide === 'home' ? nextLineup : liveMatch.homeActiveLineup,
        awayActiveLineup: event.teamSide === 'away' ? nextLineup : liveMatch.awayActiveLineup,
        updatedAt: event.createdAt,
        eventLog: [...liveMatch.eventLog, event],
      };
    }
    case 'red_card_point': {
      const shouldRotateForSideOut = liveMatch.servingTeam
        ? shouldRotateLineupAfterPoint(liveMatch.servingTeam, event.teamSide)
        : false;

      return {
        ...liveMatch,
        homeScore: event.teamSide === 'home' ? liveMatch.homeScore + 1 : liveMatch.homeScore,
        awayScore: event.teamSide === 'away' ? liveMatch.awayScore + 1 : liveMatch.awayScore,
        servingTeam: event.teamSide,
        homeActiveLineup: shouldRotateForSideOut && event.teamSide === 'home' && liveMatch.homeActiveLineup
          ? rotateLineupForSideOut(liveMatch.homeActiveLineup)
          : liveMatch.homeActiveLineup,
        awayActiveLineup: shouldRotateForSideOut && event.teamSide === 'away' && liveMatch.awayActiveLineup
          ? rotateLineupForSideOut(liveMatch.awayActiveLineup)
          : liveMatch.awayActiveLineup,
        updatedAt: event.createdAt,
        eventLog: [...liveMatch.eventLog, event],
      };
    }
    case 'set_ended':
      if (!liveMatch.isSetStarted) {
        return null;
      }

      if (liveMatch.homeScore !== event.homeScore || liveMatch.awayScore !== event.awayScore) {
        return null;
      }

      if (
        (event.winningTeam === 'home' && event.homeScore <= event.awayScore)
        || (event.winningTeam === 'away' && event.awayScore <= event.homeScore)
      ) {
        return null;
      }

      return {
        ...liveMatch,
        completedSets: [
          ...liveMatch.completedSets,
          {
            setNumber: event.setNumber,
            homeScore: event.homeScore,
            awayScore: event.awayScore,
            winningTeam: event.winningTeam,
            completedAt: event.createdAt,
          },
        ],
        isSetStarted: false,
        isRallyActive: false,
        currentRallyTouches: [],
        currentRallyPointWinner: null,
        currentBallPath: null,
        updatedAt: event.createdAt,
        eventLog: [...liveMatch.eventLog, event],
      };
    case 'rally_ended':
      if (!liveMatch.isRallyActive || !liveMatch.currentRallyPointWinner) {
        return null;
      }

      return {
        ...liveMatch,
        isRallyActive: false,
        currentRallyNumber: liveMatch.currentRallyNumber + 1,
        currentRallyTouches: [],
        currentRallyPointWinner: null,
        currentBallPath: null,
        homeActiveLineup: liveMatch.homeActiveLineup
          ? updateLiberoFrontRowStatus(liveMatch.homeActiveLineup)
          : liveMatch.homeActiveLineup,
        awayActiveLineup: liveMatch.awayActiveLineup
          ? updateLiberoFrontRowStatus(liveMatch.awayActiveLineup)
          : liveMatch.awayActiveLineup,
        updatedAt: event.createdAt,
        eventLog: [...liveMatch.eventLog, event],
      };
    default:
      return null;
  }
}
