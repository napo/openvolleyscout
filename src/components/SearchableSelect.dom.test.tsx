// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SearchableSelect } from './SearchableSelect';

const OPTIONS = [
  { value: 'a', label: 'Allianz MTV Stuttgart' },
  { value: 'b', label: 'SSC Palmberg Schwerin' },
  { value: 'c', label: 'Côte Volley' },
];

function Harness({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <SearchableSelect id="team" value={value} onChange={setValue} options={OPTIONS} emptyLabel="Choose a team" noResultsLabel="Nothing" />
      <output data-testid="value">{value}</output>
    </>
  );
}

const field = () => screen.getByRole('combobox') as HTMLInputElement;
const names = () => screen.queryAllByRole('option').map((option) => option.textContent);

afterEach(cleanup);

describe('SearchableSelect', () => {
  it('opens the whole list on focus, with the empty line first, and chooses with a tap', () => {
    render(<Harness />);
    fireEvent.focus(field());
    expect(names()).toEqual(['Choose a team', ...OPTIONS.map((option) => option.label)]);
    fireEvent.click(screen.getByRole('option', { name: 'SSC Palmberg Schwerin' }));
    expect(screen.getByTestId('value').textContent).toBe('b');
    expect(field().value).toBe('SSC Palmberg Schwerin');
    expect(names()).toEqual([]);
  });

  it('narrows the list by any part of the name, ignoring case and accents', () => {
    render(<Harness />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: 'cote' } });
    expect(names()).toEqual(['Côte Volley']);
    fireEvent.change(field(), { target: { value: 'PALM' } });
    expect(names()).toEqual(['SSC Palmberg Schwerin']);
    fireEvent.change(field(), { target: { value: 'zzz' } });
    expect(names()).toEqual([]);
    expect(screen.getByText('Nothing')).toBeTruthy();
  });

  it('works with the keyboard: arrows move, Enter chooses, Escape closes without choosing', () => {
    render(<Harness />);
    fireEvent.focus(field());
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(screen.getByTestId('value').textContent).toBe('b');
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: 'allianz' } });
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(names()).toEqual([]);
    expect(screen.getByTestId('value').textContent).toBe('b');
    expect(field().value).toBe('SSC Palmberg Schwerin');
  });

  it('typing then Enter picks the first match, and the empty line clears the choice', () => {
    render(<Harness initial="a" />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: 'schw' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(screen.getByTestId('value').textContent).toBe('b');
    fireEvent.focus(field());
    fireEvent.click(screen.getByRole('option', { name: 'Choose a team' }));
    expect(screen.getByTestId('value').textContent).toBe('');
  });
});
