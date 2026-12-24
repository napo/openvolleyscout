import { exportPlayByPlayShare, type PlayByPlayShare } from '@src/features/analytics/play-by-play/PlayByPlayPanel';
import { StatsCaptureContext } from '@src/features/analytics/export/stats-capture-context';
import { LoadingProgressBanner, yieldToUi, type LoadProgressState } from '@src/components/LoadingProgressBanner';
import { EfficiencyNote } from '@src/features/analytics/EfficiencyNote';
import { SelectableTable } from '@src/components/SelectableTable';
import { TeamReviewPanel } from '@src/features/teams/review/TeamReviewPanel';
import { PhoneFold } from '@src/components/PhoneFold';
import { TabExportControl } from '@src/features/analytics/export/TabExportControl';
import { withShortPlayerIds, buildStatsSnapshot } from '@src/features/analytics/export/shared-stats-snapshot';
import { buildSharedTrendsSnapshot } from '@src/features/analytics/export/shared-trends';
import { useFilterStore } from '@src/features/analytics/stores/filter-store';
import { TeamPlayByPlayPanel } from './TeamPlayByPlayPanel';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation, type TranslationKey } from '@src/i18n';
import { getMatchCodeTables, getMatchTeamSnapshot } from '@src/domain/match';
import {
  createDefaultScoutingMatchConfig,
  getCompletedSetsFromEvents,
  mergeCompletedSets,
} from '@src/domain/scouting';
import type { MatchProject } from '@src/domain/match/types';
import { matchSideTeamId } from '@src/domain/code-tables';
import { CodeTableScopeProvider } from '@src/features/code-tables/code-table-scope';
import { matchRepository } from '@src/infrastructure/repositories';
import { AppPageLayout } from '@src/components/layout/AppPageLayout';
import { MatchReportTable } from '@src/features/scouting/components/MatchReportTable';
import { buildMatchTabellinoReport } from '@src/features/scouting/model/match-report';
import { exportMatchReportPdf } from '@src/features/scouting/model/match-report-pdf';
import type { MatchStats } from '@src/features/scouting/model/match-stats';
import { TeamPerformanceDashboard } from '@src/features/analytics/dashboard/TeamPerformanceDashboard';
import { PlayerPerformanceDashboard } from '@src/features/analytics/dashboard/PlayerPerformanceDashboard';
import { SideOutStudyPanel } from '@src/features/analytics/sideout/SideOutStudyPanel';
import { hasSideOutStudyData } from '@src/features/analytics/sideout/sideout-distribution';
import { ZoneAnalysisPanel } from '@src/features/analytics/zone-analysis/ZoneAnalysisPanel';
import { hasZoneAnalysisData } from '@src/features/analytics/zone-analysis/zone-analysis';
import type { ZoneAnalysisChoices } from '@src/features/analytics/zone-analysis/zone-analysis-choices';
import { CrossRotationAnalysisPanel } from '@src/features/analytics/cross-rotation/CrossRotationAnalysisPanel';
import { createProjectsTouchVideoLocator } from '@src/features/analysis/video/video-event-index';
import { StatsTabBar, type StatsTabId } from '@src/features/analytics/stats-tabs/StatsTabBar';
import { MultiVideoAnalysisPanel } from '@src/features/analysis/video/MultiVideoAnalysisPanel';
import { formatProjectMatchResult } from '@src/features/scouting/model/match-result-format';
import { buildAggregatedTeamMatchStats, type MatchEntry } from '../model/aggregated-stats';
import { getFocusTeamSide, filterMatchesForTeam } from '../model/team-match-filter';
import { TrendsPanel } from '@src/features/analytics/trends/TrendsPanel';
import { SetStartsMemory } from '@src/features/analytics/matchup/components/SetStartsMemory';
import { useIsAnyTrendsFeatureEnabled, useIsRefertoEnabled } from '@src/app/store/experimental-features-store';
import { RefertoAnalysisPanel } from '@src/features/analytics/referto/RefertoAnalysisPanel';
import '@src/features/scouting/scouting-screen.css';
import './team-analysis-page.css';
import { formatDisplayDate } from '@src/lib/utils/local-date';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';

