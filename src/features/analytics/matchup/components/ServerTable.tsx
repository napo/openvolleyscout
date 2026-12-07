// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MatchupAnalysis, ServerRow } from '../model/incastro';
import type { TeamId } from '../model/types';
import type { MatchupText } from './matchup-text';

interface ServerTableProps {
  analysis: Pick<MatchupAnalysis, 'serverTable'>;
  text: MatchupText;
  /** The phase shown on the court: its row is marked. */
  selectedPhase?: number;
  onSelectPhase?: (phaseIndex: number) => void;
}

const percentOf = (ratio: number | null, text: MatchupText): string => (ratio === null ? '-' : `${text.formatNumber(ratio * 100, 0)}%`);

/** "Who serves against whom": for each team, the six rotations in the order they serve, with the rotation that receives. */
export function ServerTable({ analysis, text, selectedPhase, onSelectPhase }: ServerTableProps) {
  const { t } = text;
  const other = (team: TeamId): TeamId => (team === 'A' ? 'B' : 'A');

  const table = (team: TeamId, rows: readonly ServerRow[]) => (
    <div className="matchup-table-scroll" key={team}>
      <table className="matchup-table" data-server-table={team}>
        <caption>{t('matchupServerTableCaption', { team: text.teamName(team) })}</caption>
        <thead>
          <tr>
            <th scope="col">{t('matchupServerColServer')}</th>
            <th scope="col" title={t('matchupServerColAgainstHelp', { team: text.teamName(other(team)) })}>{t('matchupServerColAgainst')}</th>
            <th scope="col" title={t('matchupServerColServeHelp')}>{t('matchupServerColServe')}</th>
            <th scope="col" title={t('matchupServerColReceptionHelp')}>{t('matchupServerColReception')}</th>
            <th scope="col" title={t('matchupServerColCountHelp')}>{t('matchupServerColCount')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const server = row.serverKey ? text.playerLabel(team, row.serverKey) : t('matchupServerUnknown');
            const label = `${text.rotationOf(row.ownRotation)} ${server}`;
            const selected = selectedPhase === row.phaseIndex;
            return (
              <tr
                key={row.phaseIndex}
                data-phase-row={row.phaseIndex}
                className={[onSelectPhase ? 'matchup-table__row--tap' : '', selected ? 'is-selected' : ''].filter(Boolean).join(' ') || undefined}
                aria-current={selected ? 'true' : undefined}
                // The whole row is the tap target on a phone; the button stays for the keyboard.
                onClick={onSelectPhase ? () => onSelectPhase(row.phaseIndex) : undefined}
              >
                <th scope="row">
                  {onSelectPhase ? (
                    <button type="button" className="matchup-link-button" title={t('matchupServerShowPhase')}>
                      {label}
                    </button>
                  ) : label}
                </th>
                <td>{text.rotationOf(row.againstRotation)}</td>
                <td title={row.serverMeetsMinimum ? undefined : t('matchupServerFewServes', { serves: text.count('serves', row.servesInRotation) })}>
                  {percentOf(row.serverEfficiency, text)}
                </td>
                <td>{percentOf(row.againstReceptionEfficiency, text)}</td>
                <td>{text.formatNumber(row.visits, 0)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <section className="matchup-card matchup-servers" aria-label={t('matchupServerTableTitle')}>
      <h3 className="matchup-card__title">{t('matchupServerTableTitle')}</h3>
      <p className="matchup-card__help">{t('matchupServerTableHelp')}</p>
      {table('A', analysis.serverTable.A)}
      {table('B', analysis.serverTable.B)}
    </section>
  );
}
