// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo } from 'react';
import { useTranslation } from '@src/i18n';
import { createMatchupText, type MatchupText, type MatchupTextContext } from './matchup-text';

/**
 * The text helper of the matchup screens, bound to the language of the app: sentences of the
 * module, numbers with the decimal separator of the language, role and rotation labels.
 * Pass the names and the athletes of the two teams to have them written in the sentences.
 */
export function useMatchupText(context?: MatchupTextContext): MatchupText {
  const { t, locale } = useTranslation();
  const names = context?.names;
  const players = context?.players;
  const nameA = names?.A;
  const nameB = names?.B;
  const playersA = players?.A;
  const playersB = players?.B;
  return useMemo(
    () => createMatchupText(t, locale, {
      names: nameA !== undefined && nameB !== undefined ? { A: nameA, B: nameB } : undefined,
      players: { A: playersA, B: playersB },
    }),
    [t, locale, nameA, nameB, playersA, playersB],
  );
}
