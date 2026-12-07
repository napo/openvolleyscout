// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@src/i18n';
import { rankStartsBothServeCases } from '../model/constraints';
import type { MatchupDataset } from '../model/dataset';
import { buildTeamProfile } from '../model/profile';
import { fixtureParams, fixturePlayers, fixtureRallies, type FixtureTeamSpec } from '../model/svg/svg-fixtures';
import { aStartAfterTurn } from '../model/svg';
import type { RotationIndex, TeamRally } from '../model/types';
import { MatchupPanel, type MatchupPanelProps, type MatchupSelection } from './MatchupPanel';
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
    expect(summary).toMatch(/Phase shown: P1 Alfa serves - P1 Beta receives\. Value \d+\.\d - (Positive|Even|Negative)\./);
    // No text is left untranslated and no technical abbreviation reaches the coach.
    const text = panel().textContent ?? '';
    expect(text).not.toMatch(/matchup[A-Z]\w+|matchupMsg_|{{/);
  });

  it('shows the success value with one decimal, what it counts and how safe it is', () => {
    renderPanel();
    const indicator = document.querySelector('[data-indicator]') as HTMLElement;
    const value = indicator.querySelector('strong')?.textContent ?? '';
    expect(value).toMatch(/^\d+\.\d$/);
    expect(indicator.textContent).toContain(`Out of 100 rallies of this phase, Alfa wins about ${Math.round(Number(value))}.`);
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

  it('moves through the 12 phases with the arrows, the keyboard and the numbered steps', async () => {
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
    await user.click(within(screen.getByRole('list', { name: 'The phases of the set' })).getByRole('button', { name: /^5\. / }));
    expect(phaseIndex()).toBe(4);
    expect(screen.getByText('Phase 5 of 12')).toBeTruthy();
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
    pointer(slice('A:0'), 'pointerdown', 1, 0, -100);
    pointer(drawing, 'pointermove', 1, 87, -50);
    expect(drawing.className).toContain('is-dragging');
    // While it turns, the drawing follows the finger: the inner ring carries the angle of the drag.
    expect(Number(drawing.querySelector('g[data-ring="A"]')?.getAttribute('data-rotation'))).toBeCloseTo(60, 0);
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

  it('adds, changes and removes a request, and shows it in the table of the six starts', async () => {
    const user = userEvent.setup();
    renderPanel();
    expect(screen.getByText('No request. Add one, or accept a suggestion of the diagnosis.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add a request' }));
    const form = screen.getByRole('form', { name: 'New request' });
    await user.selectOptions(within(form).getByLabelText('What do you want?'), 'attacker');
    await user.selectOptions(within(form).getByLabelText('Who attacks for Alfa'), 'aOPP');
    await user.selectOptions(within(form).getByLabelText('Who blocks for Beta'), 'bS');
    await user.selectOptions(within(form).getByLabelText('How much it matters'), '1');
    await user.click(within(form).getByRole('button', { name: 'Save the request' }));
    expect(requests()).toEqual(['request-1']);
    const item = document.querySelector('[data-request-id="request-1"]') as HTMLElement;
    expect(item.textContent).toContain('#9 Rossi attacks in front of #1 Bianchi');
    expect(item.textContent).toContain('Matters a lot');
    expect(item.querySelector('[data-request-measure]')?.textContent).toMatch(/^Starting in P1 it (happens in about \d+ rall(y|ies) of the set|never happens)\.$/);
    const table = document.querySelector('[data-starts-table]') as HTMLElement;
    expect(within(table).getByRole('columnheader', { name: 'Request 1' })).toBeTruthy();
    expect(table.querySelectorAll('tbody tr').length).toBe(6);

    await user.click(screen.getByRole('button', { name: 'Change request 1' }));
    const edit = screen.getByRole('form', { name: 'Change the request' });
    await user.selectOptions(within(edit).getByLabelText('What do you want?'), 'seekServer');
    await user.click(within(edit).getByRole('button', { name: 'Save the request' }));
    expect(requests()).toEqual(['request-1']);
    expect(document.querySelector('[data-request-id="request-1"]')?.textContent).toContain('Your best server against their 2 rotations that receive worst');

    await user.click(screen.getByRole('button', { name: 'Remove request 1' }));
    expect(requests()).toEqual([]);
    expect(within(table).queryByRole('columnheader', { name: 'Request 1' })).toBeNull();
  });

  it('a row of the table of the six starts selects that start', async () => {
    const user = userEvent.setup();
    renderPanel();
    const table = document.querySelector('[data-starts-table]') as HTMLElement;
    expect(table.querySelector('tr[aria-current="true"]')?.getAttribute('data-start')).toBe('0');
    await user.click(within(table.querySelector('tr[data-start="4"]') as HTMLElement).getByRole('button', { name: 'P3' }));
    expect(aStart()).toBe(4);
    expect(table.querySelector('tr[aria-current="true"]')?.getAttribute('data-start')).toBe('4');
    // Sets won out of 100 are whole numbers, and exactly one start (or a tie) is "The best".
    const cells = Array.from(table.querySelectorAll('tbody tr')).map((row) => row.querySelectorAll('td')[0].textContent ?? '');
    expect(cells.every((cell) => /^\d+$/.test(cell))).toBe(true);
    expect(within(table).getAllByText('The best').length).toBeGreaterThan(0);
  });

  it('accepts, changes and drops the suggested requests', async () => {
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
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({
      aStart: 0, bStart: 0, firstServe: 'A', target: 25,
      constraints: [expect.objectContaining({ id: 'avoid-server-bS', kind: 'avoidServer', theirServerKey: 'bS' })],
    }));

    // Removing the request makes the suggestion available again; then it is dropped and brought back.
    await user.click(screen.getByRole('button', { name: 'Remove request 1' }));
    expect(requests()).toEqual([]);
    await user.click(within(document.querySelector('[data-proposal="avoid-server-bS"]') as HTMLElement).getByRole('button', { name: 'Drop' }));
    expect(document.querySelector('[data-proposal="avoid-server-bS"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show the dropped suggestions again (1)' }));

    // "Change" opens the form on the suggestion; saving it keeps its identity.
    await user.click(within(document.querySelector('[data-proposal="avoid-server-bS"]') as HTMLElement).getByRole('button', { name: 'Change' }));
    const form = await screen.findByRole('form', { name: 'Change the request' });
    expect((within(form).getByLabelText('Who serves for Beta') as HTMLSelectElement).value).toBe('bS');
    await user.click(within(form).getByLabelText('The ones that receive worst'));
    await user.selectOptions(within(form).getByLabelText('How many rotations to protect'), '1');
    await user.click(within(form).getByRole('button', { name: 'Save the request' }));
    expect(requests()).toEqual(['avoid-server-bS']);
    expect(document.querySelector('[data-request-id="avoid-server-bS"]')?.textContent).toContain('must not serve against your rotation that receives worst');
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
    expect(within(screen.getByRole('group', { name: 'First serve' })).getByRole('button', { name: 'Beta' }).getAttribute('aria-pressed')).toBe('true');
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

  it('a request opened and switched to another kind can be saved with what the form shows', async () => {
    const user = userEvent.setup();
    renderPanel();
    // The suggestion is "keep their serve away": it has no athlete of the attack kinds.
    await user.click(within(document.querySelector('[data-proposal="avoid-server-bS"]') as HTMLElement).getByRole('button', { name: 'Change' }));
    const form = await screen.findByRole('form', { name: 'Change the request' });
    await user.selectOptions(within(form).getByLabelText('What do you want?'), 'attacker');
    const mine = within(form).getByLabelText('Who attacks for Alfa') as HTMLSelectElement;
    const theirs = within(form).getByLabelText('Who blocks for Beta') as HTMLSelectElement;
    expect(mine.value).toBe(mine.options[0].value);
    expect(theirs.value).toBe(theirs.options[0].value);
    expect(within(form).queryByText('Complete the request to save it.')).toBeNull();
    const save = within(form).getByRole('button', { name: 'Save the request' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await user.click(save);
    expect(requests()).toEqual(['avoid-server-bS']);
    expect(document.querySelector('[data-request-id="avoid-server-bS"]')?.textContent).toContain('attacks in front of');

    // And back: an attack request switched to "keep their serve away" takes the first server shown.
    await user.click(screen.getByRole('button', { name: 'Change request 1' }));
    const again = screen.getByRole('form', { name: 'Change the request' });
    await user.selectOptions(within(again).getByLabelText('What do you want?'), 'avoidServer');
    const server = within(again).getByLabelText('Who serves for Beta') as HTMLSelectElement;
    expect(server.value).toBe(server.options[0].value);
    expect((within(again).getByRole('button', { name: 'Save the request' }) as HTMLButtonElement).disabled).toBe(false);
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
