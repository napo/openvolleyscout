// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { TeamSelectBox } from './TeamSelectBox';

afterEach(() => cleanup());

describe('TeamSelectBox', () => {
  it('binds the label to the select, so the select is named by it', () => {
    render(
      <TeamSelectBox label="Team" controlId="t-select" current="Uses the DataVolley list">
        <select id="t-select"><option value="a">Alpha</option></select>
      </TeamSelectBox>,
    );
    expect(screen.getByRole('combobox', { name: 'Team' })).toBeTruthy();
    expect(screen.getByText('Uses the DataVolley list')).toBeTruthy();
  });

  it('is a named group when the choice is made with buttons', () => {
    render(
      <TeamSelectBox label="Opponent" hint="Pick one" compact>
        <button type="button">Alpha</button>
      </TeamSelectBox>,
    );
    const group = screen.getByRole('group', { name: 'Opponent' });
    expect(group.className).toContain('team-select-box--compact');
    expect(screen.getByText('Pick one')).toBeTruthy();
  });
});
