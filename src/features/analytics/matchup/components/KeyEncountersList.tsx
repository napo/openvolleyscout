// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import type { KeyEncounter } from '../model/incastro';
import { MatchupMessageList } from './MatchupMessageList';
import type { MatchupText } from './matchup-text';

interface KeyEncountersListProps {
  encounters: readonly KeyEncounter[];
  text: MatchupText;
  /** How many are shown before "Show all". Default 5. */
  initialCount?: number;
}

/** The meetings that matter most in the current matchup: who attacks in front of whom, who serves against which rotation. */
export function KeyEncountersList({ encounters, text, initialCount = 5 }: KeyEncountersListProps) {
  const [showAll, setShowAll] = useState(false);
  const { t } = text;
  const shown = showAll ? encounters : encounters.slice(0, initialCount);
  return (
    <section className="matchup-card matchup-encounters" aria-label={t('matchupEncountersTitle')}>
      <h3 className="matchup-card__title">{t('matchupEncountersTitle')}</h3>
      <p className="matchup-card__help">{t('matchupEncountersHelp')}</p>
      <MatchupMessageList messages={shown.map((encounter) => encounter.message)} text={text} emptyText={t('matchupEncountersEmpty')} />
      {encounters.length > initialCount && (
        <button type="button" className="btn-secondary btn-small" onClick={() => setShowAll((value) => !value)} aria-expanded={showAll}>
          {showAll ? t('matchupShowFewer') : t('matchupShowAll', { count: encounters.length })}
        </button>
      )}
    </section>
  );
}
