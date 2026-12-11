// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef } from 'react';

/**
 * Shuttle keys: the same key pressed again and again winds the video faster, forward or back,
 * like the J / L keys of a video editor. The speeds are 1x, 2x, 4x, 8x and 16x; the opposite key
 * slows down one step and, from the slowest, stops. A video cannot play backward, so going back
 * is a series of small jumps.
 */
export const SHUTTLE_SPEEDS = [1, 2, 4, 8, 16] as const;
const REVERSE_TICK_MS = 100;

export interface ShuttleState {
  /** 1 forward, -1 back, 0 not shuttling. */
  direction: 1 | -1 | 0;
  /** Index + 1 in SHUTTLE_SPEEDS; 0 when not shuttling. */
  level: number;
}

export const SHUTTLE_IDLE: ShuttleState = { direction: 0, level: 0 };

export function nextShuttleState(state: ShuttleState, direction: 1 | -1): ShuttleState {
  if (state.direction === 0) return { direction, level: 1 };
  if (state.direction === direction) return { direction, level: Math.min(state.level + 1, SHUTTLE_SPEEDS.length) };
  return state.level <= 1 ? SHUTTLE_IDLE : { direction: state.direction, level: state.level - 1 };
}

export function shuttleSpeed(state: ShuttleState): number {
  return state.level > 0 ? SHUTTLE_SPEEDS[state.level - 1] : 1;
}

/** What the shuttle needs from a video player. */
export interface ShuttleTarget {
  getTime(): number | null;
  seek(seconds: number, play: boolean): void;
  play(): void;
  pause(): void;
  getRate(): number;
  setRate(rate: number): void;
}

export interface ShuttleController {
  /** A shuttle key was pressed (+1 forward, -1 back). */
  press(direction: 1 | -1): void;
  /** Stops shuttling and goes back to the speed the video had before. */
  cancel(): void;
  isActive(): boolean;
}

export function createShuttleController(
  getTarget: () => ShuttleTarget | null,
  onChange?: (change: { playing: boolean; rate: number }) => void,
): ShuttleController {
  let state = SHUTTLE_IDLE;
  let savedRate = 1;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stopTimer = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };

  const safeSetRate = (target: ShuttleTarget, rate: number) => {
    try { target.setRate(rate); } catch { /* a speed the engine does not accept */ }
  };

  const apply = (previous: ShuttleState) => {
    const target = getTarget();
    stopTimer();
    if (!target) { state = SHUTTLE_IDLE; return; }
    if (state.direction === 0) {
      safeSetRate(target, savedRate);
      // Winding forward leaves the video playing at the old speed; winding back leaves it stopped.
      if (previous.direction === -1) target.pause();
      onChange?.({ playing: previous.direction === 1, rate: savedRate });
      return;
    }
    const speed = shuttleSpeed(state);
    if (state.direction === 1) {
      safeSetRate(target, speed);
      target.play();
      onChange?.({ playing: true, rate: speed });
      return;
    }
    target.pause();
    safeSetRate(target, savedRate);
    onChange?.({ playing: false, rate: savedRate });
    timer = setInterval(() => {
      const current = getTarget();
      const time = current?.getTime();
      if (!current || time === null || time === undefined) return;
      const next = time - shuttleSpeed(state) * (REVERSE_TICK_MS / 1000);
      if (next <= 0) {
        current.seek(0, false);
        const before = state;
        state = SHUTTLE_IDLE;
        apply(before);
        return;
      }
      current.seek(next, false);
    }, REVERSE_TICK_MS);
  };

  return {
    press(direction) {
      const target = getTarget();
      if (!target) return;
      const previous = state;
      if (previous.direction === 0) savedRate = target.getRate();
      state = nextShuttleState(previous, direction);
      apply(previous);
    },
    cancel() {
      if (state.direction === 0) return;
      const previous = state;
      state = SHUTTLE_IDLE;
      stopTimer();
      const target = getTarget();
      if (target) safeSetRate(target, savedRate);
      onChange?.({ playing: previous.direction === 1, rate: savedRate });
    },
    isActive: () => state.direction !== 0,
  };
}

/** A shuttle controller that lives as long as the component and stops with it. */
export function useShuttleController(
  getTarget: () => ShuttleTarget | null,
  onChange?: (change: { playing: boolean; rate: number }) => void,
): ShuttleController {
  const targetRef = useRef(getTarget);
  targetRef.current = getTarget;
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const controllerRef = useRef<ShuttleController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createShuttleController(() => targetRef.current(), (change) => changeRef.current?.(change));
  }
  useEffect(() => () => controllerRef.current?.cancel(), []);
  return controllerRef.current;
}
