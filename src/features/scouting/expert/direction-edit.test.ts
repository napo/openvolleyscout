// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { BallTouch } from '@src/domain/touch/types';
import { applyTracedDirection, dataVolleyZoneAt, tracedDirectionOfTouch } from './direction-edit';

const touch = { id: 't', setNumber: 1, rallyNumber: 1, sequenceNumber: 1, teamSide: 'home', skill: 'attack', createdAt: 0 } as BallTouch;

describe('tracing a direction', () => {
  it('gives a DataVolley zone for a point of each half, with the subzone', () => {
    const left = dataVolleyZoneAt({ x: 40, y: 50 });
    const right = dataVolleyZoneAt({ x: 60, y: 50 });
    expect(left).toMatch(/^[1-9][A-D]$/);
    expect(right).toMatch(/^[1-9][A-D]$/);
    expect(left).not.toBe(right);
  });

  it('writes the line, the zones and the codes of the touch from the points', () => {
    const next = applyTracedDirection(touch, { start: { x: 60, y: 30 }, end: { x: 20, y: 70 } });
    expect(next.ballDirection?.start).toEqual({ x: 60, y: 30 });
    expect(next.ballDirection?.end).toEqual({ x: 20, y: 70 });
    expect(next.startZoneCode).toMatch(/^[1-9]$/);
    expect(next.endZoneCode).toMatch(/^[1-9][A-D]$/);
    expect(next.targetZone?.point).toEqual({ x: 20, y: 70 });
    expect(tracedDirectionOfTouch(next).end).toEqual({ x: 20, y: 70 });
  });

  it('keeps a deflection point and does not invent a direction without an end', () => {
    const withVia = applyTracedDirection(touch, { start: { x: 60, y: 30 }, end: { x: 20, y: 70 }, via: { x: 45, y: 50 } });
    expect(withVia.ballDirection?.via).toEqual([{ x: 45, y: 50 }]);
    expect(tracedDirectionOfTouch(withVia).via).toEqual({ x: 45, y: 50 });
    const onlyStart = applyTracedDirection(touch, { start: { x: 60, y: 30 } });
    expect(onlyStart.ballDirection).toBeUndefined();
    expect(onlyStart.startZoneCode).toMatch(/^[1-9]$/);
  });
});
