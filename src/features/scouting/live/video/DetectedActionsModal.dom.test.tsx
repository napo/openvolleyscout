// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import { DetectedActionsModal } from './DetectedActionsModal';

afterEach(cleanup);

const entries = [
  { seconds: 30 },
  { seconds: 70, pause: { kind: 'timeout' as const, confirmed: false } },
  { seconds: 120, serve: { videoSeconds: 121, code: '*09SQ+', setNumber: 1, rallyNumber: 3 } },
];

describe('list of detected actions', () => {
  it('shows every action with what was found and has no backdrop of its own over the list', () => {
    const { container } = render(<I18nProvider><DetectedActionsModal entries={entries} currentSeconds={80} onJump={vi.fn()} onClose={vi.fn()} /></I18nProvider>);
    expect(screen.getAllByRole('button').filter((button) => button.className.includes('live-video-actions__row'))).toHaveLength(3);
    expect(container.ownerDocument.body.textContent).toContain('*09SQ+');
    // A separate backdrop element after the panel would cover it (grey and not clickable).
    expect(container.ownerDocument.querySelectorAll('.point-note-backdrop > .point-note-backdrop')).toHaveLength(0);
    expect(container.ownerDocument.querySelectorAll('.point-note-backdrop')).toHaveLength(1);
  });
  it('opens on the current action, moves with the arrow keys and jumps on a tap', () => {
    const onJump = vi.fn();
    const onClose = vi.fn();
    render(<I18nProvider><DetectedActionsModal entries={entries} currentSeconds={80} onJump={onJump} onClose={onClose} /></I18nProvider>);
    const rows = screen.getAllByRole('button').filter((button) => button.className.includes('live-video-actions__row'));
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[2]);
    fireEvent.keyDown(rows[2], { key: 'Home' });
    expect(document.activeElement).toBe(rows[0]);
    fireEvent.click(rows[2]);
    expect(onJump).toHaveBeenCalledWith(120);
    expect(onClose).toHaveBeenCalled();
  });
});
