// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import { DetectedActionsPanel } from './DetectedActionsPanel';

afterEach(cleanup);

const entries = [
  { seconds: 30 },
  { seconds: 70, pause: { kind: 'timeout' as const, confirmed: false } },
  { seconds: 120, serve: { videoSeconds: 121, code: '*09SQ+', setNumber: 1, rallyNumber: 3 } },
];
const rows = () => screen.getAllByRole('button').filter((button) => button.className.includes('live-video-actions__row'));
const panel = (props: Partial<Parameters<typeof DetectedActionsPanel>[0]> = {}) => (
  <I18nProvider><DetectedActionsPanel entries={entries} getCurrentSeconds={() => 80} onJump={vi.fn()} onClose={vi.fn()} {...props} /></I18nProvider>
);

describe('floating list of detected actions', () => {
  it('lists every action with what was found, over nothing: no backdrop, not a modal dialog', () => {
    render(panel());
    expect(rows()).toHaveLength(3);
    expect(document.body.textContent).toContain('*09SQ+');
    expect(document.querySelector('.point-note-backdrop')).toBeNull();
    expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBe('false');
  });
  it('says what each action may be, and how long the picture stood still before it', () => {
    render(panel({ entries: [{ seconds: 30, quietSeconds: 12 }, { seconds: 400, quietSeconds: 190, pause: { kind: 'setBreak' as const, confirmed: false } }, entries[2]] }));
    expect(document.body.textContent).toContain('Possible start of action');
    expect(document.body.textContent).toContain('Possible end / start of set');
    expect(document.body.textContent).toContain('12 s pause');
    expect(document.body.textContent).toContain('190 s pause');
    // A scouted serve names the action by its code instead.
    expect(document.body.textContent).toContain('*09SQ+');
  });
  it('removes an action with its button or the Delete key, and takes it back or does it again with the keyboard', () => {
    const onRemove = vi.fn();
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    render(panel({ onRemove, onUndo, onRedo, canUndo: true, canRedo: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove the action at 1:10' }));
    expect(onRemove).toHaveBeenCalledWith(70);
    // Delete on the focused row removes it and the focus goes to a neighbour, so the keyboard can go on.
    fireEvent.keyDown(rows()[2], { key: 'Delete' });
    expect(onRemove).toHaveBeenLastCalledWith(120);
    fireEvent.keyDown(rows()[0], { key: 'z', ctrlKey: true });
    expect(onUndo).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(rows()[0], { key: 'z', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(rows()[0], { key: 'y', ctrlKey: true });
    expect(onRedo).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(2);
  });
  it('offers to bring every removed action back only while some are removed', () => {
    const onRestoreAll = vi.fn();
    const { rerender } = render(panel({ onRestoreAll, removedCount: 0 }));
    expect(screen.queryByRole('button', { name: /bring back all/i })).toBeNull();
    rerender(panel({ onRestoreAll, removedCount: 3 }));
    fireEvent.click(screen.getByRole('button', { name: 'Bring back all removed (3)' }));
    expect(onRestoreAll).toHaveBeenCalledTimes(1);
  });
  it('has nothing to take back or do again at first', () => {
    render(panel({ onRemove: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn() }));
    expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Redo' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('opens on the current action, moves with the arrow keys and stays open after a jump', () => {
    const onJump = vi.fn();
    const onClose = vi.fn();
    render(panel({ onJump, onClose }));
    expect(document.activeElement).toBe(rows()[1]);
    fireEvent.keyDown(rows()[1], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows()[2]);
    fireEvent.keyDown(rows()[2], { key: 'Home' });
    expect(document.activeElement).toBe(rows()[0]);
    fireEvent.click(rows()[2]);
    expect(onJump).toHaveBeenCalledWith(120);
    expect(onClose).not.toHaveBeenCalled();
  });
  it('closes only when the person closes it, and a click outside does not', () => {
    const onClose = vi.fn();
    render(panel({ onClose }));
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('can be moved by its title bar', () => {
    render(panel());
    const bar = document.querySelector('.live-video-actions__bar') as HTMLElement;
    const element = screen.getByRole('dialog');
    const before = element.style.left;
    fireEvent.pointerDown(bar, { button: 0, clientX: 100, clientY: 20 });
    fireEvent(window, new MouseEvent('pointermove', { clientX: 40, clientY: 60 }));
    fireEvent(window, new MouseEvent('pointerup'));
    expect(element.style.left).not.toBe(before === '' ? undefined : '');
    expect(element.style.top).not.toBe('');
  });
});
