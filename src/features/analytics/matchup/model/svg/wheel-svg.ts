// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The "wheel" of a matchup: two concentric hexagons, the outer one for team B (fixed) and the
// inner one for team A (it turns). Each hexagon has six slices, one for each rotation, in rotation
// order clockwise from the top (index 0 = P1 on top, then P6, P5, P4, P3, P2). Each slice is split
// in two halves, clockwise: first the BP half (the team serves in that rotation), then the CP half
// (it receives): a rotation first serves, then receives, so the 12 phases of the set run clockwise.
//
// The inner hexagon is turned so that the start slice of A lies under the start slice of B: slice
// j of A is drawn where slice (j - aStart + bStart) of B is. In SVG terms (angles grow clockwise)
// that is a turn of (bStart - aStart) * 60 degrees, the same as (aStart - bStart) * 60 degrees
// counter-clockwise. The geometry is computed point by point, with no transform, so the labels
// stay upright; the group of the inner hexagon carries the angle in data-rotation.
//
// Every half is coloured with the outcome of its phase in the current matchup, always from the
// point of view of team A (also in the ring of B), and carries a sign (plus / equal / minus) so
// that the meaning does not rest on colour alone.
//
// For the React wrapper, each half is one <path> with:
//   data-slice="A:<rotation index>" or "B:<rotation index>", data-half="bp" | "cp",
//   data-phase="<phase index 0..11>", data-outcome, and data-selected="true" on the selected pair.
// Click and drag are handled by event delegation on these attributes; the helpers below (angles,
// steps, paths) share the centre and the geometry of the drawing.
//
// Pure module: strings in, a string out.

import type { MatchupAnalysis, MatchupPhase, PhaseOutcome } from '../incastro';
import { ROTATION_INDEXES, type RotationIndex, type TeamId } from '../types';
import {
  MATCHUP_OUTCOME_STYLES,
  escapeXml,
  estimateTextWidth,
  fitText,
  fragmentToSvg,
  MATCHUP_START_COLOR,
  matchupSvgTheme,
  num,
  outcomeSymbol,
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
   * False (default): the slices of A lie exactly under those of B, in steps of 60 degrees.
   * True: the inner hexagon is shifted by half a slice (30 degrees) towards the first serve, so
   * that every half of A lies exactly under the half of B it plays against (12 sectors = 12 phases).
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
  /** See WheelAlignment.phaseAligned. Default false. */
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
    wheelRotationDegrees(aStart, bStart, { phaseAligned: input.phaseAligned, aServesFirst: analysis.aServesFirst }) + drag,
  );
  const selected = typeof input.selectedPhase === 'number' ? input.selectedPhase : -1;

  const rings: RingSpec[] = [
    { team: 'B', outer: geometry.bOuter, inner: geometry.bInner, rotation: 0, start: bStart, labelSize: 12 * unit, tagSize: 8 * unit },
    { team: 'A', outer: geometry.aOuter, inner: geometry.aInner, rotation: aRotation, start: aStart, labelSize: 11 * unit, tagSize: 7.5 * unit },
  ];

  const nodes: string[] = [];
  const outlines: string[] = [];
  // Labels and signs are drawn last, above the outline of the selected phase.
  const marks: string[] = [];
  const selectedAnchors: Partial<Record<TeamId, WheelPoint>> = {};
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
        const style = MATCHUP_OUTCOME_STYLES[outcome];
        const isSelected = phase !== undefined && phase.index === selected;
        const d = wheelHalfSlicePath(center, ring.outer, ring.inner, centerAngle, half);
        parts.push(
          `<path data-slice="${ring.team}:${rotation}" data-half="${half}" data-phase="${phase ? phase.index : ''}" data-outcome="${outcome}"`
          + `${isSelected ? ' data-selected="true"' : ''} d="${d}" fill="${style.fill}" stroke="${theme.paper}" stroke-width="${num(1.2 * unit)}" stroke-linejoin="round"/>`,
        );
        const angle = halfCenterAngle(rotation, half, ring.rotation);
        const tagPoint = polarPoint(center, halfMiddle + 7 * unit, angle);
        const symbolPoint = polarPoint(center, halfMiddle - 8 * unit, angle);
        marks.push(textEl(tagPoint.x, tagPoint.y + ring.tagSize * 0.35, half === 'bp' ? labels.bp : labels.cp, {
          size: ring.tagSize, fill: theme.text, anchor: 'middle',
        }));
        marks.push(outcomeSymbol(outcome, symbolPoint.x, symbolPoint.y, 9 * unit));
        if (isSelected) {
          outlines.push(`<path data-selected-outline="${ring.team}" pointer-events="none" d="${d}" fill="none" stroke="${theme.ink}" stroke-width="${num(3 * unit)}" stroke-linejoin="round"/>`);
          selectedAnchors[ring.team] = polarPoint(center, ring.team === 'A' ? halfOuter : halfInner, angle);
        }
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

  const anchorA = selectedAnchors.A;
  const anchorB = selectedAnchors.B;
  if (anchorA && anchorB) {
    // Ties the two halves of the selected phase, which are not always one above the other.
    outlines.push(`<line data-selected-link="true" pointer-events="none" x1="${num(anchorA.x)}" y1="${num(anchorA.y)}" x2="${num(anchorB.x)}" y2="${num(anchorB.y)}" stroke="${theme.ink}" stroke-width="${num(3 * unit)}" stroke-linecap="round"/>`);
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
    ...contours,
    ...outlines,
    ...startOutlines,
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
