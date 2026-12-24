import { useEffect, useMemo, useRef, useState } from 'react';
import { useExperimentalFeaturesStore } from '@src/app/store/experimental-features-store';
import { PhoneRallyTimeline } from './PhoneRallyTimeline';
import { TEAM_PLACEHOLDER_PLAYER_ID, getTeamMarkerLabel, isTeamPlaceholderPlayerId, isUnscoutedTeam } from '../model/unscouted-team';
import type { ReactNode } from 'react';
import type { Team } from '@src/domain/roster/types';
import { formatPlayerLabel, getPlayerDisplayName } from '@src/domain/roster/helpers';
import type { CourtPosition, TeamSide } from '@src/domain/common/enums';
import {
  createFullScoutingCells,
  getDefaultServeStartZoneForTeam,
  remapScoutingZonesForDisplaySides,
  type ScoutingZone,
} from '@src/domain/spatial';
import type { ActiveLineup } from '@src/domain/lineup/types';
import type { BallTouch, NumBlockers } from '@src/domain/touch/types';
import { getBallTrajectoriesForTouches } from '@src/domain/trajectory';
import { getSetterRotationLabel, type DefenseSystemBlock, type ReceptionSystemBlock } from '@src/domain/systems';
import { useTranslation } from '@src/i18n';
import { getRallyEndReasonKey } from '../model/rally-end-reason';
import type { DataVolleyBallTypeCode } from '../model/datavolley-ball-types';
import { DEFAULT_DATAVOLLEY_CODE_TABLES, findAttackCombination, type DataVolleyCodeTables } from '@src/domain/match/code-tables';
import {
  getBallTypeOptionsForSkill,
  getDefaultBallTypeCodeForSkill,
} from '../model/datavolley-ball-types';
import { LiveScoutingToolbar, getSkillTranslationKey } from './LiveScoutingToolbar';
import { ScoutingCourt, type ScoutingCourtPlayerMarker, type ScoutingCourtSidelinePlayer } from './ScoutingCourt';
import { ScoutingStageFrame } from './ScoutingStageFrame';
import { ScoutingInstruction } from './ScoutingInstruction';
import type { PendingTouch } from '../model';
import type { SkillEvaluation } from '@src/domain/common/enums';
import { RECEIVE_TO_SERVE_EVALUATION, SERVE_TO_RECEIVE_EVALUATION } from '../model/datavolley-flow';

/** Serve ratings once the serve reached the opponent's court (a serve error never does). */
/** One-team scouting records only the scouted team's serve, reception, attack and block. */
const ONE_TEAM_SKILLS = ['serve', 'receive', 'attack', 'block'] as const;

const SERVE_RATINGS_FOR_UNSCOUTED_RECEIVER: SkillEvaluation[] = ['-', '!', '+', '/', '#'];
import {
  EXPECTED_COURT_MARKER_COUNT,
  getReceptionLayoutIssue,
  resolveTacticalCourtPlayers,
  type TacticalCourtPlayer,
} from '../live/tactical/positioning/tactical-position-resolver';
import { getCourtPositionCoordinate } from '../live/tactical/positioning/court-coordinates';
import {
  getAllowedZonesForLiveCourtPhase,
  getClickableZonesForLiveCourtPhase,
  type LiveCourtPhase,
} from '../live/tactical/tactical-zones';
import {
  getAttackLayoutPhase,
  getTeamTacticalPhase,
  type TeamTacticalPhases,
} from '../live/tactical/tactical-transition';
import { useQuickScoutFlowController } from '../live/stores/quick-scout-flow-store';
import {
  DEFAULT_NUM_BLOCKERS,
  getServingPlayerIdFromLineup,
  getServingPlayerId,
  isBallReleaseOnNet,
  isReceptionDrivenServePendingTouch,
  isServeErrorConfirmationPendingTouch,
  suggestAttackBallTypeFromReception,
} from '../live/rally/rally-flow';
import type { LiveToolbarPlayerSummary } from '../live/rally/live-toolbar-state';
import { getTeamScopedPlayerKey } from '../live/tactical/player-identity';
import { useAppStore } from '@src/app/store/app-store';
import { useCourtOrientationStore } from '../model/court-orientation-store';

interface LiveRallyStageProps {
  /** False while the stage is kept mounted but hidden (events panel open): no Ctrl+Z / Backspace. */
  keyboardShortcutsEnabled?: boolean;
  videoPanel?: ReactNode;
  useSidebar?: boolean;
  instructionInSidebar?: boolean;
  awayTeam: Team;
  homeTeam: Team;
  awayLineup: ActiveLineup | null;
  homeLineup: ActiveLineup | null;
  defenseSystemBlock?: DefenseSystemBlock | null;
  receptionSystemBlock?: ReceptionSystemBlock | null;
  /** Systems assigned to each team; they take precedence over the active ones above. */
  teamSystemBlocks?: Partial<Record<TeamSide, {
    defense?: DefenseSystemBlock | null;
    reception?: ReceptionSystemBlock | null;
  }>>;
  /** The match's DataVolley setter-call and attack-combination tables. */
  codeTables?: DataVolleyCodeTables;
  teamTacticalPhases: TeamTacticalPhases;
  servingTeam: 'home' | 'away' | null;
  awayDisplaySide: 'left' | 'right';
  homeDisplaySide: 'left' | 'right';
  courtPhase: LiveCourtPhase;
  isRallyActive: boolean;
  currentRallyTouches: BallTouch[];
  selectedZone: ScoutingZone | null;
  onSelectedZoneChange: (zone: ScoutingZone | null) => void;
  onTouchesCommitted: (touches: PendingTouch[]) => void;
  onRallyEnd: (pointTeam: TeamSide, reason?: string) => void;
  onAceVictimSelectionChange?: (isSelecting: boolean) => void;
  onBallPointerDown?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onRedo?: () => void;
  canRemoveLastTouch?: boolean;
  canOpenEvents?: boolean;
  onUndo?: () => void;
  onRemoveLastTouch?: () => void;
  onOpenNote?: () => void;
  onOpenEvents?: () => void;
  statusMessage?: string | null;
  /** Off-court liberos and players out for a libero, shown beside the court. */
  sidelinePlayers?: Array<Omit<ScoutingCourtSidelinePlayer, 'displaySide'>>;
  /** A position left empty at set start was tapped: ask for its jersey number. */
  onEmptyPositionTap?: (teamSide: TeamSide, courtPosition: CourtPosition) => void;
  /** Libero exchange from a tap beside the court; true when it was applied. */
  onSidelinePlayerTap?: (playerId: string, teamSide: TeamSide, targetPlayerId?: string) => boolean;
}

