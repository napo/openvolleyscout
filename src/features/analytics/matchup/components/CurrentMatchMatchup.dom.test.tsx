// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { MatchProject } from '@src/domain/match/types';
import { I18nProvider } from '@src/i18n';
import { createDefaultScoutingMatchConfig } from '@src/domain/scouting';
import { loadProject, STUTTGART_FILE, variantOf, withCompletedSets } from '../model/history-test-utils';
import { CurrentMatchMatchup } from './CurrentMatchMatchup';
import { SetStartsMemory } from './SetStartsMemory';

// Stuttgart (home) - Schwerin (away): 25-21, 22-25, 22-25, 25-21, 12-15.
const full = loadProject(STUTTGART_FILE);
const afterThree = withCompletedSets(full, 3);
const afterFour = withCompletedSets(full, 4);
const noSet = withCompletedSets(full, 0);
const homeName = full.homeSelection.teamName || full.homeTeam.name;
const awayName = full.awaySelection.teamName || full.awayTeam.name;

const EM_DASH = String.fromCharCode(0x2014);
const one = (selector: string, root: ParentNode = document): HTMLElement => root.querySelector(selector) as HTMLElement;
const all = (selector: string, root: ParentNode = document): HTMLElement[] => Array.from(root.querySelectorAll(selector));
const chip = (group: HTMLElement, name: string): HTMLElement => within(group).getByRole('button', { name });
/** The switch on the wheel card: "Serve" = the team of the user (A) serves first, "Receive" = the other team does. */
const serveOption = (group: HTMLElement, team: 'A' | 'B'): HTMLElement => chip(group, team === 'A' ? 'Serve' : 'Receive');

async function showTab(project: MatchProject, ready = '[data-matchup-basis]') {
  render(<I18nProvider><CurrentMatchMatchup project={project} /></I18nProvider>);
  await waitFor(() => expect(one(ready)).toBeTruthy(), { timeout: 20000 });
  return one('[data-current-matchup]');
}

async function inItalian(run: () => Promise<void>) {
  window.localStorage.setItem('openvolleyscout.locale', 'it');
  try {
    await run();
  } finally {
    window.localStorage.removeItem('openvolleyscout.locale');
  }
}

