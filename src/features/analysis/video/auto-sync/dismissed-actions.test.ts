import { describe, expect, it } from 'vitest';
import { dismiss, emptyHistory, isDismissed, redo, restoreAll, undo, withoutDismissed } from './dismissed-actions';

describe('removed detected actions', () => {
  it('removes an action, takes it back and does it again', () => {
    const first = dismiss(emptyHistory(), 70);
    expect(first.current).toEqual([70]);
    const second = dismiss(first, 120);
    expect(second.current).toEqual([70, 120]);
    const back = undo(second);
    expect(back.current).toEqual([70]);
    expect(redo(back).current).toEqual([70, 120]);
    expect(undo(undo(back)).current).toEqual([]);
    // Nothing more to take back, nothing to do again.
    expect(undo(emptyHistory())).toEqual(emptyHistory());
    expect(redo(second)).toBe(second);
  });
  it('forgets what could be done again as soon as another action is removed', () => {
    const history = dismiss(dismiss(emptyHistory(), 70), 120);
    const back = undo(history);
    expect(back.redo).toHaveLength(1);
    expect(dismiss(back, 200).redo).toEqual([]);
  });
  it('treats a time close to a removed one as the same action, and removing it twice changes nothing', () => {
    const history = dismiss(emptyHistory(), 70);
    expect(isDismissed(history.current, 70.6)).toBe(true);
    expect(isDismissed(history.current, 72)).toBe(false);
    expect(dismiss(history, 70.4)).toBe(history);
  });
  it('brings every removed action back in one step, which can be taken back as one', () => {
    const history = dismiss(dismiss(dismiss(emptyHistory(), 70), 120), 200);
    const all = restoreAll(history);
    expect(all.current).toEqual([]);
    expect(undo(all).current).toEqual([70, 120, 200]);
    expect(redo(undo(all)).current).toEqual([]);
    // Nothing removed, nothing to bring back.
    expect(restoreAll(emptyHistory())).toEqual(emptyHistory());
  });
  it('lists the found times without the removed ones, with their pauses in step', () => {
    expect(withoutDismissed([10, 70, 120], [5, 40, 9], [70])).toEqual({ times: [10, 120], quiet: [5, 9] });
    expect(withoutDismissed([10, 70], [], [70])).toEqual({ times: [10], quiet: [] });
    expect(withoutDismissed([10, 70, 120], [5, 40, 9], [70], [-1, 41, -1])).toEqual({ times: [10, 120], quiet: [5, 9], empty: [-1, -1] });
    expect(withoutDismissed([10, 70], [5, 40], [], [-1, 41])).toEqual({ times: [10, 70], quiet: [5, 40], empty: [-1, 41] });
    expect(withoutDismissed([10, 70], [1, 2], [])).toEqual({ times: [10, 70], quiet: [1, 2] });
  });
});
