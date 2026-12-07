// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ROTATION_INDEXES, type RotationIndex } from '../types';
import { fixtureAnalysis } from './svg-fixtures';
import { EM_DASH, NASTY, all, numberAttr, parseSvg } from './svg-test-utils';
import { MATCHUP_OUTCOME_STYLES } from './svg-common';
import {
  WHEEL_DEFAULT_SIZE,
  aStartAfterTurn,
  angleToStep,
  halfCenterAngle,
  phaseOfWheelHalf,
  pointAngle,
  polarPoint,
  renderWheelSvg,
  sliceCenterAngle,
  wheelGeometry,
  wheelHalfSlicePath,
  wheelRotationDegrees,
  wheelRotationSteps,
  wheelSlicePath,
  type WheelLabels,
} from './wheel-svg';

const labels: WheelLabels = { rotations: ['P1', 'P6', 'P5', 'P4', 'P3', 'P2'], cp: 'CP', bp: 'BP', center: '62,3%', centerCaption: 'Set win' };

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

  it('outlines the start slice of each team in yellow and each hexagon in the colour of its team, with the names in the corners', () => {
    const svg = renderWheelSvg({ analysis, labels: { ...labels, teamNames: { A: 'Home', B: 'Guests' } } });
    const document = parseSvg(svg);
    for (const team of ['A', 'B']) {
      expect(all(document, `[data-start-outline="${team}"]`)).toHaveLength(1);
      expect(all(document, `[data-start-outline-inner="${team}"]`)[0].getAttribute('stroke')).toBe('#facc15');
      expect(all(document, `[data-team-contour="${team}"]`)).toHaveLength(1);
      expect(all(document, `[data-team-name="${team}"]`)[0].textContent).toBe(team === 'A' ? 'Home' : 'Guests');
    }
    const colorOf = (team: string) => all(document, `[data-team-contour="${team}"]`)[0].getAttribute('stroke');
    expect(colorOf('A')).not.toBe(colorOf('B'));
    expect(colorOf('A')).not.toBe('#facc15');
    expect(colorOf('B')).not.toBe('#facc15');
    // The colour is a variable with a fixed fallback, so a standalone file keeps it.
    expect(all(document, '[data-team-contour="A"]')[0].getAttribute('style')).toContain('var(--matchup-team-a,');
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
    // One label for each slice, the caller's text.
    const sliceLabels = all(document, 'text[data-slice-label]');
    expect(sliceLabels).toHaveLength(12);
    for (const label of sliceLabels) {
      const rotation = Number(label.getAttribute('data-slice-label')!.split(':')[1]);
      expect(label.textContent).toBe(labels.rotations[rotation]);
    }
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
          expect(half.getAttribute('fill')).toBe(MATCHUP_OUTCOME_STYLES[phase.outcome].fill);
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
    // One sign for each half, of the kind of its outcome.
    expect(all(document, '[data-outcome-symbol="plus"]')).toHaveLength(count('positive'));
    expect(all(document, '[data-outcome-symbol="minus"]')).toHaveLength(count('negative'));
    expect(all(document, '[data-outcome-symbol="equal"]')).toHaveLength(count('neutral'));
    expect(count('positive')).toBe(2);
    expect(count('negative')).toBe(2);
    // The three fills are different colours.
    expect(new Set(Object.values(MATCHUP_OUTCOME_STYLES).map((style) => style.fill)).size).toBe(3);
    expect(new Set(Object.values(MATCHUP_OUTCOME_STYLES).map((style) => style.symbol)).size).toBe(3);
  });

  it('rotates the inner hexagon for every pair of starts, with paths that match the exported geometry', () => {
    const geometry = wheelGeometry();
    for (const aStart of ROTATION_INDEXES) {
      for (const bStart of ROTATION_INDEXES) {
        const fixture = fixtureAnalysis({ ra0: aStart, rb0: bStart }).analysis;
        const document = parseSvg(renderWheelSvg({ analysis: fixture, labels }));
        const ringA = document.querySelector('[data-ring="A"]')!;
        const expected = ((((bStart - aStart) % 6) + 6) % 6) * 60;
        expect(numberAttr(ringA, 'data-rotation')).toBe(expected);
        expect(numberAttr(ringA, 'data-rotation-steps')).toBe(expected / 60);
        expect(document.querySelector('[data-ring="B"]')!.hasAttribute('data-rotation')).toBe(false);
        // No transform: the geometry itself is rotated, so the texts stay upright.
        expect(ringA.hasAttribute('transform')).toBe(false);
        for (const rotation of ROTATION_INDEXES) {
          const half = document.querySelector(`path[data-slice="A:${rotation}"][data-half="cp"]`)!;
          expect(half.getAttribute('d')).toBe(wheelHalfSlicePath(geometry.center, geometry.aOuter, geometry.aInner, sliceCenterAngle(rotation, expected), 'cp'));
          const outer = document.querySelector(`path[data-slice="B:${rotation}"][data-half="bp"]`)!;
          expect(outer.getAttribute('d')).toBe(wheelHalfSlicePath(geometry.center, geometry.bOuter, geometry.bInner, sliceCenterAngle(rotation), 'bp'));
        }
        // The label of the start slice of A is at the same angle as the label of the start slice of B.
        const angleOf = (slice: string) => {
          const label = document.querySelector(`text[data-slice-label="${slice}"]`)!;
          return pointAngle(numberAttr(label, 'x'), numberAttr(label, 'y') - Number(label.getAttribute('font-size')) * 0.35, geometry.center.x, geometry.center.y);
        };
        const difference = Math.abs(angleOf(`A:${aStart}`) - angleOf(`B:${bStart}`));
        expect(Math.min(difference, 360 - difference)).toBeLessThan(0.5);
        // The two start slices are marked.
        expect(all(document, '[data-ring-slice][data-start="true"]').map((slice) => slice.getAttribute('data-ring-slice')).sort()).toEqual([`A:${aStart}`, `B:${bStart}`]);
        expect(all(document, '[data-start-mark]')).toHaveLength(2);
      }
    }
  });

  it('uses the given starts, the half-slice alignment and the drag angle', () => {
    const base = { analysis, labels };
    const rotationOf = (svg: string) => numberAttr(parseSvg(svg).querySelector('[data-ring="A"]')!, 'data-rotation');
    expect(rotationOf(renderWheelSvg(base))).toBe(0);
    expect(rotationOf(renderWheelSvg({ ...base, aStart: 1, bStart: 0 }))).toBe(300);
    expect(rotationOf(renderWheelSvg({ ...base, phaseAligned: true }))).toBe(30);
    const bFirst = fixtureAnalysis({ aServesFirst: false }).analysis;
    expect(rotationOf(renderWheelSvg({ analysis: bFirst, labels, phaseAligned: true }))).toBe(330);
    expect(rotationOf(renderWheelSvg({ ...base, dragDegrees: 17.5 }))).toBe(17.5);
    expect(rotationOf(renderWheelSvg({ ...base, dragDegrees: -10 }))).toBe(350);
    expect(rotationOf(renderWheelSvg({ ...base, dragDegrees: Number.NaN }))).toBe(0);
  });

  it('with the halves aligned by phase, the two halves of every phase are at the same angle', () => {
    for (const aServesFirst of [true, false]) {
      const fixture = fixtureAnalysis({ ra0: 5, rb0: 2, aServesFirst }).analysis;
      const rotation = wheelRotationDegrees(5, 2, { phaseAligned: true, aServesFirst });
      for (const phase of fixture.phases) {
        const angleA = halfCenterAngle(phase.ra, phase.aServes ? 'bp' : 'cp', rotation);
        const angleB = halfCenterAngle(phase.rb, phase.aServes ? 'cp' : 'bp', 0);
        expect(angleA).toBe(angleB);
      }
    }
  });

  it('highlights the pair of halves of the selected phase, and only that', () => {
    for (const selectedPhase of [0, 5, 11]) {
      const document = parseSvg(renderWheelSvg({ analysis, selectedPhase, labels }));
      const selected = all(document, 'path[data-selected="true"]');
      expect(selected).toHaveLength(2);
      expect(selected.map((half) => half.getAttribute('data-slice')![0]).sort()).toEqual(['A', 'B']);
      expect(selected.every((half) => numberAttr(half, 'data-phase') === selectedPhase)).toBe(true);
      const outlines = all(document, 'path[data-selected-outline]');
      expect(outlines).toHaveLength(2);
      expect(outlines.map((outline) => outline.getAttribute('d')).sort()).toEqual(selected.map((half) => half.getAttribute('d')).sort());
      expect(all(document, '[data-selected-link]')).toHaveLength(1);
    }
    for (const selectedPhase of [undefined, null, -1, 12, 3.5]) {
      const document = parseSvg(renderWheelSvg({ analysis, selectedPhase, labels }));
      expect(all(document, '[data-selected], [data-selected-outline], [data-selected-link]')).toHaveLength(0);
    }
  });

  it('leaves the pointer to the halves: texts, signs and outlines take no events', () => {
    const document = parseSvg(renderWheelSvg({ analysis, selectedPhase: 2, labels }));
    for (const text of all(document, 'text')) {
      const own = text.getAttribute('pointer-events') === 'none';
      const inherited = text.closest('[data-wheel-marks]')?.getAttribute('pointer-events') === 'none';
      expect(own || inherited).toBe(true);
    }
    for (const overlay of all(document, '[data-selected-outline], [data-selected-link], [data-outcome-symbol]')) {
      expect(overlay.getAttribute('pointer-events')).toBe('none');
    }
    expect(all(document, 'path[data-slice][pointer-events]')).toHaveLength(0);
  });

  it('writes the labels of the caller, escaped', () => {
    const svg = renderWheelSvg({
      analysis,
      labels: { rotations: [NASTY, 'b', 'c', 'd', 'e', 'f'], cp: '<CP>', bp: 'B&P', center: '"1"', centerCaption: "it's", title: NASTY },
    });
    const document = parseSvg(svg);
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('R&amp;D &lt;b&gt;&quot;Volley&quot;&lt;/b&gt; &apos;A&apos;');
    expect(document.querySelector('title')?.textContent).toBe(NASTY);
    expect(document.querySelector('text[data-slice-label="A:0"]')?.textContent).toBe(NASTY);
    expect(document.querySelector('[data-wheel-center="value"]')?.textContent).toBe('"1"');
    expect(document.querySelector('[data-wheel-center="caption"]')?.textContent).toBe("it's");
    const tags = all(document, 'text').map((text) => text.textContent);
    expect(tags.filter((text) => text === '<CP>')).toHaveLength(12);
    expect(tags.filter((text) => text === 'B&P')).toHaveLength(12);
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
    expect(document.querySelector('[data-selected-outline]')?.getAttribute('stroke')).toBe('#123456');
    expect(document.querySelector('rect')?.getAttribute('fill')).toBe('#fefefe');
  });
});
