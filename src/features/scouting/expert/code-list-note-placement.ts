// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MatchEvent } from '@src/domain/events/types';
import type { PointNote } from '@src/domain/video/types';

/**
 * Decides after which event of the log a general rally note (a note with no
 * touch) is shown in the code list.
 *
 * A note written during live scouting is placed by the time it was written:
 * after the last event that came before it, or, when that event belongs to a
 * rally still being played at that moment, at the end of that rally. This
 * keeps a note written between two rallies after the rally it was about, even
 * when it was saved with the number of the next rally (older versions did).
 *
 * A note newer than every event (written during the rally in progress, or
 * later from Video analysis) is matched by set and rally number instead and
 * returns undefined when no ended rally matches: the caller keeps it at the end.
 *
 * Returns a map from note id to the event index after which the note goes.
 */
export function resolveRallyNoteAnchors(
  eventLog: readonly MatchEvent[],
  notes: readonly PointNote[],
): Map<string, number> {
  const anchors = new Map<string, number>();

  // For each event index: index of the event that closes the rally open after it
  // (or -1 when no rally is open, or it never closes).
  const closingIndexAfter: number[] = new Array(eventLog.length).fill(-1);
  let openSince: number[] = [];
  let rallyOpen = false;
  eventLog.forEach((event, index) => {
    if (event.type === 'rally_started') rallyOpen = true;
    if (event.type === 'rally_ended' || event.type === 'set_ended') {
      openSince.forEach((i) => { closingIndexAfter[i] = index; });
      openSince = [];
      rallyOpen = false;
      return;
    }
    if (rallyOpen) openSince.push(index);
  });
  const stillOpen = new Set(openSince);

  const rallyEndByKey = new Map<string, number>();
  eventLog.forEach((event, index) => {
    if (event.type === 'rally_ended') {
      if (event.rallyNumber !== undefined) rallyEndByKey.set(`${event.setNumber}:${event.rallyNumber}`, index);
    }
  });

  for (const note of notes) {
    if (note.touchId) continue;
    const createdAt = note.createdAt;
    if (typeof createdAt === 'number' && Number.isFinite(createdAt)) {
      let lastBefore = -1;
      let hasLater = false;
      eventLog.forEach((event, index) => {
        if (typeof event.createdAt !== 'number') return;
        if (event.createdAt <= createdAt) lastBefore = index;
        else hasLater = true;
      });
      if (hasLater && lastBefore >= 0) {
        if (stillOpen.has(lastBefore)) {
          // Written during the rally being played now: stays at the end.
          continue;
        }
        const closing = closingIndexAfter[lastBefore];
        anchors.set(note.id, closing >= 0 ? closing : lastBefore);
        continue;
      }
    }
    const byKey = rallyEndByKey.get(`${note.setNumber}:${note.rallyNumber}`);
    if (byKey !== undefined) anchors.set(note.id, byKey);
  }

  return anchors;
}

/**
 * Rally a new general note belongs to. Between two rallies (no rally being
 * played and no touch yet) the note is about the rally that just ended, not
 * about the next one.
 */
export function getRallyForNewNote(input: {
  eventLog: readonly MatchEvent[];
  isRallyActive: boolean;
  currentSetNumber: number;
  currentRallyNumber: number;
}): { setNumber: number; rallyNumber: number } {
  const fallback = { setNumber: input.currentSetNumber, rallyNumber: input.currentRallyNumber };
  if (input.isRallyActive) return fallback;
  for (let i = input.eventLog.length - 1; i >= 0; i -= 1) {
    const event = input.eventLog[i];
    if (event.type === 'rally_started' || event.type === 'set_started') return fallback;
    if (event.type === 'rally_ended' && event.setNumber === input.currentSetNumber) {
      return { setNumber: event.setNumber, rallyNumber: event.rallyNumber ?? input.currentRallyNumber - 1 };
    }
  }
  return fallback;
}
