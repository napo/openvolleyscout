import { EmptyState } from '@src/components/EmptyState';
import { useMemo, useState } from 'react';
import { useTranslation } from '@src/i18n';
import type { MatchProject } from '@src/domain/match/types';
import { computeMarkovChain, type MarkovChainKind } from '../model/markov-rally-model';
import '../trends-panel.css';
import { formatPercent } from '@src/lib/utils/format-percent';
import { ExportChoicesLine } from '../../export/ExportChoicesLine';
import { useStatsCapture } from '../../export/stats-capture-context';

function probabilityColor(value: number | null): string {
  if (value === null) return 'var(--color-text-secondary)';
  if (value > 0.55) return '#16a34a';
  if (value < 0.45) return '#dc2626';
  return 'var(--color-text-secondary)';
}

export interface MarkovChainPanelProps {
  matches: readonly MatchProject[];
  teamRef: { teamId?: string; teamName?: string };
}

export function MarkovChainPanel({ matches, teamRef }: MarkovChainPanelProps) {
  const { t } = useTranslation();
  // In a file the menus are written as text.
  const capturing = useStatsCapture();
  const [kind, setKind] = useState<MarkovChainKind>('side_out');

  const result = useMemo(() => computeMarkovChain(matches, teamRef, kind), [matches, teamRef, kind]);

  return (
    <div className="markov-chain-panel">
      <ExportChoicesLine choices={[{ label: t('visualization'), value: t(kind === 'side_out' ? 'rallyModelSideOutToggle' : 'rallyModelBreakPointToggle') }]} />
      {capturing ? null : <div className="markov-chain-panel__toggle" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={kind === 'side_out'}
          className={`markov-chain-panel__toggle-btn${kind === 'side_out' ? ' is-active' : ''}`}
          onClick={() => setKind('side_out')}
        >
          {t('rallyModelSideOutToggle')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={kind === 'break_point'}
          className={`markov-chain-panel__toggle-btn${kind === 'break_point' ? ' is-active' : ''}`}
          onClick={() => setKind('break_point')}
        >
          {t('rallyModelBreakPointToggle')}
        </button>
      </div>}

      <p className="markov-chain-panel__explanation">{t('rallyModelExplanation')}</p>

      {result.insufficientData ? (
        <EmptyState>{t('rallyModelInsufficientData')}</EmptyState>
      ) : (
        <>
          {result.excludedStateCount > 0 ? (
            <p className="trends-panel__scarcity-note">
              {t('rallyModelExcludedStatesNote', { count: result.excludedStateCount })}
            </p>
          ) : null}
          <table className="markov-chain-panel__table">
            <thead>
              <tr>
                <th>{t('rallyModelStateHeader')}</th>
                <th>{t('rallyModelSampleSizeHeader')}</th>
                <th>{t('rallyModelWinProbabilityHeader')}</th>
                <th>{t('rallyModelExpectedTouchesHeader')}</th>
              </tr>
            </thead>
            <tbody>
              {result.states.map((row) => (
                <tr key={`${row.state.team}:${row.state.skill}:${row.state.evaluation}`}>
                  <th scope="row">
                    <span className={`markov-chain-panel__team markov-chain-panel__team--${row.state.team}`}>
                      {t(row.state.team === 'own' ? 'rallyModelTeamOwn' : 'rallyModelTeamOpponent')}
                    </span>
                    {' · '}{t(row.state.skill)} {row.state.evaluation}
                  </th>
                  <td>{row.observedCount}</td>
                  <td style={{ color: probabilityColor(row.winProbability) }}>{formatPercent(row.winProbability)}</td>
                  <td>{row.expectedRemainingTouches !== null ? row.expectedRemainingTouches.toFixed(1) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
