// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useMemo, useState } from 'react';
import { applyVideoSequence, moveInVideoSequence, readVideoSequence, saveVideoSequence } from './video-sequence';

/** The order of the actions chosen by hand, remembered on this device for each project. */
export function useVideoSequence<E>(scope: string, idOf: (entry: E) => string) {
  const [sequence, setSequence] = useState<string[] | null>(() => readVideoSequence(scope));
  const apply = useCallback((entries: E[]) => applyVideoSequence(entries, sequence, idOf), [sequence, idOf]);
  const replace = useCallback((next: string[] | null) => {
    saveVideoSequence(scope, next);
    setSequence(next);
  }, [scope]);
  /** Moves one action by a place in the list as it is shown now. */
  const move = useCallback((shown: readonly E[], entry: E, delta: -1 | 1) => {
    const next = moveInVideoSequence(shown.map(idOf), idOf(entry), delta);
    if (next) replace(next);
  }, [idOf, replace]);
  const reset = useCallback(() => replace(null), [replace]);
  return useMemo(() => ({ isCustom: sequence !== null, apply, move, reset }), [sequence, apply, move, reset]);
}
