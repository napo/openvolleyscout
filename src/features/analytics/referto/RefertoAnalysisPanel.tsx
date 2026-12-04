// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from 'react';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchProject } from '@src/domain/match/types';
import { useTranslation, type TranslationKey } from '@src/i18n';
import { analyzeRefertoRotations } from './referto-analysis';
import { POINT_ENDINGS, summarizePointEndings, type EndingCounts, type PointEnding } from './referto-point-endings';
import { reconcileWithReferto, type SetReconciliationStatus } from './referto-reconciliation';
import { RefertoEventsPanel, type RefertoEventsView } from './RefertoEventsPanel';
import './referto-analysis.css';

const ENDING_LABEL: Record<PointEnding, TranslationKey> = {
  ace: 'refertoEndingAce',
  attack: 'refertoEndingAttack',
  block: 'refertoEndingBlock',
  serve_error: 'refertoEndingServeError',
  receive_error: 'refertoEndingReceiveError',
  attack_error: 'refertoEndingAttackError',
  other_error: 'refertoEndingOther',
  unknown: 'refertoEndingUnknown',
};

const STATUS_LABEL: Record<SetReconciliationStatus, TranslationKey> = {
  consistent: 'refertoStatusConsistent',
  'missing-in-scouting': 'refertoStatusMissing',
  'extra-in-scouting': 'refertoStatusExtra',
  'different-winner': 'refertoStatusDifferent',
  'not-scouted': 'refertoStatusNotScouted',
};

const format = (value: number, digits = 2): string => (Number.isFinite(value) ? value.toFixed(digits) : '-');
const sum = (counts: EndingCounts): number => POINT_ENDINGS.reduce((total, ending) => total + counts[ending], 0);

/**
 * "Analisi referto gara" of the data study (experimental, Italian FIPAV scoresheets): the rotations as
 * the scoresheet counts them, the scouting checked against the scoresheet, and how the points ended.
 * `sideOf` tells which team of a match is the studied one.
 */
