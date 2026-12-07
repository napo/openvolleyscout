// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@src/i18n';
import { rankStartsBothServeCases, type StartRanking } from '../model/constraints';
import type { MatchupDataset } from '../model/dataset';
import { buildTeamProfile } from '../model/profile';
import { fixtureParams, fixturePlayers, fixtureRallies, type FixtureTeamSpec } from '../model/svg/svg-fixtures';
import { aStartAfterTurn, wheelAlignedDegrees } from '../model/svg';
import type { RotationIndex, TeamRally } from '../model/types';
import { MatchupPanel, type MatchupPanelProps, type MatchupSelection } from './MatchupPanel';
import { matchupSectionsStorageKey } from './MatchupSections';
import { StartRankingTable } from './StartRankingTable';
import { useMatchupText } from './useMatchupText';

// Team Alfa (A): strong when it serves in P1, weak when it receives in P4.
// Team Beta (B): average, but its server of P1 (#1) serves far better than the others.
const SPEC_A: FixtureTeamSpec = { prefix: 'a', bp: [0.7, 0.4, 0.4, 0.4, 0.4, 0.4], cp: [0.6, 0.6, 0.6, 0.3, 0.6, 0.6], names: { OPP: 'Rossi' } };
const SPEC_B: FixtureTeamSpec = { prefix: 'b', names: { S: 'Bianchi' } };

function ralliesOfB(): TeamRally[] {
  return fixtureRallies(SPEC_B).map((rally) => (rally.serving && rally.rotation === 0
    ? { ...rally, actions: rally.actions.map((action) => ({ ...action, evaluation: '#' as const })) }
    : rally));
}

function buildDataset(options: { rallies?: number } = {}): MatchupDataset {
  const params = fixtureParams();
  const ralliesA = fixtureRallies({ ...SPEC_A, ...(options.rallies ? { rallies: options.rallies } : {}) });
  const ralliesB = options.rallies ? fixtureRallies({ ...SPEC_B, rallies: options.rallies }) : ralliesOfB();
  const A = buildTeamProfile(ralliesA, fixturePlayers(SPEC_A), params);
  const B = buildTeamProfile(ralliesB, fixturePlayers(SPEC_B), params);
  const sample = (rallies: number) => ({ matches: 1, sets: 3, rallies, matchesWithoutData: 0 });
  return {
    params,
    referenceSource: 'rallies',
    profiles: { A, B },
    players: { A: A.players, B: B.players },
    schemes: { A: undefined, B: undefined },
    sample: { A: sample(ralliesA.length), B: sample(ralliesB.length) },
    names: { A: 'Alfa', B: 'Beta' },
    rallies: { A: ralliesA, B: ralliesB },
  };
}

const dataset = buildDataset();

function renderPanel(props: Partial<MatchupPanelProps> = {}) {
  return render(
    <I18nProvider>
      <MatchupPanel dataset={dataset} firstServe="A" target={25} aStart={0} bStart={0} {...props} />
    </I18nProvider>,
  );
}

const panel = () => document.querySelector('[data-matchup-panel]') as HTMLElement;
const aStart = () => Number(panel().getAttribute('data-a-start'));
const bStart = () => Number(panel().getAttribute('data-b-start'));
const phaseIndex = () => Number((document.querySelector('[data-phase-index]') as HTMLElement).getAttribute('data-phase-index'));
const requests = () => Array.from(document.querySelectorAll('[data-request-id]')).map((item) => item.getAttribute('data-request-id'));
/** jsdom has no PointerEvent: a mouse event with the pointer fields is what React reads. */
function pointer(target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', pointerId: number, clientX: number, clientY: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  fireEvent(target, event);
}

const slice = (name: string) => document.querySelector(`.matchup-wheel__drawing path[data-slice="${name}"]`) as Element;

