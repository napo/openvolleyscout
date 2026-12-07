// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { EVALUATION_COLOR_NEUTRAL, getEvaluationColor, getEvaluationInk, getEvaluationTint, setEvaluationPalette, type EvaluationPalette } from '@src/domain/touch/evaluation-scale';
import { ROTATION_INDEXES, nextRotation, type RotationIndex } from '../types';
import { analyzeMatchup, phaseSequence } from '../incastro';
import { fixtureAnalysis, fixtureParams, fixtureTeam } from './svg-fixtures';
import { EM_DASH, NASTY, all, numberAttr, parseSvg } from './svg-test-utils';
import {
  MATCHUP_LEVEL_SCALE,
  MATCHUP_MIN_INK_CONTRAST,
  MATCHUP_NEGATIVE_TINT_STRENGTH,
  MATCHUP_OUTCOME_STYLES,
  MATCHUP_PHASE_OUTLINE_COLOR,
  MATCHUP_START_COLOR,
  NEUTRAL_TINT_PAPER,
  hexContrast,
  matchupLevelFill,
  hexLuminance,
  mixHex,
  outcomeLevelStyle,
  rgbToHex,
} from './svg-common';

/** The neutral step: a light tint of the grey of a touch with no evaluation. */
const NEUTRAL_FILL = mixHex(EVALUATION_COLOR_NEUTRAL, '#ffffff', NEUTRAL_TINT_PAPER);
import {
  WHEEL_DEFAULT_SIZE,
  WHEEL_PHASE_INSET,
  aStartAfterTurn,
  angleToStep,
  halfCenterAngle,
  insetPolygon,
  phaseOfWheelHalf,
  pointAngle,
  polarPoint,
  renderWheelSvg,
  sliceCenterAngle,
  wheelAlignedDegrees,
  wheelGeometry,
  wheelHalfSlicePath,
  wheelPhasePolygonPath,
  wheelPhaseSector,
  wheelRotationDegrees,
  wheelRotationSteps,
  wheelSlicePath,
  type WheelLabels,
} from './wheel-svg';

const labels: WheelLabels = { rotations: ['P1', 'P6', 'P5', 'P4', 'P3', 'P2'], cp: 'R', bp: 'S', center: '62,3%', centerCaption: 'Set win' };

afterEach(() => setEvaluationPalette('default'));

/** The angle (clockwise from the top) and the distance from the centre of a text of the wheel. */
const placeOf = (text: Element, center: { x: number; y: number }) => {
  const x = numberAttr(text, 'x');
  const y = numberAttr(text, 'y') - Number(text.getAttribute('font-size')) * 0.35;
  return { angle: pointAngle(x, y, center.x, center.y), radius: Math.hypot(x - center.x, y - center.y) };
};
const angleGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
const cornersOf = (d: string) => {
  const values = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
  return Array.from({ length: values.length / 2 }, (_, index) => ({ x: values[index * 2], y: values[index * 2 + 1] }));
};

