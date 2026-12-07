// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The "wheel" of a matchup: two concentric hexagons, the outer one for team B (fixed) and the
// inner one for team A (it turns). Each hexagon has six slices, one for each rotation, in rotation
// order clockwise from the top (index 0 = P1 on top, then P6, P5, P4, P3, P2). Each slice is split
// in two halves, clockwise: first the BP half (the team serves in that rotation), then the CP half
// (it receives): a rotation first serves, then receives, so the 12 phases of the set run clockwise.
//
// The two teams do not rotate together: the serving half of a rotation of A plays against the
// receiving half of a rotation of B, and each rotation of a team meets two adjacent rotations of
// the other. So the inner hexagon is turned by (bStart - aStart) * 60 degrees clockwise, which
// brings the start of A near the start of B, plus half a slice (30 degrees) towards the first
// serve: clockwise when A serves first, counter-clockwise when B does. Every half of A then lies
// exactly under the half of B it plays against, and the 12 sectors of 30 degrees are the 12
// phases of the set, clockwise from the first one (wheelPhaseSector). The geometry is computed
// point by point, with no transform, so the labels stay upright; the group of the inner hexagon
// carries the angle in data-rotation.
//
// Every half is coloured with the outcome of its phase in the current matchup, always from the
// point of view of team A (also in the ring of B): green or orange, darker the farther the phase
// is from the reference (three steps on each side), pale with a dashed edge when the data is
// thin. It also carries a sign (plus / equal / minus) so that the meaning does not rest on colour
// alone. The selected phase is one polygon around its two halves (data-phase-polygon).
//
// For the React wrapper, each half is one <path> with:
//   data-slice="A:<rotation index>" or "B:<rotation index>", data-half="bp" | "cp",
//   data-phase="<phase index 0..11>", data-outcome, data-level="0..3", data-thin="true" when
//   the data is thin, and data-selected="true" on the selected pair.
// Click and drag are handled by event delegation on these attributes; the helpers below (angles,
// steps, paths) share the centre and the geometry of the drawing.
//
// Pure module: strings in, a string out.

import type { MatchupAnalysis, MatchupPhase, PhaseOutcome } from '../incastro';
import { ROTATION_INDEXES, type RotationIndex, type TeamId } from '../types';
import {
  MATCHUP_LOW_DATA_EDGE,
  escapeXml,
  estimateTextWidth,
  fitText,
  fragmentToSvg,
  MATCHUP_START_COLOR,
  matchupSvgTheme,
  num,
  outcomeLevelStyle,
  outcomeSymbol,
  phaseOutlineStrokeAttrs,
  teamStrokeAttrs,
  textEl,
  wrapText,
  type MatchupSvgTheme,
  type SvgFragment,
} from './svg-common';

export const WHEEL_STEP_DEGREES = 60;
export const WHEEL_DEFAULT_SIZE = 360;

export type WheelHalf = 'bp' | 'cp';

const HALVES: readonly WheelHalf[] = ['bp', 'cp'];
const COS_30 = Math.cos(Math.PI / 6);
const COS_15 = Math.cos(Math.PI / 12);

const mod = (value: number, modulus: number): number => ((value % modulus) + modulus) % modulus;

/** An angle in degrees brought to [0, 360). */
export const normalizeDegrees = (angle: number): number => mod(angle, 360);

export interface WheelPoint {
  x: number;
  y: number;
}

export interface WheelGeometry {
  /** Side of the square viewBox. */
  size: number;
  center: WheelPoint;
  /** Circumradius (centre to vertex) of the hexagons that bound the two rings. */
  bOuter: number;
  bInner: number;
  aOuter: number;
  aInner: number;
}

/**
 * Sizes of the wheel for a square of `size` units. The ring of A fits inside the inscribed circle
 * of the hole of B, so it can be drawn at any angle (also in the middle of a drag) with no overlap.
 */
export function wheelGeometry(size: number = WHEEL_DEFAULT_SIZE): WheelGeometry {
  const safe = Number.isFinite(size) && size > 0 ? size : WHEEL_DEFAULT_SIZE;
  const bOuter = safe / 2 - 4;
  const bInner = bOuter * 0.7;
  const aOuter = bInner * COS_30 - 3;
  const aInner = bOuter * 0.25;
  return { size: safe, center: { x: safe / 2, y: safe / 2 }, bOuter, bInner, aOuter, aInner };
}

