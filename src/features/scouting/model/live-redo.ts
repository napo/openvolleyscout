// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MatchEvent } from '@src/domain/events/types';

/**
 * What an Undo took away, kept so Redo can put it back: the events removed from the end of the log,
 * and the log they were removed from (its length and last event), so Redo only works on that exact log.
 */
export interface LiveRedoEntry {
  baseLength: number;
  baseLastEventId: string | null;
  events: MatchEvent[];
}

/** The most Undo steps that can be redone. */
export const MAX_REDO_ENTRIES = 200;

/** The entry for an Undo that went from `before` to `after` (a start of `before`); null when nothing was removed. */
export function createRedoEntry(before: readonly MatchEvent[], after: readonly MatchEvent[]): LiveRedoEntry | null {
  if (after.length >= before.length) return null;
  for (let index = 0; index < after.length; index += 1) {
    if (after[index]?.id !== before[index]?.id) return null;
  }
  return {
    baseLength: after.length,
    baseLastEventId: after.at(-1)?.id ?? null,
    events: before.slice(after.length),
  };
}

/** Redo works only when the log is exactly the one the Undo left: anything recorded since drops it. */
export function isRedoEntryApplicable(entry: LiveRedoEntry, log: readonly MatchEvent[]): boolean {
  return log.length === entry.baseLength && (log.at(-1)?.id ?? null) === entry.baseLastEventId;
}

export function getRedoAvailable(redoStack: readonly LiveRedoEntry[], log: readonly MatchEvent[]): boolean {
  const top = redoStack.at(-1);
  return Boolean(top && isRedoEntryApplicable(top, log));
}

export function applyRedo(entry: LiveRedoEntry, log: readonly MatchEvent[]): MatchEvent[] {
  return [...log, ...entry.events];
}
