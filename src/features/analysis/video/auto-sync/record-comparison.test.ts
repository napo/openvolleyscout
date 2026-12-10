// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import { compareActionsWithRecord, recordedPlayFromReferto, recordedPlayOf } from './record-comparison';

const referto = {
  sets: [
    { scoreOwn: 25, scoreOther: 22, durationMinutes: 25 },
    { scoreOwn: 21, scoreOther: 25, durationMinutes: 24 },
  ],
} as unknown as RefertoMatch;

describe('video actions compared with the recorded play', () => {
  it('counts the points of the scoresheet and its length', () => {
    expect(recordedPlayFromReferto(referto)).toEqual({ points: 93, source: 'referto', matchMinutes: 49 });
  });

  it('falls back to the points recorded in the match', () => {
    const events = [{ type: 'point_awarded' }, { type: 'touch_recorded' }, { type: 'point_awarded' }] as never;
    expect(recordedPlayOf({ events })).toEqual({ points: 2, source: 'record', matchMinutes: null });
    expect(recordedPlayOf({ events: [] as never })).toBeNull();
  });

  it('accepts the same or more, and explains fewer only with a shorter video', () => {
    const play = recordedPlayFromReferto(referto)!;
    expect(compareActionsWithRecord(93, play)).toBe('enough');
    expect(compareActionsWithRecord(120, play)).toBe('enough');
    expect(compareActionsWithRecord(80, play, 40 * 60)).toBe('fewer-short-video');
    expect(compareActionsWithRecord(80, play, 60 * 60)).toBe('fewer');
    expect(compareActionsWithRecord(80, play)).toBe('fewer');
  });
});
