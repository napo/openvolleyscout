import { describe, expect, it } from 'vitest';
import type { MatchEvent } from '@src/domain/events/types';
import { applyRedo, createRedoEntry, getRedoAvailable, isRedoEntryApplicable } from './live-redo';

const log = (...ids: string[]) => ids.map((id) => ({ id, type: 'rally_started', createdAt: 1 }) as unknown as MatchEvent);

describe('redo of an undo', () => {
  it('puts back exactly what the undo took away', () => {
    const before = log('a', 'b', 'c', 'd');
    const after = before.slice(0, 2);
    const entry = createRedoEntry(before, after)!;
    expect(entry.events.map((event) => event.id)).toEqual(['c', 'd']);
    expect(applyRedo(entry, after)).toEqual(before);
  });

  it('works only on the log the undo left', () => {
    const before = log('a', 'b', 'c');
    const entry = createRedoEntry(before, before.slice(0, 1))!;
    expect(isRedoEntryApplicable(entry, log('a'))).toBe(true);
    expect(isRedoEntryApplicable(entry, log('a', 'x'))).toBe(false);
    expect(isRedoEntryApplicable(entry, log('z'))).toBe(false);
    expect(getRedoAvailable([entry], log('a', 'x'))).toBe(false);
    expect(getRedoAvailable([], log('a'))).toBe(false);
  });

  it('is nothing when the log was not cut at its end', () => {
    expect(createRedoEntry(log('a', 'b'), log('a', 'b'))).toBeNull();
    expect(createRedoEntry(log('a', 'b', 'c'), log('a', 'x'))).toBeNull();
  });
});
