// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TeamId } from '../model/types';
import type { MatchupText } from './matchup-text';

interface FirstServeSwitchProps {
  /** Who serves first: 'A' = the team that chooses starts the set serving, 'B' = it starts receiving. Null = not decided yet. */
  value: TeamId | null;
  /** Without it the switch only shows how the set starts. */
  onChange?: (firstServe: TeamId) => void;
  text: MatchupText;
}

/**
 * How the set starts, seen from the team that chooses: "Serve" (it serves first) or "Receive"
 * (the other team serves first). It is the first serve of the set, said the way a coach says it;
 * the caption under it names the team that serves.
 */
export function FirstServeSwitch({ value, onChange, text }: FirstServeSwitchProps) {
  const { t } = text;
  const caption = value === 'A'
    ? t('matchupSwitchCaptionServe', { aName: text.teamName('A') })
    : value === 'B'
      ? t('matchupSwitchCaptionReceive', { bName: text.teamName('B') })
      : t('matchupSwitchCaptionNone');
  const option = (team: TeamId, label: string) => (
    <button
      type="button"
      className={`matchup-switch__option${value === team ? ' is-selected' : ''}`}
      aria-pressed={value === team}
      disabled={!onChange}
      data-first-serve-option={team}
      onClick={() => { if (value !== team) onChange?.(team); }}
    >
      {label}
    </button>
  );
  return (
    <div className="matchup-switch" role="group" aria-label={t('matchupFirstServeLabel')} data-first-serve-choice={value ?? 'none'} data-read-only={onChange ? undefined : 'true'}>
      <span className="matchup-switch__label">{t('matchupSwitchLabel')}</span>
      <div className="matchup-switch__options">
        {option('A', t('matchupSwitchServe'))}
        {option('B', t('matchupSwitchReceive'))}
      </div>
      <p className="matchup-switch__caption" aria-live="polite" data-first-serve-caption="true">{caption}</p>
    </div>
  );
}
