// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The only place where the matchup module touches the app's match data: a saved match becomes the
// TeamRally records of one team, and the app's active efficiency formulas become EfficiencyFns.
//
// Sources, all existing app code (nothing re-computed here):
// - rallies, touches and winner: buildProjectMatchStats;
// - the court before each rally (the six on court, the setter position, who serves, the score):
//   ONE pass over the event log with createCourtOpsReader + applyCourtOpToLineups, the same
//   reading buildRallyRotations makes for the rotation table of the match (one point per rally,
//   a derived point for a rally closed by its terminal touch alone, the libero already on court
//   at the start of a live-scouted set, red cards and manual corrections). Rotation, lineup,
//   serving flag and score of a record therefore always tell the same story;
// - side-out vs transition attacks: classifyAttackPrecedingContext, plus who serves the rally and
//   what the team itself did earlier in it (see attackPhaseOf);
// - player keys: toReportPlayer (same athlete in several matches = same key, like the reports);
// - roles: the libero flag first, then roster role and lineupRoles of the starting lineups.
//
// Unknown data is never invented: a rotation is given only when it has a source (a setter on the
// court of the team, or a setter position recorded on a touch of the rally). A team entered by
// name only has no rotation at all: it gets no rally record, and the other team's records carry
// no opponentRotation.
import type { TeamSide } from '@src/domain/common/enums';
import { canonicalPointEventIds, createCourtOpsReader, type CourtScore } from '@src/domain/events/court-ops';
import type { MatchEvent } from '@src/domain/events/types';
import { getMatchRoster, getMatchTeamSnapshot } from '@src/domain/match/helpers';
import type { MatchProject } from '@src/domain/match/types';
import type { StartingLineup } from '@src/domain/lineup/types';
import type { PlayerRoleLookup } from '@src/domain/lineup/setter-after-substitution';
import type { BallTouch } from '@src/domain/touch/types';
import { lineupRoles, resolveRoleGroup } from '@src/components/player-role/player-role';
import { classifyAttackPrecedingContext } from '@src/features/analytics/rally-phase/rally-phase-classifier';
import { toReportPlayer } from '@src/features/opponent-reports/model/report-metrics';
import { getActiveIndicators } from '@src/features/scouting/model/indicator-settings';
import type { RallyStats, SkillStats } from '@src/features/scouting/model/match-stats';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';
import { applyCourtOpToLineups, setterPositionOf, type CourtLineups } from '@src/features/scouting/model/rally-rotations';
import { isUnscoutedTeam } from '@src/features/scouting/model/unscouted-team';
import {
  rotationIndexFromSetterPosition,
  type AttackPhase,
  type EfficiencyFns,
  type EvaluationSymbol,
  type MatchupAction,
  type MatchupPlayer,
  type MatchupPlayers,
  type MatchupSkill,
  type RotationIndex,
  type SkillCounts,
  type TeamRally,
} from './types';

export interface TeamRalliesOptions {
  /** Only these sets (the current match: the sets already completed). */
  setNumbers?: readonly number[];
  /** Overrides the default key of an athlete (toReportPlayer key: archive id, or jersey + surname). */
  playerKey?: (playerId: string) => string;
}

export interface TeamRalliesResult {
  rallies: TeamRally[];
  players: MatchupPlayers;
}

const EVALUATIONS: ReadonlySet<string> = new Set(['#', '+', '!', '-', '/', '=']);
const SKILLS: ReadonlySet<string> = new Set<MatchupSkill>(['serve', 'receive', 'attack', 'block']);

const other = (side: TeamSide): TeamSide => (side === 'home' ? 'away' : 'home');
const rallyKey = (setNumber: number, rallyNumber: number) => `${setNumber}:${rallyNumber}`;

/** The court right before a rally: nothing of the rally itself has been applied yet. */
interface RallyCourt {
  lineups: CourtLineups;
  servingTeam: TeamSide | null;
  score: Readonly<CourtScore>;
}

/**
 * The court before every rally, keyed by "set:rally", from one pass over the event log.
 *
 * It is the reading of buildRallyRotations (scouting/model/rally-rotations), kept step by step
 * the same so that lineups and rotations cannot disagree with the rotation table of the match:
 * every event once, one point per rally (the latest one counts), a derived point right after the
 * last touch of a rally that has a winner but no point event, and the court operations of
 * domain/events/court-ops applied with the personnel rules of the live court (the set starts
 * from createActiveLineup, so a libero who is on court from the first rally is there). The
 * snapshot is taken at the first touch of the rally, or at its point when it has no touch.
 */
