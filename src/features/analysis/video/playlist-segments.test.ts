// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  activeSegmentItem,
  buildPlaylistSegments,
  clipWindow,
  nextSegmentAfter,
  RESEEK_AFTER_MS,
  stepPlaylist,
} from './playlist-segments';

const items = [
  { touchId: 'serve', seconds: 238.4 },
  { touchId: 'reception', seconds: 240.4 },
  { touchId: 'set', seconds: 242.0 },
  { touchId: 'attack', seconds: 243.5 },
  { touchId: 'next-rally-serve', seconds: 290 },
];

describe('playlist segments', () => {
  it('keeps the before/after padding of one action', () => {
    expect(clipWindow(100, 2, 3)).toEqual({ start: 98, end: 103 });
    expect(clipWindow(1, 2, 3)).toEqual({ start: 0, end: 4 });
    expect(clipWindow(10, 0, 0)).toEqual({ start: 10, end: 11 });
  });

  it('merges the overlapping clips of a rally: no backward jump between its actions', () => {
    const segments = buildPlaylistSegments(items, 2, 3);
    expect(segments).toHaveLength(2);
    expect(segments[0].start).toBeCloseTo(236.4);
    expect(segments[0].end).toBeCloseTo(246.5);
    expect(segments[0].items.map((item) => item.touchId)).toEqual(['serve', 'reception', 'set', 'attack']);
    expect(segments[1].start).toBe(288);
  });

  it('opens a new segment when the list goes back in time', () => {
    const segments = buildPlaylistSegments([items[3], items[0]], 2, 3);
    expect(segments).toHaveLength(2);
    expect(segments[1].start).toBeCloseTo(236.4);
  });

  it('follows the action being shown inside a merged segment', () => {
    const [segment] = buildPlaylistSegments(items, 2, 3);
    expect(activeSegmentItem(segment, 237)).toBe('serve');
    expect(activeSegmentItem(segment, 238.5)).toBe('reception');
    expect(activeSegmentItem(segment, 245)).toBe('attack');
  });

  it('continues after the last action played on the list as it is now', () => {
    expect(nextSegmentAfter(items, 'attack', 2, 3)?.items[0].touchId).toBe('next-rally-serve');
    expect(nextSegmentAfter(items, null, 2, 3)?.items).toHaveLength(4);
    expect(nextSegmentAfter(items, 'next-rally-serve', 2, 3)).toBeNull();
  });
});

describe('playlist pacing', () => {
  const [segment] = buildPlaylistSegments(items, 2, 3);

  it('waits while the video is still seeking, however long it takes', () => {
    expect(stepPlaylist(segment, 'seeking', { time: 10, seeking: true, sinceSeekMs: 20_000 }, false)).toEqual({ action: 'wait' });
  });

  it('starts the segment only once the video is inside it', () => {
    expect(stepPlaylist(segment, 'seeking', { time: 10, seeking: false, sinceSeekMs: 100 }, false)).toEqual({ action: 'wait' });
    expect(stepPlaylist(segment, 'seeking', { time: 236.5, seeking: false, sinceSeekMs: 900 }, false)).toEqual({ action: 'started' });
  });

  it('asks the seek again once when the video never got there', () => {
    expect(stepPlaylist(segment, 'seeking', { time: 10, seeking: false, sinceSeekMs: RESEEK_AFTER_MS + 1 }, false)).toEqual({ action: 'reseek' });
    expect(stepPlaylist(segment, 'seeking', { time: 10, seeking: false, sinceSeekMs: RESEEK_AFTER_MS + 1 }, true)).toEqual({ action: 'wait' });
  });

  it('ends the segment from the video position, not from a timer', () => {
    expect(stepPlaylist(segment, 'playing', { time: 246, seeking: false, sinceSeekMs: 60_000 }, false)).toEqual({ action: 'wait' });
    expect(stepPlaylist(segment, 'playing', { time: 246.6, seeking: false, sinceSeekMs: 0 }, false)).toEqual({ action: 'segment-ended' });
  });
});
