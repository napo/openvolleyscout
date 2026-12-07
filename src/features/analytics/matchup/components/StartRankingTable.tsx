// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BothServeCasesRanking, StartRanking } from '../model/constraints';
import type { RotationIndex, TeamId } from '../model/types';
import type { MatchupText } from './matchup-text';

interface StartRankingTableProps {
  /** The ranking to show (rankStartsAgainstDistribution). Not needed when `both` is given. */
  rows?: readonly StartRanking[];
  /** Both first-serve cases (rankStartsBothServeCases): the table shows the case of `firstServe` and adds the other one as a column. */
  both?: BothServeCasesRanking;
  /** Who serves first in the case shown. */
  firstServe: TeamId;
  text: MatchupText;
  /** Sets the estimate of the opponent's start rests on; taken from the rows when omitted. */
  sets?: number | null;
  /** True when those sets are too few to trust the estimate. */
  lowSample?: boolean;
  selectedStart?: RotationIndex;
  onSelectStart?: (start: RotationIndex) => void;
}

/**
 * The six starts of the team when the start of the opponent is not known: how many sets out of
 * 100 each start wins on average over the opponent's usual starts, and in the worst case.
 */
export function StartRankingTable({ rows, both, firstServe, text, sets, lowSample, selectedStart, onSelectStart }: StartRankingTableProps) {
  const { t } = text;
  const shown = both ? (firstServe === 'A' ? both.aFirst : both.bFirst) : rows ?? [];
  const otherCase = both ? (firstServe === 'A' ? both.bFirst : both.aFirst) : null;
  const otherTeam: TeamId = firstServe === 'A' ? 'B' : 'A';
  const sampleSets = sets ?? shown[0]?.samples ?? null;
  const labels = (starts: readonly RotationIndex[]): string => starts.map((start) => text.rotationOf(start)).join(', ');
  const whole = (probability: number): string => text.formatNumber(probability * 100, 0);

  if (shown.length === 0) {
    return <p className="matchup-muted">{t('matchupRankingEmpty')}</p>;
  }

  let serveNote: string | null = null;
  if (both) {
    serveNote = both.sameBest
      ? t('matchupRankingSameBest', { start: labels(both.commonBest) })
      : t('matchupRankingDifferentBest', {
        aStart: labels(both.bestAFirst), bStart: labels(both.bestBFirst), aName: text.teamName('A'), bName: text.teamName('B'),
      });
  }

  return (
    <div className="matchup-ranking">
      <div className="matchup-table-scroll">
        <table className="matchup-table matchup-ranking__table">
          <caption>{t('matchupRankingCaption', { team: text.teamName(firstServe) })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('matchupColStart')}</th>
              <th scope="col" title={t('matchupRankingColExpectedHelp', { bName: text.teamName('B') })}>{t('matchupRankingColExpected')}</th>
              <th scope="col" title={t('matchupRankingColWorstHelp', { bName: text.teamName('B') })}>{t('matchupRankingColWorst')}</th>
              {otherCase && <th scope="col" title={t('matchupRankingColOtherHelp')}>{t('matchupRankingColOther', { team: text.teamName(otherTeam) })}</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, index) => {
              const other = otherCase?.find((entry) => entry.ra0 === row.ra0);
              const selected = selectedStart === row.ra0;
              const label = text.rotationOf(row.ra0);
              return (
                <tr
                  key={row.ra0}
                  data-start={row.ra0}
                  className={[onSelectStart ? 'matchup-table__row--tap' : '', selected ? 'is-selected' : ''].filter(Boolean).join(' ') || undefined}
                  aria-current={selected ? 'true' : undefined}
                  // The whole row is the tap target on a phone; the button stays for the keyboard.
                  onClick={onSelectStart ? () => onSelectStart(row.ra0) : undefined}
                >
                  <th scope="row">
                    {onSelectStart ? (
                      <button type="button" className="matchup-link-button" aria-pressed={selected} title={t('matchupShowStart', { start: label })}>{label}</button>
                    ) : label}
                    {index === 0 && <span className="matchup-badge matchup-badge--good">{t('matchupRankingBest')}</span>}
                  </th>
                  <td>{whole(row.expected)}</td>
                  <td>{t('matchupRankingWorstCell', { value: whole(row.worst), start: text.rotationOf(row.worstRb0) })}</td>
                  {otherCase && <td>{other ? whole(other.expected) : '-'}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="matchup-muted">{t('matchupRankingLegend', { aName: text.teamName('A'), bName: text.teamName('B') })}</p>
      {serveNote && <p className="matchup-ranking__note">{serveNote}</p>}
      {sampleSets !== null && (
        <p className={lowSample ? 'matchup-notice' : 'matchup-muted'}>
          {lowSample
            ? t('matchupRankingLowSample', { sets: text.count('sets', sampleSets), bName: text.teamName('B') })
            : t('matchupRankingSample', { sets: text.count('sets', sampleSets), bName: text.teamName('B') })}
        </p>
      )}
    </div>
  );
}
