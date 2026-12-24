import { ActionIcon } from '@src/components/ActionIcon';
import { StatsCaptureContext } from '@src/features/analytics/export/stats-capture-context';
import { Link, useLocation } from 'react-router-dom';
import { EfficiencyNote } from '@src/features/analytics/EfficiencyNote';
import { withShortPlayerIds, buildStatsSnapshot } from '@src/features/analytics/export/shared-stats-snapshot';
import { buildSharedTrendsSnapshot } from '@src/features/analytics/export/shared-trends';
import { SNAPSHOT_TABS } from '@src/features/analytics/export/SharedStatsPanel';
import { useFilterStore } from '@src/features/analytics/stores/filter-store';
import { PhoneFold } from '@src/components/PhoneFold';
import { useMediaQuery } from '@src/lib/hooks/useMediaQuery';
import { TabExportControl } from '@src/features/analytics/export/TabExportControl';
import type { TranslationKey } from '@src/i18n';
import { exportPlayByPlayShare, PlayByPlayPanel, type PlayByPlayShare } from '@src/features/analytics/play-by-play/PlayByPlayPanel';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '@src/i18n';
import { LoadingProgressBanner, yieldToUi, type LoadProgressState } from '@src/components/LoadingProgressBanner';
import { AppPageLayout } from '@src/components/layout/AppPageLayout';
import { useAppStore } from '@src/app/store/app-store';
import { getMatchTeamSnapshot } from '@src/domain/match';
import { createDefaultScoutingMatchConfig } from '@src/domain/scouting';
import { getCompletedSetsFromEvents, mergeCompletedSets } from '@src/domain/scouting';
import type { MatchProject } from '@src/domain/match/types';
import { CodeTableScopeProvider } from '@src/features/code-tables/code-table-scope';
import { matchRepository } from '@src/infrastructure/repositories';
import { MatchResultDisplay } from '@src/features/scouting/components/MatchResultDisplay';
import { MatchReportTable } from '@src/features/scouting/components/MatchReportTable';
import { TeamPerformanceDashboard } from '@src/features/analytics/dashboard/TeamPerformanceDashboard';
import { PlayerPerformanceDashboard } from '@src/features/analytics/dashboard/PlayerPerformanceDashboard';
import { type MatchStats } from '@src/features/scouting/model/match-stats';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';
import { subscribeIndicatorSettings } from '@src/features/scouting/model/indicator-settings';
import {
  buildMatchReportHtml,
  buildMatchTabellinoReport,
  
  openPrintableMatchReportHtml,
  type BuildMatchReportDocumentInput } from '@src/features/scouting/model/match-report';
import { exportMatchReportPdf } from '@src/features/scouting/model/match-report-pdf';
import { formatProjectMatchResult } from '@src/features/scouting/model/match-result-format';
import { exportMatchToDataVolley, downloadDataVolleyFile } from '@src/features/export/datavolley';
import { exportMatchAsOvs } from '@src/features/sync/export/export-match';
import { SideOutStudyPanel } from '@src/features/analytics/sideout/SideOutStudyPanel';
import { hasSideOutStudyData } from '@src/features/analytics/sideout/sideout-distribution';
import { CrossRotationAnalysisPanel } from '@src/features/analytics/cross-rotation/CrossRotationAnalysisPanel';
import { ZoneAnalysisPanel } from '@src/features/analytics/zone-analysis/ZoneAnalysisPanel';
import { hasZoneAnalysisData } from '@src/features/analytics/zone-analysis/zone-analysis';
import type { ZoneAnalysisChoices } from '@src/features/analytics/zone-analysis/zone-analysis-choices';
import { getMatchCodeTables } from '@src/domain/match/code-tables';
import { createTouchVideoSecondsResolver } from '../video/video-event-index';
import { TrendsPanel } from '@src/features/analytics/trends/TrendsPanel';
import { useIsAnyTrendsFeatureEnabled } from '@src/app/store/experimental-features-store';
import { filterMatchesForTeam } from '@src/features/teams/model/team-match-filter';
import { VideoAnalysisPanel } from '../video/VideoAnalysisPanel';
import { PointNotesPanel } from '../video/PointNotesPanel';
import { useIsRefertoEnabled } from '@src/app/store/experimental-features-store';
import { refertoCrossRotationRallies } from '@src/features/analytics/referto/referto-cross-rotation';
import { RefertoAnalysisPanel } from '@src/features/analytics/referto/RefertoAnalysisPanel';
import { refertoOwnSide } from '@src/features/analytics/referto/referto-analysis';
import { formatDisplayDate } from '@src/lib/utils/local-date';
import { StatsTabBar, type StatsTabId } from '@src/features/analytics/stats-tabs/StatsTabBar';
import { CurrentMatchMatchup } from '@src/features/analytics/matchup/components/CurrentMatchMatchup';
import '@src/features/scouting/scouting-screen.css';

