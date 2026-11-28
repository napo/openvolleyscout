// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DRAFT_COMMIT_DELAY_MS, DraftTextField, flushDraftFields } from './DraftTextField';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function type(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } });
}

describe('DraftTextField', () => {
  it('shows each key at once and hands the text over once, after the pause', () => {
    const onCommit = vi.fn();
    render(<DraftTextField aria-label="note" value="" onCommit={onCommit} />);
    const field = screen.getByLabelText('note') as HTMLInputElement;
    act(() => { field.focus(); });
    for (const value of ['a', 'ab', 'abc']) {
      type(field, value);
      expect(field.value).toBe(value);
    }
    act(() => { vi.advanceTimersByTime(DRAFT_COMMIT_DELAY_MS - 1); });
    expect(onCommit).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('abc');
  });

  it('hands the text over at once on blur and on unmount', () => {
    const onCommit = vi.fn();
    const { unmount } = render(<><DraftTextField multiline aria-label="a" value="" onCommit={onCommit} /><DraftTextField aria-label="b" value="" onCommit={onCommit} /></>);
    const first = screen.getByLabelText('a');
    act(() => { first.focus(); });
    type(first, 'blurred');
    act(() => { first.blur(); });
    expect(onCommit).toHaveBeenLastCalledWith('blurred');
    type(screen.getByLabelText('b'), 'gone');
    unmount();
    expect(onCommit).toHaveBeenLastCalledWith('gone');
    act(() => { vi.runAllTimers(); });
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it('follows the owner when not focused, keeps the typing when focused', () => {
    const onCommit = vi.fn();
    const { rerender } = render(<DraftTextField aria-label="note" value="one" onCommit={onCommit} />);
    const field = screen.getByLabelText('note') as HTMLInputElement;
    rerender(<DraftTextField aria-label="note" value="reset" onCommit={onCommit} />);
    expect(field.value).toBe('reset');
    act(() => { field.focus(); });
    type(field, 'typing');
    rerender(<DraftTextField aria-label="note" value="from elsewhere" onCommit={onCommit} />);
    expect(field.value).toBe('typing');
    act(() => { vi.runAllTimers(); });
    expect(onCommit).toHaveBeenCalledWith('typing');
  });

  it('flushDraftFields hands every waiting text over synchronously', () => {
    const commits: string[] = [];
    function Owner() {
      const [value, setValue] = useState('');
      return <><DraftTextField aria-label="x" value={value} onCommit={(next) => { commits.push(next); setValue(next); }} /><output>{value}</output></>;
    }
    render(<Owner />);
    type(screen.getByLabelText('x'), 'last characters');
    act(() => { flushDraftFields(); });
    expect(commits).toEqual(['last characters']);
    expect(screen.getByRole('status').textContent).toBe('last characters');
    act(() => { vi.runAllTimers(); flushDraftFields(); });
    expect(commits).toHaveLength(1);
  });

  it('hands the text over on pagehide', () => {
    const onCommit = vi.fn();
    render(<DraftTextField aria-label="x" value="" onCommit={onCommit} />);
    type(screen.getByLabelText('x'), 'closing');
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(onCommit).toHaveBeenCalledWith('closing');
  });
});