/** The point at `radius` from the centre, `angle` degrees clockwise from the top. */
export function polarPoint(center: WheelPoint, radius: number, angle: number): WheelPoint {
  const radians = (angle * Math.PI) / 180;
  return { x: center.x + radius * Math.sin(radians), y: center.y - radius * Math.cos(radians) };
}

/**
 * The angle of a point around a centre, in degrees clockwise from the top, [0, 360). Give both in
 * the same units (viewBox units, or client pixels with the centre of the bounding box).
 */
export function pointAngle(x: number, y: number, centerX: number, centerY: number): number {
  const dx = x - centerX;
  const dy = y - centerY;
  if (dx === 0 && dy === 0) return 0;
  return normalizeDegrees((Math.atan2(dx, -dy) * 180) / Math.PI);
}

/**
 * Snaps an angle (a position, or the difference between two positions of a drag) to the nearest
 * step of 60 degrees: 0..5 clockwise. An angle exactly between two steps goes to the next one
 * clockwise (30 -> 1, 90 -> 2, 330 -> 0); negative and large angles wrap.
 */
export function angleToStep(angleDegrees: number): number {
  if (!Number.isFinite(angleDegrees)) return 0;
  return mod(Math.floor(normalizeDegrees(angleDegrees) / WHEEL_STEP_DEGREES + 0.5), 6);
}

/** Clockwise steps of 60 degrees of the inner hexagon for a pair of starts: 0..5. */
export function wheelRotationSteps(aStart: RotationIndex, bStart: RotationIndex): number {
  return mod(bStart - aStart, 6);
}

export interface WheelAlignment {
  /**
   * True: the inner hexagon is shifted by half a slice (30 degrees) towards the first serve, so
   * that every half of A lies exactly under the half of B it plays against (12 sectors = 12 phases).
   * False (default of this helper; the drawing aligns by default): the slices of A lie exactly
   * under those of B, in steps of 60 degrees.
   */
  phaseAligned?: boolean;
  /** Needed only with phaseAligned: the side of the half-slice shift. */
  aServesFirst?: boolean;
}

/** The clockwise angle of the inner hexagon, [0, 360): (bStart - aStart) * 60, plus the half-slice shift when asked. */
export function wheelRotationDegrees(aStart: RotationIndex, bStart: RotationIndex, alignment: WheelAlignment = {}): number {
  const shift = alignment.phaseAligned ? (alignment.aServesFirst === false ? -30 : 30) : 0;
  return normalizeDegrees(wheelRotationSteps(aStart, bStart) * WHEEL_STEP_DEGREES + shift);
}

/** The angle of the inner hexagon as the wheel is drawn: the halves of A under the halves of B they play against. */
export function wheelAlignedDegrees(aStart: RotationIndex, bStart: RotationIndex, aServesFirst: boolean): number {
  return wheelRotationDegrees(aStart, bStart, { phaseAligned: true, aServesFirst });
}

/**
 * The sector of 30 degrees (0..11, clockwise) where the aligned wheel draws a phase, counted from
 * the sector of the first phase of the set: phase k is in sector k, for every pair of starts and
 * both first serves. Computed from the two halves of the phase; null when the two halves are not
 * face to face (which would be a mistake of the geometry).
 */
export function wheelPhaseSector(
  phase: Pick<MatchupPhase, 'ra' | 'rb' | 'aServes'>,
  aStart: RotationIndex,
  bStart: RotationIndex,
  aServesFirst: boolean,
): number | null {
  const angleA = halfCenterAngle(phase.ra, phase.aServes ? 'bp' : 'cp', wheelAlignedDegrees(aStart, bStart, aServesFirst));
  const angleB = halfCenterAngle(phase.rb, phase.aServes ? 'cp' : 'bp');
  if (Math.abs(angleA - angleB) > 1e-6) return null;
  const first = halfCenterAngle(bStart, aServesFirst ? 'cp' : 'bp');
  return mod(Math.round((angleB - first) / 30), 12);
}

