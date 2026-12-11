// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShuttleController, nextShuttleState, SHUTTLE_IDLE, shuttleSpeed, type ShuttleTarget } from './video-shuttle';

function fakeTarget(time = 100) {
  const calls: string[] = [];
  const target: ShuttleTarget & { time: number; rate: number } = {
    time,
    rate: 1,
    getTime() { return this.time; },
    seek(seconds, play) { this.time = seconds; calls.push(`seek:${seconds.toFixed(1)}:${play}`); },
    play() { calls.push('play'); },
    pause() { calls.push('pause'); },
    getRate() { return this.rate; },
    setRate(rate) { this.rate = rate; calls.push(`rate:${rate}`); },
  };
  return { target, calls };
}

describe('shuttle states', () => {
  it('speeds up while the same key is pressed and slows down with the other one', () => {
    let state = nextShuttleState(SHUTTLE_IDLE, 1);
    expect(shuttleSpeed(state)).toBe(1);
    state = nextShuttleState(state, 1);
    state = nextShuttleState(state, 1);
    expect(shuttleSpeed(state)).toBe(4);
    for (let i = 0; i < 5; i += 1) state = nextShuttleState(state, 1);
    expect(shuttleSpeed(state)).toBe(16);
    state = nextShuttleState(state, -1);
    expect(state).toEqual({ direction: 1, level: 4 });
    expect(nextShuttleState({ direction: 1, level: 1 }, -1)).toEqual(SHUTTLE_IDLE);
  });
});

describe('shuttle controller', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('winds forward by playing faster and goes back to the old speed', () => {
    const { target } = fakeTarget();
    target.rate = 1.5;
    const shuttle = createShuttleController(() => target);
    shuttle.press(1);
    shuttle.press(1);
    expect(target.rate).toBe(2);
    shuttle.cancel();
    expect(target.rate).toBe(1.5);
    expect(shuttle.isActive()).toBe(false);
  });

  it('winds back with small jumps, faster at each press, and stops at the start', () => {
    const { target, calls } = fakeTarget(1);
    const shuttle = createShuttleController(() => target);
    shuttle.press(-1);
    expect(calls).toContain('pause');
    vi.advanceTimersByTime(100);
    expect(target.time).toBeCloseTo(0.9, 5);
    shuttle.press(-1);
    vi.advanceTimersByTime(100);
    expect(target.time).toBeCloseTo(0.7, 5);
    vi.advanceTimersByTime(1000);
    expect(target.time).toBe(0);
    expect(shuttle.isActive()).toBe(false);
  });

  it('reports what the video is doing so the buttons follow', () => {
    const { target } = fakeTarget();
    const changes: Array<{ playing: boolean; rate: number }> = [];
    const shuttle = createShuttleController(() => target, (change) => changes.push(change));
    shuttle.press(1);
    shuttle.press(1);
    expect(changes[changes.length - 1]).toEqual({ playing: true, rate: 2 });
    shuttle.press(-1);
    shuttle.press(-1);
    expect(changes[changes.length - 1]).toEqual({ playing: true, rate: 1 });
  });
});
