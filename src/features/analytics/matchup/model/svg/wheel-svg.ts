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
// A BLOCK is one of those 12 sectors: the half of A and the half of B that play one phase, one
// above the other. A slice of A (a rotation Px of team A) holds two blocks: in the first A serves
// in Px while B receives in Ry, in the second A receives in Px while B serves in the rotation
// after Ry (B turns when it wins the rally on the serve of A). Each block carries its own labels,
// along its middle line from the centre outwards: a short tag that says whether A serves or
// receives, the rotation of A, the rotation of B and the sign of the outcome. So "P1 against P2"
// is read inside one strip, never across a boundary.
//
// Every half is coloured with the outcome of its phase in the current matchup, always from the
// point of view of team A (also in the ring of B), with the colours of the evaluation scale of the
// app (outcomeLevelStyle): three steps on each side of grey, pale with a dashed edge when the data
// is thin. The sign (plus / equal / minus) repeats the meaning without colour.
//
// Two outlines mark a block each. Yellow on a dark underline: the STARTING block, the first phase
// of the set (start of A, start of B and who serves first). Dark green on a paper casing: the
// selected phase, drawn a little inside its block so that both show when they are on the same one.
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
  hexContrast,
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

/** How far inside its block the outline of the selected phase is drawn, in units of the default size. */
export const WHEEL_PHASE_INSET = 6;

/**
 * A closed polygon moved inwards by `distance` on every side. Corners are mitred (with a limit,
 * for the sharp corners of a block that leans during a drag); a corner between two sides on the
 * same line just moves with them.
 */
export function insetPolygon(points: readonly WheelPoint[], distance: number): WheelPoint[] {
  const corners = points.filter((point, index) => {
    const previous = points[(index + points.length - 1) % points.length];
    return Math.hypot(point.x - previous.x, point.y - previous.y) > 1e-6;
  });
  if (corners.length < 3 || !Number.isFinite(distance) || distance === 0) return corners;
  let area = 0;
  corners.forEach((point, index) => {
    const next = corners[(index + 1) % corners.length];
    area += point.x * next.y - next.x * point.y;
  });
  const side = area >= 0 ? 1 : -1;
  // Unit normal of the side that leaves each corner, towards the inside.
  const normals = corners.map((point, index) => {
    const next = corners[(index + 1) % corners.length];
    const length = Math.hypot(next.x - point.x, next.y - point.y);
    return { x: (-(next.y - point.y) / length) * side, y: ((next.x - point.x) / length) * side };
  });
  return corners.map((point, index) => {
    const before = normals[(index + corners.length - 1) % corners.length];
    const after = normals[index];
    const spread = Math.max(0.25, 1 + before.x * after.x + before.y * after.y);
    return { x: point.x + (distance * (before.x + after.x)) / spread, y: point.y + (distance * (before.y + after.y)) / spread };
  });
}

/**
 * The polygon of a block: one closed outline around the half of B (outer ring) and the half of A
 * (inner ring) that play a phase, across the gap between the two rings. `centerAngle` is the angle
 * of the middle of each slice. With the halves aligned the two are on the same 30 degrees and the
 * outline is the radial strip from the inner side of A to the outer side of B; while the inner
 * hexagon is being dragged it leans to follow it. With `inset` the outline is drawn that far
 * inside the block (the selected phase), so it does not hide an outline drawn on the edge of the
 * block (the starting block).
 */
export function wheelPhasePolygonPath(
  geometry: WheelGeometry,
  a: { centerAngle: number; half: WheelHalf },
  b: { centerAngle: number; half: WheelHalf },
  inset = 0,
): string {
  const [bOuterFrom, bOuterTo] = halfEdge(geometry.center, geometry.bOuter, b.centerAngle, b.half);
  const [bInnerFrom, bInnerTo] = halfEdge(geometry.center, geometry.bInner, b.centerAngle, b.half);
  const [aOuterFrom, aOuterTo] = halfEdge(geometry.center, geometry.aOuter, a.centerAngle, a.half);
  const [aInnerFrom, aInnerTo] = halfEdge(geometry.center, geometry.aInner, a.centerAngle, a.half);
  const outline = [bOuterFrom, bOuterTo, bInnerTo, aOuterTo, aInnerTo, aInnerFrom, aOuterFrom, bInnerFrom];
  return pathOf(inset > 0 ? insetPolygon(outline, inset) : outline);
}

