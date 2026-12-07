// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { I18nProvider } from '@src/i18n';
import type { MatchProject } from '@src/domain/match/types';
import { createOpponentReport, type OpponentReport } from '@src/domain/opponent-report/types';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { matchProjectDb } from '@src/infrastructure/db/match-project-db';
import { matchRepository, opponentReportRepository } from '@src/infrastructure/repositories';
import { trackReportSave, whenReportSavesSettle } from '../model/report-save-order';
import { ReportMatchupPage } from './ReportMatchupPage';

const loadProject = (file: string): MatchProject => {
  const bytes = readFileSync(file);
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'd.dvw' });
  return mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'd.dvw' }).project;
};

const project = loadProject('stuttgart-schwrein.dvw');
const homeName = project.homeSelection.teamName || project.homeTeam.name;
const awayName = project.awaySelection.teamName || project.awayTeam.name;

/** Reads the report when it opens, as the real editor does: after the saves still on their way. */
function Editor() {
  const location = useLocation();
  const [read, setRead] = useState<OpponentReport | null>(null);
  useEffect(() => {
    void whenReportSavesSettle('r1').then(() => opponentReportRepository.getById('r1')).then(setRead);
  }, []);
  return <p data-editor="true" data-read-own-team={read ? read.ownTeam?.name ?? 'none' : 'reading'} data-preparing={String(Boolean((location.state as { preparing?: boolean } | null)?.preparing))}>editor</p>;
}

function showPage(id = 'r1') {
  return render(
    <MemoryRouter initialEntries={[`/opponent-reports/${id}/matchup`]}>
      <I18nProvider>
        <Routes>
          <Route path="/opponent-reports/:id/matchup" element={<ReportMatchupPage />} />
          <Route path="/opponent-reports/:id" element={<Editor />} />
        </Routes>
      </I18nProvider>
    </MemoryRouter>,
  );
}

async function seed(extra: Partial<OpponentReport> = {}) {
  await matchRepository.create(project);
  await opponentReportRepository.save({
    ...createOpponentReport({ id: 'r1', title: '', opponent: { name: awayName }, matchIds: [project.metadata.id], now: 1 }),
    draftStatus: 'editing',
    notes: 'Notes of the coach',
    ...extra,
  });
}

const saved = async () => (await opponentReportRepository.getById('r1'))!;
const panel = () => document.querySelector('[data-matchup-panel]') as HTMLElement | null;
const ownTeamSelect = () => screen.findByLabelText('Your team') as Promise<HTMLInputElement>;
/** The field is a list that can be typed into: open it and tap the team. */
const chooseOwnTeam = (field: HTMLInputElement, name: string) => {
  fireEvent.focus(field);
  fireEvent.click(screen.getByRole('option', { name }));
};

beforeEach(async () => {
  window.localStorage.clear();
  await matchProjectDb.delete();
  await matchProjectDb.open();
});

afterEach(cleanup);