describe('MatchupPanel', () => {
  afterEach(() => cleanup());

  it('draws the diagnosis, the wheel, the court and the lineup to write down', () => {
    renderPanel();
    expect(screen.getByRole('heading', { name: 'Diagnosis' })).toBeTruthy();
    expect(document.querySelectorAll('.matchup-wheel__drawing path[data-slice]').length).toBe(24);
    expect(document.querySelector('.matchup-court__drawing svg[data-matchup-court]')).toBeTruthy();
    expect(document.querySelector('.matchup-lineup__drawing svg')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Who serves against whom' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Key encounters' })).toBeTruthy();
    // The wheel has a text alternative: the two starts and the phase shown with its value.
    const summary = document.querySelector('[data-wheel-summary]')?.textContent ?? '';
    expect(summary).toContain('Alfa starts in P1, Beta in P1');
    expect(summary).toMatch(/Phase shown: P1 Alfa serves - P1 Beta receives\. Value \d+\.\d - (Even|Goes (a little |much )?(better|worse))\./);
    // No text is left untranslated and no technical abbreviation reaches the coach.
    const text = panel().textContent ?? '';
    expect(text).not.toMatch(/matchup[A-Z]\w+|matchupMsg_|{{/);
  });

  it('shows the success value with one decimal, what it counts and how safe it is', () => {
    renderPanel();
    const indicator = document.querySelector('[data-indicator]') as HTMLElement;
    const value = indicator.querySelector('strong')?.textContent ?? '';
    expect(value).toMatch(/^\d+\.\d$/);
    expect(indicator.querySelector('[data-indicator-label]')?.textContent).toBe('Success in this phase');
    expect(indicator.querySelector('[data-indicator-line]')?.textContent).toMatch(new RegExp(`you win about ${Math.round(Number(value))} rallies out of 100$`));
    expect(document.querySelector('[data-set-indicator] [data-indicator-label]')?.textContent).toBe('Success over a set');
    expect(indicator.querySelector('[data-reliability="high"]')?.textContent).toBe('A safe estimate (based on 20 rallies).');
  });

  it('says so when the data is little', () => {
    render(
      <I18nProvider>
        <MatchupPanel dataset={buildDataset({ rallies: 3 })} firstServe="A" target={25} aStart={0} bStart={0} />
      </I18nProvider>,
    );
    expect(document.querySelector('[data-reliability="low"]')?.textContent).toBe('Little data: the estimate is not very safe (based on 3 rallies).');
    expect(document.querySelector('[data-not-significant]')?.textContent).toMatch(/Little data|worth the same/i);
    expect(document.querySelector('[data-low-data="A"]')?.textContent).toBe('Little data on Alfa: take these remarks with care.');
  });

  it('the wheel puts the halves face to face, outlines the phase with one polygon and follows the first serve', () => {
    const view = renderPanel();
    const ring = () => document.querySelector('.matchup-wheel__drawing g[data-ring="A"]') as Element;
    const polygon = () => document.querySelector('.matchup-wheel__drawing [data-phase-polygon]') as Element;
    // Alfa serves first from P1 against P1: half a slice clockwise, so its serving half is under the receiving half of Beta.
    expect(Number(ring().getAttribute('data-rotation'))).toBe(30);
    expect(polygon().getAttribute('data-phase-polygon')).toBe('0');
    expect(document.querySelector('.matchup-wheel__drawing [data-selected-link], .matchup-wheel__drawing [data-selected-outline]')).toBeNull();
    // Another phase: the polygon moves to its sector.
    const first = polygon().getAttribute('d');
    fireEvent.click(screen.getByRole('button', { name: 'Next phase' }));
    expect(polygon().getAttribute('data-phase-polygon')).toBe('1');
    expect(polygon().getAttribute('d')).not.toBe(first);
    // Beta serves first: the inner hexagon goes half a slice the other way, the outer one stays.
    const outer = document.querySelector('.matchup-wheel__drawing path[data-slice="B:0"]')?.getAttribute('d');
    view.rerender(
      <I18nProvider>
        <MatchupPanel dataset={dataset} firstServe="B" target={25} aStart={0} bStart={0} />
      </I18nProvider>,
    );
    expect(document.querySelector('.matchup-wheel__drawing path[data-slice="B:0"]')?.getAttribute('d')).toBe(outer);
    expect(document.querySelector('.matchup-wheel__drawing path[data-slice="A:0"][data-half="cp"]')?.getAttribute('data-phase')).toBe('0');
  });

  it('paints the buttons of the phase bar, the indicator and the legend with the same intensity as the wheel', () => {
    renderPanel();
    const halves = Array.from(document.querySelectorAll('.matchup-wheel__drawing path[data-slice^="A:"]'));
    const chips = Array.from(document.querySelectorAll('[data-phase-button]')) as HTMLElement[];
    expect(chips).toHaveLength(12);
    chips.forEach((chip) => {
      const half = halves.find((entry) => entry.getAttribute('data-phase') === chip.getAttribute('data-phase-button')) as Element;
      // No sign: just the letter, the colour says the level.
      expect(chip.textContent).toMatch(/^[A-Z]$/);
      expect(chip.querySelector('.matchup-phasebar__sign')).toBeNull();
      expect(chip.getAttribute('data-level')).toBe(half.getAttribute('data-level'));
      expect(chip.style.getPropertyValue('--matchup-level-fill')).toBe(half.getAttribute('fill'));
      expect(chip.style.getPropertyValue('--matchup-level-ink')).toMatch(/^#/);
      // The words say the level too, not the colour alone: phase, level with value, reliability.
      expect(chip.getAttribute('aria-label')).toMatch(/\. (Even|Goes (a little |much )?(better|worse)) - Out of 100 rallies of this phase, Alfa wins about \d+\. .*estimate/);
      expect(chip.getAttribute('title')?.split('\n')).toHaveLength(3);
      expect(half.querySelector('title')?.textContent).toBe(chip.getAttribute('title'));
      expect(half.getAttribute('aria-label')).toBe(chip.getAttribute('aria-label'));
    });
    // Alfa is far above the reference when it serves in P1 and far below when it receives in P4.
    expect(new Set(chips.map((chip) => chip.getAttribute('data-level'))).size).toBeGreaterThan(1);
    const selectedHalf = halves.find((entry) => entry.getAttribute('data-phase') === '0') as Element;
    const indicatorSwatch = document.querySelector('[data-indicator-level]') as HTMLElement;
    expect(indicatorSwatch.getAttribute('data-indicator-level')).toBe(selectedHalf.getAttribute('data-level'));
    expect(indicatorSwatch.style.getPropertyValue('--matchup-level-fill')).toBe(selectedHalf.getAttribute('fill'));
    // The legend: seven steps from much worse to much better, each with its name in words and no sign, and the note on little data.
    const legend = document.querySelector('[data-level-legend]') as HTMLElement;
    const swatches = Array.from(legend.querySelectorAll('.matchup-legend__steps [data-level-swatch]')) as HTMLElement[];
    expect(swatches.map((swatch) => swatch.textContent).join('')).toBe('');
    expect(new Set(swatches.map((swatch) => swatch.style.getPropertyValue('--matchup-level-fill'))).size).toBe(7);
    expect(legend.textContent).toContain('goes much worse');
    expect(legend.textContent).toContain('goes much better');
    expect(legend.textContent).toContain('Pale colour and dashed edge: little data');
    expect(within(legend).getByText('Goes a little better')).toBeTruthy();
    expect(screen.getByText('Dark green outline: the phase shown on the court.')).toBeTruthy();
  });

  it('with little data the buttons of the phase bar and the halves of the wheel are marked as such', () => {
    render(
      <I18nProvider>
        <MatchupPanel dataset={buildDataset({ rallies: 3 })} firstServe="A" target={25} aStart={0} bStart={0} />
      </I18nProvider>,
    );
    expect(document.querySelectorAll('.matchup-phasebar__button--low')).toHaveLength(12);
    expect(document.querySelectorAll('.matchup-wheel__drawing path[data-slice][data-thin="true"]')).toHaveLength(24);
    expect(document.querySelectorAll('.matchup-wheel__drawing [data-thin-edge]')).toHaveLength(24);
    expect((document.querySelector('[data-phase-button]') as HTMLElement).getAttribute('aria-label')).toContain('Little data');
  });

  it('moves through the 12 phases with the arrows, the keyboard and the phase bar', async () => {
    const user = userEvent.setup();
    renderPanel();
    expect(phaseIndex()).toBe(0);
    expect(screen.getByText('Phase 1 of 12')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Next phase' }));
    expect(phaseIndex()).toBe(1);
    const court = screen.getByRole('region', { name: 'The court, phase by phase' });
    fireEvent.keyDown(court, { key: 'ArrowRight' });
    expect(phaseIndex()).toBe(2);
    fireEvent.keyDown(court, { key: 'ArrowLeft' });
    fireEvent.keyDown(court, { key: 'ArrowLeft' });
    fireEvent.keyDown(court, { key: 'ArrowLeft' });
    expect(phaseIndex()).toBe(11);
    await user.click(screen.getByRole('button', { name: 'Previous phase' }));
    expect(phaseIndex()).toBe(10);
    // Alfa serves first from P1: the third column is P5, and its S button is the fifth phase of the set.
    await user.click(within(screen.getByRole('group', { name: 'The phases of the set' })).getByRole('button', { name: /^P5 Alfa serves - / }));
    expect(phaseIndex()).toBe(4);
    expect(screen.getByText('Phase 5 of 12')).toBeTruthy();
  });

  describe('the phase bar above the court', () => {
    const bar = () => document.querySelector('[data-phase-bar]') as HTMLElement;
    const columns = () => Array.from(bar().querySelectorAll('[data-phase-column]')) as HTMLElement[];
    const buttons = () => Array.from(bar().querySelectorAll('[data-phase-button]')) as HTMLButtonElement[];
    const letters = () => columns().map((column) => Array.from(column.querySelectorAll('.matchup-phasebar__letter')).map((item) => item.textContent).join(' '));
    const headers = () => columns().map((column) => column.querySelector('.matchup-phasebar__rotation')?.textContent);

    it('six columns from the start of the team, "S R" in each when it starts serving', () => {
      renderPanel({ aStart: 2, bStart: 5 });
      expect(document.querySelector('.matchup-court__steps')).toBeNull();
      expect(bar().getAttribute('data-phase-bar')).toBe('serve');
      // The start is P5 (index 2): the columns follow the rotation order from there.
      expect(headers()).toEqual(['P5', 'P4', 'P3', 'P2', 'P1', 'P6']);
      expect(columns()[0].getAttribute('data-start-column')).toBe('true');
      expect(letters()).toEqual(['S R', 'S R', 'S R', 'S R', 'S R', 'S R']);
      // Serving first, the 12 buttons are in play order.
      expect(buttons().map((button) => button.getAttribute('data-phase-button'))).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11']);
      // Each button is the phase of the wheel half of the same rotation and action.
      for (const button of buttons()) {
        const column = button.closest('[data-phase-column]')!.getAttribute('data-phase-column');
        const half = document.querySelector(`.matchup-wheel__drawing path[data-slice="A:${column}"][data-half="${button.getAttribute('data-a-serves') === 'true' ? 'bp' : 'cp'}"]`) as Element;
        expect(button.getAttribute('data-phase-button')).toBe(half.getAttribute('data-phase'));
      }
    });

    it('"R S" in each column when the team starts receiving', () => {
      renderPanel({ aStart: 2, bStart: 5, firstServe: 'B' });
      expect(bar().getAttribute('data-phase-bar')).toBe('receive');
      expect(headers()).toEqual(['P5', 'P4', 'P3', 'P2', 'P1', 'P6']);
      expect(letters()).toEqual(['R S', 'R S', 'R S', 'R S', 'R S', 'R S']);
      // The team receives in its start, then rotates before it serves: the serve of the start is the last phase.
      expect(buttons().map((button) => button.getAttribute('data-phase-button'))).toEqual(['0', '11', '2', '1', '4', '3', '6', '5', '8', '7', '10', '9']);
      for (const button of buttons()) {
        const column = button.closest('[data-phase-column]')!.getAttribute('data-phase-column');
        const half = document.querySelector(`.matchup-wheel__drawing path[data-slice="A:${column}"][data-half="${button.getAttribute('data-a-serves') === 'true' ? 'bp' : 'cp'}"]`) as Element;
        expect(button.getAttribute('data-phase-button')).toBe(half.getAttribute('data-phase'));
      }
    });

    it('the buttons are real buttons with the phase spelled out, and a tooltip with both rotations', () => {
      renderPanel();
      for (const button of buttons()) {
        expect(button.tagName).toBe('BUTTON');
        expect(button.type).toBe('button');
        expect(button.getAttribute('aria-label')).toMatch(/^P[1-6] Alfa (serves|receives) - P[1-6] Beta (serves|receives)\. (Even|Goes (a little |much )?(better|worse)) - /);
      }
      expect(buttons()[0].getAttribute('aria-label')).toMatch(/^P1 Alfa serves - P1 Beta receives\. /);
      expect(buttons()[0].getAttribute('title')).toMatch(/^P1 Alfa serves - P1 Beta receives\n/);
      expect(buttons()[1].getAttribute('aria-label')).toMatch(/^P1 Alfa receives - P6 Beta serves\. /);
      expect(buttons()[1].getAttribute('title')).toMatch(/^P1 Alfa receives - P6 Beta serves\n/);
    });

    it('a click shows that phase on the court and on the wheel, and marks its button and its column', async () => {
      const user = userEvent.setup();
      renderPanel({ firstServe: 'B' });
      const selected = () => buttons().filter((button) => button.getAttribute('aria-pressed') === 'true');
      expect(selected().map((button) => button.getAttribute('data-phase-button'))).toEqual(['0']);
      expect(columns().filter((column) => column.className.includes('is-selected'))).toEqual([columns()[0]]);
      // The S button of the second column (P6): the second phase of the set when Alfa starts receiving.
      await user.click(screen.getByRole('button', { name: /^P6 Alfa serves - / }));
      expect(phaseIndex()).toBe(1);
      expect(screen.getByText('Phase 2 of 12')).toBeTruthy();
      expect(document.querySelector('.matchup-wheel__drawing [data-phase-polygon]')?.getAttribute('data-phase-polygon')).toBe('1');
      expect(document.querySelector('.matchup-court__drawing svg')?.getAttribute('data-phase')).toBe('1');
      expect(selected()).toHaveLength(1);
      expect(selected()[0].className).toContain('is-selected');
      expect(selected()[0].getAttribute('data-phase-button')).toBe('1');
      expect(columns().filter((column) => column.className.includes('is-selected'))).toEqual([columns()[1]]);
      // The arrows still walk the phases in play order: from the second phase to the third, the R of the same column.
      await user.click(screen.getByRole('button', { name: 'Next phase' }));
      expect(phaseIndex()).toBe(2);
      expect(selected()[0].getAttribute('aria-label')).toMatch(/^P6 Alfa receives - /);
    });

    it('is reached and used from the keyboard', async () => {
      const user = userEvent.setup();
      renderPanel();
      buttons()[0].focus();
      await user.tab();
      expect(document.activeElement).toBe(buttons()[1]);
      await user.tab();
      await user.tab();
      expect(document.activeElement).toBe(buttons()[3]);
      await user.keyboard('{Enter}');
      expect(phaseIndex()).toBe(3);
      buttons()[6].focus();
      await user.keyboard(' ');
      expect(phaseIndex()).toBe(6);
      // The left and right keys keep walking the phases in play order from a button too.
      fireEvent.keyDown(buttons()[6], { key: 'ArrowRight' });
      expect(phaseIndex()).toBe(7);
    });

    it('a new start puts its rotation in the first column and goes back to the first phase', async () => {
      const user = userEvent.setup();
      renderPanel();
      await user.click(buttons()[5]);
      expect(phaseIndex()).toBe(5);
      await user.click(screen.getByRole('button', { name: /Turn forward/ }));
      expect(headers()[0]).toBe(`P${[1, 6, 5, 4, 3, 2][aStart()]}`);
      expect(phaseIndex()).toBe(0);
      expect(buttons()[0].getAttribute('aria-pressed')).toBe('true');
    });
  });

  it('turning the wheel changes the start by one rotation and goes back to the first phase', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: 'Next phase' }));
    expect(phaseIndex()).toBe(1);
    await user.click(screen.getByRole('button', { name: /Turn forward/ }));
    expect(aStart()).toBe(aStartAfterTurn(0, 1));
    expect(phaseIndex()).toBe(0);
    expect(document.querySelector('.matchup-court__drawing svg')?.getAttribute('data-phase')).toBe('0');
    await user.click(screen.getByRole('button', { name: /Turn back/ }));
    await user.click(screen.getByRole('button', { name: /Turn back/ }));
    expect(aStart()).toBe(aStartAfterTurn(0, -1));
    expect(bStart()).toBe(0);
  });

  it('a tap on a slice makes that rotation the start of its team', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: 'Next phase' }));
    fireEvent.click(slice('A:3'));
    expect(aStart()).toBe(3);
    expect(phaseIndex()).toBe(0);
    expect((document.querySelector('[data-start-select="A"]') as HTMLSelectElement).value).toBe('3');
    fireEvent.click(slice('B:2'));
    expect(bStart()).toBe(2);
    expect(aStart()).toBe(3);
    // A tap on the start slice itself shows the phase of that half.
    const half = document.querySelector('.matchup-wheel__drawing path[data-slice="A:3"][data-half="cp"]') as Element;
    fireEvent.click(half);
    expect(aStart()).toBe(3);
    expect(phaseIndex()).toBe(Number(half.getAttribute('data-phase')));
    // The lists do the same from the keyboard.
    await user.selectOptions(document.querySelector('[data-start-select="B"]') as HTMLSelectElement, '5');
    expect(bStart()).toBe(5);
  });

  it('dragging the inner hexagon snaps to steps of 60 degrees', () => {
    renderPanel();
    const drawing = document.querySelector('.matchup-wheel__drawing') as HTMLElement;
    // jsdom has no layout: the centre of the drawing is the origin, so (0,-100) is the top and (100,0) a quarter turn clockwise.
    const ringAngle = () => Number(drawing.querySelector('g[data-ring="A"]')?.getAttribute('data-rotation'));
    const atRest = ringAngle();
    pointer(slice('A:0'), 'pointerdown', 1, 0, -100);
    pointer(drawing, 'pointermove', 1, 87, -50);
    expect(drawing.className).toContain('is-dragging');
    // While it turns, the drawing follows the finger: the inner ring carries the angle of the drag on top of its own.
    expect(ringAngle() - atRest).toBeCloseTo(60, 0);
    expect(aStart()).toBe(0);
    // Another finger does not end the drag.
    pointer(drawing, 'pointerup', 7, 87, -50);
    expect(drawing.className).toContain('is-dragging');
    pointer(drawing, 'pointerup', 1, 87, -50);
    expect(aStart()).toBe(aStartAfterTurn(0, 1));
    expect(phaseIndex()).toBe(0);
    expect(drawing.className).not.toContain('is-dragging');
    // A turn back by two steps (120 degrees counter-clockwise).
    pointer(slice('A:0'), 'pointerdown', 2, 0, -100);
    pointer(drawing, 'pointermove', 2, -87, 50);
    pointer(drawing, 'pointerup', 2, -87, 50);
    expect(aStart()).toBe(aStartAfterTurn(aStartAfterTurn(0, 1), -2));
    // A tiny movement is a tap, not a drag.
    const tapped = aStart();
    pointer(slice('A:0'), 'pointerdown', 3, 0, -100);
    pointer(drawing, 'pointermove', 3, 3, -100);
    expect(drawing.className).not.toContain('is-dragging');
    pointer(drawing, 'pointerup', 3, 3, -100);
    expect(aStart()).toBe(tapped);
    // The outer hexagon is the fixed reference: dragging it does nothing.
    const before = aStart();
    pointer(slice('B:0'), 'pointerdown', 4, 0, -150);
    pointer(drawing, 'pointermove', 4, 150, 0);
    pointer(drawing, 'pointerup', 4, 150, 0);
    expect(aStart()).toBe(before);
    expect(bStart()).toBe(0);
  });

  it('a ticked criterion shows its own parameters: a pairing is picked from lists, and the suggestion and the wheel follow', async () => {
    const user = userEvent.setup();
    renderPanel();
    const panelEl = () => document.querySelector('[data-start-criteria]') as HTMLElement;
    expect(within(panelEl()).getByText('Tick at least one criterion to compare the starts.')).toBeTruthy();
    expect(requests()).toEqual([]);
    await user.click(within(panelEl()).getByLabelText(/Block and attack - who against whom/));
    // Ticking starts one pairing with the best athlete already picked.
    expect(requests()).toEqual(['request-1']);
    const params = document.querySelector('[data-criterion-params="pairings"]') as HTMLElement;
    const mine = within(params).getByLabelText('Who attacks for Alfa') as HTMLSelectElement;
    expect(mine.options[0].value).toBe(mine.value);
    expect(mine.options[0].textContent).toMatch(/efficiency -?\d+%, \d+ attacks|no data/);
    await user.selectOptions(mine, 'aOPP');
    await user.selectOptions(within(params).getByLabelText('Who blocks for Beta'), 'bS');
    await user.selectOptions(within(params).getByLabelText('How much it matters'), '1');
    const item = document.querySelector('[data-request-id="request-1"]') as HTMLElement;
    expect(item.querySelector('.matchup-requests__measure, .matchup-notice')?.textContent).toMatch(/^Starting in P\d it (happens in about \d+ rall(y|ies) of the set|never happens)\.$/);
    const table = document.querySelector('.matchup-criteria__table') as HTMLElement;
    expect(within(table).getByRole('columnheader', { name: '#9 Rossi attacks in front of #1 Bianchi' })).toBeTruthy();
    expect(table.querySelectorAll('tbody tr').length).toBe(6);
    const suggestion = () => document.querySelector('[data-criteria-suggestion]') as HTMLElement;
    expect(suggestion().textContent).toMatch(/^Suggested start: P\d\./);
    // A second pairing is another column; the athlete of the first one can be changed to a blocker.
    await user.click(within(params).getByRole('button', { name: 'Add a pairing' }));
    expect(requests()).toEqual(['request-1', 'request-2']);
    await user.click(within(params).getByRole('button', { name: 'Remove request 2' }));
    expect(requests()).toEqual(['request-1']);
    // Taking the criterion off takes its requests away.
    await user.click(within(panelEl()).getByLabelText(/Block and attack - who against whom/));
    expect(requests()).toEqual([]);
  });

  it('the suggested start follows the choices: the wheel is set when a choice changes, and a start picked later stays', async () => {
    const user = userEvent.setup();
    renderPanel({ aStart: 3 });
    expect(aStart()).toBe(3);
    const panelEl = () => document.querySelector('[data-start-criteria]') as HTMLElement;
    await user.click(within(panelEl()).getByLabelText(/Serve - pick my server/));
    const suggested = () => Number(document.querySelector('[data-criteria-suggestion]')?.getAttribute('data-criteria-suggestion'));
    expect(aStart()).toBe(suggested());
    expect((document.querySelector('[data-criteria-suggestion]') as HTMLElement).textContent).toMatch(/^Suggested start: P\d\. It is the best for:|^Suggested start: P\d\. The ticked criteria/);
    const picked = aStart() === 5 ? 1 : 5;
    await user.click(within(panelEl().querySelector(`tr[data-start="${picked}"]`) as HTMLElement).getByRole('button'));
    expect(aStart()).toBe(picked);
    // Nothing changed in the choices: the picked start is not taken back.
    await user.click(within(panelEl()).getByLabelText(/Receive - best side-out/));
    await user.click(within(panelEl()).getByLabelText(/Receive - best side-out/));
    expect(requests().length).toBe(1);
    expect(aStart()).toBe(suggested());
  });

  it('a row of the table of the six starts selects that start', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByLabelText(/Receive - best side-out/));
    const table = document.querySelector('.matchup-criteria__table') as HTMLElement;
    const picked = Number(document.querySelector('[data-criteria-suggestion]')?.getAttribute('data-criteria-suggestion'));
    expect(table.querySelector('tr[aria-current="true"]')?.getAttribute('data-start')).toBe(String(picked));
    const other = picked === 4 ? 2 : 4;
    await user.click(within(table.querySelector(`tr[data-start="${other}"]`) as HTMLElement).getAllByRole('button')[0]);
    expect(aStart()).toBe(other);
    expect(table.querySelector('tr[aria-current="true"]')?.getAttribute('data-start')).toBe(String(other));
    // Sets won out of 100 are whole numbers.
    const cells = Array.from(table.querySelectorAll('tbody tr')).map((row) => row.querySelectorAll('td')[0].textContent ?? '');
    expect(cells.every((cell) => /^\d+$/.test(cell))).toBe(true);
  });

  it('accepts and drops the suggested requests, and changes an accepted one in its criterion', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn<(selection: MatchupSelection) => void>();
    renderPanel({ onSelectionChange });
    expect(onSelectionChange).not.toHaveBeenCalled();
    const proposal = document.querySelector('[data-proposal="avoid-server-bS"]') as HTMLElement;
    expect(proposal).toBeTruthy();
    expect(proposal.textContent).toContain('#1 Bianchi must not serve against P4');
    expect(proposal.textContent).toContain('Their most dangerous serve is the one of #1 Bianchi.');

    await user.click(within(proposal).getByRole('button', { name: 'Accept' }));
    expect(requests()).toEqual(['avoid-server-bS']);
    expect(document.querySelector('[data-proposal="avoid-server-bS"]')?.getAttribute('data-proposal-status')).toBe('accepted');
    // The request ticks its criterion and shows its parameters.
    expect((document.querySelector('[data-criterion="opponent"]') as HTMLInputElement).checked).toBe(true);
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({
      constraints: [expect.objectContaining({ id: 'avoid-server-bS', kind: 'avoidServer', theirServerKey: 'bS' })],
    }));

    // Removing the request makes the suggestion available again; then it is dropped and brought back.
    await user.click(screen.getByRole('button', { name: 'Remove request 1' }));
    expect(requests()).toEqual([]);
    expect((document.querySelector('[data-criterion="opponent"]') as HTMLInputElement).checked).toBe(false);
    await user.click(within(document.querySelector('[data-proposal="avoid-server-bS"]') as HTMLElement).getByRole('button', { name: 'Drop' }));
    expect(document.querySelector('[data-proposal="avoid-server-bS"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show the dropped suggestions again (1)' }));

    await user.click(within(document.querySelector('[data-proposal="avoid-server-bS"]') as HTMLElement).getByRole('button', { name: 'Accept' }));
    const params = document.querySelector('[data-criterion-params="opponent"]') as HTMLElement;
    expect((within(params).getByLabelText('Who serves for Beta') as HTMLSelectElement).value).toBe('bS');
    await user.click(within(params).getByLabelText('The ones that receive worst'));
    await user.selectOptions(within(params).getByLabelText('How many rotations to protect'), '1');
    expect(requests()).toEqual(['avoid-server-bS']);
    expect(within(document.querySelector('.matchup-criteria__table') as HTMLElement).getByRole('columnheader', { name: /must not serve against your rotation that receives worst/ })).toBeTruthy();
  });

  it('my server is picked from a list with the efficiency, the best one first, and the old requests are read into the panel', async () => {
    const user = userEvent.setup();
    renderPanel({ initialConstraints: [{ id: 'seek-old', kind: 'seekServer', priority: 1, against: { weakestN: 2 } }] });
    // A saved request ticks its criterion, with no server picked: the best one is shown.
    expect((document.querySelector('[data-criterion="server"]') as HTMLInputElement).checked).toBe(true);
    const params = document.querySelector('[data-criterion-params="server"]') as HTMLElement;
    const mine = within(params).getByLabelText('Your server') as HTMLSelectElement;
    expect(mine.options[0].textContent).toMatch(/efficiency -?\d+%, \d+ serves/);
    expect(requests()).toEqual(['seek-old']);
    await user.selectOptions(mine, mine.options[mine.options.length - 1].value);
    expect(document.querySelector('[data-request-id="seek-old"] select[data-request-field="mine"]')).toBeTruthy();
    await user.click(within(params).getByLabelText('I choose them'));
    await user.click(within(params).getByLabelText('P1'));
    expect(within(document.querySelector('.matchup-criteria__table') as HTMLElement).getAllByRole('columnheader').some((head) => /serves against their P1/.test(head.textContent ?? ''))).toBe(true);
  });

  it('starts from the recommended start and the most likely start of the other team when none is given', () => {
    const distribution = [0, 1, 2, 3, 4, 5].map((rb0) => ({ rb0: rb0 as RotationIndex, weight: rb0 === 2 ? 5 : 1 }));
    render(
      <I18nProvider>
        <MatchupPanel dataset={dataset} firstServe="B" target={15} opponentStartDistribution={distribution} onFirstServeChange={() => undefined} onTargetChange={() => undefined} />
      </I18nProvider>,
    );
    expect(bStart()).toBe(2);
    const recommended = document.querySelector('[data-diagnosis-start="recommended"]') as HTMLElement;
    expect(aStart()).toBe(Number(recommended.getAttribute('data-start')));
    expect((document.querySelector('[data-start-select="B"] option[value="2"]') as HTMLOptionElement).textContent).toBe('P5 - 50 sets out of 100');
    expect(within(screen.getByRole('group', { name: 'First serve' })).getByRole('button', { name: 'Receive' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(screen.getByRole('group', { name: 'Kind of set' })).getByRole('button', { name: 'Tie-break to 15' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('says there is nothing to compare when a team has no rally', () => {
    const empty = { ...dataset, sample: { ...dataset.sample, B: { matches: 0, sets: 0, rallies: 0, matchesWithoutData: 2 } } };
    render(<I18nProvider><MatchupPanel dataset={empty} firstServe="A" target={25} /></I18nProvider>);
    expect(document.querySelector('[data-matchup-empty]')?.textContent).toContain('not enough recorded rallies');
    expect(screen.getByText('With no usable data, so left out of the numbers: 2 matches.')).toBeTruthy();
    expect(document.querySelector('.matchup-wheel__drawing')).toBeNull();
  });
});

describe('StartRankingTable', () => {
  afterEach(() => cleanup());

  function Ranking({ onSelect }: { onSelect?: (start: RotationIndex) => void }) {
    const text = useMatchupText({ names: { A: 'Alfa', B: 'Beta' } });
    const both = rankStartsBothServeCases({
      A: dataset.profiles.A,
      B: dataset.profiles.B,
      rbDistribution: [{ rb0: 0, weight: 3 }, { rb0: 3, weight: 1 }],
      params: dataset.params,
      target: 25,
      samples: 4,
    });
    return <StartRankingTable both={both} firstServe="A" text={text} lowSample onSelectStart={onSelect} selectedStart={both.aFirst[0].ra0} />;
  }

  it('ranks the six starts, says what the estimate rests on and whether the toss changes the choice', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<I18nProvider><Ranking onSelect={onSelect} /></I18nProvider>);
    const rows = Array.from(document.querySelectorAll('.matchup-ranking__table tbody tr'));
    expect(rows.length).toBe(6);
    expect(rows[0].textContent).toContain('Recommended');
    expect(rows[0].getAttribute('aria-current')).toBe('true');
    expect(rows[0].querySelectorAll('td')[1].textContent).toMatch(/^\d+ \(if they start in P[14]\)$/);
    expect(screen.getByRole('columnheader', { name: 'If Beta serves first' })).toBeTruthy();
    expect(screen.getByText('Little data: the estimate is not very safe (based on 4 sets of Beta).')).toBeTruthy();
    expect(screen.getByText(/^The recommended start (does not change|changes) with the toss: /)).toBeTruthy();
    await user.click(within(rows[1] as HTMLElement).getByRole('button'));
    expect(onSelect).toHaveBeenCalledWith(Number(rows[1].getAttribute('data-start')));
    // The whole row is the tap target (a 15 px wide link is not enough for a finger): one call for each tap.
    onSelect.mockClear();
    await user.click(rows[2].querySelectorAll('td')[0]);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(Number(rows[2].getAttribute('data-start')));
    expect(rows[2].className).toContain('matchup-table__row--tap');
  });
});

describe('the start of the other team is not known', () => {
  afterEach(() => cleanup());

  // Another Beta: it receives badly in P1 and very well in P3, and serves best in P5. The best
  // start of Alfa now depends on how Beta starts.
  const uneven: FixtureTeamSpec = { prefix: 'b', bp: [0.4, 0.4, 0.7, 0.4, 0.4, 0.4], cp: [0.3, 0.6, 0.6, 0.6, 0.8, 0.6], names: { S: 'Bianchi' } };
  const unevenB = buildTeamProfile(fixtureRallies(uneven), fixturePlayers(uneven), dataset.params);
  const unknown: MatchupDataset = { ...dataset, profiles: { A: dataset.profiles.A, B: unevenB }, players: { A: dataset.players.A, B: unevenB.players } };
  // Beta starts a little more often in P5 (index 2) than in P1 (index 0): the wheel opens on P5.
  const distribution = [{ rb0: 2 as RotationIndex, weight: 5 }, { rb0: 0 as RotationIndex, weight: 4 }];
  const both = rankStartsBothServeCases({ A: unknown.profiles.A, B: unknown.profiles.B, rbDistribution: distribution, params: unknown.params, target: 25, samples: 9 });
  const recommendedStart = () => Number((document.querySelector('[data-diagnosis-start="recommended"]') as HTMLElement).getAttribute('data-start'));

  function Unknown({ firstServe, onSelectionChange, aStart: start }: { firstServe: 'A' | 'B'; onSelectionChange?: (selection: MatchupSelection) => void; aStart?: RotationIndex }) {
    return (
      <I18nProvider>
        <MatchupPanel
          dataset={unknown}
          firstServe={firstServe}
          target={25}
          aStart={start}
          opponentStartDistribution={distribution}
          expectedRanking={firstServe === 'A' ? both.aFirst : both.bFirst}
          onSelectionChange={onSelectionChange}
        />
      </I18nProvider>
    );
  }

  it('the diagnosis recommends the first start of the ranking on average, and the panel opens on it', () => {
    // The fixture is built so that the two rules disagree: against P5 alone another start is best.
    const single = render(<I18nProvider><MatchupPanel dataset={unknown} firstServe="A" target={25} bStart={2} /></I18nProvider>);
    const againstOne = recommendedStart();
    expect(aStart()).toBe(againstOne);
    expect(document.querySelector('[data-recommendation-average]')).toBeNull();
    single.unmount();
    expect(both.aFirst[0].ra0).not.toBe(againstOne);
    expect(both.aFirst[0].ra0).not.toBe(both.bFirst[0].ra0);

    render(<Unknown firstServe="A" />);
    expect(bStart()).toBe(2);
    expect(recommendedStart()).toBe(both.aFirst[0].ra0);
    expect(aStart()).toBe(both.aFirst[0].ra0);
    // The lineup to write down is the one of the recommended start.
    expect(document.querySelector('.matchup-lineup caption')?.textContent).toContain(`start P${[1, 6, 5, 4, 3, 2][both.aFirst[0].ra0]}`);
    expect(document.querySelector('[data-recommendation-average]')?.textContent)
      .toBe('This advice counts every start Beta usually uses, not only the one shown on the wheel.');
    // The alternative is another start of the same ranking, never the recommended one again.
    const alternative = document.querySelector('[data-diagnosis-start="alternative"]');
    if (alternative) expect(Number(alternative.getAttribute('data-start'))).not.toBe(both.aFirst[0].ra0);
  });

  it('follows the recommended start of the other first serve until the coach picks a start, and says which one was picked', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn<(selection: MatchupSelection) => void>();
    const view = render(<Unknown firstServe="A" onSelectionChange={onSelectionChange} />);
    expect(aStart()).toBe(both.aFirst[0].ra0);
    expect(onSelectionChange).not.toHaveBeenCalled();

    view.rerender(<Unknown firstServe="B" onSelectionChange={onSelectionChange} />);
    expect(aStart()).toBe(both.bFirst[0].ra0);
    // The coach picked nothing: the start shown is only the recommended one.
    expect(onSelectionChange).toHaveBeenCalled();
    for (const [selection] of onSelectionChange.mock.calls) expect(selection.aStartChosen).toBe(false);

    await user.click(screen.getByRole('button', { name: /Turn forward/ }));
    const picked = aStartAfterTurn(both.bFirst[0].ra0, 1);
    expect(aStart()).toBe(picked);
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({ aStart: picked, aStartChosen: true }));

    // A picked start stays, whoever serves first.
    view.rerender(<Unknown firstServe="A" onSelectionChange={onSelectionChange} />);
    expect(aStart()).toBe(picked);
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({ aStart: picked, aStartChosen: true, firstServe: 'A' }));
  });

  it('a start given when the panel opens is a start the coach picked', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn<(selection: MatchupSelection) => void>();
    const view = render(<Unknown firstServe="A" aStart={5} onSelectionChange={onSelectionChange} />);
    view.rerender(<Unknown firstServe="B" aStart={5} onSelectionChange={onSelectionChange} />);
    expect(aStart()).toBe(5);
    await user.selectOptions(document.querySelector('[data-start-select="B"]') as HTMLSelectElement, '1');
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({ aStart: 5, aStartChosen: true, bStart: 1 }));
  });
});