function courtBeforeRallies(
  events: readonly MatchEvent[],
  roleOf: PlayerRoleLookup,
  rallies: readonly RallyStats[],
): Map<string, RallyCourt> {
  const result = new Map<string, RallyCourt>();
  let lineups: CourtLineups = { home: null, away: null };
  const court = createCourtOpsReader();
  const canonicalPoints = canonicalPointEventIds(events);
  const pointed = new Set<string>();
  for (const event of events) {
    if (event.type === 'point_awarded') pointed.add(rallyKey(event.setNumber, event.rallyNumber));
  }
  const lastTouchOrder = new Map<string, number>();
  const uniqueEvents = [...new Map(events.map((event) => [event.id, event])).values()];
  const timeline = uniqueEvents.map((event, order) => {
    if (event.type === 'touch_recorded') lastTouchOrder.set(rallyKey(event.touch.setNumber, event.touch.rallyNumber), order);
    return { event, order };
  });
  for (const rally of rallies) {
    const key = rallyKey(rally.setNumber, rally.rallyNumber);
    const lastTouch = lastTouchOrder.get(key);
    if (!rally.pointWinner || pointed.has(key) || lastTouch === undefined) continue;
    const event: Extract<MatchEvent, { type: 'point_awarded' }> = {
      id: `matchup-derived-point-${key}`, type: 'point_awarded', createdAt: 0,
      setNumber: rally.setNumber, rallyNumber: rally.rallyNumber, teamSide: rally.pointWinner,
    };
    pointed.add(key);
    canonicalPoints.add(event.id);
    timeline.push({ event, order: lastTouch + 0.5 });
  }
  timeline.sort((left, right) => left.order - right.order);

  const snapshot = (setNumber: number, rallyNumber: number): void => {
    const key = rallyKey(setNumber, rallyNumber);
    if (!result.has(key)) result.set(key, { lineups, servingTeam: court.servingTeam, score: court.score });
  };
  for (const { event } of timeline) {
    if (event.type === 'touch_recorded') {
      snapshot(event.touch.setNumber, event.touch.rallyNumber);
      continue;
    }
    if (event.type === 'point_awarded') {
      // A rally keeps one point: the others in the log neither count nor rotate.
      if (!canonicalPoints.has(event.id)) continue;
      snapshot(event.setNumber, event.rallyNumber);
    }
    for (const op of court.read(event)) lineups = applyCourtOpToLineups(lineups, op, roleOf);
  }
  return result;
}

/**
 * The rotation of a team in a rally, only when it has a source: a setter position recorded on a
 * touch of the rally (imports), else the place of the setter on the court before the rally. Null
 * otherwise: the match stats then count from P1 for want of anything else, which is not a fact.
 */
function knownRotation(rally: RallyStats, side: TeamSide, court: RallyCourt | undefined): RotationIndex | null {
  for (const touch of rally.touches) {
    const recorded = side === 'home' ? touch.homeSetterPosition : touch.awaySetterPosition;
    const index = typeof recorded === 'number' ? rotationIndexFromSetterPosition(recorded) : null;
    if (index !== null) return index;
  }
  const position = setterPositionOf(court?.lineups[side] ?? null);
  return position ? rotationIndexFromSetterPosition(position) : null;
}

/** What is known about an attack of the team from the touches recorded before it in the rally. */
interface AttackSituation {
  /** The answer of the app's classifier, when it has one. */
  context: 'receive' | 'dig' | undefined;
  teamServes: boolean;
  /** The touch of the team right before the attack (sets and covers skipped) is a freeball. */
  afterFreeball: boolean;
  /** The team has blocked earlier in the rally. */
  afterOwnBlock: boolean;
  /** The previous attack of the team in the rally, with the phase it was given; null for its first attack. */
  previousAttack: { evaluation?: string; phase: AttackPhase | undefined } | null;
}

