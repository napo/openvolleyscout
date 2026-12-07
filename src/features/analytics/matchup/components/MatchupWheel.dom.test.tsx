// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { getEvaluationColor } from '@src/domain/touch/evaluation-scale';
import { DEFAULT_ACCESSIBILITY, saveAccessibility } from '@src/lib/accessibility/accessibility';
import { I18nProvider } from '@src/i18n';
import { analyzeMatchup } from '../model/incastro';
import { buildTeamProfile } from '../model/profile';
import { fixtureParams, fixturePlayers, fixtureRallies, type FixtureTeamSpec } from '../model/svg/svg-fixtures';
import { wheelAlignedDegrees } from '../model/svg';
import type { RotationIndex } from '../model/types';
import { MatchupWheel } from './MatchupWheel';
import { useMatchupText } from './useMatchupText';

const SPEC_A: FixtureTeamSpec = { prefix: 'a' };
const SPEC_B: FixtureTeamSpec = { prefix: 'b' };
const params = fixtureParams();
const A = buildTeamProfile(fixtureRallies(SPEC_A), fixturePlayers(SPEC_A), params);
const B = buildTeamProfile(fixtureRallies(SPEC_B), fixturePlayers(SPEC_B), params);
const names = { A: 'Alfa', B: 'Beta' };

// A team with a strong and a weak rotation: some phases are not grey.
const UNEVEN_A: FixtureTeamSpec = { prefix: 'a', bp: [0.7, 0.4, 0.4, 0.4, 0.4, 0.4], cp: [0.6, 0.6, 0.6, 0.3, 0.6, 0.6] };
const unevenA = buildTeamProfile(fixtureRallies(UNEVEN_A), fixturePlayers(UNEVEN_A), params);

function Wheel({ aStart, aServesFirst, uneven = false }: { aStart: RotationIndex; aServesFirst: boolean; uneven?: boolean }) {
  const text = useMatchupText({ names });
  const analysis = analyzeMatchup({ A: uneven ? unevenA : A, B, ra0: aStart, rb0: 0, aServesFirst, params, names });
  return <MatchupWheel analysis={analysis} aStart={aStart} bStart={0} selectedPhase={0} text={text} onAStartChange={() => {}} onBStartChange={() => {}} onSelectPhase={() => {}} />;
}

const view = (aStart: RotationIndex, aServesFirst: boolean) => <I18nProvider><Wheel aStart={aStart} aServesFirst={aServesFirst} /></I18nProvider>;
const normalized = (degrees: number) => ((degrees % 360) + 360) % 360;
const ring = () => Number((document.querySelector('.matchup-wheel__drawing g[data-ring="A"]') as Element).getAttribute('data-rotation'));

describe('MatchupWheel: the turn of the inner hexagon', () => {
  afterEach(() => cleanup());

  it('two turns in a row start from the angle that is drawn, not from the one in between', () => {
    // One tap on the switch can change the first serve and, in the next render, the recommended start.
    const { rerender } = render(view(0, true));
    const drawnAtFirst = normalized(ring());
    expect(drawnAtFirst).toBe(normalized(wheelAlignedDegrees(0, 0, true)));

    rerender(view(0, false));
    // The turn has just begun: the hexagon is still drawn where it was.
    expect(normalized(ring())).toBeCloseTo(drawnAtFirst, 0);

    rerender(view(2, false));
    // The second turn is added to what is left of the first one: no jump to the position in between.
    expect(normalized(ring())).toBeCloseTo(drawnAtFirst, 0);
    expect(normalized(wheelAlignedDegrees(2, 0, false))).not.toBe(drawnAtFirst);
    expect(normalized(wheelAlignedDegrees(0, 0, false))).not.toBe(drawnAtFirst);
  });
});

describe('MatchupWheel: the blocks', () => {
  afterEach(() => {
    cleanup();
    saveAccessibility({ ...DEFAULT_ACCESSIBILITY });
  });

  const drawing = () => document.querySelector('.matchup-wheel__drawing') as Element;
  const texts = (selector: string) => Array.from(drawing().querySelectorAll(selector)).map((node) => node.textContent);

  it('writes in each block the two rotations and one letter for what the team does, with the phase in words as tooltip', () => {
    render(view(0, true));
    // P1 serves against P1, then P1 receives against P6: the letters come from the texts of the app.
    expect(texts('text[data-block-label="A:0"], text[data-block-label="B:0"]')).toEqual(['P1', 'P1']);
    expect(texts('text[data-block-label="A:1"], text[data-block-label="B:1"]').sort()).toEqual(['P1', 'P6']);
    const tags = texts('text[data-block-tag]');
    expect(tags).toHaveLength(12);
    expect(new Set(tags).size).toBe(2);
    expect(tags.every((tag) => (tag ?? '').length === 1)).toBe(true);
    const serveLetter = drawing().querySelector('text[data-block-tag="0"]')!.textContent;
    expect(drawing().querySelector('text[data-block-tag="1"]')!.textContent).not.toBe(serveLetter);
    // The letters are explained in words in the legend, and every half says its phase in full.
    const help = document.querySelector('[data-wheel-tags]')!.textContent ?? '';
    expect(help).toContain('Alfa');
    expect(help).toContain(` ${serveLetter} `);
    const titles = texts('path[data-slice] title');
    expect(titles).toHaveLength(24);
    expect(titles.every((title) => title!.includes('Alfa') && title!.includes('Beta') && title!.includes('P'))).toBe(true);
  });

  it('moves the yellow starting block to the new start and to the other first serve', () => {
    const startBlock = () => drawing().querySelector('path[data-start-block]')!.getAttribute('data-start-block');
    const { rerender } = render(view(0, true));
    expect(startBlock()).toBe('0:0:A');
    expect(drawing().querySelectorAll('[data-start-outline], [data-start-mark]')).toHaveLength(0);
    rerender(view(3, true));
    expect(startBlock()).toBe('3:0:A');
    rerender(view(3, false));
    expect(startBlock()).toBe('3:0:B');
    // The selected phase (the first one here) is drawn inside the same block, on top.
    const polygon = drawing().querySelector('path[data-phase-polygon]')!;
    expect(polygon.getAttribute('data-phase-polygon')).toBe('0');
    expect(polygon.compareDocumentPosition(drawing().querySelector('path[data-start-block]')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('is painted again with the palette chosen in the accessibility panel', () => {
    render(<I18nProvider><Wheel aStart={0} aServesFirst uneven /></I18nProvider>);
    const fills = () => Array.from(drawing().querySelectorAll('path[data-slice]')).map((path) => path.getAttribute('fill')).join();
    const swatches = () => Array.from(document.querySelectorAll('[data-level-swatch]')).map((node) => (node as HTMLElement).style.getPropertyValue('--matchup-level-fill'));
    const before = fills();
    // The legend runs over the scale of the app: its best step is the green of "#".
    expect(swatches()[6]).toBe(getEvaluationColor('serve', '#'));
    expect(swatches()[6]).toBe('#00ff00');
    act(() => saveAccessibility({ ...DEFAULT_ACCESSIBILITY, colorVision: 'deuteranopia' }));
    expect(fills()).not.toBe(before);
    expect(swatches()[6]).toBe(getEvaluationColor('serve', '#'));
    expect(swatches()[6]).not.toBe('#00ff00');
    act(() => saveAccessibility({ ...DEFAULT_ACCESSIBILITY }));
    expect(fills()).toBe(before);
  });
});
