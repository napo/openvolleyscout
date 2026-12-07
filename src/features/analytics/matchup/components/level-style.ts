// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The colour of a phase for the HTML parts of the Matchup (the phase buttons, the indicator under
// the court, the legend of the wheel): the same colours the SVG drawings use, that is the
// evaluation scale of the app in the palette chosen in the accessibility panel, set inline on each
// element, and the words that say the same thing.

import { useSyncExternalStore, type CSSProperties } from 'react';
import { readAccessibility, subscribeAccessibility } from '@src/lib/accessibility/accessibility';
import type { OutcomeLevel } from '../model/incastro';
import { outcomeLevelStyle } from '../model/svg';
import type { MatchupText } from './matchup-text';

type LevelInput = Pick<OutcomeLevel, 'tone'> & Partial<OutcomeLevel>;

const colorVision = (): string => readAccessibility().colorVision;

/**
 * The colour vision chosen in the accessibility panel. A component that paints levels calls it so
 * that it is drawn again, with the new palette of the evaluation scale, when the choice changes;
 * the value is also a dependency for the drawings it keeps in a memo.
 */
export function useLevelPalette(): string {
  return useSyncExternalStore(subscribeAccessibility, colorVision, colorVision);
}

/** Inline colours of a level, read by the stylesheet: --matchup-level-fill, --matchup-level-ink and --matchup-level-edge. */
export function levelStyleVars(level: LevelInput): CSSProperties {
  const style = outcomeLevelStyle(level);
  return {
    '--matchup-level-fill': style.fill,
    '--matchup-level-ink': style.ink,
    '--matchup-level-edge': style.edge,
  } as CSSProperties;
}

const LEVEL_KEYS = {
  positive: ['matchupLevelPositive1', 'matchupLevelPositive2', 'matchupLevelPositive3'],
  negative: ['matchupLevelNegative1', 'matchupLevelNegative2', 'matchupLevelNegative3'],
} as const;

/** The sign that repeats the tone without colour. */
export const LEVEL_SIGNS = { positive: '+', neutral: '=', negative: '-' } as const;

/** "Goes much better", "Even", "Goes a little worse": the level in plain words; with `withData`, thin data is said too. */
export function levelLabel(level: LevelInput, text: MatchupText, withData = false): string {
  const step = Math.min(3, Math.max(1, level.level ?? 1));
  const label = text.t(level.tone === 'neutral' ? 'matchupLevelNeutral' : LEVEL_KEYS[level.tone][step - 1]);
  return withData && level.lowReliability ? text.t('matchupLevelLowData', { level: label }) : label;
}
