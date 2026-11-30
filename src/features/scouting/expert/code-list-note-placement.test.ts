// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { MatchEvent } from '@src/domain/events/types';
import type { PointNote } from '@src/domain/video/types';
import { getRallyForNewNote, resolveRallyNoteAnchors } from './code-list-note-placement';

function rally(rallyNumber: number, start: number): MatchEvent[] {
  return [
    { id: `rs${rallyNumber}`, type: 'rally_started', createdAt: start },
    { id: `pa${rallyNumber}`, type: 'point_awarded', createdAt: start + 1, setNumber: 1, rallyNumber, teamSide: 'home' },
    { id: `re${rallyNumber}`, type: 'rally_ended', createdAt: start + 2, setNumber: 1, rallyNumber },
  ] as MatchEvent[];
}

function note(id: string, rallyNumber: number, createdAt: number): PointNote {
  return { id, setNumber: 1, rallyNumber, homeScore: 0, awayScore: 0, tags: [], text: id, createdAt };
}

describe('resolveRallyNoteAnchors', () => {
  const log = [...rally(1, 100), ...rally(2, 200), ...rally(3, 300)];

  it('keeps a note written between rallies after the rally that just ended, even with the next rally number', () => {
    // Saved by older versions with rallyNumber 2 while rally 1 had just ended.
    const anchors = resolveRallyNoteAnchors(log, [note('n', 2, 150)]);
    expect(anchors.get('n')).toBe(2);
  });

  it('places a note written during a rally at the end of that rally', () => {
    const anchors = resolveRallyNoteAnchors(log, [note('n', 2, 200.5)]);
    expect(anchors.get('n')).toBe(5);
  });

  it('keeps a note of the rally in progress at the end', () => {
    const inProgress = [...log, { id: 'rs4', type: 'rally_started', createdAt: 400 } as MatchEvent,
      { id: 't', type: 'touch_recorded', createdAt: 402 } as unknown as MatchEvent];
    const anchors = resolveRallyNoteAnchors(inProgress, [note('n', 4, 401)]);
    expect(anchors.has('n')).toBe(false);
  });

  it('matches notes newer than every event (Video analysis) by rally number', () => {
    const anchors = resolveRallyNoteAnchors(log, [note('a', 2, 9999), note('b', 7, 9999)]);
    expect(anchors.get('a')).toBe(5);
    expect(anchors.has('b')).toBe(false);
  });
});

describe('getRallyForNewNote', () => {
  const log = [...rally(1, 100), ...rally(2, 200)];
  it('uses the rally that just ended when no rally is being played', () => {
    expect(getRallyForNewNote({ eventLog: log, isRallyActive: false, currentSetNumber: 1, currentRallyNumber: 3 }))
      .toEqual({ setNumber: 1, rallyNumber: 2 });
  });
  it('uses the current rally while it is played', () => {
    expect(getRallyForNewNote({ eventLog: log, isRallyActive: true, currentSetNumber: 1, currentRallyNumber: 3 }))
      .toEqual({ setNumber: 1, rallyNumber: 3 });
  });
});
