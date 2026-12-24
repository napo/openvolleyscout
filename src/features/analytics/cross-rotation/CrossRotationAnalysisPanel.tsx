import { useEffect, useMemo, useRef, useState } from 'react';
import { ChipSelect, FilterGroup, FilterGroups, ResetFiltersButton } from '@src/components/filter-chips/FilterChips';
import { buildCrossRotationStatsFromRallies } from '@src/features/scouting/model/match-stats';
import { useRememberedState } from '@src/lib/hooks/useRememberedState';
import { statsScopeKey } from '@src/lib/utils/stats-scope';
import { useTranslation } from '@src/i18n';
import { rotationLabel } from '@src/i18n/rotation-label';
import type { CrossRotationStats, MatchStats, RallyStats, RotationNumber } from '@src/features/scouting/model/match-stats';
import { BalanceBar, Chip } from '@src/features/analytics/referto/referto-visual';
import { bestAndWorst, rotationBalances } from './rotation-balance';
import { CrossRotationTable } from './CrossRotationTable';
import { CrossRotationTooltip, type CrossRotationActiveCell } from './CrossRotationTooltip';
import './cross-rotation-analysis.css';

interface CrossRotationAnalysisPanelProps {
  stats: MatchStats;
  /**
   * Experimental: the same rallies with the rotations of the scoresheet. When given, the table can be drawn
   * from either source, and a line says whether the two agree.
   */
  refertoRallies?: readonly RallyStats[] | null;
}

/** Cells (by team serving) where the two tables count different rallies or break points. */
function differingCells(a: CrossRotationStats, b: CrossRotationStats): number {
  let count = 0;
  for (const side of ['home', 'away'] as const) {
    for (const row of [1, 2, 3, 4, 5, 6] as const) {
      for (const column of [1, 2, 3, 4, 5, 6] as const) {
        const left = a.bySide[side].cells[row][column];
        const right = b.bySide[side].cells[row][column];
        if (left.attempts !== right.attempts || left.breakPointWins !== right.breakPointWins) count += 1;
      }
    }
  }
  return count;
}

