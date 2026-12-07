// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The colour intensity of a phase for the HTML parts of the Matchup (the numbered phase chips, the
// indicator under the court, the legend of the wheel): the same plain colours the SVG drawings
// use, handed to the stylesheet as CSS variables, and the words that say the same thing.

import type { CSSProperties } from 'react';
import type { OutcomeLevel } from '../model/incastro';
import { outcomeLevelStyle } from '../model/svg';
import type { MatchupText } from './matchup-text';

type LevelInput = Pick<OutcomeLevel, 'tone'> & Partial<OutcomeLevel>;

/** CSS variables of a level: --matchup-level-fill, --matchup-level-ink and --matchup-level-edge. */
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
