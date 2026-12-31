// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from '@src/i18n';
import { ChipSelect } from '@src/components/filter-chips/FilterChips';
import { LoadingProgressBanner, yieldToUi, type LoadProgressState } from '@src/components/LoadingProgressBanner';
import { SearchableSelect } from '@src/components/SearchableSelect';
import { SelectableTable } from '@src/components/SelectableTable';
import { TeamSelectBox } from '@src/components/TeamSelectBox';
import { AppPageLayout } from '@src/components/layout/AppPageLayout';
import type { MatchProject } from '@src/domain/match/types';
import type { OpponentReport, OpponentReportTeamRef } from '@src/domain/opponent-report/types';
import { MatchupPanel, StartRankingTable, useMatchupText, type MatchupSection, type MatchupSelection } from '@src/features/analytics/matchup/components';
import { normalizeRbDistribution } from '@src/features/analytics/matchup/model/constraints';
import { buildMatchupDataset, matchupDatasetCacheKey, type BuildMatchupDatasetInput, type MatchupDataset } from '@src/features/analytics/matchup/model/dataset';
import { opponentStartHabitsOfMatches, type OpponentStartHabits, type StartDistribution } from '@src/features/analytics/matchup/model/opponent-start-habits';
import { matchupSchemesForTeam } from '@src/features/analytics/matchup/model/scheme-provider';
import { habitsSectionSummary, opponentLineupSectionSummary, rankingSectionSummary } from '@src/features/analytics/matchup/model/summary';
import { buildLineupSheetData, renderLineupSheetSvg } from '@src/features/analytics/matchup/model/svg';
import { ROTATION_INDEXES, type RoleGroup, type RotationIndex, type TeamId } from '@src/features/analytics/matchup/model/types';
import { formatProjectMatchResult } from '@src/features/scouting/model/match-result-format';
import { useDefenseSystemStore, useReceptionSystemStore } from '@src/features/systems/model';
import { matchRepository, opponentReportRepository } from '@src/infrastructure/repositories';
import { formatDisplayDate } from '@src/lib/utils/local-date';
import { listMatchesOfTeam, listTeamsInMatches, teamRefKey } from '../model/opponent-matches';
import {
  buildReportMatchupRanking,
  defaultOwnMatchIds,
  opponentMatchesOfReport,
  ownTeamCandidates,
  ownTeamOfReport,
  previousSetOf,
  resolveOwnMatches,
  sanitizeReportMatchup,
  withMatchupFieldsOf,
  withReportMatchup,
  type ReportMatchupState,
} from '../model/report-matchup';
import { trackReportSave, whenReportSavesSettle } from '../model/report-save-order';
import { matchScopeKey } from '../model/report-scope';
import { opponentReportTitle } from '../model/report-title';
import { useTeamListRoles } from './use-team-list';
import '@src/features/teams/pages/team-analysis-page.css';
import './opponent-reports.css';

type SetChoice = 'first' | 'later' | 'tiebreak';

const ROLES: readonly RoleGroup[] = ['setter', 'outside', 'opposite', 'middle', 'libero'];
/** Below these a team's numbers rest on little: the page says so. */
const FEW_MATCHES = 2;
const FEW_SETS = 6;

interface BuiltDataset {
  key: string;
  dataset: MatchupDataset | null;
  failed: boolean;
}

/**
 * The Matchup of a tactical report: the coach picks the own team and its matches, the opponent
 * and its matches are those of the report. The page builds the dataset from the two histories,
 * ranks the six starts against the usual starts of the opponent and shows the shared panel.
 * Every choice is saved on the report (own team and the optional `matchup` field only).
 */