/**
 * Side-out or transition. The team that serves never plays a first ball, so all of its attacks
 * are in transition, whatever touches were recorded. For the team that receives the app's
 * classifier decides (attack after the reception = side-out, after a dig = transition), with
 * the additions needed when the touches in between were not recorded (one-team scouting records
 * no dig and no opponent play, so the classifier sees one long possession):
 * - an attack after a dig or after a freeball, and every attack once the team has blocked, is in
 *   transition: each of the three says that the opponent has played the ball over;
 * - an attack that follows one blocked back for a new attack ("!") is the same possession, as
 *   the app counts it, and keeps the phase of that attack, whichever it was;
 * - any other later attack of the team is in transition: the ball has been to the other side;
 * - a first attack is a side-out only when the classifier says so, else it has no phase.
 */
function attackPhaseOf(situation: AttackSituation): AttackPhase | undefined {
  const { context, teamServes, afterFreeball, afterOwnBlock, previousAttack } = situation;
  if (teamServes) return 'transition';
  if (context === 'dig' || afterFreeball || afterOwnBlock) return 'transition';
  if (previousAttack !== null) return previousAttack.evaluation === '!' ? previousAttack.phase : 'transition';
  return context === 'receive' ? 'side_out' : undefined;
}

function sortTouches(touches: readonly BallTouch[]): BallTouch[] {
  return [...touches].sort((a, b) => a.sequenceNumber - b.sequenceNumber || a.createdAt - b.createdAt);
}

/** True when the nearest same-team touch before `index`, skipping sets and covers, is a freeball. */
function followsFreeball(sorted: readonly BallTouch[], index: number): boolean {
  const touch = sorted[index];
  for (let j = index - 1; j >= 0; j -= 1) {
    const prior = sorted[j];
    if (prior.teamSide !== touch.teamSide) return false;
    if (prior.skill === 'set' || prior.skill === 'cover') continue;
    return prior.skill === 'freeball';
  }
  return false;
}