type AnalysisTab = StatsTabId;

const teamTabTitles: Record<AnalysisTab, TranslationKey> = {
  report: 'matchReport',
  'play-by-play': 'pbpTitle',
  'team-performance': 'performanceTeams',
  'player-performance': 'performancePlayer',
  'sideout-study': 'sideOutStudy',
  'zone-analysis': 'zoneAnalysis',
  'cross-rotation': 'crossRotationAnalysis',
  matchup: 'matchupTabTitle',
  'referto-analysis': 'refertoAnalysis',
  trends: 'trendsTitle',
  notes: 'pointNoteTab',
  'video-analysis': 'videoAnalysis',
  review: 'teamReviewTab',
};

interface TeamNavState {
  teamId?: string;
  teamName?: string;
  /** Opens the study already on this match (and tab), as after adding a scoresheet to it. */
  matchId?: string;
  tab?: AnalysisTab;
}

/** The study of the Tactical study page: the team and the matches are chosen there, only these tabs are shown. */
export interface EmbeddedTeamStudy {
  matchIds: readonly string[];
  tabs: readonly AnalysisTab[];
}

export function TeamAnalysisPage() {
  const location = useLocation();
  const { teamId, teamName, matchId, tab } = (location.state ?? {}) as TeamNavState;
  return <TeamDataStudy teamId={teamId} teamName={teamName} matchId={matchId} tab={tab} />;
}

interface TeamDataStudyProps extends TeamNavState {
  embedded?: EmbeddedTeamStudy;
}

