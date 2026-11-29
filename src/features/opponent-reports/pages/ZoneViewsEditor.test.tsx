// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@src/i18n';
import type { ReportZoneViewConfig } from '@src/domain/opponent-report/types';
import type { ReportZoneOptions } from '../model/report-zones';
import { ZoneViewsEditor } from './ZoneViewsEditor';

let saved: ReportZoneViewConfig[] | undefined;
let changes = 0;

const OPTIONS: ReportZoneOptions = {
  attackers: [{ key: 'a', label: '1 Toffoli', role: 'outside' }, { key: 'b', label: '11 Pausini', role: 'opposite' }, { key: 'c', label: '18 Consoli', role: 'middle' }],
  roles: ['outside', 'opposite', 'middle'],
  setNumbers: [1, 2, 3],
};
const RECEPTION = { id: 'reception', label: '', phase: 'reception', mode: 'served', grid: 6 } as const;
const TRANSITION = { id: 'transition', label: '', phase: 'transition', mode: 'served', grid: 6 } as const;

function Editor({ initial }: { initial?: ReportZoneViewConfig[] }) {
  const [views, setViews] = useState<ReportZoneViewConfig[] | undefined>(initial);
  return (
    <I18nProvider>
      <ZoneViewsEditor views={views} options={OPTIONS} onChange={(next) => { saved = next; changes += 1; setViews(next); }} />
    </I18nProvider>
  );
}

const open = async (initial?: ReportZoneViewConfig[]) => {
  const user = userEvent.setup();
  render(<Editor initial={initial} />);
  await user.click(screen.getByRole('button', { name: /Configure zone analysis views/ }));
  return user;
};
const cards = () => Array.from(document.querySelectorAll<HTMLElement>('.setter-views-editor__card'));
const group = (title: string, card = 0) => within(cards()[card]).getByText(title, { selector: '.filter-chips__group-title' }).closest('.filter-chips__group') as HTMLElement;
const chip = (title: string, name: string | RegExp, card = 0) => within(group(title, card)).getByRole('button', { name });
const pressed = (title: string, card = 0) => within(group(title, card)).getAllByRole('button', { pressed: true }).map((button) => button.textContent);
const labelField = (card = 0) => cards()[card].querySelector<HTMLInputElement>('.setter-views-editor__label-field input')!;
const valueSelects = (card = 0) => Array.from(cards()[card].querySelectorAll<HTMLSelectElement>('.zone-views-editor__value select'));

afterEach(() => {
  cleanup();
  saved = undefined;
  changes = 0;
});

