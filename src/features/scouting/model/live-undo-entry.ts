export interface LiveUndoEntry {
  id: string;
  label: string;
  createdAt: number;
  actionType: string;
  eventCountBefore: number;
}

function createUndoEntryId(): string {
  return `undo-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createUndoEntry(input: Omit<LiveUndoEntry, 'id' | 'createdAt'>): LiveUndoEntry {
  return {
    id: createUndoEntryId(),
    createdAt: Date.now(),
    ...input,
  };
}

export function isValidUndoEntry(entry: LiveUndoEntry, eventLogLength: number): boolean {
  return entry.eventCountBefore < eventLogLength;
}

/**
 * Undo entries after one event was inserted at `insertedAt` (not appended):
 * every entry that cut the log at or after that point moves by one, so an
 * undo still removes exactly the events its action added and keeps the
 * inserted one (e.g. a libero exchange recorded before the current rally).
 */
export function shiftUndoEntriesForInsertion(
  stack: readonly LiveUndoEntry[],
  insertedAt: number,
): LiveUndoEntry[] {
  return stack.map((entry) => (
    entry.eventCountBefore >= insertedAt
      ? { ...entry, eventCountBefore: entry.eventCountBefore + 1 }
      : entry
  ));
}

/**
 * Undo entries after the event log was edited as a whole (a code edited,
 * deleted or inserted in the code list). An entry cuts the log before the
 * first event of its action: it follows that event to its new place, or the
 * next one of the action that is still there. An action left with no events
 * loses its entry; if the events changed order the history is dropped.
 */
export function realignUndoEntries(
  stack: readonly LiveUndoEntry[],
  previousLog: readonly { id: string }[],
  nextLog: readonly { id: string }[],
): LiveUndoEntry[] {
  const nextIndexById = new Map(nextLog.map((event, index) => [event.id, index]));
  const realigned: LiveUndoEntry[] = [];

  for (let entryIndex = 0; entryIndex < stack.length; entryIndex += 1) {
    const entry = stack[entryIndex];
    const actionEnd = stack[entryIndex + 1]?.eventCountBefore ?? previousLog.length;
    let nextIndex: number | undefined;
    for (let index = entry.eventCountBefore; index < actionEnd && nextIndex === undefined; index += 1) {
      const event = previousLog[index];
      nextIndex = event ? nextIndexById.get(event.id) : undefined;
    }
    if (nextIndex === undefined) {
      continue;
    }

    const previousCut = realigned.at(-1)?.eventCountBefore;
    if (previousCut !== undefined && nextIndex <= previousCut) {
      return [];
    }
    realigned.push(nextIndex === entry.eventCountBefore ? entry : { ...entry, eventCountBefore: nextIndex });
  }

  return realigned;
}