export function TeamDataStudy({ teamId, teamName, matchId: openMatchId, tab: openTab, embedded }: TeamDataStudyProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const autoOpen = useRef(Boolean(openMatchId) || Boolean(embedded));
  const embeddedIdsKey = embedded ? embedded.matchIds.join('|') : '';

  const trendsEnabled = useIsAnyTrendsFeatureEnabled();
  // Experimental, Italy only: the scoresheet analysis tab, shown when a selected match has a scoresheet.
  const refertoEnabled = useIsRefertoEnabled();
  const [phase, setPhase] = useState<'select' | 'analyze'>('select');
  const [allMatches, setAllMatches] = useState<MatchProject[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState<LoadProgressState | null>(null);
  const [activeTab, setActiveTab] = useState<AnalysisTab>('team-performance');
  // A touch of the zone analysis to play in Video analysis (its match and touch).
  const [videoPlayRequest, setVideoPlayRequest] = useState<{ projectId: string; touchId: string } | null>(null);
  const [isExportingTab, setIsExportingTab] = useState(false);
  const exportPanelRef = useRef<HTMLDivElement>(null);
  // The play by play on screen, for its share link.
  const playByPlayShareRef = useRef<PlayByPlayShare | null>(null);
  // The filters and values on the Zone analysis tab, for its share link.
  const zoneAnalysisShareRef = useRef<ZoneAnalysisChoices | null>(null);

  useEffect(() => {
    if (!trendsEnabled && activeTab === 'trends') {
      setActiveTab('team-performance');
    }
  }, [trendsEnabled, activeTab]);
  const [selectedMatches, setSelectedMatches] = useState<MatchProject[]>([]);
  const [aggregatedStats, setAggregatedStats] = useState<MatchStats | null>(null);

  const hasReferto = refertoEnabled && selectedMatches.some((match) => match.referto);
  const refertoSideOf = useCallback((project: MatchProject) => getFocusTeamSide(project, teamId, teamName), [teamId, teamName]);
  const singleMatch = selectedMatches.length === 1 ? selectedMatches[0] : null;
  const singleHomeTeam = useMemo(
    () => (singleMatch ? getMatchTeamSnapshot(singleMatch, 'home') : null),
    [singleMatch],
  );
  const singleAwayTeam = useMemo(
    () => (singleMatch ? getMatchTeamSnapshot(singleMatch, 'away') : null),
    [singleMatch],
  );
  const singleCompletedSets = useMemo(
    () => (singleMatch
      ? mergeCompletedSets(
          singleMatch.scoutingSession?.completedSets,
          getCompletedSetsFromEvents(singleMatch.events),
        )
      : []),
    [singleMatch],
  );
  const singleScoutingConfig = useMemo(
    () => (singleMatch
      ? singleMatch.scoutingConfig ?? createDefaultScoutingMatchConfig(singleMatch.metadata.format)
      : null),
    [singleMatch],
  );
  const singleMatchStats = useMemo(
    () => (singleMatch ? buildProjectMatchStats(singleMatch) : null),
    [singleMatch],
  );

  useEffect(() => {
    if (!singleMatch && activeTab === 'report') {
      setActiveTab('team-performance');
    }
  }, [singleMatch, activeTab]);

  useEffect(() => {
    if (!hasReferto && activeTab === 'referto-analysis') {
      setActiveTab('team-performance');
    }
  }, [hasReferto, activeTab]);

  useEffect(() => {
    if (!teamId && !teamName) {
      navigate('/teams');
      return;
    }
    void (async () => {
      try {
        const all = await matchRepository.listWithProgress(setLoadProgress);
        const filtered = filterMatchesForTeam(all, teamId, teamName);
        filtered.sort((a, b) => {
          const da = a.metadata.playedAt ?? '';
          const db = b.metadata.playedAt ?? '';
          return db.localeCompare(da);
        });
        setAllMatches(filtered);
        // Matches without any played set would only dilute the figures: not preselected,
        // unless it is the only match (then there is nothing else to choose).
        if (embedded) {
          setSelectedIds(new Set(embedded.matchIds.filter((id) => filtered.some((p) => p.metadata.id === id))));
        } else if (openMatchId && filtered.some((p) => p.metadata.id === openMatchId)) {
          setSelectedIds(new Set([openMatchId]));
        } else setSelectedIds(new Set(filtered
          .filter((p) => filtered.length === 1 || formatProjectMatchResult(p, { goldenSetLabel: '' }).hasResult)
          .map((p) => p.metadata.id)));
      } finally {
        setIsLoading(false);
      }
    })();
  }, [teamId, teamName, navigate]);


  const [analyzeProgress, setAnalyzeProgress] = useState<LoadProgressState | null>(null);

  const handleAnalyze = async (initialTab: AnalysisTab = 'team-performance') => {
    const selected = allMatches.filter((p) => selectedIds.has(p.metadata.id));
    if (selected.length === 0 || analyzeProgress) return;

    const totalSteps = selected.length + 1;
    const entries: MatchEntry[] = [];
    try {
      for (let index = 0; index < selected.length; index += 1) {
        const project = selected[index];
        const focusTeamSide = getFocusTeamSide(project, teamId, teamName);
        const oppName = focusTeamSide === 'home' ? project.awayTeam.name : project.homeTeam.name;
        setAnalyzeProgress({
          loaded: index + 1,
          total: totalSteps,
          currentName: t('progressAnalyzingMatch', { match: `${t('vs')} ${oppName}` }),
        });
        await yieldToUi();
        const stats = buildProjectMatchStats(project);
        entries.push({ stats, focusTeamSide });
      }

      setAnalyzeProgress({
        loaded: totalSteps,
        total: totalSteps,
        currentName: t('progressAggregatingTeamStats'),
      });
      await yieldToUi();
      const opponentLabel = t('allOpponents', { defaultValue: 'All opponents' });
      const agg = buildAggregatedTeamMatchStats(entries, teamName ?? '?', opponentLabel);
      setAggregatedStats(agg);
      setSelectedMatches(selected);
      setActiveTab(initialTab);
      setPhase('analyze');
    } finally {
      setAnalyzeProgress(null);
    }
  };

  useEffect(() => {
    if (!autoOpen.current || isLoading) return;
    if (embedded) {
      if (selectedIds.size === 0) return;
    } else if (!openMatchId || !allMatches.some((p) => p.metadata.id === openMatchId)) return;
    autoOpen.current = false;
    void handleAnalyze(openTab ?? embedded?.tabs[0] ?? 'team-performance');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, allMatches, selectedIds, embeddedIdsKey]);

  const handleBack = () => {
    setPhase('select');
    setAggregatedStats(null);
  };

  const matchCount = selectedIds.size;
  const hasSideOutStudy = useMemo(
    () => Boolean(aggregatedStats && hasSideOutStudyData(aggregatedStats, 'home')),
    [aggregatedStats],
  );

  // The attack zones are read with the code tables of the first selected match.
  const zoneCodeTables = useMemo(
    () => (selectedMatches[0] ? getMatchCodeTables(selectedMatches[0]) : null),
    [selectedMatches],
  );
  const hasZoneAnalysis = useMemo(
    () => Boolean(aggregatedStats && zoneCodeTables && hasZoneAnalysisData(aggregatedStats, zoneCodeTables)),
    [aggregatedStats, zoneCodeTables],
  );

  useEffect(() => {
    if ((activeTab === 'sideout-study' && !hasSideOutStudy) || (activeTab === 'zone-analysis' && !hasZoneAnalysis)) {
      setActiveTab('team-performance');
    }
  }, [activeTab, hasSideOutStudy, hasZoneAnalysis]);

  // ── Phase: select ──────────────────────────────────────────

  const matchSelectionPhase = (
    <AppPageLayout
      className="app-page-card team-analysis-page__layout"
      headerClassName="app-page-card__header"
      contentClassName="app-page-card__content"
      header={(
        <div className="app-page-card__header-copy">
          <h1 className="app-page-card__title">
            {t('teamDataStudy', { defaultValue: 'Team statistics' })}
            {teamName ? `: ${teamName}` : ''}
          </h1>
          <p className="app-page-card__description">
            {t('selectMatchesForAnalysis', { defaultValue: 'Select matches to analyse' })}
          </p>
        </div>
      )}
    >
      {isLoading ? (
        <LoadingProgressBanner progress={loadProgress} />
      ) : analyzeProgress ? (
        <LoadingProgressBanner progress={analyzeProgress} />
      ) : allMatches.length === 0 ? (
        <div className="team-analysis-match-list__empty">
          {t('noMatchesForTeam', { defaultValue: 'No matches found for this team.' })}
        </div>
      ) : (
        <div className="team-analysis-match-list">
          <SelectableTable
            label={t('matchesAvailable', { defaultValue: 'matches' })}
            items={allMatches}
            getId={(project) => project.metadata.id}
            selectedIds={selectedIds}
            onChange={(ids) => setSelectedIds(new Set(ids))}
            emptyText={t('analyseSelectAtLeastOne', { defaultValue: 'Select at least one match' })}
            columns={[
              { key: 'opponent', label: t('tableColumnOpponent'), text: (project) => {
                const focusSide = getFocusTeamSide(project, teamId, teamName);
                return `${t('vs')} ${focusSide === 'home' ? project.awayTeam.name : project.homeTeam.name}`;
              } },
              { key: 'date', label: t('pickerColumnDate'), text: (project) => formatDisplayDate(project.metadata.playedAt) || '-' },
              { key: 'competition', label: t('competition'), text: (project) => [project.metadata.competition, project.metadata.season].filter(Boolean).join(' · ') || '-' },
              { key: 'side', label: t('tableColumnSide'), text: (project) => (getFocusTeamSide(project, teamId, teamName) === 'home'
                ? t('homeTeam', { defaultValue: 'Home' }) : t('awayTeam', { defaultValue: 'Away' })) },
              { key: 'result', label: t('pickerColumnResult'), text: (project) => formatProjectMatchResult(project, { goldenSetLabel: t('goldenSet').toLowerCase() }).text || '-' },
              { key: 'video', label: t('videoAnalysis'), text: (project) => (project.videoAnalysis?.source ? t('pickerVideoLinked') : t('pickerVideoNone')) },
            ]}
          />

          <div className="team-analysis-match-list__footer">
            <button
              type="button"
              className="btn-primary"
              disabled={matchCount === 0 || Boolean(analyzeProgress)}
              onClick={() => void handleAnalyze()}
            >
              {matchCount > 0
                ? t('analyzeSelectedMatches', { count: matchCount, defaultValue: `Analyse selected matches: ${matchCount}` })
                : t('analyseSelectAtLeastOne', { defaultValue: 'Select at least one match' })}
            </button>
          </div>
        </div>
      )}
    </AppPageLayout>
  );

  // ── Phase: analyze ─────────────────────────────────────────

  const similarityFocus = useMemo(() => {
    if (!aggregatedStats) return undefined;
    const teamIds = teamId ? [teamId] : [];
    const playerIds = aggregatedStats.playerStats
      .filter((p) => p.teamSide === 'home')
      .map((p) => p.playerId);
    return { teamIds, playerIds };
  }, [aggregatedStats, teamId]);

  // The code filters name the codes with the table of the team studied (its side of each match).
  const codeTableScope = useMemo(() => selectedMatches.map((match) => ({
    match,
    side: matchSideTeamId(match, 'home') === teamId ? 'home' as const : matchSideTeamId(match, 'away') === teamId ? 'away' as const : null,
  })), [selectedMatches, teamId]);

  // Where each touch of the matches studied is on video (only matches with a video).
  const touchVideoLocator = useMemo(() => createProjectsTouchVideoLocator(selectedMatches), [selectedMatches]);

  const analysisPhase = aggregatedStats ? (
    <AppPageLayout
      className="app-page-card team-analysis-page__layout"
      headerClassName="app-page-card__header"
      contentClassName="app-page-card__content analysis-page__content"
      header={(
        <div className="team-analysis-header">
          <div className="team-analysis-header__info">
            <div className="team-analysis-header__title">
              {teamName ?? t('teamDataStudy', { defaultValue: 'Team statistics' })}
            </div>
            <div className="team-analysis-header__subtitle">
              {t('selectedMatchesCount', { count: selectedMatches.length })}
            </div>
          </div>
          {embedded ? null : (
            <button
              type="button"
              className="btn-secondary team-analysis-header__back-btn"
              onClick={handleBack}
            >
              {t('changeMatchSelection', { defaultValue: 'Change selection' })}
            </button>
          )}
        </div>
      )}
    >
      <StatsTabBar
        ariaLabel={t('matchStatistics')}
        disabled={isExportingTab}
        active={activeTab}
        onSelect={setActiveTab}
        tabs={([
          ...(singleMatch ? [{ id: 'report' as const, label: t('matchReport') }] : []),
          { id: 'team-performance', label: t('performanceTeams') },
          { id: 'play-by-play', label: t('pbpTitle') },
          { id: 'player-performance', label: t('performancePlayer') },
          ...(hasSideOutStudy ? [{ id: 'sideout-study' as const, label: t('sideOutStudy') }] : []),
          ...(hasZoneAnalysis ? [{ id: 'zone-analysis' as const, label: t('zoneAnalysis') }] : []),
          { id: 'cross-rotation', label: t('crossRotationAnalysis') },
          ...(hasReferto ? [{ id: 'referto-analysis' as const, label: t('refertoAnalysis') }] : []),
          ...(trendsEnabled ? [{ id: 'trends' as const, label: t('trendsTitle') }] : []),
          { id: 'video-analysis', label: t('videoAnalysis') },
          { id: 'review', label: t('teamReviewTab') },
        ] as Array<{ id: AnalysisTab; label: string }>).filter((tab) => !embedded || embedded.tabs.includes(tab.id))}
      />

      {activeTab !== 'video-analysis' && activeTab !== 'review' && activeTab !== 'referto-analysis' && activeTab !== 'matchup' ? (
        <PhoneFold label={t('exportAndShare')}>
        <TabExportControl
          panelRef={exportPanelRef}
          tabId={activeTab}
          title={t(teamTabTitles[activeTab])}
          matchLabel={
            singleMatch && singleHomeTeam && singleAwayTeam
              ? `${singleHomeTeam.name} - ${singleAwayTeam.name}`
              : `${teamName ?? t('teamDataStudy', { defaultValue: 'Team statistics' })} · ${t('selectedMatchesCount', { count: selectedMatches.length })}`
          }
          onBusyChange={setIsExportingTab}
          buildSnapshot={activeTab === 'report' && singleMatch && singleHomeTeam && singleAwayTeam && singleScoutingConfig && singleMatchStats ? () => ({
            report: withShortPlayerIds(buildMatchTabellinoReport({
              homeTeam: singleHomeTeam,
              awayTeam: singleAwayTeam,
              metadata: singleMatch.metadata,
              scoutingConfig: singleScoutingConfig,
              eventLog: singleMatch.events,
              completedSets: singleCompletedSets,
              stats: singleMatchStats,
              lineupSnapshots: singleMatch.scoutingSession?.lineupSnapshots,
            })),
            filters: useFilterStore.getState().filters,
            selectedPlayerIds: [],
          }) : activeTab === 'play-by-play' ? () => {
            if (!playByPlayShareRef.current) throw new Error('No play by play on screen');
            return { playByPlay: playByPlayShareRef.current, filters: useFilterStore.getState().filters, selectedPlayerIds: [] };
          } : (activeTab === 'team-performance' || activeTab === 'player-performance' || activeTab === 'sideout-study' || activeTab === 'zone-analysis' || activeTab === 'cross-rotation') ? () => {
            // The aggregated figures of the selected matches, as the tab shows them.
            const { filters, selectedPlayerIds } = useFilterStore.getState();
            return {
              ...buildStatsSnapshot(aggregatedStats, { filters, selectedPlayerIds, scopeToPlayers: activeTab === 'player-performance' }),
              lockedTeam: 'home' as const,
              // The reader's Zone analysis opens with the courts the sender had on screen.
              ...(activeTab === 'zone-analysis' && zoneAnalysisShareRef.current ? { zoneAnalysis: zoneAnalysisShareRef.current } : {}),
            };
          } : activeTab === 'trends' && trendsEnabled ? () => {
            const trends = buildSharedTrendsSnapshot([{
              key: teamId ?? teamName ?? 'focus',
              label: teamName ?? t('teamDataStudy', { defaultValue: 'Team statistics' }),
              teamRef: { teamId, teamName },
              matches: selectedMatches,
            }]);
            if (!trends) throw new Error('No team for the Trends tab');
            return { trends, filters: useFilterStore.getState().filters, selectedPlayerIds: [] };
          } : undefined}
          onExportPdf={
            activeTab === 'report' && singleMatch && singleHomeTeam && singleAwayTeam && singleScoutingConfig && singleMatchStats
              ? () => exportMatchReportPdf({
                homeTeam: singleHomeTeam,
                awayTeam: singleAwayTeam,
                metadata: singleMatch.metadata,
                scoutingConfig: singleScoutingConfig,
                eventLog: singleMatch.events,
                completedSets: singleCompletedSets,
                stats: singleMatchStats,
                lineupSnapshots: singleMatch.scoutingSession?.lineupSnapshots,
              }, t)
              : activeTab === 'play-by-play'
                ? async () => { if (playByPlayShareRef.current) await exportPlayByPlayShare(playByPlayShareRef.current, t); }
                : undefined
          }
        />
        </PhoneFold>
      ) : null}
      <StatsCaptureContext.Provider value={isExportingTab}><div ref={exportPanelRef}>
      {activeTab === 'report' && singleMatch && singleHomeTeam && singleAwayTeam && singleScoutingConfig && singleMatchStats ? (
        <div className="stats-view-tabs__panel analysis-page__report-panel" role="tabpanel">
          <MatchReportTable
            homeTeam={singleHomeTeam}
            awayTeam={singleAwayTeam}
            metadata={singleMatch.metadata}
            scoutingConfig={singleScoutingConfig}
            eventLog={singleMatch.events}
            completedSets={singleCompletedSets}
            stats={singleMatchStats}
            lineupSnapshots={singleMatch.scoutingSession?.lineupSnapshots}
          />
        </div>
      ) : activeTab === 'play-by-play' ? (
        <div className="stats-view-tabs__panel analysis-page__report-panel" role="tabpanel">
          <TeamPlayByPlayPanel projects={selectedMatches} focusTeamId={teamId} focusTeamName={teamName} shareRef={playByPlayShareRef} />
        </div>
      ) : activeTab === 'team-performance' ? (
        <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
          <TeamPerformanceDashboard stats={aggregatedStats} lockedTeam="home" />
        </div>
      ) : activeTab === 'player-performance' ? (
        <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
          <PlayerPerformanceDashboard stats={aggregatedStats} lockedTeam="home" />
        </div>
      ) : activeTab === 'sideout-study' ? (
        <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
          <SideOutStudyPanel stats={aggregatedStats} lockedTeam="home" />
        </div>
      ) : activeTab === 'zone-analysis' && hasZoneAnalysis && zoneCodeTables ? (
        <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
          <ZoneAnalysisPanel
            stats={aggregatedStats}
            codeTables={zoneCodeTables}
            lockedTeam="home"
            shareRef={zoneAnalysisShareRef}
            videoSecondsOf={(touch) => touchVideoLocator(touch)?.seconds ?? null}
            onPlayVideo={(_seconds, touch) => {
              const located = touchVideoLocator(touch);
              if (!located) return;
              setVideoPlayRequest({ projectId: located.projectId, touchId: touch.id });
              setActiveTab('video-analysis');
            }}
          />
        </div>
      ) : activeTab === 'cross-rotation' ? (
        <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
          <CrossRotationAnalysisPanel stats={aggregatedStats} />
        </div>
      ) : activeTab === 'referto-analysis' && hasReferto ? (
        <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
          <RefertoAnalysisPanel projects={selectedMatches} sideOf={refertoSideOf} />
        </div>
      ) : activeTab === 'trends' && trendsEnabled ? (
        <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
          <TrendsPanel
            similarityFocus={similarityFocus}
            teamOptions={[
              {
                key: teamId ?? teamName ?? 'focus',
                label: teamName ?? t('teamDataStudy', { defaultValue: 'Team statistics' }),
                teamRef: { teamId, teamName },
                matches: selectedMatches,
              },
            ]}
          />
        </div>
      ) : activeTab === 'video-analysis' ? (
        <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
          <MultiVideoAnalysisPanel
            projects={selectedMatches}
            focusTeamId={teamId}
            focusTeamName={teamName}
            playRequest={videoPlayRequest}
            onPlayRequestHandled={() => setVideoPlayRequest(null)}
          />
        </div>
      ) : activeTab === 'review' ? (
        <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
          <TeamReviewPanel matches={selectedMatches} teamId={teamId} teamName={teamName} />
        </div>
      ) : null}
      {['report', 'team-performance', 'player-performance', 'trends'].includes(activeTab) ? <EfficiencyNote /> : null}
      </div></StatsCaptureContext.Provider>
      {/* One match only: how the two teams started each set. Read-only, outside the exported panel. */}
      {activeTab === 'report' && singleMatch ? (
        <SetStartsMemory key={singleMatch.metadata.id} project={singleMatch} side={getFocusTeamSide(singleMatch, teamId, teamName)} />
      ) : null}
    </AppPageLayout>
  ) : null;

  if (embedded) {
    // Inside the Tactical study: no page of its own, the matches are already chosen.
    return (
      <CodeTableScopeProvider matches={codeTableScope}>
        {phase === 'select' ? <LoadingProgressBanner progress={analyzeProgress ?? loadProgress} /> : analysisPhase}
      </CodeTableScopeProvider>
    );
  }

  return (
    <main className="app-page-screen">
      <div className="app-page-screen__container app-page-screen__container--wide">
        <CodeTableScopeProvider matches={codeTableScope}>
          {phase === 'select' ? matchSelectionPhase : analysisPhase}
        </CodeTableScopeProvider>
      </div>
    </main>
  );
}
