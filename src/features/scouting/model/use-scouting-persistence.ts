import { useCallback, useEffect, useRef } from 'react';
import { useAppStore } from '@src/app/store/app-store';
import type { MatchProject } from '@src/domain/match/types';
import { matchRepository } from '@src/infrastructure/repositories';
import { useScoutingStore } from './scouting-store';
import { isProjectSyncedWithLiveMatch, syncProjectWithLiveMatch } from './session';
import { isScoutingHeldElsewhere } from '@src/features/sync/cloud/ScoutingLockGate';

const MAX_SAVES_OF_ONE_LIVE_MATCH = 3;

/**
 * The match as it must be saved from the scouting screen: the copy at hand
 * with the events being scouted. The copy on screen lags behind the live
 * match while a save is under way, so a save of something else (the video
 * position, a note) made from it alone would write back rallies just undone
 * or codes just deleted.
 */
export function withLiveMatchEvents(project: MatchProject): MatchProject {
  const liveMatch = useScoutingStore.getState().liveMatch;
  if (!liveMatch || liveMatch.activeProjectId !== project.metadata.id) {
    return project;
  }
  // Another device scouts this match: this one follows it and has nothing of its own to save.
  if (isScoutingHeldElsewhere(project.metadata.id)) {
    return project;
  }

  return { ...syncProjectWithLiveMatch(project, liveMatch), updatedAt: project.updatedAt };
}

/**
 * Keeps the live match in step with the open match. The first time a match
 * is shown the live match is built from it. After that every new copy of the
 * same match comes from a save made on this screen, which is never newer
 * than the live match, so the live match stays as it is; the exception is a
 * match scouted on another device, which this screen only follows.
 */
export function useLiveMatchFromProject(activeProject: MatchProject | null) {
  const syncWithProject = useScoutingStore((state) => state.syncWithProject);
  const shownProjectIdRef = useRef<string | null>(null);

  useEffect(() => {
    const projectId = activeProject?.metadata.id ?? null;
    const isSavedCopy = projectId !== null
      && shownProjectIdRef.current === projectId
      && !isScoutingHeldElsewhere(projectId);
    shownProjectIdRef.current = projectId;
    syncWithProject(activeProject, { preferLiveMatch: isSavedCopy });
  }, [activeProject, syncWithProject]);
}

export function useScoutingPersistence(activeProject: MatchProject | null) {
  const setActiveProject = useAppStore((state) => state.setActiveProject);
  const liveMatch = useScoutingStore((state) => state.liveMatch);
  const eventLogRevision = useScoutingStore((state) => state.eventLogRevision);
  const pendingPersistenceRef = useRef<MatchProject | null>(null);
  const isPersistingRef = useRef(false);
  const savedRevisionRef = useRef(eventLogRevision);
  // Saves asked for the same live match: a guard against saving for ever
  // should a saved copy never compare equal to the live match.
  const saveAttemptsRef = useRef<{ liveMatch: unknown; count: number }>({ liveMatch: null, count: 0 });

  const flushPersistence = useCallback(async () => {
    if (isPersistingRef.current) {
      return;
    }

    isPersistingRef.current = true;

    try {
      while (pendingPersistenceRef.current) {
        const nextProject = pendingPersistenceRef.current;
        pendingPersistenceRef.current = null;

        const persistedProject = await matchRepository.update(nextProject);

        // A newer save is waiting: it brings the match on screen up to date.
        if (pendingPersistenceRef.current) {
          continue;
        }
        // The scout opened another match meanwhile: leave it on screen.
        if (useAppStore.getState().activeProject?.metadata.id !== persistedProject.metadata.id) {
          continue;
        }

        // The match on screen must always become the one just saved, also when
        // the storage gave it a later time than asked (after an undo the last
        // event is older than the saved match). Otherwise the screen keeps the
        // match as it was before the undo, and the next save made from it (the
        // video position, a note) brings the undone rallies back.
        // update() returns a fresh copy of what it stored: no need to copy it again
        // after every scouted touch.
        setActiveProject(persistedProject, { owned: true });
      }
    } finally {
      isPersistingRef.current = false;
    }
  }, [setActiveProject]);

  useEffect(() => {
    if (!activeProject || !liveMatch) {
      return;
    }

    if (activeProject.metadata.id !== liveMatch.activeProjectId) {
      return;
    }

    // Another device scouts this match: this one only follows it and must not save over it.
    if (isScoutingHeldElsewhere(activeProject.metadata.id)) {
      return;
    }

    // An edited code leaves the log with the same length and last event: it
    // is told apart by the revision of the event log.
    const hasUnsavedEdit = savedRevisionRef.current !== eventLogRevision;
    if (!hasUnsavedEdit && isProjectSyncedWithLiveMatch(activeProject, liveMatch)) {
      return;
    }

    if (saveAttemptsRef.current.liveMatch !== liveMatch || hasUnsavedEdit) {
      saveAttemptsRef.current = { liveMatch, count: 0 };
    }
    saveAttemptsRef.current.count += 1;
    if (saveAttemptsRef.current.count > MAX_SAVES_OF_ONE_LIVE_MATCH) {
      return;
    }

    savedRevisionRef.current = eventLogRevision;
    const nextProject = syncProjectWithLiveMatch(activeProject, liveMatch);
    pendingPersistenceRef.current = {
      ...nextProject,
      // Always later than the copy it replaces: after an undo, a deleted or an
      // edited code the last event is not newer than the saved match, and the
      // change would look like no change at all (cloud sync compares times).
      updatedAt: Math.max(nextProject.updatedAt ?? 0, (activeProject.updatedAt ?? 0) + 1),
    };

    void flushPersistence();
  }, [activeProject, eventLogRevision, flushPersistence, liveMatch]);
}