export function RefertoAnalysisPanel({ projects, sideOf }: { projects: readonly MatchProject[]; sideOf: (project: MatchProject) => TeamSide }) {
  const { t } = useTranslation();
  const [view, setView] = useState<'overview' | RefertoEventsView>('overview');
  const withReferto = useMemo(() => projects.filter((project) => project.referto), [projects]);
  const rotations = useMemo(() => analyzeRefertoRotations(projects, sideOf), [projects, sideOf]);
  const endings = useMemo(() => summarizePointEndings(projects, sideOf), [projects, sideOf]);
  const reconciliations = useMemo(() => withReferto.map((project) => ({ project, result: reconcileWithReferto(project) })), [withReferto]);

  return (
    <section className="referto-analysis" aria-label={t('refertoAnalysis')}>
      <p className="referto-analysis__note">{t('refertoAnalysisExperimental')}</p>
      <p className="referto-analysis__note">{t('refertoAnalysisMatches', { used: withReferto.length, total: projects.length })}</p>

      <div className="stats-view-tabs" role="tablist" aria-label={t('refertoAnalysis')}>
        {([['overview', 'refertoTabOverview'], ['flow', 'refertoTabFlow'], ['timeouts', 'refertoTabTimeouts'], ['runs', 'refertoTabRuns'], ['closing', 'refertoTabClosing']] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={view === id}
            className={`stats-view-tabs__tab${view === id ? ' stats-view-tabs__tab--active' : ''}`}
            onClick={() => setView(id)}
          >
            {t(label)}
          </button>
        ))}
      </div>

      {view !== 'overview' ? <RefertoEventsPanel projects={projects} sideOf={sideOf} view={view} /> : null}

      {view === 'overview' && rotations ? (
        <div className="referto-analysis__block">
          <h3>{t('refertoRotationTitle')}</h3>
          <table className="referto-analysis__table">
            <thead>
              <tr>
                <th>{t('refertoColRotation')}</th>
                <th>{t('refertoColBreakTurns')}</th>
                <th>{t('refertoColBreakPoints')}</th>
                <th>{t('refertoColBreakMean')}</th>
                <th>{t('refertoColShare')}</th>
                <th>{t('refertoColSideoutTurns')}</th>
                <th>{t('refertoColConceded')}</th>
                <th>{t('refertoColConcededMean')}</th>
              </tr>
            </thead>
            <tbody>
              {rotations.analysis.rows.map((row) => (
                <tr key={row.rotation}>
                  <th scope="row">P{row.rotation}</th>
                  <td>{row.turns}</td>
                  <td>{row.points}</td>
                  <td>{format(row.mean)}</td>
                  <td>{format(row.share, 1)}%</td>
                  <td>{row.concededTurns}</td>
                  <td>{row.conceded}</td>
                  <td>{format(row.concededMean)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rotations.analysis.excludedRallies > 0 ? (
            <p className="referto-analysis__note">{t('refertoExcluded', { count: rotations.analysis.excludedRallies })}</p>
          ) : null}
          {rotations.issues.map((issue) => (
            <p key={`${issue.matchId}-${issue.code}`} className="referto-analysis__issue">{issue.message}</p>
          ))}
        </div>
      ) : view === 'overview' ? (
        <p className="referto-analysis__note">{t('refertoNoData')}</p>
      ) : null}

      {view === 'overview' && reconciliations.some((entry) => entry.result) ? (
        <div className="referto-analysis__block">
          <h3>{t('refertoReconcileTitle')}</h3>
          <p className="referto-analysis__note">{t('refertoReconcileHint')}</p>
          <ul className="referto-analysis__list">
            {reconciliations.flatMap(({ project, result }) => (result?.sets ?? []).map((set) => (
              <li key={`${project.metadata.id}-${set.setNumber}`} className={`referto-analysis__status referto-analysis__status--${set.status}`}>
                <strong>{project.homeTeam.name} - {project.awayTeam.name}</strong>
                {' · '}{t('refertoSet', { number: set.setNumber })}: {t(STATUS_LABEL[set.status])}
                {set.firstDifference
                  ? ` (${t('refertoFirstDifference', { rally: set.firstDifference.rally, home: set.firstDifference.scoreBefore.home, away: set.firstDifference.scoreBefore.away })})`
                  : ''}
              </li>
            )))}
          </ul>
        </div>
      ) : null}

      {view === 'overview' && endings ? (
        <div className="referto-analysis__block">
          <h3>{t('refertoEndingsTitle')}</h3>
          {endings.rows.length > 0 ? (['won', 'lost'] as const).map((kind) => (
            <table key={kind} className="referto-analysis__table">
              <caption>{t(kind === 'won' ? 'refertoWon' : 'refertoLost')}</caption>
              <thead>
                <tr>
                  <th>{t('refertoColRotation')}</th>
                  <th>{t('refertoColPhase')}</th>
                  {POINT_ENDINGS.map((ending) => <th key={ending}>{t(ENDING_LABEL[ending])}</th>)}
                  <th>{t('refertoColTotal')}</th>
                </tr>
              </thead>
              <tbody>
                {endings.rows.map((row) => (
                  <tr key={`${row.rotation}-${row.phase}`}>
                    <th scope="row">P{row.rotation}</th>
                    <td>{t(row.phase === 'BP' ? 'refertoPhaseBp' : 'refertoPhaseCp')}</td>
                    {POINT_ENDINGS.map((ending) => <td key={ending}>{row[kind][ending]}</td>)}
                    <td>{sum(row[kind])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )) : null}
          {endings.attackKills.total > 0 ? (
            <div className="referto-analysis__kills">
              <h4>{t('refertoKillsTitle', { count: endings.attackKills.total })}</h4>
              <p>{t('refertoByZone')}: {Object.entries(endings.attackKills.byZone).sort(([a], [b]) => a.localeCompare(b)).map(([zone, count]) => `${zone}: ${count} (${format((count / endings.attackKills.total) * 100, 0)}%)`).join(' · ') || '-'}</p>
              <p>{t('refertoByCombination')}: {Object.entries(endings.attackKills.byCombination).sort(([, a], [, b]) => b - a).map(([code, count]) => `${code}: ${count}`).join(' · ') || '-'}</p>
              <p>{t('refertoAttacksToScore', { mean: format(endings.attacksToScore.attacks / Math.max(endings.attacksToScore.rallies, 1), 2) })}: {Object.entries(endings.attacksToScore.distribution).sort(([a], [b]) => Number(a) - Number(b)).map(([attacks, count]) => `${attacks}: ${count}`).join(' · ')}</p>
            </div>
          ) : null}
          {endings.withoutRotation > 0 ? <p className="referto-analysis__note">{t('refertoExcluded', { count: endings.withoutRotation })}</p> : null}
          {(['not-aligned', 'not-scouted'] as const).map((reason) => {
            const left = endings.skippedSets.filter((entry) => entry.reason === reason || (reason === 'not-aligned' && entry.reason === 'teams-not-recognized'));
            if (left.length === 0) return null;
            const list = left.map((entry) => (entry.setNumber ? t('refertoSet', { number: entry.setNumber }) : t('refertoTeamsNotRecognized'))).join(', ');
            return <p key={reason} className="referto-analysis__note">{t(reason === 'not-aligned' ? 'refertoSkippedSets' : 'refertoSkippedNotScouted', { list })}</p>;
          })}
        </div>
      ) : null}
    </section>
  );
}
