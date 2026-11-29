// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useAppStore } from '@src/app/store/app-store';
import type { MatchEvent } from '@src/domain/events/types';
import type { MatchProject } from '@src/domain/match/types';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { matchProjectDb } from '@src/infrastructure/db/match-project-db';
import { matchRepository } from '@src/infrastructure/repositories/match-repository';
import { deleteTouchFromEventLog } from '../expert/code-list-mutations';
import { useScoutingStore } from './scouting-store';
import { useLiveMatchFromProject, useScoutingPersistence, withLiveMatchEvents } from './use-scouting-persistence';

const ROOT = resolve(__dirname, '../../../..');

/** A match being scouted: the first rallies of a real match, saved a moment ago. */
function scoutedProject(rallies: number): MatchProject {
  const text = readFileSync(resolve(ROOT, 'public/samples/demo-melodic-spikers-hollywood-blockers.dvw'), 'latin1');
  const project = mapDataVolleyMatchToOvsProject(parseDataVolleyFile(text, {} as never), {}).project;
  let seen = 0;
  const end = project.events.findIndex((event) => event.type === 'rally_ended' && ++seen === rallies);
  // Scouted now: every event a second after the one before, the last one just made.
  const startedAt = Date.now() - (end + 1) * 1000;
  const events = project.events.slice(0, end + 1).map((event, index) => ({ ...event, createdAt: startedAt + index * 1000 }));
  return { ...project, phase: 'scouting', events, scoutingSession: undefined, updatedAt: startedAt + end * 1000 };
}

/** What the scouting screen mounts: the save of the live match and the live match of the open match. */
function ScoutingScreen() {
  const activeProject = useAppStore((state) => state.activeProject);
  useScoutingPersistence(activeProject);
  useLiveMatchFromProject(activeProject);
  return null;
}

const liveEvents = () => useScoutingStore.getState().liveMatch!.eventLog;
const shownEvents = () => useAppStore.getState().activeProject!.events;
const storedEvents = async (id: string) => (await matchRepository.getById(id))!.events;
const ids = (events: readonly MatchEvent[]) => events.map((event) => event.id);

async function openMatch(rallies = 6) {
  const saved = await matchRepository.create(scoutedProject(rallies));
  act(() => useAppStore.getState().setActiveProject(saved));
  render(<ScoutingScreen />);
  await waitFor(() => expect(useScoutingStore.getState().liveMatch?.eventLog.length).toBe(saved.events.length));
  // The first save (the session worked out from the events) has settled.
  await waitFor(async () => expect((await matchRepository.getById(saved.metadata.id))?.scoutingSession?.isSetStarted).toBe(true));
  await waitFor(() => expect(useAppStore.getState().activeProject?.scoutingSession?.isSetStarted).toBe(true));
  return saved;
}

/**
 * What the video panel of the scouting screen does every five seconds: it saves
 * the playback position in the match it was given and puts the saved match on screen.
 */
async function saveVideoPosition(seconds: number) {
  const shown = withLiveMatchEvents(useAppStore.getState().activeProject!);
  const stored = await matchRepository.update({
    ...shown,
    videoAnalysis: { ...(shown.videoAnalysis ?? {}), lastPlaybackPositionSeconds: seconds, updatedAt: Date.now() } as never,
    updatedAt: Date.now(),
  });
  act(() => useAppStore.getState().setActiveProject(stored));
}

beforeEach(async () => {
  await Promise.all(matchProjectDb.tables.map((table) => table.clear()));
  localStorage.clear();
  useScoutingStore.getState().resetLiveMatch();
});
afterEach(() => {
  cleanup();
  useAppStore.getState().closeProject();
});