/** The start of A after the inner hexagon is turned by `clockwiseSteps` steps (negative = counter-clockwise), B unchanged. */
export function aStartAfterTurn(aStart: RotationIndex, clockwiseSteps: number): RotationIndex {
  const steps = Number.isFinite(clockwiseSteps) ? Math.round(clockwiseSteps) : 0;
  return mod(aStart - steps, 6) as RotationIndex;
}

/** The angle of the middle of a slice: index * 60 plus the rotation of its hexagon, [0, 360). */
export function sliceCenterAngle(index: number, rotationDegrees = 0): number {
  return normalizeDegrees(index * WHEEL_STEP_DEGREES + rotationDegrees);
}

/** The angle of the middle of a half: 15 degrees before (BP) or after (CP) the middle of its slice. */
export function halfCenterAngle(index: number, half: WheelHalf, rotationDegrees = 0): number {
  return normalizeDegrees(sliceCenterAngle(index, rotationDegrees) + (half === 'bp' ? -15 : 15));
}

const pathOf = (points: readonly WheelPoint[]): string =>
  `${points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${num(point.x)} ${num(point.y)}`).join(' ')} Z`;

/** Path of a whole slice of a ring between two hexagons (circumradius `outer` and `inner`), around `centerAngle`. */
export function wheelSlicePath(center: WheelPoint, outer: number, inner: number, centerAngle: number): string {
  return pathOf([
    polarPoint(center, outer, centerAngle - 30),
    polarPoint(center, outer, centerAngle + 30),
    polarPoint(center, inner, centerAngle + 30),
    polarPoint(center, inner, centerAngle - 30),
  ]);
}

/** Path of one half of a slice: from the vertex of the hexagon to the middle of its side. */
export function wheelHalfSlicePath(center: WheelPoint, outer: number, inner: number, centerAngle: number, half: WheelHalf): string {
  const vertexAngle = centerAngle + (half === 'bp' ? -30 : 30);
  return pathOf([
    polarPoint(center, outer, vertexAngle),
    polarPoint(center, outer * COS_30, centerAngle),
    polarPoint(center, inner * COS_30, centerAngle),
    polarPoint(center, inner, vertexAngle),
  ]);
}

/** The two ends of a half on one hexagon: the vertex and the middle of the side, in clockwise order. */
function halfEdge(center: WheelPoint, radius: number, centerAngle: number, half: WheelHalf): [WheelPoint, WheelPoint] {
  const vertex = polarPoint(center, radius, centerAngle + (half === 'bp' ? -30 : 30));
  const middle = polarPoint(center, radius * COS_30, centerAngle);
  return half === 'bp' ? [vertex, middle] : [middle, vertex];
}

/**
 * The polygon of a phase: one closed outline around the half of B (outer ring) and the half of A
 * (inner ring) that play it, across the gap between the two rings. `aCenterAngle` and
 * `bCenterAngle` are the angles of the middle of the two slices. With the halves aligned the two
 * are on the same 30 degrees and the outline is the radial strip from the inner side of A to the
 * outer side of B; while the inner hexagon is being dragged it leans to follow it.
 */
export function wheelPhasePolygonPath(
  geometry: WheelGeometry,
  a: { centerAngle: number; half: WheelHalf },
  b: { centerAngle: number; half: WheelHalf },
): string {
  const [bOuterFrom, bOuterTo] = halfEdge(geometry.center, geometry.bOuter, b.centerAngle, b.half);
  const [bInnerFrom, bInnerTo] = halfEdge(geometry.center, geometry.bInner, b.centerAngle, b.half);
  const [aOuterFrom, aOuterTo] = halfEdge(geometry.center, geometry.aOuter, a.centerAngle, a.half);
  const [aInnerFrom, aInnerTo] = halfEdge(geometry.center, geometry.aInner, a.centerAngle, a.half);
  return pathOf([bOuterFrom, bOuterTo, bInnerTo, aOuterTo, aInnerTo, aInnerFrom, aOuterFrom, bInnerFrom]);
}

/**
 * The phase a half stands for: the one where the team is in that rotation and serves (BP half) or
 * receives (CP half). Undefined only when the analysis does not hold the 12 phases of a cycle.
 */
export function phaseOfWheelHalf(
  phases: readonly MatchupPhase[],
  team: TeamId,
  rotation: RotationIndex,
  half: WheelHalf,
): MatchupPhase | undefined {
  const teamServes = half === 'bp';
  return phases.find((phase) =>
    (team === 'A' ? phase.ra === rotation : phase.rb === rotation) && phase.aServes === (team === 'A' ? teamServes : !teamServes));
}

export interface WheelLabels {
  /** Six labels, index = RotationIndex (P1, P6, P5, P4, P3, P2), already translated. */
  rotations: readonly string[];
  /** Short tags of the two halves, such as "CP" and "BP". */
  cp: string;
  bp: string;
  /** Big text in the middle (for example the set win probability, already formatted) and its caption. */
  center?: string;
  centerCaption?: string;
  /** Accessible name of the drawing. */
  title?: string;
  /** Names written in the corners, each in the colour of its hexagon. */
  teamNames?: { A: string; B: string };
}

export interface WheelSvgInput {
  analysis: MatchupAnalysis;
  /** Index 0..11 of the phase to highlight; anything else highlights nothing. */
  selectedPhase?: number | null;
  /** Start rotations that set the angle of the inner hexagon; by default those of the analysis. */
  aStart?: RotationIndex;
  bStart?: RotationIndex;
  labels: WheelLabels;
  /** Side of the square, in px and viewBox units. Default 360. */
  size?: number;
  /** See WheelAlignment.phaseAligned. Default true: every half of A under the half of B it plays against. */
  phaseAligned?: boolean;
  /** Extra clockwise degrees of the inner hexagon, to follow a drag before it snaps. */
  dragDegrees?: number;
  theme?: Partial<MatchupSvgTheme> | null;
}

interface RingSpec {
  team: TeamId;
  outer: number;
  inner: number;
  rotation: number;
  start: RotationIndex;
  labelSize: number;
  tagSize: number;
}

/** The wheel as a fragment (no <svg> wrapper): the pages nest it. */
export function buildWheelFragment(input: WheelSvgInput): SvgFragment {
  const theme = matchupSvgTheme(input.theme);
  const geometry = wheelGeometry(input.size);
  const { center, size } = geometry;
  const unit = size / WHEEL_DEFAULT_SIZE;
  const { analysis, labels } = input;
  const aStart = input.aStart ?? analysis.ra0;
  const bStart = input.bStart ?? analysis.rb0;
  const drag = Number.isFinite(input.dragDegrees) ? (input.dragDegrees as number) : 0;
  const aRotation = normalizeDegrees(
    wheelRotationDegrees(aStart, bStart, { phaseAligned: input.phaseAligned !== false, aServesFirst: analysis.aServesFirst }) + drag,
  );
  const selected = typeof input.selectedPhase === 'number' ? input.selectedPhase : -1;

  const rings: RingSpec[] = [
    { team: 'B', outer: geometry.bOuter, inner: geometry.bInner, rotation: 0, start: bStart, labelSize: 12 * unit, tagSize: 8 * unit },
    { team: 'A', outer: geometry.aOuter, inner: geometry.aInner, rotation: aRotation, start: aStart, labelSize: 11 * unit, tagSize: 7.5 * unit },
  ];

  const nodes: string[] = [];
  // Dashed edges of the halves with little data, above the slices.
  const lowDataEdges: string[] = [];
  // Labels and signs are drawn last, above the polygon of the selected phase.
  const marks: string[] = [];
  const selectedHalves: Partial<Record<TeamId, { centerAngle: number; half: WheelHalf }>> = {};
  const contours: string[] = [];
  const startOutlines: string[] = [];

  for (const ring of rings) {
    const slices: string[] = [];
    // Radii along the middle line of a half (15 degrees from the middle of the slice).
    const halfInner = (ring.inner * COS_30) / COS_15;
    const halfOuter = (ring.outer * COS_30) / COS_15;
    const halfMiddle = (halfInner + halfOuter) / 2;
    for (const rotation of ROTATION_INDEXES) {
      const centerAngle = sliceCenterAngle(rotation, ring.rotation);
      const parts: string[] = [];
      for (const half of HALVES) {
        const phase = phaseOfWheelHalf(analysis.phases, ring.team, rotation, half);
        const outcome: PhaseOutcome = phase?.outcome ?? 'neutral';
        const style = outcomeLevelStyle(phase?.level ?? { tone: outcome }, theme.paper);
        const isSelected = phase !== undefined && phase.index === selected;
        const d = wheelHalfSlicePath(center, ring.outer, ring.inner, centerAngle, half);
        parts.push(
          `<path data-slice="${ring.team}:${rotation}" data-half="${half}" data-phase="${phase ? phase.index : ''}" data-outcome="${outcome}" data-level="${phase?.level?.level ?? (outcome === 'neutral' ? 0 : 1)}"`
          + `${style.dashed ? ' data-thin="true"' : ''}${isSelected ? ' data-selected="true"' : ''} d="${d}" fill="${style.fill}" stroke="${theme.paper}" stroke-width="${num(1.2 * unit)}" stroke-linejoin="round"/>`,
        );
        const angle = halfCenterAngle(rotation, half, ring.rotation);
        const tagPoint = polarPoint(center, halfMiddle + 7 * unit, angle);
        const symbolPoint = polarPoint(center, halfMiddle - 8 * unit, angle);
        marks.push(textEl(tagPoint.x, tagPoint.y + ring.tagSize * 0.35, half === 'bp' ? labels.bp : labels.cp, {
          size: ring.tagSize, fill: style.ink, anchor: 'middle',
        }));
        marks.push(outcomeSymbol(outcome, symbolPoint.x, symbolPoint.y, 9 * unit, style.sign));
        if (style.dashed) {
          lowDataEdges.push(`<path data-thin-edge="${ring.team}:${rotation}:${half}" pointer-events="none" d="${d}" fill="none" stroke="${MATCHUP_LOW_DATA_EDGE}" stroke-width="${num(1.3 * unit)}" stroke-dasharray="${num(3.2 * unit)} ${num(2.6 * unit)}" stroke-linejoin="round"/>`);
        }
        if (isSelected) selectedHalves[ring.team] = { centerAngle, half };
      }
      const labelPoint = polarPoint(center, ring.outer * COS_30 - 14 * unit, centerAngle);
      const label = labels.rotations[rotation] ?? '';
      const isStart = rotation === ring.start;
      // A plate keeps the label readable on the line between the halves and on the outline of the selected phase.
      const plateWidth = estimateTextWidth(label, ring.labelSize, true) + 6 * unit;
      const plateHeight = ring.labelSize + 3 * unit;
      marks.push(`<rect x="${num(labelPoint.x - plateWidth / 2)}" y="${num(labelPoint.y - plateHeight / 2)}" width="${num(plateWidth)}" height="${num(plateHeight)}" rx="${num(3 * unit)}" fill="${theme.paper}"/>`);
      marks.push(textEl(labelPoint.x, labelPoint.y + ring.labelSize * 0.35, label, {
        size: ring.labelSize, fill: theme.ink, anchor: 'middle', bold: true, attrs: `data-slice-label="${ring.team}:${rotation}"`,
      }));
      if (isStart) {
        // The start slice: a dot under its label.
        marks.push(`<circle data-start-mark="${ring.team}" pointer-events="none" cx="${num(labelPoint.x)}" cy="${num(labelPoint.y + plateHeight / 2 + 4 * unit)}" r="${num(2.4 * unit)}" fill="${theme.ink}"/>`);
      }
      slices.push(`<g data-ring-slice="${ring.team}:${rotation}"${isStart ? ' data-start="true"' : ''}>${parts.join('')}</g>`);
      if (isStart) {
        // The start slice: a yellow contour on a dark one, so it shows on every colour and in print.
        const slicePath = wheelSlicePath(center, ring.outer, ring.inner, centerAngle);
        startOutlines.push(
          `<path data-start-outline="${ring.team}" pointer-events="none" d="${slicePath}" fill="none" stroke="${theme.ink}" stroke-width="${num(6.4 * unit)}" stroke-linejoin="round"/>`
          + `<path data-start-outline-inner="${ring.team}" pointer-events="none" d="${slicePath}" fill="none" stroke="${MATCHUP_START_COLOR}" stroke-width="${num(3.4 * unit)}" stroke-linejoin="round"/>`,
        );
      }
    }
    const hexagon = pathOf([0, 1, 2, 3, 4, 5].map((corner) => polarPoint(center, ring.outer, corner * 60 + 30 + ring.rotation)));
    contours.push(`<path data-team-contour="${ring.team}" pointer-events="none" d="${hexagon}" fill="none" ${teamStrokeAttrs(ring.team, 3.2 * unit)} stroke-linejoin="round"/>`);
    const rotationAttr = ring.team === 'A' ? ` data-rotation="${num(ring.rotation)}" data-rotation-steps="${wheelRotationSteps(aStart, bStart)}"` : '';
    nodes.push(`<g data-ring="${ring.team}"${rotationAttr}>${slices.join('')}</g>`);
  }

  const phasePolygon: string[] = [];
  if (selectedHalves.A && selectedHalves.B) {
    // One outline for the phase: dark green on a casing of the paper colour, so it shows on every fill and in print.
    const polygon = wheelPhasePolygonPath(geometry, selectedHalves.A, selectedHalves.B);
    phasePolygon.push(
      `<path data-phase-polygon-casing="${selected}" pointer-events="none" d="${polygon}" fill="none" stroke="${theme.paper}" stroke-width="${num(6.6 * unit)}" stroke-linejoin="round"/>`
      + `<path data-phase-polygon="${selected}" pointer-events="none" d="${polygon}" fill="none" ${phaseOutlineStrokeAttrs(3.4 * unit)} stroke-linejoin="round"/>`,
    );
  }

  const hole = geometry.aInner * COS_30 * 2 - 8 * unit;
  const centerNodes: string[] = [];
  if (labels.center) {
    centerNodes.push(textEl(center.x, center.y + (labels.centerCaption ? 2 : 6) * unit, fitText(labels.center, hole, 17 * unit, true), {
      size: 17 * unit, fill: theme.ink, anchor: 'middle', bold: true, attrs: 'data-wheel-center="value"',
    }));
  }
  if (labels.centerCaption) {
    centerNodes.push(textEl(center.x, center.y + (labels.center ? 14 : 3) * unit, fitText(labels.centerCaption, hole, 8 * unit), {
      size: 8 * unit, fill: theme.muted, anchor: 'middle', attrs: 'data-wheel-center="caption"',
    }));
  }

  const teamNameNodes: string[] = [];
  if (labels.teamNames) {
    // The top corners are free: a name takes up to two lines there, the second one cut short when it is still too long.
    const nameSize = 9 * unit;
    const room = size / 2 - geometry.bOuter / 2 - 10 * unit;
    for (const team of ['B', 'A'] as const) {
      const left = team === 'B';
      const x = left ? 6 * unit : size - 6 * unit;
      const lines = wrapText(labels.teamNames[team], room - 16 * unit, nameSize, true);
      const shown = lines.length > 2 ? [lines[0], fitText(lines.slice(1).join(' '), room - 16 * unit, nameSize, true)] : lines;
      const widest = Math.max(...shown.map((line) => estimateTextWidth(line, nameSize, true)));
      const lineFrom = left ? x : x - widest - 16 * unit;
      teamNameNodes.push(
        `<line data-team-key="${team}" pointer-events="none" x1="${num(lineFrom)}" y1="${num(12 * unit)}" x2="${num(lineFrom + 11 * unit)}" y2="${num(12 * unit)}" ${teamStrokeAttrs(team, 3.2 * unit)} stroke-linecap="round"/>`,
        ...shown.map((line, index) => textEl(left ? x + 15 * unit : x, (15 + index * 11) * unit, line, {
          size: nameSize, fill: theme.ink, anchor: left ? 'start' : 'end', bold: true, attrs: index === 0 ? `data-team-name="${team}"` : `data-team-name-line="${team}"`,
        })),
      );
    }
  }

  const body = [
    labels.title ? `<title>${escapeXml(labels.title)}</title>` : '',
    `<rect width="${num(size)}" height="${num(size)}" fill="${theme.paper}"/>`,
    ...nodes,
    ...lowDataEdges,
    ...contours,
    ...startOutlines,
    ...phasePolygon,
    ...teamNameNodes,
    `<g data-wheel-marks="true" pointer-events="none">${marks.join('')}</g>`,
    ...centerNodes,
  ].join('');
  return { width: size, height: size, body };
}

/** The wheel of a matchup as a standalone SVG string. */
export function renderWheelSvg(input: WheelSvgInput): string {
  const theme = matchupSvgTheme(input.theme);
  return fragmentToSvg(buildWheelFragment(input), theme, 'data-matchup-wheel="true" role="img"');
}
