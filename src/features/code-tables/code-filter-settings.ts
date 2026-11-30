// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Settings > Analysis: whether the Base and Combination filters show only the codes found in
// the chosen data (default) or every code of the team tables. Kept in this browser, like the
// other analysis rules.

const STORAGE_KEY = 'openvolleyscout.codeFilterSettings';

export interface CodeFilterSettings {
  /** Show only the codes present in the chosen data. */
  onlyCodesInData: boolean;
}

export const DEFAULT_CODE_FILTER_SETTINGS: Readonly<CodeFilterSettings> = { onlyCodesInData: true };

let current: CodeFilterSettings | null = null;
const listeners = new Set<() => void>();

export function getCodeFilterSettings(): CodeFilterSettings {
  if (current) return current;
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
    const parsed = raw ? JSON.parse(raw) as Partial<CodeFilterSettings> : null;
    current = { onlyCodesInData: typeof parsed?.onlyCodesInData === 'boolean' ? parsed.onlyCodesInData : true };
  } catch {
    current = { ...DEFAULT_CODE_FILTER_SETTINGS };
  }
  return current;
}

export function setCodeFilterSettings(patch: Partial<CodeFilterSettings>): void {
  const next = { ...getCodeFilterSettings(), ...patch };
  current = next;
  try {
    if (typeof window !== 'undefined') {
      if (next.onlyCodesInData === DEFAULT_CODE_FILTER_SETTINGS.onlyCodesInData) window.localStorage.removeItem(STORAGE_KEY);
      else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Private mode: the choice lasts until the page closes.
  }
  listeners.forEach((listener) => listener());
}

export function subscribeCodeFilterSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** For tests: forget the cached value. */
export function resetCodeFilterSettingsCache(): void {
  current = null;
}
