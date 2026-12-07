// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { MatchupPhase } from '../incastro';
import type { CourtPos, TeamId } from '../types';
import {
  COURT_LAYOUT,
  ROTATION_GRID,
  courtPoint,
  renderCourtSvg,
  renderSuccessIndicatorSvg,
  type CourtLabels,
  type CourtSvgInput,
} from './court-svg';
import { EVALUATION_COLOR_NEUTRAL, getEvaluationColor, getEvaluationInk, setEvaluationPalette } from '@src/domain/touch/evaluation-scale';
import { NEUTRAL_TINT_PAPER, mixHex, hexContrast, matchupLevelFill, outcomeLevelStyle } from './svg-common';
import { FIXTURE_SCHEME_POINTS, fixtureAnalysis } from './svg-fixtures';
import { EM_DASH, NASTY, all, numberAttr, parseSvg } from './svg-test-utils';

const labels: CourtLabels = {
  title: 'P1: Home in BP - P1: Guests in CP',
  net: 'Net',
  actions: { receiving: 'Reception', serving: 'Serve and defence' },
  roles: { setter: 'S', outside: 'OH', opposite: 'OPP', middle: 'MB', libero: 'L' },
  setterFront: 'Setter in the front row',
  backRowAttack: 'Back-row attack: {{jerseys}}',
};

const plain = fixtureAnalysis({ names: { A: 'Home', B: 'Guests' } });
const withSchemes = fixtureAnalysis({ names: { A: 'Home', B: 'Guests' }, withSchemes: true });

const inputOf = (fixture: typeof plain, phaseIndex: number, extra: Partial<CourtSvgInput> = {}): CourtSvgInput => ({
  phase: fixture.analysis.phases[phaseIndex],
  names: fixture.analysis.names,
  players: { A: fixture.A.players, B: fixture.B.players },
  labels,
  ...extra,
});

/** y of the net in a drawing with a one-row title. */
const NET_Y = COURT_LAYOUT.titleHeight + COURT_LAYOUT.headerHeight + COURT_LAYOUT.serviceDepth + COURT_LAYOUT.halfHeight;

/** Where a dot is drawn: the place of the scheme, kept whole inside the half court of its team (and clear of the net tags). */
function drawnPoint(team: 'A' | 'B', x: number, y: number) {
  const { left, courtWidth, dotRadius, halfHeight } = COURT_LAYOUT;
  const raw = courtPoint(team, x, y, NET_Y);
  const minY = team === 'A' ? NET_Y + dotRadius + 2 : NET_Y - halfHeight + dotRadius;
  const maxY = team === 'A' ? NET_Y + halfHeight - dotRadius : NET_Y - dotRadius - 2;
  return { x: Math.min(left + courtWidth - dotRadius, Math.max(left + dotRadius, raw.x)), y: Math.min(maxY, Math.max(minY, raw.y)) };
}

const circleOf = (player: Element): Element => all(player, 'circle').find((circle) => numberAttr(circle, 'r') === COURT_LAYOUT.dotRadius)!;
const centreOf = (player: Element) => ({ x: numberAttr(circleOf(player), 'cx'), y: numberAttr(circleOf(player), 'cy') });
const playerAt = (document: Document, team: TeamId, position: CourtPos): Element =>
  document.querySelector(`g[data-player][data-team="${team}"][data-court-position="${position}"]`)!;

describe('courtPoint', () => {
  it('draws the half of A as it is and the half of B turned by 180 degrees', () => {
    const { left, courtWidth, halfHeight } = COURT_LAYOUT;
    expect(courtPoint('A', 0, 0, 400)).toEqual({ x: left, y: 400 });
    expect(courtPoint('A', 100, 100, 400)).toEqual({ x: left + courtWidth, y: 400 + halfHeight });
    expect(courtPoint('B', 0, 0, 400)).toEqual({ x: left + courtWidth, y: 400 });
    expect(courtPoint('B', 100, 100, 400)).toEqual({ x: left, y: 400 - halfHeight });
    // Place 4 of A (left of its net) is in front of place 2 of B.
    expect(courtPoint('A', ROTATION_GRID[4].x, 0, 400).x).toBeCloseTo(courtPoint('B', ROTATION_GRID[2].x, 0, 400).x, 9);
    expect(courtPoint('A', ROTATION_GRID[3].x, 0, 400).x).toBeCloseTo(courtPoint('B', ROTATION_GRID[3].x, 0, 400).x, 9);
  });
});