describe('angleToStep', () => {
  it('snaps to the nearest step of 60 degrees', () => {
    expect(angleToStep(0)).toBe(0);
    expect(angleToStep(29.99)).toBe(0);
    expect(angleToStep(30.01)).toBe(1);
    expect(angleToStep(60)).toBe(1);
    expect(angleToStep(89.99)).toBe(1);
    expect(angleToStep(90.01)).toBe(2);
    expect(angleToStep(180)).toBe(3);
    expect(angleToStep(300)).toBe(5);
    expect(angleToStep(329.99)).toBe(5);
    expect(angleToStep(330.01)).toBe(0);
    expect(angleToStep(359.99)).toBe(0);
  });

  it('sends an angle exactly between two steps to the next one clockwise', () => {
    expect(angleToStep(30)).toBe(1);
    expect(angleToStep(90)).toBe(2);
    expect(angleToStep(330)).toBe(0);
    expect(angleToStep(-30)).toBe(0);
    expect(angleToStep(-90)).toBe(5);
  });

  it('wraps negative and large angles and survives bad input', () => {
    expect(angleToStep(-60)).toBe(5);
    expect(angleToStep(-29)).toBe(0);
    expect(angleToStep(-31)).toBe(5);
    expect(angleToStep(360)).toBe(0);
    expect(angleToStep(420)).toBe(1);
    expect(angleToStep(-720 + 121)).toBe(2);
    expect(angleToStep(Number.NaN)).toBe(0);
    expect(angleToStep(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('wheel geometry helpers', () => {
  it('measures angles clockwise from the top', () => {
    expect(pointAngle(100, 0, 100, 100)).toBeCloseTo(0, 9);
    expect(pointAngle(200, 100, 100, 100)).toBeCloseTo(90, 9);
    expect(pointAngle(100, 200, 100, 100)).toBeCloseTo(180, 9);
    expect(pointAngle(0, 100, 100, 100)).toBeCloseTo(270, 9);
    expect(pointAngle(100, 100, 100, 100)).toBe(0);
  });

  it('polarPoint and pointAngle are the inverse of each other', () => {
    const center = { x: 180, y: 180 };
    for (const angle of [0, 15, 60, 135, 180, 275, 359]) {
      const point = polarPoint(center, 77, angle);
      expect(pointAngle(point.x, point.y, center.x, center.y)).toBeCloseTo(angle, 6);
      expect(Math.hypot(point.x - center.x, point.y - center.y)).toBeCloseTo(77, 9);
    }
  });

  it('puts the slices in rotation order clockwise from the top, the BP half before the CP half', () => {
    expect(ROTATION_INDEXES.map((index) => sliceCenterAngle(index))).toEqual([0, 60, 120, 180, 240, 300]);
    expect(sliceCenterAngle(5, 120)).toBe(60);
    expect(halfCenterAngle(0, 'bp')).toBe(345);
    expect(halfCenterAngle(0, 'cp')).toBe(15);
    expect(halfCenterAngle(2, 'bp', 60)).toBe(165);
  });

  it('turns the inner hexagon by (bStart - aStart) steps clockwise, so the two starts meet', () => {
    for (const aStart of ROTATION_INDEXES) {
      for (const bStart of ROTATION_INDEXES) {
        const steps = wheelRotationSteps(aStart, bStart);
        expect(steps).toBe((((bStart - aStart) % 6) + 6) % 6);
        expect(wheelRotationDegrees(aStart, bStart)).toBe(steps * 60);
        // The start slice of A lands on the start slice of B.
        expect(sliceCenterAngle(aStart, wheelRotationDegrees(aStart, bStart))).toBe(sliceCenterAngle(bStart));
      }
    }
    expect(wheelRotationDegrees(2, 0)).toBe(240);
    expect(wheelRotationDegrees(0, 2)).toBe(120);
  });

  it('shifts by half a slice towards the first serve when the halves are aligned by phase', () => {
    expect(wheelRotationDegrees(0, 0, { phaseAligned: true, aServesFirst: true })).toBe(30);
    expect(wheelRotationDegrees(0, 0, { phaseAligned: true, aServesFirst: false })).toBe(330);
    expect(wheelRotationDegrees(1, 3, { phaseAligned: true })).toBe(150);
    expect(wheelRotationDegrees(1, 3, { phaseAligned: false, aServesFirst: false })).toBe(120);
  });

  it('aStartAfterTurn is the start that gives the wheel turned by those steps', () => {
    for (const aStart of ROTATION_INDEXES) {
      for (const bStart of ROTATION_INDEXES) {
        for (const steps of [-7, -1, 0, 1, 2, 5, 6, 13]) {
          const next = aStartAfterTurn(aStart, steps);
          expect(ROTATION_INDEXES).toContain(next);
          expect(wheelRotationSteps(next, bStart)).toBe((((wheelRotationSteps(aStart, bStart) + steps) % 6) + 6) % 6);
        }
      }
    }
    expect(aStartAfterTurn(0, 1)).toBe(5);
    expect(aStartAfterTurn(3, Number.NaN)).toBe(3);
  });

  it('keeps the ring of A inside the hole of B at any angle', () => {
    for (const size of [200, 360, 720]) {
      const geometry = wheelGeometry(size);
      expect(geometry.center).toEqual({ x: size / 2, y: size / 2 });
      expect(geometry.bOuter).toBeLessThanOrEqual(size / 2);
      // Circumradius of A below the apothem of the inner hexagon of B.
      expect(geometry.aOuter).toBeLessThan(geometry.bInner * Math.cos(Math.PI / 6));
      expect(geometry.aInner).toBeLessThan(geometry.aOuter);
    }
    expect(wheelGeometry(Number.NaN).size).toBe(WHEEL_DEFAULT_SIZE);
    expect(wheelGeometry(-5).size).toBe(WHEEL_DEFAULT_SIZE);
  });

  it('builds closed slice paths whose halves share the middle of the side', () => {
    const { center, bOuter, bInner } = wheelGeometry();
    const whole = wheelSlicePath(center, bOuter, bInner, 0);
    expect(whole.startsWith('M ')).toBe(true);
    expect(whole.endsWith(' Z')).toBe(true);
    expect(whole.match(/[ML] /g)).toHaveLength(4);
    const bp = wheelHalfSlicePath(center, bOuter, bInner, 0, 'bp');
    const cp = wheelHalfSlicePath(center, bOuter, bInner, 0, 'cp');
    const pointsOf = (d: string) => (d.match(/-?\d+(\.\d+)? -?\d+(\.\d+)?/g) ?? []);
    // Second and third points (middle of the outer and of the inner side) are the same in the two halves.
    expect(pointsOf(bp).slice(1, 3)).toEqual(pointsOf(cp).slice(1, 3));
    expect(pointsOf(bp)[0]).toBe(pointsOf(whole)[0]);
    expect(pointsOf(cp)[0]).toBe(pointsOf(whole)[1]);
  });
});

describe('renderWheelSvg', () => {
  const { analysis } = fixtureAnalysis();

  it('outlines each hexagon in the colour of its team, with the names in the corners', () => {
    const svg = renderWheelSvg({ analysis, labels: { ...labels, teamNames: { A: 'Home', B: 'Guests' } } });
    const document = parseSvg(svg);
    for (const team of ['A', 'B']) {
      expect(all(document, `[data-team-contour="${team}"]`)).toHaveLength(1);
      expect(all(document, `[data-team-name="${team}"]`)[0].textContent).toBe(team === 'A' ? 'Home' : 'Guests');
    }
    const colorOf = (team: string) => all(document, `[data-team-contour="${team}"]`)[0].getAttribute('stroke');
    expect(colorOf('A')).not.toBe(colorOf('B'));
    expect(colorOf('A')).not.toBe(MATCHUP_START_COLOR);
    expect(colorOf('B')).not.toBe(MATCHUP_START_COLOR);
    // The colour is a variable with a fixed fallback, so a standalone file keeps it.
    expect(all(document, '[data-team-contour="A"]')[0].getAttribute('style')).toContain('var(--matchup-team-a,');
  });

  it('outlines the starting block in yellow: one strip across both rings for the first phase of the set', () => {
    const geometry = wheelGeometry();
    for (const aServesFirst of [true, false]) {
      for (const aStart of ROTATION_INDEXES) {
        for (const bStart of ROTATION_INDEXES) {
          const fixture = fixtureAnalysis({ ra0: aStart, rb0: bStart, aServesFirst }).analysis;
          const document = parseSvg(renderWheelSvg({ analysis: fixture, labels }));
          const blocks = all(document, 'path[data-start-block]');
          expect(blocks).toHaveLength(1);
          expect(blocks[0].getAttribute('data-start-block')).toBe(`${aStart}:${bStart}:${aServesFirst ? 'A' : 'B'}`);
          // The whole strip of the first phase: the half of A and the half of B that play it.
          const first = fixture.phases[0];
          expect([first.ra, first.rb, first.aServes]).toEqual([aStart, bStart, aServesFirst]);
          const expected = wheelPhasePolygonPath(
            geometry,
            { centerAngle: sliceCenterAngle(first.ra, wheelAlignedDegrees(aStart, bStart, aServesFirst)), half: first.aServes ? 'bp' : 'cp' },
            { centerAngle: sliceCenterAngle(first.rb), half: first.aServes ? 'cp' : 'bp' },
          );
          expect(blocks[0].getAttribute('d')).toBe(expected);
          const radii = cornersOf(expected).map((corner) => Math.hypot(corner.x - geometry.center.x, corner.y - geometry.center.y));
          expect(Math.max(...radii)).toBeCloseTo(geometry.bOuter, 1);
          expect(Math.min(...radii)).toBeCloseTo(geometry.aInner * Math.cos(Math.PI / 6), 1);
          // Yellow, no fill, on a dark underline of the same shape.
          expect(blocks[0].getAttribute('stroke')).toBe(MATCHUP_START_COLOR);
          expect(MATCHUP_START_COLOR).toBe('#facc15');
          expect(blocks[0].getAttribute('fill')).toBe('none');
          const underline = all(document, 'path[data-start-block-underline]');
          expect(underline).toHaveLength(1);
          expect(underline[0].getAttribute('d')).toBe(expected);
          expect(Number(underline[0].getAttribute('stroke-width'))).toBeGreaterThan(Number(blocks[0].getAttribute('stroke-width')));
          expect(hexContrast(underline[0].getAttribute('stroke')!, MATCHUP_START_COLOR)).toBeGreaterThan(4.5);
          // The outlines of one slice of each ring are gone, with their dots.
          expect(all(document, '[data-start-outline], [data-start-outline-inner], [data-start-mark]')).toHaveLength(0);
        }
      }
    }
  });

  it('moves the starting block with the start and with the first serve', () => {
    const blockOf = (ra0: RotationIndex, rb0: RotationIndex, aServesFirst: boolean) => {
      const fixture = fixtureAnalysis({ ra0, rb0, aServesFirst }).analysis;
      const block = parseSvg(renderWheelSvg({ analysis: fixture, labels })).querySelector('path[data-start-block]')!;
      return { key: block.getAttribute('data-start-block'), d: block.getAttribute('d') };
    };
    const before = blockOf(0, 0, true);
    // Another start of A: the inner hexagon turns under the same half of B, which is still the start.
    const otherStart = blockOf(4, 0, true);
    expect(otherStart.key).toBe('4:0:A');
    expect(otherStart.d).toBe(before.d);
    // Another start of B, or the other first serve: the block is another strip.
    expect(blockOf(0, 2, true).d).not.toBe(before.d);
    expect(blockOf(0, 0, false).key).toBe('0:0:B');
    expect(blockOf(0, 0, false).d).not.toBe(before.d);
    // The starts given to the drawing win over those of the analysis, and the block follows a drag.
    const given = parseSvg(renderWheelSvg({ analysis, labels, aStart: 3, bStart: 1 })).querySelector('path[data-start-block]')!;
    expect(given.getAttribute('data-start-block')).toBe('3:1:A');
    const dragged = parseSvg(renderWheelSvg({ analysis, labels, dragDegrees: 20 })).querySelector('path[data-start-block]')!;
    expect(dragged.getAttribute('d')).not.toBe(before.d);
  });

  it('is well-formed XML with a square viewBox and no ids or definitions', () => {
    const svg = renderWheelSvg({ analysis, selectedPhase: 0, labels });
    const root = parseSvg(svg).documentElement;
    expect(root.getAttribute('viewBox')).toBe('0 0 360 360');
    expect(root.getAttribute('width')).toBe('360');
    expect(root.getAttribute('data-matchup-wheel')).toBe('true');
    expect(svg).not.toMatch(/\sid="/);
    expect(svg).not.toContain('<defs');
    expect(svg).not.toContain('<style');
    expect(svg).not.toContain('class=');
    expect(svg).not.toContain(EM_DASH);
  });

  it('draws six slices for each team, each split in a BP and a CP half', () => {
    const document = parseSvg(renderWheelSvg({ analysis, labels }));
    expect(all(document, '[data-ring]').map((ring) => ring.getAttribute('data-ring'))).toEqual(['B', 'A']);
    expect(all(document, '[data-ring-slice]')).toHaveLength(12);
    const halves = all(document, 'path[data-slice]');
    expect(halves).toHaveLength(24);
    for (const team of ['A', 'B']) {
      for (const rotation of ROTATION_INDEXES) {
        const own = halves.filter((half) => half.getAttribute('data-slice') === `${team}:${rotation}`);
        expect(own.map((half) => half.getAttribute('data-half'))).toEqual(['bp', 'cp']);
        expect(own.every((half) => half.parentElement?.getAttribute('data-ring-slice') === `${team}:${rotation}`)).toBe(true);
      }
    }
    // One label for each half (two for each slice), the caller's text; no label on the line between two blocks.
    const blockLabels = all(document, 'text[data-block-label]');
    expect(blockLabels).toHaveLength(24);
    for (const label of blockLabels) {
      expect(label.textContent).toBe(labels.rotations[numberAttr(label, 'data-label-rotation')]);
    }
    expect(all(document, 'text[data-slice-label]')).toHaveLength(0);
  });

  it('writes in every block the rotation of A, the rotation of B and whether A serves or receives, for every pair of starts and both first serves', () => {
    const { center } = wheelGeometry();
    for (const aServesFirst of [true, false]) {
      for (const aStart of ROTATION_INDEXES) {
        for (const bStart of ROTATION_INDEXES) {
          // The phases are those of the real analysis: the drawing must say the same.
          const fixture = fixtureAnalysis({ ra0: aStart, rb0: bStart, aServesFirst }).analysis;
          const document = parseSvg(renderWheelSvg({ analysis: fixture, labels }));
          expect(fixture.phases).toHaveLength(12);
          for (const phase of fixture.phases) {
            const labelA = document.querySelector(`text[data-block-label="A:${phase.index}"]`)!;
            const labelB = document.querySelector(`text[data-block-label="B:${phase.index}"]`)!;
            const tag = document.querySelector(`text[data-block-tag="${phase.index}"]`)!;
            expect(labelA.textContent).toBe(labels.rotations[phase.ra]);
            expect(labelB.textContent).toBe(labels.rotations[phase.rb]);
            expect(tag.textContent).toBe(phase.aServes ? 'S' : 'R');
            expect(tag.getAttribute('data-a-serves')).toBe(String(phase.aServes));
            // All three on the middle line of the block (the 30 degrees of the phase), from the centre outwards: tag, A, B.
            const middle = halfCenterAngle(phase.rb, phase.aServes ? 'cp' : 'bp');
            const places = [tag, labelA, labelB].map((text) => placeOf(text, center));
            for (const place of places) expect(angleGap(place.angle, middle)).toBeLessThan(0.5);
            expect(places[0].radius).toBeLessThan(places[1].radius);
            expect(places[1].radius).toBeLessThan(places[2].radius);
            // The block is the one where the wheel draws the phase: number `index` clockwise from the starting block.
            expect(wheelPhaseSector(phase, aStart, bStart, aServesFirst)).toBe(phase.index);
            // The text on each half reads on its fill.
            for (const [text, team] of [[labelA, 'A'], [tag, 'A'], [labelB, 'B']] as const) {
              const rotation = team === 'A' ? phase.ra : phase.rb;
              const half = (team === 'A' ? phase.aServes : !phase.aServes) ? 'bp' : 'cp';
              const fill = document.querySelector(`path[data-slice="${team}:${rotation}"][data-half="${half}"]`)!.getAttribute('fill')!;
              expect(hexContrast(fill, text.getAttribute('fill')!)).toBeGreaterThanOrEqual(MATCHUP_MIN_INK_CONTRAST);
            }
          }
          // A slice of A is one rotation of A with two blocks: A serves against Ry, then A receives against the rotation after Ry.
          for (const rotation of ROTATION_INDEXES) {
            const serving = fixture.phases.find((phase) => phase.ra === rotation && phase.aServes)!;
            const receiving = fixture.phases.find((phase) => phase.ra === rotation && !phase.aServes)!;
            expect(receiving.rb).toBe(nextRotation(serving.rb));
            const places = [serving, receiving].map((phase) => placeOf(document.querySelector(`text[data-block-label="A:${phase.index}"]`)!, center).angle);
            // The serving block comes first, clockwise, and the two are side by side.
            expect((((places[1] - places[0]) % 360) + 360) % 360).toBeCloseTo(30, 0);
          }
        }
      }
    }
  });

  it('follows the example of the cycle: P1 serves against P2, P1 receives against P1, P6 serves against P1, P6 receives against P6', () => {
    // Index 0 = P1, 1 = P6, 5 = P2.
    const fixture = fixtureAnalysis({ ra0: 0, rb0: 5, aServesFirst: true }).analysis;
    const document = parseSvg(renderWheelSvg({ analysis: fixture, labels }));
    const block = (index: number) => [
      document.querySelector(`text[data-block-tag="${index}"]`)!.textContent,
      document.querySelector(`text[data-block-label="A:${index}"]`)!.textContent,
      document.querySelector(`text[data-block-label="B:${index}"]`)!.textContent,
    ];
    expect([0, 1, 2, 3].map(block)).toEqual([['S', 'P1', 'P2'], ['R', 'P1', 'P1'], ['S', 'P6', 'P1'], ['R', 'P6', 'P6']]);
    // With the other first serve the first block is the receiving one.
    const receiving = parseSvg(renderWheelSvg({ analysis: fixtureAnalysis({ ra0: 0, rb0: 5, aServesFirst: false }).analysis, labels }));
    expect(receiving.querySelector('text[data-block-tag="0"]')!.textContent).toBe('R');
    expect(receiving.querySelector('text[data-block-label="B:0"]')!.textContent).toBe('P2');
    expect(receiving.querySelector('text[data-block-label="B:1"]')!.textContent).toBe('P2');
    expect(receiving.querySelector('text[data-block-label="A:1"]')!.textContent).toBe('P6');
  });

  it('ties every half to its phase: each of the 12 phases once in each ring, with the outcome of the phase', () => {
    for (const aServesFirst of [true, false]) {
      const fixture = fixtureAnalysis({ ra0: 4, rb0: 1, aServesFirst }).analysis;
      const document = parseSvg(renderWheelSvg({ analysis: fixture, labels }));
      for (const team of ['A', 'B'] as const) {
        const halves = all(document, `path[data-slice^="${team}:"]`);
        expect(halves.map((half) => numberAttr(half, 'data-phase')).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
        for (const half of halves) {
          const phase = fixture.phases[numberAttr(half, 'data-phase')];
          const rotation = Number(half.getAttribute('data-slice')!.split(':')[1]);
          const teamServes = team === 'A' ? phase.aServes : !phase.aServes;
          expect(team === 'A' ? phase.ra : phase.rb).toBe(rotation);
          expect(half.getAttribute('data-half')).toBe(teamServes ? 'bp' : 'cp');
          expect(half.getAttribute('data-outcome')).toBe(phase.outcome);
          expect(half.getAttribute('fill')).toBe(outcomeLevelStyle(phase.level).fill);
          expect(numberAttr(half, 'data-level')).toBe(phase.level.level);
          expect(phaseOfWheelHalf(fixture.phases, team, rotation as RotationIndex, teamServes ? 'bp' : 'cp')).toBe(phase);
        }
      }
    }
  });

  it('colours the fixture as expected and repeats the meaning with a sign', () => {
    // A is strong in break point in P1 (index 0) and weak in side-out in P4 (index 3).
    const document = parseSvg(renderWheelSvg({ analysis, labels }));
    const outcomeOf = (slice: string, half: string) => document.querySelector(`path[data-slice="${slice}"][data-half="${half}"]`)?.getAttribute('data-outcome');
    expect(outcomeOf('A:0', 'bp')).toBe('positive');
    expect(outcomeOf('A:3', 'cp')).toBe('negative');
    expect(outcomeOf('A:1', 'cp')).toBe('neutral');
    const halves = all(document, 'path[data-slice]');
    const count = (outcome: string) => halves.filter((half) => half.getAttribute('data-outcome') === outcome).length;
    // One sign for each block (two halves), of the kind of its outcome.
    expect(all(document, '[data-outcome-symbol="plus"]')).toHaveLength(count('positive') / 2);
    expect(all(document, '[data-outcome-symbol="minus"]')).toHaveLength(count('negative') / 2);
    expect(all(document, '[data-outcome-symbol="equal"]')).toHaveLength(count('neutral') / 2);
    expect(count('positive')).toBe(2);
    expect(count('negative')).toBe(2);
    // The three tones are different colours.
    expect(new Set((['positive', 'neutral', 'negative'] as const).map((tone) => outcomeLevelStyle({ tone }).fill)).size).toBe(3);
    expect(new Set(Object.values(MATCHUP_OUTCOME_STYLES).map((style) => style.symbol)).size).toBe(3);
  });

  it('rotates the inner hexagon for every pair of starts, with paths that match the exported geometry', () => {
    const geometry = wheelGeometry();
    for (const aStart of ROTATION_INDEXES) {
      for (const bStart of ROTATION_INDEXES) {
        const fixture = fixtureAnalysis({ ra0: aStart, rb0: bStart }).analysis;
        const document = parseSvg(renderWheelSvg({ analysis: fixture, labels }));
        const ringA = document.querySelector('[data-ring="A"]')!;
        // The fixture has A serving first: the steps of 60 degrees, plus half a slice clockwise.
        const steps = (((bStart - aStart) % 6) + 6) % 6;
        const expected = (steps * 60 + 30) % 360;
        expect(numberAttr(ringA, 'data-rotation')).toBe(expected);
        expect(numberAttr(ringA, 'data-rotation-steps')).toBe(steps);
        expect(document.querySelector('[data-ring="B"]')!.hasAttribute('data-rotation')).toBe(false);
        // No transform: the geometry itself is rotated, so the texts stay upright.
        expect(ringA.hasAttribute('transform')).toBe(false);
        for (const rotation of ROTATION_INDEXES) {
          const half = document.querySelector(`path[data-slice="A:${rotation}"][data-half="cp"]`)!;
          expect(half.getAttribute('d')).toBe(wheelHalfSlicePath(geometry.center, geometry.aOuter, geometry.aInner, sliceCenterAngle(rotation, expected), 'cp'));
          const outer = document.querySelector(`path[data-slice="B:${rotation}"][data-half="bp"]`)!;
          expect(outer.getAttribute('d')).toBe(wheelHalfSlicePath(geometry.center, geometry.bOuter, geometry.bInner, sliceCenterAngle(rotation), 'bp'));
        }
        // The start slice of A is half a slice after the start slice of B (A serves first): its serving half is under the receiving
        // half of B, so in the first block the two start rotations are written on the same line.
        const angleOf = (label: string) => placeOf(document.querySelector(`text[data-block-label="${label}"]`)!, geometry.center).angle;
        expect(document.querySelector('text[data-block-label="A:0"]')!.getAttribute('data-label-rotation')).toBe(String(aStart));
        expect(document.querySelector('text[data-block-label="B:0"]')!.getAttribute('data-label-rotation')).toBe(String(bStart));
        expect(angleGap(angleOf('A:0'), angleOf('B:0'))).toBeLessThan(0.5);
        expect(angleGap(angleOf('A:0'), halfCenterAngle(bStart, 'cp'))).toBeLessThan(0.5);
        // The two start slices are marked for the wrapper, and one starting block is drawn.
        expect(all(document, '[data-ring-slice][data-start="true"]').map((slice) => slice.getAttribute('data-ring-slice')).sort()).toEqual([`A:${aStart}`, `B:${bStart}`]);
        expect(all(document, '[data-start-block]')).toHaveLength(1);
      }
    }
  });

  it('uses the given starts, the half-slice alignment and the drag angle', () => {
    const base = { analysis, labels };
    const rotationOf = (svg: string) => numberAttr(parseSvg(svg).querySelector('[data-ring="A"]')!, 'data-rotation');
    // By default the halves are aligned by phase: half a slice towards the first serve.
    expect(rotationOf(renderWheelSvg(base))).toBe(30);
    expect(rotationOf(renderWheelSvg({ ...base, phaseAligned: true }))).toBe(30);
    expect(rotationOf(renderWheelSvg({ ...base, aStart: 1, bStart: 0 }))).toBe(330);
    const bFirst = fixtureAnalysis({ aServesFirst: false }).analysis;
    expect(rotationOf(renderWheelSvg({ analysis: bFirst, labels }))).toBe(330);
    // The old look, slice under slice, is still there when asked.
    expect(rotationOf(renderWheelSvg({ ...base, phaseAligned: false }))).toBe(0);
    expect(rotationOf(renderWheelSvg({ ...base, phaseAligned: false, aStart: 1, bStart: 0 }))).toBe(300);
    expect(rotationOf(renderWheelSvg({ analysis: bFirst, labels, phaseAligned: false }))).toBe(0);
    expect(rotationOf(renderWheelSvg({ ...base, dragDegrees: 17.5 }))).toBe(47.5);
    expect(rotationOf(renderWheelSvg({ ...base, dragDegrees: -40 }))).toBe(350);
    expect(rotationOf(renderWheelSvg({ ...base, dragDegrees: Number.NaN }))).toBe(30);
  });

  it('puts the two halves of every phase face to face: the 12 phases are the 12 sectors, for every pair of starts and both first serves', () => {
    for (const aServesFirst of [true, false]) {
      for (const aStart of ROTATION_INDEXES) {
        for (const bStart of ROTATION_INDEXES) {
          const rotation = wheelAlignedDegrees(aStart, bStart, aServesFirst);
          const phases = phaseSequence(aStart, bStart, aServesFirst);
          expect(phases).toHaveLength(12);
          const sectors = phases.map((phase) => {
            // The half of A that plays the phase and the half of B that plays it are on the same 30 degrees.
            const angleA = halfCenterAngle(phase.ra, phase.aServes ? 'bp' : 'cp', rotation);
            const angleB = halfCenterAngle(phase.rb, phase.aServes ? 'cp' : 'bp');
            expect(angleA).toBe(angleB);
            // A sector is centred 15 degrees after a multiple of 30.
            expect((angleB - 15) % 30).toBe(0);
            return (angleB - 15) / 30;
          });
          // One phase for each of the 12 sectors, and the phases run clockwise from the first one.
          expect([...sectors].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
          phases.forEach((phase, index) => {
            expect(sectors[index]).toBe((sectors[0] + index) % 12);
            expect(wheelPhaseSector(phase, aStart, bStart, aServesFirst)).toBe(index);
          });
          // The first phase: the start of A serves under the receiving half of the start of B, or receives under its serving half.
          expect(phases[0].ra).toBe(aStart);
          expect(phases[0].rb).toBe(bStart);
          expect(sectors[0] * 30 + 15).toBe(halfCenterAngle(bStart, aServesFirst ? 'cp' : 'bp'));
          // The outer hexagon never moves; the inner one is half a slice from the plain steps, towards the first serve.
          expect(rotation).toBe((((wheelRotationSteps(aStart, bStart) * 60 + (aServesFirst ? 30 : -30)) % 360) + 360) % 360);
        }
      }
    }
  });

  it('draws what the geometry says: in the picture the two halves of each phase of the analysis share their 30 degrees', () => {
    const { center } = wheelGeometry();
    // Angles of the corners of a half, read back from its path.
    const spanOf = (half: Element): number[] => {
      const values = half.getAttribute('d')!.match(/-?\d+(\.\d+)?/g)!.map(Number);
      const angles = [0, 1, 2, 3].map((index) => Math.round(pointAngle(values[index * 2], values[index * 2 + 1], center.x, center.y)) % 360);
      return [...new Set(angles)].sort((a, b) => a - b);
    };
    for (const aServesFirst of [true, false]) {
      for (const [ra0, rb0] of [[0, 0], [4, 1], [2, 5], [5, 3]] as const) {
        const fixture = fixtureAnalysis({ ra0, rb0, aServesFirst }).analysis;
        const document = parseSvg(renderWheelSvg({ analysis: fixture, labels }));
        const spans = fixture.phases.map((phase) => {
          const halfA = document.querySelector(`path[data-slice="A:${phase.ra}"][data-half="${phase.aServes ? 'bp' : 'cp'}"]`)!;
          const halfB = document.querySelector(`path[data-slice="B:${phase.rb}"][data-half="${phase.aServes ? 'cp' : 'bp'}"]`)!;
          // Both halves carry the index of the phase, and cover the same two edges.
          expect(numberAttr(halfA, 'data-phase')).toBe(phase.index);
          expect(numberAttr(halfB, 'data-phase')).toBe(phase.index);
          expect(spanOf(halfA)).toEqual(spanOf(halfB));
          return spanOf(halfB).join('-');
        });
        expect(new Set(spans).size).toBe(12);
      }
    }
  });

  it('marks the pair of halves of the selected phase and draws one polygon around them, with no line and no dark outlines', () => {
    const geometry = wheelGeometry();
    for (const aServesFirst of [true, false]) {
      const fixture = fixtureAnalysis({ ra0: 2, rb0: 4, aServesFirst }).analysis;
      const rotation = wheelAlignedDegrees(2, 4, aServesFirst);
      for (const selectedPhase of [0, 1, 5, 11]) {
        const document = parseSvg(renderWheelSvg({ analysis: fixture, selectedPhase, labels }));
        const selected = all(document, 'path[data-selected="true"]');
        expect(selected).toHaveLength(2);
        expect(selected.map((half) => half.getAttribute('data-slice')![0]).sort()).toEqual(['A', 'B']);
        expect(selected.every((half) => numberAttr(half, 'data-phase') === selectedPhase)).toBe(true);
        // The old marks are gone.
        expect(all(document, '[data-selected-outline], [data-selected-link]')).toHaveLength(0);
        const polygons = all(document, 'path[data-phase-polygon]');
        expect(polygons).toHaveLength(1);
        expect(numberAttr(polygons[0], 'data-phase-polygon')).toBe(selectedPhase);
        const phase = fixture.phases[selectedPhase];
        const halfA = { centerAngle: sliceCenterAngle(phase.ra, rotation), half: phase.aServes ? 'bp' : 'cp' } as const;
        const halfB = { centerAngle: sliceCenterAngle(phase.rb), half: phase.aServes ? 'cp' : 'bp' } as const;
        const expected = wheelPhasePolygonPath(geometry, halfA, halfB, WHEEL_PHASE_INSET);
        expect(polygons[0].getAttribute('d')).toBe(expected);
        // With the halves aligned the block is the radial strip of the sector: every corner on one of its two edges, from the inner side of A to the outer side of B.
        const block = wheelPhasePolygonPath(geometry, halfA, halfB);
        const middle = halfCenterAngle(phase.rb, phase.aServes ? 'cp' : 'bp');
        const edges = [(middle + 345) % 360, (middle + 15) % 360];
        for (const corner of cornersOf(block)) {
          const angle = pointAngle(corner.x, corner.y, geometry.center.x, geometry.center.y);
          expect(edges.some((edge) => angleGap(angle, edge) < 0.5)).toBe(true);
        }
        const radii = cornersOf(block).map((corner) => Math.hypot(corner.x - geometry.center.x, corner.y - geometry.center.y));
        expect(Math.max(...radii)).toBeCloseTo(geometry.bOuter, 1);
        expect(Math.min(...radii)).toBeCloseTo(geometry.aInner * Math.cos(Math.PI / 6), 1);
        // The outline of the phase is a little inside its block: every corner strictly between the two edges and the two ends.
        for (const corner of cornersOf(expected)) {
          const angle = pointAngle(corner.x, corner.y, geometry.center.x, geometry.center.y);
          expect(angleGap(angle, middle)).toBeLessThan(15);
          const radius = Math.hypot(corner.x - geometry.center.x, corner.y - geometry.center.y);
          expect(radius).toBeLessThan(geometry.bOuter - WHEEL_PHASE_INSET / 2);
          expect(radius).toBeGreaterThan(geometry.aInner * Math.cos(Math.PI / 6) + WHEEL_PHASE_INSET / 2);
        }
        // Dark green with a variable for the accessibility palettes, no fill, on a casing of the paper colour.
        expect(polygons[0].getAttribute('stroke')).toBe(MATCHUP_PHASE_OUTLINE_COLOR);
        expect(MATCHUP_PHASE_OUTLINE_COLOR).toBe('#14532d');
        expect(polygons[0].getAttribute('style')).toContain('var(--matchup-phase-outline,#14532d)');
        expect(polygons[0].getAttribute('fill')).toBe('none');
        const casing = document.querySelector('path[data-phase-polygon-casing]')!;
        expect(casing.getAttribute('d')).toBe(expected);
        expect(casing.getAttribute('stroke')).toBe('#ffffff');
        expect(Number(casing.getAttribute('stroke-width'))).toBeGreaterThan(Number(polygons[0].getAttribute('stroke-width')));
        // Above the slices, the contours and the starting block; below the labels and the signs.
        const order = (selector: string) => {
          const markup = document.documentElement.innerHTML;
          return markup.indexOf(selector);
        };
        expect(order('data-phase-polygon-casing=')).toBeGreaterThan(order('data-start-block='));
        expect(order('data-phase-polygon=')).toBeGreaterThan(order('data-team-contour='));
        expect(order('data-phase-polygon=')).toBeLessThan(order('data-wheel-marks='));
      }
    }
    for (const selectedPhase of [undefined, null, -1, 12, 3.5]) {
      const document = parseSvg(renderWheelSvg({ analysis, selectedPhase, labels }));
      expect(all(document, '[data-selected], [data-phase-polygon], [data-phase-polygon-casing]')).toHaveLength(0);
    }
  });

  it('keeps the selected phase and the starting block apart when they are the same block', () => {
    const geometry = wheelGeometry();
    // Phase 0 is the starting block: the green outline is inside the yellow one, with paper between the two.
    const document = parseSvg(renderWheelSvg({ analysis, selectedPhase: 0, labels }));
    const start = document.querySelector('path[data-start-block]')!;
    const underline = document.querySelector('path[data-start-block-underline]')!;
    const polygon = document.querySelector('path[data-phase-polygon]')!;
    const casing = document.querySelector('path[data-phase-polygon-casing]')!;
    expect(polygon.getAttribute('d')).not.toBe(start.getAttribute('d'));
    expect(polygon.getAttribute('d')).toBe(wheelPhasePolygonPath(geometry, { centerAngle: sliceCenterAngle(0, 30), half: 'bp' }, { centerAngle: 0, half: 'cp' }, WHEEL_PHASE_INSET));
    // Half the yellow line and half the green one fit in the inset, and the dark underline is not covered by the casing.
    const width = (path: Element) => Number(path.getAttribute('stroke-width'));
    expect(WHEEL_PHASE_INSET - width(polygon) / 2).toBeGreaterThan(width(start) / 2);
    expect(WHEEL_PHASE_INSET - width(casing) / 2).toBeGreaterThanOrEqual(width(underline) / 2);
    expect(polygon.getAttribute('stroke')).not.toBe(start.getAttribute('stroke'));
    // Another phase selected: the starting block stays where it was.
    const other = parseSvg(renderWheelSvg({ analysis, selectedPhase: 5, labels }));
    expect(other.querySelector('path[data-start-block]')!.getAttribute('d')).toBe(start.getAttribute('d'));
    // The inset scales with the drawing.
    const small = parseSvg(renderWheelSvg({ analysis, selectedPhase: 0, labels, size: 180 }));
    expect(small.querySelector('path[data-phase-polygon]')!.getAttribute('d'))
      .toBe(wheelPhasePolygonPath(wheelGeometry(180), { centerAngle: sliceCenterAngle(0, 30), half: 'bp' }, { centerAngle: 0, half: 'cp' }, WHEEL_PHASE_INSET / 2));
  });

  it('insetPolygon moves every side inwards by the same distance, whatever the direction of the outline', () => {
    const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    const expected = [{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 8 }, { x: 2, y: 8 }];
    const rounded = (points: { x: number; y: number }[]) => points.map((point) => ({ x: Math.round(point.x * 1000) / 1000, y: Math.round(point.y * 1000) / 1000 }));
    expect(rounded(insetPolygon(square, 2))).toEqual(expected);
    expect(rounded(insetPolygon([...square].reverse(), 2))).toEqual([...expected].reverse());
    // A corner in the middle of a side just moves with the side; a repeated corner is dropped.
    const withMiddle = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    expect(rounded(insetPolygon(withMiddle, 2))).toEqual([{ x: 2, y: 2 }, { x: 5, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 8 }, { x: 2, y: 8 }]);
    expect(insetPolygon(square, 0)).toEqual(square);
    expect(insetPolygon(square.slice(0, 2), 2)).toEqual(square.slice(0, 2));
  });

  it('the polygon follows the phase from sector to sector, and the inner hexagon while it is dragged', () => {
    const paths = new Set<string>();
    for (let selectedPhase = 0; selectedPhase < 12; selectedPhase += 1) {
      paths.add(parseSvg(renderWheelSvg({ analysis, selectedPhase, labels })).querySelector('[data-phase-polygon]')!.getAttribute('d')!);
    }
    expect(paths.size).toBe(12);
    const still = parseSvg(renderWheelSvg({ analysis, selectedPhase: 3, labels })).querySelector('[data-phase-polygon]')!.getAttribute('d');
    const dragged = parseSvg(renderWheelSvg({ analysis, selectedPhase: 3, labels, dragDegrees: 20 })).querySelector('[data-phase-polygon]')!.getAttribute('d');
    expect(dragged).not.toBe(still);
  });

  it('paints three steps of intensity on each side, pale and dashed with little data, always with the sign', () => {
    // A against an even B: the receiving rate of A by rotation sets the distance from the reference (60 out of 100).
    const cpOfA = [0.6, 0.62, 0.65, 0.7, 0.78, 0.42];
    const params = fixtureParams();
    const A = fixtureTeam({ prefix: 'a', cp: cpOfA, bp: 0.4, rallies: 100 }, params);
    const B = fixtureTeam({ prefix: 'b', cp: 0.6, bp: 0.4, rallies: 100 }, params);
    const leveled = analyzeMatchup({ A, B, ra0: 0, rb0: 0, aServesFirst: true, params, names: { A: 'A', B: 'B' } });
    const document = parseSvg(renderWheelSvg({ analysis: leveled, labels }));
    const levelsSeen = new Set<string>();
    for (const phase of leveled.phases) {
      for (const team of ['A', 'B'] as const) {
        const rotation = team === 'A' ? phase.ra : phase.rb;
        const half = (team === 'A' ? phase.aServes : !phase.aServes) ? 'bp' : 'cp';
        const path = document.querySelector(`path[data-slice="${team}:${rotation}"][data-half="${half}"]`)!;
        expect(path.getAttribute('data-outcome')).toBe(phase.level.tone);
        expect(numberAttr(path, 'data-level')).toBe(phase.level.level);
        expect(path.getAttribute('fill')).toBe(outcomeLevelStyle(phase.level).fill);
      }
      levelsSeen.add(`${phase.level.tone}:${phase.level.level}`);
    }
    expect([...levelsSeen].sort()).toEqual(['negative:3', 'neutral:0', 'positive:1', 'positive:2', 'positive:3']);
    // One sign for each block, whatever the intensity.
    expect(all(document, '[data-outcome-symbol]')).toHaveLength(12);
    expect(all(document, '[data-thin], [data-thin-edge]')).toHaveLength(0);

    // The same teams seen in very few rallies: every half is pale, with a dashed edge above it.
    const thinA = fixtureTeam({ prefix: 'a', cp: cpOfA, bp: 0.4, rallies: 5 }, params);
    const thinB = fixtureTeam({ prefix: 'b', cp: 0.6, bp: 0.4, rallies: 5 }, params);
    const thin = analyzeMatchup({ A: thinA, B: thinB, ra0: 0, rb0: 0, aServesFirst: true, params, names: { A: 'A', B: 'B' } });
    expect(thin.phases.every((phase) => phase.level.lowReliability)).toBe(true);
    const thinDocument = parseSvg(renderWheelSvg({ analysis: thin, labels }));
    expect(all(thinDocument, 'path[data-slice][data-thin="true"]')).toHaveLength(24);
    const edges = all(thinDocument, 'path[data-thin-edge]');
    expect(edges).toHaveLength(24);
    expect(edges.every((edge) => edge.getAttribute('stroke-dasharray') && edge.getAttribute('fill') === 'none')).toBe(true);
    expect(all(thinDocument, '[data-outcome-symbol]')).toHaveLength(12);
    for (const phase of thin.phases) {
      const path = thinDocument.querySelector(`path[data-slice="A:${phase.ra}"][data-half="${phase.aServes ? 'bp' : 'cp'}"]`)!;
      expect(path.getAttribute('fill')).toBe(outcomeLevelStyle(phase.level).fill);
      if (phase.level.tone !== 'neutral') expect(path.getAttribute('fill')).not.toBe(outcomeLevelStyle({ ...phase.level, lowReliability: false }).fill);
    }
  });

  it('leaves the pointer to the halves: texts, signs and outlines take no events', () => {
    const document = parseSvg(renderWheelSvg({ analysis, selectedPhase: 2, labels }));
    for (const text of all(document, 'text')) {
      const own = text.getAttribute('pointer-events') === 'none';
      const inherited = text.closest('[data-wheel-marks]')?.getAttribute('pointer-events') === 'none';
      expect(own || inherited).toBe(true);
    }
    const overlays = all(document, '[data-phase-polygon], [data-phase-polygon-casing], [data-start-block], [data-start-block-underline], [data-team-contour], [data-outcome-symbol]');
    expect(overlays).toHaveLength(12 + 6);
    for (const overlay of overlays) {
      expect(overlay.getAttribute('pointer-events')).toBe('none');
    }
    expect(all(document, 'path[data-slice][pointer-events]')).toHaveLength(0);
  });

  it('writes the labels of the caller, escaped', () => {
    const svg = renderWheelSvg({
      analysis,
      labels: { rotations: [NASTY, 'b', 'c', 'd', 'e', 'f'], cp: '<CP>', bp: 'B&P', center: '"1"', centerCaption: "it's", title: NASTY, phaseTitles: analysis.phases.map((phase) => `${phase.index} <i>&`) },
    });
    const document = parseSvg(svg);
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('R&amp;D &lt;b&gt;&quot;Volley&quot;&lt;/b&gt; &apos;A&apos;');
    expect(document.querySelector('title')?.textContent).toBe(NASTY);
    expect(all(document, 'text[data-label-rotation="0"]').map((label) => label.textContent)).toEqual([NASTY, NASTY, NASTY, NASTY]);
    expect(document.querySelector('[data-wheel-center="value"]')?.textContent).toBe('"1"');
    expect(document.querySelector('[data-wheel-center="caption"]')?.textContent).toBe("it's");
    const tags = all(document, 'text').map((text) => text.textContent);
    // The tags say what team A does: one for each block, on the half of A.
    expect(tags.filter((text) => text === '<CP>')).toHaveLength(6);
    expect(tags.filter((text) => text === 'B&P')).toHaveLength(6);
    // The tooltip of the two halves of a block is the phase in words; without the texts there is none.
    expect(svg).not.toContain('<i>');
    for (const half of all(document, 'path[data-slice]')) {
      expect(half.querySelector('title')?.textContent).toBe(`${half.getAttribute('data-phase')} <i>&`);
    }
    expect(all(parseSvg(renderWheelSvg({ analysis, labels })), 'path[data-slice] title')).toHaveLength(0);
  });

  it('scales with the size and works without the optional labels', () => {
    const svg = renderWheelSvg({ analysis, labels: { rotations: [], cp: '', bp: '' }, size: 180 });
    const document = parseSvg(svg);
    expect(document.documentElement.getAttribute('viewBox')).toBe('0 0 180 180');
    expect(all(document, 'path[data-slice]')).toHaveLength(24);
    expect(all(document, '[data-wheel-center]')).toHaveLength(0);
    expect(document.querySelector('title')).toBeNull();
    // Every coordinate of the halves stays inside the square.
    for (const half of all(document, 'path[data-slice]')) {
      for (const value of half.getAttribute('d')!.match(/-?\d+(\.\d+)?/g)!.map(Number)) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(180);
      }
    }
  });

  it('takes the colours of the frame from the theme', () => {
    const svg = renderWheelSvg({ analysis, selectedPhase: 0, labels, theme: { ink: '#123456', paper: '#fefefe', fontFamily: 'Ubuntu' } });
    const document = parseSvg(svg);
    expect(document.documentElement.getAttribute('font-family')).toBe('Ubuntu');
    expect(document.querySelector('[data-start-block-underline]')?.getAttribute('stroke')).toBe('#123456');
    // The casing of the phase polygon is the paper of the theme.
    expect(document.querySelector('[data-phase-polygon-casing]')?.getAttribute('stroke')).toBe('#fefefe');
    expect(document.querySelector('rect')?.getAttribute('fill')).toBe('#fefefe');
  });
});

describe('outcomeLevelStyle', () => {
  const PALETTES: readonly EvaluationPalette[] = ['default', 'colorblind', 'grayscale'];
  const tintOfMinus = () => rgbToHex(getEvaluationTint('serve', '-', MATCHUP_NEGATIVE_TINT_STRENGTH));

  it('paints the seven steps with the evaluation scale of the app, from "=" (worst) to "#" (best) around grey', () => {
    // The colours of today, written out: a change of the scale of the app shows here.
    expect(MATCHUP_LEVEL_SCALE.map((level) => outcomeLevelStyle(level).fill))
      .toEqual(['#ff0000', '#f79646', '#fcd5b5', NEUTRAL_FILL, '#adff2f', '#90ee90', '#00ff00']);
    for (const palette of PALETTES) {
      setEvaluationPalette(palette);
      const fills = MATCHUP_LEVEL_SCALE.map((level) => outcomeLevelStyle(level).fill);
      // The grey palette has its own neutral and first negative step, so the greys stay in order (see below).
      const grey = palette === 'grayscale';
      expect(fills).toEqual([
        getEvaluationColor('serve', '='),
        getEvaluationColor('serve', '-'),
        grey ? mixHex(getEvaluationColor('serve', '!'), getEvaluationColor('serve', '-'), 0.5) : tintOfMinus(),
        grey ? getEvaluationColor('serve', '!') : NEUTRAL_FILL,
        getEvaluationColor('serve', '+'),
        getEvaluationColor('serve', '/'),
        getEvaluationColor('serve', '#'),
      ]);
      expect(MATCHUP_LEVEL_SCALE.map((level) => matchupLevelFill(level.tone, level.level))).toEqual(fills);
      // Seven different colours, none of them the yellow of the starting block.
      expect(new Set(fills).size).toBe(7);
      expect(fills).not.toContain(MATCHUP_START_COLOR);
      // The first negative step is the colour of "-" made lighter.
      expect(hexContrast(fills[2], '#ffffff')).toBeLessThan(hexContrast(fills[1], '#ffffff'));
    }
    // The three palettes give three different scales.
    const scales = PALETTES.map((palette) => {
      setEvaluationPalette(palette);
      return MATCHUP_LEVEL_SCALE.map((level) => outcomeLevelStyle(level).fill).join();
    });
    expect(new Set(scales).size).toBe(3);
  });

  it('in the grey palette the seven steps go from dark to light without a break', () => {
    setEvaluationPalette('grayscale');
    const fills = MATCHUP_LEVEL_SCALE.map((level) => outcomeLevelStyle(level).fill);
    expect(fills).toEqual(['#000000', '#595959', '#747474', '#8e8e8e', '#b8b8b8', '#dcdcdc', '#ffffff']);
    const lights = fills.map(hexLuminance);
    for (let index = 1; index < lights.length; index += 1) {
      expect(lights[index]).toBeGreaterThan(lights[index - 1]);
      // Two neighbours are never the same grey to the eye.
      expect(hexContrast(fills[index], fills[index - 1])).toBeGreaterThan(1.25);
    }
    // The pale fills of little data keep the same order.
    const pale = MATCHUP_LEVEL_SCALE.map((level) => hexLuminance(outcomeLevelStyle({ ...level, lowReliability: true }).fill));
    for (let index = 1; index < pale.length; index += 1) expect(pale[index]).toBeGreaterThan(pale[index - 1]);
  });

  it('writes the serve or receive letter of a block as large as the rotation labels', () => {
    const document = parseSvg(renderWheelSvg({ analysis: fixtureAnalysis().analysis, labels }));
    const sizeOf = (selector: string) => Number(document.querySelector(selector)!.getAttribute('font-size'));
    const tag = sizeOf('text[data-block-tag="0"]');
    const rotationOfA = sizeOf('text[data-block-label="A:0"]');
    // It was 8 units: about 6 px on the wheel of a 360 px phone (the wheel is 360 units wide).
    expect(tag).toBe(rotationOfA);
    expect(tag).toBeGreaterThanOrEqual(12);
  });

  it('keeps the text and the sign readable on every fill, in the three palettes, also on the pale fills of little data', () => {
    for (const palette of PALETTES) {
      setEvaluationPalette(palette);
      for (const level of MATCHUP_LEVEL_SCALE) {
        for (const lowReliability of [false, true]) {
          for (const paper of ['#ffffff', '#0f172a']) {
            const style = outcomeLevelStyle({ ...level, lowReliability }, paper);
            expect(hexContrast(style.fill, style.ink)).toBeGreaterThanOrEqual(MATCHUP_MIN_INK_CONTRAST);
            expect(style.sign).toBe(style.ink);
            expect(style.dashed).toBe(lowReliability);
            // The border is told apart from the fill.
            expect(style.edge).not.toBe(style.fill);
          }
        }
      }
    }
    expect(MATCHUP_MIN_INK_CONTRAST).toBe(4.5);
  });

  it('takes the ink of the scale where it reads, and the better of dark and white where it does not', () => {
    // Default palette: the dark ink of the scale on the greens, on the lime and on the orange.
    for (const evaluation of ['#', '/', '+', '-'] as const) {
      const level = MATCHUP_LEVEL_SCALE.find((entry) => outcomeLevelStyle(entry).fill === getEvaluationColor('serve', evaluation))!;
      expect(outcomeLevelStyle(level).ink).toBe(getEvaluationInk('serve', evaluation));
    }
    // The neutral step is a light tint of the grey: dark text.
    expect(outcomeLevelStyle({ tone: 'neutral' }).ink).toBe('#111111');
    // The white of the scale on the red of "=" stays below 4.5 (about 4): dark is used, which passes.
    expect(getEvaluationInk('serve', '=')).toBe('#ffffff');
    expect(hexContrast('#ff0000', '#ffffff')).toBeLessThan(MATCHUP_MIN_INK_CONTRAST);
    expect(outcomeLevelStyle({ tone: 'negative', level: 3 }).ink).toBe('#111111');
    // Colour-blind palette: the same on the dark orange of "-"; the white of the scale stays on the black of "=".
    setEvaluationPalette('colorblind');
    expect(hexContrast(getEvaluationColor('serve', '-'), getEvaluationInk('serve', '-'))).toBeLessThan(MATCHUP_MIN_INK_CONTRAST);
    expect(outcomeLevelStyle({ tone: 'negative', level: 2 }).ink).toBe('#111111');
    expect(outcomeLevelStyle({ tone: 'negative', level: 3 }).ink).toBe('#ffffff');
    // Grey palette: the inks of the scale read everywhere.
    setEvaluationPalette('grayscale');
    expect(outcomeLevelStyle({ tone: 'negative', level: 2 }).ink).toBe(getEvaluationInk('serve', '-'));
    expect(outcomeLevelStyle({ tone: 'positive', level: 3 }).ink).toBe(getEvaluationInk('serve', '#'));
  });

  it('a drawing takes the palette that is active when it is built', () => {
    const { analysis } = fixtureAnalysis();
    const fillsOf = (palette: EvaluationPalette) => {
      setEvaluationPalette(palette);
      const document = parseSvg(renderWheelSvg({ analysis, labels }));
      for (const phase of analysis.phases) {
        const path = document.querySelector(`path[data-slice="A:${phase.ra}"][data-half="${phase.aServes ? 'bp' : 'cp'}"]`)!;
        expect(path.getAttribute('fill')).toBe(outcomeLevelStyle(phase.level).fill);
      }
      // Plain colours in the file: nothing to resolve later, a PDF keeps what it was built with.
      const fills = all(document, 'path[data-slice]').map((path) => path.getAttribute('fill')!);
      expect(fills.every((fill) => /^#[0-9a-f]{6}$/.test(fill))).toBe(true);
      return fills.join();
    };
    expect(new Set(PALETTES.map(fillsOf)).size).toBe(3);
  });

  it('closes with a thin line a fill as light as the paper (the white of the grey palette)', () => {
    const { analysis } = fixtureAnalysis();
    // Every phase at the best step: white in the grey palette.
    const best = { ...analysis, phases: analysis.phases.map((phase) => ({ ...phase, outcome: 'positive' as const, level: { tone: 'positive' as const, level: 3 as const, lowReliability: false } })) };
    expect(all(parseSvg(renderWheelSvg({ analysis: best, labels })), '[data-light-edge]')).toHaveLength(0);
    setEvaluationPalette('grayscale');
    const document = parseSvg(renderWheelSvg({ analysis: best, labels }));
    expect(document.querySelector('path[data-slice]')!.getAttribute('fill')).toBe('#ffffff');
    const edges = all(document, 'path[data-light-edge]');
    expect(edges).toHaveLength(24);
    for (const edge of edges) {
      expect(hexContrast(edge.getAttribute('stroke')!, '#ffffff')).toBeGreaterThan(2);
      expect(edge.getAttribute('fill')).toBe('none');
      expect(edge.getAttribute('pointer-events')).toBe('none');
    }
  });

  it('makes a value with little data paler, towards the paper, and falls back on plain input', () => {
    const solid = outcomeLevelStyle({ tone: 'negative', level: 2 });
    const pale = outcomeLevelStyle({ tone: 'negative', level: 2, lowReliability: true });
    expect(pale.fill).not.toBe(solid.fill);
    expect(hexContrast(pale.fill, '#ffffff')).toBeLessThan(hexContrast(solid.fill, '#ffffff'));
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixHex('#102030', '#ffffff', 0)).toBe('#102030');
    expect(mixHex('red', '#ffffff', 0.5)).toBe('red');
    expect(rgbToHex('rgb(252, 213, 181)')).toBe('#fcd5b5');
    expect(rgbToHex('#abcdef')).toBe('#abcdef');
    // No level given: the first step of the tone; a neutral tone has one fill only.
    expect(outcomeLevelStyle({ tone: 'positive' }).fill).toBe(getEvaluationColor('serve', '+'));
    expect(outcomeLevelStyle({ tone: 'negative' }).fill).toBe(tintOfMinus());
    expect(outcomeLevelStyle({ tone: 'neutral', level: 3 }).fill).toBe(NEUTRAL_FILL);
    // The signs still tell the three tones apart without colour.
    expect(new Set(Object.values(MATCHUP_OUTCOME_STYLES).map((style) => style.symbol)).size).toBe(3);
  });
});
