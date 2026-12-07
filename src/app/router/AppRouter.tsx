import { Suspense, lazy } from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { LandingPage } from '../../features/landing/pages/LandingPage';
import { MatchSetupPage } from '../../features/startup/pages/MatchSetupPage';
import { ScoutingPage } from '../../features/scouting/pages/ScoutingPage';
import { TeamsPage } from '../../features/teams/pages/TeamsPage';
import { ScoutingAppShell, StandardAppShell } from '../layout/AppShell';

/** Experimental opponent reports: reachable only once enabled in Settings. */
// Pages outside the match-day flow (analysis, charts, video, settings) load on
// demand, so the scouting screens start faster. The service worker still
// precaches every chunk, so they keep working offline.
function lazyPage<T extends Record<string, unknown>>(loader: () => Promise<T>, name: keyof T) {
  const Page = lazy(() => loader().then((module) => ({ default: module[name] as React.ComponentType })));
  return <Suspense fallback={null}><Page /></Suspense>;
}

const loadDataPage = lazyPage(() => import('../../features/landing/pages/LoadDataPage'), 'LoadDataPage');
const aboutPage = lazyPage(() => import('../../features/landing/pages/AboutPage'), 'AboutPage');
const settingsPage = lazyPage(() => import('../../features/landing/pages/SettingsPage'), 'SettingsPage');
const teamAnalysisPage = lazyPage(() => import('../../features/teams/pages/TeamAnalysisPage'), 'TeamAnalysisPage');
const tacticalStudyPage = lazyPage(() => import('../../features/opponent-reports/pages/TacticalStudyPage'), 'TacticalStudyPage');
const opponentReportsPage = lazyPage(() => import('../../features/opponent-reports/pages/OpponentReportsPage'), 'OpponentReportsPage');
const opponentReportEditorPage = lazyPage(() => import('../../features/opponent-reports/pages/OpponentReportEditorPage'), 'OpponentReportEditorPage');
const reportMatchupPage = lazyPage(() => import('../../features/opponent-reports/pages/ReportMatchupPage'), 'ReportMatchupPage');
const systemsPage = lazyPage(() => import('../../features/systems'), 'SystemsPage');
const analysisPage = lazyPage(() => import('../../features/analysis/pages/AnalysisPage'), 'AnalysisPage');
const metricsGlossaryPage = lazyPage(() => import('../../features/analytics/glossary/MetricsGlossaryPage'), 'MetricsGlossaryPage');
const videoPopoutPage = lazyPage(() => import('../../features/scouting/live/video/VideoPopoutPage'), 'VideoPopoutPage');
// Shared YouTube playlist links: standalone, everything it plays comes from the link.
const sharedTacticalReportPage = lazyPage(() => import('../../features/opponent-reports/pages/SharedTacticalReportPage'), 'SharedTacticalReportPage');
const sharedPlaylistPage = lazyPage(() => import('../../features/analysis/video/SharedPlaylistPage'), 'SharedPlaylistPage');
const shortLinkPage = lazyPage(() => import('../../features/sharing/ShortLinkPage'), 'ShortLinkPage');
const sharedStatsViewerPage = lazyPage(() => import('../../features/analytics/export/SharedStatsViewerPage'), 'SharedStatsViewerPage');

const DevLiveScoutingSmokePage = import.meta.env.DEV
  ? lazy(() =>
      import('../../features/scouting/pages/DevLiveScoutingSmokePage').then((m) => ({
        default: m.DevLiveScoutingSmokePage,
      }))
    )
  : null;

export function AppRouter() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<div className="app-root"><StandardAppShell /></div>}>
          <Route path="/" element={<LandingPage />} />
          <Route path="/load-data" element={loadDataPage} />
          <Route path="/about" element={aboutPage} />
          <Route path="/tutorial/:slug" element={aboutPage} />
          <Route path="/settings" element={settingsPage} />
          <Route path="/teams" element={<TeamsPage />} />
          <Route path="/team-analysis" element={teamAnalysisPage} />
          <Route path="/tactical-study" element={tacticalStudyPage} />
          <Route path="/opponent-reports" element={opponentReportsPage} />
          <Route path="/opponent-reports/:id" element={opponentReportEditorPage} />
          <Route path="/opponent-reports/:id/matchup" element={reportMatchupPage} />
          <Route path="/match" element={<MatchSetupPage />} />
          <Route path="/systems" element={systemsPage} />
          <Route path="/analysis" element={analysisPage} />
          <Route path="/metrics-glossary" element={metricsGlossaryPage} />
        </Route>
        <Route element={<div className="app-root"><ScoutingAppShell /></div>}>
          <Route path="/scouting" element={<ScoutingPage />} />
          {import.meta.env.DEV && DevLiveScoutingSmokePage ? (
            <Route
              path="/dev/live-scouting-smoke"
              element={
                <Suspense fallback={null}>
                  {DevLiveScoutingSmokePage && <DevLiveScoutingSmokePage />}
                </Suspense>
              }
            />
          ) : null}
        </Route>
        <Route path="/video-popout" element={videoPopoutPage} />
        <Route path="/tactical-report/:payload" element={sharedTacticalReportPage} />
        <Route path="/stats-viewer" element={sharedStatsViewerPage} />
        <Route path="/stats-viewer/:payload" element={sharedStatsViewerPage} />
        <Route path="/s/:provider/:id" element={shortLinkPage} />
        <Route path="/player" element={sharedPlaylistPage} />
        <Route path="/player/:payload" element={sharedPlaylistPage} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </HashRouter>
  );
}
