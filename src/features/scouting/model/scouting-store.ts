import { create } from 'zustand';
import type { ScoutingState, ScoutingStoreActionResult } from './index';
import type { TeamSide } from '@src/domain/common/enums';
import type { BallTouch } from '@src/domain/touch/types';
import type { MatchEvent } from '@src/domain/events/types';
import type { ScoutingCorrectionReason } from './corrections';
import {
  buildSetStartedEvent,
  createLiveMatchStateFromProject,
  createLiveMatchStateFromSetStart,
} from './session';
import {
  buildRallyEndedEvent,
  buildRallyStartedEvent,
  buildTouchRecordedEvent,
} from './rally';
import {
  getCurrentRallyCorrectionAvailability,
  getUndoLastActionAvailability,
} from './corrections';
import { buildSetEndedEvent, createPointProgressionEvents, isCurrentSetComplete } from './progression';
import type { PlayerRoleLookup } from '@src/domain/lineup/setter-after-substitution';
import { createPlayerRoleLookup } from './player-roles';
import { replayLiveMatchFromEvents } from './replay';
import {
  buildManualPointEventLog,
  buildUndoLastPointEventLog,
  getUndoLastPointAvailability,
} from './score-corrections';
import {
  buildGroupedUndoResult,
  createUndoEntry,
  getGroupedUndoAvailability } from './live-undo-stack';
import { MAX_REDO_ENTRIES, applyRedo, createRedoEntry, isRedoEntryApplicable } from './live-redo';
import { loadUndoStack, saveUndoStack } from './live-undo-persistence';
import { realignUndoEntries, shiftUndoEntriesForInsertion } from './live-undo-entry';

// Roster roles of the project being scouted, so a replay can tell a setter from a stand-in after
// a substitution. Set whenever the store is synced with the project (it holds one match at a time).
let playerRoleLookup: PlayerRoleLookup | undefined;

function rebuildLiveMatch(eventLog: MatchEvent[], activeProjectId: string) {
  return replayLiveMatchFromEvents(activeProjectId, eventLog, playerRoleLookup);
}

function createActionResult(
  ok: boolean,
  reason?: ScoutingCorrectionReason,
  eventType?: MatchEvent['type'],
): ScoutingStoreActionResult {
  return {
    ok,
    reason,
    eventType,
  };
}

