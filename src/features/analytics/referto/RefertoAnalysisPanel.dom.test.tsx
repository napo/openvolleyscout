// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@src/i18n';
import { RefertoAnalysisPanel } from './RefertoAnalysisPanel';
import { buildReferto, scouted, withReferto } from './referto-from-dvw.test-utils';

const show = (projects: Parameters<typeof RefertoAnalysisPanel>[0]['projects']) => render(
  <MemoryRouter><I18nProvider><RefertoAnalysisPanel projects={projects} sideOf={() => 'home'} /></I18nProvider></MemoryRouter>,
);

describe('RefertoAnalysisPanel', () => {
  afterEach(cleanup);

  it('shows the rotation table, the check against the scoresheet and how points ended', () => {
    show([withReferto(buildReferto('home'))]);
    expect(screen.getByText(/Experimental\. Works only with Italian FIPAV scoresheets/)).toBeTruthy();
    expect(screen.getByText('1 of 1 matches have a scoresheet.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Rotations from the scoresheet' })).toBeTruthy();
    expect(screen.getAllByRole('row').length).toBeGreaterThan(6);
    expect(screen.getAllByText(/consistent/).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByRole('heading', { name: 'How points end' })).toBeTruthy();
    expect(screen.getByText('Points won')).toBeTruthy();
  });

  it('says so when no match of the selection has a scoresheet', () => {
    show([scouted]);
    expect(screen.getByText('No match of the selection has a scoresheet that can be analyzed.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'How points end' })).toBeNull();
  });
});
