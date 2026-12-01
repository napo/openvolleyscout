// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useVideoPlaybackShortcut } from './use-video-playback-shortcut';

afterEach(cleanup);

const space = () => new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true });
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('scouting video shortcut while the screen is busy', () => {
  it('counts the presses made during a freeze as one press', async () => {
    const togglePlay = vi.fn();
    renderHook(() => useVideoPlaybackShortcut(true, togglePlay));
    // Three presses made while nothing could be handled: they reach the app together, later.
    const queued = [space(), space(), space()];
    await later(5);
    queued.forEach((event) => window.dispatchEvent(event));
    expect(togglePlay).toHaveBeenCalledTimes(1);
    // Every one of them is still taken by the shortcut, so none activates a focused button.
    expect(queued.every((event) => event.defaultPrevented)).toBe(true);
  });

  it('takes each press on a responsive screen, also in quick succession', async () => {
    const togglePlay = vi.fn();
    renderHook(() => useVideoPlaybackShortcut(true, togglePlay));
    window.dispatchEvent(space());
    await later(5);
    window.dispatchEvent(space());
    await later(5);
    window.dispatchEvent(space());
    expect(togglePlay).toHaveBeenCalledTimes(3);
  });

  it('also takes the release of Space, so a focused button is not pressed again', () => {
    renderHook(() => useVideoPlaybackShortcut(true, vi.fn()));
    const button = document.createElement('button');
    document.body.appendChild(button);
    const release = new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true, cancelable: true });
    button.dispatchEvent(release);
    expect(release.defaultPrevented).toBe(true);
    const input = document.createElement('input');
    document.body.appendChild(input);
    const typed = new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true, cancelable: true });
    input.dispatchEvent(typed);
    expect(typed.defaultPrevented).toBe(false);
  });
});
