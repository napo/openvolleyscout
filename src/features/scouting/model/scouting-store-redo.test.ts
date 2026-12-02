import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { replayLiveMatchFromEvents } from './replay';
import { useScoutingStore } from './scouting-store';

describe('Undo and Redo in the scouting store', () => {
  it('undoes step by step and redoes back to the same match', () => {
    const text = readFileSync(resolve(__dirname, '../../../../public/samples/demo-melodic-spikers-hollywood-blockers.dvw'), 'latin1');
    const project = mapDataVolleyMatchToOvsProject(parseDataVolleyFile(text, {} as never), {}).project;
    let seen = 0;
    const end = project.events.findIndex((event) => event.type === 'rally_ended' && ++seen === 4);
    const start = replayLiveMatchFromEvents(project.metadata.id, project.events.slice(0, end + 1))!;
    useScoutingStore.setState({ liveMatch: start, undoStack: [], redoStack: [] });
    const store = useScoutingStore.getState();

    expect(store.performGroupedUndo().ok).toBe(true);
    expect(useScoutingStore.getState().performGroupedUndo().ok).toBe(true);
    const afterTwo = useScoutingStore.getState().liveMatch!.eventLog.length;
    expect(afterTwo).toBeLessThan(start.eventLog.length);

    expect(useScoutingStore.getState().performRedo().ok).toBe(true);
    expect(useScoutingStore.getState().performRedo().ok).toBe(true);
    expect(useScoutingStore.getState().liveMatch!.eventLog.map((event) => event.id)).toEqual(start.eventLog.map((event) => event.id));
    // Nothing left to redo, and an undo still works after a redo.
    expect(useScoutingStore.getState().performRedo().ok).toBe(false);
    expect(useScoutingStore.getState().performGroupedUndo().ok).toBe(true);
  });
});