/** The two halves of a block: A in `ra` and B in `rb`, with A serving or receiving. */
function blockHalves(
  ra: RotationIndex,
  rb: RotationIndex,
  aServes: boolean,
  aRotationDegrees: number,
): { a: { centerAngle: number; half: WheelHalf }; b: { centerAngle: number; half: WheelHalf } } {
  return {
    a: { centerAngle: sliceCenterAngle(ra, aRotationDegrees), half: aServes ? 'bp' : 'cp' },
    b: { centerAngle: sliceCenterAngle(rb), half: aServes ? 'cp' : 'bp' },
  };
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
  /**
   * Short tags of team A in a block, one letter each: `bp` where A serves ("S"), `cp` where A
   * receives ("R"). Written in the inner part of the block, under the rotation of A.
   */
  cp: string;
  bp: string;
  /**
   * The 12 phases in plain words, index = phase index ("P1 Home serves - P2 Guests receive"): the
   * tooltip of the two halves of each block. Left out, the halves have no tooltip (a printed page).
   */
  phaseTitles?: readonly string[];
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

  // Sizes in units of a 360-unit wheel: a phone draws it at about 220 px, so these are the largest the halves take without touching.
  const A_LABEL_UNITS = 12.5;
  const rings: RingSpec[] = [
    { team: 'B', outer: geometry.bOuter, inner: geometry.bInner, rotation: 0, start: bStart, labelSize: 13 * unit },
    { team: 'A', outer: geometry.aOuter, inner: geometry.aInner, rotation: aRotation, start: aStart, labelSize: A_LABEL_UNITS * unit },
  ];

  const nodes: string[] = [];
  // Edges drawn above the slices: dashed for the halves with little data, thin for a fill as light as the paper.
  const lowDataEdges: string[] = [];
  // Labels and signs are drawn last, above the outlines of the blocks.
  const marks: string[] = [];
  const contours: string[] = [];
  // As large as the rotation label of A: it is the only mark of the wheel that says who serves in the block.
  const tagSize = A_LABEL_UNITS * unit;

  for (const ring of rings) {
    const slices: string[] = [];
    // Radii along the middle line of a half (15 degrees from the middle of the slice).
    const halfInner = (ring.inner * COS_30) / COS_15;
    const halfOuter = (ring.outer * COS_30) / COS_15;
    for (const rotation of ROTATION_INDEXES) {
      const centerAngle = sliceCenterAngle(rotation, ring.rotation);
      const parts: string[] = [];
      for (const half of HALVES) {
        const phase = phaseOfWheelHalf(analysis.phases, ring.team, rotation, half);
        const outcome: PhaseOutcome = phase?.outcome ?? 'neutral';
        const style = outcomeLevelStyle(phase?.level ?? { tone: outcome }, theme.paper);
        const isSelected = phase !== undefined && phase.index === selected;
        const d = wheelHalfSlicePath(center, ring.outer, ring.inner, centerAngle, half);
        const tooltip = phase ? labels.phaseTitles?.[phase.index] : undefined;
        parts.push(
          `<path data-slice="${ring.team}:${rotation}" data-half="${half}" data-phase="${phase ? phase.index : ''}" data-outcome="${outcome}" data-level="${phase?.level?.level ?? (outcome === 'neutral' ? 0 : 1)}"`
          + `${style.dashed ? ' data-thin="true"' : ''}${isSelected ? ' data-selected="true"' : ''} d="${d}" fill="${style.fill}" stroke="${theme.paper}" stroke-width="${num(1.2 * unit)}" stroke-linejoin="round"`
          + (tooltip ? `><title>${escapeXml(tooltip)}</title></path>` : '/>'),
        );
        // The marks of the block, along its middle line. The rotation of each team is written in its own
        // half, the two as close as the gap allows: inside one strip one reads "P1 against P2".
        const angle = halfCenterAngle(rotation, half, ring.rotation);
        const block = phase ? phase.index : '';
        const labelPoint = polarPoint(center, ring.team === 'A' ? halfOuter - 12 * unit : halfInner + 11.5 * unit, angle);
        marks.push(textEl(labelPoint.x, labelPoint.y + ring.labelSize * 0.35, labels.rotations[rotation] ?? '', {
          size: ring.labelSize, fill: style.ink, anchor: 'middle', bold: true, attrs: `data-block-label="${ring.team}:${block}" data-label-rotation="${rotation}"`,
        }));
        if (ring.team === 'A') {
          // Under the rotation of A: does A serve or receive in this block.
          const tagPoint = polarPoint(center, halfInner + 18.5 * unit, angle);
          marks.push(textEl(tagPoint.x, tagPoint.y + tagSize * 0.35, half === 'bp' ? labels.bp : labels.cp, {
            size: tagSize, fill: style.ink, anchor: 'middle', bold: true, attrs: `data-block-tag="${block}" data-a-serves="${half === 'bp'}"`,
          }));
        } else {
          // Above the rotation of B: the sign of the outcome, one for each block. It stays clear of the outline of the selected phase.
          const symbolPoint = polarPoint(center, halfOuter - 14 * unit, angle);
          marks.push(outcomeSymbol(outcome, symbolPoint.x, symbolPoint.y, 9 * unit, style.sign));
        }
        if (!style.dashed && hexContrast(style.fill, theme.paper) < 1.2) {
          // A fill as light as the paper (the white of the grey palette): a thin line keeps the shape of the half.
          lowDataEdges.push(`<path data-light-edge="${ring.team}:${rotation}:${half}" pointer-events="none" d="${d}" fill="none" stroke="${style.edge}" stroke-width="${num(unit)}" stroke-linejoin="round"/>`);
        }
        if (style.dashed) {
          lowDataEdges.push(`<path data-thin-edge="${ring.team}:${rotation}:${half}" pointer-events="none" d="${d}" fill="none" stroke="${MATCHUP_LOW_DATA_EDGE}" stroke-width="${num(1.3 * unit)}" stroke-dasharray="${num(3.2 * unit)} ${num(2.6 * unit)}" stroke-linejoin="round"/>`);
        }
      }
      slices.push(`<g data-ring-slice="${ring.team}:${rotation}"${rotation === ring.start ? ' data-start="true"' : ''}>${parts.join('')}</g>`);
    }
    const hexagon = pathOf([0, 1, 2, 3, 4, 5].map((corner) => polarPoint(center, ring.outer, corner * 60 + 30 + ring.rotation)));
    contours.push(`<path data-team-contour="${ring.team}" pointer-events="none" d="${hexagon}" fill="none" ${teamStrokeAttrs(ring.team, 3.2 * unit)} stroke-linejoin="round"/>`);
    const rotationAttr = ring.team === 'A' ? ` data-rotation="${num(ring.rotation)}" data-rotation-steps="${wheelRotationSteps(aStart, bStart)}"` : '';
    nodes.push(`<g data-ring="${ring.team}"${rotationAttr}>${slices.join('')}</g>`);
  }

  // The starting block: the first phase of the set, across both rings. Yellow on a dark underline, so it shows on every colour and in print.
  const startHalves = blockHalves(aStart, bStart, analysis.aServesFirst, aRotation);
  const startPath = wheelPhasePolygonPath(geometry, startHalves.a, startHalves.b);
  const startKey = `${aStart}:${bStart}:${analysis.aServesFirst ? 'A' : 'B'}`;
  const startBlock = `<path data-start-block-underline="${startKey}" pointer-events="none" d="${startPath}" fill="none" stroke="${theme.ink}" stroke-width="${num(6.4 * unit)}" stroke-linejoin="round"/>`
    + `<path data-start-block="${startKey}" pointer-events="none" d="${startPath}" fill="none" stroke="${MATCHUP_START_COLOR}" stroke-width="${num(3.4 * unit)}" stroke-linejoin="round"/>`;

  const phasePolygon: string[] = [];
  const selectedStep = analysis.phases.find((phase) => phase.index === selected);
  if (selectedStep) {
    // One outline for the phase, a little inside its block: dark green on a casing of the paper colour, so it shows on every fill, in print and on the starting block.
    const halves = blockHalves(selectedStep.ra, selectedStep.rb, selectedStep.aServes, aRotation);
    const polygon = wheelPhasePolygonPath(geometry, halves.a, halves.b, WHEEL_PHASE_INSET * unit);
    phasePolygon.push(
      `<path data-phase-polygon-casing="${selected}" pointer-events="none" d="${polygon}" fill="none" stroke="${theme.paper}" stroke-width="${num(5.6 * unit)}" stroke-linejoin="round"/>`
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
    startBlock,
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
