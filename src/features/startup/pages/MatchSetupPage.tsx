import { useEffect, useRef, useState } from 'react';
import { createDefaultMatchVideoAnalysis, type MatchVideoSource } from '@src/domain/video/types';
import { rememberSessionVideoFile, saveVideoFileHandle } from '@src/features/analysis/video/file-handle-store';
import { checkReplacedVideo } from '@src/features/sync/cloud/video-upload';
import { SetupVideoField, type SetupVideoFile } from '../components/SetupVideoField';
import { SetupSceneSearch, useSetupSceneSearch } from '../components/SetupSceneSearch';
import { useExperimentalFeaturesStore } from '@src/app/store/experimental-features-store';
import { remoteVideoUrlErrorKey, resolveRemoteVideoSource } from '@src/features/analysis/video/remote-video-url';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from '@src/i18n';
import { useAppStore } from '../../../app/store/app-store';
import { createEmptyMatchProject } from '@src/domain/match/factories';
import {
  createMatchRosterSelectionFromArchived,
  createMatchRosterSelectionPlayer,
  createMatchTeamSelection,
  getMatchRoster,
  getMatchTeamSelection,
  getMatchTeamSnapshot,
  normalizeMatchProject,
  setMatchTeamSelection,
} from '@src/domain/match';
import {
  competitionRepository,
  matchRepository,
  teamRepository,
} from '@src/infrastructure/repositories';
import { CompetitionNameInput } from '../components/CompetitionNameInput';
import { MatchTeamSelection } from '../components/MatchTeamSelection';
import { createEmptyArchivedTeam, generatePlayerCode } from '@src/domain/team/factories';
import { AppPageLayout } from '@src/components/layout/AppPageLayout';
import { useSequentialEnterNavigation } from '@src/lib/hooks/useSequentialEnterNavigation';
import type {
  MatchProject,
  MatchRosterPlayer,
  MatchRosterSelectionPlayer,
  MatchTeamSelection as MatchTeamSelectionModel,
} from '@src/domain/match/types';
import type { TeamStaff } from '@src/domain/roster/types';
import type { ArchivedTeam } from '@src/domain/team/types';
import { getMatchRosterErrorKeys, validateMatchRoster } from '@src/lib/validation/roster-validation';
import { formatLocalDate, toLocalDateString } from '@src/lib/utils/local-date';
import type { QuickJerseyEntryOutcome } from '@src/components/roster/QuickJerseyEntry';
import type { QuickEntryPlayer } from '@src/domain/roster/quick-entry';
import type { QuickStartRequest } from '@src/features/scouting/model/quick-start';
import { QuickMatchStart } from '../components/QuickMatchStart';
import { findReceptionSystemForTeam, useReceptionSystemStore } from '@src/features/systems/model';

import type { MatchReferto } from '@src/domain/match/referto';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import { useIsRefertoEnabled } from '@src/app/store/experimental-features-store';
import { SetupRefertoField, type RefertoImportReport } from '@src/features/import/referto/SetupRefertoField';
import '@src/features/import/referto/referto-wizard.css';
import { refertoOwnSide } from '@src/features/analytics/referto/referto-analysis';
import { recordedPlayFromReferto } from '@src/features/analysis/video/auto-sync/record-comparison';
import { RefertoMatchWizard } from '@src/features/import/referto/RefertoMatchWizard';

type MatchWizardStep = 'match_info' | 'home_team' | 'away_team';

interface TeamSelectionState {
  teamName: string;
  archivedTeam: ArchivedTeam | null;
  staff: TeamStaff;
  players: MatchRosterSelectionPlayer[];
}

interface MatchSetupData {
  competitionName: string;
  matchNumber: string;
  matchDate: string;
  startTime: string;
  venue: string;
  /** YouTube, Dropbox, OneDrive, Google Drive or direct link of the match video; optional. */
  videoUrl: string;
  homeTeam: TeamSelectionState;
  awayTeam: TeamSelectionState;
}

const MATCH_WIZARD_STEPS: MatchWizardStep[] = ['match_info', 'home_team', 'away_team'];

/**
 * The match video chosen while preparing the match: a file on this computer or
 * a remote link. A new source of the same match keeps the sync points already
 * set; emptying both removes the source.
 */
export function applySetupVideo(project: MatchProject, rawUrl: string, file: SetupVideoFile | null): void {
  const current = project.videoAnalysis?.source;
  let next: MatchVideoSource | undefined;
  if (file) {
    if (current?.kind === 'file' && current.path === file.path) return;
    next = { kind: 'file', path: file.path, fileName: file.fileName };
  } else if (rawUrl.trim()) {
    const resolved = resolveRemoteVideoSource(rawUrl);
    if (!resolved.ok) return;
    if ((current?.kind === 'youtube' || current?.kind === 'url') && current.url === resolved.source.url) return;
    next = resolved.source;
  } else if (!current || current.kind === 'webcam' || current.kind === 'rtsp') {
    return;
  }
  project.videoAnalysis = {
    ...(project.videoAnalysis ?? createDefaultMatchVideoAnalysis()),
    source: next,
    updatedAt: Date.now(),
  };
}

function toPersistedRosterPlayers(players: MatchRosterSelectionPlayer[]): MatchRosterPlayer[] {
  return players
    .filter((player) => player.isSelectedForMatch)
    .map((player) => ({
      id: player.id,
      jerseyNumber: player.jerseyNumber,
      firstName: player.firstName,
      lastName: player.lastName,
      shortName: `${player.firstName.charAt(0)}. ${player.lastName}`,
      playerCode: player.playerCode,
      role: player.isLibero ? 'libero' : undefined,
      isCaptain: player.isCaptain,
      isLibero: player.isLibero,
      archivedPlayerId: player.archivedPlayerId,
      archivedTeamId: player.archivedTeamId,
      source: player.source,
    }));
}

function createSelectionFromTeamState(
  teamId: string,
  teamCode: string,
  teamState: TeamSelectionState,
  unnamedOpponent = false,
): MatchTeamSelectionModel {
  return createMatchTeamSelection({
    teamId,
    unnamedOpponent,
    teamName: teamState.teamName.trim(),
    teamCode,
    archivedTeamId: teamState.archivedTeam?.id,
    staff: teamState.archivedTeam?.staff ?? teamState.staff,
    roster: toPersistedRosterPlayers(teamState.players).map((player) => ({
      ...player,
      archivedTeamId: player.archivedTeamId ?? teamState.archivedTeam?.id,
    })),
  });
}

function createEmptyTeamSelectionState(): TeamSelectionState {
  return {
    teamName: '',
    archivedTeam: null,
    staff: { headCoach: '', assistantCoach: '' },
    players: [],
  };
}

function createEmptyMatchSetupData(): MatchSetupData {
  const now = new Date();

  return {
    competitionName: '',
    matchNumber: '',
    matchDate: toLocalDateString(now),
    startTime: now.toTimeString().slice(0, 5),
    venue: '',
    videoUrl: '',
    homeTeam: createEmptyTeamSelectionState(),
    awayTeam: createEmptyTeamSelectionState(),
  };
}

const createEmptyMatchPlayer = (): MatchRosterSelectionPlayer =>
  createMatchRosterSelectionPlayer({
    id: crypto.randomUUID(),
    jerseyNumber: 0,
    firstName: '',
    lastName: '',
    shortName: '',
    playerCode: '---',
    isLibero: false,
    isCaptain: false,
  });