export const useScoutingStore = create<ScoutingState>((set, get) => ({
  liveMatch: null,
  activeConfig: null,
  undoStack: [],
  redoStack: [],
  eventLogRevision: 0,

  syncWithProject: (project, options) => {
    playerRoleLookup = project ? createPlayerRoleLookup(project) : undefined;
    const currentLiveMatch = get().liveMatch;
    const incomingProjectId = project?.metadata.id;

    // A copy of the match this screen is scouting came back from a save (the
    // match itself, the video position, a note): the live match is the newer
    // one. Rebuilding it from that copy would bring back rallies just undone
    // or codes just deleted, since a save started before them carries them.
    if (
      options?.preferLiveMatch
      && currentLiveMatch
      && project
      && currentLiveMatch.activeProjectId === incomingProjectId
    ) {
      set({ activeConfig: project.scoutingConfig ?? null });
      return;
    }

    // Guard: do not rebuild liveMatch when the persisted project is behind or equal to the
    // current in-flight live match.  This prevents persistence write-backs from overwriting
    // events the user recorded while an async save was in progress, which would cause event
    // loss and transient scouting-mode resets.
    if (
      currentLiveMatch
      && project
      && currentLiveMatch.activeProjectId === incomingProjectId
      && currentLiveMatch.eventLog.length >= project.events.length
      && (
        project.events.length === 0
        || currentLiveMatch.eventLog[project.events.length - 1]?.id === project.events.at(-1)?.id
      )
    ) {
      if (import.meta.env.DEV) {
        console.info('[OpenVolleyScout] syncWithProject skipped: liveMatch is ahead of persisted project', {
          liveMatchEvents: currentLiveMatch.eventLog.length,
          projectEvents: project.events.length,
          lastProjectEventId: project.events.at(-1)?.id ?? null,
        });
      }
      set({ activeConfig: project.scoutingConfig ?? null });
      return;
    }

    set({
      liveMatch: createLiveMatchStateFromProject(project),
      activeConfig: project?.scoutingConfig ?? null,
      // Restored after a page reload, so the last actions can still be undone.
      undoStack: project ? loadUndoStack(project.metadata.id, project.events) : [],
    });
  },

  startSet: (input) => {
    const event = buildSetStartedEvent(input);

    set({
      liveMatch: createLiveMatchStateFromSetStart(input, event),
      undoStack: [],
    });

    return event;
  },

  endSet: () => {
    const state = get();
    const liveMatch = state.liveMatch;
    const config = state.activeConfig;

    if (!liveMatch || !config || !isCurrentSetComplete(liveMatch, config)) {
      return;
    }

    const winningTeam = liveMatch.homeScore > liveMatch.awayScore ? 'home' : 'away';
    const event = buildSetEndedEvent(
      liveMatch,
      winningTeam,
      {
        homeScore: liveMatch.homeScore,
        awayScore: liveMatch.awayScore,
      },
    );
    const nextLiveMatch = rebuildLiveMatch([...liveMatch.eventLog, event], liveMatch.activeProjectId);
    if (!nextLiveMatch) return;

    set({ liveMatch: nextLiveMatch });
  },

  startRally: () => {
    const state = get().liveMatch;
    if (!state || !state.isSetStarted || state.isRallyActive) return;
    // No check on who is in position 1: with the libero there the app sends
    // the regular player back by itself before the serve, and when it has not
    // (an exchange just made by hand) the rally must still be recorded.

    const event = buildRallyStartedEvent();
    const liveMatch = rebuildLiveMatch([...state.eventLog, event], state.activeProjectId);
    if (!liveMatch) return;

    set({ liveMatch });
  },

  recordTouch: (touch: BallTouch) => {
    const state = get().liveMatch;
    if (!state || !state.isSetStarted || !state.isRallyActive) return;
    const event = buildTouchRecordedEvent(touch);
    const liveMatch = rebuildLiveMatch([...state.eventLog, event], state.activeProjectId);
    if (!liveMatch) return;

    set({ liveMatch });
  },

  awardPoint: (teamSide: TeamSide, reason?: string, videoTimeSeconds?: number) => {
    const { liveMatch: state, activeConfig } = get();
    if (!state || !activeConfig || !state.isSetStarted || !state.isRallyActive || state.currentRallyPointWinner) return;
    const events = createPointProgressionEvents(state, activeConfig, teamSide, reason, Date.now(), { videoTimeSeconds });
    const liveMatch = rebuildLiveMatch([...state.eventLog, ...events], state.activeProjectId);
    if (!liveMatch) return;

    set({ liveMatch });
  },

  awardManualPoint: (teamSide: TeamSide) => {
    const { liveMatch, activeConfig } = get();
    if (!liveMatch || !activeConfig || !liveMatch.isSetStarted) {
      return false;
    }

    const nextEventLog = buildManualPointEventLog({
      liveMatch,
      config: activeConfig,
      pointTeam: teamSide,
    });
    const nextLiveMatch = rebuildLiveMatch(nextEventLog, liveMatch.activeProjectId);
    if (!nextLiveMatch) {
      return false;
    }

    set({ liveMatch: nextLiveMatch });
    return true;
  },

  endRally: () => {
    const state = get().liveMatch;
    if (!state || !state.isSetStarted || !state.isRallyActive || !state.currentRallyPointWinner) return;
    const event = buildRallyEndedEvent(state);
    const liveMatch = rebuildLiveMatch([...state.eventLog, event], state.activeProjectId);
    if (!liveMatch) return;

    set({ liveMatch });
  },

  undoLastAction: () => {
    const liveMatch = get().liveMatch;
    const availability = getUndoLastActionAvailability(liveMatch);
    if (!liveMatch || !availability.canApply) {
      return createActionResult(false, availability.reason, availability.eventType);
    }

    const nextEventLog = liveMatch.eventLog.slice(0, -1);
    const nextLiveMatch = rebuildLiveMatch(nextEventLog, liveMatch.activeProjectId);
    if (!nextLiveMatch) {
      return createActionResult(false, 'replay_unavailable', availability.eventType);
    }

    set({ liveMatch: nextLiveMatch });

    return createActionResult(true, undefined, availability.eventType);
  },

  undoLastPoint: () => {
    const liveMatch = get().liveMatch;
    const availability = getUndoLastPointAvailability(liveMatch);
    if (!liveMatch || !availability.canApply) {
      return false;
    }

    const nextEventLog = buildUndoLastPointEventLog(liveMatch);
    if (!nextEventLog) {
      return false;
    }

    const nextLiveMatch = rebuildLiveMatch(nextEventLog, liveMatch.activeProjectId);
    if (!nextLiveMatch) {
      return false;
    }

    set({ liveMatch: nextLiveMatch });
    return true;
  },

  removeLastTouchFromCurrentRally: () => {
    const liveMatch = get().liveMatch;
    const availability = getCurrentRallyCorrectionAvailability(liveMatch).removeLastTouch;
    if (!liveMatch || !availability.canApply) {
      return createActionResult(false, availability.reason, availability.eventType);
    }

    const nextLiveMatch = rebuildLiveMatch(liveMatch.eventLog.slice(0, -1), liveMatch.activeProjectId);
    if (!nextLiveMatch) {
      return createActionResult(false, 'replay_unavailable', availability.eventType);
    }

    set({ liveMatch: nextLiveMatch });

    return createActionResult(true, undefined, availability.eventType);
  },

  clearCurrentRallyTouches: () => {
    const liveMatch = get().liveMatch;
    if (!liveMatch) return;

    let lastRallyStartIdx = -1;
    for (let i = liveMatch.eventLog.length - 1; i >= 0; i--) {
      if (liveMatch.eventLog[i].type === 'rally_started') {
        lastRallyStartIdx = i;
        break;
      }
    }
    if (lastRallyStartIdx === -1) return;

    const prunedLog = liveMatch.eventLog.slice(0, lastRallyStartIdx + 1);
    const nextLiveMatch = rebuildLiveMatch(prunedLog, liveMatch.activeProjectId);
    if (!nextLiveMatch) return;

    set({ liveMatch: nextLiveMatch });
  },

  clearCurrentRallyPoint: () => {
    const liveMatch = get().liveMatch;
    const availability = getCurrentRallyCorrectionAvailability(liveMatch).clearAwardedPoint;
    if (!liveMatch || !availability.canApply) {
      return createActionResult(false, availability.reason, availability.eventType);
    }

    const nextLiveMatch = rebuildLiveMatch(liveMatch.eventLog.slice(0, -1), liveMatch.activeProjectId);
    if (!nextLiveMatch) {
      return createActionResult(false, 'replay_unavailable', availability.eventType);
    }

    set({ liveMatch: nextLiveMatch });

    return createActionResult(true, undefined, availability.eventType);
  },

  reopenCurrentRally: () => {
    const liveMatch = get().liveMatch;
    const availability = getCurrentRallyCorrectionAvailability(liveMatch).reopenRally;
    if (!liveMatch || !availability.canApply) {
      return createActionResult(false, availability.reason, availability.eventType);
    }

    const nextLiveMatch = rebuildLiveMatch(liveMatch.eventLog.slice(0, -1), liveMatch.activeProjectId);
    if (!nextLiveMatch) {
      return createActionResult(false, 'replay_unavailable', availability.eventType);
    }

    set({ liveMatch: nextLiveMatch });

    return createActionResult(true, undefined, availability.eventType);
  },

  replaceLiveMatchEvents: (eventLog) => {
    const liveMatch = get().liveMatch;
    if (!liveMatch) {
      return false;
    }

    const nextLiveMatch = rebuildLiveMatch(eventLog, liveMatch.activeProjectId);
    if (!nextLiveMatch) {
      return false;
    }

    set((state) => ({ liveMatch: nextLiveMatch, eventLogRevision: state.eventLogRevision + 1 }));
    return true;
  },

  resetLiveMatch: () => {
    set({ liveMatch: null, activeConfig: null, undoStack: [], redoStack: [] });
  },

  pushUndoEntry: (entry) => {
    set((state) => ({
      undoStack: [...state.undoStack, createUndoEntry(entry)],
    }));
  },

  shiftUndoStackForInsertion: (insertedAt) => {
    set((state) => ({ undoStack: shiftUndoEntriesForInsertion(state.undoStack, insertedAt) }));
  },

  realignUndoStack: (previousLog, nextLog) => {
    set((state) => ({ undoStack: realignUndoEntries(state.undoStack, previousLog, nextLog) }));
  },

  clearUndoStack: () => {
    set({ undoStack: [] });
  },

  performGroupedUndo: () => {
    const liveMatch = get().liveMatch;
    const undoStack = get().undoStack;

    if (!liveMatch) {
      return createActionResult(false, 'no_supported_action');
    }

    const availability = getGroupedUndoAvailability(liveMatch, undoStack);
    if (!availability.canApply) {
      return createActionResult(false, availability.reason);
    }

    const result = buildGroupedUndoResult(liveMatch, undoStack);
    if (!result) {
      if (import.meta.env.DEV) {
        console.warn('[undo] performGroupedUndo: no undo result available', {
          undoStackSize: undoStack.length,
          eventLogSize: liveMatch.eventLog.length,
        });
      }

      return createActionResult(false, 'no_supported_action');
    }

    if (import.meta.env.DEV) {
      const d = result.diagnostics;
      if (d.wasStaleEntry) {
        console.warn('[undo] stale undo stack entry - fell back to undoLastPoint', { label: d.stackLabel });
      }

      console.info('[undo] performGroupedUndo', {
        source: d.source,
        removedEventCount: d.removedEventCount,
        label: d.stackLabel,
      });
    }

    const nextLiveMatch = rebuildLiveMatch(result.nextEventLog, liveMatch.activeProjectId);
    if (!nextLiveMatch) {
      return createActionResult(false, 'replay_unavailable');
    }

    const redoEntry = createRedoEntry(liveMatch.eventLog, result.nextEventLog);
    set((state) => ({
      liveMatch: nextLiveMatch,
      undoStack: result.nextStack,
      redoStack: redoEntry ? [...state.redoStack, redoEntry].slice(-MAX_REDO_ENTRIES) : state.redoStack,
    }));

    return createActionResult(true);
  },

  performRedo: () => {
    const { liveMatch, redoStack } = get();
    const entry = redoStack.at(-1);
    if (!liveMatch || !entry) {
      return createActionResult(false, 'no_supported_action');
    }
    if (!isRedoEntryApplicable(entry, liveMatch.eventLog)) {
      // Something was recorded after the undo: what it took away can no longer be put back.
      set({ redoStack: [] });
      return createActionResult(false, 'no_supported_action');
    }
    const nextLiveMatch = rebuildLiveMatch(applyRedo(entry, liveMatch.eventLog), liveMatch.activeProjectId);
    if (!nextLiveMatch) {
      return createActionResult(false, 'replay_unavailable');
    }
    set((state) => ({
      liveMatch: nextLiveMatch,
      redoStack: state.redoStack.slice(0, -1),
      // Undo takes the same events away again.
      undoStack: [...state.undoStack, createUndoEntry({ eventCountBefore: entry.baseLength, label: 'redo', actionType: 'redo' })],
    }));
    return createActionResult(true);
  },
}));

// Persist the open match's undo stack whenever it changes (restored in syncWithProject).
useScoutingStore.subscribe((state, previous) => {
  if (state.undoStack === previous.undoStack || !state.liveMatch) {
    return;
  }
  saveUndoStack(state.liveMatch.activeProjectId, state.liveMatch.eventLog, state.undoStack);
});
