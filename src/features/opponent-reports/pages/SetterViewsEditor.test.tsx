// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@src/i18n';
import type { SetterDistributionViewConfig } from '@src/domain/opponent-report/types';
import { SetterViewsEditor } from './SetterViewsEditor';

let saved: SetterDistributionViewConfig[] | undefined;

function Editor({ setterCallCodes }: { setterCallCodes?: string[] }) {
  const [views, setViews] = useState<SetterDistributionViewConfig[]>();
  return (
    <I18nProvider>
      <SetterViewsEditor views={views} setterCallCodes={setterCallCodes} onChange={(next) => { saved = next; setViews(next); }} />
    </I18nProvider>
  );
}

// The two default views (positive, negative reception) each have the groups: take the first card's.
const firstGroup = (title: string) => screen.getAllByText(title, { selector: '.filter-chips__group-title' })[0].closest('.filter-chips__group') as HTMLElement;

afterEach(() => {
  cleanup();
  saved = undefined;
});

describe('setter view filters', () => {
  it('filters by set type and can draw one card per type', async () => {
    const user = userEvent.setup();
    render(<Editor setterCallCodes={['K1']} />);
    await user.click(screen.getByRole('button', { name: /Configure distribution views/ }));
    const setType = firstGroup('Set type');
    for (const letter of ['H', 'M', 'Q', 'T', 'U', 'N', 'O']) {
      expect(within(setType).getByRole('button', { name: letter })).toBeTruthy();
    }
    await user.click(within(setType).getByRole('button', { name: 'Q' }));
    expect(saved?.[0].attackBallTypes).toEqual(['Q']);
    await user.click(within(setType).getByRole('button', { name: 'Draw separately' }));
    expect(saved?.[0].splitBy).toBe('attackBallTypes');
  });

  it('names the setter call filter Base', async () => {
    const user = userEvent.setup();
    render(<Editor setterCallCodes={['K1', 'KC']} />);
    await user.click(screen.getByRole('button', { name: /Configure distribution views/ }));
    expect(within(firstGroup('Base')).getByRole('button', { name: 'K1' })).toBeTruthy();
  });
});

describe('setter view rotation filter', () => {
  const open = async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.click(screen.getByRole('button', { name: /Configure distribution views/ }));
    return { user, rotation: firstGroup('Rotation') };
  };
  const pressed = (group: HTMLElement) => within(group).getAllByRole('button', { pressed: true }).map((button) => button.textContent);

  it('offers the rotations in the order P1, P6, P5, P4, P3, P2, all of them and drawn separately to start with', async () => {
    const { rotation } = await open();
    const labels = within(rotation).getAllByRole('button').map((button) => button.textContent);
    expect(labels.filter((label) => /^P\d$/.test(label ?? ''))).toEqual(['P1', 'P6', 'P5', 'P4', 'P3', 'P2']);
    expect(labels).toContain('Setter back row (3 attackers)');
    expect(labels).toContain('Setter front row (2 attackers)');
    expect(pressed(rotation)).toEqual(['Draw separately', 'All']);
  });

  it('saves the chosen rotations in reading order and takes them off again', async () => {
    const { user, rotation } = await open();
    await user.click(within(rotation).getByRole('button', { name: 'P5' }));
    await user.click(within(rotation).getByRole('button', { name: 'P1' }));
    expect(saved?.[0].rotations).toEqual([1, 5]);
    expect(saved?.[1].rotations).toBeUndefined();
    await user.click(within(rotation).getByRole('button', { name: 'All' }));
    expect(saved?.[0]).not.toHaveProperty('rotations');
    expect(saved?.[0]).toStrictEqual({ id: 'positive', label: 'distribution on R# and R+', receptionBand: 'positive' });
  });

  it('sets the back row and the front row with one tap', async () => {
    const { user, rotation } = await open();
    await user.click(within(rotation).getByRole('button', { name: 'Setter back row (3 attackers)' }));
    expect(saved?.[0].rotations).toEqual([1, 6, 5]);
    expect(pressed(rotation)).toEqual(['Draw separately', 'P1', 'P6', 'P5', 'Setter back row (3 attackers)']);
    await user.click(within(rotation).getByRole('button', { name: 'Setter front row (2 attackers)' }));
    expect(saved?.[0].rotations).toEqual([4, 3, 2]);
    // One more rotation: no longer the preset.
    await user.click(within(rotation).getByRole('button', { name: 'P1' }));
    expect(saved?.[0].rotations).toEqual([1, 4, 3, 2]);
    expect(pressed(rotation)).toEqual(['Draw separately', 'P1', 'P4', 'P3', 'P2']);
  });

  it('draws the rotations together or separately, without touching the split of the other filters', async () => {
    const user = userEvent.setup();
    render(<Editor setterCallCodes={['K1', 'KC']} />);
    await user.click(screen.getByRole('button', { name: /Configure distribution views/ }));
    const rotation = firstGroup('Rotation');
    await user.click(within(firstGroup('Base')).getByRole('button', { name: 'Draw separately' }));
    await user.click(within(rotation).getByRole('button', { name: 'Setter back row (3 attackers)' }));
    await user.click(within(rotation).getByRole('button', { name: 'Draw together' }));
    expect(saved?.[0]).toMatchObject({ rotations: [1, 6, 5], rotationsTogether: true, splitBy: 'setterCalls' });
    await user.click(within(rotation).getByRole('button', { name: 'Draw separately' }));
    expect(saved?.[0]).not.toHaveProperty('rotationsTogether');
    expect(saved?.[0]).toMatchObject({ rotations: [1, 6, 5], splitBy: 'setterCalls' });
    await user.click(within(rotation).getByRole('button', { name: 'All' }));
    expect(saved?.[0]).toStrictEqual({ id: 'positive', label: 'distribution on R# and R+', receptionBand: 'positive', splitBy: 'setterCalls' });
  });

  it('copies the rotation choice to a duplicated view', async () => {
    const { user, rotation } = await open();
    await user.click(within(rotation).getByRole('button', { name: 'Setter front row (2 attackers)' }));
    await user.click(within(rotation).getByRole('button', { name: 'Draw together' }));
    await user.click(screen.getAllByRole('button', { name: 'Duplicate' })[0]);
    expect(saved).toHaveLength(3);
    expect(saved?.[2]).toMatchObject({ rotations: [4, 3, 2], rotationsTogether: true });
    expect(saved?.[2].rotations).not.toBe(saved?.[0].rotations);
  });
});

describe('setter view label typed just before deleting the view', () => {
  it('does not bring the deleted view back when the label is handed over late', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.click(screen.getByRole('button', { name: /Configure distribution views/ }));
    const cards = () => Array.from(document.querySelectorAll<HTMLElement>('.setter-views-editor__card'));
    expect(cards()).toHaveLength(2);
    // Typed with no pause and no blur (a tap on a button does not always take the focus off the field).
    const label = cards()[0].querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!;
    fireEvent.change(label, { target: { value: 'Typed just now' } });
    fireEvent.click(within(cards()[0]).getByRole('button', { name: 'Delete' }));
    expect(cards()).toHaveLength(1);
    expect(saved).toHaveLength(1);
    expect(saved?.[0].label).not.toBe('Typed just now');
  });
});