function cloneProject(project: MatchProject): MatchProject {
  if (typeof structuredClone === 'function') {
    return structuredClone(project);
  }

  return JSON.parse(JSON.stringify(project)) as MatchProject;
}

function createTeamSelectionStateFromProject(
  project: MatchProject,
  teamType: 'home' | 'away',
): TeamSelectionState {
  const selection = getMatchTeamSelection(project, teamType);
  const team = getMatchTeamSnapshot(project, teamType);

  return {
    teamName: team.name,
    archivedTeam: null,
    staff: selection.staff,
    players: getMatchRoster(project, teamType).map((player) => createMatchRosterSelectionPlayer(player, {
      archivedPlayerId: player.archivedPlayerId,
      archivedTeamId: player.archivedTeamId,
      isSelectedForMatch: true,
      isFromArchive: player.source === 'archived_roster',
    })),
  };
}

function createFormDataFromProject(project: MatchProject): MatchSetupData {
  return {
    competitionName: project.metadata.competition ?? '',
    matchNumber: project.metadata.matchNumber ?? '',
    matchDate: formatLocalDate(project.metadata.playedAt),
    startTime: project.metadata.playedAt ? new Date(project.metadata.playedAt).toTimeString().slice(0, 5) : '',
    venue: project.metadata.venue ?? '',
    videoUrl: project.videoAnalysis?.source?.kind === 'youtube' || project.videoAnalysis?.source?.kind === 'url'
      ? project.videoAnalysis.source.url
      : '',
    homeTeam: createTeamSelectionStateFromProject(project, 'home'),
    awayTeam: createTeamSelectionStateFromProject(project, 'away'),
  };
}