const statsViewTitles: Record<StatsView, TranslationKey> = {
  'play-by-play': 'pbpTitle', report: 'matchReport', 'team-performance': 'performanceTeams',
  'player-performance': 'performancePlayer', 'sideout-study': 'sideOutStudy',
  'zone-analysis': 'zoneAnalysis', 'cross-rotation': 'crossRotationAnalysis', trends: 'trendsTitle', 'video-analysis': 'videoAnalysis',
  notes: 'pointNoteTab', 'referto-analysis': 'refertoAnalysis', matchup: 'matchupTabTitle',
};

type StatsView = Exclude<StatsTabId, 'review'>;

export function AnalysisPage() {
  const { t } = useTranslation();
  const isPhone = useMediaQuery('(max-width: 720px)');
  const activeProject = useAppStore((state) => state.activeProject);
  const trendsEnabled = useIsAnyTrendsFeatureEnabled();
  // Experimental, Italy only: the scoresheet analysis tab, for a match that has a scoresheet.
  const hasReferto = useIsRefertoEnabled() && Boolean(activeProject?.referto);
  const refertoRallies = useMemo(() => (hasReferto && activeProject ? refertoCrossRotationRallies(activeProject) : null), [hasReferto, activeProject]);
  const hasPointNotes = (activeProject?.videoAnalysis?.notes?.length ?? 0) > 0;
  const location = useLocation();
  // The home page can open a specific view directly (e.g. the video analysis).
  const [statsView, setStatsView] = useState<StatsView>(() => (location.state as { view?: StatsView } | null)?.view ?? 'report');
  const [isExportingTab, setIsExportingTab] = useState(false);
  // A zone analysis attack opened in Video analysis.
  const [videoSeekSeconds, setVideoSeekSeconds] = useState<number | null>(null);
  const zoneVideoSecondsOf = useMemo(() => {
    const analysis = activeProject?.videoAnalysis;
    if (!activeProject || !analysis?.source || statsView !== 'zone-analysis') return undefined;
    return createTouchVideoSecondsResolver(activeProject.events, analysis);
  }, [activeProject, statsView]);
  const exportPanelRef = useRef<HTMLDivElement>(null);
  // The play by play on screen, for its share link.
  const playByPlayShareRef = useRef<PlayByPlayShare | null>(null);
  // The filters and values on the Zone analysis tab, for its share link.
  const zoneAnalysisShareRef = useRef<ZoneAnalysisChoices | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  // A failed export is said on the page, next to the export buttons, not in a browser alert.
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportProgress, setExportProgress] = useState<LoadProgressState | null>(null);
  const [computeProgress, setComputeProgress] = useState<LoadProgressState | null>(null);
  const [matchStats, setMatchStats] = useState<MatchStats | null>(null);
  const hasZoneAnalysis = useMemo(
    () => !!matchStats && !!activeProject && hasZoneAnalysisData(matchStats, getMatchCodeTables(activeProject)),
    [matchStats, activeProject],
  );
  const [matchReportHtml, setMatchReportHtml] = useState('');
  const [allMatches, setAllMatches] = useState<MatchProject[]>([]);
  // The code filters name the codes with the tables of the two teams of the match.
  const codeTableScope = useMemo(() => (activeProject ? [{ match: activeProject }] : []), [activeProject]);

  useEffect(() => {
    if (!trendsEnabled && statsView === 'trends') {
      setStatsView('report');
    }
    if (!hasReferto && statsView === 'referto-analysis') {
      setStatsView('report');
    }
    if (!hasPointNotes && statsView === 'notes') {
      setStatsView('report');
    }
    // A match without attack zones has no zone analysis (wait for the stats before deciding).
    if (matchStats && !hasZoneAnalysis && statsView === 'zone-analysis') {
      setStatsView('report');
    }
  }, [trendsEnabled, hasReferto, hasPointNotes, statsView, matchStats, hasZoneAnalysis]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const matches = await matchRepository.list();
      if (!cancelled) setAllMatches(matches);
    })();
    return () => { cancelled = true; };
  }, []);

  const homeTeam = useMemo(
    () => (activeProject ? getMatchTeamSnapshot(activeProject, 'home') : null),
    [activeProject],
  );
  const awayTeam = useMemo(
    () => (activeProject ? getMatchTeamSnapshot(activeProject, 'away') : null),
    [activeProject],
  );
  const completedSets = useMemo(() => (
    activeProject
      ? mergeCompletedSets(
          activeProject.scoutingSession?.completedSets,
          getCompletedSetsFromEvents(activeProject.events),
        )
      : []
  ), [activeProject]);
  const matchResult = activeProject
    ? formatProjectMatchResult(activeProject, { goldenSetLabel: t('goldenSet').toLowerCase() })
    : null;
  const scoutingConfig = useMemo(() => (
    activeProject
      ? activeProject.scoutingConfig ?? createDefaultScoutingMatchConfig(activeProject.metadata.format)
      : null
  ), [activeProject]);

  /** The match the numbers on screen belong to. */
  const computedMatchIdRef = useRef<string | null>(null);
  const [indicatorVersion, setIndicatorVersion] = useState(0);

  useEffect(() => subscribeIndicatorSettings(() => setIndicatorVersion((v) => v + 1)), []);

  useEffect(() => {
    if (!activeProject || !homeTeam || !awayTeam || !scoutingConfig) {
      computedMatchIdRef.current = null;
      setMatchStats(null);
      setMatchReportHtml('');
      setComputeProgress(null);
      return;
    }
    let cancelled = false;
    // The same match saved again (a sync point, a star, a note): the numbers are
    // refreshed behind the page. The progress takes the page off the screen, and
    // with it the video being watched.
    const isRefresh = computedMatchIdRef.current === activeProject.metadata.id;
    const showProgress = (progress: LoadProgressState) => { if (!isRefresh) setComputeProgress(progress); };
    void (async () => {
      showProgress({ loaded: 1, total: 3, currentName: t('progressComputingMatchStats') });
      await yieldToUi();
      if (cancelled) return;
      const stats = buildProjectMatchStats(activeProject);
      if (cancelled) return;

      showProgress({ loaded: 2, total: 3, currentName: t('progressGeneratingMatchReport') });
      await yieldToUi();
      if (cancelled) return;
      const html = buildMatchReportHtml({
        homeTeam,
        awayTeam,
        metadata: activeProject.metadata,
        scoutingConfig,
        eventLog: activeProject.events,
        completedSets,
        stats,
        lineupSnapshots: activeProject.scoutingSession?.lineupSnapshots,
        t,
      });
      if (cancelled) return;

      showProgress({ loaded: 3, total: 3, currentName: t('progressPreparingAnalysisViews') });
      await yieldToUi();
      if (cancelled) return;
      computedMatchIdRef.current = activeProject.metadata.id;
      setMatchStats(stats);
      setMatchReportHtml(html);
      setComputeProgress(null);
    })();
    return () => { cancelled = true; };
  }, [activeProject, awayTeam, completedSets, homeTeam, indicatorVersion, scoutingConfig, t]);

  const hasSideOutStudy = useMemo(
    () => Boolean(matchStats && hasSideOutStudyData(matchStats)),
    [matchStats],
  );

  useEffect(() => {
    if (statsView === 'sideout-study' && !hasSideOutStudy) {
      setStatsView('report');
    }
  }, [statsView, hasSideOutStudy]);

  const similarityFocus = useMemo(() => {
    if (!activeProject) return undefined;
    const teamIds = [activeProject.homeSelection.archivedTeamId, activeProject.awaySelection.archivedTeamId]
      .filter((id): id is string => Boolean(id));
    const playerIds = [...(homeTeam?.players ?? []), ...(awayTeam?.players ?? [])].map((p) => p.id);
    return { teamIds, playerIds };
  }, [activeProject, homeTeam, awayTeam]);

  const trendsTeamOptions = useMemo(() => {
    if (!activeProject || !homeTeam || !awayTeam) return [];
    const homeRef = { teamId: activeProject.homeSelection.archivedTeamId, teamName: homeTeam.name };
    const awayRef = { teamId: activeProject.awaySelection.archivedTeamId, teamName: awayTeam.name };
    return [
      {
        key: 'home',
        label: homeTeam.name,
        teamRef: homeRef,
        matches: filterMatchesForTeam(allMatches, homeRef.teamId, homeRef.teamName),
      },
      {
        key: 'away',
        label: awayTeam.name,
        teamRef: awayRef,
        matches: filterMatchesForTeam(allMatches, awayRef.teamId, awayRef.teamName),
      },
    ];
  }, [activeProject, homeTeam, awayTeam, allMatches]);

  const matchReportInput = useMemo<BuildMatchReportDocumentInput | null>(() => {
    if (!activeProject || !homeTeam || !awayTeam || !matchStats || !scoutingConfig) {
      return null;
    }

    return {
      homeTeam,
      awayTeam,
      metadata: activeProject.metadata,
      scoutingConfig,
      eventLog: activeProject.events,
      completedSets,
      stats: matchStats,
      lineupSnapshots: activeProject.scoutingSession?.lineupSnapshots,
    };
  }, [activeProject, awayTeam, completedSets, homeTeam, matchStats, scoutingConfig]);

  const handleOpenPrintableMatchReport = () => {
    if (!matchReportHtml) {
      return;
    }

    openPrintableMatchReportHtml(matchReportHtml);
  };


  const handleExportPdf = async () => {
    if (!matchReportInput || isExportingPdf) {
      return;
    }

    setExportError(null);
    setIsExportingPdf(true);
    setExportProgress({ loaded: 1, total: 2, currentName: t('progressExportingFormat', { format: 'PDF' }) });
    await yieldToUi();
    try {
      await exportMatchReportPdf(matchReportInput, t);
      setExportProgress({ loaded: 2, total: 2, currentName: t('progressSavingFile') });
    } catch (error) {
      console.error('Error exporting match report PDF:', error);
      setExportError(t('exportPdfFailed'));
    } finally {
      setIsExportingPdf(false);
      setExportProgress(null);
    }
  };

  const handleExportDataVolley = () => {
    if (!activeProject) {
      return;
    }

    const result = exportMatchToDataVolley(activeProject);
    void downloadDataVolleyFile(result.fileName, result.text);

    const errorCount = result.diagnostics.filter((d) => d.severity === 'error').length;
    const warningCount = result.diagnostics.filter((d) => d.severity === 'warning').length;
    if (errorCount > 0 || warningCount > 0) {
      // eslint-disable-next-line no-console
      console.info(
        `[DataVolley export] ${result.fileName} - ${result.diagnostics.length} diagnostic(s): ${errorCount} error(s), ${warningCount} warning(s)`,
        result.diagnostics,
      );
    }
  };

  const handleExportTiebreak = async () => {
    if (!activeProject) {
      return;
    }

    try {
      // Loaded on demand: it brings in SQLite (sql.js) and the file template.
      const { exportMatchToTiebreak, downloadTiebreakFile } = await import('@src/features/export/tiebreak');
      const result = await exportMatchToTiebreak(activeProject);
      await downloadTiebreakFile(result);
      if (result.diagnostics.length > 0) {
        // eslint-disable-next-line no-console
        console.info(`[Tiebreak Tech export] ${result.fileName}`, result.diagnostics);
      }
    } catch (error) {
      console.error('Error exporting Tiebreak Tech file:', error);
      setExportError(t('exportTiebreakFailed'));
    }
  };

  const handleExportOvs = async () => {
    if (!activeProject) {
      return;
    }

    try {
      await exportMatchAsOvs(activeProject);
    } catch (error) {
      console.error('Error exporting .ovs file:', error);
      setExportError(t('ovsExportFailed'));
    }
  };

  // The whole match as files; on a phone they are in the "Export and share" row, below the tabs.
  const matchActions = (
    <div className="analysis-page__actions">
      {statsView === 'report' ? <>
      <button
        type="button"
        className="btn-secondary icon-button"
        onClick={handleOpenPrintableMatchReport}
        title={t('openPrintableReport')}
        aria-label={t('openPrintableReport')}
      >
        <ActionIcon name="print" size={24} />
        <span className="icon-button__label">{t('openPrintableReport')}</span>
      </button>
      </> : null}
      <button
        type="button"
        className="btn-secondary icon-button"
        onClick={handleExportDataVolley}
        title={t('exportDataVolleyHelp')}
        aria-label={t('exportDataVolley')}
      >
        <ActionIcon name="download" size={24} />
        <span className="icon-button__label">{t('exportDataVolley')}</span>
      </button>
      <button
        type="button"
        className="btn-secondary icon-button"
        onClick={() => void handleExportTiebreak()}
        title={t('exportTiebreakHelp')}
        aria-label={t('exportTiebreak')}
      >
        <ActionIcon name="tiebreak" size={24} />
        <span className="icon-button__label">{t('exportTiebreak')}</span>
      </button>
      <button
        type="button"
        className="btn-secondary icon-button"
        onClick={handleExportOvs}
        title={t('exportOvsHelp')}
        aria-label={t('exportOvs')}
      >
        <ActionIcon name="ovs" size={24} />
        <span className="icon-button__label">{t('exportOvs')}</span>
      </button>
    </div>
  );

  return (
    <CodeTableScopeProvider matches={codeTableScope}>
    <main className="app-page-screen">
      <div className="app-page-screen__container app-page-screen__container--wide">
        <AppPageLayout
          className="app-page-card analysis-page__layout"
          headerClassName="app-page-card__header"
          contentClassName="app-page-card__content analysis-page__content"
          header={(
            <div className="app-page-card__header-copy">
              <h1 className="app-page-card__title">{t('matchStatistics')}</h1>
              <p className="app-page-card__description">{activeProject ? t('analysisDescription') : t('noActiveProject')}</p>
              {activeProject && homeTeam && awayTeam ? (
                <p className="analysis-page__match-info">
                  <strong>{homeTeam.name} - {awayTeam.name}</strong>
                  {[
                    formatDisplayDate(activeProject.metadata.playedAt, { withTime: true }),
                    activeProject.metadata.competition,
                    activeProject.metadata.matchNumber ? `${t('matchNumberShort')} ${activeProject.metadata.matchNumber}` : '',
                    activeProject.metadata.venue,
                  ].filter(Boolean).map((part) => ` · ${part}`).join('')}
                </p>
              ) : null}
            </div>
          )}
        >
          {activeProject && computeProgress ? (
            <LoadingProgressBanner progress={computeProgress} />
          ) : activeProject && matchResult && matchStats ? (
            <>
              {exportProgress ? <LoadingProgressBanner progress={exportProgress} marginBottom="0.75rem" /> : null}
              <div className="analysis-page__summary">
                <span className="load-data-card__result-label">
                  {matchResult.hasResult ? t('finalResult') : t('currentResult')}
                </span>
                {matchResult.hasResult ? (
                  <MatchResultDisplay
                    result={matchResult}
                    goldenSetLabel={t('goldenSet').toLowerCase()}
                  />
                ) : (
                  <span>{t('matchNotStarted')}</span>
                )}
              </div>
              {exportError ? <p role="alert" className="video-analysis__error">{exportError}</p> : null}
              {isPhone ? null : matchActions}

              <StatsTabBar
                ariaLabel={t('matchStatistics')}
                disabled={isExportingTab}
                active={statsView}
                onSelect={setStatsView}
                tabs={[
                  { id: 'play-by-play', label: t('pbpTitle') },
                  { id: 'report', label: t('matchReport') },
                  { id: 'team-performance', label: t('performanceTeams') },
                  { id: 'player-performance', label: t('performancePlayer') },
                  ...(hasSideOutStudy ? [{ id: 'sideout-study' as const, label: t('sideOutStudy') }] : []),
                  ...(hasZoneAnalysis ? [{ id: 'zone-analysis' as const, label: t('zoneAnalysis') }] : []),
                  { id: 'cross-rotation', label: t('crossRotationAnalysis') },
                  { id: 'matchup', label: t('matchupTabTitle') },
                  ...(hasReferto ? [{ id: 'referto-analysis' as const, label: t('refertoAnalysis') }] : []),
                  ...(trendsEnabled ? [{ id: 'trends' as const, label: t('trendsTitle') }] : []),
                  {
                    id: 'video-analysis',
                    label: t('videoAnalysis'),
                    title: activeProject?.videoAnalysis?.source ? t('videoAnalysisLinkedHint') : undefined,
                    badge: activeProject?.videoAnalysis?.source
                      ? <span className="stats-view-tabs__badge" aria-label={t('videoAnalysisLinkedHint')}> ●</span>
                      : undefined,
                  },
                  ...(hasPointNotes ? [{ id: 'notes' as const, label: t('pointNoteTab') }] : []),
                ]}
              />

              <PhoneFold label={t('exportAndShare')}>
              {isPhone ? matchActions : null}
              {statsView !== 'video-analysis' && statsView !== 'referto-analysis' && statsView !== 'matchup' ? <TabExportControl
                panelRef={exportPanelRef}
                tabId={statsView}
                title={t(statsViewTitles[statsView])}
                matchLabel={`${homeTeam?.name ?? ''} - ${awayTeam?.name ?? ''}`}
                onBusyChange={setIsExportingTab}
                buildSnapshot={matchStats && SNAPSHOT_TABS.includes(statsView) && (statsView !== 'report' || matchReportInput) ? () => {
                  const { filters, selectedPlayerIds } = useFilterStore.getState();
                  if (statsView === 'trends') {
                    const trends = buildSharedTrendsSnapshot(trendsTeamOptions);
                    if (!trends) throw new Error('No team for the Trends tab');
                    return { trends, filters, selectedPlayerIds: [] };
                  }
                  if (statsView === 'play-by-play') {
                    if (!playByPlayShareRef.current) throw new Error('No play by play on screen');
                    return { playByPlay: playByPlayShareRef.current, filters, selectedPlayerIds: [] };
                  }
                  if (statsView === 'report' && matchReportInput) {
                    // The scoresheet only: no rallies, no events.
                    return { report: withShortPlayerIds(buildMatchTabellinoReport(matchReportInput)), filters, selectedPlayerIds: [] };
                  }
                  return {
                    ...buildStatsSnapshot(matchStats, { filters, selectedPlayerIds, scopeToPlayers: statsView === 'player-performance' }),
                    // The reader's Zone analysis opens with the courts the sender had on screen.
                    ...(statsView === 'zone-analysis' && zoneAnalysisShareRef.current ? { zoneAnalysis: zoneAnalysisShareRef.current } : {}),
                  };
                } : undefined}
                onExportPdf={statsView === 'report' && matchReportInput ? handleExportPdf
                  : statsView === 'play-by-play' ? async () => { if (playByPlayShareRef.current) await exportPlayByPlayShare(playByPlayShareRef.current, t); }
                  : undefined}
              /> : null}
              </PhoneFold>
              <StatsCaptureContext.Provider value={isExportingTab}><div ref={exportPanelRef}>
              {statsView === 'play-by-play' ? (
                <div className="stats-view-tabs__panel analysis-page__report-panel" role="tabpanel">
                  {homeTeam && awayTeam && matchStats ? <PlayByPlayPanel key={activeProject.metadata.id} homeTeam={homeTeam} awayTeam={awayTeam} stats={matchStats} eventLog={activeProject.events} metadata={activeProject.metadata} shareRef={playByPlayShareRef} /> : null}
                </div>
              ) : statsView === 'report' ? (
                <div
                  className="stats-view-tabs__panel analysis-page__report-panel"
                  role="tabpanel"
                >
                  {homeTeam && awayTeam && scoutingConfig ? (
                    <MatchReportTable
                      homeTeam={homeTeam}
                      awayTeam={awayTeam}
                      metadata={activeProject.metadata}
                      scoutingConfig={scoutingConfig}
                      eventLog={activeProject.events}
                      completedSets={completedSets}
                      stats={matchStats}
                      lineupSnapshots={activeProject.scoutingSession?.lineupSnapshots}
                    />
                  ) : null}
                </div>
              ) : statsView === 'team-performance' ? (
                <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
                  <TeamPerformanceDashboard stats={matchStats} />
                </div>
              ) : statsView === 'player-performance' ? (
                <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
                  <PlayerPerformanceDashboard stats={matchStats} />
                </div>
              ) : statsView === 'sideout-study' ? (
                <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
                  <SideOutStudyPanel stats={matchStats} />
                </div>
              ) : statsView === 'zone-analysis' && matchStats && hasZoneAnalysis ? (
                <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
                  <ZoneAnalysisPanel
                    stats={matchStats}
                    codeTables={getMatchCodeTables(activeProject)}
                    shareRef={zoneAnalysisShareRef}
                    videoSecondsOf={zoneVideoSecondsOf}
                    onPlayVideo={(seconds) => {
                      setVideoSeekSeconds(Math.max(0, seconds - (activeProject.videoAnalysis?.paddingBeforeSeconds ?? 0)));
                      setStatsView('video-analysis');
                    }}
                  />
                </div>
              ) : statsView === 'cross-rotation' ? (
                <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
                  <CrossRotationAnalysisPanel stats={matchStats} refertoRallies={refertoRallies} />
                </div>
              ) : statsView === 'matchup' ? (
                // Built only while this tab is open: the other tabs never pay for it.
                <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
                  <CurrentMatchMatchup key={activeProject.metadata.id} project={activeProject} />
                </div>
              ) : statsView === 'referto-analysis' && hasReferto ? (
                <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
                  <RefertoAnalysisPanel projects={[activeProject]} sideOf={(project) => refertoOwnSide(project) ?? 'home'} />
                </div>
              ) : statsView === 'trends' && trendsEnabled ? (
                <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
                  <TrendsPanel similarityFocus={similarityFocus} teamOptions={trendsTeamOptions} />
                </div>
              ) : statsView === 'video-analysis' ? (
                <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
                  <VideoAnalysisPanel project={activeProject} initialSeekSeconds={videoSeekSeconds} onInitialSeekHandled={() => setVideoSeekSeconds(null)} />
                </div>
              ) : statsView === 'notes' && hasPointNotes ? (
                <div className="stats-view-tabs__panel analysis-page__charts-panel" role="tabpanel">
                  <PointNotesPanel project={activeProject} />
                </div>
              ) : null}
              {['report', 'team-performance', 'player-performance', 'trends'].includes(statsView) ? <EfficiencyNote /> : null}
              </div></StatsCaptureContext.Provider>
            </>
          ) : (
            <div className="analysis-page__placeholder">
              <p className="analysis-page__placeholder-copy">{t('noActiveProject')}</p>
              {/* Statistics open from a match: send the user where matches are listed. */}
              <p className="analysis-page__placeholder-copy">{t('analysisPickMatchHint')}</p>
              <Link to="/load-data" className="btn-primary">{t('loadData')}</Link>
            </div>
          )}
        </AppPageLayout>
      </div>
    </main>
    </CodeTableScopeProvider>
  );
}
