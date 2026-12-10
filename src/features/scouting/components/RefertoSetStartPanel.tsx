// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StartingLineup } from '@src/domain/lineup/types';
import type { Team } from '@src/domain/roster/types';
import { useTranslation } from '@src/i18n';
import { HalfCourt } from '@src/features/import/referto/HalfCourt';
import { isUnscoutedTeam } from '../model/unscouted-team';
import '@src/features/import/referto/referto-wizard.css';

function LineupColumn({ team, lineup, serving }: { team: Team; lineup: StartingLineup; serving: boolean }) {
  const { t } = useTranslation();
  // Positions I-VI in order: the starter of each, by jersey number.
  const jerseys = [1, 2, 3, 4, 5, 6].map((position) => {
    const slot = lineup.slots.find((entry) => entry.courtPosition === position);
    return team.players.find((player) => player.id === slot?.playerId)?.jerseyNumber ?? '';
  });
  const setterPlayer = team.players.find((player) => player.id === lineup.setterPlayerId);
  const nameOf = (player: { firstName?: string; lastName?: string }) => `${player.lastName ?? ''} ${player.firstName ?? ''}`.trim();
  const setters = new Map<number, string>(setterPlayer ? [[setterPlayer.jerseyNumber, nameOf(setterPlayer)]] : []);
  const liberos = new Map<number, string>(team.players.filter((player) => player.isLibero).map((player) => [player.jerseyNumber, nameOf(player)]));
  return (
    <section aria-label={team.name} className="referto-set-start__team">
      <h2>{team.name}</h2>
      {isUnscoutedTeam(team) ? <p className="form-hint">{t('refertoWizardNotScouted')}</p> : (
        <figure className="setup-referto-wizard__lineup">
          <p className="setup-referto-wizard__phase">{t(serving ? 'serve' : 'receive')}</p>
          <HalfCourt lineup={jerseys} setters={setters} liberos={liberos} label={`${team.name} - ${t(serving ? 'serve' : 'receive')}`} />
        </figure>
      )}
    </section>
  );
}

/** The set starts from the scoresheet: both starting lineups and the first serve are shown, the scout starts. */
export function RefertoSetStartPanel({ setNumber, homeTeam, awayTeam, home, away, servingTeam, onStart, onBack }: {
  setNumber: number;
  homeTeam: Team;
  awayTeam: Team;
  home: StartingLineup;
  away: StartingLineup;
  servingTeam: 'home' | 'away';
  onStart: () => void;
  onBack: () => void;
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
      <button type="button" className="btn-secondary" onClick={onBack}>{t('back')}</button>
    </section>
  );
}
