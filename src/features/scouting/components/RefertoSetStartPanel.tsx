// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StartingLineup } from '@src/domain/lineup/types';
import type { Team } from '@src/domain/roster/types';
import { useTranslation } from '@src/i18n';
import { isUnscoutedTeam } from '../model/unscouted-team';
import '@src/features/import/referto/referto-wizard.css';

function LineupColumn({ team, lineup, serving }: { team: Team; lineup: StartingLineup; serving: boolean }) {
  const { t } = useTranslation();
  return (
    <section aria-label={team.name} className="referto-set-start__team">
      <h2>{team.name}{serving ? ` - ${t('refertoSetStartServes')}` : ''}</h2>
      {isUnscoutedTeam(team) ? <p className="form-hint">{t('refertoWizardNotScouted')}</p> : (
        <ol className="referto-set-start__lineup">
          {lineup.slots.map((slot) => {
            const player = team.players.find((entry) => entry.id === slot.playerId);
            return (
              <li key={slot.courtPosition}>
                <strong>{slot.courtPosition}</strong> #{player?.jerseyNumber ?? '?'} {player?.lastName ?? ''}
                {lineup.setterPlayerId && lineup.setterPlayerId === slot.playerId ? ` (${t('refertoWizardSetter')})` : ''}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** The set starts from the scoresheet: both starting lineups and the first serve are shown, the scout starts. */
export function RefertoSetStartPanel({ setNumber, homeTeam, awayTeam, home, away, servingTeam, onStart, onManual }: {
  setNumber: number;
  homeTeam: Team;
  awayTeam: Team;
  home: StartingLineup;
  away: StartingLineup;
  servingTeam: 'home' | 'away';
  onStart: () => void;
  onManual: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="set-setup-stage referto-set-start">
      <h1>{t('setLabel', { setNumber })}</h1>
      <p className="form-hint">{t('refertoSetStartHint')}</p>
      <div className="referto-set-start__teams">
        <LineupColumn team={homeTeam} lineup={home} serving={servingTeam === 'home'} />
        <LineupColumn team={awayTeam} lineup={away} serving={servingTeam === 'away'} />
      </div>
      <button type="button" className="btn-primary" onClick={onStart}>{t('refertoSetStartButton')}</button>
      <button type="button" className="btn-secondary" onClick={onManual}>{t('refertoSetStartManual')}</button>
    </section>
  );
}