describe('saving the match while scouting', () => {
  it('shows the match as it is after an undo, not as it was before', async () => {
    const saved = await openMatch();
    const before = saved.events.length;

    act(() => { useScoutingStore.getState().performGroupedUndo(); });
    const after = liveEvents().length;
    expect(after).toBeLessThan(before);

    await waitFor(async () => expect((await storedEvents(saved.metadata.id)).length).toBe(after));
    // The match on screen is what the video panel and the notes save from.
    await waitFor(() => expect(shownEvents().length).toBe(after));
  });

  it('does not bring undone rallies back when the video position is saved (video open while scouting)', async () => {
    const saved = await openMatch();
    await saveVideoPosition(10);

    act(() => { useScoutingStore.getState().performGroupedUndo(); });
    act(() => { useScoutingStore.getState().performGroupedUndo(); });
    const afterUndo = ids(liveEvents());
    expect(afterUndo.length).toBeLessThan(saved.events.length);
    await waitFor(async () => expect(ids(await storedEvents(saved.metadata.id))).toEqual(afterUndo));

    await saveVideoPosition(15);

    await waitFor(() => expect(ids(shownEvents())).toEqual(afterUndo));
    expect(ids(liveEvents())).toEqual(afterUndo);
    expect(ids(await storedEvents(saved.metadata.id))).toEqual(afterUndo);
  });

  it('keeps the live match when an older copy of the match comes back from a save', async () => {
    const saved = await openMatch();
    const beforeUndo = useAppStore.getState().activeProject!;

    act(() => { useScoutingStore.getState().performGroupedUndo(); });
    const afterUndo = ids(liveEvents());

    // A save started before the undo ends after it and puts its copy on screen.
    const stale = await matchRepository.update({ ...beforeUndo, updatedAt: Date.now() });
    act(() => useAppStore.getState().setActiveProject(stale));

    // The undone rally stays undone, on screen and in the saved match.
    expect(ids(liveEvents())).toEqual(afterUndo);
    await waitFor(async () => expect(ids(await storedEvents(saved.metadata.id))).toEqual(afterUndo));
    await waitFor(() => expect(ids(shownEvents())).toEqual(afterUndo));
    expect(ids(liveEvents())).toEqual(afterUndo);
  });

  it('keeps a code deleted from the list deleted (video open while scouting)', async () => {
    const saved = await openMatch();
    await saveVideoPosition(10);
    const log = liveEvents();
    // The last touch of the last rally, as in the report: the point and the end of the rally follow it.
    const touchIndex = log.map((event) => event.type).lastIndexOf('touch_recorded');
    const deleted = log[touchIndex];

    act(() => { useScoutingStore.getState().replaceLiveMatchEvents(deleteTouchFromEventLog(log, touchIndex)); });
    expect(ids(liveEvents())).not.toContain(deleted.id);
    await waitFor(async () => expect(ids(await storedEvents(saved.metadata.id))).not.toContain(deleted.id));

    await saveVideoPosition(15);

    await waitFor(() => expect(ids(shownEvents())).not.toContain(deleted.id));
    expect(ids(liveEvents())).not.toContain(deleted.id);
    expect(ids(await storedEvents(saved.metadata.id))).not.toContain(deleted.id);
  });

  it('saves a code edited in the list, which changes neither the length of the log nor its last event', async () => {
    const saved = await openMatch();
    const log = liveEvents();
    const touchIndex = log.findIndex((event) => event.type === 'touch_recorded' && event.touch.skill === 'receive');
    const edited = log.map((event, index) => (
      index === touchIndex && event.type === 'touch_recorded'
        ? { ...event, touch: { ...event.touch, evaluation: event.touch.evaluation === '-' ? '+' as const : '-' as const } }
        : event
    ));
    const expected = (edited[touchIndex] as Extract<MatchEvent, { type: 'touch_recorded' }>).touch.evaluation;

    act(() => { useScoutingStore.getState().replaceLiveMatchEvents(edited); });

    await waitFor(async () => {
      const event = (await storedEvents(saved.metadata.id))[touchIndex];
      expect(event.type === 'touch_recorded' && event.touch.evaluation).toBe(expected);
    });
  });
});