export function CrossRotationAnalysisPanel({ stats, refertoRallies = null }: CrossRotationAnalysisPanelProps) {
  const { t } = useTranslation();
  const scope = statsScopeKey(stats);
  const [chosenSets, setChosenSets, resetSet] = useRememberedState<number[]>('cross-rotation-sets', scope, () => []);
  const setNumbers = useMemo(() => stats.setStats.map((set) => set.setNumber), [stats.setStats]);
  // Some sets only: the table is counted again from their rallies, with the same rules as the whole match.
  const [source, setSource] = useState<'scouting' | 'referto'>('scouting');
  const hasReferto = Boolean(refertoRallies && refertoRallies.length > 0);
  const fromReferto = hasReferto && source === 'referto';
  const shown = useMemo(() => {
    const sets = chosenSets.filter((value) => setNumbers.includes(value));
    if (fromReferto && refertoRallies) {
      return { ...stats, crossRotationStats: buildCrossRotationStatsFromRallies(refertoRallies.filter((rally) => sets.length === 0 || sets.includes(rally.setNumber))) };
    }
    return sets.length === 0
      ? stats
      : { ...stats, crossRotationStats: buildCrossRotationStatsFromRallies(stats.rallyStats.filter((rally) => sets.includes(rally.setNumber))) };
  }, [stats, chosenSets, setNumbers, fromReferto, refertoRallies]);
  // Whole match, both sources: do they count the same?
  const differences = useMemo(
    () => (hasReferto && refertoRallies ? differingCells(buildCrossRotationStatsFromRallies(stats.rallyStats), buildCrossRotationStatsFromRallies(refertoRallies)) : 0),
    [hasReferto, refertoRallies, stats.rallyStats],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeCell, setActiveCell] = useState<CrossRotationActiveCell | null>(null);
  const [pinned, setPinned] = useState(false);

  const homeTeamName = stats.teamStats.home.teamName || t('homeTeam');
  const awayTeamName = stats.teamStats.away.teamName || t('awayTeam');

  const handleHover = (info: CrossRotationActiveCell | null) => {
    if (pinned) return;
    setActiveCell(info);
  };

  const handleToggle = (info: CrossRotationActiveCell) => {
    if (pinned && activeCell?.servingRotation === info.servingRotation && activeCell?.receivingRotation === info.receivingRotation && activeCell?.servingTeamName === info.servingTeamName) {
      setPinned(false);
      setActiveCell(null);
      return;
    }
    setActiveCell(info);
    setPinned(true);
  };

  // A pinned tooltip should close on any click outside the grid - not just clicks that land
  // inside the container but miss a cell (cell clicks stopPropagation, so this only ever
  // fires for genuine "elsewhere" clicks, whether inside or outside this component's DOM).
  useEffect(() => {
    if (!pinned) return;
    const handleDocumentClick = () => {
      setPinned(false);
      setActiveCell(null);
    };
    document.addEventListener('click', handleDocumentClick);
    return () => document.removeEventListener('click', handleDocumentClick);
  }, [pinned]);

  const dismissPinned = () => {
    if (pinned) {
      setPinned(false);
      setActiveCell(null);
    }
  };

  const homeMatrix = shown.crossRotationStats.bySide.home;
  const awayMatrix = shown.crossRotationStats.bySide.away;
  const containerRect = containerRef.current?.getBoundingClientRect();
  const balances = { home: rotationBalances(homeMatrix, awayMatrix), away: rotationBalances(awayMatrix, homeMatrix) };
  const balanceMax = Math.max(1, ...balances.home.concat(balances.away).map((entry) => Math.abs(entry.balance)));
  const signed = (value: number): string => (value > 0 ? `+${value}` : String(value));
  const readings = ([['home', homeTeamName], ['away', awayTeamName]] as const).flatMap(([side, team]) => {
    const { best, worst } = bestAndWorst(balances[side]);
    if (!best) return [];
    return [worst
      ? t('refertoRotBest', { team, best: best.rotation, bestBalance: signed(best.balance), worst: worst.rotation, worstBalance: signed(worst.balance) })
      : t('refertoRotBestOnly', { team, best: best.rotation, bestBalance: signed(best.balance) })];
  });

  return (
    <div className="cross-rotation-analysis">
      {setNumbers.length > 1 ? (
        <>
          <FilterGroups foldOnPhone>
            <FilterGroup title={t('filterSet')} active={chosenSets.length > 0}>
              <ChipSelect
                allLabel={t('setterViewReceptionAll')}
                options={setNumbers.map((value) => ({ value, label: String(value) }))}
                selected={chosenSets}
                onChange={(next) => { dismissPinned(); setChosenSets(next); }}
              />
            </FilterGroup>
          </FilterGroups>
          <ResetFiltersButton count={chosenSets.length > 0 ? 1 : 0} onReset={() => { dismissPinned(); resetSet(); }} />
        </>
      ) : null}
      {hasReferto ? (
        <div className="cross-rotation-analysis__source">
          <div className="referto-chooser" role="group" aria-label={t('crossRotationSourceLabel')}>
            {([['scouting', 'crossRotationSourceScouting'], ['referto', 'crossRotationSourceReferto']] as const).map(([id, key]) => (
              <button key={id} type="button" aria-pressed={source === id} onClick={() => { dismissPinned(); setSource(id); }}>{t(key)}</button>
            ))}
          </div>
          <p className="referto-analysis__note">{differences === 0 ? t('crossRotationSourcesMatch') : t('crossRotationSourcesDiffer', { count: differences })}</p>
        </div>
      ) : null}
      <p className="cross-rotation-analysis__description">{t('crossRotationAnalysisDescription')}</p>
      <div className="cross-rotation-analysis__legend">
        <span className="cross-rotation-analysis__legend-item">
          <span className="cross-rotation-analysis__legend-swatch cross-rotation-analysis__legend-swatch--green-so" />
          {t('crossRotationLegendSideOutGood')}
        </span>
        <span className="cross-rotation-analysis__legend-item">
          <span className="cross-rotation-analysis__legend-swatch cross-rotation-analysis__legend-swatch--red-so" />
          {t('crossRotationLegendSideOutBad')}
        </span>
        <span className="cross-rotation-analysis__legend-item">
          <span className="cross-rotation-analysis__legend-swatch cross-rotation-analysis__legend-swatch--green-bp" />
          {t('crossRotationLegendBreakPointGood')}
        </span>
        <span className="cross-rotation-analysis__legend-item">
          <span className="cross-rotation-analysis__legend-swatch cross-rotation-analysis__legend-swatch--red-bp" />
          {t('crossRotationLegendBreakPointBad')}
        </span>
        <span className="cross-rotation-analysis__legend-item">
          <span className="cross-rotation-analysis__subscript--service">S</span>
          {t('crossRotationLegendServiceError')}
        </span>
        <span className="cross-rotation-analysis__legend-item">
          <span className="cross-rotation-analysis__subscript--reception">R</span>
          {t('crossRotationLegendReceptionError')}
        </span>
      </div>
      <div className="cross-rotation-analysis__container" ref={containerRef} onClick={dismissPinned}>
        <div className="cross-rotation-analysis__grid">
          <CrossRotationTable
            title={t('crossRotationBreakPointTitle', { team: homeTeamName })}
            matrix={homeMatrix}
            view="breakPoint"
            servingTeamName={homeTeamName}
            receivingTeamName={awayTeamName}
            onCellHover={handleHover}
            onCellToggle={handleToggle}
          />
          <CrossRotationTable
            title={t('crossRotationSideOutTitle', { team: awayTeamName })}
            matrix={homeMatrix}
            view="sideOut"
            servingTeamName={homeTeamName}
            receivingTeamName={awayTeamName}
            onCellHover={handleHover}
            onCellToggle={handleToggle}
          />
          <CrossRotationTable
            title={t('crossRotationBreakPointTitle', { team: awayTeamName })}
            matrix={awayMatrix}
            view="breakPoint"
            servingTeamName={awayTeamName}
            receivingTeamName={homeTeamName}
            onCellHover={handleHover}
            onCellToggle={handleToggle}
          />
          <CrossRotationTable
            title={t('crossRotationSideOutTitle', { team: homeTeamName })}
            matrix={awayMatrix}
            view="sideOut"
            servingTeamName={awayTeamName}
            receivingTeamName={homeTeamName}
            onCellHover={handleHover}
            onCellToggle={handleToggle}
          />
        </div>
        {activeCell && containerRect ? (
          <CrossRotationTooltip cell={activeCell} containerRect={containerRect} />
        ) : null}
      </div>

      <h3 className="cross-rotation-analysis__table-title">{t('refertoRotBalanceTitle')}</h3>
      <table className="referto-analysis__table cross-rotation-analysis__balance">
        <thead><tr><th /><th><Chip tone="own">{homeTeamName}</Chip></th><th><Chip tone="other">{awayTeamName}</Chip></th></tr></thead>
        <tbody>
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <tr key={index}>
              <th scope="row">{rotationLabel(t, (index + 1) as RotationNumber)}</th>
              <td><BalanceBar value={balances.home[index].balance} max={balanceMax} /></td>
              <td><BalanceBar value={balances.away[index].balance} max={balanceMax} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {readings.map((line) => <p key={line} className="referto-analysis__note">{line}</p>)}
    </div>
  );
}
