import type { TeamSide } from '@src/domain/common/enums';
import { moveSetterRoleToSetter, resolveSetterAfterSubstitution, type PlayerRoleLookup } from '@src/domain/lineup/setter-after-substitution';
import type {
  ActiveLineup,
  NormalSubstitutionRecord,
  TeamSetPersonnelState,
} from '@src/domain/lineup/types';
import type { Player } from '@src/domain/roster/types';
import type { ManualCorrectionKind, MatchEvent } from '@src/domain/events/types';
import type { LiveMatchState } from './index';
import {
  getRegisteredLiberoPlayerIds,
  getSlotByPlayerId,
  
  normalizeActiveLineup,
  uniquePlayerIds } from '../live/libero';

export {
  applyLiberoReplacementToLineup,
  buildLiberoReplacementMadeEvent,
  getAutomaticLiberoReplacementProposal,
  getManualLiberoReplacementProposals,
  isBackRowPosition,
  isFrontRowPosition,
  isMiddleBlockerRole,
  legalizeActiveLineup,
  normalizeActiveLineup,
  normalizePersonnelState,
  updateLiberoFrontRowStatus,
  type LiberoReplacementAction,
  type LiberoReplacementProposal,
} from '../live/libero';

export type DeadBallEventType =
  | 'replay'
  | 'video_check'
  | 'rotation_fault'
  | 'red_card'
  | 'timeout'
  | 'substitution'
  | 'libero_replacement'
  | 'sanction'
  | 'other'
  | ManualCorrectionKind;

export const MANUAL_CORRECTION_TYPES: ManualCorrectionKind[] = [
  'point_added',
  'point_removed',
  'rotation_forward',
  'rotation_backward',
  'serve_assigned',
];

export function isManualCorrectionType(eventType: DeadBallEventType): eventType is ManualCorrectionKind {
  return (MANUAL_CORRECTION_TYPES as string[]).includes(eventType);
}

export interface SubstitutionEligibilityResult {
  isEligible: boolean;
  reason?: 'libero_not_allowed' | 'player_out_not_on_court' | 'player_in_not_on_bench';
  /**
   * Set when the substitution breaks the classic re-entry rule (a player who
   * left may only come back once, for the player who replaced them). The
   * scout records what happens on court, so this never blocks the change;
   * the UI only flags it.
   */
  warning?: 'reentry_rule';
}

