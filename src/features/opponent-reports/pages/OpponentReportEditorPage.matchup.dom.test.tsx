// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@src/i18n';
import type { MatchProject } from '@src/domain/match/types';
import { createOpponentReport, type OpponentReport } from '@src/domain/opponent-report/types';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { matchProjectDb } from '@src/infrastructure/db/match-project-db';
import { matchRepository, opponentReportRepository } from '@src/infrastructure/repositories';
import { trackReportSave, whenReportSavesSettle } from '../model/report-save-order';
import { OpponentReportEditorPage } from './OpponentReportEditorPage';

const loadProject = (file: string): MatchProject => {
  const bytes = readFileSync(file);
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'd.dvw' });
  return mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'd.dvw' }).project;
};

const project = loadProject('stuttgart-schwrein.dvw');
const homeName = project.homeSelection.teamName || project.homeTeam.name;
const awayName = project.awaySelection.teamName || project.awayTeam.name;
const secondMatch: MatchProject = { ...structuredClone(project), metadata: { ...structuredClone(project.metadata), id: 'second-match' } };

/** Stands for the Matchup page: it reads the report when it opens, after the saves still on their way. */
function MatchupStub() {
  const [read, setRead] = useState<OpponentReport | null>(null);
  useEffect(() => {
    void whenReportSavesSettle('r1').then(() => opponentReportRepository.getById('r1')).then(setRead);
  }, []);
  return <p data-matchup-stub="true" data-read-matches={read ? String(read.matchIds.length) : 'reading'}>matchup</p>;
}

function showEditor() {
  return render(
    <MemoryRouter initialEntries={['/opponent-reports/r1']}>
      <I18nProvider>
        <Routes>
          <Route path="/opponent-reports/:id" element={<OpponentReportEditorPage />} />
          <Route path="/opponent-reports/:id/matchup" element={<MatchupStub />} />
        </Routes>
      </I18nProvider>
    </MemoryRouter>,
  );
}

const saved = async () => (await opponentReportRepository.getById('r1'))!;

beforeEach(async () => {
  window.localStorage.clear();
  await matchProjectDb.delete();
  await matchProjectDb.open();
  await matchRepository.create(project);
  await matchRepository.create(secondMatch);
  await opponentReportRepository.save({
    ...createOpponentReport({ id: 'r1', title: '', opponent: { name: awayName }, matchIds: [project.metadata.id, secondMatch.metadata.id], now: 1 }),
    draftStatus: 'preparing',
  });
});

afterEach(cleanup);

describe('report editor and Matchup page: the hand-over of the last change', () => {
  it('a match unticked just before opening the Matchup is in the report the Matchup page reads', async () => {
    showEditor();
    const open = await screen.findByRole('button', { name: 'Matchup' }, { timeout: 15000 });
    const boxes = () => document.querySelectorAll<HTMLInputElement>('.interactive-table tbody input[type="checkbox"]');
    expect([...boxes()].map((box) => box.checked)).toEqual([true, true]);
    // Well inside the wait before a save: the change is still only in the editor.
    fireEvent.click(boxes()[0]);
    expect((await saved()).matchIds).toHaveLength(2);
    fireEvent.click(open);
    const stub = document.querySelector('[data-matchup-stub]') as HTMLElement;
    expect(stub).not.toBeNull();
    await waitFor(() => expect(stub.getAttribute('data-read-matches')).not.toBe('reading'), { timeout: 5000 });
    expect(stub.getAttribute('data-read-matches')).toBe('1');
    expect((await saved()).matchIds).toHaveLength(1);
  }, 30000);

  it('opens on the report as the Matchup page left it: a save still on its way is read, not lost at the next edit', async () => {
    const stored = await saved();
    // What the Matchup page does when it leaves: the save is queued, its write starts a few microtasks later.
    trackReportSave('r1', Promise.resolve().then(() => opponentReportRepository.save({ ...stored, ownTeam: { name: homeName }, matchup: { aStart: 4 } })));
    showEditor();
    await screen.findByRole('button', { name: 'Matchup' }, { timeout: 15000 });
    // An edit in the editor saves its whole copy of the report.
    fireEvent.click(document.querySelectorAll<HTMLInputElement>('.interactive-table tbody input[type="checkbox"]')[0]);
    await waitFor(async () => expect((await saved()).matchIds).toHaveLength(1), { timeout: 5000 });
    const report = await saved();
    expect(report.ownTeam).toEqual({ name: homeName });
    expect(report.matchup).toEqual({ aStart: 4 });
  }, 30000);
});
