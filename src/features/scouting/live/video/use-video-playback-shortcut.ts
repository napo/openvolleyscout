import { useEffect, useRef } from 'react';
import { useVideoShortcutStore } from './video-shortcut-store';
import { DEFAULT_VIDEO_SHORTCUT, matchesVideoShortcut, type VideoShortcut } from './video-shortcut';

/**
 * Plain Space toggles playback outside text fields, captured before a focused
 * scouting button can activate or scroll. The configurable shortcut
 * (Ctrl+Space by default) also works while typing codes, where Space has to
 * stay a separator.
 */
export function handleVideoPlaybackShortcut(
  event: KeyboardEvent,
  togglePlay: () => void,
  shortcut: VideoShortcut = DEFAULT_VIDEO_SHORTCUT,
) {
  if (event.defaultPrevented || event.isComposing) return;

  const consume = () => {
    event.preventDefault();
    event.stopPropagation();
    // Holding the key should pause once, not repeatedly switch playback.
    if (!event.repeat) togglePlay();
  };

  if (matchesVideoShortcut(event, shortcut)) {
    if (document.querySelector('[aria-modal="true"], dialog[open]')) return;
    consume();
    return;
  }

  if (
    (event.code !== 'Space' && event.key !== ' ')
    || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
  ) return;

  const target = event.target instanceof Element ? event.target : null;
  if (
    target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"], dialog')
    || document.querySelector('[aria-modal="true"], dialog[open]')
  ) return;

  consume();
}

export function useVideoPlaybackShortcut(enabled: boolean, togglePlay: () => void) {
  const toggleRef = useRef(togglePlay);
  toggleRef.current = togglePlay;

  useEffect(() => {
    if (!enabled) return;
    // When the screen was busy for a moment, the presses made meanwhile arrive all together:
    // each one would switch playback again, and an even number would leave the video running.
    // A press made before the previous one was handled was waiting in that queue: it counts
    // as the same press. With a responsive screen every press is handled before the next.
    let lastHandledAt = Number.NEGATIVE_INFINITY;
    // Some engines stamp events with the clock time, others with the time since the page opened.
    const clockOf = (event: KeyboardEvent) => (event.timeStamp > 1e11 ? Date.now() : performance.now());
    const onKeyDown = (event: KeyboardEvent) => handleVideoPlaybackShortcut(
      event,
      () => {
        if (event.timeStamp < lastHandledAt) return;
        toggleRef.current();
        lastHandledAt = clockOf(event);
      },
      useVideoShortcutStore.getState().shortcut,
    );
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [enabled]);
}