export function MatchSetupPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const activeProject = useAppStore((state) => state.activeProject);
  const receptionSystemBlocks = useReceptionSystemStore((state) => state.receptionSystemBlocks);
  const activeReceptionSystemBlock = useReceptionSystemStore((state) => state.activeReceptionSystemBlock);
  const setActiveProject = useAppStore((state) => state.setActiveProject);
  const closeProject = useAppStore((state) => state.closeProject);

  const [formData, setFormData] = useState<MatchSetupData>(() => createEmptyMatchSetupData());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [videoFile, setVideoFile] = useState<SetupVideoFile | null>(null);
  // Experimental, Italy only: the scoresheet of this match, kept on it and used for the athletes.
  const refertoEnabled = useIsRefertoEnabled();
  const [referto, setReferto] = useState<MatchReferto | null>(null);
  const [refertoReport, setRefertoReport] = useState<RefertoImportReport>([]);
  const [refertoScout, setRefertoScout] = useState<'both' | 'own' | 'other'>('both');
  const [refertoOwnIsHome, setRefertoOwnIsHome] = useState(true);
  const [refertoFile, setRefertoFile] = useState<File | null>(null);
  const refertoPickerRef = useRef<HTMLInputElement>(null);
  // New match with the scoresheet feature on: first ask whether to scout a match already played from its scoresheet.
  const incomingState = useLocation().state as { referto?: MatchReferto; refertoEdit?: boolean } | null;
  const [refertoEntry, setRefertoEntry] = useState<'ask' | 'referto' | 'normal'>(() => (incomingState?.referto ? 'referto' : 'ask'));
  // Experimental: the search for the actions of the video, started here and kept through the steps.
  const sceneSearch = useSetupSceneSearch(videoFile);
  const autoSearchEnabled = useExperimentalFeaturesStore((state) => state.scoutingFeatures['video-auto-sync']);
  const [videoMode, setVideoMode] = useState<'link' | 'file'>('link');
  const explainsSearch = autoSearchEnabled && videoMode === 'file';
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [currentStep, setCurrentStep] = useState<MatchWizardStep>('match_info');
  // A new match opens on the one-page quick start; editing a match keeps the full wizard.
  const [setupMode, setSetupMode] = useState<'quick' | 'full'>(() => (activeProject ? 'full' : 'quick'));
  const handleSequentialEnter = useSequentialEnterNavigation();

  useEffect(() => {
    if (!activeProject) {
      setFormData(createEmptyMatchSetupData());
      setErrors({});
      setCurrentStep('match_info');
      return;
    }

    setFormData(createFormDataFromProject(activeProject));
    setReferto(activeProject.referto ?? null);
    if (activeProject.referto) {
      // Back from the set start of a match from the scoresheet: which team is which, and which ones are scouted.
      const ownIsHome = refertoOwnSide(activeProject) !== 'away';
      const homeOn = activeProject.homeSelection.roster.length > 0;
      const awayOn = activeProject.awaySelection.roster.length > 0;
      const ownOn = ownIsHome ? homeOn : awayOn;
      const otherOn = ownIsHome ? awayOn : homeOn;
      setRefertoOwnIsHome(ownIsHome);
      setRefertoScout(ownOn && otherOn ? 'both' : ownOn ? 'own' : 'other');
    }
    const linked = activeProject.videoAnalysis?.source;
    setVideoFile(linked?.kind === 'file' ? { path: linked.path, fileName: linked.fileName || linked.path.split(/[\\/]/).pop() || linked.path } : null);
    setErrors({});
  }, [activeProject]);

  const currentStepIndex = MATCH_WIZARD_STEPS.indexOf(currentStep);

  const getTeamKey = (teamType: 'home' | 'away') =>
    teamType === 'home' ? 'homeTeam' : 'awayTeam';

  const updateTeamState = (
    teamType: 'home' | 'away',
    updater: (team: TeamSelectionState) => TeamSelectionState,
  ) => {
    const key = getTeamKey(teamType);
    setFormData((prev) => ({
      ...prev,
      [key]: updater(prev[key as keyof MatchSetupData] as TeamSelectionState),
    } as MatchSetupData));
  };

  const loadArchivedRoster = async (teamId: string) => {
    const teamRecord = await teamRepository.getById(teamId);
    if (!teamRecord) {
      return [] as MatchRosterSelectionPlayer[];
    }

    return createMatchRosterSelectionFromArchived(teamRecord.roster.players, teamId);
  };

  const mergeValidationErrors = (newEntries: Record<string, string>, keysToClear: string[]) => {
    setErrors((prev) => {
      const next = { ...prev };

      Object.keys(next).forEach((key) => {
        if (keysToClear.some((clearKey) => key === clearKey || key.startsWith(clearKey))) {
          delete next[key];
        }
      });

      return {
        ...next,
        ...newEntries,
      };
    });

    return Object.keys(newEntries).length === 0;
  };

  const clearErrorKeys = (keysToClear: string[]) => {
    setErrors((prev) => {
      const next = { ...prev };

      Object.keys(next).forEach((key) => {
        if (keysToClear.some((clearKey) => key === clearKey || key.startsWith(clearKey))) {
          delete next[key];
        }
      });

      return next;
    });
  };

  const validateMatchInfoStep = () => {
    const stepErrors: Record<string, string> = {};

    if (!formData.matchDate) {
      stepErrors.matchDate = t('matchDateRequired');
    }

    if (!formData.startTime) {
      stepErrors.startTime = t('startTimeRequired');
    }

    if (!videoFile && formData.videoUrl.trim()) {
      const video = resolveRemoteVideoSource(formData.videoUrl);
      if (!video.ok) stepErrors.videoUrl = t(remoteVideoUrlErrorKey(video.reason));
    }

    return mergeValidationErrors(stepErrors, ['competitionName', 'matchDate', 'startTime', 'venue', 'videoUrl']);
  };

  const validateTeamStep = (teamType: 'home' | 'away') => {
    const team = formData[teamType === 'home' ? 'homeTeam' : 'awayTeam'];
    const stepErrors: Record<string, string> = {};
    const prefix = teamType === 'home' ? 'homeTeam' : 'awayTeam';
    const nameErrorKey = teamType === 'home' ? 'homeTeamName' : 'awayTeamName';

    // The opponent may stay unnamed: it is then called "Opponent".
    if (teamType === 'home' && !team.teamName.trim()) {
      stepErrors[nameErrorKey] = t('homeTeamNameRequired');
    }

    team.players.forEach((player, index) => {
      if (!player.isSelectedForMatch) {
        return;
      }

      if (!player.jerseyNumber) {
        stepErrors[`${prefix}_player_${index}_jersey`] = t('jerseyNumberRequired');
      }
    });

    const selectedPlayers = team.players.filter((player) => player.isSelectedForMatch);
    const validation = validateMatchRoster(selectedPlayers);
    if (!validation.isValid) {
      stepErrors[`${prefix}_roster`] = validation.errors.map((key) => t(key as never)).join(', ');
    }

    if (
      teamType === 'away' &&
      formData.homeTeam.teamName.trim() &&
      formData.awayTeam.teamName.trim() &&
      formData.homeTeam.teamName.trim().toLowerCase() === formData.awayTeam.teamName.trim().toLowerCase()
    ) {
      stepErrors.awayTeamName = t('matchReadinessTeamsMustDiffer');
    }

    return mergeValidationErrors(stepErrors, [nameErrorKey, `${prefix}_player_`, `${prefix}_roster`]);
  };

  const validateBeforeReview = () => {
    const matchInfoValid = validateMatchInfoStep();
    const homeValid = validateTeamStep('home');
    const awayValid = validateTeamStep('away');

    return matchInfoValid && homeValid && awayValid;
  };

  const handleInputChange = (field: keyof MatchSetupData, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value } as MatchSetupData));
    if (errors[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleTeamNameChange = (teamType: 'home' | 'away', name: string) => {
    updateTeamState(teamType, (team) => {
      // Leaving an archived team: its roster belongs to that team, not to the new name.
      const leavesArchivedTeam = team.archivedTeam !== null && name.trim() !== team.archivedTeam.name;
      return {
        ...team,
        teamName: name,
        archivedTeam: leavesArchivedTeam ? null : team.archivedTeam,
        staff: leavesArchivedTeam ? createEmptyArchivedTeam(name).staff : team.staff,
        players: leavesArchivedTeam ? [] : team.players,
      };
    });

    const errorKey = teamType === 'home' ? 'homeTeamName' : 'awayTeamName';
    if (errors[errorKey]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[errorKey];
        return next;
      });
    }
  };

  const handleSelectArchivedTeam = async (teamType: 'home' | 'away', team: ArchivedTeam) => {
    const rosterPlayers = await loadArchivedRoster(team.id);
    // Usually the whole team plays, so start with everyone selected; the
    // official limit of two liberos still applies.
    let selectedLiberos = 0;
    const preselectedPlayers = rosterPlayers.map((player) => {
      const isSelectedForMatch = !player.isLibero || selectedLiberos++ < 2;
      return { ...player, isSelectedForMatch };
    });
    updateTeamState(teamType, () => ({
      teamName: team.name,
      archivedTeam: team,
      staff: team.staff,
      players: preselectedPlayers,
    }));
    clearErrorKeys([
      teamType === 'home' ? 'homeTeamName' : 'awayTeamName',
      `${teamType === 'home' ? 'homeTeam' : 'awayTeam'}_player_`,
      `${teamType === 'home' ? 'homeTeam' : 'awayTeam'}_roster`,
    ]);
  };

  const handleCreateNewTeam = async (teamType: 'home' | 'away') => {
    const teamName = formData[getTeamKey(teamType)].teamName.trim();
    if (!teamName) {
      return;
    }

    const existingArchive = await teamRepository.getByName(teamName);
    if (existingArchive) {
      await handleSelectArchivedTeam(teamType, existingArchive.team);
      return;
    }

    const newTeam = createEmptyArchivedTeam(teamName);
    const createdTeamRecord = await teamRepository.create({
      id: newTeam.id,
      teamCode: newTeam.teamCode,
      name: newTeam.name,
      staff: newTeam.staff,
      createdAt: newTeam.createdAt,
      updatedAt: newTeam.updatedAt,
    });
    updateTeamState(teamType, (team) => ({
      ...team,
      archivedTeam: createdTeamRecord.team,
      staff: createdTeamRecord.team.staff,
    }));
  };

  /**
   * The scoresheet gives everything of the match: both teams with their athletes, the championship, the
   * venue, the date and the match number. A team already in the archive is used (and compared with the
   * scoresheet); nothing is asked. Which team is scouted is chosen afterwards.
   */
  const applyReferto = async (loaded: MatchReferto) => {
    const squash = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const data = loaded.data as RefertoMatch;
    setReferto(loaded);
    const current = formData;
    // The own team of the scoresheet is the home team unless the away team already has its name.
    const swapped = squash(current.awayTeam.teamName) === squash(data.team) && squash(current.homeTeam.teamName) !== squash(data.team);
    const report: RefertoImportReport = [];
    // Setters already recorded in the saved teams are proposed as marked.
    const savedSetters: Record<'own' | 'other', Set<number>> = { own: new Set(), other: new Set() };
    const build = async (team: TeamSelectionState, name: string, roster: typeof data.roster, which: 'own' | 'other'): Promise<TeamSelectionState> => {
      const notes: string[] = [];
      let base = team;
      const wanted = team.teamName || name;
      let archived = false;
      if (!team.archivedTeam) {
        const existing = await teamRepository.getByName(wanted).catch(() => null) ?? await teamRepository.getByName(name).catch(() => null);
        if (existing) {
          const stored = await loadArchivedRoster(existing.team.id);
          base = { teamName: existing.team.name, archivedTeam: existing.team, staff: existing.team.staff, players: stored.map((player) => ({ ...player, isSelectedForMatch: false })) };
          archived = true;
        }
      } else {
        archived = true;
      }
      const onSheet = new Set(roster.map((entry) => entry.number));
      const players = base.players.map((player) => (onSheet.has(player.jerseyNumber) ? player : { ...player, isSelectedForMatch: false }));
      for (const entry of roster) {
        const isLibero = /\s*-\s*L[12]?\s*$/i.test(entry.name);
        const fullName = entry.name.replace(/\s*-\s*L[12]?\s*$/i, '').trim();
        const index = players.findIndex((player) => player.jerseyNumber === entry.number);
        if (index >= 0) {
          const known = players[index];
          const knownName = squash(`${known.lastName}${known.firstName}`);
          const readName = squash(fullName);
          if (archived && knownName && readName && !knownName.includes(readName) && !readName.includes(knownName)) {
            notes.push(t('setupRefertoMismatch', { number: entry.number, known: `${known.lastName} ${known.firstName}`.trim(), read: fullName }));
          }
          players[index] = { ...known, isSelectedForMatch: true, isLibero: known.isLibero || isLibero, lastName: known.lastName || fullName };
          continue;
        }
        // The scoresheet decides the number: an archived athlete with the same name takes the number read.
        const sameName = players.findIndex((player) => squash(`${player.lastName}${player.firstName}`) === squash(fullName) && !onSheet.has(player.jerseyNumber));
        if (archived && sameName >= 0 && squash(fullName)) {
          notes.push(t('setupRefertoRenumbered', { name: fullName, from: players[sameName].jerseyNumber, to: entry.number }));
          players[sameName] = { ...players[sameName], jerseyNumber: entry.number, isSelectedForMatch: true, isLibero: players[sameName].isLibero || isLibero };
          continue;
        }
        players.push(createMatchRosterSelectionPlayer({
          id: crypto.randomUUID(),
          jerseyNumber: entry.number,
          firstName: '',
          lastName: fullName,
          shortName: fullName,
          playerCode: `#${entry.number}`,
          isLibero,
          isCaptain: false,
        }, { isSelectedForMatch: true }));
      }
      for (const player of players) {
        if (player.isSelectedForMatch && !player.isLibero && (player.role as string | undefined) === 'setter') savedSetters[which].add(player.jerseyNumber);
      }
      report.push({ name: base.teamName || wanted, athletes: roster.length, archived, notes });
      return { ...base, teamName: base.teamName || name, players };
    };
    const homeTeam = swapped ? await build(current.homeTeam, data.opponent, data.opponentRoster, 'other') : await build(current.homeTeam, data.team, data.roster, 'own');
    const awayTeam = swapped ? await build(current.awayTeam, data.team, data.roster, 'own') : await build(current.awayTeam, data.opponent, data.opponentRoster, 'other');
    // The scoresheet is the official source: it replaces what the form had for these fields.
    const place = [data.venue, data.location].filter(Boolean).map(String).join(', ');
    setFormData((form) => ({
      ...form,
      competitionName: String(data.championship ?? '') || form.competitionName,
      matchNumber: data.number ? String(data.number) : form.matchNumber,
      venue: place || form.venue,
      matchDate: /^\d{4}-\d{2}-\d{2}$/.test(String(data.date ?? '')) ? String(data.date) : form.matchDate,
      // The start time is on the scoresheet but not read yet: midnight until the scout types it (optional).
      startTime: '00:00',
      homeTeam,
      awayTeam,
    }));
    if (savedSetters.own.size > 0 || savedSetters.other.size > 0) {
      const mark = (roster: typeof data.roster, saved: Set<number>) => roster.map((entry) => ({ ...entry, isSetter: Boolean((entry as { isSetter?: boolean }).isSetter) || saved.has(entry.number) }));
      setReferto({ ...loaded, data: { ...data, roster: mark(data.roster, savedSetters.own), opponentRoster: mark(data.opponentRoster, savedSetters.other) } });
    }
    setRefertoReport(swapped ? [report[1], report[0]] : report);
    setRefertoOwnIsHome(!swapped);
    setRefertoScout('both');
  };

  /** Marks or unmarks a setter of a team of the scoresheet (a team may have several), kept on the scoresheet data of the match. */
  const chooseRefertoSetter = (team: 'own' | 'other', number: number, checked: boolean) => {
    setReferto((current) => {
      if (!current) return current;
      const data = current.data as RefertoMatch;
      const mark = (roster: typeof data.roster) => roster.map((entry) => (entry.number === number ? { ...entry, isSetter: checked } : entry));
      return { ...current, data: team === 'own' ? { ...data, roster: mark(data.roster) } : { ...data, opponentRoster: mark(data.opponentRoster) } };
    });
  };

  /** Which team(s) of the scoresheet are scouted: the other one stays a name, with no athletes. */
  const chooseRefertoScout = (mode: 'both' | 'own' | 'other') => {
    if (!referto) return;
    const data = referto.data as RefertoMatch;
    setRefertoScout(mode);
    const select = (team: TeamSelectionState, roster: typeof data.roster, scouted: boolean): TeamSelectionState => {
      const onSheet = new Set(roster.map((entry) => entry.number));
      return { ...team, players: team.players.map((player) => ({ ...player, isSelectedForMatch: scouted && onSheet.has(player.jerseyNumber) })) };
    };
    setFormData((form) => ({
      ...form,
      homeTeam: refertoOwnIsHome ? select(form.homeTeam, data.roster, mode !== 'other') : select(form.homeTeam, data.opponentRoster, mode !== 'own'),
      awayTeam: refertoOwnIsHome ? select(form.awayTeam, data.opponentRoster, mode !== 'own') : select(form.awayTeam, data.roster, mode !== 'other'),
    }));
  };

  // A scoresheet read on the Data page that matches no saved match starts this one, already filled.
  const location = useLocation();
  useEffect(() => {
    const incoming = (location.state as { referto?: MatchReferto } | null)?.referto;
    if (incoming && !activeProject) void applyReferto(incoming);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refertoSlot = refertoEnabled && activeProject
    ? <SetupRefertoField referto={referto} report={refertoReport} scout={refertoScout} ownTeamName={refertoOwnIsHome ? formData.homeTeam.teamName : formData.awayTeam.teamName} otherTeamName={refertoOwnIsHome ? formData.awayTeam.teamName : formData.homeTeam.teamName} onScoutChange={chooseRefertoScout} onSetterChange={chooseRefertoSetter} onLoaded={(loaded) => void applyReferto(loaded)} onClear={() => { setReferto(null); setRefertoReport([]); }} />
    : null;

  const handleAddPlayer = (teamType: 'home' | 'away') => {
    updateTeamState(teamType, (team) => ({
      ...team,
      players: [...team.players, createEmptyMatchPlayer()],
    }));
  };

  // Adds jersey-only players, or selects archived players that already wear those numbers.
  const handleQuickAddPlayers = (teamType: 'home' | 'away', entries: QuickEntryPlayer[]): QuickJerseyEntryOutcome => {
    const team = formData[teamType === 'home' ? 'homeTeam' : 'awayTeam'];
    const added: number[] = [];
    const skipped: number[] = [];
    const players = [...team.players];

    for (const entry of entries) {
      const index = players.findIndex((player) => player.jerseyNumber === entry.jerseyNumber);
      if (index >= 0) {
        if (players[index].isSelectedForMatch) {
          skipped.push(entry.jerseyNumber);
        } else {
          players[index] = { ...players[index], isSelectedForMatch: true, isLibero: players[index].isLibero || entry.isLibero };
          added.push(entry.jerseyNumber);
        }
        continue;
      }

      players.push(createMatchRosterSelectionPlayer({
        id: crypto.randomUUID(),
        jerseyNumber: entry.jerseyNumber,
        firstName: '',
        lastName: '',
        shortName: '',
        playerCode: `#${entry.jerseyNumber}`,
        isLibero: entry.isLibero,
        isCaptain: false,
      }, { isSelectedForMatch: true }));
      added.push(entry.jerseyNumber);
    }

    if (added.length > 0) {
      updateTeamState(teamType, (current) => ({ ...current, players }));
    }
    return { added, skipped };
  };

  const handleToggleSelectAll = (teamType: 'home' | 'away') => {
    updateTeamState(teamType, (team) => {
      const shouldSelectAll = team.players.some((player) => !player.isSelectedForMatch);

      return {
        ...team,
        players: team.players.map((player) => ({
          ...player,
          isSelectedForMatch: shouldSelectAll,
          isLibero: shouldSelectAll ? player.isLibero : false,
          isCaptain: shouldSelectAll ? player.isCaptain : false,
        })),
      };
    });
  };

  const handlePlayerFieldChange = (
    teamType: 'home' | 'away',
    index: number,
    field: 'firstName' | 'lastName' | 'jerseyNumber' | 'isLibero' | 'isCaptain',
    value: string | boolean,
  ) => {
    updateTeamState(teamType, (team) => ({
      ...team,
      players: team.players.map((player, playerIndex) => {
        if (playerIndex !== index) {
          return player;
        }

        const updatedPlayer = { ...player };
        if (field === 'firstName' || field === 'lastName') {
          updatedPlayer[field] = value as string;
          updatedPlayer.playerCode = generatePlayerCode(
            field === 'firstName' ? (value as string) : updatedPlayer.firstName,
            field === 'lastName' ? (value as string) : updatedPlayer.lastName,
          );
        } else if (field === 'jerseyNumber') {
          updatedPlayer.jerseyNumber = parseInt(value as string, 10) || 0;
        } else {
          updatedPlayer[field] = value as boolean;
        }

        return updatedPlayer;
      }),
    }));

    const prefix = teamType === 'home' ? 'homeTeam' : 'awayTeam';
    clearErrorKeys([`${prefix}_player_${index}_`, `${prefix}_roster`]);
  };

  const handleTogglePlayerSelected = (teamType: 'home' | 'away', playerId: string) => {
    updateTeamState(teamType, (team) => ({
      ...team,
      players: team.players.map((player) =>
        player.id === playerId
          ? {
              ...player,
              isSelectedForMatch: !player.isSelectedForMatch,
              isLibero: player.isSelectedForMatch ? false : player.isLibero,
              isCaptain: player.isSelectedForMatch ? false : player.isCaptain,
            }
          : player,
      ),
    }));

    const prefix = teamType === 'home' ? 'homeTeam' : 'awayTeam';
    clearErrorKeys([`${prefix}_roster`]);
  };

  const handleTogglePlayerLibero = (teamType: 'home' | 'away', playerId: string) => {
    updateTeamState(teamType, (team) => {
      const selectedLiberos = team.players.filter((player) => player.isSelectedForMatch && player.isLibero).length;
      return {
        ...team,
        players: team.players.map((player) => {
          if (player.id !== playerId) {
            return player;
          }

          const isLibero = !player.isLibero && selectedLiberos < 2;
          return {
            ...player,
            isLibero,
          };
        }),
      };
    });

    const prefix = teamType === 'home' ? 'homeTeam' : 'awayTeam';
    clearErrorKeys([`${prefix}_roster`]);
  };

  const handleTogglePlayerCaptain = (teamType: 'home' | 'away', playerId: string) => {
    updateTeamState(teamType, (team) => ({
      ...team,
      players: team.players.map((player) => ({
        ...player,
        isCaptain: player.id === playerId,
      })),
    }));

    const prefix = teamType === 'home' ? 'homeTeam' : 'awayTeam';
    clearErrorKeys([`${prefix}_roster`]);
  };

  const handleRemovePlayer = (teamType: 'home' | 'away', index: number) => {
    updateTeamState(teamType, (team) => ({
      ...team,
      players: team.players.filter((_, playerIndex) => playerIndex !== index),
    }));

    const prefix = teamType === 'home' ? 'homeTeam' : 'awayTeam';
    clearErrorKeys([`${prefix}_player_${index}_`, `${prefix}_roster`]);
  };

  const getLiveRosterError = (team: TeamSelectionState): string | undefined => {
    const selectedPlayers = team.players.filter((player) => player.isSelectedForMatch);
    if (selectedPlayers.length === 0) {
      return undefined;
    }

    const errorKeys = getMatchRosterErrorKeys(selectedPlayers);
    if (errorKeys.length === 0) {
      return undefined;
    }

    return errorKeys.map((key) => t(key as never)).join(', ');
  };

  // Returns the archive team, so the match roster can be linked to it by id
  // (not by name, which two different opponents can share).
  const saveTeamArchiveIfNeeded = async (team: TeamSelectionState): Promise<ArchivedTeam | null> => {
    const teamName = team.teamName.trim();
    if (!teamName) {
      return null;
    }

    let archivedTeam = team.archivedTeam;
    if (!archivedTeam) {
      const existingRecord = await teamRepository.getByName(teamName);
      archivedTeam = existingRecord?.team ?? null;
      if (!archivedTeam) {
        archivedTeam = createEmptyArchivedTeam(teamName);
        const createdRecord = await teamRepository.create({
          id: archivedTeam.id,
          teamCode: archivedTeam.teamCode,
          name: archivedTeam.name,
          staff: team.staff,
          createdAt: archivedTeam.createdAt,
          updatedAt: archivedTeam.updatedAt,
        });
        archivedTeam = createdRecord.team;
      }
    }

    await teamRepository.update(archivedTeam.id, {
      staff: team.staff,
      players: team.players.map((player) => ({
        id: player.id,
        jerseyNumber: player.jerseyNumber,
        firstName: player.firstName,
        lastName: player.lastName,
        playerCode: player.playerCode,
        isLibero: player.isLibero,
        isCaptain: player.isCaptain,
      })),
    });
    return archivedTeam;
  };

  const persistProject = async (scoutingState?: { quickStart?: QuickStartRequest; refertoStart?: boolean }, options?: { stay?: boolean }) => {
    if (!validateBeforeReview()) {
      return false;
    }

    setIsSubmitting(true);

    try {
      const project = activeProject ? cloneProject(activeProject) : createEmptyMatchProject();
      const playedAt = new Date(`${formData.matchDate}T${formData.startTime}:00`).toISOString();
      // Practice matches need no competition; group them under a default name.
      const competitionName = formData.competitionName.trim() || t('defaultCompetitionName');
      const competitionEntry = competitionName
        ? await competitionRepository.create({ name: competitionName })
        : null;

      project.metadata.competition = competitionName || undefined;
      project.metadata.competitionEntryId = competitionEntry?.id;
      project.metadata.matchNumber = formData.matchNumber.trim() || undefined;
      project.metadata.venue = formData.venue.trim() || undefined;
      project.metadata.playedAt = playedAt;
      applySetupVideo(project, formData.videoUrl, videoFile);
      if (referto) project.referto = referto;
      else delete project.referto;
      if (videoFile?.handle) void saveVideoFileHandle(project.metadata.id, videoFile.handle).catch(() => undefined);
      if (videoFile?.file) rememberSessionVideoFile(project.metadata.id, videoFile.file);
      const replacedVideo = videoFile ? { size: videoFile.size ?? null, path: videoFile.path } : null;
      project.updatedAt = Date.now();

      // An opponent left unnamed is "Opponent", never saved in the team archive.
      const unnamedOpponent = !formData.awayTeam.teamName.trim();
      const awayTeam = unnamedOpponent
        ? { ...formData.awayTeam, teamName: t('opponentDefaultName'), archivedTeam: null }
        : formData.awayTeam;

      // Archive first, so new teams get an id the match roster can point to.
      const [homeArchive, awayArchive] = await Promise.all([
        saveTeamArchiveIfNeeded(formData.homeTeam),
        unnamedOpponent ? Promise.resolve(null) : saveTeamArchiveIfNeeded(awayTeam),
      ]);

      setMatchTeamSelection(project, 'home', createSelectionFromTeamState(
        project.homeSelection.teamId,
        project.homeSelection.teamCode ?? 'TBD',
        { ...formData.homeTeam, archivedTeam: homeArchive ?? formData.homeTeam.archivedTeam },
      ));
      setMatchTeamSelection(project, 'away', createSelectionFromTeamState(
        project.awaySelection.teamId,
        project.awaySelection.teamCode ?? 'TBD',
        { ...awayTeam, archivedTeam: awayArchive ?? awayTeam.archivedTeam },
        unnamedOpponent,
      ));

      const normalizedProject = normalizeMatchProject(project);
      const persistedProject = activeProject
        ? await matchRepository.update(normalizedProject)
        : await matchRepository.create(normalizedProject);

      setActiveProject(persistedProject);
      if (replacedVideo) void checkReplacedVideo(persistedProject.metadata.id, replacedVideo.size, replacedVideo.path);
      // Saving changes to an existing match (a date, a venue) goes back to the match list.
      if (options?.stay) navigate('/load-data');
      else navigate('/scouting', scoutingState ? { state: scoutingState } : undefined);
      return true;
    } catch (error) {
      console.error('Error creating match project:', error);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleNextStep = async () => {
    if (currentStep === 'match_info') {
      if (validateMatchInfoStep()) {
        setCurrentStep('home_team');
      }
      return;
    }

    if (currentStep === 'home_team') {
      if (validateTeamStep('home')) {
        setCurrentStep('away_team');
      }
      return;
    }

    if (currentStep === 'away_team') {
      await persistProject();
    }
  };

  /** Leaves the open match (it stays saved) and starts an empty new one. */
  const handleStartNewMatch = () => {
    closeProject();
    setRefertoEntry('ask');
    setSetupMode('quick');
    setCurrentStep('match_info');
  };

  const handleBackStep = () => {
    if (currentStep === 'match_info') {
      navigate('/');
      return;
    }

    if (currentStep === 'home_team') {
      setCurrentStep('match_info');
      return;
    }

    if (currentStep === 'away_team') {
      setCurrentStep('home_team');
      return;
    }
  };

  const homeAllPlayersSelected =
    formData.homeTeam.players.length > 0 &&
    formData.homeTeam.players.every((player) => player.isSelectedForMatch);
  const awayAllPlayersSelected =
    formData.awayTeam.players.length > 0 &&
    formData.awayTeam.players.every((player) => player.isSelectedForMatch);
  const homeLiveRosterError = getLiveRosterError(formData.homeTeam);
  const awayLiveRosterError = getLiveRosterError(formData.awayTeam);
  const homeRosterError = homeLiveRosterError ?? errors.homeTeam_roster;
  const awayRosterError = awayLiveRosterError ?? errors.awayTeam_roster;

  const stepProgressLabelKey: Record<MatchWizardStep, 'matchWizardProgressMatch' | 'matchWizardProgressHomeTeam' | 'matchWizardProgressAwayTeam'> = {
    match_info: 'matchWizardProgressMatch',
    home_team: 'matchWizardProgressHomeTeam',
    away_team: 'matchWizardProgressAwayTeam',
  };

  const stepHeadingKey: Record<MatchWizardStep, 'matchWizardTitleMatchInfo' | 'matchWizardTitleHomeTeam' | 'matchWizardTitleAwayTeam'> = {
    match_info: 'matchWizardTitleMatchInfo',
    home_team: 'matchWizardTitleHomeTeam',
    away_team: 'matchWizardTitleAwayTeam',
  };

  const stepDescriptionKey: Record<MatchWizardStep, 'matchWizardMatchInfoDescription' | 'matchWizardHomeTeamDescription' | 'matchWizardAwayTeamDescription'> = {
    match_info: 'matchWizardMatchInfoDescription',
    home_team: 'matchWizardHomeTeamDescription',
    away_team: 'matchWizardAwayTeamDescription',
  };

  const handleStepIndicatorClick = (targetStep: MatchWizardStep) => {
    const targetIndex = MATCH_WIZARD_STEPS.indexOf(targetStep);
    if (targetIndex <= currentStepIndex && !isSubmitting) {
      setCurrentStep(targetStep);
    }
  };

  if (!activeProject && refertoEnabled && refertoEntry === 'ask') {
    return (
      <main className="match-setup-page match-setup-page--with-nav">
        <section className="setup-referto-choice">
          <h1>{t('matchSetup')}</h1>
          <input
            ref={refertoPickerRef}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            aria-label={t('refertoImportChoose')}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              setRefertoFile(file);
              setRefertoEntry('referto');
            }}
          />
          <button type="button" className="btn-primary" title={t('refertoChoiceHelp')} onClick={() => refertoPickerRef.current?.click()}>{t('refertoChoiceFromScoresheet')}</button>
          <button type="button" className="btn-secondary" onClick={() => setRefertoEntry('normal')}>{t('refertoChoiceNormal')}</button>
        </section>
      </main>
    );
  }

  const editingReferto = Boolean(activeProject?.referto) && Boolean(incomingState?.refertoEdit) && refertoEnabled;
  if (editingReferto || (!activeProject && refertoEnabled && refertoEntry === 'referto')) {
    return (
      <RefertoMatchWizard
        initialFile={refertoFile}
        editing={editingReferto}
        hasVideoAlready={Boolean(formData.videoUrl || videoFile)}
        referto={referto}
        report={refertoReport}
        form={formData}
        scout={refertoScout}
        ownIsHome={refertoOwnIsHome}
        homeName={formData.homeTeam.teamName}
        awayName={formData.awayTeam.teamName}
        error={errors.startTime}
        isSubmitting={isSubmitting}
        videoSlot={(
          <>
            <SetupVideoField
              url={formData.videoUrl}
              file={videoFile}
              error={errors.videoUrl}
              inputClassName={`form-input ${errors.videoUrl ? 'form-input-error' : ''}`}
              onUrlChange={(value) => handleInputChange('videoUrl', value)}
              onFileChange={(file) => { setVideoFile(file); if (file) handleInputChange('videoUrl', ''); }}
              onModeChange={setVideoMode}
            />
            {sceneSearch && explainsSearch ? <SetupSceneSearch candidates={sceneSearch} recordedPlay={recordedPlayFromReferto(referto?.data as RefertoMatch | undefined)} /> : null}
            {!sceneSearch && explainsSearch ? <span className="form-hint">{t('setupSceneSearchHint')}</span> : null}
          </>
        )}
        onField={(field, value) => handleInputChange(field, value)}
        onLoaded={(loaded) => void applyReferto(loaded)}
        onScoutChange={chooseRefertoScout}
        onSetterChange={chooseRefertoSetter}
        onStart={() => void persistProject({ refertoStart: true })}
        onBack={() => {
          if (editingReferto) { navigate('/scouting'); return; }
          setReferto(null); setRefertoReport([]); setRefertoFile(null); setRefertoEntry('ask');
        }}
      />
    );
  }

  if (setupMode === 'quick') {
    const homeTeamProps = {
      teamType: 'home' as const,
      teamName: formData.homeTeam.teamName,
      archivedTeam: formData.homeTeam.archivedTeam,
      players: formData.homeTeam.players,
      fieldErrors: errors,
      allPlayersSelected: homeAllPlayersSelected,
      onTeamNameChange: (name: string) => handleTeamNameChange('home', name),
      onSelectTeam: (team: ArchivedTeam) => void handleSelectArchivedTeam('home', team),
      onCreateNewTeam: () => void handleCreateNewTeam('home'),
      onAddPlayer: () => handleAddPlayer('home'),
      onQuickAddPlayers: (entries: QuickEntryPlayer[]) => handleQuickAddPlayers('home', entries),
      onToggleSelectAll: () => handleToggleSelectAll('home'),
      onPlayerFieldChange: (index: number, field: Parameters<typeof handlePlayerFieldChange>[2], value: Parameters<typeof handlePlayerFieldChange>[3]) => handlePlayerFieldChange('home', index, field, value),
      onPlayerToggleSelected: (playerId: string) => handleTogglePlayerSelected('home', playerId),
      onPlayerToggleLibero: (playerId: string) => handleTogglePlayerLibero('home', playerId),
      onPlayerToggleCaptain: (playerId: string) => handleTogglePlayerCaptain('home', playerId),
      onPlayerRemove: (index: number) => handleRemovePlayer('home', index),
      rosterError: homeRosterError,
    };
    const awayTeamProps = {
      ...homeTeamProps,
      teamType: 'away' as const,
      teamName: formData.awayTeam.teamName,
      archivedTeam: formData.awayTeam.archivedTeam,
      players: formData.awayTeam.players,
      allPlayersSelected: awayAllPlayersSelected,
      onTeamNameChange: (name: string) => handleTeamNameChange('away', name),
      onSelectTeam: (team: ArchivedTeam) => void handleSelectArchivedTeam('away', team),
      onCreateNewTeam: () => void handleCreateNewTeam('away'),
      onAddPlayer: () => handleAddPlayer('away'),
      onQuickAddPlayers: (entries: QuickEntryPlayer[]) => handleQuickAddPlayers('away', entries),
      onToggleSelectAll: () => handleToggleSelectAll('away'),
      onPlayerFieldChange: (index: number, field: Parameters<typeof handlePlayerFieldChange>[2], value: Parameters<typeof handlePlayerFieldChange>[3]) => handlePlayerFieldChange('away', index, field, value),
      onPlayerToggleSelected: (playerId: string) => handleTogglePlayerSelected('away', playerId),
      onPlayerToggleLibero: (playerId: string) => handleTogglePlayerLibero('away', playerId),
      onPlayerToggleCaptain: (playerId: string) => handleTogglePlayerCaptain('away', playerId),
      onPlayerRemove: (index: number) => handleRemovePlayer('away', index),
      rosterError: awayRosterError,
    };
    return (
      <QuickMatchStart
        details={{ competitionName: formData.competitionName, matchDate: formData.matchDate, startTime: formData.startTime, venue: formData.venue, videoUrl: formData.videoUrl, videoUrlError: errors.videoUrl, videoFile }}
        onVideoFileChange={(file) => { setVideoFile(file); if (file) handleInputChange('videoUrl', ''); }}
        refertoSlot={refertoSlot}
        // Date and time cannot be emptied here: the match needs them (today and now by default).
        onDetailChange={(field, value) => {
          if ((field === 'matchDate' || field === 'startTime') && !value) return;
          handleInputChange(field, value);
        }}
        homeTeamProps={homeTeamProps}
        awayTeamProps={awayTeamProps}
        homeName={formData.homeTeam.teamName}
        awayName={formData.awayTeam.teamName}
        homePlayers={formData.homeTeam.players}
        // Same role order the live scouting uses: the team's system, else the active one.
        homeRoleSequence={(findReceptionSystemForTeam(receptionSystemBlocks, formData.homeTeam.archivedTeam?.id ?? undefined)
          ?? activeReceptionSystemBlock)?.roleSequence}
        awayHasRoster={formData.awayTeam.players.some((player) => player.isSelectedForMatch)}
        isSubmitting={isSubmitting}
        onOpponentNameChange={(name) => handleTeamNameChange('away', name)}
        onOwnTeamOnly={() => setFormData((current) => ({
          ...current,
          awayTeam: { ...current.awayTeam, archivedTeam: null, players: [] },
        }))}
        onAddLineupJersey={(jerseyNumber, isLibero = false) => {
          // A number named as libero becomes a libero in the roster (new or already there).
          const existing = formData.homeTeam.players.find((player) => player.jerseyNumber === jerseyNumber);
          if (existing) {
            if (isLibero && !existing.isLibero) handleTogglePlayerLibero('home', existing.id);
            return;
          }
          handleQuickAddPlayers('home', [{ jerseyNumber, isLibero }]);
        }}
        onStart={(quickStart) => void persistProject({ quickStart })}
        onFullSetup={() => setSetupMode('full')}
      />
    );
  }

  return (
    <main className="match-setup-page match-setup-page--with-nav">
      <AppPageLayout
        className="match-setup-container"
        headerClassName="match-setup-header"
        contentClassName="match-setup-form"
        footerClassName="match-setup-footer"
        header={(
          <>
            <div className="match-setup-header__main">
              <h1 className="match-setup-title">{t('matchSetup')}</h1>
              <div className="match-setup-step-summary">
                <span className="match-setup-step-counter">
                  {t('matchWizardStepCounter', { current: currentStepIndex + 1, total: MATCH_WIZARD_STEPS.length })}
                </span>
                <span className="match-setup-step-pill">{t(stepProgressLabelKey[currentStep])}</span>
              </div>
            </div>
            <div className="match-setup-steps" aria-label={t('matchWizardSteps')}>
              {MATCH_WIZARD_STEPS.map((step, index) => (
                <button
                  type="button"
                  key={step}
                  onClick={() => handleStepIndicatorClick(step)}
                  disabled={index > currentStepIndex || isSubmitting}
                  className={`match-setup-step-chip${index === currentStepIndex ? ' is-active' : ''}${index < currentStepIndex ? ' is-complete' : ''}${index <= currentStepIndex ? ' is-clickable' : ''}`}
                >
                  <span className="match-setup-step-chip__index">{index + 1}</span>
                  <span className="match-setup-step-chip__label">{t(stepProgressLabelKey[step])}</span>
                </button>
              ))}
            </div>
            {activeProject ? (
              <div className="match-setup-editing" role="status">
                <p className="match-setup-editing__text">
                  {t('matchSetupEditing', { match: `${activeProject.homeTeam.name} - ${activeProject.awayTeam.name}` })}
                </p>
                <div className="match-setup-editing__actions">
                  <button type="button" className="btn-primary btn-small" disabled={isSubmitting} onClick={() => void persistProject(undefined, { stay: true })}>
                    {t('matchSetupSaveChanges')}
                  </button>
                  <button type="button" className="btn-secondary btn-small" disabled={isSubmitting} onClick={handleStartNewMatch}>
                    {t('newMatch')}
                  </button>
                </div>
              </div>
            ) : null}
            {/* The wizard covers match and teams; say what follows so "3 of 3" is not a surprise. */}
            <p className="match-setup-next-hint">{t('matchWizardNextHint')}</p>
          </>
        )}
        footer={(
          <div className="form-actions match-wizard-actions">
            <button type="button" onClick={handleBackStep} className="btn-secondary" disabled={isSubmitting}>
              {t('back')}
            </button>
            <button type="button" className="btn-primary" onClick={() => void handleNextStep()} disabled={isSubmitting}>
              {isSubmitting && currentStep === 'away_team'
                ? t('creating')
                : currentStep === 'away_team'
                  ? t('matchWizardContinueToRules')
                  : t('next')}
            </button>
          </div>
        )}
      >
          <div className="match-setup-section-intro">
            <h2 className="match-setup-section-title">{t(stepHeadingKey[currentStep])}</h2>
            <p className="match-setup-section-description">{t(stepDescriptionKey[currentStep])}</p>
          </div>

          {currentStep === 'match_info' && (
            <div className="match-setup-form-grid" data-sequential-nav-root="true">
              <div className="form-group">
                <label htmlFor="competitionName" className="form-label">
                  {t('competitionName')} <span className="form-label__optional">{t('optional')}</span>
                </label>
                <CompetitionNameInput
                  id="competitionName"
                  value={formData.competitionName}
                  onChange={(value) => handleInputChange('competitionName', value)}
                  placeholder={t('competitionNamePlaceholder')}
                  disabled={false}
                  onKeyDown={handleSequentialEnter}
                  onSelectSuggestion={() => undefined}
                />
                {errors.competitionName && <span className="form-error">{errors.competitionName}</span>}
              </div>

              <div className="form-group">
                <label htmlFor="matchNumber" className="form-label">
                  {t('matchNumber')} <span className="form-label__optional">{t('optional')}</span>
                </label>
                <input
                  id="matchNumber"
                  type="text"
                  value={formData.matchNumber}
                  onChange={(event) => handleInputChange('matchNumber', event.target.value)}
                  onKeyDown={handleSequentialEnter}
                  placeholder={t('matchNumberPlaceholder')}
                  className="form-input"
                />
              </div>

              <div className="form-group">
                <label htmlFor="matchDate" className="form-label">
                  {t('matchDate')}
                </label>
                <input
                  id="matchDate"
                  type="date"
                  value={formData.matchDate}
                  onChange={(event) => handleInputChange('matchDate', event.target.value)}
                  onKeyDown={handleSequentialEnter}
                  className={`form-input ${errors.matchDate ? 'form-input-error' : ''}`}
                />
                {errors.matchDate && <span className="form-error">{errors.matchDate}</span>}
              </div>

              <div className="form-group">
                <label htmlFor="startTime" className="form-label">
                  {t('startTime')}
                </label>
                <input
                  id="startTime"
                  type="time"
                  value={formData.startTime}
                  onChange={(event) => handleInputChange('startTime', event.target.value)}
                  onKeyDown={handleSequentialEnter}
                  className={`form-input ${errors.startTime ? 'form-input-error' : ''}`}
                />
                {errors.startTime && <span className="form-error">{errors.startTime}</span>}
              </div>

              <div className="form-group match-setup-form-grid__full">
                <label htmlFor="venue" className="form-label">
                  {t('venue')} <span className="form-label__optional">{t('optional')}</span>
                </label>
                <input
                  id="venue"
                  type="text"
                  value={formData.venue}
                  onChange={(event) => handleInputChange('venue', event.target.value)}
                  onKeyDown={handleSequentialEnter}
                  placeholder={t('venuePlaceholder')}
                  className={`form-input ${errors.venue ? 'form-input-error' : ''}`}
                />
                {errors.venue && <span className="form-error">{errors.venue}</span>}
              </div>

              <div className="form-group match-setup-form-grid__full">
                <label className="form-label">
                  {t('matchVideoLink')} <span className="form-label__optional">{t('optional')}</span>
                </label>
                <SetupVideoField
                  url={formData.videoUrl}
                  file={videoFile}
                  error={errors.videoUrl}
                  inputClassName={`form-input ${errors.videoUrl ? 'form-input-error' : ''}`}
                  onUrlChange={(value) => handleInputChange('videoUrl', value)}
                  onFileChange={(file) => { setVideoFile(file); if (file) handleInputChange('videoUrl', ''); }}
                  onModeChange={setVideoMode}
                />
                {!errors.videoUrl && !explainsSearch ? <span className="form-hint">{t('matchVideoLinkHint')}</span> : null}
                {sceneSearch && explainsSearch ? <SetupSceneSearch candidates={sceneSearch} /> : null}
                {!sceneSearch && explainsSearch ? <span className="form-hint">{t('setupSceneSearchHint')}</span> : null}
              </div>
              {refertoSlot ? <div className="form-group match-setup-form-grid__full">{refertoSlot}</div> : null}
            </div>
          )}

          {currentStep === 'home_team' && (
            <MatchTeamSelection
              teamType="home"
              teamName={formData.homeTeam.teamName}
              archivedTeam={formData.homeTeam.archivedTeam}
              players={formData.homeTeam.players}
              fieldErrors={errors}
              allPlayersSelected={homeAllPlayersSelected}
              onTeamNameChange={(name) => handleTeamNameChange('home', name)}
              onSelectTeam={(team) => void handleSelectArchivedTeam('home', team)}
              onCreateNewTeam={() => void handleCreateNewTeam('home')}
              onAddPlayer={() => handleAddPlayer('home')}
              onQuickAddPlayers={(entries) => handleQuickAddPlayers('home', entries)}
              onToggleSelectAll={() => handleToggleSelectAll('home')}
              onPlayerFieldChange={(index, field, value) => handlePlayerFieldChange('home', index, field, value)}
              onPlayerToggleSelected={(playerId) => handleTogglePlayerSelected('home', playerId)}
              onPlayerToggleLibero={(playerId) => handleTogglePlayerLibero('home', playerId)}
              onPlayerToggleCaptain={(playerId) => handleTogglePlayerCaptain('home', playerId)}
              onPlayerRemove={(index) => handleRemovePlayer('home', index)}
              rosterError={homeRosterError}
            />
          )}

          {currentStep === 'away_team' && (
            <MatchTeamSelection
              teamType="away"
              teamName={formData.awayTeam.teamName}
              archivedTeam={formData.awayTeam.archivedTeam}
              players={formData.awayTeam.players}
              fieldErrors={errors}
              allPlayersSelected={awayAllPlayersSelected}
              onTeamNameChange={(name) => handleTeamNameChange('away', name)}
              onSelectTeam={(team) => void handleSelectArchivedTeam('away', team)}
              onCreateNewTeam={() => void handleCreateNewTeam('away')}
              onAddPlayer={() => handleAddPlayer('away')}
              onQuickAddPlayers={(entries) => handleQuickAddPlayers('away', entries)}
              onToggleSelectAll={() => handleToggleSelectAll('away')}
              onPlayerFieldChange={(index, field, value) => handlePlayerFieldChange('away', index, field, value)}
              onPlayerToggleSelected={(playerId) => handleTogglePlayerSelected('away', playerId)}
              onPlayerToggleLibero={(playerId) => handleTogglePlayerLibero('away', playerId)}
              onPlayerToggleCaptain={(playerId) => handleTogglePlayerCaptain('away', playerId)}
              onPlayerRemove={(index) => handleRemovePlayer('away', index)}
              rosterError={awayRosterError}
            />
          )}
      </AppPageLayout>
    </main>
  );
}
