// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Playing a list of actions as one sequence. Each action is shown from "before" seconds ahead of
 * it to "after" seconds past it, as the user set. Neighbouring actions of a rally are often 1-4 s
 * apart, so their clips overlap: they are merged into one continuous segment instead of jumping
 * back a few seconds for every action.
 */

export interface PlaylistItem {
  touchId: string;
  /** Position of the action in the video, in seconds. */
  seconds: number;
}

export interface PlaylistSegment {
  start: number;
  end: number;
  /** Actions in the segment, in list order, with their own clip start. */
  items: Array<PlaylistItem & { clipStart: number }>;
}

/** Two clips closer than this are played as one: a seek would cost more than the gap. */
export const SEGMENT_JOIN_GAP_SECONDS = 0.5;
/** A clip lasts at least this long, even with no padding at all. */
export const MIN_CLIP_SECONDS = 1;

/** The window of one action: the same before/after padding the user chose. */
export function clipWindow(seconds: number, before: number, after: number): { start: number; end: number } {
  const start = Math.max(0, seconds - before);
  return { start, end: Math.max(seconds + after, start + MIN_CLIP_SECONDS) };
}

/**
 * Consecutive actions (in list order) whose clips overlap or touch become one segment. An action
 * that starts before the current segment (list sorted by athlete, or another set) opens a new one.
 */
export function buildPlaylistSegments(items: readonly PlaylistItem[], before: number, after: number): PlaylistSegment[] {
  const segments: PlaylistSegment[] = [];
  for (const item of items) {
    const window = clipWindow(item.seconds, before, after);
    const current = segments[segments.length - 1];
    if (current && window.start >= current.start && window.start <= current.end + SEGMENT_JOIN_GAP_SECONDS) {
      current.end = Math.max(current.end, window.end);
      current.items.push({ ...item, clipStart: window.start });
      continue;
    }
    segments.push({ start: window.start, end: window.end, items: [{ ...item, clipStart: window.start }] });
  }
  return segments;
}

/** The action being shown at `time`: the last one whose clip has started. */
export function activeSegmentItem(segment: PlaylistSegment, time: number): string {
  let active = segment.items[0].touchId;
  for (const item of segment.items) {
    if (item.clipStart <= time + 0.05) active = item.touchId;
  }
  return active;
}

export type PlaylistPhase = 'seeking' | 'playing';

export interface PlaylistTick {
  /** Current video position, null while unknown. */
  time: number | null;
  /** The player is still looking for the position asked. */
  seeking: boolean;
  /** Milliseconds since the seek to the segment start was asked. */
  sinceSeekMs: number;
}

export type PlaylistStep =
  | { action: 'wait' }
  | { action: 'started' }
  | { action: 'reseek' }
  | { action: 'segment-ended' };

/** After this long without reaching the segment, the seek is asked once more. */
export const RESEEK_AFTER_MS = 6000;

/**
 * One step of the sequence, driven by the video position instead of the wall clock: the
 * countdown of a segment starts only when the video really is inside it, and the segment ends when
 * the video reaches its end - however long the seek or the buffering took.
 */
export function stepPlaylist(segment: PlaylistSegment, phase: PlaylistPhase, tick: PlaylistTick, reseeked: boolean): PlaylistStep {
  if (tick.time === null || tick.seeking) {
    return !tick.seeking && !reseeked && tick.sinceSeekMs > RESEEK_AFTER_MS ? { action: 'reseek' } : { action: 'wait' };
  }
  const inside = tick.time >= segment.start - SEGMENT_JOIN_GAP_SECONDS && tick.time < segment.end;
  if (phase === 'seeking') {
    if (inside) return { action: 'started' };
    if (tick.time >= segment.end && tick.time < segment.end + 2) return { action: 'segment-ended' };
    return !reseeked && tick.sinceSeekMs > RESEEK_AFTER_MS ? { action: 'reseek' } : { action: 'wait' };
  }
  return tick.time >= segment.end ? { action: 'segment-ended' } : { action: 'wait' };
}

/**
 * The segment that follows the last action played, built from the list as it is now: a filter
 * changed during playback makes the sequence continue on the new selection.
 */
export function nextSegmentAfter(
  items: readonly PlaylistItem[],
  lastTouchId: string | null,
  before: number,
  after: number,
): PlaylistSegment | null {
  const index = lastTouchId === null ? -1 : items.findIndex((item) => item.touchId === lastTouchId);
  const rest = items.slice(index + 1);
  return buildPlaylistSegments(rest, before, after)[0] ?? null;
}
