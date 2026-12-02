// Scouting feature model exports and shared types.
import type { LiveRedoEntry } from './live-redo';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchEvent } from '@src/domain/events/types';
import type { MatchProject } from '@src/domain/match/types';
import type { StartingLineup } from '@src/domain/lineup/types';
import type { ScoutingSession } from '@src/domain/scouting/types';
import type { CompletedSetSummary, ScoutingMatchConfig } from '@src/domain/scouting/types';
import type { BallTouch } from '@src/domain/touch/types';
import type { ScoutingCorrectionReason } from './corrections';
import type { LiveUndoEntry } from './live-undo-stack';

export interface LiveMatchState extends ScoutingSession {
  eventLog: MatchEvent[];
}

export interface ScoutingStoreActionResult {
  ok: boolean;
  reason?: ScoutingCorrectionReason;
  eventType?: MatchEvent['type'];
}

export type ScoutingState = {
  liveMatch: LiveMatchState | null;
  activeConfig: ScoutingMatchConfig | null;
  undoStack: LiveUndoEntry[];
  /** What the last Undo steps took away, for Redo. */
  redoStack: LiveRedoEntry[];
  /**
   * Counts the times the event log was replaced as a whole (a code edited,
   * deleted or inserted, a lineup completed), not appended to. An edit can
   * leave the log with the same length and the same last event, so the save
   * of the match follows this counter too.
   */
  eventLogRevision: number;
  /**
   * Rebuilds the live match from the project. With `preferLiveMatch`, a live
   * match of the same project is kept as it is: the project is a copy saved
   * from this screen, never newer than what is being scouted.
   */
  syncWithProject: (project: MatchProject | null, options?: { preferLiveMatch?: boolean }) => void;
  startSet: (input: {
    activeProjectId: string;
    setNumber: number;
    homeStartingLineup: StartingLineup;
    awayStartingLineup: StartingLineup;
    servingTeam: TeamSide;
    existingEvents?: MatchEvent[];
    completedSets?: CompletedSetSummary[];
  }) => MatchEvent;
  endSet: () => void;
  startRally: () => void;
  recordTouch: (touch: BallTouch) => void;
  awardPoint: (teamSide: TeamSide, reason?: string, videoTimeSeconds?: number) => void;
  awardManualPoint: (teamSide: TeamSide) => boolean;
  endRally: () => void;
  undoLastAction: () => ScoutingStoreActionResult;
  undoLastPoint: () => boolean;
  removeLastTouchFromCurrentRally: () => ScoutingStoreActionResult;
  clearCurrentRallyTouches: () => void;
  clearCurrentRallyPoint: () => ScoutingStoreActionResult;
  reopenCurrentRally: () => ScoutingStoreActionResult;
  replaceLiveMatchEvents: (eventLog: MatchEvent[]) => boolean;
  resetLiveMatch: () => void;
  pushUndoEntry: (entry: { label: string; actionType: string; eventCountBefore: number }) => void;
  clearUndoStack: () => void;
  /** Keeps the undo stack aligned after one event was inserted mid-log at `insertedAt`. */
  shiftUndoStackForInsertion: (insertedAt: number) => void;
  /** Keeps the undo stack aligned after the event log was edited as a whole (code list). */
  realignUndoStack: (previousLog: readonly MatchEvent[], nextLog: readonly MatchEvent[]) => void;
  performGroupedUndo: () => ScoutingStoreActionResult;
  /** Puts back what the last Undo took away. */
  performRedo: () => ScoutingStoreActionResult;
};

export { useScoutingStore } from './scouting-store';
export { useLiveMatchFromProject, useScoutingPersistence, withLiveMatchEvents } from './use-scouting-persistence';

export {
  getScoutingStageSummary,
  getSetQuickStats,
  isScoutingConfigReady,
  type ScoutingStage,
  type ScoutingStageSummary,
} from './stages';

export {
  getScoutingStageLayoutPolicy,
  isLandscapeRequiredForScoutingStage,
  isOperationalScoutingStage,
  usesFixedScoutingShell,
  type ScoutingStageLayoutPolicy,
} from './stage-layout-policy';

export {
  LIVE_SCOUTING_SMARTPHONE_LANDSCAPE_MAX_HEIGHT,
  LIVE_SCOUTING_SMARTPHONE_PORTRAIT_MAX_WIDTH,
  createLiveScoutingLayoutSnapshot,
  getLiveScoutingCompactToolbarControls,
  getLiveScoutingOrientationGuardMediaQuery,
  getLiveScoutingViewportFlags,
  shouldUseLiveScoutingOrientationGuard,
  type LiveScoutingCompactToolbarControls,
  type LiveScoutingLayoutSnapshot,
  type LiveScoutingViewport,
  type LiveScoutingViewportFlags,
} from './live-scouting-layout';

