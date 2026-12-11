// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  createFullScoutingZones,
  findNearestScoutingZone,
  type ScoutingPoint,
  type ScoutingZone,
} from '@src/domain/spatial';
import type { BallTouch } from '@src/domain/touch/types';
import { createBallDirection } from '@src/domain/trajectory/helpers';
import type { StagePoint } from '@src/domain/trajectory/types';
import { getZoneCode } from '../model/datavolley-code';

/** The three points DataVolley lets you trace: where the ball starts, where it lands, and an optional deflection. */
export interface TracedDirection {
  start?: StagePoint;
  end?: StagePoint;
  /** The deflection of the ball (the block); DataVolley takes it with Ctrl. */
  via?: StagePoint;
}

let cachedZones: ScoutingZone[] | null = null;
function allZones(): ScoutingZone[] {
  cachedZones ??= createFullScoutingZones();
  return cachedZones;
}

function referenceOf(point: StagePoint) {
  const zone = findNearestScoutingZone(point as ScoutingPoint, allZones());
  return { teamSide: zone.teamSide, zoneId: zone.id, gridCoordinate: zone.gridCoordinate, point };
}

/** The DataVolley zone of a point of the court (1-9, with the subzone A-D), as the live flow writes it. */
export function dataVolleyZoneAt(point: StagePoint): string {
  return getZoneCode(referenceOf(point));
}

/** What a touch already has: the traced direction, or where its zones are on the court. */
export function tracedDirectionOfTouch(touch: BallTouch): TracedDirection {
  const direction = touch.ballDirection;
  if (direction) {
    return { start: direction.start, end: direction.end, via: direction.via?.[0] };
  }
  return {
    start: touch.originZone?.point ?? touch.direction?.start?.point,
    end: touch.targetZone?.point ?? touch.zone?.point ?? touch.direction?.end?.point,
  };
}

/**
 * The touch with its traced direction: the drawn line, the zone references and the DataVolley zone
 * codes all follow the points, so the code on screen, the heatmaps and the exported file agree.
 * Without an end point there is no direction, so only what was traced is written.
 */
export function applyTracedDirection(touch: BallTouch, traced: TracedDirection): BallTouch {
  const next: BallTouch = { ...touch };
  const startRef = traced.start ? referenceOf(traced.start) : undefined;
  const endRef = traced.end ? referenceOf(traced.end) : undefined;
  if (startRef) {
    next.originZone = startRef;
    const code = getZoneCode(startRef);
    if (code) next.startZoneCode = code.charAt(0);
  }
  if (endRef) {
    next.targetZone = endRef;
    const code = getZoneCode(endRef);
    if (code) next.endZoneCode = code;
  }
  if (traced.start && traced.end) {
    next.ballDirection = {
      ...createBallDirection({ start: traced.start, end: traced.end }),
      ...(traced.via ? { via: [traced.via] } : {}),
    };
    next.direction = { start: startRef, end: endRef };
  }
  return next;
}