const COURT_ZONES = createFullScoutingCells();
const NO_ALLOWED_ZONES: ScoutingZone[] = [];
const INITIAL_BALL_POSITION = { x: 50, y: 50 };
const RING_COLOR_MAP: Record<string, string> = {
  viola: '#8b5cf6',
  green: '#16a34a',
  orange: '#ea580c',
  red: '#dc2626',
  pink: '#ec4899',
};

function addReplacementLabels(
  players: TacticalCourtPlayer[],
  formatLabel: (playerLabel: string) => string,
): ScoutingCourtPlayerMarker[] {
  return players.map((player) => {
    if (!player.isLibero || !player.replacedPlayerId) {
      return player;
    }

    return {
      ...player,
      replacingPlayerLabel: formatLabel(
        player.replacedPlayerJerseyNumber !== undefined
          ? `#${player.replacedPlayerJerseyNumber}`
          : player.replacedPlayerId,
      ),
    };
  });
}

export function LiveRallyStage({
  keyboardShortcutsEnabled = true,
  videoPanel,
  useSidebar = false,
  instructionInSidebar = false,
  awayTeam,
  homeTeam,
  awayLineup,
  homeLineup,
  awayDisplaySide,
  homeDisplaySide,
  defenseSystemBlock,
  receptionSystemBlock,
  teamSystemBlocks,
  codeTables = DEFAULT_DATAVOLLEY_CODE_TABLES,
  teamTacticalPhases,
  servingTeam,
  courtPhase,
  isRallyActive,
  currentRallyTouches,
  selectedZone,
  onSelectedZoneChange,
  onTouchesCommitted,
  sidelinePlayers = [],
  onSidelinePlayerTap,
  onEmptyPositionTap,
  onRallyEnd,
  onAceVictimSelectionChange,
  onBallPointerDown,
  canUndo = false,
  canRedo = false,
  onRedo,
  canRemoveLastTouch = false,
  canOpenEvents = true,
  onUndo,
  onRemoveLastTouch,
  onOpenNote,
  onOpenEvents,
  statusMessage,
}: LiveRallyStageProps) {
  const { t, locale } = useTranslation();
  const toolbarScale = useAppStore((state) => state.toolbarScale);
  const markerScale = useAppStore((state) => state.markerScale);
  const simpleInput = useAppStore((state) => state.simpleInput);
  const courtOrientation = useCourtOrientationStore((state) => state.orientation);
  const setCourtOrientation = useCourtOrientationStore((state) => state.setOrientation);
  // Height is the binding dimension for a tall/narrow vertical court, so the
  // toolbar's own height footprint directly competes with the court for
  // space below it - shrink it in vertical mode to hand height back to the court.
  const effectiveToolbarScale = courtOrientation === 'vertical' ? Math.min(toolbarScale, 1) : toolbarScale;
  // Vertical court: the court's own outer box stretches to the full row
  // width, but its visible playing surface (aspect-ratio constrained) is
  // narrower, centered inside it. The toolbar below must match the visible
  // surface's width, not the wider outer box, so it reads as docked to the
  // court rather than floating wider than it - measured directly (rather
  // than replicated via a CSS formula) since the surface's width comes from
  // container-query-based sizing that a sibling can't reproduce in plain CSS.
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [courtSurfaceWidth, setCourtSurfaceWidth] = useState<number | null>(null);
  useEffect(() => {
    if (courtOrientation !== 'vertical') {
      setCourtSurfaceWidth(null);
      return;
    }
    const container = stageRef.current;
    const surface = container?.querySelector('.scouting-court__surface');
    if (!surface) return;
    const observer = new ResizeObserver((entries) => {
      // getBoundingClientRect (border box) rather than contentRect (which
      // excludes the surface's own 2px border) - the toolbar should match
      // what's visually the court's edge, not its inner content box.
      const width = entries[0]?.target.getBoundingClientRect().width;
      if (width) setCourtSurfaceWidth(width);
    });
    observer.observe(surface);
    return () => observer.disconnect();
  }, [courtOrientation]);
  const [selectedBallTypeCode, setSelectedBallTypeCode] = useState<DataVolleyBallTypeCode>('M');
  // Tracks whether the scout explicitly picked a ball type for the touch currently
  // being built. Cleared whenever the flow returns to play_ready (the neutral point
  // between touches) so the reception-driven attack suggestion below can apply again
  // for the next attack, without ever overriding a choice the scout already made.
  const [manualBallTypeOverride, setManualBallTypeOverride] = useState(false);
  // DataVolley default: attacks are recorded against a two-player block unless changed.
  const [selectedNumBlockers, setSelectedNumBlockers] = useState<NumBlockers | null>(DEFAULT_NUM_BLOCKERS);
  // "No" on the point confirmation asks whether to change the evaluation or cancel the action.
  const [rallyEndDeclined, setRallyEndDeclined] = useState(false);
  const rosterPlayersBySide = useMemo(() => ({
    away: awayTeam.players,
    home: homeTeam.players,
  }), [awayTeam.players, homeTeam.players]);
  const courtZones = useMemo(() => remapScoutingZonesForDisplaySides(COURT_ZONES, {
    away: awayDisplaySide,
    home: homeDisplaySide,
  }), [awayDisplaySide, homeDisplaySide]);
  const selectedCourtZone = useMemo(() => (
    selectedZone ? courtZones.find((zone) => zone.id === selectedZone.id) ?? selectedZone : null
  ), [courtZones, selectedZone]);
  const initialBallZone = servingTeam ? getDefaultServeStartZoneForTeam(servingTeam, courtZones) : null;
  const activeServeStartZone = useMemo(() => {
    if (selectedCourtZone?.kind === 'serve_start') {
      return selectedCourtZone;
    }

    if (!servingTeam || currentRallyTouches.length > 0) {
      return null;
    }

    return getDefaultServeStartZoneForTeam(servingTeam, courtZones);
  }, [courtZones, currentRallyTouches.length, selectedCourtZone, servingTeam]);
  // One-team scouting records no dig: when the attacker is chosen, that team's court
  // switches to its attack layout, as a reception or a dig would (see the effect below).
  const [attackLayoutSide, setAttackLayoutSide] = useState<TeamSide | null>(null);
  const layoutPhase = (side: TeamSide) => {
    const phase = getTeamTacticalPhase({ teamSide: side, phases: teamTacticalPhases, servingTeam });
    return attackLayoutSide === side ? getAttackLayoutPhase(phase) : phase;
  };
  const awayPlayersResolved = useMemo(() => addReplacementLabels(resolveTacticalCourtPlayers({
    teamSide: 'away',
    team: awayTeam,
    lineup: awayLineup,
    phase: layoutPhase('away'),
    defenseSystemBlock: teamSystemBlocks?.away?.defense ?? defenseSystemBlock,
    receptionSystemBlock: teamSystemBlocks?.away?.reception ?? receptionSystemBlock,
    serveStartZone: activeServeStartZone,
    displaySide: awayDisplaySide,
  }), (playerLabel) => t('liberoFor', { player: playerLabel })), [
    activeServeStartZone,
    awayLineup,
    awayTeam,
    awayDisplaySide,
    defenseSystemBlock,
    receptionSystemBlock,
    servingTeam,
    t,
    teamSystemBlocks,
    teamTacticalPhases,
    attackLayoutSide,
  ]);
  const homePlayersResolved = useMemo(() => addReplacementLabels(resolveTacticalCourtPlayers({
    teamSide: 'home',
    team: homeTeam,
    lineup: homeLineup,
    phase: layoutPhase('home'),
    defenseSystemBlock: teamSystemBlocks?.home?.defense ?? defenseSystemBlock,
    receptionSystemBlock: teamSystemBlocks?.home?.reception ?? receptionSystemBlock,
    serveStartZone: activeServeStartZone,
    displaySide: homeDisplaySide,
  }), (playerLabel) => t('liberoFor', { player: playerLabel })), [
    activeServeStartZone,
    defenseSystemBlock,
    homeLineup,
    homeTeam,
    homeDisplaySide,
    receptionSystemBlock,
    servingTeam,
    t,
    teamSystemBlocks,
    teamTacticalPhases,
    attackLayoutSide,
  ]);
  // The receiving team's system breaks the overlap rule or puts the libero at the
  // net in this rotation: the court shows a corrected layout, so say it, once per
  // team, rotation and system, without stopping the scout.
  const [dismissedLayoutIssues, setDismissedLayoutIssues] = useState<ReadonlySet<string>>(() => new Set());
  const layoutIssue = useMemo(() => {
    for (const side of ['home', 'away'] as const) {
      const block = (side === 'home' ? teamSystemBlocks?.home?.reception : teamSystemBlocks?.away?.reception) ?? receptionSystemBlock;
      const issue = getReceptionLayoutIssue({
        lineup: side === 'home' ? homeLineup : awayLineup,
        phase: layoutPhase(side),
        receptionSystemBlock: block,
      });
      if (issue) {
        const key = `${side}:${issue.rotation}:${block?.id ?? 'base'}`;
        if (!dismissedLayoutIssues.has(key)) {
          return { key, team: (side === 'home' ? homeTeam : awayTeam).name, rotation: issue.rotation };
        }
      }
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homeLineup, awayLineup, receptionSystemBlock, teamSystemBlocks, teamTacticalPhases, servingTeam, attackLayoutSide, dismissedLayoutIssues, homeTeam, awayTeam]);
  // A team entered by name only shows one team marker in the middle of its
  // half instead of six empty positions (see model/unscouted-team.ts).
  const buildTeamMarker = (teamSide: TeamSide, team: Team, displaySide: 'left' | 'right'): TacticalCourtPlayer => {
    const front = getCourtPositionCoordinate(displaySide, 3);
    const back = getCourtPositionCoordinate(displaySide, 6);
    return {
      id: `${teamSide}-${TEAM_PLACEHOLDER_PLAYER_ID}`,
      playerId: TEAM_PLACEHOLDER_PLAYER_ID,
      courtPosition: 1,
      jerseyNumber: getTeamMarkerLabel(team.name),
      x: (front.x + back.x) / 2,
      y: (front.y + back.y) / 2,
    };
  };
  const isAwayUnscouted = isUnscoutedTeam(awayTeam);
  const isHomeUnscouted = isUnscoutedTeam(homeTeam);
  const isOneTeamScouting = isHomeUnscouted !== isAwayUnscouted;
  const awayPlayersBase = useMemo(() => (
    isAwayUnscouted && awayDisplaySide ? [buildTeamMarker('away', awayTeam, awayDisplaySide)] : awayPlayersResolved
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [awayDisplaySide, awayPlayersResolved, awayTeam, isAwayUnscouted]);
  const homePlayersBase = useMemo(() => (
    isHomeUnscouted && homeDisplaySide ? [buildTeamMarker('home', homeTeam, homeDisplaySide)] : homePlayersResolved
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [homeDisplaySide, homePlayersResolved, homeTeam, isHomeUnscouted]);
  const awayPlayers = awayPlayersBase;
  const homePlayers = homePlayersBase;
  const teamPlayersBySide = useMemo(() => ({
    away: awayPlayers,
    home: homePlayers,
  }), [awayPlayers, homePlayers]);
  // Positions left empty at set start, shown as "+" where the player would stand.
  const emptyPositions = useMemo(() => (['home', 'away'] as const).flatMap((teamSide) => {
    const lineup = teamSide === 'home' ? homeLineup : awayLineup;
    const displaySide = teamSide === 'home' ? homeDisplaySide : awayDisplaySide;
    if (isUnscoutedTeam(teamSide === 'home' ? homeTeam : awayTeam)) return [];
    return (lineup?.slots ?? [])
      .filter((slot) => !slot.playerId)
      .map((slot) => ({
        teamSide,
        courtPosition: slot.courtPosition,
        ...getCourtPositionCoordinate(displaySide, slot.courtPosition),
      }));
  }), [awayDisplaySide, awayLineup, awayTeam, homeDisplaySide, homeLineup, homeTeam]);

  const courtSidelinePlayers = useMemo(() => sidelinePlayers.map((player) => ({
    ...player,
    displaySide: player.teamSide === 'home' ? homeDisplaySide : awayDisplaySide,
  })), [awayDisplaySide, homeDisplaySide, sidelinePlayers]);

  const sidelinePlayersBySide = useMemo<Record<TeamSide, TacticalCourtPlayer[]>>(() => {
    const build = (teamSide: TeamSide, displaySide: 'left' | 'right'): TacticalCourtPlayer[] => {
      const fallbackCoord = getCourtPositionCoordinate(displaySide, 6);
      return courtSidelinePlayers
        .filter((player) => player.teamSide === teamSide)
        .map((player) => ({
          id: `${teamSide}-${player.playerId}`,
          playerId: player.playerId,
          courtPosition: 6,
          jerseyNumber: player.jerseyNumber,
          x: fallbackCoord.x,
          y: fallbackCoord.y,
        }));
    };
    return {
      home: build('home', homeDisplaySide),
      away: build('away', awayDisplaySide),
    };
  }, [awayDisplaySide, courtSidelinePlayers, homeDisplaySide]);

  // A libero tapped beside the court during a rally is the one playing the
  // ball (Click&Scout): when automatic replacement is on, wait for the exchange
  // to put them on court; when off, select them directly for the touch.
  const [pendingSidelineSelection, setPendingSidelineSelection] = useState<{ playerId: string; teamSide: TeamSide } | null>(null);
  const handleSidelinePlayerTap = (playerId: string, teamSide: TeamSide, targetPlayerId?: string) => {
    const teamLineup = teamSide === 'home' ? homeLineup : awayLineup;
    const autoReplace = teamLineup?.personnelState?.liberoAutoMiddleReplacement ?? true;
    if (!onSidelinePlayerTap?.(playerId, teamSide, targetPlayerId) || !isRallyActive) return;
    if (!autoReplace) {
      flow.handlePlayerSelection(playerId, teamSide);
      return;
    }
    setPendingSidelineSelection({ playerId, teamSide });
  };

  const servingPlayerId = useMemo(() => (
    servingTeam
      ? (isUnscoutedTeam(servingTeam === 'home' ? homeTeam : awayTeam) ? TEAM_PLACEHOLDER_PLAYER_ID : null)
        ?? getServingPlayerIdFromLineup(servingTeam === 'home' ? homeLineup : awayLineup, servingTeam)
        ?? getServingPlayerId(teamPlayersBySide[servingTeam], servingTeam)
        // Nobody in position 1 (left empty or a player placed elsewhere by
        // mistake): the serve is still recorded, for the team, so the rally
        // can go on instead of waiting for a server that is not there.
        ?? TEAM_PLACEHOLDER_PLAYER_ID
      : null
  ), [awayLineup, awayTeam, homeLineup, homeTeam, servingTeam, teamPlayersBySide]);
  const rallyTrajectories = useMemo(
    () => getBallTrajectoriesForTouches(currentRallyTouches),
    [currentRallyTouches],
  );

  useEffect(() => {
    if (!keyboardShortcutsEnabled) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      const isRedoShortcut = (event.ctrlKey || event.metaKey)
        && ((event.key.toLowerCase() === 'y' && !event.shiftKey) || (event.key.toLowerCase() === 'z' && event.shiftKey));
      if (isRedoShortcut) {
        event.preventDefault();
        if (canRedo && onRedo) onRedo();
        return;
      }
      const isUndoShortcut = (event.ctrlKey || event.metaKey) && event.key === 'z' && !event.shiftKey;
      if (isUndoShortcut) {
        event.preventDefault();
        if (canUndo && onUndo) {
          onUndo();
        }
        return;
      }

      // Backspace = remove only the last recorded touch from the active rally.
      // Keeps earlier touches in the rally intact (faster than grouped undo).
      if (event.key === 'Backspace' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
          return;
        }
        event.preventDefault();
        if (canRemoveLastTouch && onRemoveLastTouch) {
          onRemoveLastTouch();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [keyboardShortcutsEnabled, canUndo, canRedo, canRemoveLastTouch, onUndo, onRedo, onRemoveLastTouch]);

  const predictAttacker = useExperimentalFeaturesStore((state) => state.scoutingFeatures['predict-attacker']);
  const quickFlow = useQuickScoutFlowController({
    predictAttacker,
    currentRallyTouches,
    teamPlayersBySide,
    sidelinePlayersBySide,
    servingTeam,
    servingPlayerId,
    isRallyActive,
    courtZones,
    activeServeStartZone,
    onSelectedZoneChange,
    onTouchesCommitted,
    onRallyEnd,
    onAceVictimSelectionChange,
    onUndoLastAction: onUndo,
    selectedBallTypeCode,
    selectedNumBlockers,
  });
  const flow = quickFlow;

  const oneTeamAttackerSide = isOneTeamScouting && quickFlow.phase === 'attack_player_selected'
    ? quickFlow.liveInputState.selectedTeamSide
    : null;
  useEffect(() => {
    setAttackLayoutSide((current) => {
      if (oneTeamAttackerSide) return oneTeamAttackerSide;
      // Keep the attack layout while the attack is being rated or blocked; drop it once
      // the rally moves on (the committed attack sets the next phase itself).
      return quickFlow.phase === 'attack_eval' || quickFlow.phase === 'block_eval' ? current : null;
    });
  }, [oneTeamAttackerSide, quickFlow.phase]);
  // The ball follows the attacker to their attack-layout position.
  const attackerId = oneTeamAttackerSide ? quickFlow.liveInputState.selectedPlayerId : null;
  const attackerMarker = attackerId && oneTeamAttackerSide
    ? teamPlayersBySide[oneTeamAttackerSide]?.find((player) => player.playerId === attackerId)
    : undefined;
  const handleBallPositionChangeRef = useRef(quickFlow.handleBallPositionChange);
  handleBallPositionChangeRef.current = quickFlow.handleBallPositionChange;
  useEffect(() => {
    if (attackerMarker && attackLayoutSide === oneTeamAttackerSide) {
      handleBallPositionChangeRef.current({ x: attackerMarker.x, y: attackerMarker.y });
    }
  }, [attackLayoutSide, attackerMarker?.x, attackerMarker?.y, oneTeamAttackerSide]);

  useEffect(() => {
    if (!flow.rallyEndPreview) {
      setRallyEndDeclined(false);
    }
  }, [flow.rallyEndPreview]);

  // During quick mode's serve_drawing phase pendingTouch is still null (before the first drag),
  // so selectedSkill would be null and J/F/JF buttons would not appear. Force 'serve' so the
  // user can pre-select the serve type before releasing the ball, matching C&S behaviour.
  // Only the serving team is scouted (the receiving team is a name with no players): the
  // scout rates the serve, and the opponent's reception follows from it (DataVolley
  // compound codes), instead of rating a reception nobody watched.
  const ratesServeForUnscoutedReceiver = quickFlow.phase === 'reception_confirm'
    && isTeamPlaceholderPlayerId(flow.pendingTouch?.playerId);
  const effectiveInputState = quickFlow.phase === 'serve_drawing'
    ? { ...flow.liveInputState, selectedSkill: 'serve' as const }
    : ratesServeForUnscoutedReceiver
      ? {
          ...flow.liveInputState,
          selectedSkill: 'serve' as const,
          selectedEvaluation: flow.liveInputState.selectedEvaluation
            ? RECEIVE_TO_SERVE_EVALUATION[flow.liveInputState.selectedEvaluation]
            : null,
        }
      : flow.liveInputState;
  const handleToolbarEvaluationChange = (evaluation: SkillEvaluation) => {
    if (ratesServeForUnscoutedReceiver) {
      const receiveEvaluation = SERVE_TO_RECEIVE_EVALUATION[evaluation];
      if (receiveEvaluation) flow.handleEvaluationChange(receiveEvaluation);
      return;
    }
    flow.handleEvaluationChange(evaluation);
  };

  const selectedSkillBallTypeOptions = getBallTypeOptionsForSkill(effectiveInputState.selectedSkill);
  const isCurrentBallTypeValidForSkill = selectedSkillBallTypeOptions.some((option) => option.code === selectedBallTypeCode);
  // Suggest H/Q for an attack from the preceding reception's quality (mirrors the
  // K1 setter-call default) - but only while the scout hasn't picked one themselves
  // for this attack yet; a manual pick always wins until the next attack begins.
  const receptionSuggestedBallType = effectiveInputState.selectedSkill === 'attack'
    ? suggestAttackBallTypeFromReception(currentRallyTouches.at(-1))
    : null;
  const selectedSkillBallTypeCode = manualBallTypeOverride && isCurrentBallTypeValidForSkill
    ? selectedBallTypeCode
    : receptionSuggestedBallType && selectedSkillBallTypeOptions.some((option) => option.code === receptionSuggestedBallType)
      ? receptionSuggestedBallType
      : isCurrentBallTypeValidForSkill
        ? selectedBallTypeCode
        : getDefaultBallTypeCodeForSkill(effectiveInputState.selectedSkill);
  const updatePendingBallTypeCode = flow.handleBallTypeCodeChange;

  useEffect(() => {
    if (selectedSkillBallTypeCode && selectedSkillBallTypeCode !== selectedBallTypeCode) {
      setSelectedBallTypeCode(selectedSkillBallTypeCode);
      updatePendingBallTypeCode(selectedSkillBallTypeCode);
    }
  }, [selectedBallTypeCode, selectedSkillBallTypeCode, updatePendingBallTypeCode]);

  // Neutral boundary between touches: clear the manual-override tracking so the
  // reception-driven suggestion above can apply again for the next attack.
  useEffect(() => {
    if (quickFlow.phase === 'play_ready') {
      setManualBallTypeOverride(false);
    }
  }, [quickFlow.phase]);

  useEffect(() => {
    if (!pendingSidelineSelection) return;
    const onCourt = teamPlayersBySide[pendingSidelineSelection.teamSide]
      .some((player) => player.playerId === pendingSidelineSelection.playerId);
    if (!onCourt) return;
    flow.handlePlayerSelection(pendingSidelineSelection.playerId, pendingSidelineSelection.teamSide);
    setPendingSidelineSelection(null);
  }, [flow, pendingSidelineSelection, teamPlayersBySide]);

  const handleBallTypeCodeChange = (code: DataVolleyBallTypeCode) => {
    setSelectedBallTypeCode(code);
    setManualBallTypeOverride(true);
    updatePendingBallTypeCode(code);
  };

  // Like DataVolley, an attack combination also fixes the attack's ball type.
  const handleCombinationCodeChange = (code: string) => {
    flow.handleCombinationCodeChange(code);
    if (flow.pendingTouch?.skill !== 'attack') return;
    const ballType = findAttackCombination(codeTables, code)?.ballType;
    if (ballType && getBallTypeOptionsForSkill('attack').some((option) => option.code === ballType)) {
      handleBallTypeCodeChange(ballType as DataVolleyBallTypeCode);
    }
  };

  const handleNumBlockersChange = (n: NumBlockers) => {
    setSelectedNumBlockers(n);
    flow.handleNumBlockersChange(n);
  };

  const isAwaitingReceiver = quickFlow.awaitingReceiverSelection;
  const awaitingReceiverCtx = quickFlow.awaitingReceiverContext;

  const hasReceiverSelected = !isAwaitingReceiver && isReceptionDrivenServePendingTouch(flow.pendingTouch);
  const receiverTeamSide = hasReceiverSelected ? flow.pendingTouch?.teamSide : null;

  const awayPlayersForCourt = useMemo(() => {
    if (!hasReceiverSelected || receiverTeamSide !== 'away' || isAwayUnscouted) {
      return awayPlayersBase;
    }
    return addReplacementLabels(resolveTacticalCourtPlayers({
      teamSide: 'away',
      team: awayTeam,
      lineup: awayLineup,
      phase: 'after_reception_setter_release',
      defenseSystemBlock: teamSystemBlocks?.away?.defense ?? defenseSystemBlock,
      receptionSystemBlock: teamSystemBlocks?.away?.reception ?? receptionSystemBlock,
      serveStartZone: activeServeStartZone,
      displaySide: awayDisplaySide,
    }), (playerLabel) => t('liberoFor', { player: playerLabel }));
  }, [hasReceiverSelected, receiverTeamSide, awayPlayersBase, awayTeam, awayLineup, defenseSystemBlock, receptionSystemBlock, activeServeStartZone, awayDisplaySide, t, teamSystemBlocks]);

  const homePlayersForCourt = useMemo(() => {
    if (!hasReceiverSelected || receiverTeamSide !== 'home' || isHomeUnscouted) {
      return homePlayersBase;
    }
    return addReplacementLabels(resolveTacticalCourtPlayers({
      teamSide: 'home',
      team: homeTeam,
      lineup: homeLineup,
      phase: 'after_reception_setter_release',
      defenseSystemBlock: teamSystemBlocks?.home?.defense ?? defenseSystemBlock,
      receptionSystemBlock: teamSystemBlocks?.home?.reception ?? receptionSystemBlock,
      serveStartZone: activeServeStartZone,
      displaySide: homeDisplaySide,
    }), (playerLabel) => t('liberoFor', { player: playerLabel }));
  }, [hasReceiverSelected, receiverTeamSide, homePlayersBase, homeTeam, homeLineup, defenseSystemBlock, receptionSystemBlock, activeServeStartZone, homeDisplaySide, t, teamSystemBlocks]);

  const isAwaitingAttacker = quickFlow.phase === 'awaiting_player';
  const awaitingAttackerCtx = quickFlow.awaitingAttackerContext;

  const awaitingSelectionPlayerKeys = useMemo(() => {
    if (isAwaitingReceiver && awaitingReceiverCtx) {
      const receivingPlayers = awaitingReceiverCtx.receivingTeam === 'away' ? awayPlayersForCourt : homePlayersForCourt;
      return receivingPlayers.map((player) => getTeamScopedPlayerKey(awaitingReceiverCtx.receivingTeam, player.playerId));
    }
    if (quickFlow.selectablePlayerKeys) {
      return quickFlow.selectablePlayerKeys;
    }
    if (isAwaitingAttacker && awaitingAttackerCtx) {
      const attackingPlayers = awaitingAttackerCtx.attackingTeam === 'away' ? awayPlayersForCourt : homePlayersForCourt;
      return attackingPlayers.map((player) => getTeamScopedPlayerKey(awaitingAttackerCtx.attackingTeam, player.playerId));
    }
    return null;
  }, [isAwaitingReceiver, awaitingReceiverCtx, quickFlow.selectablePlayerKeys, isAwaitingAttacker, awaitingAttackerCtx, awayPlayersForCourt, homePlayersForCourt]);

  // When the only player the flow can accept is an unscouted team's marker
  // (its reception, attack, block or ace victim), pick it at once: the touch
  // goes to the team and the scout is not asked for a tap with one answer.
  const autoTeamMarkerSide = useMemo((): TeamSide | null => {
    const unscouted = (side: TeamSide) => (side === 'home' ? isHomeUnscouted : isAwayUnscouted);
    if (flow.aceVictimSelection) {
      return unscouted(flow.aceVictimSelection.receivingTeam) ? flow.aceVictimSelection.receivingTeam : null;
    }
    const awaitingTouch = quickFlow.phase === 'awaiting_player' ? quickFlow.awaitingPlayerContext : null;
    if (awaitingTouch) {
      return unscouted(awaitingTouch.possessionTeam) ? awaitingTouch.possessionTeam : null;
    }
    const keys = awaitingSelectionPlayerKeys ?? flow.selectableBlockerPlayerKeys ?? null;
    if (!keys || keys.length === 0) return null;
    const sides = (['home', 'away'] as const).filter((side) => (
      unscouted(side) && keys.every((key) => key === getTeamScopedPlayerKey(side, TEAM_PLACEHOLDER_PLAYER_ID))
    ));
    return sides[0] ?? null;
  }, [awaitingSelectionPlayerKeys, flow.aceVictimSelection, flow.selectableBlockerPlayerKeys, isAwayUnscouted, isHomeUnscouted, quickFlow.awaitingPlayerContext, quickFlow.phase]);
  const handlePlayerSelectionRef = useRef(flow.handlePlayerSelection);
  handlePlayerSelectionRef.current = flow.handlePlayerSelection;
  // Keyed on the flow step too: the same team can be awaited twice in a row
  // (its reception, then its attack).
  const autoTeamMarkerStep = autoTeamMarkerSide
    ? `${autoTeamMarkerSide}:${quickFlow.phase}:${Boolean(flow.pendingTouch)}:${currentRallyTouches.length}:${Boolean(flow.aceVictimSelection)}:${Boolean(flow.selectableBlockerPlayerKeys)}`
    : null;
  useEffect(() => {
    if (autoTeamMarkerSide) handlePlayerSelectionRef.current(TEAM_PLACEHOLDER_PLAYER_ID, autoTeamMarkerSide);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTeamMarkerStep]);

  const allowedZones = useMemo(() => (
    flow.aceVictimSelection
      ? NO_ALLOWED_ZONES
      : getAllowedZonesForLiveCourtPhase(courtZones, courtPhase)
  ), [courtPhase, courtZones, flow.aceVictimSelection]);
  const clickableZones = useMemo(() => (
    flow.aceVictimSelection
      ? NO_ALLOWED_ZONES
      : getClickableZonesForLiveCourtPhase(courtZones, courtPhase, servingTeam)
  ), [courtPhase, courtZones, flow.aceVictimSelection, servingTeam]);
  const selectedInputPlayer = flow.liveInputState.selectedPlayerId && flow.liveInputState.selectedTeamSide
    ? rosterPlayersBySide[flow.liveInputState.selectedTeamSide].find((player) => (
        player.id === flow.liveInputState.selectedPlayerId
      )) ?? null
    : null;
  const selectedInputMarker = flow.liveInputState.selectedPlayerId && flow.liveInputState.selectedTeamSide
    ? teamPlayersBySide[flow.liveInputState.selectedTeamSide].find((player) => (
        player.playerId === flow.liveInputState.selectedPlayerId
      )) ?? null
    : null;
  const selectedInputTeamLabel =
    flow.liveInputState.selectedTeamSide === 'home'
      ? homeTeam.name || t('home')
      : flow.liveInputState.selectedTeamSide === 'away'
        ? awayTeam.name || t('away')
        : t('notSpecified');
  const selectedPlayerLabel = selectedInputPlayer
    ? `${formatPlayerLabel(selectedInputPlayer.jerseyNumber, getPlayerDisplayName(selectedInputPlayer))}`
    : isTeamPlaceholderPlayerId(flow.liveInputState.selectedPlayerId)
      ? selectedInputTeamLabel
      : flow.liveInputState.selectedPlayerId ?? t('notSpecified');
  // Positions still empty (shown as "+") count as expected gaps.
  const emptyCount = (teamSide: TeamSide) => emptyPositions.filter((entry) => entry.teamSide === teamSide).length;
  // An unscouted team has its single team marker by design.
  const playerCountWarningMessage = (!isAwayUnscouted && awayPlayers.length + emptyCount('away') !== EXPECTED_COURT_MARKER_COUNT)
    || (!isHomeUnscouted && homePlayers.length + emptyCount('home') !== EXPECTED_COURT_MARKER_COUNT)
    ? t('expectedSixPlayersPerTeamWarning', {
        awayCount: awayPlayers.length,
        homeCount: homePlayers.length,
      })
    : null;
  const receptionReceiverMessage = isReceptionDrivenServePendingTouch(flow.pendingTouch)
    ? t('receiverSelectedLiveMessage', {
        player: selectedPlayerLabel,
        team: selectedInputTeamLabel,
      })
    : null;
  const serveErrorConfirmationMessage = isServeErrorConfirmationPendingTouch(flow.pendingTouch, servingTeam)
    ? t('serveOutNetConfirmationLiveMessage')
    : null;
  const quickAwaitingPlayerCtx = quickFlow.awaitingPlayerContext;
  // Dig/set awaiting a player stay draggable: redrawing instead of tapping a
  // player silently infers who did it (see quick-scout-flow-store.ts). Attack
  // (and freeball/cover) keep requiring an explicit tap, same as before.
  const isRedrawableAwaitingSkill = quickAwaitingPlayerCtx?.determinedSkill === 'dig'
    || quickAwaitingPlayerCtx?.determinedSkill === 'set';
  // The attack is stopped on the net either while its eval chip is open
  // (attack_eval) or, once the attacker is tapped, inside the blocker selection:
  // in both cases the net acts as a block area and the deflection segment can
  // still be drawn from the contact point.
  const quickAttackOnNet = Boolean(
    (
      quickFlow.phase === 'attack_eval'
      && quickFlow.pendingTouch?.skill === 'attack'
      && quickFlow.pendingTouch.destinationPoint
      && isBallReleaseOnNet(quickFlow.pendingTouch.destinationPoint)
    )
    || (
      quickFlow.phase === 'blocker_select'
      && quickFlow.blockerSelection
      && !quickFlow.blockerSelection.blockDirection
      && quickFlow.blockerSelection.attackTouch.destinationPoint
      && isBallReleaseOnNet(quickFlow.blockerSelection.attackTouch.destinationPoint)
    ),
  );
  const quickPhaseMessage = (() => {
    const qPhase = quickFlow.phase;
    if (qPhase === 'serve_drawing' || qPhase === 'idle') return t('quickDragServeToReceivingCourt');
    if (qPhase === 'reception_confirm' && isAwaitingReceiver) return t('selectReceivingPlayer');
    if (qPhase === 'reception_confirm') return t('quickReceptionConfirm', { player: selectedPlayerLabel });
    if (qPhase === 'awaiting_player') {
      return quickAwaitingPlayerCtx
        ? t('quickAwaitingPlayerForSkill', { skill: t(getSkillTranslationKey(quickAwaitingPlayerCtx.determinedSkill)) })
        : t('quickAwaitingAttacker');
    }
    if (qPhase === 'play_ready') {
      const possessionName = quickFlow.possessionTeam === 'home'
        ? homeTeam.name
        : quickFlow.possessionTeam === 'away'
          ? awayTeam.name
          : '';
      if (isOneTeamScouting) return t('quickOneTeamPickPlayer');
      return possessionName
        ? `${possessionName} · ${t('quickSelectNextPlayerOrDrag')}`
        : t('quickSelectNextPlayerOrDrag');
    }
    if (qPhase === 'attack_player_selected') return isOneTeamScouting ? t('quickOneTeamAttackOrBlock') : t('quickDragAttackToLandingZone');
    if (qPhase === 'attack_eval') return quickAttackOnNet ? (isOneTeamScouting ? t('quickOneTeamNetAttackHint') : t('quickBlockDeflectionHint')) : t('quickSelectAttackResult');
    if (qPhase === 'block_eval' && isOneTeamScouting && quickFlow.pendingTouch?.skill === 'block') return t('quickOneTeamBlockEvalHint');
    if (qPhase === 'blocker_select') return quickAttackOnNet ? t('quickBlockDeflectionHint') : t('selectOpponentBlocker');
    if (qPhase === 'block_eval') {
      return quickFlow.evalChip?.options.includes('#')
        ? t('quickBlockPointEvalHint')
        : t('quickBlockEvalHint');
    }
    if (qPhase === 'awaiting_ace_target') return t('aceVictimSelection');
    return null;
  })();

  // Say who gets the point and why, so it can be checked before confirming.
  const rallyEndSummary = (() => {
    if (!flow.rallyEndPreview) return '';
    const { pointTeam, reason } = flow.rallyEndPreview;
    const teamName = (pointTeam === 'home' ? homeTeam.name : awayTeam.name) || t(pointTeam === 'home' ? 'home' : 'away');
    const reasonKey = getRallyEndReasonKey(reason);
    return reasonKey
      ? t('pointForTeamWithReason', { team: teamName, reason: t(reasonKey) })
      : t('pointForTeam', { team: teamName });
  })();

  const overlayMessage = flow.rallyEndPreview
    ? (rallyEndDeclined ? `${rallyEndSummary} · ${t('rallyEndDeclinedPrompt')}` : `${rallyEndSummary} · ${t('confirmPoint')}`)
    : flow.aceVictimSelection
      ? t('aceVictimSelection')
      : flow.blockerSelection
        ? (quickAttackOnNet ? t('quickBlockDeflectionHint') : t('selectOpponentBlocker'))
      : isAwaitingReceiver
        ? t('selectReceivingPlayer')
      : playerCountWarningMessage ?? quickPhaseMessage ?? receptionReceiverMessage ?? serveErrorConfirmationMessage ?? statusMessage ?? (() => {
        if (!selectedCourtZone || (selectedCourtZone.kind !== 'serve_start' && currentRallyTouches.length === 0 && !flow.pendingTouch)) {
          return t('selectServeStartZone');
        }

        if (selectedCourtZone.kind === 'serve_start' && !flow.pendingTouch) {
          return t('dragTowardReceivingArea');
        }

        if (flow.pendingTouch) {
          return t('selectNextTouchPlayer');
        }

        if (flow.selectedPlayerId) {
          return t('dragBallToOpponentCourt');
        }

        return t('dragBallToTargetZone');
      })();
  const overlayActionLabel = flow.rallyEndPreview
    ? (rallyEndDeclined ? t('changeEvaluation') : t('yes'))
    : null;
  const overlaySecondaryActionLabel = flow.rallyEndPreview
    ? (rallyEndDeclined ? t('cancel') : t('no'))
    : null;
  const handleOverlayAction = () => {
    if (!flow.rallyEndPreview) return;
    if (rallyEndDeclined) {
      flow.handleRallyEndChangeEvaluation();
    } else {
      flow.handleRallyEndConfirm();
    }
  };
  const handleOverlaySecondaryAction = () => {
    if (!flow.rallyEndPreview) return;
    if (rallyEndDeclined) {
      flow.handleRallyEndCancel();
    } else {
      setRallyEndDeclined(true);
    }
  };
  const disabledPlayerTeamSides = useMemo(() => (
    flow.blockerSelection
      ? (['away', 'home'] as TeamSide[]).filter((teamSide) => teamSide !== flow.blockerSelection?.blockingTeam)
      : flow.aceVictimSelection
      ? (['away', 'home'] as TeamSide[]).filter((teamSide) => teamSide !== flow.aceVictimSelection?.receivingTeam)
      : isAwaitingReceiver && awaitingReceiverCtx
        ? (['away', 'home'] as TeamSide[]).filter((teamSide) => teamSide !== awaitingReceiverCtx.receivingTeam)
      : quickAwaitingPlayerCtx
        ? (['away', 'home'] as TeamSide[]).filter((teamSide) => teamSide !== quickAwaitingPlayerCtx.possessionTeam)
      : isAwaitingAttacker && awaitingAttackerCtx
        ? (['away', 'home'] as TeamSide[]).filter((teamSide) => teamSide !== awaitingAttackerCtx.attackingTeam)
      : quickFlow.phase === 'attack_player_selected' && flow.liveInputState.selectedTeamSide
        ? (['away', 'home'] as TeamSide[]).filter((teamSide) => teamSide !== flow.liveInputState.selectedTeamSide)
      : isReceptionDrivenServePendingTouch(flow.pendingTouch)
        ? (['away', 'home'] as TeamSide[]).filter((teamSide) => teamSide !== flow.pendingTouch?.teamSide)
        : isServeErrorConfirmationPendingTouch(flow.pendingTouch, servingTeam) && servingTeam
          ? [servingTeam]
          : []
  ), [flow.aceVictimSelection, flow.blockerSelection, flow.pendingTouch, isAwaitingReceiver, awaitingReceiverCtx, quickAwaitingPlayerCtx, isAwaitingAttacker, awaitingAttackerCtx, quickFlow.phase, flow.liveInputState.selectedTeamSide, servingTeam]);
  const selectedToolbarPlayer: LiveToolbarPlayerSummary | null = selectedInputPlayer
    ? {
        jerseyNumber: selectedInputPlayer.jerseyNumber,
        name: getPlayerDisplayName(selectedInputPlayer),
        teamLabel: selectedInputTeamLabel,
        isLibero: Boolean(selectedInputPlayer.isLibero || selectedInputMarker?.isLibero),
      }
    : null;
  return (
    <ScoutingStageFrame
      stage="live_rally"
      eyebrow=""
      title=""
      description=""
      bodyClassName="scouting-stage__body--live-rally"
    >
      <div
        ref={stageRef}
        className={`live-rally-stage theme-light${courtOrientation === 'vertical' ? ' live-rally-stage--vertical' : ''}${simpleInput ? ' live-rally-stage--simple' : ''}${useSidebar ? ' live-rally-stage--with-sidebar' : ''}`}
        style={{
          '--live-toolbar-scale': effectiveToolbarScale,
          '--live-marker-scale': markerScale,
          '--live-ring-color': RING_COLOR_MAP[quickFlow.selectionRingColor ?? ''] ?? undefined,
          ...(courtSurfaceWidth ? { '--live-court-surface-width': `${courtSurfaceWidth}px` } : {}),
        } as React.CSSProperties}
      >
        <div className="live-rally-stage__court">
          <PhoneRallyTimeline touches={currentRallyTouches} homeTeam={homeTeam} awayTeam={awayTeam} />
          {/* Turn the court in a corner of the court itself; the screen adapts at once. */}
          <button
            type="button"
            className="live-rally-stage__rotate"
            onClick={() => setCourtOrientation(courtOrientation === 'vertical' ? 'horizontal' : 'vertical')}
            aria-label={t('toggleCourtOrientation')}
            title={t('toggleCourtOrientation')}
          >
            ⟳
          </button>
          {layoutIssue ? (
            <div className="live-rally-stage__layout-issue" role="status">
              <span>
                {t('receptionLayoutIssue', { team: layoutIssue.team, rotation: getSetterRotationLabel(layoutIssue.rotation, locale) })}
              </span>
              <button
                type="button"
                aria-label={t('receptionLayoutIssueDismiss')}
                title={t('receptionLayoutIssueDismiss')}
                onClick={() => setDismissedLayoutIssues((previous) => new Set(previous).add(layoutIssue.key))}
              >
                ×
              </button>
            </div>
          ) : null}
          <ScoutingCourt
            zones={courtZones}
            orientation={courtOrientation}
            awayPlayers={awayPlayersForCourt}
            homePlayers={homePlayersForCourt}
            allowedZones={allowedZones}
            clickableZones={clickableZones}
            selectedZone={selectedCourtZone}
            initialBallPosition={initialBallZone?.center ?? INITIAL_BALL_POSITION}
            selectedPlayerId={quickFlow.predictedAttackerPlayerId ?? flow.selectedPlayerId}
            selectedTeamSide={flow.selectedTeamSide}
            disabledPlayerTeamSides={disabledPlayerTeamSides}
            selectablePlayerKeys={flow.selectableBlockerPlayerKeys}
            awaitingSelectionPlayerKeys={awaitingSelectionPlayerKeys}
            touchPopup={null}
            trajectories={rallyTrajectories}
            pendingTrajectory={flow.pendingTrajectory}
            overlayMessage={instructionInSidebar ? null : overlayMessage}
            overlayActionLabel={overlayActionLabel}
            overlaySecondaryActionLabel={overlaySecondaryActionLabel}
            forceNetHighlight={quickAttackOnNet}
            isBallDraggable={!flow.aceVictimSelection && (!flow.blockerSelection || quickAttackOnNet) && !isAwaitingReceiver && (!isAwaitingAttacker || isRedrawableAwaitingSkill)}
            sidelinePlayers={courtSidelinePlayers}
            onSidelinePlayerTap={handleSidelinePlayerTap}
            emptyPositions={emptyPositions}
            onEmptyPositionTap={onEmptyPositionTap}
            onZoneSnap={flow.handleZoneSnap}
            pendingBallPosition={flow.pendingBallPosition}
            onPlayerSelect={flow.handlePlayerSelection}
            onOverlayAction={handleOverlayAction}
            onOverlaySecondaryAction={handleOverlaySecondaryAction}
            onBallPointerDown={onBallPointerDown}
            onBallPositionChange={flow.handleBallPositionChange}
          />
        </div>
        <div className="live-rally-stage__side-panel">
          {videoPanel}
          {instructionInSidebar && (
            <ScoutingInstruction
              message={overlayMessage}
              actionLabel={overlayActionLabel}
              secondaryActionLabel={overlaySecondaryActionLabel}
              onAction={handleOverlayAction}
              onSecondaryAction={handleOverlaySecondaryAction}
            />
          )}
          <LiveScoutingToolbar
            inputState={effectiveInputState}
            selectedPlayer={selectedToolbarPlayer}
            controlsDisabled={quickFlow.phase !== 'reception_confirm' && !(isOneTeamScouting && quickFlow.phase === 'attack_player_selected') && quickFlow.phase !== 'attack_eval' && quickFlow.phase !== 'block_eval' && quickFlow.phase !== 'blocker_select' && quickFlow.phase !== 'play_ready' && quickFlow.phase !== 'awaiting_player'}
            skillEditable={!flow.forceSkill && quickFlow.phase !== 'block_eval' && quickFlow.phase !== 'blocker_select'}
            canUndo={canUndo}
            canRedo={canRedo}
            onRedo={onRedo}
            canRemoveLastTouch={canRemoveLastTouch}
            canOpenEvents={canOpenEvents}
            onSkillChange={flow.handleSkillChange}
            onEvaluationChange={handleToolbarEvaluationChange}
            availableEvaluations={ratesServeForUnscoutedReceiver ? SERVE_RATINGS_FOR_UNSCOUTED_RECEIVER : isOneTeamScouting && quickFlow.phase === 'attack_eval' && quickAttackOnNet ? quickFlow.evalChip?.options : quickFlow.phase === 'block_eval' ? quickFlow.evalChip?.options : quickFlow.phase === 'blocker_select' ? ['='] : null}
            selectedBallTypeCode={selectedSkillBallTypeCode}
            onBallTypeCodeChange={handleBallTypeCodeChange}
            selectedNumBlockers={selectedNumBlockers}
            onNumBlockersChange={handleNumBlockersChange}
            selectedCombinationCode={flow.pendingTouch?.setterCallCode ?? flow.pendingTouch?.combinationCode ?? null}
            onCombinationCodeChange={handleCombinationCodeChange}
            codeTables={codeTables}
            onUndo={onUndo ?? (() => undefined)}
            onRemoveLastTouch={onRemoveLastTouch ?? (() => undefined)}
            onOpenNote={onOpenNote}
            onOpenEvents={onOpenEvents ?? (() => undefined)}
            simple={simpleInput}
            skills={isOneTeamScouting ? ONE_TEAM_SKILLS : undefined}
            availableSkills={isOneTeamScouting && quickFlow.phase === 'attack_player_selected' ? ['attack', 'block'] : null}
          />
        </div>
      </div>
    </ScoutingStageFrame>
  );
}