describe('report matchup page', () => {
  it('asks for the own team first, and never offers the opponent', async () => {
    await seed();
    showPage();
    const select = await ownTeamSelect();
    expect(select.value).toBe('');
    expect(select.placeholder).toBe('Choose your team');
    fireEvent.focus(select);
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Choose your team', homeName]);
    // Typing narrows the list (any part of the name, accents ignored).
    fireEvent.change(select, { target: { value: homeName.slice(1, 4).toUpperCase() } });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([homeName]);
    fireEvent.change(select, { target: { value: 'zzzqqq' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    fireEvent.keyDown(select, { key: 'Escape' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(`Matchup against ${awayName}`);
    expect(document.querySelector('[data-matchup-opponent]')?.textContent).toContain(`${awayName}: 1 match chosen in the report.`);
    expect(document.querySelector('[data-matchup-choose-team]')).not.toBeNull();
    expect(panel()).toBeNull();
    // Opening the page saves nothing.
    expect((await saved()).matchup).toBeUndefined();
  });

  it('builds the matchup once the own team is chosen and saves the team on the report', async () => {
    await seed();
    showPage();
    const select = await ownTeamSelect();
    chooseOwnTeam(select, homeName);
    await waitFor(() => expect(panel()).not.toBeNull(), { timeout: 15000 });

    // Own matches: the match of the same competition is already chosen.
    const table = document.querySelector('.interactive-table') as HTMLElement;
    expect(within(table).getAllByText(`vs ${awayName}`).length).toBeGreaterThan(0);
    expect((within(table).getAllByRole('checkbox').pop() as HTMLInputElement).checked).toBe(true);
    // One match each is little: both teams get the warning.
    expect(document.querySelectorAll('[data-matchup-few-data]').length).toBe(2);
    expect(document.querySelector('[data-matchup-few-data="A"]')?.textContent).toContain(`Little data on ${homeName}: only 1 match and 5 sets.`);

    // Habits of the opponent and the ranking of the six starts.
    const habits = document.querySelector('[data-matchup-habits]') as HTMLElement;
    expect(habits.textContent).toContain('In the first set it started most often in P1: 1 of 1 set.');
    expect(habits.textContent).toContain('In later sets it started most often in P1: 3 of 4 sets.');
    expect(habits.textContent).toContain('From one set to the next it changed its start in 2 of 4 sets.');
    const ranking = document.querySelector('[data-matchup-ranking]') as HTMLElement;
    expect(ranking.querySelectorAll('tr[data-start]').length).toBe(6);
    expect(ranking.textContent).toMatch(/The recommended start (does not change|changes) with the toss/);

    // The opponent starts in its most likely rotation (P1 = index 0).
    expect(panel()!.getAttribute('data-b-start')).toBe('0');
    expect((document.querySelector('[data-matchup-opponent-start]') as HTMLSelectElement).value).toBe('auto');
    expect(document.querySelector('[data-matchup-opponent-lineup] svg')).not.toBeNull();

    await waitFor(async () => expect((await saved()).ownTeam).toEqual({ name: homeName }), { timeout: 5000 });
    const report = await saved();
    expect(report.notes).toBe('Notes of the coach');
    expect(report.matchIds).toEqual([project.metadata.id]);
  }, 30000);

  it('restores the saved choices and saves the new ones on the report only', async () => {
    await seed({ ownTeam: { name: homeName }, matchup: { aStart: 4, bStart: 6, firstServe: 'B', target: 25, setStage: 'later' } });
    showPage();
    await waitFor(() => expect(panel()).not.toBeNull(), { timeout: 15000 });
    expect((await ownTeamSelect()).value).not.toBe('');
    // Setter positions 4 and 6 are rotation indexes 3 and 1.
    expect(panel()!.getAttribute('data-a-start')).toBe('3');
    expect(panel()!.getAttribute('data-b-start')).toBe('1');
    expect(screen.getByRole('button', { name: 'A later set' }).getAttribute('aria-pressed')).toBe('true');
    expect((document.querySelector('[data-matchup-opponent-start]') as HTMLSelectElement).value).toBe('1');
    expect(document.querySelector('[data-matchup-ranking] caption')?.textContent).toContain(awayName);

    // Tie-break, the most likely start of the opponent, and a start tapped in the ranking.
    fireEvent.click(screen.getByRole('button', { name: 'Tie-break to 15' }));
    fireEvent.change(document.querySelector('[data-matchup-opponent-start]') as HTMLSelectElement, { target: { value: 'auto' } });
    await waitFor(() => expect(panel()!.getAttribute('data-b-start')).toBe('0'));
    const row = document.querySelector('[data-matchup-ranking] tr[data-start="5"] button') as HTMLButtonElement;
    fireEvent.click(row);
    await waitFor(() => expect(panel()!.getAttribute('data-a-start')).toBe('5'));
    expect(document.querySelector('.app-page-card__header-copy [role="status"]')?.textContent).toContain('Saving');

    await waitFor(async () => expect((await saved()).matchup?.target).toBe(15), { timeout: 5000 });
    const report = await saved();
    expect(report.matchup).toMatchObject({ aStart: 2, bStart: 'auto', firstServe: 'B', target: 15, setStage: 'later' });
    expect(typeof report.matchup?.savedAt).toBe('number');
    expect(report.notes).toBe('Notes of the coach');
    expect(report.ownTeam).toEqual({ name: homeName });
  }, 30000);

  it('removing every own match asks for one and hides the matchup', async () => {
    await seed({ ownTeam: { name: homeName }, matchup: { ownMatchIds: [] } });
    showPage();
    expect(await screen.findByText(`Choose at least one match of ${homeName}.`)).toBeTruthy();
    expect(panel()).toBeNull();
    expect(document.querySelector('[data-matchup-computing]')).toBeNull();
  });

  it('survives a matchup field that holds anything', async () => {
    await seed({ ownTeam: { name: homeName }, matchup: { aStart: 'P9', bStart: {}, constraints: 'none', target: 21, ownMatchIds: 7 } as never });
    showPage();
    await waitFor(() => expect(panel()).not.toBeNull(), { timeout: 15000 });
    expect(panel()!.getAttribute('data-b-start')).toBe('0');
    expect(screen.getByRole('button', { name: 'First set' }).getAttribute('aria-pressed')).toBe('true');
  }, 30000);

  it('goes back to the report, and to its sources to change the opponent matches', async () => {
    await seed();
    const first = showPage();
    fireEvent.click(await screen.findByRole('button', { name: "Change the opponent's matches" }));
    expect(document.querySelector('[data-editor]')?.getAttribute('data-preparing')).toBe('true');
    first.unmount();
    showPage();
    fireEvent.click(await screen.findByRole('button', { name: /Back to the report/ }));
    expect(document.querySelector('[data-editor]')?.getAttribute('data-preparing')).toBe('false');
  });

  it('going back at once hands the last choice over: the editor reads the report with it', async () => {
    await seed();
    showPage();
    const select = await ownTeamSelect();
    chooseOwnTeam(select, homeName);
    // Well inside the wait before a save: the choice is still only in the page.
    fireEvent.click(screen.getByRole('button', { name: /Back to the report/ }));
    expect(document.querySelector('[data-editor]')).not.toBeNull();
    const editor = document.querySelector('[data-editor]') as HTMLElement;
    await waitFor(() => expect(editor.getAttribute('data-read-own-team')).not.toBe('reading'), { timeout: 5000 });
    expect(editor.getAttribute('data-read-own-team')).toBe(homeName);
    expect((await saved()).ownTeam).toEqual({ name: homeName });
  });

  it('reads the report after a save the editor handed over, and never writes back an old copy of the other fields', async () => {
    await seed();
    const stored = await saved();
    // What the editor does when it leaves: the save is queued, its write starts a few microtasks later.
    trackReportSave('r1', Promise.resolve().then(() => opponentReportRepository.save({ ...stored, notes: 'Typed just before leaving' })));
    showPage();
    const select = await ownTeamSelect();
    chooseOwnTeam(select, homeName);
    await waitFor(async () => expect((await saved()).ownTeam).toEqual({ name: homeName }), { timeout: 5000 });
    expect((await saved()).notes).toBe('Typed just before leaving');

    // Also a change the page never saw (another tab, a sync) survives its saves.
    await opponentReportRepository.save({ ...(await saved()), title: 'Changed elsewhere' });
    await waitFor(() => expect(panel()).not.toBeNull(), { timeout: 15000 });
    fireEvent.click(screen.getByRole('button', { name: 'A later set' }));
    await waitFor(async () => expect((await saved()).matchup?.setStage).toBe('later'), { timeout: 5000 });
    const report = await saved();
    expect(report.title).toBe('Changed elsewhere');
    expect(report.notes).toBe('Typed just before leaving');
    expect(report.ownTeam).toEqual({ name: homeName });
  }, 30000);

  it('opens on the choice of the teams, then keeps it in one line and shows the first view with the details closed', async () => {
    window.localStorage.removeItem('openvolleyscout.matchup.sections.report');
    await seed();
    const first = showPage();
    const select = await ownTeamSelect();
    const setup = () => document.querySelector('[data-matchup-setup]') as HTMLDetailsElement;
    // Nothing chosen yet: the choice is open and says what to do.
    expect(setup().open).toBe(true);
    expect(document.querySelector('[data-matchup-setup-summary]')?.textContent).toBe('Choose your team and its matches.');
    chooseOwnTeam(select, homeName);
    await waitFor(() => expect(panel()).not.toBeNull(), { timeout: 15000 });
    // It stays open while the coach checks the matches of the team just chosen.
    expect(setup().open).toBe(true);
    expect(document.querySelector('[data-matchup-setup-summary]')?.textContent).toBe(`My team: ${homeName}, 1 match. Opponent: ${awayName}, 1 match.`);

    // One control of the first serve, on the wheel card, and the first view of the shared panel.
    const switches = screen.getAllByRole('group', { name: 'First serve' });
    expect(switches).toHaveLength(1);
    expect(switches[0].closest('.matchup-wheel')).not.toBeNull();
    expect(document.querySelector('[data-team-name="A"]')?.textContent).toBe(homeName);
    expect(document.querySelector('[data-team-name="B"]')?.textContent).toBe(awayName);
    expect(document.querySelectorAll('[data-matchup-summary] [data-summary-line]').length).toBeGreaterThan(0);

    // The cards of the page are detail sections of the panel, all closed, each with its line.
    const sections = [...document.querySelectorAll('details[data-section]')] as HTMLDetailsElement[];
    expect(sections.map((item) => item.getAttribute('data-section')))
      .toEqual(['habits', 'ranking', 'diagnosis', 'encounters', 'criteria', 'requests', 'servers', 'data', 'opponent-lineup']);
    expect(sections.every((item) => !item.open)).toBe(true);
    const line = (id: string) => document.querySelector(`[data-section="${id}"] [data-section-summary]`)?.textContent ?? '';
    expect(line('habits')).toMatch(new RegExp(`^${awayName} starts most often in P[1-6].* \\(sets seen: \\d+\\)\\.$`));
    expect(line('ranking')).toMatch(/^On average the best start is P[1-6]: you win the set about \d+ times out of 100\.$/);
    expect(line('opponent-lineup')).toContain(awayName);
    expect(document.querySelector('[data-section="ranking"] [data-matchup-ranking]')).not.toBeNull();

    // An opened section is remembered; with the teams already chosen the page opens with their choice closed.
    fireEvent.click(document.querySelector('[data-section-header="ranking"]') as HTMLElement);
    await waitFor(async () => expect((await saved()).ownTeam).toEqual({ name: homeName }), { timeout: 5000 });
    first.unmount();
    showPage();
    await waitFor(() => expect(panel()).not.toBeNull(), { timeout: 15000 });
    expect(setup().open).toBe(false);
    expect(([...document.querySelectorAll('details[data-section]')] as HTMLDetailsElement[]).filter((item) => item.open).map((item) => item.getAttribute('data-section'))).toEqual(['ranking']);
    window.localStorage.removeItem('openvolleyscout.matchup.sections.report');
  }, 40000);

  it('the diagnosis recommends the start the ranking puts first, and that start is saved only when the coach picks it', async () => {
    await seed({ ownTeam: { name: homeName } });
    showPage();
    await waitFor(() => expect(panel()).not.toBeNull(), { timeout: 15000 });
    const rankingFirst = () => (document.querySelector('[data-matchup-ranking] tbody tr') as HTMLElement).getAttribute('data-start');
    const recommended = () => (document.querySelector('[data-diagnosis-start="recommended"]') as HTMLElement).getAttribute('data-start');
    // One recommended start on the whole page: ranking, diagnosis, wheel and lineup.
    expect(recommended()).toBe(rankingFirst());
    expect(panel()!.getAttribute('data-a-start')).toBe(rankingFirst());
    expect(document.querySelector('[data-recommendation-average]')?.textContent).toContain(awayName);

    // The other first serve: the page follows its recommended start, and saves the serve only.
    const serve = screen.getAllByRole('group', { name: 'First serve' })[0];
    // The switch on the wheel card: "Receive" = the opponent serves first.
    fireEvent.click(within(serve).getByRole('button', { name: 'Receive' }));
    await waitFor(async () => expect((await saved()).matchup?.firstServe).toBe('B'), { timeout: 5000 });
    expect(recommended()).toBe(rankingFirst());
    expect(panel()!.getAttribute('data-a-start')).toBe(rankingFirst());
    expect((await saved()).matchup?.aStart).toBeUndefined();

    // A request accepted from the diagnosis is saved, the start still is not.
    const accept = document.querySelector('[data-proposal] .btn-primary') as HTMLButtonElement | null;
    if (accept) {
      fireEvent.click(accept);
      await waitFor(async () => expect((await saved()).matchup?.constraints?.length).toBe(1), { timeout: 5000 });
      expect((await saved()).matchup?.aStart).toBeUndefined();
    }

    // The coach turns the wheel: now it is a choice.
    const before = Number(panel()!.getAttribute('data-a-start'));
    fireEvent.click(screen.getByRole('button', { name: /Turn forward/ }));
    await waitFor(async () => expect(typeof (await saved()).matchup?.aStart).toBe('number'), { timeout: 5000 });
    expect(Number(panel()!.getAttribute('data-a-start'))).not.toBe(before);
    expect((await saved()).matchup?.aStart).toBe([1, 6, 5, 4, 3, 2][Number(panel()!.getAttribute('data-a-start'))]);
  }, 40000);

  it('with the start of the set before, the estimate of the opponent start counts how often it keeps it', async () => {
    await seed({ ownTeam: { name: homeName }, matchup: { setStage: 'later', target: 25 } });
    showPage();
    await waitFor(() => expect(panel()).not.toBeNull(), { timeout: 15000 });
    const share = (rotation: number) => Number(/(\d+) sets out of 100/.exec((document.querySelector(`[data-matchup-opponent-start] option[value="${rotation}"]`) as HTMLOptionElement).textContent ?? '')![1]);
    const previous = document.querySelector('[data-matchup-previous-start]') as HTMLSelectElement;
    expect(previous.value).toBe('');
    expect(document.querySelector('[data-matchup-previous-result]')).toBeNull();
    // Schwerin never started a set of this match in P3 (index 4).
    const plain = share(4);
    fireEvent.change(previous, { target: { value: '4' } });
    await waitFor(() => expect(share(4)).toBeGreaterThan(plain));
    const result = document.querySelector('[data-matchup-previous-result]') as HTMLSelectElement;
    expect([...result.options].map((option) => option.textContent)).toEqual(['I do not know', 'It won the set', 'It lost the set']);
    fireEvent.change(result, { target: { value: 'lost' } });
    await waitFor(async () => expect((await saved()).matchup).toMatchObject({ previousStart: 3, previousWon: false, setStage: 'later' }), { timeout: 5000 });

    // Not asked for the first set, and forgotten when the coach says "I do not know".
    fireEvent.change(document.querySelector('[data-matchup-previous-start]') as HTMLSelectElement, { target: { value: '' } });
    await waitFor(() => expect(share(4)).toBe(plain));
    await waitFor(async () => expect((await saved()).matchup?.previousStart).toBeUndefined(), { timeout: 5000 });
    expect((await saved()).matchup?.previousWon).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'First set' }));
    await waitFor(() => expect(document.querySelector('[data-matchup-previous-start]')).toBeNull());
  }, 40000);

  it('says so when the report does not exist or has no opponent', async () => {
    await seed({ opponent: { name: '' }, matchIds: [] });
    const first = showPage();
    expect(await screen.findByText(/This report has no opponent yet/)).toBeTruthy();
    first.unmount();
    showPage('nope');
    expect(await screen.findByText('Report not found.')).toBeTruthy();
  });
});