describe('fixes seen in the running app', () => {
  afterEach(() => cleanup());

  it('"Show the start" keeps the keyboard focus: the button is pressed, not disabled', async () => {
    const user = userEvent.setup();
    renderPanel({ aStart: undefined });
    const block = document.querySelector('[data-diagnosis-start="alternative"]') as HTMLElement;
    expect(block).toBeTruthy();
    const start = Number(block.getAttribute('data-start'));
    const button = within(block).getByRole('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-pressed')).toBe('false');
    button.focus();
    await user.keyboard('{Enter}');
    expect(aStart()).toBe(start);
    const pressed = within(document.querySelector('[data-diagnosis-start="alternative"]') as HTMLElement).getByRole('button') as HTMLButtonElement;
    expect(pressed.disabled).toBe(false);
    expect(pressed.getAttribute('aria-pressed')).toBe('true');
    expect(pressed.textContent).toMatch(/^You are looking at /);
    expect(document.activeElement).toBe(pressed);
    // Pressing it again changes nothing.
    await user.keyboard('{Enter}');
    expect(aStart()).toBe(start);
  });

  it('a row of "who serves against whom" shows its phase on the court', async () => {
    const user = userEvent.setup();
    renderPanel();
    const row = document.querySelector('[data-server-table="B"] tbody tr:nth-child(3)') as HTMLElement;
    const phase = Number(row.getAttribute('data-phase-row'));
    expect(phase).not.toBe(phaseIndex());
    await user.click(row.querySelectorAll('td')[0]);
    expect(phaseIndex()).toBe(phase);
    expect(row.getAttribute('aria-current')).toBe('true');
  });
});