function createEventId() {
  return `event-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

function updateBenchAfterSwap(personnel: TeamSetPersonnelState, playerOutId: string, playerInId: string) {
  return uniquePlayerIds([
    ...personnel.benchPlayerIds.filter((playerId) => playerId !== playerInId),
    playerOutId,
  ]).filter((playerId) => playerId && !personnel.onCourtPlayerIds.includes(playerId));
}

function updateOnCourtAfterSwap(personnel: TeamSetPersonnelState, playerOutId: string, playerInId: string) {
  return uniquePlayerIds(personnel.onCourtPlayerIds.map((playerId) => (
    playerId === playerOutId ? playerInId : playerId
  )));
}

function buildSubstitutionRecord(
  event: Extract<MatchEvent, { type: 'substitution_made' }>,
  hasReentered: boolean,
): NormalSubstitutionRecord {
  return {
    teamSide: event.teamSide,
    playerOutId: event.playerOutId,
    playerInId: event.playerInId,
    setNumber: event.setNumber,
    rallyNumber: event.rallyNumber ?? 0,
    canReenterOnlyForPlayerId: event.canReenterOnlyForPlayerId ?? event.playerInId,
    hasReentered,
  };
}

/**
 * True when the recorded setter came onto the court in a substitution of the current break (no
 * rally started since): a stand-in who took the setter's slot, as in a setter-opposite double
 * change. The next substitution of that team may say who the setter really is, so the scout is
 * asked instead of guessing (rosters often carry no roles).
 */
export function isStandInSetterThisBreak(
  eventLog: readonly MatchEvent[],
  teamSide: TeamSide,
  setterPlayerId: string | undefined,
): boolean {
  if (!setterPlayerId) return false;
  for (let index = eventLog.length - 1; index >= 0; index -= 1) {
    const event = eventLog[index];
    if (event.type === 'rally_started' || event.type === 'touch_recorded' || event.type === 'set_started') return false;
    if (event.type === 'substitution_made' && event.teamSide === teamSide && event.playerInId === setterPlayerId) return true;
  }
  return false;
}

export function applyNormalSubstitutionToLineup(
  lineup: ActiveLineup,
  event: Extract<MatchEvent, { type: 'substitution_made' }>,
  roleOf?: PlayerRoleLookup,
): ActiveLineup | null {
  const normalizedLineup = normalizeActiveLineup(lineup);
  const slot = getSlotByPlayerId(normalizedLineup, event.playerOutId);
  if (!slot || slot.isLibero) {
    return null;
  }

  const existingPair = normalizedLineup.personnelState.substitutionPairs.find((pair) => (
    pair.playerOutId === event.playerInId && pair.playerInId === event.playerOutId
  ));
  const isReentry = Boolean(existingPair && !existingPair.hasReentered);
  const record = buildSubstitutionRecord(event, isReentry);
  const nextPairs = isReentry
    ? normalizedLineup.personnelState.substitutionPairs.map((pair) => (
        pair === existingPair ? { ...pair, hasReentered: true } : pair
      ))
    : [
        ...normalizedLineup.personnelState.substitutionPairs,
        buildSubstitutionRecord(event, false),
      ];
  const nextPersonnelBase = {
    ...normalizedLineup.personnelState,
    onCourtPlayerIds: updateOnCourtAfterSwap(normalizedLineup.personnelState, event.playerOutId, event.playerInId),
    substitutionPairs: nextPairs,
    substitutionHistory: [
      ...normalizedLineup.personnelState.substitutionHistory,
      record,
    ],
  };

  const nextSlots = normalizedLineup.slots.map((currentSlot) => (
    currentSlot.playerId === event.playerOutId
      ? {
          ...currentSlot,
          playerId: event.playerInId,
        }
      : currentSlot
  ));
  // The setter follows the substitution (see resolveSetterAfterSubstitution).
  const setterPlayerId = resolveSetterAfterSubstitution({
    lineup: { setterPlayerId: normalizedLineup.setterPlayerId, slots: nextSlots },
    playerOutId: event.playerOutId,
    playerInId: event.playerInId,
    roleOf,
  });

  return {
    ...normalizedLineup,
    ...(setterPlayerId ? { setterPlayerId } : {}),
    slots: moveSetterRoleToSetter(nextSlots, setterPlayerId),
    personnelState: {
      ...nextPersonnelBase,
      benchPlayerIds: updateBenchAfterSwap(nextPersonnelBase, event.playerOutId, event.playerInId),
    },
  };
}

export function getNormalSubstitutionEligibility(input: {
  lineup: ActiveLineup;
  playerOutId: string;
  playerInId: string;
  rosterPlayers: readonly Player[];
}): SubstitutionEligibilityResult {
  const lineup = normalizeActiveLineup(input.lineup);
  const playerOutSlot = getSlotByPlayerId(lineup, input.playerOutId);
  const onCourtPlayerIds = new Set(lineup.personnelState.onCourtPlayerIds);
  const liberoPlayerIds = getRegisteredLiberoPlayerIds(lineup);

  if (!playerOutSlot || playerOutSlot.isLibero) {
    return { isEligible: false, reason: 'player_out_not_on_court' };
  }

  // Only the liberos of this set are out of a substitution (their exchanges
  // are recorded apart). A player marked libero in the roster who is not a
  // libero in this set comes in and goes out like anyone else: the scout
  // records what the team does.
  if (liberoPlayerIds.has(input.playerOutId) || liberoPlayerIds.has(input.playerInId)) {
    return { isEligible: false, reason: 'libero_not_allowed' };
  }

  if (onCourtPlayerIds.has(input.playerInId)) {
    return { isEligible: false, reason: 'player_in_not_on_bench' };
  }

  const pairForIncomingStarter = lineup.personnelState.substitutionPairs.find((pair) => (
    pair.playerOutId === input.playerInId
  ));
  const pairForIncomingSubstitute = lineup.personnelState.substitutionPairs.find((pair) => (
    pair.playerInId === input.playerInId
  ));
  const pairForOutgoingStarter = lineup.personnelState.substitutionPairs.find((pair) => (
    pair.playerOutId === input.playerOutId
  ));
  const pairForOutgoingSubstitute = lineup.personnelState.substitutionPairs.find((pair) => (
    pair.playerInId === input.playerOutId
  ));

  const breaksReentryRule = pairForOutgoingSubstitute
    ? !(pairForOutgoingSubstitute.playerOutId === input.playerInId && !pairForOutgoingSubstitute.hasReentered)
    : pairForIncomingStarter
      ? !(pairForIncomingStarter.playerInId === input.playerOutId && !pairForIncomingStarter.hasReentered)
      : Boolean(pairForIncomingSubstitute || pairForOutgoingStarter?.hasReentered);

  if (breaksReentryRule) {
    return { isEligible: true, warning: 'reentry_rule' };
  }

  return { isEligible: true };
}

export function getEligiblePlayersInForSubstitution(input: {
  lineup: ActiveLineup;
  playerOutId: string;
  rosterPlayers: readonly Player[];
}): Player[] {
  const lineup = normalizeActiveLineup(input.lineup);
  const onCourtPlayerIds = new Set(lineup.personnelState.onCourtPlayerIds);

  return input.rosterPlayers.filter((player) => (
    !onCourtPlayerIds.has(player.id)
    && getNormalSubstitutionEligibility({
      lineup,
      playerOutId: input.playerOutId,
      playerInId: player.id,
      rosterPlayers: input.rosterPlayers,
    }).isEligible
  ));
}

export function buildTimeoutCalledEvent(liveMatch: LiveMatchState, teamSide: TeamSide): MatchEvent {
  return {
    id: createEventId(),
    type: 'timeout_called',
    createdAt: Date.now(),
    setNumber: liveMatch.currentSetNumber,
    rallyNumber: liveMatch.currentRallyNumber,
    teamSide,
  };
}

export function buildSubstitutionMadeEvent(input: {
  liveMatch: LiveMatchState;
  teamSide: TeamSide;
  playerOutId: string;
  playerInId: string;
  canReenterOnlyForPlayerId: string;
  hasReentered: boolean;
}): MatchEvent {
  return {
    id: createEventId(),
    type: 'substitution_made',
    createdAt: Date.now(),
    setNumber: input.liveMatch.currentSetNumber,
    rallyNumber: input.liveMatch.currentRallyNumber,
    teamSide: input.teamSide,
    playerOutId: input.playerOutId,
    playerInId: input.playerInId,
    canReenterOnlyForPlayerId: input.canReenterOnlyForPlayerId,
    hasReentered: input.hasReentered,
  };
}

export function buildSetterAssignedEvent(liveMatch: LiveMatchState, teamSide: TeamSide, setterPlayerId: string): MatchEvent {
  return {
    id: createEventId(),
    type: 'setter_assigned',
    createdAt: Date.now(),
    setNumber: liveMatch.currentSetNumber,
    teamSide,
    setterPlayerId,
  };
}

export function buildRedCardPointEvent(input: {
  liveMatch: LiveMatchState;
  penalizedTeamSide: TeamSide;
}): MatchEvent {
  return {
    id: createEventId(),
    type: 'red_card_point',
    createdAt: Date.now(),
    setNumber: input.liveMatch.currentSetNumber,
    rallyNumber: input.liveMatch.currentRallyNumber,
    teamSide: input.penalizedTeamSide === 'home' ? 'away' : 'home',
    penalizedTeamSide: input.penalizedTeamSide,
    reason: 'red_card',
  };
}

export function buildReplayActionEvent(liveMatch: LiveMatchState, teamSide?: TeamSide): MatchEvent {
  return {
    id: createEventId(),
    type: 'replay_action',
    createdAt: Date.now(),
    setNumber: liveMatch.currentSetNumber,
    rallyNumber: liveMatch.currentRallyNumber,
    teamSide,
    reason: 'replay',
  };
}

export function buildVideoCheckCorrectionEvent(liveMatch: LiveMatchState, touchId?: string, teamSide?: TeamSide): MatchEvent {
  return {
    id: createEventId(),
    type: 'video_check_correction',
    createdAt: Date.now(),
    setNumber: liveMatch.currentSetNumber,
    rallyNumber: liveMatch.currentRallyNumber,
    teamSide,
    reason: 'video_check',
    touchId,
  };
}

export function buildSanctionRecordedEvent(liveMatch: LiveMatchState, teamSide: TeamSide): MatchEvent {
  return {
    id: createEventId(),
    type: 'sanction_recorded',
    createdAt: Date.now(),
    setNumber: liveMatch.currentSetNumber,
    rallyNumber: liveMatch.currentRallyNumber,
    teamSide,
    reason: 'warning',
  };
}

export function buildOtherDeadBallEvent(liveMatch: LiveMatchState, teamSide: TeamSide): MatchEvent {
  return {
    id: createEventId(),
    type: 'dead_ball_event_recorded',
    createdAt: Date.now(),
    setNumber: liveMatch.currentSetNumber,
    rallyNumber: liveMatch.currentRallyNumber,
    teamSide,
    reason: 'other',
  };
}