describe('renderCourtSvg', () => {
  it('is well-formed XML: a vertical court with the net in the middle, no ids or definitions', () => {
    const svg = renderCourtSvg(inputOf(plain, 0));
    const document = parseSvg(svg);
    const root = document.documentElement;
    expect(root.getAttribute('data-matchup-court')).toBe('true');
    expect(root.getAttribute('data-phase')).toBe('0');
    const [, , width, height] = root.getAttribute('viewBox')!.split(' ').map(Number);
    expect(width).toBe(COURT_LAYOUT.width);
    expect(height).toBeGreaterThan(width * 1.8);
    const court = document.querySelector('rect[data-court]')!;
    expect(numberAttr(court, 'height')).toBe(numberAttr(court, 'width') * 2);
    const net = document.querySelector('line[data-net]')!;
    expect(numberAttr(net, 'y1')).toBe(NET_Y);
    expect(numberAttr(net, 'y1')).toBe(numberAttr(court, 'y') + numberAttr(court, 'height') / 2);
    expect(all(document, 'line[data-attack-line]')).toHaveLength(2);
    expect(svg).not.toMatch(/\sid="/);
    expect(svg).not.toContain('<defs');
    expect(svg).not.toContain('<style');
    expect(svg).not.toContain('paint-order');
    expect(svg).not.toContain(EM_DASH);
  });

  it('draws the six players of each side with jersey, role and court position, A below and B above', () => {
    const fixture = plain;
    const phase = fixture.analysis.phases[0];
    const document = parseSvg(renderCourtSvg(inputOf(fixture, 0)));
    expect(all(document, 'g[data-player]')).toHaveLength(12);
    for (const team of ['A', 'B'] as const) {
      const side = document.querySelector(`g[data-side="${team}"]`)!;
      expect(side.getAttribute('data-action')).toBe(phase.sides[team].action);
      expect(side.getAttribute('data-scheme')).toBe('none');
      const players = all(side, 'g[data-player]');
      expect(players.map((player) => numberAttr(player, 'data-court-position'))).toEqual([1, 2, 3, 4, 5, 6]);
      for (const player of players) {
        const slot = phase.sides[team].slots[numberAttr(player, 'data-court-position') - 1];
        expect(player.getAttribute('data-player')).toBe(`${team}:${slot.playerKey}`);
        expect(player.getAttribute('data-role')).toBe(slot.role);
        expect(player.querySelector('[data-jersey]')?.textContent).toBe(fixture[team].players[slot.playerKey!].jersey);
        expect(player.querySelector('[data-role-label]')?.textContent).toBe(labels.roles![slot.role!]);
        const centre = centreOf(player);
        if (player.getAttribute('data-server') === 'true') continue;
        if (team === 'A') expect(centre.y).toBeGreaterThan(NET_Y);
        else expect(centre.y).toBeLessThan(NET_Y);
      }
    }
    // The two teams are told apart without colour: A filled, B outlined.
    const fillA = circleOf(playerAt(document, 'A', 3)).getAttribute('fill');
    const fillB = circleOf(playerAt(document, 'B', 3)).getAttribute('fill');
    expect(fillA).not.toBe(fillB);
    expect(circleOf(playerAt(document, 'B', 3)).getAttribute('stroke')).toBe(fillA);
  });

  it('with no scheme, puts the players at the plain places of the rotation (B mirrored)', () => {
    const document = parseSvg(renderCourtSvg(inputOf(plain, 0, { highlightPairs: false })));
    const phase = plain.analysis.phases[0];
    for (const team of ['A', 'B'] as const) {
      for (const position of [1, 2, 3, 4, 5, 6] as CourtPos[]) {
        const player = playerAt(document, team, position);
        if (player.getAttribute('data-server') === 'true') continue;
        const expected = drawnPoint(team, ROTATION_GRID[position].x, ROTATION_GRID[position].y);
        expect(centreOf(player).x).toBeCloseTo(expected.x, 1);
        expect(centreOf(player).y).toBeCloseTo(expected.y, 1);
      }
    }
    expect(phase.sides.A.scheme).toBeNull();
    // Place 4 of A and place 2 of B are on the same side of the drawing, in front of each other.
    expect(centreOf(playerAt(document, 'A', 4)).x).toBeCloseTo(centreOf(playerAt(document, 'B', 2)).x, 1);
    expect(centreOf(playerAt(document, 'A', 4)).x).toBeLessThan(centreOf(playerAt(document, 'A', 2)).x);
  });

  it('with schemes, uses the reception scheme for the receiving side and the defence scheme for the serving side', () => {
    for (const phaseIndex of [0, 1]) {
      const phase = withSchemes.analysis.phases[phaseIndex];
      const document = parseSvg(renderCourtSvg(inputOf(withSchemes, phaseIndex, { highlightPairs: false })));
      for (const team of ['A', 'B'] as const) {
        const side = phase.sides[team];
        const kind = side.action === 'receiving' ? 'reception' : 'defense';
        expect(side.scheme?.kind).toBe(kind);
        expect(document.querySelector(`g[data-side="${team}"]`)!.getAttribute('data-scheme')).toBe(kind);
        for (const position of [1, 2, 3, 4, 5, 6] as CourtPos[]) {
          const player = playerAt(document, team, position);
          if (player.getAttribute('data-server') === 'true') continue;
          const dot = FIXTURE_SCHEME_POINTS[kind][position];
          const expected = drawnPoint(team, dot.x, dot.y);
          expect(centreOf(player).x).toBeCloseTo(expected.x, 1);
          expect(centreOf(player).y).toBeCloseTo(expected.y, 1);
          // The label of the scheme (as the Systems page shows it), except for a libero.
          const slot = side.slots[position - 1];
          const schemeLabel = side.scheme!.dots.find((entry) => entry.courtPosition === position)!.roleLabel;
          expect(player.querySelector('[data-role-label]')?.textContent).toBe(slot.role === 'libero' ? 'L' : schemeLabel);
        }
      }
    }
  });

  it('keeps every dot inside its own half, and clear of the pair tags on the net', () => {
    const edgy: MatchupPhase = structuredClone(withSchemes.analysis.phases[1]);
    for (const team of ['A', 'B'] as const) {
      edgy.sides[team].scheme!.dots.forEach((dot, index) => {
        dot.x = [-20, 0, 50, 100, 130, Number.NaN][index];
        dot.y = [-10, 0, 1, 100, 140, Number.NaN][index];
      });
    }
    const { left, courtWidth, halfHeight, dotRadius } = COURT_LAYOUT;
    for (const highlightPairs of [true, false]) {
      const document = parseSvg(renderCourtSvg(inputOf(withSchemes, 1, { phase: edgy, highlightPairs })));
      const clearance = highlightPairs ? 15 : 0;
      for (const player of all(document, 'g[data-player]')) {
        if (player.getAttribute('data-server') === 'true') continue;
        const centre = centreOf(player);
        expect(centre.x - dotRadius).toBeGreaterThanOrEqual(left);
        expect(centre.x + dotRadius).toBeLessThanOrEqual(left + courtWidth);
        const distance = player.getAttribute('data-team') === 'A' ? centre.y - NET_Y : NET_Y - centre.y;
        expect(distance - dotRadius).toBeGreaterThanOrEqual(clearance);
        expect(distance + dotRadius).toBeLessThanOrEqual(halfHeight);
      }
    }
  });

  it('marks the setter of each team and puts the server behind the end line of the serving side', () => {
    for (const phaseIndex of [0, 1, 6, 7]) {
      const phase = plain.analysis.phases[phaseIndex];
      const document = parseSvg(renderCourtSvg(inputOf(plain, phaseIndex)));
      for (const team of ['A', 'B'] as const) {
        const setters = all(document, `g[data-player][data-team="${team}"][data-setter="true"]`);
        expect(setters).toHaveLength(1);
        expect(numberAttr(setters[0], 'data-court-position')).toBe(phase.sides[team].setterPosition);
        expect(all(setters[0], '[data-setter-ring]')).toHaveLength(1);
      }
      const servers = all(document, 'g[data-player][data-server="true"]');
      expect(servers).toHaveLength(1);
      const servingTeam: TeamId = phase.aServes ? 'A' : 'B';
      expect(servers[0].getAttribute('data-team')).toBe(servingTeam);
      expect(servers[0].getAttribute('data-player')).toBe(`${servingTeam}:${phase.sides[servingTeam].serverKey}`);
      expect(numberAttr(servers[0], 'data-court-position')).toBe(1);
      expect(all(servers[0], '[data-server-ball]')).toHaveLength(1);
      const y = centreOf(servers[0]).y;
      if (servingTeam === 'A') expect(y - COURT_LAYOUT.dotRadius).toBeGreaterThan(NET_Y + COURT_LAYOUT.halfHeight);
      else expect(y + COURT_LAYOUT.dotRadius).toBeLessThan(NET_Y - COURT_LAYOUT.halfHeight);
      // On the right of his own court: the right of the drawing for A, the left for B.
      const x = centreOf(servers[0]).x;
      if (servingTeam === 'A') expect(x).toBeGreaterThan(COURT_LAYOUT.width / 2);
      else expect(x).toBeLessThan(COURT_LAYOUT.width / 2);
    }
  });

  it('draws the pairs at the net: A4 against B2, A3 against B3, A2 against B4', () => {
    const phase = plain.analysis.phases[0];
    expect(phase.pairs).toHaveLength(3);
    const document = parseSvg(renderCourtSvg(inputOf(plain, 0)));
    const pairs = all(document, 'g[data-pair]');
    expect(pairs.map((pair) => pair.getAttribute('data-pair'))).toEqual(['A4:B2', 'A3:B3', 'A2:B4']);
    const xs = pairs.map((pair) => numberAttr(pair.querySelector('rect')!, 'x'));
    expect(xs[0]).toBeLessThan(xs[1]);
    expect(xs[1]).toBeLessThan(xs[2]);
    pairs.forEach((pair, index) => {
      const data = phase.pairs[index];
      expect(pair.querySelector('[data-pair-tag="A"]')?.textContent).toBe(plain.A.players[data.aKey!].jersey);
      expect(pair.querySelector('[data-pair-tag="B"]')?.textContent).toBe(plain.B.players[data.bKey!].jersey);
      // B above the net, A below.
      expect(numberAttr(pair.querySelector('[data-pair-tag="B"]')!, 'y')).toBeLessThan(NET_Y);
      expect(numberAttr(pair.querySelector('[data-pair-tag="A"]')!, 'y')).toBeGreaterThan(NET_Y);
      const rect = pair.querySelector('rect')!;
      expect(numberAttr(rect, 'y') + numberAttr(rect, 'height') / 2).toBe(NET_Y);
    });
    // The six players of the pairs have a halo, the others do not.
    const haloed = all(document, 'g[data-player]').filter((player) => player.querySelector('[data-pair-halo]')).map((player) => player.getAttribute('data-player')).sort();
    expect(haloed).toEqual(phase.pairs.flatMap((pair) => [`A:${pair.aKey}`, `B:${pair.bKey}`]).sort());
  });

  it('draws no pair and no halo when highlightPairs is false', () => {
    const document = parseSvg(renderCourtSvg(inputOf(plain, 0, { highlightPairs: false })));
    expect(all(document, 'g[data-pair], [data-pair-halo]')).toHaveLength(0);
    expect(all(document, 'g[data-player]')).toHaveLength(12);
  });

  it('marks the back-row attack options and writes the notes of each team', () => {
    for (const phaseIndex of [0, 3, 8]) {
      const phase = plain.analysis.phases[phaseIndex];
      const document = parseSvg(renderCourtSvg(inputOf(plain, phaseIndex)));
      for (const team of ['A', 'B'] as const) {
        const side = phase.sides[team];
        const marked = all(document, `g[data-player][data-team="${team}"][data-back-row-attacker="true"]`);
        expect(marked.map((player) => player.getAttribute('data-player')!.slice(2)).sort()).toEqual([...side.backRowAttackers].sort());
        expect(marked.every((player) => all(player, '[data-back-row-arrow]').length === 1)).toBe(true);
        const notes = document.querySelector(`[data-team-notes="${team}"]`)?.textContent ?? '';
        expect(notes.includes('Setter in the front row')).toBe(side.setterInFront);
        if (side.backRowAttackers.length > 0) {
          const jerseys = marked.map((player) => player.querySelector('[data-jersey]')!.textContent);
          expect(notes).toContain(`Back-row attack: ${jerseys.join(', ')}`);
          expect(notes).not.toContain('{{');
        } else {
          expect(notes).not.toContain('Back-row attack');
        }
        expect(document.querySelector(`[data-team-name="${team}"]`)?.textContent).toBe(team === 'A' ? 'Home' : 'Guests');
        expect(document.querySelector(`[data-team-action="${team}"]`)?.textContent).toBe(side.action === 'serving' ? 'Serve and defence' : 'Reception');
      }
    }
  });

  it('puts the header of B above its end line and the header of A below', () => {
    const document = parseSvg(renderCourtSvg(inputOf(plain, 0)));
    expect(numberAttr(document.querySelector('[data-team-name="B"]')!, 'y')).toBeLessThan(NET_Y - COURT_LAYOUT.halfHeight);
    expect(numberAttr(document.querySelector('[data-team-name="A"]')!, 'y')).toBeGreaterThan(NET_Y + COURT_LAYOUT.halfHeight);
  });

  it('escapes names, titles and labels', () => {
    const fixture = fixtureAnalysis({ names: { A: NASTY, B: '<Guests & Co>' } });
    const players = { A: { ...fixture.A.players, aS: { ...fixture.A.players.aS, jersey: '<1>' } }, B: fixture.B.players };
    const svg = renderCourtSvg({
      phase: fixture.analysis.phases[0],
      names: fixture.analysis.names,
      players,
      labels: { ...labels, title: 'A & B', net: '<net>', description: NASTY, roles: { ...labels.roles, outside: '"OH"' }, setterFront: "setter's <front>", actions: { receiving: 'R&R', serving: 'S<D' } },
    });
    const document = parseSvg(svg);
    expect(svg).not.toContain('<b>');
    expect(svg).not.toContain('<Guests');
    expect(document.querySelector('title')?.textContent).toBe(NASTY);
    expect(document.querySelector('[data-team-name="A"]')?.textContent).toBe(NASTY);
    expect(document.querySelector('[data-team-name="B"]')?.textContent).toBe('<Guests & Co>');
    expect(document.querySelector('[data-court-title]')?.textContent).toBe('A & B');
    expect(document.querySelector('[data-net-label]')?.textContent).toBe('<net>');
    expect(document.querySelector('[data-team-action="A"]')?.textContent).toBe('S<D');
    expect(document.querySelector('g[data-player="A:aS"] [data-jersey]')?.textContent).toBe('<1>');
    expect(all(document, '[data-role-label]').some((label) => label.textContent === '"OH"')).toBe(true);
  });

  it('escapes player keys in the attributes and falls back to the key when the player is not in the list', () => {
    const phase: MatchupPhase = structuredClone(plain.analysis.phases[0]);
    const key = 'x"<&>\'';
    phase.sides.A.slots[2].playerKey = key;
    const svg = renderCourtSvg({ phase, names: { A: 'A', B: 'B' } });
    const document = parseSvg(svg);
    const player = playerAt(document, 'A', 3);
    expect(player.getAttribute('data-player')).toBe(`A:${key}`);
    // No players given: the key stands for the shirt number (cut to fit the dot).
    expect(playerAt(document, 'A', 1).querySelector('[data-jersey]')?.textContent).toBe('aS');
  });

  it('wraps a long title on two rows and makes room for it', () => {
    const short = parseSvg(renderCourtSvg(inputOf(plain, 0)));
    const long = parseSvg(renderCourtSvg(inputOf(plain, 0, { labels: { ...labels, title: 'P4: Pallavolo Femminile Trentino in BP - P1: Volley Club Alto Adige in CP' } })));
    const none = parseSvg(renderCourtSvg(inputOf(plain, 0, { labels: { ...labels, title: undefined } })));
    expect(all(short, '[data-court-title]')).toHaveLength(1);
    expect(all(long, '[data-court-title]')).toHaveLength(2);
    expect(all(none, '[data-court-title]')).toHaveLength(0);
    const netOf = (document: Document) => numberAttr(document.querySelector('line[data-net]')!, 'y1');
    expect(netOf(long)).toBe(netOf(short) + 14);
    expect(netOf(none)).toBe(netOf(short) - COURT_LAYOUT.titleHeight);
    const veryLong = parseSvg(renderCourtSvg(inputOf(plain, 0, { labels: { ...labels, title: 'word '.repeat(80) } })));
    expect(all(veryLong, '[data-court-title]')).toHaveLength(2);
    expect(all(veryLong, '[data-court-title]')[1].textContent?.endsWith('…')).toBe(true);
  });

  it('draws a team that is not recorded by player: twelve dots, no shirt numbers, pairs by role when known', () => {
    const fixture = fixtureAnalysis({ B: { byPlayer: false } });
    const phase = fixture.analysis.phases[0];
    expect(phase.sides.B.slots.every((slot) => slot.playerKey === null)).toBe(true);
    const document = parseSvg(renderCourtSvg({ phase, names: fixture.analysis.names, players: { A: fixture.A.players, B: fixture.B.players }, labels }));
    expect(all(document, 'g[data-player][data-team="B"]')).toHaveLength(6);
    expect(all(document, 'g[data-player][data-team="B"] [data-jersey]')).toHaveLength(0);
    expect(all(document, 'g[data-player][data-team="A"] [data-jersey]')).toHaveLength(6);
    expect(all(document, 'g[data-player][data-team="B"]').every((player) => player.getAttribute('data-player') === 'B:')).toBe(true);
    expect(all(document, 'g[data-pair]')).toHaveLength(phase.pairs.length);
  });

  it('works with no labels and no players at all', () => {
    const svg = renderCourtSvg({ phase: plain.analysis.phases[5], names: { A: 'A', B: 'B' } });
    const document = parseSvg(svg);
    expect(all(document, 'g[data-player]')).toHaveLength(12);
    expect(all(document, '[data-role-label], [data-team-notes], [data-team-action], [data-court-title], [data-net-label]')).toHaveLength(0);
  });
});

describe('rotation tag of each team', () => {
  it('shows the rotation after the name of each team, in the team colour, with its words', () => {
    const document = parseSvg(renderCourtSvg(inputOf(plain, 0, {
      labels: { ...labels, rotations: { A: 'P5', B: 'P2' }, rotationTips: { A: 'Home: rotation P5 (the setter is in position 5)', B: 'Guests: rotation P2 (the setter is in position 2)' } },
    })));
    for (const [team, text] of [['A', 'P5'], ['B', 'P2']] as const) {
      const tag = document.querySelector(`[data-rotation-tag="${team}"]`)!;
      expect(tag.querySelector('text')?.textContent).toBe(text);
      expect(tag.querySelector('rect')?.getAttribute('style')).toContain(`--matchup-team-${team.toLowerCase()}`);
      expect(tag.querySelector('title')?.textContent).toContain(`rotation ${text}`);
      expect(tag.getAttribute('aria-label')).toBe(tag.querySelector('title')?.textContent);
      // After the name of the team, on the same row, and not over the action label.
      const name = document.querySelector(`[data-team-name="${team}"]`)!;
      expect(numberAttr(tag.querySelector('rect')!, 'x')).toBeGreaterThan(numberAttr(name, 'x'));
    }
    expect(numberAttr(document.querySelector('[data-rotation-tag="B"] rect')!, 'y')).toBeLessThan(NET_Y - COURT_LAYOUT.halfHeight);
  });

  it('draws no tag when no rotation is given', () => {
    const document = parseSvg(renderCourtSvg(inputOf(plain, 0)));
    expect(all(document, '[data-rotation-tag]')).toHaveLength(0);
  });
});

describe('renderSuccessIndicatorSvg', () => {
  it('writes the value and the outcome, with the colour of the outcome and no sign', () => {
    for (const outcome of ['positive', 'neutral', 'negative'] as const) {
      const svg = renderSuccessIndicatorSvg({ outcome, value: '72,5', outcomeLabel: 'Positive' });
      const document = parseSvg(svg);
      expect(document.querySelector('[data-indicator-value]')?.textContent).toBe('72,5 - Positive');
      expect(document.querySelector('rect[data-outcome]')?.getAttribute('data-outcome')).toBe(outcome);
      // With no level the badge takes the first step of the outcome.
      expect(document.querySelector('rect[data-outcome]')?.getAttribute('fill')).toBe(outcomeLevelStyle({ tone: outcome }).fill);
      expect(all(document, '[data-outcome-symbol]')).toHaveLength(0);
      expect(all(document, '[data-reliability-mark]')).toHaveLength(0);
      expect(svg).not.toContain(EM_DASH);
    }
  });

  it('takes the intensity of the phase: the fill of the wheel, readable text, a dashed border with little data', () => {
    const strong = parseSvg(renderSuccessIndicatorSvg({ outcome: 'positive', level: { tone: 'positive', level: 3, lowReliability: false }, value: '72,5', outcomeLabel: 'Positive' }));
    const badge = strong.querySelector('rect[data-outcome]')!;
    // The best step is the green of "#" of the evaluation scale, with its ink for the text and the sign.
    expect(badge.getAttribute('fill')).toBe(getEvaluationColor('serve', '#'));
    expect(badge.hasAttribute('stroke-dasharray')).toBe(false);
    expect(strong.querySelector('[data-indicator-value]')?.getAttribute('fill')).toBe(getEvaluationInk('serve', '#'));
    expect(hexContrast(badge.getAttribute('fill')!, getEvaluationInk('serve', '#'))).toBeGreaterThanOrEqual(4.5);
    const thin = parseSvg(renderSuccessIndicatorSvg({ outcome: 'negative', level: { tone: 'negative', level: 2, lowReliability: true }, value: '40,0', outcomeLabel: 'Negative' }));
    const pale = thin.querySelector('rect[data-outcome]')!;
    expect(pale.getAttribute('fill')).toBe(outcomeLevelStyle({ tone: 'negative', level: 2, lowReliability: true }).fill);
    expect(pale.getAttribute('fill')).not.toBe(matchupLevelFill('negative', 2));
    expect(pale.getAttribute('stroke-dasharray')).toBeTruthy();
    expect(all(thin, '[data-outcome-symbol]')).toHaveLength(0);
    // A level of another tone is ignored: the outcome decides.
    const mixed = parseSvg(renderSuccessIndicatorSvg({ outcome: 'neutral', level: { tone: 'positive', level: 3, lowReliability: false }, value: '50,0', outcomeLabel: 'Even' }));
    expect(mixed.querySelector('rect[data-outcome]')?.getAttribute('fill')).toBe(mixHex(EVALUATION_COLOR_NEUTRAL, '#ffffff', NEUTRAL_TINT_PAPER));
    // The badge of a page takes the palette that is active when the page is built.
    setEvaluationPalette('colorblind');
    try {
      const other = parseSvg(renderSuccessIndicatorSvg({ outcome: 'positive', level: { tone: 'positive', level: 3, lowReliability: false }, value: '72,5', outcomeLabel: 'Positive' }));
      expect(other.querySelector('rect[data-outcome]')?.getAttribute('fill')).toBe(getEvaluationColor('serve', '#'));
      expect(other.querySelector('rect[data-outcome]')?.getAttribute('fill')).not.toBe(badge.getAttribute('fill'));
    } finally {
      setEvaluationPalette('default');
    }
  });

  it('shows the reliability with one, two or three marks and the label of the caller', () => {
    const marks = { low: 1, medium: 2, high: 3 } as const;
    for (const level of ['low', 'medium', 'high'] as const) {
      const document = parseSvg(renderSuccessIndicatorSvg({ outcome: 'neutral', value: '50,0', outcomeLabel: 'Neutral', reliability: { level, label: `Reliability <${level}>` }, width: 300 }));
      expect(all(document, '[data-reliability-mark="on"]')).toHaveLength(marks[level]);
      expect(all(document, '[data-reliability-mark]')).toHaveLength(3);
      expect(document.querySelector(`[data-reliability="${level}"]`)?.textContent).toBe(`Reliability <${level}>`);
      expect(document.documentElement.getAttribute('width')).toBe('300');
    }
  });

  it('escapes its texts', () => {
    const svg = renderSuccessIndicatorSvg({ outcome: 'positive', value: '<7>', outcomeLabel: 'A&B "x"' });
    expect(parseSvg(svg).querySelector('[data-indicator-value]')?.textContent).toBe('<7> - A&B "x"');
  });
});

describe('horizontal court', () => {
  const horizontal = (extra: Partial<CourtSvgInput> = {}) => parseSvg(renderCourtSvg(inputOf(plain, 0, { orientation: 'horizontal', ...extra })));

  it('is wider than tall, with A on the left of a vertical net and B on the right', () => {
    const document = horizontal();
    const root = document.querySelector('svg')!;
    const box = (root.getAttribute('viewBox') ?? '').split(' ').map(Number);
    expect(box[2]).toBeGreaterThan(box[3]);
    expect(root.getAttribute('data-orientation')).toBe('horizontal');
    const net = document.querySelector('[data-net="true"]')!;
    expect(numberAttr(net, 'x1')).toBe(numberAttr(net, 'x2'));
    const centre = (team: 'A' | 'B') => {
      const xs = all(document, `[data-side="${team}"] [data-player] circle:last-of-type`).map((node) => numberAttr(node, 'cx'));
      return xs.reduce((sum, x) => sum + x, 0) / xs.length;
    };
    expect(centre('A')).toBeLessThan(numberAttr(net, 'x1'));
    expect(centre('B')).toBeGreaterThan(numberAttr(net, 'x1'));
  });

  it('keeps the six players of each team, the texts upright and the rotation tags', () => {
    const document = horizontal({ labels: { ...labels, rotations: { A: 'P5', B: 'P2' } } });
    expect(all(document, '[data-side="A"] [data-player]')).toHaveLength(6);
    expect(all(document, '[data-side="B"] [data-player]')).toHaveLength(6);
    expect(all(document, 'text[transform]')).toHaveLength(0);
    expect(document.querySelector('[data-rotation-tag="A"] text')?.textContent).toBe('P5');
  });
});
