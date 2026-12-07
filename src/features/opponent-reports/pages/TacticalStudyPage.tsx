// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from '@src/i18n';
import { LoadingProgressBanner, type LoadProgressState } from '@src/components/LoadingProgressBanner';
import { SelectableTable } from '@src/components/SelectableTable';
import { TeamSelectBox } from '@src/components/TeamSelectBox';
import { AppPageLayout } from '@src/components/layout/AppPageLayout';
import type { MatchProject } from '@src/domain/match/types';
import { createOpponentReport, type OpponentReport, type OpponentReportTeamRef } from '@src/domain/opponent-report/types';
import { TeamDataStudy } from '@src/features/teams/pages/TeamAnalysisPage';
import { formatProjectMatchResult } from '@src/features/scouting/model/match-result-format';
import { matchRepository, opponentReportRepository } from '@src/infrastructure/repositories';
import { formatDisplayDate } from '@src/lib/utils/local-date';
import { listMatchesOfTeam, listTeamsInMatches, teamRefKey } from '../model/opponent-matches';
import { matchScopeKey } from '../model/report-scope';
import { OpponentReportsPanel } from './OpponentReportsPage';
import { ReportMatchupPage } from './ReportMatchupPage';
import '@src/features/teams/pages/team-analysis-page.css';
import './opponent-reports.css';

type StudyTab = 'reports' | 'matchup' | 'data';

/** The Data study tabs that help to prepare a match: the others stay in the match and team statistics. */
const DATA_STUDY_TABS = ['team-performance', 'player-performance', 'sideout-study', 'zone-analysis', 'trends', 'video-analysis'] as const;

const STORAGE_KEY = 'ovs.tacticalStudy.v1';

interface StoredStudy {
  teamKey?: string;
  matchIds?: string[];
  tab?: StudyTab;
}

function readStored(): StoredStudy {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredStudy) : {};
  } catch {
    return {};
  }
}