describe('zone analysis views editor', () => {
  it('lists the two default pages as two views, and saves nothing until one is changed', async () => {
    await open();
    expect(screen.getByRole('button', { name: /Configure zone analysis views \(2\)/ })).toBeTruthy();
    expect(cards()).toHaveLength(2);
    expect([labelField(0).value, labelField(1).value]).toEqual(['', '']);
    expect([labelField(0).placeholder, labelField(1).placeholder]).toEqual(['After reception', 'Transition']);
    expect(pressed('Game phase', 0)).toEqual(['After reception']);
    expect(pressed('Game phase', 1)).toEqual(['Transition']);
    expect(pressed('Rotation')).toEqual(['Draw separately', 'All']);
    expect(pressed('Count attacks by')).toEqual(['Served attacker']);
    expect(pressed('Court')).toEqual(['6 zones']);
    expect(valueSelects().map((select) => select.value)).toEqual(['total', 'totalPct', 'errors', 'killPct']);
    expect(screen.queryByRole('button', { name: 'Reset default views' })).toBeNull();
    expect(changes).toBe(0);
  });

  it('keeps the other default view, with its id, when only one is edited', async () => {
    const user = await open();
    await user.click(chip('Court', '9 zones'));
    expect(saved).toStrictEqual([{ ...RECEPTION, grid: 9 }, TRANSITION]);
    // Now they are the coach's views: they can be given up for the defaults.
    await user.click(screen.getByRole('button', { name: 'Reset default views' }));
    expect(saved).toBeUndefined();
    expect(pressed('Court')).toEqual(['6 zones']);
  });

  it('writes each choice, and drops it when it is put back to "all"', async () => {
    const user = await open();
    const expectView = (patch: Partial<ReportZoneViewConfig>) => expect(saved?.[0]).toStrictEqual({ ...RECEPTION, ...patch });

    await user.click(chip('Game phase', 'Transition'));
    expectView({ phase: 'all' }); // Both phases chosen: both together.
    await user.click(chip('Game phase', 'Transition'));
    expectView({ phase: 'transition' });
    await user.click(chip('Game phase', 'All'));
    expectView({ phase: 'all' });
    await user.click(chip('Game phase', 'After reception'));
    expectView({});

    await user.click(chip('Role', 'OH'));
    await user.click(chip('Role', 'MB'));
    expectView({ roles: ['outside', 'middle'] });
    await user.click(chip('Role', 'All'));
    expectView({});

    await user.click(chip('Attacker', '#11 Pausini'));
    await user.click(chip('Attacker', '#1 Toffoli'));
    expectView({ playerKeys: ['a', 'b'] });
    await user.click(chip('Attacker', 'All'));
    expectView({});

    await user.click(chip('Attack result', '='));
    await user.click(chip('Attack result', '#'));
    expectView({ evaluations: ['#', '='] });
    await user.click(chip('Attack result', 'All'));
    expectView({});

    await user.click(chip('Set', '3'));
    await user.click(chip('Set', '1'));
    expectView({ setNumbers: [1, 3] });
    await user.click(chip('Set', 'All'));
    expectView({});

    await user.click(chip('Count attacks by', 'Classic zones'));
    expectView({ mode: 'classic' });
    await user.click(chip('Count attacks by', 'Served attacker'));
    await user.click(chip('Court', '9 zones'));
    expectView({ grid: 9 });
    await user.click(chip('Court', '6 zones'));
    expectView({});
  });

  it('sets the rotations with the chips, the two shortcuts and the together / separately switch', async () => {
    const user = await open();
    expect(within(group('Rotation')).getAllByRole('button').map((button) => button.textContent).filter((text) => /^P\d$/.test(text ?? ''))).toEqual(['P1', 'P6', 'P5', 'P4', 'P3', 'P2']);
    await user.click(chip('Rotation', 'P5'));
    await user.click(chip('Rotation', 'P1'));
    expect(saved?.[0].rotations).toEqual([1, 5]);
    await user.click(chip('Rotation', 'Setter back row (3 attackers)'));
    expect(saved?.[0].rotations).toEqual([1, 6, 5]);
    await user.click(chip('Rotation', 'Draw together'));
    expect(saved?.[0]).toStrictEqual({ ...RECEPTION, rotations: [1, 6, 5], rotationsTogether: true });
    await user.click(chip('Rotation', 'Setter front row (2 attackers)'));
    expect(saved?.[0]).toStrictEqual({ ...RECEPTION, rotations: [4, 3, 2], rotationsTogether: true });
    expect(pressed('Rotation')).toEqual(['Draw together', 'P4', 'P3', 'P2', 'Setter front row (2 attackers)']);
    await user.click(chip('Rotation', 'Draw separately'));
    await user.click(chip('Rotation', 'All'));
    expect(saved?.[0]).toStrictEqual(RECEPTION);
  });

  it('chooses the four values of a box, and goes back to the four of the report', async () => {
    const user = await open();
    expect(Array.from(valueSelects()[0].options).map((option) => option.textContent)).toEqual(['Total attacks', '% of attacks', 'Kills', 'Kill %', 'Errors', 'Blocked', 'Efficiency', 'Points won', 'Points lost']);
    await user.selectOptions(valueSelects()[1], 'kills');
    await user.selectOptions(valueSelects()[3], 'efficiency');
    expect(saved?.[0]).toStrictEqual({ ...RECEPTION, values: ['total', 'kills', 'errors', 'efficiency'] });
    await user.click(within(cards()[0]).getByRole('button', { name: 'Default values' }));
    expect(saved?.[0]).toStrictEqual(RECEPTION);
    // Choosing the report's four by hand is the same as the defaults.
    await user.selectOptions(valueSelects()[1], 'kills');
    await user.selectOptions(valueSelects()[1], 'totalPct');
    expect(saved?.[0]).toStrictEqual(RECEPTION);
    expect(within(cards()[0]).queryByRole('button', { name: 'Default values' })).toBeNull();
  });

  it('names a view after its choices until the coach types a name, and again when the name is cleared', async () => {
    const user = await open();
    await user.click(chip('Rotation', 'Setter back row (3 attackers)'));
    await user.click(chip('Rotation', 'Draw together'));
    await user.click(chip('Role', 'OH'));
    expect(labelField().value).toBe('');
    expect(labelField().placeholder).toBe('After reception · Setter back row (3 attackers) · Outside hitter');
    expect(saved?.[0].label).toBe('');

    fireEvent.change(labelField(), { target: { value: 'My outsides ' } });
    fireEvent.blur(labelField());
    expect(saved?.[0].label).toBe('My outsides ');
    await user.click(chip('Role', 'All'));
    expect(saved?.[0].label).toBe('My outsides ');
    expect(labelField().value).toBe('My outsides ');

    fireEvent.change(labelField(), { target: { value: '' } });
    fireEvent.blur(labelField());
    expect(saved?.[0].label).toBe('');
    expect(labelField().placeholder).toBe('After reception · Setter back row (3 attackers)');
  });

  it('adds, duplicates, moves and deletes views', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: /Add zone analysis view/ }));
    expect(saved).toHaveLength(3);
    expect(saved?.[2]).toMatchObject({ label: '', phase: 'all', mode: 'served', grid: 6 });
    expect(saved?.[2].id).toMatch(/^zone-view-[\w-]+$/);
    expect(labelField(2).placeholder).toBe('All attacks');

    await user.click(chip('Role', 'OPP', 2));
    fireEvent.change(labelField(2), { target: { value: 'Opposite' } });
    fireEvent.blur(labelField(2));
    await user.click(within(cards()[2]).getByRole('button', { name: 'Duplicate' }));
    expect(saved).toHaveLength(4);
    expect(saved?.[3]).toMatchObject({ label: 'Opposite (4)', roles: ['opposite'] });
    expect(saved?.[3].id).not.toBe(saved?.[2].id);
    expect(saved?.[3].roles).not.toBe(saved?.[2].roles);
    // A view named after its choices stays so when duplicated.
    await user.click(within(cards()[0]).getByRole('button', { name: 'Duplicate' }));
    expect(saved?.[4]).toMatchObject({ label: '', phase: 'reception' });

    await user.click(within(cards()[2]).getByRole('button', { name: 'Move up' }));
    expect(saved?.map((view) => view.label || view.id.slice(0, 9))).toEqual(['reception', 'Opposite', 'transitio', 'Opposite (4)', 'zone-view']);
    await user.click(within(cards()[0]).getByRole('button', { name: 'Move down' }));
    expect(saved?.[0].label).toBe('Opposite');
    expect((within(cards()[0]).getByRole('button', { name: 'Move up' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(cards()[4]).getByRole('button', { name: 'Move down' }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(within(cards()[0]).getByRole('button', { name: 'Delete' }));
    expect(saved).toHaveLength(4);
    expect(saved?.[0].id).toBe('reception');
    // The last view cannot be deleted.
    for (let left = 4; left > 1; left -= 1) await user.click(within(cards()[0]).getByRole('button', { name: 'Delete' }));
    expect(saved).toHaveLength(1);
    expect((within(cards()[0]).getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('does not bring a deleted view back when its name is handed over late', async () => {
    await open();
    // Typed with no pause and no blur (a tap on a button does not always take the focus off the field).
    fireEvent.change(labelField(0), { target: { value: 'Typed just now' } });
    fireEvent.click(within(cards()[0]).getByRole('button', { name: 'Delete' }));
    expect(cards()).toHaveLength(1);
    expect(saved).toHaveLength(1);
    expect(saved?.[0].id).toBe('transition');
    expect(saved?.[0].label).not.toBe('Typed just now');
  });

  it('lists only the stored views it can read, and keeps the chip of a choice the matches no longer hold', async () => {
    await open([
      { id: 'broken', label: 'Broken', phase: 'nope' } as unknown as ReportZoneViewConfig,
      { id: 'kept', label: 'Kept', phase: 'all', mode: 'classic', grid: 9, playerKeys: ['gone'], setNumbers: [5], roles: ['libero'] },
    ]);
    expect(cards()).toHaveLength(1);
    expect(labelField().value).toBe('Kept');
    expect(pressed('Attacker')).toEqual(['#?']);
    expect(pressed('Set')).toEqual(['5']);
    expect(pressed('Role')).toEqual(['L']);
  });
});
