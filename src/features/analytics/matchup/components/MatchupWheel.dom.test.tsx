// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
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

function Wheel({ aStart, aServesFirst }: { aStart: RotationIndex; aServesFirst: boolean }) {
  const text = useMatchupText({ names });
  const analysis = analyzeMatchup({ A, B, ra0: aStart, rb0: 0, aServesFirst, params, names });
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