describe('first view and detail sections', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  const section = (id: string) => document.querySelector(`[data-section="${id}"]`) as HTMLDetailsElement;
  const header = (id: string) => document.querySelector(`[data-section-header="${id}"]`) as HTMLElement;
  const openSections = () => Array.from(document.querySelectorAll('details[data-section]')).filter((item) => (item as HTMLDetailsElement).open).map((item) => item.getAttribute('data-section'));
  const normalized = (degrees: number) => ((degrees % 360) + 360) % 360;

  it('the first view names the two teams, the set length, the wheel beside the court, the summary and the lineup', () => {
    renderPanel({ aStart: undefined });
    const teams = document.querySelector('[data-matchup-teams]') as HTMLElement;
    expect(teams.textContent).toContain('My team');
    expect(teams.querySelector('[data-team-name="A"]')?.textContent).toBe('Alfa');
    expect(teams.textContent).toContain('Opponent');
    expect(teams.querySelector('[data-team-name="B"]')?.textContent).toBe('Beta');
    expect(teams.textContent).toContain('Played to 25 points');

    // Wheel, court, summary and lineup, in this order, outside every detail section.
    const stage = document.querySelector('.matchup__stage') as HTMLElement;
    expect(Array.from(stage.children).map((child) => child.className.split(' ')[1])).toEqual(['matchup-wheel', 'matchup-court', 'matchup-summary', 'matchup-lineup']);
    expect(stage.querySelector('details[data-section]')).toBeNull();
    expect(stage.querySelector('.matchup-lineup--compact .matchup-lineup__drawing svg')).toBeTruthy();

    // The summary: at most three short lines, the first one with the start and the chance to win the set.
    const lines = Array.from(document.querySelectorAll('[data-matchup-summary] [data-summary-line]')).map((line) => line.textContent ?? '');
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.length).toBeLessThanOrEqual(3);
    expect(lines[0]).toMatch(/^Starting in P[1-6] you win the set about \d+ times out of 100\.$/);
    for (const line of lines) expect(line).not.toMatch(/matchupMsg_|{{|\d\.\d/);
    // The start shown is the recommended one: there is nothing to go back to.
    expect(document.querySelector('[data-summary-recommended]')).toBeNull();
  });

  it('when the starts are worth the same the summary names no suggested start and has no button to show one', async () => {
    const user = userEvent.setup();
    // With this data the two best starts of Alfa are closer than the threshold of the module.
    renderPanel({ aStart: undefined });
    const card = document.querySelector('[data-matchup-summary]') as HTMLElement;
    const keys = () => Array.from(card.querySelectorAll('[data-summary-line]')).map((line) => line.getAttribute('data-summary-line'));
    expect(card.getAttribute('data-summary-equivalent')).toBe('true');
    expect(keys()).toEqual(['matchup.summary.start.equivalent', 'matchup.diagnosis.notSignificant']);
    expect(card.textContent).toContain('The starts are worth the same');
    // Looking at another start: its own number, still no suggested start and no button.
    await user.click(screen.getByRole('button', { name: /Turn forward/ }));
    await user.click(screen.getByRole('button', { name: /Turn forward/ }));
    await user.click(screen.getByRole('button', { name: /Turn forward/ }));
    expect(keys()).toEqual(['matchup.summary.start.equivalent', 'matchup.diagnosis.notSignificant']);
    expect(card.querySelector('[data-summary-line]')?.textContent).toMatch(new RegExp(`^Starting in P${[1, 6, 5, 4, 3, 2][aStart()]} you win the set about \\d+ times out of 100\\.$`));
    expect(card.textContent).not.toMatch(/suggested start/i);
    expect(document.querySelector('[data-summary-recommended]')).toBeNull();
    expect(card.querySelector('button')).toBeNull();
  });

  it('with a clearly better start the summary follows the start the coach looks at and brings back the suggested one', async () => {
    const user = userEvent.setup();
    // On average over the usual starts of Beta, P5 (index 2) is ahead of every other start by far more than the threshold.
    const expectedRanking = ([0, 1, 2, 3, 4, 5] as RotationIndex[]).map((ra0) => ({ ra0, expected: ra0 === 2 ? 0.62 : 0.5 - ra0 / 100 })) as unknown as StartRanking[];
    renderPanel({ aStart: undefined, expectedRanking });
    const card = document.querySelector('[data-matchup-summary]') as HTMLElement;
    expect(aStart()).toBe(2);
    expect(card.getAttribute('data-summary-equivalent')).toBeNull();
    expect(card.querySelector('[data-summary-line]')?.textContent).toBe('Start in P5: counting the usual starts of the opponent, you win the set about 62 times out of 100.');
    expect(card.textContent).not.toContain('worth the same');
    expect(document.querySelector('[data-summary-recommended]')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Turn forward/ }));
    await user.click(screen.getByRole('button', { name: /Turn forward/ }));
    await user.click(screen.getByRole('button', { name: /Turn forward/ }));
    expect(aStart()).not.toBe(2);
    expect(card.querySelector('[data-summary-line]')?.textContent).toMatch(/^You are looking at P[1-6]: counting the usual starts of the opponent, you win the set about \d+ times out of 100\. The suggested start is P5, with about 62\.$/);
    expect(screen.getByRole('button', { name: 'Show the suggested start (P5)' })).toBeTruthy();
    await user.click(document.querySelector('[data-summary-recommended]') as HTMLElement);
    expect(aStart()).toBe(2);
    expect(phaseIndex()).toBe(0);
    expect(document.querySelector('[data-summary-recommended]')).toBeNull();
  });

  it('everything else is a detail section, closed at first, with one line that says what is inside', () => {
    renderPanel();
    const ids = Array.from(document.querySelectorAll('details[data-section]')).map((item) => item.getAttribute('data-section'));
    expect(ids).toEqual(['diagnosis', 'encounters', 'criteria', 'servers', 'data']);
    expect(openSections()).toEqual([]);
    const summaryOf = (id: string) => section(id).querySelector('[data-section-summary]')?.textContent ?? '';
    expect(summaryOf('diagnosis')).toMatch(/^Strong points: us \d+, them \d+\. Weak points: us \d+, them \d+\.$/);
    expect(summaryOf('encounters')).toMatch(/^Meetings to watch: \d+\.$/);
    expect(summaryOf('criteria')).toBe('No criterion ticked. Active requests: 0. Suggested: 1.');
    expect(summaryOf('servers')).toMatch(/^Alfa serves first with #\d+.*, from rotation P1\.$/);
    expect(summaryOf('data')).toMatch(/^Alfa: \d+ rallies\. Beta: \d+ rallies\.$/);
    // Each block is in its section: the suggested requests are beside the criteria and their parameters.
    expect(section('diagnosis').querySelector('[data-diagnosis-team="A"]')).toBeTruthy();
    expect(section('criteria').querySelector('[data-proposal]')).toBeTruthy();
    expect(section('criteria').querySelector('[data-start-criteria]')).toBeTruthy();
    expect(section('requests')).toBeNull();
    expect(section('servers').querySelector('[data-server-table="A"]')).toBeTruthy();
    expect(section('encounters').querySelector('.matchup-encounters')).toBeTruthy();
    expect(section('diagnosis').querySelector('[data-proposal]')).toBeNull();
  });

  it('the line of the requests counts the accepted ones and the suggestions still to answer', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(within(document.querySelector('[data-proposal="avoid-server-bS"]') as HTMLElement).getByRole('button', { name: 'Accept' }));
    expect(section('criteria').querySelector('[data-section-summary]')?.textContent).toBe('Criteria ticked: 1. Active requests: 1. Suggested: 0.');
  });

  it('a section opens from its header, and the open ones are remembered for the screen', async () => {
    const user = userEvent.setup();
    const key = matchupSectionsStorageKey('test');
    const first = renderPanel({ sectionsScreen: 'test' });
    await user.click(header('criteria'));
    expect(openSections()).toEqual(['criteria']);
    // The header is a native summary: it takes the focus, and Enter or Space press it as a click does.
    header('servers').focus();
    expect(document.activeElement).toBe(header('servers'));
    expect(header('servers').tagName).toBe('SUMMARY');
    fireEvent.click(header('servers'));
    expect(openSections()).toEqual(['criteria', 'servers']);
    expect(JSON.parse(window.localStorage.getItem(key) ?? '[]')).toEqual(['criteria', 'servers']);
    await user.click(header('criteria'));
    expect(openSections()).toEqual(['servers']);
    first.unmount();

    // The next visit of the same screen finds the section open; another screen does not.
    const again = renderPanel({ sectionsScreen: 'test' });
    expect(openSections()).toEqual(['servers']);
    again.unmount();
    const other = renderPanel({ sectionsScreen: 'other' });
    expect(openSections()).toEqual([]);
    other.unmount();

    // A broken value in the storage is read as "nothing open", and no screen name means nothing is written.
    window.localStorage.setItem(key, '{not json');
    const broken = renderPanel({ sectionsScreen: 'test' });
    expect(openSections()).toEqual([]);
    broken.unmount();
    window.localStorage.clear();
    renderPanel();
    await user.click(header('data'));
    expect(openSections()).toEqual(['data']);
    expect(Object.keys(window.localStorage).filter((name) => name.includes('matchup.sections'))).toEqual([]);
  });

  it('takes the sections of the screen that owns it, before or after its own, and what the screen puts above the wheel', () => {
    renderPanel({
      beforeStage: <p data-test-strip="true">Plan of the screen</p>,
      extraSections: [
        { id: 'after', title: 'Later', summary: 'One line', content: <p>After</p> },
        null,
        { id: 'before', first: true, title: 'Sooner', content: <p>Before</p>, attrs: { 'data-own-mark': 'yes' } },
      ],
    });
    const ids = Array.from(document.querySelectorAll('details[data-section]')).map((item) => item.getAttribute('data-section'));
    expect(ids).toEqual(['before', 'diagnosis', 'encounters', 'criteria', 'servers', 'data', 'after']);
    expect(section('before').getAttribute('data-own-mark')).toBe('yes');
    expect(section('after').querySelector('[data-section-summary]')?.textContent).toBe('One line');
    const strip = document.querySelector('[data-test-strip]') as HTMLElement;
    const stage = document.querySelector('.matchup__stage') as HTMLElement;
    expect(strip.compareDocumentPosition(stage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the switch on the wheel card changes who serves first and turns the inner hexagon half a slice', async () => {
    const user = userEvent.setup();
    const changes: string[] = [];
    function Switched() {
      const [firstServe, setFirstServe] = useState<'A' | 'B'>('A');
      return (
        <I18nProvider>
          <MatchupPanel dataset={dataset} firstServe={firstServe} target={25} aStart={0} bStart={0} onFirstServeChange={(next) => { changes.push(next); setFirstServe(next); }} />
        </I18nProvider>
      );
    }
    render(<Switched />);
    const ring = () => Number((document.querySelector('.matchup-wheel__drawing g[data-ring="A"]') as Element).getAttribute('data-rotation'));
    const outer = () => document.querySelector('.matchup-wheel__drawing path[data-slice="B:0"]')?.getAttribute('d');
    // One control only, on the wheel card.
    const groups = screen.getAllByRole('group', { name: 'First serve' });
    expect(groups).toHaveLength(1);
    expect(groups[0].closest('.matchup-wheel')).toBeTruthy();
    const serve = within(groups[0]).getByRole('button', { name: 'Serve' });
    const receive = within(groups[0]).getByRole('button', { name: 'Receive' });
    expect(serve.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-first-serve-caption]')?.textContent).toBe('We start serving: Alfa serves first.');
    expect(normalized(ring())).toBe(normalized(wheelAlignedDegrees(0, 0, true)));
    const outerBefore = outer();

    await user.click(receive);
    expect(changes).toEqual(['B']);
    expect(panel().getAttribute('data-first-serve')).toBe('B');
    expect(receive.getAttribute('aria-pressed')).toBe('true');
    expect(serve.getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector('[data-first-serve-caption]')?.textContent).toBe('We start receiving: Beta serves first.');
    // The inner hexagon settles half a slice the other way; the outer one does not move.
    await waitFor(() => expect(normalized(ring())).toBe(normalized(wheelAlignedDegrees(0, 0, false))), { timeout: 3000 });
    expect(normalized(wheelAlignedDegrees(0, 0, false))).not.toBe(normalized(wheelAlignedDegrees(0, 0, true)));
    expect(outer()).toBe(outerBefore);
    // Pressing the chosen side again asks for nothing.
    await user.click(receive);
    expect(changes).toEqual(['B']);
  });

  it('the short lineup keeps its table under the drawing: it opens on request', async () => {
    const user = userEvent.setup();
    renderPanel();
    const details = document.querySelector('.matchup-lineup--compact details[data-lineup-details]') as HTMLDetailsElement;
    expect(details).toBeTruthy();
    expect(details.open).toBe(false);
    // The table is on the screen for everybody (not only for screen readers), with the full names and the roles.
    const table = details.querySelector('table.matchup-lineup__table') as HTMLElement;
    expect(table.closest('.visually-hidden')).toBeNull();
    expect(table.querySelectorAll('tbody tr')).toHaveLength(6);
    expect(table.textContent).toContain('Rossi');
    expect(details.textContent).toMatch(/Lineup seen in/);
    const summary = details.querySelector('summary') as HTMLElement;
    expect(summary.textContent).toMatch(/Alfa.*P1/);
    await user.click(summary);
    expect(details.open).toBe(true);
  });

  it('on paper every detail section and the table of the lineup are open, and that is not remembered', async () => {
    const user = userEvent.setup();
    const key = matchupSectionsStorageKey('print');
    renderPanel({ sectionsScreen: 'print' });
    await user.click(header('servers'));
    const all = Array.from(document.querySelectorAll('details[data-section]')).map((item) => item.getAttribute('data-section'));
    expect(all.length).toBeGreaterThan(3);
    const lineup = document.querySelector('details[data-lineup-details]') as HTMLDetailsElement;

    fireEvent(window, new Event('beforeprint'));
    // Open at once: the browser takes the picture of the page right after this event.
    expect(openSections()).toEqual(all);
    expect(lineup.open).toBe(true);
    // The browser tells the page that the sections were opened: that is not a choice of the user.
    for (const item of Array.from(document.querySelectorAll('details'))) fireEvent(item, new Event('toggle'));
    expect(JSON.parse(window.localStorage.getItem(key) ?? '[]')).toEqual(['servers']);

    fireEvent(window, new Event('afterprint'));
    await waitFor(() => expect(openSections()).toEqual(['servers']));
    expect(lineup.open).toBe(false);
    expect(JSON.parse(window.localStorage.getItem(key) ?? '[]')).toEqual(['servers']);
  });

  it('with a fixed first serve the switch only shows it', () => {
    renderPanel({ firstServe: 'B' });
    const group = screen.getByRole('group', { name: 'First serve' });
    expect(group.getAttribute('data-read-only')).toBe('true');
    expect(group.getAttribute('data-first-serve-choice')).toBe('B');
    const buttons = within(group).getAllByRole('button') as HTMLButtonElement[];
    expect(buttons.map((button) => button.disabled)).toEqual([true, true]);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    expect(group.textContent).toContain('We start receiving: Beta serves first.');
  });

  it('with no usable data the header still says who is who and what is missing', () => {
    const empty = { ...dataset, sample: { ...dataset.sample, B: { matches: 0, sets: 0, rallies: 0, matchesWithoutData: 2 } } };
    render(<I18nProvider><MatchupPanel dataset={empty} firstServe="A" target={25} extraSections={[{ id: 'own', title: 'Own', content: <p>Own</p> }]} /></I18nProvider>);
    expect(document.querySelector('[data-team-name="B"]')?.textContent).toBe('Beta');
    expect(document.querySelector('.matchup__stage')).toBeNull();
    expect(Array.from(document.querySelectorAll('details[data-section]')).map((item) => item.getAttribute('data-section'))).toEqual(['own']);
  });

  it('speaks Italian in plain words', async () => {
    window.localStorage.setItem('openvolleyscout.locale', 'it');
    renderPanel({ aStart: undefined });
    expect((await screen.findByRole('button', { name: 'Servizio' })).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-first-serve-caption]')?.textContent).toBe('Cominciamo al servizio: batte per prima Alfa.');
    expect(screen.getByRole('heading', { name: 'Perché questa partenza' })).toBeTruthy();
    expect(document.querySelector('[data-summary-line]')?.textContent).toMatch(/vinci il set circa \d+ volte su 100\.$/);
    expect(document.querySelector('[data-section="criteria"] [data-section-summary]')?.textContent).toBe('Nessun criterio spuntato. Richieste attive: 0. Suggerite: 1.');
    const text = panel().textContent ?? '';
    expect(text).not.toMatch(/matchup[A-Z]\w+|matchupMsg_|{{/);
    expect(text).not.toContain(String.fromCharCode(0x2014));
  });
});
