// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The sequence of actions the user chose by hand (instead of a column order): playing, the video clips
 * and the shared playlist all follow it. It is a list of action ids; an action that is not in it
 * (new, or let in by a filter change) goes to the end in the order it had.
 */

export function applyVideoSequence<E>(entries: readonly E[], sequence: readonly string[] | null, idOf: (entry: E) => string): E[] {
  if (!sequence || sequence.length === 0) return [...entries];
  const position = new Map(sequence.map((id, index) => [id, index] as const));
  const keyed = entries.map((entry, index) => ({ entry, index, rank: position.get(idOf(entry)) ?? Number.POSITIVE_INFINITY }));
  keyed.sort((left, right) => (left.rank === right.rank ? left.index - right.index : left.rank - right.rank));
  return keyed.map((row) => row.entry);
}

/**
 * One action up (negative) or down (positive) in the list as it is shown now. The sequence starts from
 * what is shown, so the first move changes nothing else. Null when the action cannot move that way.
 */
export function moveInVideoSequence(shownIds: readonly string[], id: string, delta: -1 | 1, stepsToEdge = false): string[] | null {
  const index = shownIds.indexOf(id);
  if (index < 0) return null;
  const target = stepsToEdge ? (delta < 0 ? 0 : shownIds.length - 1) : index + delta;
  if (target < 0 || target >= shownIds.length || target === index) return null;
  const next = [...shownIds];
  next.splice(index, 1);
  next.splice(target, 0, id);
  return next;
}

const KEY_PREFIX = 'ovs.videoSequence.';

export function readVideoSequence(scope: string): string[] | null {
  try {
    const raw = window.localStorage.getItem(KEY_PREFIX + scope);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) && parsed.every((id) => typeof id === 'string') && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function saveVideoSequence(scope: string, sequence: readonly string[] | null) {
  try {
    if (sequence && sequence.length > 0) window.localStorage.setItem(KEY_PREFIX + scope, JSON.stringify(sequence));
    else window.localStorage.removeItem(KEY_PREFIX + scope);
  } catch { /* storage unavailable */ }
}
