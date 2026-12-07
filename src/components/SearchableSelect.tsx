// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import './searchable-select.css';

export interface SearchableSelectOption {
  value: string;
  label: string;
}

interface SearchableSelectProps {
  id?: string;
  value: string;
  options: readonly SearchableSelectOption[];
  onChange: (value: string) => void;
  /** The line that stands for "nothing chosen" (value ""): the first one of the list, and the hint of the empty field. */
  emptyLabel?: string;
  /** What the field says while it is empty and the list is closed (defaults to the empty line). */
  placeholder?: string;
  /** The text of "no result" when what was typed matches nothing. */
  noResultsLabel?: string;
  className?: string;
  ariaLabel?: string;
}

/** Lower case, without accents: "Cô" finds "Côte", "ö" finds "o". */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/**
 * A list to choose from that can also be typed into: the full list opens on a tap or on focus, and what is
 * typed narrows it (any part of the name, accents ignored). Arrow keys move, Enter chooses, Escape closes.
 * It looks like the other selects of the app and stays usable with the keyboard and a screen reader.
 */
export function SearchableSelect({ id, value, options, onChange, emptyLabel, placeholder, noResultsLabel, className, ariaLabel }: SearchableSelectProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listId = `${inputId}-list`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selected = options.find((option) => option.value === value);
  const typing = query.trim() !== '';

  const items = useMemo<SearchableSelectOption[]>(() => {
    const needle = fold(query);
    const found = needle ? options.filter((option) => fold(option.label).includes(needle)) : [...options];
    return emptyLabel !== undefined && !needle ? [{ value: '', label: emptyLabel }, ...found] : found;
  }, [options, query, emptyLabel]);

  const close = () => { setOpen(false); setQuery(''); };

  const choose = (next: string) => {
    onChange(next);
    close();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open]);

  // The line of the chosen team (or the first one) is the active one when the list opens.
  useEffect(() => {
    if (!open) return;
    const index = typing ? 0 : Math.max(0, items.findIndex((item) => item.value === value));
    setActive(index);
    // Only when the list opens or the typed text changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) { setOpen(true); return; }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (items.length === 0 ? 0 : (current + step + items.length) % items.length));
    } else if (event.key === 'Enter') {
      if (open && items[active]) { event.preventDefault(); choose(items[active].value); }
    } else if (event.key === 'Escape') {
      if (open) { event.preventDefault(); close(); }
    } else if (event.key === 'Tab') {
      close();
    }
  };

  const shown = open ? query : selected?.label ?? '';

  return (
    <div className={`searchable-select${className ? ` ${className}` : ''}`} ref={rootRef}>
      <input
        id={inputId}
        type="text"
        role="combobox"
        className="form-select searchable-select__input"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && items[active] ? `${listId}-${active}` : undefined}
        aria-label={ariaLabel}
        autoComplete="off"
        spellCheck={false}
        placeholder={open ? selected?.label ?? emptyLabel : placeholder ?? emptyLabel}
        value={shown}
        onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
        onFocus={(event) => { setOpen(true); event.currentTarget.select(); }}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      <span className="searchable-select__arrow" aria-hidden="true" />
      {open ? (
        <ul id={listId} ref={listRef} role="listbox" className="searchable-select__list">
          {items.length === 0 ? (
            <li className="searchable-select__empty" role="presentation">{noResultsLabel ?? '-'}</li>
          ) : items.map((item, index) => (
            <li
              key={`${item.value}:${index}`}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={item.value === value}
              data-active={index === active ? 'true' : undefined}
              className={`searchable-select__option${item.value === value ? ' is-selected' : ''}${item.value === '' ? ' is-empty' : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose(item.value)}
            >
              {item.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
