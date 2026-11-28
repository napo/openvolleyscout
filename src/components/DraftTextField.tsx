// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';

/**
 * Text fields that keep what is typed to themselves and hand it to their owner after a short pause,
 * on blur and on unmount, so a costly owner (a report rebuilt on every change) never slows typing.
 */
export const DRAFT_COMMIT_DELAY_MS = 300;

const pendingDrafts = new Set<() => void>();
let pagehideListening = false;

/** Hands every typed but not yet handed text to its owner now, synchronously. */
export function flushDraftFields(): void {
  for (const commit of [...pendingDrafts]) commit();
}

function listenForPagehide() {
  if (pagehideListening || typeof window === 'undefined') return;
  pagehideListening = true;
  // Capture phase: runs before the owners' own pagehide saves.
  window.addEventListener('pagehide', flushDraftFields, true);
}

export interface DraftValue<T> {
  draft: T;
  /** Changes the typed value and schedules the hand-over. */
  change: (next: T) => void;
  /** Changes the value and hands it over at once (deleting a row, for example). */
  changeNow: (next: T) => void;
  commit: () => void;
  onFocus: () => void;
  onBlur: (event?: FocusEvent<HTMLElement>) => void;
}

/**
 * A local copy of `value`. `valueKey` tells when the owner's value really changed (arrays and tables
 * are rebuilt on every render); while the field is focused and holds unsent typing, owner changes
 * are ignored, otherwise the copy follows the owner (reset, duplicate, restore).
 */
export function useDraftValue<T>(value: T, onCommit: (value: T) => void, { valueKey = String(value), delay = DRAFT_COMMIT_DELAY_MS }: { valueKey?: string; delay?: number } = {}): DraftValue<T> {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const dirtyRef = useRef(false);
  const focusedRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const valueRef = useRef(value);
  valueRef.current = value;

  // Before paint, and before any pending hand-over timer can run: a reset never shows the old text,
  // and a slow owner render cannot put an older value over newer typing.
  useLayoutEffect(() => {
    if (focusedRef.current && dirtyRef.current) return;
    dirtyRef.current = false;
    draftRef.current = valueRef.current;
    setDraft(valueRef.current);
  }, [valueKey]);

  const commit = useCallback(() => {
    if (timerRef.current !== undefined) { window.clearTimeout(timerRef.current); timerRef.current = undefined; }
    pendingDrafts.delete(commit);
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    onCommitRef.current(draftRef.current);
  }, []);

  const change = useCallback((next: T) => {
    draftRef.current = next;
    dirtyRef.current = true;
    setDraft(next);
    listenForPagehide();
    pendingDrafts.add(commit);
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(commit, delay);
  }, [commit, delay]);

  const changeNow = useCallback((next: T) => {
    draftRef.current = next;
    dirtyRef.current = true;
    setDraft(next);
    commit();
  }, [commit]);

  // Leaving the editor (or the field disappearing) never loses the last characters.
  useEffect(() => commit, [commit]);

  const onFocus = useCallback(() => { focusedRef.current = true; }, []);
  const onBlur = useCallback((event?: FocusEvent<HTMLElement>) => {
    // Moving between the inputs of one list or table keeps it focused.
    const next = event?.relatedTarget;
    if (event && next instanceof Node && event.currentTarget.contains(next)) return;
    focusedRef.current = false;
    commit();
  }, [commit]);

  return { draft, change, changeNow, commit, onFocus, onBlur };
}

type CommonProps = { value: string; onCommit: (value: string) => void; delay?: number };
type InputProps = CommonProps & { multiline?: false } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'defaultValue'>;
type TextareaProps = CommonProps & { multiline: true } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'defaultValue'>;

/** An input (or a textarea with `multiline`) that shows each key at once and hands the text over later. */
export function DraftTextField(props: InputProps | TextareaProps) {
  const { value, onCommit, delay, multiline, onFocus, onBlur, ...rest } = props;
  const field = useDraftValue(value, onCommit, { delay });
  const handlers = {
    onFocus: (event: FocusEvent<HTMLInputElement & HTMLTextAreaElement>) => { field.onFocus(); onFocus?.(event); },
    onBlur: (event: FocusEvent<HTMLInputElement & HTMLTextAreaElement>) => { field.onBlur(); onBlur?.(event); },
  };
  if (multiline) {
    return <textarea {...(rest as TextareaHTMLAttributes<HTMLTextAreaElement>)} {...handlers} value={field.draft} onChange={(event) => field.change(event.target.value)} />;
  }
  return <input {...(rest as InputHTMLAttributes<HTMLInputElement>)} {...handlers} value={field.draft} onChange={(event) => field.change(event.target.value)} />;
}
