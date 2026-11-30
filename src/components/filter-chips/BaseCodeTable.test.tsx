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
    const order = [...container.querySelectorAll('.filter-chips__base-heading, .filter-chips__chip--letter')]
      .map((cell) => cell.getAttribute('aria-label') ?? cell.textContent);
    expect(order).toEqual(['Bases', 'Setter call', 'Combinations', 'Combination C', 'Combination X']);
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
    const c = screen.getByRole('button', { name: 'Combination C' });
    const x = screen.getByRole('button', { name: 'Combination X' });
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
    const c = screen.getByRole('button', { name: 'Combination C' });
    expect(c.getAttribute('aria-expanded')).toBe('false');
    expect(c.className).toContain('is-active');
    expect(c.querySelector('.filter-chips__count')?.textContent).toBe('2');
  });

  it('has a whole-letter chip that takes the letter', () => {
    const onChange = vi.fn();
    render(<I18nProvider><BaseCodeTable allLabel="All" codes={many} selected={[]} onChange={onChange} /></I18nProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Combination X' }));
    fireEvent.click(screen.getByRole('button', { name: 'All X' }));
    expect(onChange).toHaveBeenLastCalledWith(['X1', 'X2', 'X3', 'X4', 'XF']);
  });

  it('still lets a chosen code that is no longer offered be removed', () => {
    const onChange = vi.fn();
    render(<I18nProvider><BaseCodeTable allLabel="All" codes={many} selected={['X9']} onChange={onChange} /></I18nProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Combination X' }));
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

describe('base code table names and tooltips', () => {
  it('names the K row by its meaning and says which code letter it is', () => {
    renderTable(['K1', 'K7']);
    const letter = screen.getByRole('button', { name: 'Setter call' });
    expect(letter.getAttribute('title')).toBe('K code');
    expect(letter.textContent).toContain('Setter call');
  });

  it('keeps the other letters and the digits as they are', () => {
    const { container } = renderTable(['X5', 'X6']);
    const letter = screen.getByRole('button', { name: 'Combination X' });
    expect(letter.firstChild?.textContent).toBe('X');
    expect(letter.getAttribute('title')).toBe('X code');
    expect([...container.querySelectorAll('.filter-chips__chip--code')].map((chip) => chip.firstChild?.textContent)).toEqual(['5', '6']);
  });

  it('explains a code only with its table entry, and a code without one by the code alone', () => {
    const definitions = new Map([
      ['K1', { section: 'setterCalls' as const, code: 'K1', description: '1 TEMPO' }],
      ['X5', { section: 'attackCombinations' as const, code: 'X5', description: 'Fast', startZone: 4, ballType: 'Q', targetAttacker: 'F' }],
      ['X9', null],
    ]);
    render(<I18nProvider><BaseCodeTable allLabel="All" codes={['K1', 'X5', 'X9']} definitions={definitions} selected={[]} onChange={() => undefined} /></I18nProvider>);
    const k1 = screen.getByRole('button', { name: 'K1' });
    expect(k1.getAttribute('title')).toBe('K1 - 1 TEMPO');
    expect(document.getElementById(k1.getAttribute('aria-describedby') ?? '')?.textContent).toBe('K1 - 1 TEMPO');
    expect(screen.getByRole('button', { name: 'X5' }).getAttribute('title')).toBe('X5 - Fast · Zone 4 · Ball type Q · Attacker F');
    const x9 = screen.getByRole('button', { name: 'X9' });
    expect(x9.getAttribute('title')).toBe('X9');
    expect(x9.getAttribute('aria-describedby')).toBeNull();
  });
});