describe('CurrentMatchMatchup: the Matchup tab of one match', () => {
  afterEach(() => cleanup());

  it('reads the completed sets only and prepares the next set', async () => {
    const tab = await showTab(afterThree);
    // The team of the user is the home team until the user says otherwise.
    expect(tab.getAttribute('data-side')).toBe('home');
    expect(one('[data-message-key="matchup.history.basis"]').textContent).toContain('sets: 3');
    // Sets 4 and 5 were started and not finished: they are left out, and the tab says so.
    expect(all('[data-set-in-progress]').map((item) => item.getAttribute('data-set-in-progress'))).toEqual(['4', '5']);
    expect(one('[data-set-in-progress="4"]').textContent).toBe('Set 4 is still being played: it is not counted.');

    const next = one('[data-next-set]');
    expect(next.getAttribute('data-next-set')).toBe('4');
    expect(next.getAttribute('data-tie-break')).toBe('false');
    // The rule answers: the first serve is decided and explained in words.
    expect(['A', 'B']).toContain(one('[data-first-serve-choice]').getAttribute('data-first-serve-choice'));
    expect(one('[data-message-key="matchup.nextSet.firstServe.byRule"]', next).textContent).toMatch(/^.*Set 4: .+ serves first, because .+ served first in set 3\.$/);
    // Schwerin changed its start between set 1 and set 2: the tab warns not to count on a repeat.
    expect(one('[data-message-key="matchup.nextSet.opponent.changed"]', next).textContent).toContain(awayName);
    // Six possible starts of the other team, one marked as the start of the last set.
    const rows = all('[data-sensitivity] tbody tr');
    expect(rows.length).toBe(6);
    expect(rows.filter((row) => row.classList.contains('is-selected')).length).toBe(1);

    // The last set played with its five other starts, the rotations, the look back and the shared panel.
    expect(one('[data-reference="ok"] [data-message-key="matchup.history.reference.played"]').textContent).toContain('In set 3');
    expect(all('[data-variation]').length).toBe(5);
    expect(one('[data-review]')).toBeTruthy();
    expect(all('[data-set-starts] tr[data-set-number]').length).toBe(3);
    expect(all('[data-set-starts] tr[data-set-idea]').length).toBe(3);
    expect(one('[data-matchup-panel]')).toBeTruthy();
    // The card and the panel under it are computed for the same first serve and the same set length.
    expect(one('[data-matchup-panel]').getAttribute('data-target')).toBe(next.getAttribute('data-set-target'));
    expect(one('[data-matchup-panel]').getAttribute('data-first-serve')).toBe(one('[data-first-serve-choice]').getAttribute('data-first-serve-choice'));
    expect(all('.matchup-wheel__drawing path[data-slice]').length).toBe(24);
    expect(tab.textContent).not.toContain(EM_DASH);
    expect(tab.textContent).not.toMatch(/{{|matchupMsg_|matchupNow/);
  }, 60000);

  it('tells the five points in a row on one serve and proposes a request from them', async () => {
    await showTab(afterThree);
    // Set 2: Stuttgart stuck in P2 from 5-5 to 5-10.
    // The runs have their own list with its own title, apart from the sentences of the rotations.
    const runsBlock = one('[data-streaks] [data-runs="against"]');
    expect(within(runsBlock).getByRole('heading', { name: 'Points in a row on their serve' })).toBeTruthy();
    const runs = all('[data-message-key="matchup.streak.run"]', runsBlock).map((item) => item.textContent ?? '');
    expect(runs.some((sentence) => /Set 2: stuck in P2 on the serve of #1\b.*: 5 points in a row \(from 5-5 to 5-10\)\./.test(sentence))).toBe(true);
    expect(all('[data-review] [data-message-key^="matchup.streak."]')).toEqual([]);
    expect(one('[data-section="streaks"] [data-section-summary]').textContent).toMatch(/^Runs against you: \d+\. Runs you made: \d+\. The longest: \d+ points in a row\.$/);
    expect(all('[data-review-badly] [data-message-key^="matchup.retro.rotation."]').every((item) => item.closest('[data-runs]') === null)).toBe(true);
    // The request is accepted or dropped here; an accepted one is changed under its criterion.
    const proposal = one('[data-proposal^="avoid-server-"]');
    expect(proposal).toBeTruthy();
    expect(within(proposal).getAllByRole('button').length).toBe(2);
    // A request that covers more rotations than the run gives every reason, not only the sentence of the run.
    const reasons = all('[data-proposal-reason]', proposal).map((item) => item.getAttribute('data-proposal-reason'));
    expect(reasons[0]).toBe('matchup.streak.proposal.avoidServer');
    const what = one('.matchup-diagnosis__proposal-what', proposal).textContent ?? '';
    if ((what.match(/P[1-6]/g) ?? []).length > 1) expect(reasons).toEqual(['matchup.streak.proposal.avoidServer', 'matchup.diagnosis.proposal.avoidServer']);
  }, 60000);

  it('one won point is written in the singular', async () => {
    await showTab(afterThree);
    const sentences = all('[data-review] [data-message-key^="matchup.retro.rotation."]').map((item) => item.textContent ?? '');
    expect(sentences.length).toBeGreaterThan(0);
    expect(sentences.join(' ')).not.toMatch(/\b1 points\b/);
    // Stuttgart in P5 on its own serve: 1 point in 9 rallies.
    expect(sentences.some((sentence) => /In P5, when you serve, you won 1 point in 9 rallies: fewer than your usual/.test(sentence))).toBe(true);
  }, 60000);

  it('keeps the accepted requests and the picked start when the first serve changes', async () => {
    await showTab(afterThree);
    const proposal = () => one('[data-proposal^="avoid-server-"]');
    fireEvent.click(within(proposal()).getByRole('button', { name: 'Accept' }));
    expect(proposal().getAttribute('data-proposal-status')).toBe('accepted');
    const select = () => one('[data-start-select="A"]') as HTMLSelectElement;
    const picked = select().value === '4' ? '3' : '4';
    fireEvent.change(select(), { target: { value: picked } });
    expect(one('[data-matchup-panel]').getAttribute('data-a-start')).toBe(picked);

    const group = () => one('[data-first-serve-choice]');
    const byRule = group().getAttribute('data-first-serve-choice') as 'A' | 'B';
    fireEvent.click(serveOption(group(), byRule === 'A' ? 'B' : 'A'));
    // The panel follows the new first serve without starting again.
    expect(one('[data-matchup-panel]').getAttribute('data-first-serve')).toBe(byRule === 'A' ? 'B' : 'A');
    expect(proposal().getAttribute('data-proposal-status')).toBe('accepted');
    expect(one('[data-matchup-panel]').getAttribute('data-a-start')).toBe(picked);
    fireEvent.click(one('[data-back-to-rule]'));
    expect(one('[data-matchup-panel]').getAttribute('data-first-serve')).toBe(byRule);
    expect(proposal().getAttribute('data-proposal-status')).toBe('accepted');
    expect(one('[data-matchup-panel]').getAttribute('data-a-start')).toBe(picked);
  }, 60000);

  it('a first serve chosen for one set is not carried to the following set', async () => {
    const twoSets = withCompletedSets(full, 2);
    const view = render(<I18nProvider><CurrentMatchMatchup project={twoSets} /></I18nProvider>);
    await waitFor(() => expect(one('[data-next-set="3"]')).toBeTruthy(), { timeout: 20000 });
    const group = () => one('[data-first-serve-choice]');
    const ruleOfSet3 = group().getAttribute('data-first-serve-choice') as 'A' | 'B';
    fireEvent.click(serveOption(group(), ruleOfSet3 === 'A' ? 'B' : 'A'));
    expect(one('[data-message-key="matchup.nextSet.firstServe.chosen"]')).toBeTruthy();

    // Set 3 is completed while the tab is open: the rule of set 4 decides again.
    view.rerender(<I18nProvider><CurrentMatchMatchup project={afterThree} /></I18nProvider>);
    await waitFor(() => expect(one('[data-next-set="4"]')).toBeTruthy(), { timeout: 20000 });
    expect(one('[data-message-key="matchup.nextSet.firstServe.chosen"]')).toBeNull();
    expect(one('[data-message-key="matchup.nextSet.firstServe.byRule"]')).toBeTruthy();
    expect(one('[data-back-to-rule]')).toBeNull();
  }, 60000);

  it('plays the next set to the length of the match format, in the card and in the panel', async () => {
    const youth = variantOf(afterThree, (clone) => {
      clone.scoutingConfig = { ...(clone.scoutingConfig ?? createDefaultScoutingMatchConfig(clone.metadata.format)), setTargetPoints: 21 };
    });
    await showTab(youth);
    expect(one('[data-next-set]').getAttribute('data-set-target')).toBe('21');
    expect(one('[data-matchup-panel]').getAttribute('data-target')).toBe('21');
  }, 60000);

  it('on thin data the last set played and the look back say the same thing', async () => {
    await showTab(withCompletedSets(full, 1));
    expect(all('[data-variation]').map((item) => item.getAttribute('data-variation-verdict'))).toEqual(['same', 'same', 'same', 'same', 'same']);
    expect(one('[data-reference] [data-message-key="matchup.history.lowData"]')).toBeTruthy();
    expect(one('[data-set-starts] tr[data-set-number="1"]').getAttribute('data-set-verdict')).toBe('equivalent');
    expect(one('[data-next-set] [data-message-key="matchup.nextSet.noClearBest"]').textContent).toMatch(/Little data \(\d+ rallies\): for now the starts are worth the same\./);
    expect(one('[data-next-set] [data-message-key="matchup.nextSet.best"]')).toBeNull();
    expect(one('[data-next-set] [data-message-key="matchup.nextSet.ifOpponentStarts.changes"]')).toBeNull();
    expect(all('[data-sensitivity] tr[data-changes-best="true"]').length).toBe(0);
  }, 60000);

  it('lets the user go against the rule and come back to it', async () => {
    await showTab(afterThree);
    const group = () => one('[data-first-serve-choice]');
    const byRule = group().getAttribute('data-first-serve-choice') as 'A' | 'B';
    expect(one('[data-back-to-rule]')).toBeNull();
    fireEvent.click(serveOption(group(), byRule === 'A' ? 'B' : 'A'));
    expect(group().getAttribute('data-first-serve-choice')).toBe(byRule === 'A' ? 'B' : 'A');
    expect(one('[data-message-key="matchup.nextSet.firstServe.chosen"]')).toBeTruthy();
    fireEvent.click(one('[data-back-to-rule]'));
    expect(group().getAttribute('data-first-serve-choice')).toBe(byRule);
    expect(one('[data-message-key="matchup.nextSet.firstServe.byRule"]')).toBeTruthy();
  }, 60000);

  it('asks who serves first in the deciding set and shows both answers until then', async () => {
    await showTab(afterFour);
    const next = one('[data-next-set]');
    expect(next.getAttribute('data-next-set')).toBe('5');
    expect(next.getAttribute('data-tie-break')).toBe('true');
    const group = one('[data-first-serve-choice]');
    expect(group.getAttribute('data-first-serve-choice')).toBe('none');
    expect(within(group).getAllByRole('button').map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'false']);
    expect(one('[data-message-key="matchup.nextSet.firstServe.tieBreak"]').textContent).toContain('Choose who serves first');
    expect(all('[data-first-serve-case]').map((item) => item.getAttribute('data-first-serve-case'))).toEqual(['A', 'B']);
    expect(one('[data-choose-first-serve]')).toBeTruthy();
    expect(one('[data-matchup-panel]')).toBeNull();

    fireEvent.click(serveOption(group, 'A'));
    expect(one('[data-first-serve-choice]').getAttribute('data-first-serve-choice')).toBe('A');
    expect(all('[data-first-serve-case]').length).toBe(0);
    expect(one('[data-choose-first-serve]')).toBeNull();
    expect(one('[data-matchup-panel]')).toBeTruthy();
  }, 60000);

  it('keeps the plan of the next set in a strip above the wheel and everything else in closed sections', async () => {
    window.localStorage.removeItem('openvolleyscout.matchup.sections.analysis');
    const tab = await showTab(afterThree);
    const strip = one('[data-plan-strip]');
    expect(strip.getAttribute('data-plan-strip')).toBe('4');
    expect(strip.textContent).toContain('Next set: set 4');
    // Who serves first, the guess about the start of the other team, the warning that it already changed.
    expect(all('[data-plan-line]', strip).map((line) => line.getAttribute('data-plan-line')))
      .toEqual(['matchup.nextSet.firstServe.byRule', 'matchup.nextSet.opponent.repeat', 'matchup.nextSet.opponent.changed']);
    const stage = one('.matchup__stage');
    expect(strip.compareDocumentPosition(stage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The switch of the wheel card is the only control of the first serve.
    expect(all('[data-first-serve-choice]').length).toBe(1);
    expect(one('[data-first-serve-choice]').closest('.matchup-wheel')).toBeTruthy();
    expect(one('[data-matchup-summary] [data-summary-line]').textContent).toMatch(/you win the set about \d+ times out of 100/);

    const sections = all('details[data-section]') as HTMLDetailsElement[];
    expect(sections.map((item) => item.getAttribute('data-section')))
      .toEqual(['next-set', 'diagnosis', 'encounters', 'criteria', 'servers', 'data', 'last-set', 'review', 'set-starts', 'streaks']);
    expect(sections.every((item) => !item.open)).toBe(true);
    const line = (id: string) => one(`[data-section="${id}"] [data-section-summary]`).textContent ?? '';
    expect(line('next-set')).toMatch(/your best start is P[1-6]|for now the starts are worth the same/);
    expect(line('last-set')).toMatch(/^Set 3: played in P[1-6](, maybe better P[1-6]\.|\. )/);
    expect(line('review')).toMatch(/^(Went well in P[1-6]|Went badly in P[1-6]|No rotation stands out)/);
    expect(line('set-starts')).toMatch(/^Finished sets: 3\. /);
    for (const item of sections) expect(line(item.getAttribute('data-section') as string).length).toBeGreaterThan(10);

    // An opened section is still open at the next visit of the tab.
    fireEvent.click(one('[data-section-header="review"]'));
    expect((one('[data-section="review"]') as HTMLDetailsElement).open).toBe(true);
    cleanup();
    await showTab(afterThree);
    expect((all('details[data-section]') as HTMLDetailsElement[]).filter((item) => item.open).map((item) => item.getAttribute('data-section'))).toEqual(['review']);
    window.localStorage.removeItem('openvolleyscout.matchup.sections.analysis');
    expect(tab).toBeTruthy();
  }, 60000);

  it('explains in plain words that a finished set is needed', async () => {
    const tab = await showTab(noSet);
    expect(one('[data-matchup-no-sets]').textContent).toBe('At least one finished set is needed: the analysis starts after the first set.');
    expect(one('[data-next-set]')).toBeNull();
    expect(one('[data-matchup-panel]')).toBeNull();
    expect(one('[data-set-starts]')).toBeNull();
    expect(tab.textContent).toContain('Set 1 is still being played');
  }, 60000);

  it('says that one set is only a first hint', async () => {
    await showTab(withCompletedSets(full, 1));
    expect(one('[data-one-set]').textContent).toBe('Only one set is finished: take these numbers as a first hint.');
    expect(one('[data-next-set]').getAttribute('data-next-set')).toBe('2');
    expect(one('[data-message-key="matchup.nextSet.opponent.repeat"]')).toBeTruthy();
  }, 60000);

  it('keeps working after the match and lets the user look from the other team', async () => {
    const tab = await showTab(full);
    const next = one('[data-next-set]');
    expect(within(next).getByRole('heading', { name: 'After the match' })).toBeTruthy();
    // The card is named as its title, and no set that does not exist is mentioned: a best of five has no set 6.
    expect(next.getAttribute('aria-label')).toBe('After the match');
    expect(next.getAttribute('data-next-set')).toBe('none');
    expect(next.getAttribute('data-tie-break')).toBe('false');
    expect(next.getAttribute('data-set-target')).toBe('25');
    expect(one('[data-message-key="matchup.nextSet.matchOver"]', next)).toBeTruthy();
    expect(one('[data-message-key="matchup.nextSet.firstServe.whatIf"]', next).textContent).toMatch(/To try the starts, .+ serves first here\. You can change it\./);
    for (const key of ['tieBreak', 'byRule', 'unknown', 'chosen']) expect(one(`[data-message-key="matchup.nextSet.firstServe.${key}"]`)).toBeNull();
    expect(tab.textContent).not.toMatch(/set 6/i);
    expect(tab.textContent).not.toContain('deciding set');
    // The starts can be tried at once: no click is needed to see the wheel.
    expect(one('[data-choose-first-serve]')).toBeNull();
    expect(one('[data-matchup-panel]')).toBeTruthy();
    expect(within(tab).getByRole('heading', { name: 'Try the starts' })).toBeTruthy();
    expect(all('[data-set-in-progress]').length).toBe(0);
    expect(all('[data-set-starts] tr[data-set-number]').length).toBe(5);

    fireEvent.click(chip(one('[data-own-team-choice]'), awayName));
    await waitFor(() => expect(tab.getAttribute('data-side')).toBe('away'));
    await waitFor(() => expect(one('[data-set-starts]')).toBeTruthy(), { timeout: 20000 });
    // Seen from Schwerin the fifth set (12-15 for Stuttgart) was won 15-12.
    expect(one('[data-set-starts] tr[data-set-number="5"]').textContent).toContain('15-12 (won)');
  }, 60000);

  it('writes Italian with the decimal comma and the rotation labels of the app', async () => {
    await inItalian(async () => {
      const tab = await showTab(afterThree, '[data-next-set]');
      await waitFor(() => expect(within(tab).getByRole('heading', { name: 'Prossimo set: set 4' })).toBeTruthy());
      const wins = all('[data-sensitivity] td[data-wins]').map((cell) => cell.textContent ?? '');
      expect(wins.length).toBe(6);
      for (const value of wins) expect(value).toMatch(/^\d{1,3},\d$/);
      expect(one('[data-set-in-progress="4"]').textContent).toBe('Il set 4 è ancora in corso: non viene contato.');
      expect(tab.textContent).toMatch(/P[1-6]/);
      expect(tab.textContent).not.toContain(EM_DASH);
    });
  }, 60000);
});

describe('SetStartsMemory: the starts, set by set', () => {
  afterEach(() => cleanup());

  const card = () => one('[data-set-starts-memory]');
  const open = () => {
    (card() as HTMLDetailsElement).open = true;
    fireEvent(card(), new Event('toggle'));
  };

  it('reads the match only when the card is opened', async () => {
    render(<I18nProvider><SetStartsMemory project={full} side="home" /></I18nProvider>);
    expect(within(card()).getByText('The starts, set by set')).toBeTruthy();
    expect(one('[data-matchup-computing]')).toBeNull();
    expect(one('[data-set-starts]')).toBeNull();
    open();
    await waitFor(() => expect(one('[data-set-starts]')).toBeTruthy(), { timeout: 20000 });
  }, 60000);

  it('has one row for each completed set, with the starts, the first serve, the score and a hypothesis', async () => {
    render(<I18nProvider><SetStartsMemory project={full} side="home" defaultOpen /></I18nProvider>);
    await waitFor(() => expect(one('[data-set-starts]')).toBeTruthy(), { timeout: 20000 });
    const rows = all('[data-set-starts] tr[data-set-number]');
    expect(rows.map((row) => row.getAttribute('data-set-number'))).toEqual(['1', '2', '3', '4', '5']);
    // The sentences of a set are in a row of their own, over the whole width, right under its facts.
    const idea = (row: HTMLElement): HTMLElement => row.nextElementSibling as HTMLElement;
    expect(rows.map((row) => idea(row).getAttribute('data-set-idea'))).toEqual(['1', '2', '3', '4', '5']);
    expect(rows.every((row) => idea(row).children.length === 1 && idea(row).children[0].getAttribute('colspan') === '5')).toBe(true);
    // Each fact carries its name, for the phone layout where the header row is hidden.
    expect(Array.from(rows[0].querySelectorAll('td')).every((cell) => (cell.getAttribute('data-label') ?? '').length > 0)).toBe(true);
    const cells = (row: HTMLElement): string[] => Array.from(row.children).map((cell) => cell.textContent ?? '');
    const first = cells(rows[0]);
    // Stuttgart always started in P5.
    expect(first[1]).toBe('P5');
    expect(first[2]).toMatch(/^P[1-6]$/);
    expect([homeName, awayName]).toContain(first[3]);
    expect(first[4]).toBe('25-21 (won)');
    expect(cells(rows[4])[4]).toBe('12-15 (lost)');
    // A hypothesis, never a verdict.
    for (const row of rows) {
      expect(row.getAttribute('data-set-verdict')).toBe('alternative');
      // The idea names the start of the other team it holds against, and is softer after a set that was won.
      expect(idea(row).textContent).toMatch(row.textContent?.includes('(won)')
        ? /You won set \d starting in P5, they in P[1-6]\. Maybe P[14] was fine too: out of 100 sets like this you would win about \d+ more\./
        : /you chose to start in P5, they in P[1-6]\. Maybe you could have tried P[14]: out of 100 sets like this you would win about \d+ more\./);
    }
    expect(card().textContent).toContain('ideas to think about, not judgements');
    // Once, under the sets: what the ideas rest on and why they change from set to set.
    const notes = all('[data-set-starts-notes] [data-message-key]').map((item) => item.textContent ?? '');
    expect(notes[0]).toMatch(/^Take them as ideas: the numbers come from \d+ rallies of one match only\.$/);
    expect(notes[1]).toContain('That is why the idea can change from set to set.');
  }, 60000);

  it('is read-only: no button, field or link', async () => {
    render(<I18nProvider><SetStartsMemory project={full} side="home" defaultOpen /></I18nProvider>);
    await waitFor(() => expect(one('[data-set-starts]')).toBeTruthy(), { timeout: 20000 });
    expect(all('button, input, select, textarea, a, [role="button"], [contenteditable]', card()).length).toBe(0);
  }, 60000);

  it('says when the starts are worth the same, and speaks Italian as a hypothesis', async () => {
    await inItalian(async () => {
      render(<I18nProvider><SetStartsMemory project={full} side="away" defaultOpen /></I18nProvider>);
      await waitFor(() => expect(within(card()).getByText('Le partenze, set per set')).toBeTruthy());
      await waitFor(() => expect(one('[data-set-starts]')).toBeTruthy(), { timeout: 20000 });
      const row = (setNumber: number) => one(`[data-set-starts] tr[data-set-number="${setNumber}"]`);
      // Seen from Schwerin: set 5 has no clearly better start, set 4 was started in the best way.
      expect(row(5).getAttribute('data-set-verdict')).toBe('equivalent');
      expect(one('[data-set-starts] tr[data-set-idea="5"]').textContent).toMatch(/le partenze si equivalgono\. I dati non mostrano una scelta chiaramente migliore di P[1-6]\./);
      expect(row(4).getAttribute('data-set-verdict')).toBe('playedBest');
      expect(row(5).textContent).toContain('15-12 (vinto)');
      const hypotheses = all('[data-set-starts] [data-message-key="matchup.retro.set.alternative"]');
      for (const sentence of hypotheses) expect(sentence.textContent).toMatch(/Forse potevi provare P[1-6]/);
      for (const sentence of all('[data-set-starts] [data-message-key="matchup.retro.set.alternativeWon"]')) expect(sentence.textContent).toMatch(/l'hai vinto partendo in P[1-6], loro in P[1-6]\. Forse andava bene anche P[1-6]/);
      expect(card().textContent).not.toContain(EM_DASH);
    });
  }, 60000);
});