export function teamRalliesOfMatch(
  project: MatchProject,
  side: TeamSide,
  options: TeamRalliesOptions = {},
): TeamRalliesResult {
  const stats = buildProjectMatchStats(project);
  const matchId = project.metadata.id;
  const opponent = other(side);
  const roster = getMatchRoster(project, side);
  const scouted = !isUnscoutedTeam(getMatchTeamSnapshot(project, side)) && roster.length > 0;
  const setFilter = options.setNumbers ? new Set(options.setNumbers) : null;

  const startingLineups: StartingLineup[] = [];
  for (const event of project.events) {
    if (event.type !== 'set_started') continue;
    const lineup = event.homeLineup.teamSide === side ? event.homeLineup : event.awayLineup;
    if (lineup.teamSide === side) startingLineups.push(lineup);
  }
  const rolesFromLineups = lineupRoles(startingLineups);
  const lineupLiberoIds = new Set(startingLineups.flatMap((lineup) => lineup.liberoPlayerIds ?? []));

  const keyById = new Map<string, string>();
  const players: Record<string, MatchupPlayer> = {};
  if (scouted) {
    for (const entry of roster) {
      const report = toReportPlayer(entry);
      const key = options.playerKey ? options.playerKey(entry.id) : report.key;
      keyById.set(entry.id, key);
      if (players[key]) continue;
      // The libero flag wins over the role of the team list: the two are separate fields, and an
      // athlete flagged as libero with another role there plays as a libero all the same.
      const isLibero = entry.isLibero || lineupLiberoIds.has(entry.id);
      players[key] = {
        key,
        jersey: report.jersey,
        name: report.name,
        role: isLibero
          ? 'libero'
          : resolveRoleGroup({ role: entry.role, lineupRole: rolesFromLineups.get(entry.id), isLibero: entry.isLibero }),
      };
    }
  }
  const keyOf = (playerId: string | undefined): string | undefined => {
    if (!playerId) return undefined;
    return keyById.get(playerId) ?? (options.playerKey && scouted ? options.playerKey(playerId) : undefined);
  };

  // Roster roles of both teams, as the match stats give them to buildRallyRotations (who the setter is after a substitution).
  const roles = new Map(
    [...getMatchTeamSnapshot(project, 'home').players, ...getMatchTeamSnapshot(project, 'away').players]
      .map((player): [string, string | undefined] => [player.id, player.role]),
  );
  const courts = courtBeforeRallies(project.events, (playerId) => roles.get(playerId), stats.rallyStats);

  const ordered = [...stats.rallyStats].sort((a, b) => a.setNumber - b.setNumber || a.rallyNumber - b.rallyNumber);
  const rallies: TeamRally[] = [];
  for (const rally of ordered) {
    if (!rally.pointWinner) continue;
    if (setFilter && !setFilter.has(rally.setNumber)) continue;
    const court = courts.get(rallyKey(rally.setNumber, rally.rallyNumber));
    // Who serves comes from the court (red-card points and serves given by hand included); the
    // match stats only follow the winner of the previous rally.
    const servingTeam = court?.servingTeam ?? rally.servingTeam;
    if (!servingTeam) continue;
    const rotation = knownRotation(rally, side, court);
    if (rotation === null) continue;
    const opponentRotation = knownRotation(rally, opponent, court);
    const serving = servingTeam === side;

    const sorted = sortTouches(rally.touches);
    const contexts = classifyAttackPrecedingContext(rally);
    const actions: MatchupAction[] = [];
    let previousAttack: AttackSituation['previousAttack'] = null;
    let afterOwnBlock = false;
    sorted.forEach((touch, index) => {
      if (touch.teamSide !== side || !SKILLS.has(touch.skill)) return;
      const action: MatchupAction = { skill: touch.skill as MatchupSkill };
      const playerKey = scouted ? keyOf(touch.playerId) : undefined;
      if (playerKey) action.playerKey = playerKey;
      if (touch.evaluation && EVALUATIONS.has(touch.evaluation)) action.evaluation = touch.evaluation as EvaluationSymbol;
      if (touch.skill === 'block') afterOwnBlock = true;
      if (touch.skill === 'attack') {
        const phase = attackPhaseOf({
          context: contexts.get(touch.id),
          teamServes: serving,
          afterFreeball: followsFreeball(sorted, index),
          afterOwnBlock,
          previousAttack,
        });
        if (phase) action.attackPhase = phase;
        previousAttack = { evaluation: touch.evaluation, phase };
      }
      actions.push(action);
    });

    const record: TeamRally = {
      matchId,
      setNumber: rally.setNumber,
      rallyNumber: rally.rallyNumber,
      rotation,
      serving,
      won: rally.pointWinner === side,
      actions,
    };
    if (opponentRotation !== null) record.opponentRotation = opponentRotation;
    const active = scouted ? court?.lineups[side] : null;
    if (active) {
      const slots: Array<string | null> = [null, null, null, null, null, null];
      for (const slot of active.slots) {
        if (slot.courtPosition >= 1 && slot.courtPosition <= 6) slots[slot.courtPosition - 1] = keyOf(slot.playerId) ?? null;
      }
      if (slots.some((slot) => slot !== null)) record.lineup = slots;
    }
    const score = court?.score ?? rally.scoreBefore;
    if (score) record.scoreBefore = { own: score[side], opponent: score[opponent] };
    rallies.push(record);
  }
  return { rallies, players };
}

/** One list of athletes from several matches: the first record of a key wins, a missing role or name is filled from later ones. */
export function mergeMatchupPlayers(...lists: MatchupPlayers[]): MatchupPlayers {
  const result: Record<string, MatchupPlayer> = {};
  for (const list of lists) {
    for (const player of Object.values(list)) {
      const known = result[player.key];
      if (!known) {
        result[player.key] = { ...player };
        continue;
      }
      if (known.role === null && player.role !== null) known.role = player.role;
      if (!known.name && player.name) known.name = player.name;
    }
  }
  return result;
}

function toSkillStats(counts: SkillCounts): SkillStats {
  return {
    total: counts.total,
    hash: counts.hash,
    plus: counts.plus,
    exclamation: counts.exclamation,
    minus: counts.minus,
    slash: counts.slash,
    equal: counts.equal,
    perfect: counts.hash,
    positive: counts.hash + counts.plus,
    points: counts.hash,
    errors: counts.equal,
    neutral: counts.exclamation,
  };
}

/** The app's active efficiency formulas (Settings), read at every call so a changed rule applies at once. */
export function efficiencyFnsFromIndicators(): EfficiencyFns {
  return {
    serve: (counts) => getActiveIndicators().serveEfficiency(toSkillStats(counts)),
    receive: (counts) => getActiveIndicators().receptionEfficiency(toSkillStats(counts)),
    attack: (counts) => getActiveIndicators().attackEfficiency(toSkillStats(counts)),
    block: (counts) => getActiveIndicators().blockEfficiency(toSkillStats(counts)),
  };
}