const newReportId = () => `opponent-report-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** One search or creation at a time per team: the tab can open twice in a row and must not make two reports. */
const matchupReportQueue = new Map<string, Promise<string>>();

function findOrCreateMatchupReport(opponent: OpponentReportTeamRef, matchIds: readonly string[]): Promise<string> {
  const key = teamRefKey(opponent);
  const previous = matchupReportQueue.get(key) ?? Promise.resolve('');
  const next = previous.catch(() => '').then(async () => {
    const reports = await opponentReportRepository.list();
    const found = reports.find((report) => report.matchupOnly && teamRefKey(report.opponent) === key);
    if (found) {
      const same = found.matchIds.length === matchIds.length && matchIds.every((id) => found.matchIds.includes(id));
      if (!same) await opponentReportRepository.save({ ...found, matchIds: [...matchIds], updatedAt: Date.now() });
      return found.id;
    }
    const created: OpponentReport = {
      ...createOpponentReport({ id: newReportId(), title: '', opponent, matchIds: [...matchIds] }),
      matchupOnly: true,
      draftStatus: 'editing',
    };
    await opponentReportRepository.save(created);
    return created.id;
  });
  matchupReportQueue.set(key, next);
  return next;
}

/**
 * The Matchup of the team studied, kept as a report that holds the Matchup only. It is found (or made)
 * from the team and the matches chosen in the study, so the coach never opens a list to get to it.
 */
function MatchupTab({ opponent, matchIds }: { opponent: OpponentReportTeamRef; matchIds: readonly string[] }) {
  const { t } = useTranslation();
  const [reportId, setReportId] = useState<string | null>(null);
  const idsKey = matchIds.join('|');
  const teamKey = teamRefKey(opponent);

  useEffect(() => {
    let cancelled = false;
    setReportId(null);
    void findOrCreateMatchupReport(opponent, matchIds).then((id) => { if (!cancelled) setReportId(id); });
    return () => { cancelled = true; };
    // The team and the list of matches say everything that matters.
  }, [teamKey, idsKey]);

  return (
    <>
      <p className="app-page-card__description">{t('tacticalStudyMatchupHelp')}</p>
      {reportId ? <ReportMatchupPage key={reportId} reportId={reportId} embedded /> : <LoadingProgressBanner progress={null} />}
    </>
  );
}

/**
 * One place to prepare a match: the coach picks the team to study and its matches once, then works
 * in three tabs (tactical reports, Matchup, data study) that all use that choice.
 */
export function TacticalStudyPage() {
  const { t, locale } = useTranslation();
  const [projects, setProjects] = useState<MatchProject[] | null>(null);
  const [loadProgress, setLoadProgress] = useState<LoadProgressState | null>(null);
  const [stored] = useState(readStored);
  const [teamKey, setTeamKey] = useState(stored.teamKey ?? '');
  const [matchIds, setMatchIds] = useState<string[] | null>(stored.matchIds ?? null);
  const [tab, setTab] = useState<StudyTab>(stored.tab ?? 'reports');
  const [choosing, setChoosing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void matchRepository.listWithProgress((progress) => { if (!cancelled) setLoadProgress(progress); })
      .then((all) => { if (!cancelled) setProjects(all); });
    return () => { cancelled = true; };
  }, []);

  const teams = useMemo(() => listTeamsInMatches(projects ?? []), [projects]);
  const team = useMemo(() => teams.find((entry) => teamRefKey(entry) === teamKey) ?? null, [teams, teamKey]);
  const teamMatches = useMemo(() => (team && projects ? listMatchesOfTeam(projects, team) : []), [team, projects]);

  // With no choice made yet, the matches of the latest competition and season are ticked.
  const defaultIds = useMemo(() => {
    const latest = teamMatches[0] ? matchScopeKey(teamMatches[0].project) : undefined;
    return teamMatches.filter(({ project }) => matchScopeKey(project) === latest).map(({ project }) => project.metadata.id);
  }, [teamMatches]);
  const chosenIds = useMemo(() => {
    const existing = new Set(teamMatches.map(({ project }) => project.metadata.id));
    return (matchIds ?? defaultIds).filter((id) => existing.has(id));
  }, [matchIds, defaultIds, teamMatches]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ teamKey, matchIds: matchIds ?? undefined, tab } satisfies StoredStudy));
    } catch {
      // The choice is only a convenience: without storage it is made again next time.
    }
  }, [teamKey, matchIds, tab]);

  const chooseTeam = (key: string) => {
    setTeamKey(key);
    setMatchIds(null);
    setChoosing(true);
  };

  const ready = Boolean(team) && chosenIds.length > 0;
  const selectionOpen = choosing || !ready;

  const tabs: Array<{ id: StudyTab; label: string }> = [
    { id: 'reports', label: t('tacticalStudyTabReports') },
    { id: 'matchup', label: t('tacticalStudyTabMatchup') },
    { id: 'data', label: t('tacticalStudyTabData') },
  ];

  return (
    <main className="app-page-screen">
      <div className="app-page-screen__container app-page-screen__container--wide">
        <AppPageLayout
          dir={locale === 'ar' ? 'rtl' : 'ltr'}
          className="app-page-card tactical-study"
          headerClassName="app-page-card__header"
          contentClassName="app-page-card__content"
          header={(
            <div className="app-page-card__header-copy">
              <h1 className="app-page-card__title">{t('tacticalStudy')}</h1>
              <p className="app-page-card__description">{t('tacticalStudyDescription')}</p>
            </div>
          )}
        >
          {!projects ? (
            <LoadingProgressBanner progress={loadProgress} />
          ) : teams.length === 0 ? (
            <p>{t('tacticalStudyNoTeams')}</p>
          ) : (
            <>
              {selectionOpen ? (
                <section className="tactical-study__selection">
                  <TeamSelectBox label={t('tacticalStudyOpponent')} controlId="tactical-study-team">
                    <select id="tactical-study-team" className="form-select" value={team ? teamKey : ''} onChange={(event) => chooseTeam(event.target.value)}>
                      <option value="">{t('tacticalStudyChoose')}</option>
                      {teams.map((entry) => <option key={teamRefKey(entry)} value={teamRefKey(entry)}>{entry.name}</option>)}
                    </select>
                  </TeamSelectBox>
                  {team ? (
                    <>
                      <SelectableTable
                        label={t('tacticalStudyMatches')}
                        items={teamMatches}
                        getId={({ project }) => project.metadata.id}
                        selectedIds={new Set(chosenIds)}
                        onChange={(ids) => setMatchIds(ids)}
                        emptyText={t('tacticalStudyNoMatches')}
                        columns={[
                          { key: 'faced', label: t('tableColumnOpponent'), text: ({ faced }) => `${t('vs')} ${faced.name}` },
                          { key: 'date', label: t('pickerColumnDate'), text: ({ project }) => formatDisplayDate(project.metadata.playedAt) || '-' },
                          { key: 'competition', label: t('competition'), text: ({ project }) => [project.metadata.competition, project.metadata.season].filter(Boolean).join(' · ') || '-' },
                          { key: 'result', label: t('pickerColumnResult'), text: ({ project }) => formatProjectMatchResult(project, { goldenSetLabel: t('goldenSet').toLowerCase() }).text || '-' },
                        ]}
                      />
                      {chosenIds.length === 0 ? <p role="status">{t('tacticalStudyNoMatches')}</p> : (
                        <button type="button" className="btn-primary" onClick={() => setChoosing(false)}>{t('analyzeSelectedMatches', { count: chosenIds.length, defaultValue: `Analyse selected matches: ${chosenIds.length}` })}</button>
                      )}
                    </>
                  ) : null}
                </section>
              ) : team ? (
                <div className="tactical-study__summary">
                  <strong>{t('tacticalStudySummary', { team: team.name, count: chosenIds.length })}</strong>
                  {' '}
                  <button type="button" className="btn-secondary btn-small" onClick={() => setChoosing(true)}>{t('tacticalStudyChange')}</button>
                </div>
              ) : null}

              {ready && !selectionOpen && team ? (
                <>
                  <div className="stats-view-tabs analysis-page__stats-tabs" role="tablist" aria-label={t('tacticalStudy')}>
                    {tabs.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        role="tab"
                        aria-selected={tab === entry.id}
                        className={`stats-view-tabs__tab${tab === entry.id ? ' stats-view-tabs__tab--active' : ''}`}
                        onClick={() => setTab(entry.id)}
                      >
                        {entry.label}
                      </button>
                    ))}
                  </div>
                  {tab === 'reports' ? <OpponentReportsPanel study={{ opponent: team, matchIds: chosenIds }} /> : null}
                  {tab === 'matchup' ? <MatchupTab opponent={team} matchIds={chosenIds} /> : null}
                  {tab === 'data' ? (
                    <TeamDataStudy
                      key={`${teamKey}:${chosenIds.join('|')}`}
                      teamId={team.archivedTeamId}
                      teamName={team.name}
                      embedded={{ matchIds: chosenIds, tabs: DATA_STUDY_TABS }}
                    />
                  ) : null}
                </>
              ) : null}
            </>
          )}
        </AppPageLayout>
      </div>
    </main>
  );
}
