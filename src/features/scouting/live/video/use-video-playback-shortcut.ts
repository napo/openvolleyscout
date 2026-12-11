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

  if (!isPlainSpaceForVideo(event)) return;
  consume();
}

/** A plain Space outside text fields and dialogs: the key that belongs to the video. */
function isPlainSpaceForVideo(event: KeyboardEvent): boolean {
  if (
    (event.code !== 'Space' && event.key !== ' ')
    || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
  ) return false;
  return !isInsideTextOrDialog(event);
}

function isInsideTextOrDialog(event: KeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  return Boolean(
    target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"], dialog')
    || document.querySelector('[aria-modal="true"], dialog[open]'),
  );
}

/** What the arrow keys do to the video, outside text fields and dialogs. */
export interface VideoControlKeys {
  /** Jumps by the given seconds (negative = back). */
  skip: (seconds: number) => void;
  /** Moves to the next faster (+1) or slower (-1) speed. */
  stepRate: (direction: 1 | -1) => void;
  /** Leave Shift + Left / Right to another feature (frame stepping in the video analysis). */
  ignoreShiftSideArrows?: boolean;
  /** Ctrl + Left / Right: wind back / forward, faster at each press (see video-shuttle). */
  shuttle?: (direction: 1 | -1) => void;
  /** Stops a wind in progress, because another key took over the video. */
  cancelShuttle?: () => void;
}

/**
 * Ctrl + Left / Right wind the video back / forward and, pressed again, faster. Unlike the plain
 * arrows they also work while typing a code, because the scout's hands are on the keyboard.
 * Not in dialogs, and not in multi-line text.
 */
export function handleVideoShuttleKeys(event: KeyboardEvent, controls: VideoControlKeys): void {
  if (!controls.shuttle || event.defaultPrevented || event.isComposing) return;
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('textarea, [contenteditable]:not([contenteditable="false"]), [role="dialog"], dialog')) return;
  if (document.querySelector('[aria-modal="true"], dialog[open]')) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) controls.shuttle(event.key === 'ArrowLeft' ? -1 : 1);
}

/**
 * Left / Right jump 5 seconds back / forward (with Shift, 10); Up / Down change the speed.
 * The arrow keys do nothing else outside text fields, so they can belong to the video.
 */
export function handleVideoControlKeys(event: KeyboardEvent, controls: VideoControlKeys): void {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  if (isInsideTextOrDialog(event)) return;
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    if (event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) {
      controls.cancelShuttle?.();
      controls.stepRate(event.key === 'ArrowUp' ? 1 : -1);
    }
    return;
  }
  if (event.shiftKey && controls.ignoreShiftSideArrows) return;
  event.preventDefault();
  event.stopPropagation();
  const seconds = event.shiftKey ? 10 : 5;
  controls.cancelShuttle?.();
  controls.skip(event.key === 'ArrowLeft' ? -seconds : seconds);
}

/**
 * A focused button is pressed by Space when the key is released, not when it goes down, and
 * stopping the key going down does not stop that. Without this the Space that toggles the video
 * also presses the scouting button used last (for example "opponent error") again.
 */
export function handleVideoPlaybackShortcutRelease(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || !isPlainSpaceForVideo(event)) return;
  event.preventDefault();
  event.stopPropagation();
}

/** `extraWindow`: a window the video was moved to, where the same keys work. */
export function useVideoPlaybackShortcut(enabled: boolean, togglePlay: () => void, controls?: VideoControlKeys, extraWindow?: Window | null) {
  const toggleRef = useRef(togglePlay);
  toggleRef.current = togglePlay;
  const controlsRef = useRef(controls);
  controlsRef.current = controls;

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
        controlsRef.current?.cancelShuttle?.();
        toggleRef.current();
        lastHandledAt = clockOf(event);
      },
      useVideoShortcutStore.getState().shortcut,
    );
    const onControlKeys = (event: KeyboardEvent) => {
      if (!controlsRef.current) return;
      handleVideoShuttleKeys(event, controlsRef.current);
      handleVideoControlKeys(event, controlsRef.current);
    };
    const targets = extraWindow ? [window, extraWindow] : [window];
    targets.forEach((target) => {
      target.addEventListener('keydown', onKeyDown, true);
      target.addEventListener('keydown', onControlKeys, true);
      target.addEventListener('keyup', handleVideoPlaybackShortcutRelease, true);
    });
    return () => {
      targets.forEach((target) => {
        target.removeEventListener('keydown', onControlKeys, true);
        target.removeEventListener('keydown', onKeyDown, true);
        target.removeEventListener('keyup', handleVideoPlaybackShortcutRelease, true);
      });
    };
  }, [enabled, extraWindow]);
}
