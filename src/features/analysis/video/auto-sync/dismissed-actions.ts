// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The detected actions the person removed from the list (a false find: a huddle, a warm-up serve), with
 * the history to take the removal back or do it again. The list of removed times belongs to the video
 * and stays on this device; the history only lasts while the app is open.
 */

/** A found time this close (in seconds) to a removed one is the same action: it stays removed when the search is done again. */
export const DISMISS_TOLERANCE_SECONDS = 1;

export interface DismissHistory {
  /** The removed times now. */
  current: readonly number[];
  /** The lists before each change, the latest last. */
  undo: ReadonlyArray<readonly number[]>;
  /** The lists that were taken back, the next one to do again last. */
  redo: ReadonlyArray<readonly number[]>;
}

export const emptyHistory = (current: readonly number[] = []): DismissHistory => ({ current, undo: [], redo: [] });

/** Removes one more action (an action that is already removed changes nothing). */
export function dismiss(history: DismissHistory, seconds: number): DismissHistory {
  if (isDismissed(history.current, seconds)) return history;
  return { current: [...history.current, seconds], undo: [...history.undo, history.current], redo: [] };
}

/** Brings every removed action back in one step (which can be taken back as one). */
export function restoreAll(history: DismissHistory): DismissHistory {
  if (history.current.length === 0) return history;
  return { current: [], undo: [...history.undo, history.current], redo: [] };
}

export function undo(history: DismissHistory): DismissHistory {
  const previous = history.undo[history.undo.length - 1];
  if (!previous) return history;
  return { current: previous, undo: history.undo.slice(0, -1), redo: [...history.redo, history.current] };
}

export function redo(history: DismissHistory): DismissHistory {
  const next = history.redo[history.redo.length - 1];
  if (!next) return history;
  return { current: next, undo: [...history.undo, history.current], redo: history.redo.slice(0, -1) };
}

export function isDismissed(removed: readonly number[], seconds: number): boolean {
  return removed.some((entry) => Math.abs(entry - seconds) <= DISMISS_TOLERANCE_SECONDS);
}

/** The found times (and how long the picture stood still before each) without the ones that were removed. */
export function withoutDismissed(
  times: readonly number[],
  quiet: readonly number[],
  removed: readonly number[],
  empty?: readonly number[],
): { times: number[]; quiet: number[]; empty?: number[] } {
  if (removed.length === 0) return { times: [...times], quiet: [...quiet], ...(empty ? { empty: [...empty] } : {}) };
  const keep = times.map((seconds) => !isDismissed(removed, seconds));
  return {
    times: times.filter((_, index) => keep[index]),
    // `quiet` is empty in a result saved by an earlier version: the same order otherwise.
    quiet: quiet.length === times.length ? quiet.filter((_, index) => keep[index]) : [],
    ...(empty ? { empty: empty.length === times.length ? empty.filter((_, index) => keep[index]) : [] } : {}),
  };
}