export {
  updateScoutingConfig,
  createAnalysisReadyProject,
  createClosedMatchProject,
} from './project-actions';

export {
  validatePreMatchConfig,
  type PreMatchConfigField,
  type PreMatchConfigFieldErrors,
  type PreMatchConfigValidationResult,
} from './pre-match-config';

export {
  createPointProgressionEvents,
  getCurrentSetTargetPoints,
  isCurrentMatchComplete,
  isCurrentSetComplete,
  getCurrentSetsWon,
} from './progression';

export {
  getCompletedSetDisplaySummary,
  getCompletedSetsDisplaySummary,
  type CompletedSetDisplaySummary,
} from './stage-results';

export {
  formatMatchResult,
  formatProjectMatchResult,
  type FormattedMatchResult,
  type FormatMatchResultInput,
  type MatchResultCurrentSetScore,
  type MatchResultSetScore,
} from './match-result-format';

export {
  getCurrentRallyCorrectionAvailability,
  getUndoLastActionAvailability,
  type CurrentRallyCorrectionAvailability,
  type ScoutingActionAvailability,
  type ScoutingCorrectionReason,
} from './corrections';

export {
  SIDEOUT_ROTATION_MAP,
  getNextServingTeamAfterPoint,
  shouldRotateLineupAfterPoint,
  rotateLineupForSideOut,
} from './rally-transition';

export {
  getOppositeTeamSide as getScoringOppositeTeamSide,
  getPointWinnerFromTouch,
  isTrueTerminalTouch,
  isPositiveNonTerminalSkill,
  isTerminalEvaluation as isScoringTerminalEvaluation,
  resolvePointWinnerFromTouch,
  resolveRallyOutcomeFromTouch,
  type RallyOutcome,
  type ScoringTouch,
} from './scoring-rules';

export {
  getAllowedZonesForLiveCourtPhase,
  getNextLiveCourtPhase,
  getServingPlayerServeStartPosition,
  type LiveCourtPhase,
} from './live-court';

export {
  TOUCH_SKILLS,
  DEFAULT_TOUCH_EVALUATIONS,
  TOUCH_EVALUATIONS,
  TOUCH_EVALUATIONS_BY_SKILL,
  DEFAULT_EVALUATION_BY_SKILL,
  getEvaluationsForSkill,
  getDefaultEvaluationForSkill,
  getOppositeTeamSide,
  isTerminalTouch,
  suggestNextTouchSkill,
  getNextTouchTeamSide,
  getNextTouchContext,
  getNextItem,
  type NextTouchContext,
} from './touch-popup';

export {
  POPUP_AVOIDANCE_GAP,
  computeBallTouchPopupLayout,
  createPopupPlacementRect,
  doPopupPlacementRectsOverlap,
  type BallTouchPopupLayout,
  type BallTouchPopupPlacementInput,
  type PopupPlacementPoint,
  type PopupPlacementRect,
} from './popup-placement';

export {
  buildDataVolleyTouchCode,
  buildDataVolleyRallyCode,
  getZoneCode,
} from './datavolley-code';

export {
  buildMatchStats,
  buildSetMatchStats,
  buildAdvancedStats,
  buildPlayerStats,
  buildTeamStats,
  applyTouchToPlayerStats,
  applyTouchToTeamStats,
  createEmptyPlayerStats,
  createEmptySkillStats,
  createEmptyTeamStats,
  getPlayerDisplayName,
  getPlayerJerseyNumber,
  getUnassignedStatsPlayerId,
  safeDivide,
  validateAceReceptionConsistency,
  validatePlayerSkillTotals,
  validateStatsIntegrity,
  validateTeamTotals,
  updateSkillStats,
  aggregateSkillEvaluationTotals,
  TRACKED_SKILLS,
  SKILL_STAT_TOTAL_KEYS,
  type BuildMatchStatsInput,
  type AdvancedStats,
  type BreakPointStats,
  type MatchStats,
  type MatchStatsQuickStats,
  type PlayerStats,
  type PlayerQuickStats,
  type RallyStats,
  type RotationNumber,
  type RotationStats,
  type SetStats,
  type SideOutStats,
  type SkillStats,
  type SkillStatTotalKey,
  type StatsIntegrityIssue,
  type TeamAttackQuickStats,
  type TeamBlockQuickStats,
  type TeamQuickStats,
  type TeamReceptionQuickStats,
  type TeamServeQuickStats,
  type TeamStats,
  type TrackedSkill,
} from './match-stats';