export function ReportMatchupPage({ reportId, embedded = false }: { reportId?: string; embedded?: boolean } = {}) {
  const { t, locale } = useTranslation();
  const navigate = useNavigate();
  const params = useParams();
  const id = reportId ?? params.id ?? '';
  const [report, setReport] = useState<OpponentReport | null>(null);
  const [projects, setProjects] = useState<MatchProject[] | null>(null);
  const [loadProgress, setLoadProgress] = useState<LoadProgressState | null>(null);
  const [missing, setMissing] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [showOthers, setShowOthers] = useState(false);
  const [built, setBuilt] = useState<BuiltDataset | null>(null);
  const [panelToken, setPanelToken] = useState(0);
  // The choice of the teams and of the matches: open until it is done, then one line the coach can open again. Null = not touched yet.
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null);
  const latestRef = useRef<OpponentReport | null>(null);
  const pendingRef = useRef<OpponentReport | null>(null);
  const queueRef = useRef(Promise.resolve());
  const mountedRef = useRef(true);
  const receptionBlocks = useReceptionSystemStore((state) => state.receptionSystemBlocks);
  const defenseBlocks = useDefenseSystemStore((state) => state.defenseSystemBlocks);

  // Same saving pattern as the report editor: one queue, a short wait after each change, a flush on leaving.
  // This page owns two fields only (own team and Matchup choices): it writes them onto the report
  // as it is stored now, so what the editor saved in the meantime is never written back old.
  const persist = useCallback((next: OpponentReport) => {
    queueRef.current = queueRef.current.catch(() => { }).then(async () => {
      try {
        const stored = await opponentReportRepository.getById(next.id);
        await opponentReportRepository.save(stored ? withMatchupFieldsOf(stored, next) : next);
        if (pendingRef.current === next) pendingRef.current = null;
        if (mountedRef.current && latestRef.current === next) setSaveState('saved');
      } catch (error) {
        console.error('Tactical report save failed', error);
        if (mountedRef.current) setSaveState('error');
      }
    });
    // The report editor reads the report only after this save has ended.
    trackReportSave(next.id, queueRef.current);
  }, []);

  useEffect(() => {
    let cancelled = false;
    // A save the report editor handed over while leaving comes first: the report is read after it.
    void whenReportSavesSettle(id).then(() => Promise.all([
      opponentReportRepository.getById(id),
      matchRepository.listWithProgress((progress) => { if (!cancelled) setLoadProgress(progress); }),
    ])).then(([loaded, all]) => {
      if (cancelled) return;
      if (!loaded) { setMissing(true); return; }
      latestRef.current = loaded;
      setReport(loaded);
      setProjects(all);
    }).catch(() => { if (!cancelled) setMissing(true); });
    return () => { cancelled = true; };
  }, [id]);

  const update = useCallback((change: (current: OpponentReport) => OpponentReport) => {
    const current = latestRef.current;
    if (!current) return;
    const next = change(current);
    if (next === current) return;
    latestRef.current = next;
    pendingRef.current = next;
    setSaveState('saving');
    setReport(next);
  }, []);

  useEffect(() => {
    if (!pendingRef.current) return;
    const next = pendingRef.current;
    const timer = window.setTimeout(() => persist(next), 600);
    return () => window.clearTimeout(timer);
  }, [report, persist]);

  useEffect(() => {
    mountedRef.current = true;
    const flush = () => { if (pendingRef.current) persist(pendingRef.current); };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
      mountedRef.current = false;
    };
  }, [persist]);

  const updateMatchup = useCallback((change: Partial<ReportMatchupState>) => {
    update((current) => withReportMatchup(current, change, Date.now()));
  }, [update]);

  const opponent = report?.opponent ?? null;
  const hasOpponent = Boolean(opponent && (opponent.archivedTeamId || opponent.name.trim()));
  const saved = useMemo(() => sanitizeReportMatchup(report?.matchup) ?? {}, [report?.matchup]);
  const firstServe: TeamId = saved.firstServe ?? 'A';
  const target = saved.target ?? 25;
  const setStage = saved.setStage ?? 'first';
  const setChoice: SetChoice = target === 15 ? 'tiebreak' : setStage;
  const bMode: RotationIndex | 'auto' = saved.bStart ?? 'auto';

  const teams = useMemo(() => listTeamsInMatches(projects ?? []), [projects]);
  const ownTeams = useMemo(() => (opponent ? ownTeamCandidates(teams, opponent) : []), [teams, opponent]);
  const ownTeam = useMemo(() => (report ? ownTeamOfReport(report) : null), [report?.ownTeam, report?.opponent]);
  const opponentSelection = useMemo(
    () => (report && projects ? opponentMatchesOfReport(report, projects) : { matches: [], scopeKey: undefined }),
    [projects, report?.opponent, report?.matchIds, report?.draftStatus, report?.sourceScopeKey],
  );
  const opponentMatches = opponentSelection.matches;
  const scopeKey = opponentSelection.scopeKey;
  const ownMatches = useMemo(() => (ownTeam && projects ? listMatchesOfTeam(projects, ownTeam) : []), [projects, ownTeam]);
  const ownSelected = useMemo(() => resolveOwnMatches(ownMatches, saved.ownMatchIds, scopeKey), [ownMatches, saved.ownMatchIds, scopeKey]);
  const ownSelectedIds = useMemo(() => new Set(ownSelected.map(({ project }) => project.metadata.id)), [ownSelected]);
  const defaultOwnIds = useMemo(() => new Set(defaultOwnMatchIds(ownMatches, scopeKey)), [ownMatches, scopeKey]);
  const visibleOwnMatches = ownMatches.filter(({ project }) => showOthers || matchScopeKey(project) === scopeKey || defaultOwnIds.has(project.metadata.id) || ownSelectedIds.has(project.metadata.id));

  const nameA = ownTeam?.name ?? '';
  const nameB = opponent?.name ?? '';

  const ownRoles = useTeamListRoles(ownTeam ?? undefined);
  const opponentRoles = useTeamListRoles(opponent ?? undefined);
  const datasetInput = useMemo<BuildMatchupDatasetInput | null>(() => {
    if (!ownTeam || !opponent || ownSelected.length === 0 || opponentMatches.length === 0) return null;
    return {
      teamA: {
        label: ownTeam.name,
        matches: ownSelected.map(({ project, side }) => ({ project, side })),
        schemes: matchupSchemesForTeam({ receptionBlocks, defenseBlocks, archivedTeamId: ownTeam.archivedTeamId }),
        teamRoles: ownRoles,
      },
      teamB: {
        label: opponent.name,
        matches: opponentMatches.map(({ project, side }) => ({ project, side })),
        schemes: matchupSchemesForTeam({ receptionBlocks, defenseBlocks, archivedTeamId: opponent.archivedTeamId }),
        teamRoles: opponentRoles,
      },
      locale,
    };
  }, [ownTeam, opponent, ownSelected, opponentMatches, receptionBlocks, defenseBlocks, ownRoles, opponentRoles, locale]);
  const datasetKey = useMemo(() => (datasetInput ? matchupDatasetCacheKey(datasetInput) : ''), [datasetInput]);

  // The dataset is built after the page is painted: a long history never freezes the choice of the matches.
  useEffect(() => {
    if (!datasetInput) return;
    let cancelled = false;
    void yieldToUi().then(() => {
      if (cancelled) return;
      try {
        setBuilt({ key: datasetKey, dataset: buildMatchupDataset(datasetInput), failed: false });
      } catch (error) {
        console.error('Matchup dataset failed', error);
        setBuilt({ key: datasetKey, dataset: null, failed: true });
      }
    });
    return () => { cancelled = true; };
    // The key says everything that matters of the input.
  }, [datasetKey]);

  const ready = datasetInput && built?.key === datasetKey ? built : null;
  const dataset = ready?.dataset ?? null;
  const computing = Boolean(datasetInput) && !ready;

  const habits = useMemo<OpponentStartHabits | null>(
    () => (dataset ? opponentStartHabitsOfMatches(opponentMatches.map(({ project, side }) => ({ project, side, rallies: dataset.rallies.B }))) : null),
    [dataset, opponentMatches],
  );
  const previousStart = saved.previousStart;
  const previousWon = saved.previousWon;
  const ranking = useMemo(
    () => (dataset && habits ? buildReportMatchupRanking({ dataset, habits, target, setStage, previous: previousSetOf({ previousStart, previousWon }) }) : null),
    [dataset, habits, target, setStage, previousStart, previousWon],
  );
  const bStart: RotationIndex = bMode === 'auto' ? ranking?.mostLikelyOpponentStart ?? 0 : bMode;
  const likelihood = useMemo(() => normalizeRbDistribution(ranking?.distribution ?? []), [ranking]);

  const text = useMatchupText({
    names: { A: nameA, B: nameB },
    players: { A: dataset?.profiles.A.players, B: dataset?.profiles.B.players },
  });

  const [shownAStart, setShownAStart] = useState<RotationIndex | null>(null);

  if (missing) return <AppPageLayout><p>{t('opponentReportNotFound')}</p></AppPageLayout>;

  const backToReport = (preparing: boolean) => navigate(`/opponent-reports/${id}`, preparing ? { state: { preparing: true } } : undefined);
  const header = (title: string, status: boolean) => (
    <div className="app-page-card__header-copy">
      <button type="button" className="btn-secondary btn-small" onClick={() => backToReport(false)}>← {t('matchupReportBack')}</button>
      <h1 className="app-page-card__title">{title}</h1>
      {status ? (
        <p role="status">
          {t(saveState === 'saving' ? 'opponentReportSaving' : saveState === 'error' ? 'tacticalSaveError' : 'opponentReportSaved')}
          {saveState === 'error' ? <button type="button" onClick={() => { if (pendingRef.current) persist(pendingRef.current); }}>{t('tacticalRetrySave')}</button> : null}
        </p>
      ) : null}
    </div>
  );
  const layout = (title: string, status: boolean, children: ReactNode) => embedded ? (
    <div className="opponent-report" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      {status ? (
        <p role="status">
          {t(saveState === 'saving' ? 'opponentReportSaving' : saveState === 'error' ? 'tacticalSaveError' : 'opponentReportSaved')}
          {saveState === 'error' ? <button type="button" onClick={() => { if (pendingRef.current) persist(pendingRef.current); }}>{t('tacticalRetrySave')}</button> : null}
        </p>
      ) : null}
      {children}
    </div>
  ) : (
    <AppPageLayout
      dir={locale === 'ar' ? 'rtl' : 'ltr'}
      className="app-page-card opponent-report"
      headerClassName="app-page-card__header"
      contentClassName="app-page-card__content"
      header={header(title, status)}
    >
      {children}
    </AppPageLayout>
  );

  if (!report || !projects) return layout(t('matchupReportTitleNoTeam'), false, <LoadingProgressBanner progress={loadProgress} />);
  if (!hasOpponent || !opponent) return layout(t('matchupReportTitleNoTeam'), false, <p>{t('matchupReportNoOpponent')}</p>);

  const chooseOwnTeam = (key: string) => {
    const team = ownTeams.find((entry) => teamRefKey(entry) === key);
    const next: OpponentReportTeamRef | undefined = team ? { name: team.name, ...(team.archivedTeamId ? { archivedTeamId: team.archivedTeamId } : {}) } : undefined;
    update((current) => {
      const { ownTeam: _previous, ...rest } = current;
      // Another team has other matches and other athletes: the saved matches, start and requests go with the old one.
      return withReportMatchup(next ? { ...rest, ownTeam: next } : rest, { ownMatchIds: undefined, aStart: undefined, constraints: undefined }, Date.now());
    });
    setShownAStart(null);
    setPanelToken((value) => value + 1);
    // The matches of the new team are still to be checked: the choice stays open.
    setSetupOpen(true);
  };

  const chooseSet = (choice: SetChoice) => {
    updateMatchup(choice === 'tiebreak' ? { target: 15 } : { target: 25, setStage: choice });
    // With the most likely start of the opponent, another set can mean another start: the panel reads it again.
    if (bMode === 'auto') setPanelToken((value) => value + 1);
  };

  // How the opponent started the set before, and how that set ended: its habits then say how likely it is to keep that start.
  const choosePreviousStart = (value: string) => {
    updateMatchup(value === '' ? { previousStart: undefined, previousWon: undefined } : { previousStart: Number(value) as RotationIndex });
    if (bMode === 'auto') setPanelToken((token) => token + 1);
  };
  const choosePreviousResult = (value: string) => {
    updateMatchup({ previousWon: value === '' ? undefined : value === 'won' });
    if (bMode === 'auto') setPanelToken((token) => token + 1);
  };

  const chooseOpponentStart = (value: string) => {
    updateMatchup({ bStart: value === 'auto' ? 'auto' : (Number(value) as RotationIndex) });
    setPanelToken((token) => token + 1);
  };

  const showStart = (start: RotationIndex) => {
    updateMatchup({ aStart: start });
    setShownAStart(start);
    setPanelToken((token) => token + 1);
  };

  const handleSelection = (selection: MatchupSelection) => {
    const change: Partial<ReportMatchupState> = {};
    // Only a start the coach picked is saved: with none saved the page keeps following the recommended one.
    if (selection.aStartChosen && selection.aStart !== saved.aStart) change.aStart = selection.aStart;
    if (selection.bStart !== bStart) change.bStart = selection.bStart;
    if (JSON.stringify(selection.constraints) !== JSON.stringify(saved.constraints ?? [])) change.constraints = selection.constraints;
    setShownAStart(selection.aStart);
    if (Object.keys(change).length) updateMatchup(change);
  };

  const sampleWarning = (team: TeamId) => {
    if (!dataset) return null;
    const sample = dataset.sample[team];
    if (sample.rallies === 0 || (sample.matches >= FEW_MATCHES && sample.sets >= FEW_SETS)) return null;
    return (
      <p key={team} className="opponent-report__warning" data-matchup-few-data={team}>
        {t('matchupReportFewData', { team: team === 'A' ? nameA : nameB, matches: text.count('matches', sample.matches), sets: text.count('sets', sample.sets) })}
      </p>
    );
  };

  const habitLine = (key: 'matchupReportHabitsFirstSet' | 'matchupReportHabitsLaterSets', distribution: StartDistribution) => (
    distribution.sets > 0 && distribution.mostFrequent.length > 0 ? (
      <li>
        {t(key, {
          start: distribution.mostFrequent.map((rotation) => text.rotationOf(rotation)).join(', '),
          count: distribution.counts[distribution.mostFrequent[0]],
          sets: text.count('sets', distribution.sets),
        })}
      </li>
    ) : null
  );
  const changed = (rate: number | null, sample: number): number => Math.round((rate ?? 0) * sample);

  const opponentLineup = dataset ? buildLineupSheetData(dataset.profiles.B, bStart) : null;
  const opponentLineupKnown = Boolean(opponentLineup?.rows.some((row) => row.playerKey !== null));
  const bStartLabel = text.rotationOf(bStart);
  const opponentLineupSvg = dataset && opponentLineup && opponentLineupKnown ? renderLineupSheetSvg({
    data: opponentLineup,
    labels: {
      title: nameB,
      subtitle: t('matchupLineupSheetStart', { start: bStartLabel }),
      net: t('matchupNet'),
      roles: Object.fromEntries(ROLES.map((role) => [role, text.roleLabel(role)])),
      liberos: t(opponentLineup.liberos.length === 1 ? 'matchupLineupLibero' : 'matchupLineupLiberos'),
      unknown: t('matchupLineupUnknown'),
      description: t('matchupLineupSheetTitle', { team: nameB, start: bStartLabel }),
    },
  }) : '';

  // Open while something is still to choose (the own team, its matches), unless the coach closed or opened it.
  const setupIsOpen = setupOpen ?? (!ownTeam || ownSelected.length === 0);

  const habitsSection: MatchupSection & { first?: boolean } | null = habits ? {
    id: 'habits',
    first: true,
    title: t('matchupReportHabitsTitle', { team: nameB }),
    summary: text.text(habitsSectionSummary(habits, setChoice === 'first')),
    hideCardTitle: true,
    content: (
      <section className="matchup-card" aria-label={t('matchupReportHabitsTitle', { team: nameB })} data-matchup-habits="true">
        <h2 className="matchup-card__title">{t('matchupReportHabitsTitle', { team: nameB })}</h2>
        {habits.sets === 0 ? <p className="matchup-notice">{t('matchupReportHabitsNone', { team: nameB })}</p> : (
          <ul>
            {habitLine('matchupReportHabitsFirstSet', habits.firstSet)}
            {habitLine('matchupReportHabitsLaterSets', habits.laterSets)}
            {habits.keepRate !== null && habits.keepSample > 0
              ? <li>{t('matchupReportHabitsChange', { changed: habits.keepSample - changed(habits.keepRate, habits.keepSample), sets: text.count('sets', habits.keepSample) })}</li>
              : null}
            {habits.changeAfterLostSetRate !== null && habits.changeAfterLostSetSample > 0
              ? <li>{t('matchupReportHabitsChangeAfterLost', { changed: changed(habits.changeAfterLostSetRate, habits.changeAfterLostSetSample), sets: text.count('sets', habits.changeAfterLostSetSample) })}</li>
              : null}
          </ul>
        )}
        {habits.sets > 0 && habits.lowSample ? <p className="matchup-notice">{t('matchupReportHabitsFew')}</p> : null}
      </section>
    ),
  } : null;
  const rankingSummary = ranking ? rankingSectionSummary(firstServe === 'A' ? ranking.both.aFirst : ranking.both.bFirst) : null;
  const rankingSection: MatchupSection & { first?: boolean } | null = ranking ? {
    id: 'ranking',
    first: true,
    title: t('matchupReportRankingTitle', { team: nameB }),
    summary: rankingSummary ? text.text(rankingSummary) : null,
    hideCardTitle: true,
    content: (
      <section className="matchup-card" aria-label={t('matchupReportRankingTitle', { team: nameB })} data-matchup-ranking="true">
        <h2 className="matchup-card__title">{t('matchupReportRankingTitle', { team: nameB })}</h2>
        <p className="matchup-card__help">{t('matchupReportRankingHelp', { team: nameB })}</p>
        <p className="matchup-muted">{t('matchupReportFirstServeHint')}</p>
        <StartRankingTable
          both={ranking.both}
          firstServe={firstServe}
          text={text}
          sets={ranking.sets}
          lowSample={ranking.lowSample}
          selectedStart={shownAStart ?? saved.aStart}
          onSelectStart={showStart}
        />
      </section>
    ),
  } : null;
  const opponentLineupSection: MatchupSection = {
    id: 'opponent-lineup',
    title: t('matchupReportOpponentLineupTitle', { team: nameB }),
    summary: text.text(opponentLineupSectionSummary(bStart, opponentLineupKnown)),
    hideCardTitle: true,
    content: (
      <section className="matchup-card" aria-label={t('matchupReportOpponentLineupTitle', { team: nameB })} data-matchup-opponent-lineup="true">
        <h2 className="matchup-card__title">{t('matchupReportOpponentLineupTitle', { team: nameB })}</h2>
        {opponentLineup && opponentLineupKnown ? <>
          <p className="matchup-card__help">{t('matchupReportOpponentLineupHelp', { team: nameB, start: bStartLabel })}</p>
          {/* The string comes from our own renderer, which escapes every text it is given. */}
          <div className="matchup-lineup__drawing matchup-drawing" role="img" aria-label={t('matchupLineupSheetTitle', { team: nameB, start: bStartLabel })} dangerouslySetInnerHTML={{ __html: opponentLineupSvg }} />
          {opponentLineup.frequency !== null
            ? <p className="matchup-muted">{t('matchupLineupFrequency', { share: text.formatNumber(opponentLineup.frequency, 0), rallies: text.count('rallies', opponentLineup.rallies) })}</p>
            : null}
        </> : <p className="matchup-notice">{t('matchupReportOpponentLineupNone', { team: nameB })}</p>}
      </section>
    ),
  };

  return layout(t('matchupReportTitle', { team: nameB }), true, <>
    <p>{t('matchupReportIntro', { team: nameB })}</p>
    <p className="matchup-muted">{opponentReportTitle(report)}</p>
    <details
      className="matchup-section matchup-setup"
      open={setupIsOpen}
      onToggle={(event) => { if (event.currentTarget.open !== setupIsOpen) setSetupOpen(event.currentTarget.open); }}
      data-matchup-setup="true"
    >
      <summary className="matchup-section__header">
        <span className="matchup-section__title">{t('matchupReportSetupTitle')}</span>
        <span className="matchup-section__summary" data-matchup-setup-summary="true">
          {ownTeam
            ? t('matchupReportSetupSummary', { aName: nameA, ownMatches: text.count('matches', ownSelected.length), bName: nameB, opponentMatches: text.count('matches', opponentMatches.length) })
            : t('matchupReportSetupSummaryNoTeam')}
        </span>
      </summary>
      <div className="matchup-section__body">
    <section className="opponent-report__teams">
      <TeamSelectBox label={t('matchupReportOwnTeam')} controlId="report-matchup-own-team" className="opponent-report__team-box" hint={t('matchupReportOwnTeamHint')}>
        <SearchableSelect id="report-matchup-own-team" value={ownTeam ? teamRefKey(ownTeam) : ''} onChange={chooseOwnTeam} emptyLabel={t('matchupReportChooseOwnTeam')} noResultsLabel={t('searchableNoResults')} options={ownTeams.map((team) => ({ value: teamRefKey(team), label: team.name }))} />
      </TeamSelectBox>
      <div data-matchup-opponent="true">
        <strong>{t('matchupReportOpponentLabel')}</strong>
        <p>
          {opponentMatches.length
            ? t('matchupReportOpponentSummary', { team: nameB, matches: text.count('matches', opponentMatches.length) })
            : t('matchupReportOpponentNoMatches', { team: nameB })}
        </p>
        {embedded ? null : <button type="button" className="btn-secondary btn-small" onClick={() => backToReport(true)}>{t('matchupReportChangeOpponentMatches')}</button>}
      </div>
    </section>

    {!ownTeam ? <p className="matchup-notice" data-matchup-choose-team="true">{t('matchupReportNoOwnTeam')}</p> : <>
      <p>{t('matchupReportOwnMatchesHelp')}</p>
      <label><input type="checkbox" checked={showOthers} onChange={(event) => setShowOthers(event.target.checked)} /> {t('tacticalOtherMatches')}</label>
      <SelectableTable
        label={t('matchupReportOwnMatches', { team: nameA })}
        items={visibleOwnMatches}
        getId={({ project }) => project.metadata.id}
        selectedIds={ownSelectedIds}
        onChange={(ids) => updateMatchup({ ownMatchIds: ids })}
        emptyText={t('matchupReportOwnMatchesEmpty')}
        columns={[
          { key: 'faced', label: t('tableColumnOpponent'), text: ({ faced }) => `${t('vs')} ${faced.name}` },
          { key: 'date', label: t('pickerColumnDate'), text: ({ project }) => formatDisplayDate(project.metadata.playedAt) || '-' },
          { key: 'competition', label: t('competition'), text: ({ project }) => [project.metadata.competition, project.metadata.season].filter(Boolean).join(' · ') || '-' },
          { key: 'result', label: t('pickerColumnResult'), text: ({ project }) => formatProjectMatchResult(project, { goldenSetLabel: t('goldenSet') }).text || '-' },
        ]}
      />
      {ownSelected.length === 0 ? <p className="opponent-report__warning">{t('matchupReportOwnMatchesNone', { team: nameA })}</p> : null}
    </>}
      </div>
    </details>

    {computing ? <p role="status" data-matchup-computing="true">{t('matchupReportComputing')}</p> : null}
    {ready?.failed ? <p role="alert">{t('matchupReportError')}</p> : null}

    {dataset && habits && ranking ? <>
      {(['A', 'B'] as const).map(sampleWarning)}

      <section className="matchup-card" aria-label={t('matchupReportSettingsTitle')}>
        <h2 className="matchup-card__title">{t('matchupReportSettingsTitle')}</h2>
        <div className="matchup__settings">
          <div className="matchup-field" role="group" aria-label={t('matchupReportSetLabel')}>
            <span>{t('matchupReportSetLabel')}</span>
            <ChipSelect<SetChoice>
              single
              options={[
                { value: 'first', label: t('matchupReportSetFirst') },
                { value: 'later', label: t('matchupReportSetLater') },
                { value: 'tiebreak', label: t('matchupReportSetTieBreak') },
              ]}
              selected={[setChoice]}
              onChange={(next) => { if (next[0]) chooseSet(next[0]); }}
            />
          </div>
          <label className="matchup-field">
            <span>{t('matchupStartOf', { team: nameB })}</span>
            <select className="form-select" data-matchup-opponent-start="true" value={bMode === 'auto' ? 'auto' : String(bMode)} onChange={(event) => chooseOpponentStart(event.target.value)}>
              <option value="auto">{t('matchupReportOpponentStartAuto', { start: text.rotationOf(ranking.mostLikelyOpponentStart) })}</option>
              {ROTATION_INDEXES.map((rotation) => (
                <option key={rotation} value={rotation}>
                  {t('matchupReportOpponentStartOption', {
                    start: text.rotationOf(rotation),
                    sets: text.formatNumber((likelihood.find((entry) => entry.rb0 === rotation)?.probability ?? 0) * 100, 0),
                  })}
                </option>
              ))}
            </select>
          </label>
          {setChoice !== 'first' ? <>
            <label className="matchup-field">
              <span>{t('matchupReportPreviousStartLabel', { team: nameB })}</span>
              <select className="form-select" data-matchup-previous-start="true" value={previousStart === undefined ? '' : String(previousStart)} onChange={(event) => choosePreviousStart(event.target.value)}>
                <option value="">{t('matchupReportPreviousUnknown')}</option>
                {ROTATION_INDEXES.map((rotation) => <option key={rotation} value={rotation}>{text.rotationOf(rotation)}</option>)}
              </select>
            </label>
            {previousStart !== undefined ? (
              <label className="matchup-field">
                <span>{t('matchupReportPreviousResultLabel', { team: nameB })}</span>
                <select className="form-select" data-matchup-previous-result="true" value={previousWon === undefined ? '' : previousWon ? 'won' : 'lost'} onChange={(event) => choosePreviousResult(event.target.value)}>
                  <option value="">{t('matchupReportPreviousUnknown')}</option>
                  <option value="won">{t('matchupReportPreviousWon')}</option>
                  <option value="lost">{t('matchupReportPreviousLost')}</option>
                </select>
              </label>
            ) : null}
          </> : null}
        </div>
        {setChoice !== 'first' ? <p className="matchup-muted">{t('matchupReportPreviousHint', { team: nameB })}</p> : null}
        <p className="matchup-muted">{t('matchupReportOpponentStartHint')}</p>
      </section>

      <h2>{t('matchupReportPanelTitle')}</h2>
      <MatchupPanel
        key={`${datasetKey}|${panelToken}`}
        dataset={dataset}
        firstServe={firstServe}
        // The switch on the wheel card: "Serve" = the own team serves first.
        onFirstServeChange={(next) => updateMatchup({ firstServe: next })}
        target={target}
        aStart={saved.aStart}
        bStart={bStart}
        initialConstraints={saved.constraints}
        opponentStartDistribution={ranking.distribution}
        // With the opponent's start not fixed by the coach, the diagnosis recommends the first start of the ranking above.
        expectedRanking={bMode === 'auto' ? (firstServe === 'A' ? ranking.both.aFirst : ranking.both.bFirst) : undefined}
        teamAName={nameA}
        teamBName={nameB}
        onSelectionChange={handleSelection}
        extraSections={[habitsSection, rankingSection, opponentLineupSection]}
        sectionsScreen="report"
      />

    </> : null}
  </>);
}
