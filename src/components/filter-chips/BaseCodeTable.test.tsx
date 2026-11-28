// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@src/i18n';
import { BaseCodeTable, codeGridColumns } from './FilterChips';

afterEach(cleanup);

const renderTable = (codes: string[]) => render(
  <I18nProvider><BaseCodeTable allLabel="All" codes={codes} selected={[]} onChange={() => undefined} /></I18nProvider>,
);

describe('base code table', () => {
  it('lists the bases (K..) first under their heading, then the combinations', () => {
    const { container } = renderTable(['C5', 'K1', 'K2', 'X5']);
    expect(screen.getByText('Bases')).toBeTruthy();
    expect(screen.getByText('Combinations')).toBeTruthy();
    const order = [...container.querySelectorAll('.filter-chips__base-heading, .filter-chips__chip--letter')].map((cell) => cell.textContent);
    expect(order).toEqual(['Bases', 'K', 'Combinations', 'C', 'X']);
  });

  it('shows no headings when the codes are of one kind only', () => {
    renderTable(['K1', 'KC']);
    expect(screen.queryByText('Bases')).toBeNull();
    expect(screen.queryByText('Combinations')).toBeNull();
  });
});

describe('base code table with a choice missing from the codes', () => {
  it('still shows a chip for the chosen code, marked as chosen', () => {
    render(
      <I18nProvider><BaseCodeTable allLabel="All" codes={['K1']} selected={['K9']} onChange={() => undefined} /></I18nProvider>,
    );
    const chip = screen.getByRole('button', { name: 'K9' });
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'K1' }).getAttribute('aria-pressed')).toBe('false');
  });
});

const many = ['C5', 'C6', 'CD', 'CF', 'X1', 'X2', 'X3', 'X4', 'XF'];

describe('base code table letter menus', () => {
  it('shows menus only with several letters and more than 8 codes', () => {
    const { container, unmount } = renderTable(many);
    expect(container.querySelectorAll('[aria-expanded]').length).toBe(2);
    expect(screen.queryByRole('button', { name: 'C5' })).toBeNull();
    unmount();
    const small = renderTable(many.slice(0, 8));
    expect(small.container.querySelectorAll('[aria-expanded]').length).toBe(0);
    expect(screen.getByRole('button', { name: 'C5' })).toBeTruthy();
    small.unmount();
    const single = renderTable(Array.from({ length: 12 }, (_, index) => `K${index + 1}`));
    expect(single.container.querySelectorAll('[aria-expanded]').length).toBe(0);
    expect(screen.getByRole('button', { name: 'K12' })).toBeTruthy();
  });

  it('opens one letter at a time and closes it on a second click', () => {
    renderTable(many);
    const c = screen.getByRole('button', { name: 'C' });
    const x = screen.getByRole('button', { name: 'X' });
    fireEvent.click(c);
    expect(c.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'C5' })).toBeTruthy();
    fireEvent.click(x);
    expect(c.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'C5' })).toBeNull();
    expect(screen.getByRole('button', { name: 'X1' })).toBeTruthy();
    fireEvent.click(x);
    expect(screen.queryByRole('button', { name: 'X1' })).toBeNull();
  });

  it('shows how many codes are chosen on a closed letter', () => {
    render(<I18nProvider><BaseCodeTable allLabel="All" codes={many} selected={['C5', 'CD']} onChange={() => undefined} /></I18nProvider>);
    const c = screen.getByRole('button', { name: /^C/ });
    expect(c.getAttribute('aria-expanded')).toBe('false');
    expect(c.className).toContain('is-active');
    expect(c.querySelector('.filter-chips__count')?.textContent).toBe('2');
  });

  it('has a whole-letter chip that takes the letter', () => {
    const onChange = vi.fn();
    render(<I18nProvider><BaseCodeTable allLabel="All" codes={many} selected={[]} onChange={onChange} /></I18nProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'X' }));
    fireEvent.click(screen.getByRole('button', { name: 'All X' }));
    expect(onChange).toHaveBeenLastCalledWith(['X1', 'X2', 'X3', 'X4', 'XF']);
  });

  it('still lets a chosen code that is no longer offered be removed', () => {
    const onChange = vi.fn();
    render(<I18nProvider><BaseCodeTable allLabel="All" codes={many} selected={['X9']} onChange={onChange} /></I18nProvider>);
    fireEvent.click(screen.getByRole('button', { name: /^X/ }));
    fireEvent.click(screen.getByRole('button', { name: 'X9' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});

describe('base code grid columns', () => {
  it('uses at most 4 rows with at least 6 columns', () => {
    expect([5, 12, 24, 30, 33].map(codeGridColumns)).toEqual([6, 6, 6, 8, 9]);
  });

  it('passes the column count to the grid', () => {
    const { container } = renderTable(Array.from({ length: 30 }, (_, index) => `K${index.toString(36)}`));
    const grid = container.querySelector<HTMLElement>('.filter-chips__code-grid');
    expect(grid?.style.getPropertyValue('--code-grid-columns')).toBe('8');
  });
});