export {
  buildMatchReportHtml,
  buildMatchReportPngSvg,
  buildDataVolleyMatchReport,
  buildMatchTabellinoReport,
  createMatchReportPrintTitle,
  createMatchReportFilename,
  downloadMatchReportPng,
  openPrintableMatchReportHtml,
  buildPlayerParticipationBySet,
  buildSetPartialScores,
  buildSetPhaseSplits,
  buildSetTeamStatsMap,
  computePlayerBreakPointPoints,
  computeTeamBreakPointPoints,
  getSetPhaseCount,
  MATCH_REPORT_PNG_HEIGHT,
  MATCH_REPORT_PNG_WIDTH,
  validateMatchReportTotals,
  validateTabellinoTeamTotals,
  type BuildMatchReportDocumentInput,
  type DataVolleyMatchReport,
  type MatchReportTotalsIntegrityIssue,
  type MatchReportAttackSummary,
  type MatchReportBlockSummary,
  type MatchReportEntryMarker,
  type MatchReportPlayerRow,
  type MatchReportReceiveSummary,
  type MatchReportServeSummary,
  type MatchReportSetHeaderSummary,
  type MatchReportSetSection,
  type MatchReportTeamTable,
  type MatchTabellinoReport,
  type TabellinoTeamTable,
  type TabellinoSetSummaryRow,
  type SetPhaseSplit,
} from './match-report';

export {
  getCorrectableSetStart,
  getLastConfirmedLineups,
  getNextSetPrefillConfig,
  getNextSetServingTeam,
  invertCourtSide,
  invertCourtSides,
  replaceCurrentSetStart,
  type ConfirmedSetLineups,
  type NextSetPrefillConfig,
} from './next-set';

export {
  shouldAssignPoint,
  resolvePointTeam,
  isAce,
  isNoPointSkill,
  resolveAceFlow,
  type PendingTouch,
} from './datavolley-flow';

// Compatibility export. Prefer live/tactical/positioning/tactical-role-mapping.
export {
  mapRolesToPlayers,
  getCurrentSetterRotation,
  getRoleCourtPositionForCurrentRotation,
  getTeamRolePlayerMap,
} from './system-role-mapping';

// Compatibility export. Prefer resolveTacticalCourtPlayers from
// live/tactical/positioning/tactical-position-resolver.
export {
  getInitialTeamTacticalPhases,
  getNextTeamTacticalPhasesAfterTouch,
  getTeamTacticalPhasesAfterTouches,
  getSetterAfterReceptionOverride,
  getSetterReleaseCoordinate,
  getPlayerTacticalPositions,
  resolveTacticalCourtPlayers,
  getSystemRotationPositions,
  getTeamPhaseFromCurrentRally,
  getTeamTacticalPhase,
  SETTER_RELEASE_COORDINATE,
  SETTER_RELEASE_ZONE,
  type TacticalCourtPlayer,
  type TacticalSystemPosition,
  type TeamTacticalPhase,
  type TeamTacticalPhases,
} from './tactical-positioning';

export {
  buildManualPointEventLog,
  buildManualCorrectionEventLog,
  buildRedCardCorrectionEventLog,
  buildReplayCorrectionEventLog,
  buildRotationFaultCorrectionEventLog,
  buildUndoLastPointEventLog,
  buildVideoCheckCorrectionEventLog,
  getUndoLastPointAvailability,
  getLatestVideoCheckContext,
  type UndoLastPointAvailability,
  type ScoreCorrectionAction,
  type ScoreCorrectionReason,
  type VideoCheckContext,
} from './score-corrections';

export {
  getGroupedUndoAvailability,
  type LiveUndoEntry,
} from './live-undo-stack';

export { createLiveMatchStateFromProject } from './session';

export {
  applyLiberoReplacementToLineup,
  applyNormalSubstitutionToLineup,
  buildLiberoReplacementMadeEvent,
  buildOtherDeadBallEvent,
  buildRedCardPointEvent,
  buildReplayActionEvent,
  buildSanctionRecordedEvent,
  buildSubstitutionMadeEvent,
  buildSetterAssignedEvent,
  isStandInSetterThisBreak,
  buildTimeoutCalledEvent,
  buildVideoCheckCorrectionEvent,
  getAutomaticLiberoReplacementProposal,
  getEligiblePlayersInForSubstitution,
  getManualLiberoReplacementProposals,
  getNormalSubstitutionEligibility,
  normalizeActiveLineup,
  updateLiberoFrontRowStatus,
  isManualCorrectionType,
  MANUAL_CORRECTION_TYPES,
  type DeadBallEventType,
  type LiberoReplacementProposal,
} from './personnel';
