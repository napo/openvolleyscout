import { getAttackSubtypeOrDefault, type AttackSubtype, type BallTouch } from '@src/domain/touch/types';
import { createEmptySkillStats, updateSkillStats, type SkillStats } from '@src/features/scouting/model/match-stats';
import { getActiveIndicators } from '@src/features/scouting/model/indicator-settings';
import type { TeamSide } from '@src/domain/common/enums';
import {
  normalizeAttackerDirectionView,
  type AttackerDirectionEvaluation,
  type AttackerDirectionViewConfig,
  type SetterDistributionReceptionEval,
  type SetterDistributionServeType,
  type SetterDistributionViewConfig,
} from '@src/domain/opponent-report/types';
import { attackZoneNumber, extractSideOutSequences } from '@src/features/analytics/sideout/sideout-distribution';
import { classifyAttackPrecedingContext } from '@src/features/analytics/rally-phase/rally-phase-classifier';
import { extractHeatmapEvents, type HeatmapEvent } from '@src/features/analytics/heatmaps/aggregation/heatmap-aggregation';
import { buildTouchCourtContext, collectSetterPlayerIds } from './court-context';
import {
  BACK_ROW_ZONE_MAP,
  blockersAfterAttack,
  getPreviousTouch,
  isHighBall,
  previousSet,
  scoreBeforeRallies,
} from '@src/features/analytics/attack-context/attack-context';
import {
  collectAttackCodeOptions,
  matchesAttackCodes,
  resolveTouchAttackCodes,
  sortAttackCodes,
  type AttackCodeOptions,
} from '@src/features/analytics/attack-context/attack-codes';
import type { ReportMatchInput, ReportPlayer, Ratio } from './report-metrics';
import { ratio, toReportPlayer } from './report-metrics';
import { compareReportPlayers } from './report-keys';
import { serveStartZone, serveTargetZone, serveTypeValue } from './serving-metrics';
import { countedSetterRotations } from './setter-rotations';

export interface AttackDistribution {
  value: string;
  count: number;
  matches: number;
}

export interface BlockPerformance {
  blockers: number;
  attacks: number;
  matches: number;
  kill: Ratio;
  errors: Ratio;
  efficiency: number | null;
}

export interface AttackPerformance {
  attacks: number;
  matches: number;
  kill: Ratio;
  errors: Ratio;
  efficiency: number | null;
  zones: AttackDistribution[];
  directions: AttackDistribution[];
  types: AttackDistribution[];
  blockers: BlockPerformance[];
}

export interface AttackerReportMetrics {
  player: ReportPlayer;
  all: AttackPerformance;
  afterReceive: AttackPerformance;
  afterDig: AttackPerformance;
  afterNegativeReception: AttackPerformance;
  highBall: AttackPerformance;
  lateSet: AttackPerformance;
  /** Attacks in difficult situations (negative reception, high ball, or late set >= 20), counted once each. */
  clutch: AttackPerformance;
  evaluationBang: AttackPerformance;
  evaluationMinus: AttackPerformance;
  /** Draw-ready attack trajectories from the existing heatmap extractor. */
  directionsForDrawing: HeatmapEvent[];
  directionsForDrawingMatches: number;
}

export interface SetterAttackPlayerMetrics {
  player: ReportPlayer;
  attempts: number;
  kills: number;
  matches: number;
}

export interface SetterAttackZoneMetrics {
  zone: number;
  attempts: number;
  kills: number;
  matches: number;
  players: SetterAttackPlayerMetrics[];
}

export interface SetterReceptionBandMetrics {
  attempts: number;
  matches: number;
  /** Most frequent attack zone in this rotation and reception band; null when none. */
  topZone?: number | null;
  /** Share of the most frequent attack zone (`topZone.attempts / attempts`). */
  predictability?: Ratio;
  /** Side-out win rate across matching reception sequences. */
  sideOut?: Ratio;
  zones: SetterAttackZoneMetrics[];
}

export interface SetterRotationMetrics {
  rotation: number;
  preferredPositiveZone: number | null;
  positive: SetterReceptionBandMetrics;
  negative: SetterReceptionBandMetrics;
}

export interface SetterReportMetrics {
  player: ReportPlayer;
  rotations: SetterRotationMetrics[];
}

export interface SetterCustomViewRotationMetrics {
  rotation: number;
  preferredPositiveZone: number | null;
  band: SetterReceptionBandMetrics;
}

/** The rotations of a view summed in one court ("draw together"). */
export interface SetterCustomViewPooledMetrics {
  /** The summed rotations in reading order (P1, P6, P5, P4, P3, P2); all six when the view chooses none. */
  rotations: number[];
  band: SetterReceptionBandMetrics;
  /** Sets after a positive reception (# +) in the same rotations: the colours of the court are read on it. */
  positive: SetterReceptionBandMetrics;
  /** Most used zone after a positive reception in the same rotations. */
  preferredPositiveZone: number | null;
}

export interface SetterCustomViewMetrics {
  config: SetterDistributionViewConfig;
  /** One entry per rotation the view keeps (all six unless it chooses some). */
  rotations: SetterCustomViewRotationMetrics[];
  /** Present when the view draws its rotations together. */
  pooled?: SetterCustomViewPooledMetrics;
}

export interface SetterCustomGroupMetrics {
  player: ReportPlayer;
  views: SetterCustomViewMetrics[];
}

export interface AttackingReportMetrics {
  attackers: AttackerReportMetrics[];
  setters: SetterReportMetrics[];
  /** Does the setter go back to the same attacker? Per setter and attacker. */
  setterRepeats?: SetterRepeatMetrics[];
}

export interface SetterRepeatMetrics {
  setter: ReportPlayer;
  attackers: Array<{
    player: ReportPlayer;
    /** Her attack error (=), then the first set of the next rally: how often it went to her again. */
    afterError: { count: number; total: number };
    /** The same after her attack was blocked (/). */
    afterBlocked: { count: number; total: number };
    /** Her usual share of the setter's first sets after reception. */
    usual: { count: number; total: number };
    /** Her attack, then the team's next attack in the same rally set by the setter: how often it was her again. */
    repeated: { count: number; total: number };
  }>;
}

/**
 * The setter's choice after an attacker failed (the first set of the next rally) and within a rally
 * (the team's next attack set by the setter). Only sets of the analysed team's setters count.
 */
export function computeSetterRepeats(matches: readonly ReportMatchInput[]): SetterRepeatMetrics[] {
  type Counter = { count: number; total: number };
  const counter = (): Counter => ({ count: 0, total: 0 });
  const bySetter = new Map<string, { setter: ReportPlayer; attackers: Map<string, { player: ReportPlayer; afterError: Counter; afterBlocked: Counter; usual: Counter; repeated: Counter }> }>();
  const entry = (setter: ReportPlayer, attacker: ReportPlayer) => {
    const group = bySetter.get(setter.key) ?? { setter, attackers: new Map() };
    bySetter.set(setter.key, group);
    const row = group.attackers.get(attacker.key) ?? { player: attacker, afterError: counter(), afterBlocked: counter(), usual: counter(), repeated: counter() };
    group.attackers.set(attacker.key, row);
    return row;
  };
  // Usual share: every first set of each setter, over all matches.
  const usualTotals = new Map<string, number>();
  for (const match of matches) {
    const { playerById, setterIds, setterPlayerIds } = resolveMatchSetters(match);
    const ordered = (touches: readonly BallTouch[]) => [...touches].sort((a, b) => a.sequenceNumber - b.sequenceNumber || a.createdAt - b.createdAt);
    // First set of each side-out of the team, keyed by rally: the setter and the attacker it went to.
    const firstSets = new Map<string, { setter: ReportPlayer; attacker: ReportPlayer }>();
    for (const sequence of extractSideOutSequences(match.rallies, setterPlayerIds)) {
      if (sequence.teamSide !== match.side || !sequence.attack?.playerId || !sequence.setterPlayerId || !setterIds.has(sequence.setterPlayerId)) continue;
      const setter = playerById.get(sequence.setterPlayerId), attacker = playerById.get(sequence.attack.playerId);
      if (!setter || !attacker || setter.key === attacker.key) continue;
      firstSets.set(`${sequence.setNumber}:${sequence.rallyNumber}`, { setter, attacker });
    }
    for (const { setter } of firstSets.values()) usualTotals.set(setter.key, (usualTotals.get(setter.key) ?? 0) + 1);
    for (const { setter, attacker } of firstSets.values()) entry(setter, attacker).usual.count += 1;
    const rallies = [...match.rallies].sort((a, b) => a.setNumber - b.setNumber || a.rallyNumber - b.rallyNumber);
    rallies.forEach((rally, index) => {
      const touches = ordered(rally.touches);
      const attacks = touches.filter((touch) => touch.teamSide === match.side && touch.skill === 'attack' && touch.playerId);
      // A3: each attack and the team's next attack in the same rally, when the setter set it.
      attacks.forEach((attack, i) => {
        const next = attacks[i + 1];
        if (!next) return;
        const set = previousSet(touches, touches.indexOf(next), match.side);
        if (!set?.playerId || !setterIds.has(set.playerId)) return;
        const setter = playerById.get(set.playerId), first = playerById.get(attack.playerId!), second = playerById.get(next.playerId!);
        if (!setter || !first || !second || setter.key === first.key) return;
        const row = entry(setter, first);
        row.repeated.total += 1;
        if (second.key === first.key) row.repeated.count += 1;
      });
      // A2: the rally ended on her error or block; the next rally of the set is a side-out of the team.
      const last = attacks[attacks.length - 1];
      const nextRally = rallies[index + 1];
      if (!last || !nextRally || nextRally.setNumber !== rally.setNumber) return;
      if (last.evaluation !== '=' && last.evaluation !== '/') return;
      if (touches.some((touch) => touch.sequenceNumber > last.sequenceNumber && touch.teamSide === match.side)) return;
      const first = firstSets.get(`${nextRally.setNumber}:${nextRally.rallyNumber}`);
      const attacker = playerById.get(last.playerId!);
      if (!first || !attacker || first.setter.key === attacker.key) return;
      const row = entry(first.setter, attacker);
      const target = last.evaluation === '=' ? row.afterError : row.afterBlocked;
      target.total += 1;
      if (first.attacker.key === attacker.key) target.count += 1;
    });
  }
  for (const group of bySetter.values()) {
    for (const row of group.attackers.values()) row.usual.total = usualTotals.get(group.setter.key) ?? 0;
  }
  return [...bySetter.values()].map((group) => ({
    setter: group.setter,
    attackers: [...group.attackers.values()].sort((a, b) => b.usual.count - a.usual.count || compareReportPlayers(a.player, b.player)),
  }));
}

interface MutableDistribution {
  count: number;
  matches: Set<string>;
}

interface MutablePerformance {
  attacks: number;
  kills: number;
  errors: number;
  matches: Set<string>;
  zones: Map<string, MutableDistribution>;
  directions: Map<string, MutableDistribution>;
  types: Map<string, MutableDistribution>;
  /** Every attack by evaluation symbol: the efficiency rule chosen in Settings reads it. */
  skillStats: SkillStats;
  blockers: Map<string, { attacks: number; kills: number; errors: number; matches: Set<string>; skillStats: SkillStats }>;
}

interface MutableAttacker {
  player: ReportPlayer;
  all: MutablePerformance;
  afterReceive: MutablePerformance;
  afterDig: MutablePerformance;
  afterNegativeReception: MutablePerformance;
  highBall: MutablePerformance;
  lateSet: MutablePerformance;
  clutch: MutablePerformance;
  evaluationBang: MutablePerformance;
  evaluationMinus: MutablePerformance;
  directionsForDrawing: HeatmapEvent[];
  directionsForDrawingMatches: Set<string>;
}

interface MutableSetterPlayer {
  player: ReportPlayer;
  attempts: number;
  kills: number;
  matches: Set<string>;
}

interface MutableSetterZone {
  attempts: number;
  kills: number;
  matches: Set<string>;
  players: Map<string, MutableSetterPlayer>;
}

interface MutableSetterBand {
  attempts: number;
  matches: Set<string>;
  zones: Map<number, MutableSetterZone>;
  sideOutAttempts?: number;
  sideOutWins?: number;
}

interface MutableSetterRotation {
  positive: MutableSetterBand;
  negative: MutableSetterBand;
}

interface MutableSetter {
  player: ReportPlayer;
  rotations: Map<number, MutableSetterRotation>;
}

const createPerformance = (): MutablePerformance => ({
  skillStats: createEmptySkillStats(),
  attacks: 0,
  kills: 0,
  errors: 0,
  matches: new Set(),
  zones: new Map(),
  directions: new Map(),
  types: new Map(),
  blockers: new Map(),
});

function distribution(map: Map<string, MutableDistribution>): AttackDistribution[] {
  return [...map.entries()]
    .map(([value, item]) => ({ value, count: item.count, matches: item.matches.size }))
    .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value));
}

function addDistribution(map: Map<string, MutableDistribution>, value: string | null, matchId: string): void {
  if (!value) return;
  const item = map.get(value) ?? { count: 0, matches: new Set<string>() };
  item.count += 1;
  item.matches.add(matchId);
  map.set(value, item);
}

function isBlockOutAfterAttack(sorted: readonly BallTouch[], attackIndex: number, teamSide: TeamSide): boolean {
  const attack = sorted[attackIndex];
  if (attack.evaluation !== '#') return false;
  for (let index = attackIndex + 1; index < sorted.length; index += 1) {
    const touch = sorted[index];
    if (touch.teamSide === teamSide) continue;
    return touch.skill === 'block' && touch.evaluation === '=';
  }
  return false;
}

function attackType(touch: BallTouch, isBlockOut = false): string | null {
  const explicitType = touch.advancedDetails?.attack?.type;
  if (explicitType === 'block_out' || isBlockOut) return 'block_out';
  if (explicitType) return explicitType;
  const rawCode = (touch.attackType ?? touch.skillTypeCode)?.toUpperCase();
  if (rawCode === 'P') return 'tip';
  return touch.advancedDetails?.attack?.tempo
    ?? touch.attackType
    ?? touch.skillTypeCode
    ?? null;
}

function addAttack(
  performance: MutablePerformance,
  matchId: string,
  touch: BallTouch,
  blockerCount?: number,
  isBlockOut = false,
): void {
  performance.attacks += 1;
  performance.matches.add(matchId);
  updateSkillStats(performance.skillStats, touch);
  if (touch.evaluation === '#') performance.kills += 1;
  if (touch.evaluation === '=' || touch.evaluation === '/') performance.errors += 1;

  const zone = attackZoneNumber(touch);
  if (zone !== null) addDistribution(performance.zones, String(zone), matchId);
  addDistribution(
    performance.directions,
    touch.advancedDetails?.attack?.direction ?? (touch.direction?.end?.zoneId ? String(touch.direction.end.zoneId) : null),
    matchId,
  );
  addDistribution(performance.types, attackType(touch, isBlockOut), matchId);

  if (blockerCount !== undefined && blockerCount >= 1 && blockerCount <= 3) {
    const blocker = performance.blockers.get(String(blockerCount)) ?? {
      attacks: 0,
      kills: 0,
      errors: 0,
      matches: new Set<string>(),
      skillStats: createEmptySkillStats(),
    };
    blocker.attacks += 1;
    blocker.matches.add(matchId);
    updateSkillStats(blocker.skillStats, touch);
    if (touch.evaluation === '#') blocker.kills += 1;
    if (touch.evaluation === '=' || touch.evaluation === '/') blocker.errors += 1;
    performance.blockers.set(String(blockerCount), blocker);
  }
}

function finishPerformance(value: MutablePerformance): AttackPerformance {
  return {
    attacks: value.attacks,
    matches: value.matches.size,
    kill: ratio(value.kills, value.attacks),
    errors: ratio(value.errors, value.attacks),
    efficiency: getActiveIndicators().attackEfficiency(value.skillStats),
    zones: distribution(value.zones),
    directions: distribution(value.directions),
    types: distribution(value.types),
    blockers: [...value.blockers.entries()]
      .map(([blockers, item]) => ({
        blockers: Number(blockers),
        attacks: item.attacks,
        matches: item.matches.size,
        kill: ratio(item.kills, item.attacks),
        errors: ratio(item.errors, item.attacks),
        efficiency: getActiveIndicators().attackEfficiency(item.skillStats),
      }))
      .sort((left, right) => left.blockers - right.blockers),
  };
}

function recordSetterBandChoice(
  band: MutableSetterBand,
  matchId: string,
  attack: BallTouch,
  attacker: ReportPlayer | undefined,
): void {
  band.attempts += 1;
  band.matches.add(matchId);
  const rawZone = attackZoneNumber(attack);
  const zone = rawZone === null ? null : (BACK_ROW_ZONE_MAP[rawZone] ?? rawZone);
  if (zone === null || zone > 6) return;

  const zoneMetrics = band.zones.get(zone) ?? {
    attempts: 0,
    kills: 0,
    matches: new Set<string>(),
    players: new Map<string, MutableSetterPlayer>(),
  };
  zoneMetrics.attempts += 1;
  zoneMetrics.matches.add(matchId);
  if (attack.evaluation === '#') zoneMetrics.kills += 1;
  if (attacker) {
    const playerMetrics = zoneMetrics.players.get(attacker.key) ?? {
      player: attacker,
      attempts: 0,
      kills: 0,
      matches: new Set<string>(),
    };
    playerMetrics.attempts += 1;
    playerMetrics.matches.add(matchId);
    if (attack.evaluation === '#') playerMetrics.kills += 1;
    zoneMetrics.players.set(attacker.key, playerMetrics);
  }
  band.zones.set(zone, zoneMetrics);
}

function addSetterChoice(
  setter: MutableSetter,
  rotation: number,
  matchId: string,
  receptionEvaluation: BallTouch['evaluation'],
  attack: BallTouch,
  attacker: ReportPlayer | undefined,
): void {
  const row = setter.rotations.get(rotation) ?? {
    positive: { attempts: 0, matches: new Set<string>(), zones: new Map<number, MutableSetterZone>() },
    negative: { attempts: 0, matches: new Set<string>(), zones: new Map<number, MutableSetterZone>() },
  };
  const band = receptionEvaluation === '#' || receptionEvaluation === '+' ? row.positive
    : receptionEvaluation === '!' || receptionEvaluation === '-' ? row.negative
      : null;
  if (!band) return;

  recordSetterBandChoice(band, matchId, attack, attacker);
  setter.rotations.set(rotation, row);
}

export function computeAttackingReportMetrics(matches: readonly ReportMatchInput[]): AttackingReportMetrics {
  const attackers = new Map<string, MutableAttacker>();
  const setters = new Map<string, MutableSetter>();

  for (const match of matches) {
    const playerById = new Map<string, ReportPlayer>();
    const rosterSetterIds = new Set<string>();
    const nonSetterIds = new Set<string>();
    for (const entry of match.roster) {
      const player = toReportPlayer(entry);
      playerById.set(entry.id, player);
      if (entry.role === 'setter') rosterSetterIds.add(entry.id);
      if (entry.isLibero || entry.role === 'libero' || entry.role === 'middle_blocker') {
        nonSetterIds.add(entry.id);
      }
    }

    // A setter declared in the file ("*P"/"aP", stored as setter_assigned) is a setter even if the
    // roster lists another role. A merely recorded touch setter is not trusted for this.
    for (const event of match.events) {
      if (event.type === 'setter_assigned' && event.teamSide === match.side) nonSetterIds.delete(event.setterPlayerId);
      if (event.type === 'set_started') {
        const lineup = event.homeLineup.teamSide === match.side ? event.homeLineup : event.awayLineup;
        if (lineup.setterPlayerId) nonSetterIds.delete(lineup.setterPlayerId);
      }
    }
    const lateRallies = scoreBeforeRallies(match.rallies);
    const setterIds = collectSetterPlayerIds(match.events, rosterSetterIds, match.side, nonSetterIds);
    const setterPlayerIds: Record<TeamSide, ReadonlySet<string>> = {
      home: match.side === 'home' ? setterIds : new Set(),
      away: match.side === 'away' ? setterIds : new Set(),
    };
    const nonSetterPlayerIds: Record<TeamSide, ReadonlySet<string>> = {
      home: match.side === 'home' ? nonSetterIds : new Set(),
      away: match.side === 'away' ? nonSetterIds : new Set(),
    };
    const touchContext = buildTouchCourtContext(match.events, setterPlayerIds, nonSetterPlayerIds);
    for (const rally of match.rallies) {
      const sorted = [...rally.touches].sort((left, right) => left.sequenceNumber - right.sequenceNumber || left.createdAt - right.createdAt);
      const contexts = classifyAttackPrecedingContext(rally);
      const drawings = extractHeatmapEvents(sorted).filter((event) => event.skill === 'attack' && event.teamSide === match.side);
      const drawingByTouch = new Map(drawings.map((event) => [event.touchId, event]));
      for (let index = 0; index < sorted.length; index += 1) {
        const touch = sorted[index];
        if (touch.teamSide !== match.side || touch.skill !== 'attack') continue;
        const player = playerById.get(touch.playerId ?? '');
        if (!player) continue;

        const attacker = attackers.get(player.key) ?? {
          player,
          all: createPerformance(),
          afterReceive: createPerformance(),
          afterDig: createPerformance(),
          afterNegativeReception: createPerformance(),
          highBall: createPerformance(),
          lateSet: createPerformance(),
          clutch: createPerformance(),
          evaluationBang: createPerformance(),
          evaluationMinus: createPerformance(),
          directionsForDrawing: [],
          directionsForDrawingMatches: new Set(),
        };
        const context = contexts.get(touch.id);
        const receive = context === 'receive' ? getPreviousTouch(sorted, index, match.side, 'receive') : null;
        const set = previousSet(sorted, index, match.side);
        const blockerCount = touch.numBlockers ?? blockersAfterAttack(sorted, index, match.side);
        const isBlockOut = isBlockOutAfterAttack(sorted, index, match.side);
        const isSetterAttack = touch.playerId ? rosterSetterIds.has(touch.playerId) : false;
        const isNegativeReception = Boolean(receive && (receive.evaluation === '!' || receive.evaluation === '-'));
        const high = isHighBall(set, touch);
        const late = Boolean(lateRallies.get(`${rally.setNumber}:${rally.rallyNumber}`));
        addAttack(attacker.all, match.matchId, touch, blockerCount, isBlockOut);
        // A setter attack is tracked separately as a setter distribution, not as a
        // first-ball attacker in the "after reception" player split.
        if (context === 'receive' && !isSetterAttack) {
          addAttack(attacker.afterReceive, match.matchId, touch, blockerCount, isBlockOut);
        }
        if (context === 'dig') addAttack(attacker.afterDig, match.matchId, touch, blockerCount, isBlockOut);
        if (isNegativeReception) {
          addAttack(attacker.afterNegativeReception, match.matchId, touch, blockerCount, isBlockOut);
        }
        if (high) addAttack(attacker.highBall, match.matchId, touch, blockerCount, isBlockOut);
        if (late) addAttack(attacker.lateSet, match.matchId, touch, blockerCount, isBlockOut);
        if (isNegativeReception || high || late) {
          addAttack(attacker.clutch, match.matchId, touch, blockerCount, isBlockOut);
        }
        if (touch.evaluation === '!') addAttack(attacker.evaluationBang, match.matchId, touch, blockerCount, isBlockOut);
        if (touch.evaluation === '-') addAttack(attacker.evaluationMinus, match.matchId, touch, blockerCount, isBlockOut);
        const drawing = drawingByTouch.get(touch.id);
        if (drawing) {
          attacker.directionsForDrawing.push(drawing);
          attacker.directionsForDrawingMatches.add(match.matchId);
        }
        attackers.set(player.key, attacker);
      }
    }

    for (const sequence of extractSideOutSequences(match.rallies, setterPlayerIds)) {
      if (sequence.teamSide !== match.side || !sequence.attack) continue;
      const receiveContext = touchContext.get(sequence.receive.id);
      const rotation = sequence.setterPosition ?? receiveContext?.rotation ?? null;
      if (rotation === null || rotation < 1 || rotation > 6) continue;
      const canBeSetter = (playerId: string | null | undefined): playerId is string => Boolean(
        playerId && playerById.has(playerId) && !nonSetterIds.has(playerId),
      );
      const recordedSetterPlayerId = match.side === 'home'
        ? sequence.receive.homeSetterPlayerId
        : sequence.receive.awaySetterPlayerId;
      const slotSetterPlayerId = receiveContext?.lineup?.[rotation - 1];
      const onCourtSetterPlayerId = receiveContext?.lineup?.find(
        (playerId) => canBeSetter(playerId) && setterIds.has(playerId),
      );
      const setterPlayerId = (canBeSetter(recordedSetterPlayerId) ? recordedSetterPlayerId : null)
        ?? (canBeSetter(slotSetterPlayerId) ? slotSetterPlayerId : null)
        ?? (canBeSetter(receiveContext?.setterPlayerId) ? receiveContext?.setterPlayerId : null)
        ?? (sequence.set?.evaluation !== '!' && canBeSetter(sequence.set?.playerId) ? sequence.set.playerId : null)
        ?? onCourtSetterPlayerId
        ?? null;
      if (!setterPlayerId) continue;
      if (!['#', '+', '!', '-'].includes(sequence.receive.evaluation ?? '')) continue;
      const setterPlayer = playerById.get(setterPlayerId);
      if (!setterPlayer) continue;
      const setter = setters.get(setterPlayer.key) ?? {
        player: setterPlayer,
        rotations: new Map<number, MutableSetterRotation>(),
      };
      addSetterChoice(
        setter,
        rotation,
        match.matchId,
        sequence.receive.evaluation,
        sequence.attack,
        playerById.get(sequence.attack.playerId ?? ''),
      );
      setters.set(setterPlayer.key, setter);
    }
  }

  const sortedSetters = [...setters.values()]
    .map((setter) => ({
      player: setter.player,
      courtExposure: [...setter.rotations.values()].reduce(
        (sum, row) => sum + row.positive.attempts + row.negative.attempts,
        0,
      ),
      rotations: [...setter.rotations.entries()]
        .map(([rotation, row]) => {
          const finishBand = (band: MutableSetterBand): SetterReceptionBandMetrics => {
            const zones = [...band.zones.entries()]
              .map(([zone, zoneMetrics]) => ({
                zone,
                attempts: zoneMetrics.attempts,
                kills: zoneMetrics.kills,
                matches: zoneMetrics.matches.size,
                players: [...zoneMetrics.players.values()]
                  .map((player) => ({
                    player: player.player,
                    attempts: player.attempts,
                    kills: player.kills,
                    matches: player.matches.size,
                  }))
                  .sort((left, right) => compareReportPlayers(left.player, right.player)),
              }))
              .sort((left, right) => left.zone - right.zone);
            const top = [...zones].sort((left, right) => right.attempts - left.attempts || left.zone - right.zone)[0];
            return {
              attempts: band.attempts,
              matches: band.matches.size,
              topZone: top?.zone ?? null,
              predictability: ratio(top?.attempts ?? 0, band.attempts),
              zones,
            };
          };
          const positive = finishBand(row.positive);
          const preferredPositiveZone = positive.topZone ?? null;
          return {
            rotation,
            preferredPositiveZone,
            positive,
            negative: finishBand(row.negative),
          };
        })
        .sort((left, right) => left.rotation - right.rotation),
    }))
    .sort((left, right) => {
      if (right.courtExposure !== left.courtExposure) return right.courtExposure - left.courtExposure;
      return compareReportPlayers(left.player, right.player);
    });

  return {
    attackers: [...attackers.values()]
      .map((attacker) => ({
        player: attacker.player,
        all: finishPerformance(attacker.all),
        afterReceive: finishPerformance(attacker.afterReceive),
        afterDig: finishPerformance(attacker.afterDig),
        afterNegativeReception: finishPerformance(attacker.afterNegativeReception),
        highBall: finishPerformance(attacker.highBall),
        lateSet: finishPerformance(attacker.lateSet),
        clutch: finishPerformance(attacker.clutch),
        evaluationBang: finishPerformance(attacker.evaluationBang),
        evaluationMinus: finishPerformance(attacker.evaluationMinus),
        directionsForDrawing: attacker.directionsForDrawing,
        directionsForDrawingMatches: attacker.directionsForDrawingMatches.size,
      }))
      .sort((left, right) => right.all.attacks - left.all.attacks),
    setters: sortedSetters,
    setterRepeats: computeSetterRepeats(matches),
  };
}

function finishSetterBand(band: MutableSetterBand): SetterReceptionBandMetrics {
  const zones = [...band.zones.entries()]
    .map(([zone, zoneMetrics]) => ({
      zone,
      attempts: zoneMetrics.attempts,
      kills: zoneMetrics.kills,
      matches: zoneMetrics.matches.size,
      players: [...zoneMetrics.players.values()]
        .map((player) => ({
          player: player.player,
          attempts: player.attempts,
          kills: player.kills,
          matches: player.matches.size,
        }))
        .sort((left, right) => compareReportPlayers(left.player, right.player)),
    }))
    .sort((left, right) => left.zone - right.zone);
  const top = [...zones].sort((left, right) => right.attempts - left.attempts || left.zone - right.zone)[0];
  return {
    attempts: band.attempts,
    matches: band.matches.size,
    topZone: top?.zone ?? null,
    predictability: ratio(top?.attempts ?? 0, band.attempts),
    ...((band.sideOutAttempts ?? 0) > 0
      ? { sideOut: ratio(band.sideOutWins ?? 0, band.sideOutAttempts ?? 0) }
      : {}),
    zones,
  };
}

function resolveMatchSetters(match: ReportMatchInput) {
  const playerById = new Map<string, ReportPlayer>();
  const rosterSetterIds = new Set<string>();
  const nonSetterIds = new Set<string>();
  for (const entry of match.roster) {
    const player = toReportPlayer(entry);
    playerById.set(entry.id, player);
    if (entry.role === 'setter') rosterSetterIds.add(entry.id);
    if (entry.isLibero || entry.role === 'libero' || entry.role === 'middle_blocker') {
      nonSetterIds.add(entry.id);
    }
  }
  for (const event of match.events) {
    if (event.type === 'setter_assigned' && event.teamSide === match.side) nonSetterIds.delete(event.setterPlayerId);
    if (event.type === 'set_started') {
      const lineup = event.homeLineup.teamSide === match.side ? event.homeLineup : event.awayLineup;
      if (lineup.setterPlayerId) nonSetterIds.delete(lineup.setterPlayerId);
    }
  }
  const setterIds = collectSetterPlayerIds(match.events, rosterSetterIds, match.side, nonSetterIds);
  const setterPlayerIds: Record<TeamSide, ReadonlySet<string>> = {
    home: match.side === 'home' ? setterIds : new Set(),
    away: match.side === 'away' ? setterIds : new Set(),
  };
  return { playerById, nonSetterIds, setterIds, setterPlayerIds };
}

const normalizeSetterCall = (code: string | null | undefined): string | undefined => code?.trim().toUpperCase() || undefined;

/** The setter calls ('K1', 'KC', ...) the opponent's sets were called with after a reception, sorted. */
export function collectSetterCallCodes(inputs: readonly ReportMatchInput[]): string[] {
  const codes = new Set<string>();
  for (const match of inputs) {
    const { setterPlayerIds } = resolveMatchSetters(match);
    for (const sequence of extractSideOutSequences(match.rallies, setterPlayerIds)) {
      if (sequence.teamSide !== match.side || !['#', '+', '!', '-'].includes(sequence.receive.evaluation ?? '')) continue;
      const code = normalizeSetterCall(sequence.callCode);
      if (code) codes.add(code);
    }
  }
  return [...codes].sort((a, b) => a.localeCompare(b));
}

export function matchesSetterDistributionFilter(
  sequence: {
    serve?: BallTouch;
    receive: BallTouch;
    receiverKey?: string;
    callCode?: string | null;
    /** Set type: the ball type letter of the attack that follows the set (null without an attack). */
    attackBallType?: string | null;
  },
  filter: SetterDistributionViewConfig,
): boolean {
  const evalCode = sequence.receive.evaluation ?? '';
  if (!['#', '+', '!', '-'].includes(evalCode)) return false;
  if (filter.receptionEvaluations && filter.receptionEvaluations.length > 0) {
    if (!filter.receptionEvaluations.includes(evalCode as SetterDistributionReceptionEval)) return false;
  } else {
    if (filter.receptionBand === 'positive' && evalCode !== '#' && evalCode !== '+') return false;
    if (filter.receptionBand === 'negative' && evalCode !== '!' && evalCode !== '-') return false;
  }

  if (filter.serveTypes && filter.serveTypes.length > 0) {
    if (!sequence.serve) return false;
    const rawType = serveTypeValue(sequence.serve, sequence.receive);
    const normalizedType: SetterDistributionServeType =
      rawType === 'jump_spin' || rawType === 'jump_float' || rawType === 'float'
        ? rawType
        : 'other';
    if (!filter.serveTypes.includes(normalizedType)) return false;
  }

  if (filter.serveStartZones && filter.serveStartZones.length > 0) {
    const startZone = sequence.serve ? serveStartZone(sequence.serve) : null;
    if (!startZone || !filter.serveStartZones.includes(startZone)) return false;
  }

  if (filter.receptionZones && filter.receptionZones.length > 0) {
    const recZone = serveTargetZone(sequence.serve ?? sequence.receive, sequence.receive);
    if (!recZone || !filter.receptionZones.includes(recZone)) return false;
  }

  if (filter.receiverKeys && filter.receiverKeys.length > 0) {
    if (!sequence.receiverKey || !filter.receiverKeys.includes(sequence.receiverKey)) return false;
  }

  if (filter.setterCalls && filter.setterCalls.length > 0) {
    const call = normalizeSetterCall(sequence.callCode);
    if (!call || !filter.setterCalls.some((code) => normalizeSetterCall(code) === call)) return false;
  }

  // Set type: the type of the attack that follows the set. A set without an attack has none.
  if (filter.attackBallTypes && filter.attackBallTypes.length > 0) {
    const type = normalizeSetterCall(sequence.attackBallType);
    if (!type || !filter.attackBallTypes.some((code) => normalizeSetterCall(code) === type)) return false;
  }

  return true;
}

export function computeSetterDistributionViews(
  inputs: readonly ReportMatchInput[],
  views: readonly SetterDistributionViewConfig[],
  baseSetters: readonly SetterReportMetrics[],
): SetterCustomGroupMetrics[] {
  if (views.length === 0) return [];
  const createBand = (): MutableSetterBand => ({
    attempts: 0,
    matches: new Set<string>(),
    zones: new Map<number, MutableSetterZone>(),
    sideOutAttempts: 0,
    sideOutWins: 0,
  });

  // The rotations each view counts, and whether it sums them in one court.
  const plans = views.map((view) => ({
    view,
    rotations: new Set(countedSetterRotations(view)),
    pooled: view.rotationsTogether === true,
  }));

  const bySetter = new Map<string, {
    player: ReportPlayer;
    views: Map<string, Map<number, MutableSetterBand>>;
    /** Views drawn together: every counted rotation in one band, with the positive receptions of the same rotations. */
    pooled: Map<string, { band: MutableSetterBand; positive: MutableSetterBand }>;
  }>();

  for (const match of inputs) {
    const { playerById, nonSetterIds, setterIds, setterPlayerIds } = resolveMatchSetters(match);
    const touchContext = buildTouchCourtContext(match.events, setterPlayerIds);
    const serveByRally = new Map<string, BallTouch>();
    const wonByRally = new Map<string, boolean>();
    for (const rally of match.rallies) {
      const key = `${rally.setNumber}:${rally.rallyNumber}`;
      const serve = rally.touches.find((t) => t.skill === 'serve');
      if (serve) serveByRally.set(key, serve);
      wonByRally.set(key, rally.pointWinner === match.side);
    }

    for (const sequence of extractSideOutSequences(match.rallies, setterPlayerIds)) {
      if (sequence.teamSide !== match.side) continue;
      const receiveContext = touchContext.get(sequence.receive.id);
      const rotation = sequence.setterPosition ?? receiveContext?.rotation ?? null;
      if (rotation === null || rotation < 1 || rotation > 6) continue;
      const canBeSetter = (playerId: string | null | undefined): playerId is string => Boolean(
        playerId && playerById.has(playerId) && !nonSetterIds.has(playerId),
      );
      const recordedSetterPlayerId = match.side === 'home'
        ? sequence.receive.homeSetterPlayerId
        : sequence.receive.awaySetterPlayerId;
      const slotSetterPlayerId = receiveContext?.lineup?.[rotation - 1];
      const onCourtSetterPlayerId = receiveContext?.lineup?.find(
        (playerId) => canBeSetter(playerId) && setterIds.has(playerId),
      );
      const setterPlayerId = (canBeSetter(recordedSetterPlayerId) ? recordedSetterPlayerId : null)
        ?? (canBeSetter(slotSetterPlayerId) ? slotSetterPlayerId : null)
        ?? (canBeSetter(receiveContext?.setterPlayerId) ? receiveContext?.setterPlayerId : null)
        ?? (sequence.set?.evaluation !== '!' && canBeSetter(sequence.set?.playerId) ? sequence.set.playerId : null)
        ?? onCourtSetterPlayerId
        ?? null;
      if (!setterPlayerId) continue;
      const setterPlayer = playerById.get(setterPlayerId);
      if (!setterPlayer) continue;

      let entry = bySetter.get(setterPlayer.key);
      if (!entry) {
        entry = { player: setterPlayer, views: new Map(), pooled: new Map() };
        bySetter.set(setterPlayer.key, entry);
      }

      const rallyKey = `${sequence.setNumber}:${sequence.rallyNumber}`;
      const serve = serveByRally.get(rallyKey);
      const won = wonByRally.get(rallyKey) === true;
      const receiverKey = sequence.receive.playerId ? playerById.get(sequence.receive.playerId)?.key : undefined;
      const attacker = sequence.attack ? playerById.get(sequence.attack.playerId ?? '') : undefined;
      const positiveReception = sequence.receive.evaluation === '#' || sequence.receive.evaluation === '+';
      for (const { view, rotations, pooled } of plans) {
        if (!rotations.has(rotation)) continue;
        let pool = pooled ? entry.pooled.get(view.id) : undefined;
        if (pooled && !pool) {
          pool = { band: createBand(), positive: createBand() };
          entry.pooled.set(view.id, pool);
        }
        // The colours of a summed court: every set after a positive reception in its rotations,
        // whatever else the view filters (the same rule as the courts of one rotation).
        if (pool && positiveReception && sequence.attack) {
          recordSetterBandChoice(pool.positive, match.matchId, sequence.attack, attacker);
        }
        if (!matchesSetterDistributionFilter({
          serve,
          receive: sequence.receive,
          receiverKey,
          callCode: sequence.callCode,
          attackBallType: sequence.attackBallType,
        }, view)) continue;
        if (pool) {
          pool.band.sideOutAttempts = (pool.band.sideOutAttempts ?? 0) + 1;
          if (won) pool.band.sideOutWins = (pool.band.sideOutWins ?? 0) + 1;
          pool.band.matches.add(match.matchId);
          if (sequence.attack) recordSetterBandChoice(pool.band, match.matchId, sequence.attack, attacker);
        }
        let rotMap = entry.views.get(view.id);
        if (!rotMap) {
          rotMap = new Map();
          entry.views.set(view.id, rotMap);
        }
        let band = rotMap.get(rotation);
        if (!band) {
          band = createBand();
          rotMap.set(rotation, band);
        }
        band.sideOutAttempts = (band.sideOutAttempts ?? 0) + 1;
        if (won) band.sideOutWins = (band.sideOutWins ?? 0) + 1;
        band.matches.add(match.matchId);
        if (sequence.attack) {
          recordSetterBandChoice(band, match.matchId, sequence.attack, attacker);
        }
      }
    }
  }

  return baseSetters.map((base) => {
    const entry = bySetter.get(base.player.key);
    const preferredByRotation = new Map(base.rotations.map((r) => [r.rotation, r.preferredPositiveZone]));
    return {
      player: base.player,
      views: plans.map(({ view: config, rotations: counted, pooled }) => {
        const rotMap = entry?.views.get(config.id);
        const rotations: SetterCustomViewRotationMetrics[] = base.rotations.filter((baseRot) => counted.has(baseRot.rotation)).map((baseRot) => {
          const mutable = rotMap?.get(baseRot.rotation);
          const band = mutable ? finishSetterBand(mutable) : finishSetterBand(createBand());
          return {
            rotation: baseRot.rotation,
            preferredPositiveZone: preferredByRotation.get(baseRot.rotation) ?? null,
            band,
          };
        });
        if (!pooled) return { config, rotations };
        const pool = entry?.pooled.get(config.id);
        const positive = finishSetterBand(pool?.positive ?? createBand());
        return {
          config,
          rotations,
          pooled: {
            rotations: countedSetterRotations(config),
            band: finishSetterBand(pool?.band ?? createBand()),
            positive,
            preferredPositiveZone: positive.topZone ?? null,
          },
        };
      }),
    };
  });
}

export interface AttackerDirectionSampleContext {
  touch: BallTouch;
  precedingContext: 'receive' | 'dig' | 'freeball' | 'other' | undefined;
  receiveEvaluation?: BallTouch['evaluation'];
  isHighBall: boolean;
  isLateSet: boolean;
  rotation: number | null;
  attackZone: string | null;
  blockerCount?: number;
  attackSubtype?: AttackSubtype;
  /** Base: the setter call of the set just before the attack. */
  setterCall?: string;
  /** The attack's own combination code (never a K code). */
  combinationCode?: string;
  /** Set type: the attack's ball type letter. */
  attackBallType?: string;
}

export interface AttackerCustomViewPlayerMetrics {
  player: ReportPlayer;
  directionsForDrawing: HeatmapEvent[];
  directionsForDrawingMatches: number;
  attacks: number;
  matches: number;
  kills: number;
  errors: number;
  efficiency: number | null;
}

export interface AttackerCustomViewMetrics {
  config: AttackerDirectionViewConfig;
  attackers: AttackerCustomViewPlayerMetrics[];
}

export function matchesAttackerDirectionFilter(
  sample: AttackerDirectionSampleContext,
  filter: AttackerDirectionViewConfig,
): boolean {
  if (filter.phases && filter.phases.length > 0) {
    const phaseMatch = filter.phases.some((phase) => {
      if (phase === 'after_receive') return sample.precedingContext === 'receive';
      if (phase === 'after_dig') return sample.precedingContext === 'dig';
      if (phase === 'high_ball') return sample.isHighBall;
      if (phase === 'late_set') return sample.isLateSet;
      return false;
    });
    if (!phaseMatch) return false;
  }

  if (filter.receptionEvaluations && filter.receptionEvaluations.length > 0) {
    const evalCode = sample.receiveEvaluation ?? '';
    if (!filter.receptionEvaluations.includes(evalCode as SetterDistributionReceptionEval)) return false;
  }

  if (filter.rotations && filter.rotations.length > 0) {
    if (sample.rotation === null || !filter.rotations.includes(sample.rotation)) return false;
  }

  if (filter.attackZones && filter.attackZones.length > 0) {
    if (!sample.attackZone || !filter.attackZones.includes(sample.attackZone)) return false;
  }

  if (filter.evaluations && filter.evaluations.length > 0) {
    const evalCode = sample.touch.evaluation ?? '';
    if (!filter.evaluations.includes(evalCode as AttackerDirectionEvaluation)) return false;
  }

  if (filter.blockers && filter.blockers.length > 0) {
    if (sample.blockerCount === undefined || !filter.blockers.includes(sample.blockerCount)) return false;
  }

  if (filter.attackSubtypes && filter.attackSubtypes.length > 0) {
    if (!sample.attackSubtype || !filter.attackSubtypes.includes(sample.attackSubtype)) return false;
  }

  // Base, combination and set type: each chosen list must hold (AND), compared ignoring case.
  // The view is read through the converter, so K codes saved among the combinations count as Base.
  const codes = normalizeAttackerDirectionView(filter);
  return matchesAttackCodes(
    {
      setterCall: sample.setterCall ?? null,
      combinationCode: sample.combinationCode ?? null,
      ballType: sample.attackBallType ?? null,
    },
    { setterCalls: codes.setterCalls, combinationCodes: codes.combinationCodes, attackBallTypes: codes.attackBallTypes },
  );
}

/**
 * The Base (setter call of the set before the attack) and Combination codes of the opponent's
 * attacks across the selected matches, for the attacker view filters.
 */
export function collectAttackerViewCodeOptions(inputs: readonly ReportMatchInput[]): AttackCodeOptions {
  const setterCalls = new Set<string>();
  const combinationCodes = new Set<string>();
  for (const match of inputs) {
    const options = collectAttackCodeOptions(match.rallies, (touch) => touch.teamSide === match.side && touch.skill === 'attack');
    options.setterCalls.forEach((code) => setterCalls.add(code));
    options.combinationCodes.forEach((code) => combinationCodes.add(code));
  }
  return { setterCalls: sortAttackCodes(setterCalls), combinationCodes: sortAttackCodes(combinationCodes) };
}

export function computeAttackerDirectionViews(
  inputs: readonly ReportMatchInput[],
  inputViews: readonly AttackerDirectionViewConfig[],
  baseAttackers: readonly AttackerReportMetrics[],
): AttackerCustomViewMetrics[] {
  if (inputViews.length === 0) return [];
  // Older reports may hold K codes among the combinations: read them as Base.
  const views = inputViews.map(normalizeAttackerDirectionView);

  interface MutableFilteredAttacker {
    directionsForDrawing: HeatmapEvent[];
    directionsForDrawingMatches: Set<string>;
    attacks: number;
    kills: number;
    errors: number;
    matches: Set<string>;
    skillStats: SkillStats;
  }

  const createBucket = (): MutableFilteredAttacker => ({
    directionsForDrawing: [],
    directionsForDrawingMatches: new Set<string>(),
    attacks: 0,
    kills: 0,
    errors: 0,
    matches: new Set<string>(),
    skillStats: createEmptySkillStats(),
  });

  const bucketsByView = new Map<string, Map<string, MutableFilteredAttacker>>();
  for (const view of views) {
    bucketsByView.set(view.id, new Map());
  }

  for (const match of inputs) {
    const playerById = new Map<string, ReportPlayer>();
    const rosterSetterIds = new Set<string>();
    const nonSetterIds = new Set<string>();
    for (const entry of match.roster) {
      playerById.set(entry.id, toReportPlayer(entry));
      if (entry.role === 'setter') rosterSetterIds.add(entry.id);
      if (entry.isLibero || entry.role === 'libero' || entry.role === 'middle_blocker') {
        nonSetterIds.add(entry.id);
      }
    }
    for (const event of match.events) {
      if (event.type === 'setter_assigned' && event.teamSide === match.side) nonSetterIds.delete(event.setterPlayerId);
      if (event.type === 'set_started') {
        const lineup = event.homeLineup.teamSide === match.side ? event.homeLineup : event.awayLineup;
        if (lineup.setterPlayerId) nonSetterIds.delete(lineup.setterPlayerId);
      }
    }
    const lateRallies = scoreBeforeRallies(match.rallies);
    const setterIds = collectSetterPlayerIds(match.events, rosterSetterIds, match.side, nonSetterIds);
    const setterPlayerIds: Record<TeamSide, ReadonlySet<string>> = {
      home: match.side === 'home' ? setterIds : new Set(),
      away: match.side === 'away' ? setterIds : new Set(),
    };
    const nonSetterPlayerIds: Record<TeamSide, ReadonlySet<string>> = {
      home: match.side === 'home' ? nonSetterIds : new Set(),
      away: match.side === 'away' ? nonSetterIds : new Set(),
    };
    const touchContext = buildTouchCourtContext(match.events, setterPlayerIds, nonSetterPlayerIds);

    for (const rally of match.rallies) {
      const sorted = [...rally.touches].sort((left, right) => left.sequenceNumber - right.sequenceNumber || left.createdAt - right.createdAt);
      const contexts = classifyAttackPrecedingContext(rally);
      const drawings = extractHeatmapEvents(sorted).filter((event) => event.skill === 'attack' && event.teamSide === match.side);
      const drawingByTouch = new Map(drawings.map((event) => [event.touchId, event]));

      for (let index = 0; index < sorted.length; index += 1) {
        const touch = sorted[index];
        if (touch.teamSide !== match.side || touch.skill !== 'attack') continue;
        const player = playerById.get(touch.playerId ?? '');
        if (!player) continue;

        const precedingContext = contexts.get(touch.id);
        const receive = precedingContext === 'receive' ? getPreviousTouch(sorted, index, match.side, 'receive') : null;
        const set = previousSet(sorted, index, match.side);
        const rawZone = attackZoneNumber(touch);
        const normalizedZone = rawZone === null ? null : String(BACK_ROW_ZONE_MAP[rawZone] ?? rawZone);
        const ctx = touchContext.get(touch.id);
        const recordedRotation = match.side === 'home' ? touch.homeSetterPosition : touch.awaySetterPosition;
        const rotation = (recordedRotation && recordedRotation >= 1 && recordedRotation <= 6)
          ? recordedRotation
          : (ctx?.rotation ?? null);
        const blockerCount = touch.numBlockers ?? blockersAfterAttack(sorted, index, match.side);
        const codes = resolveTouchAttackCodes(sorted, index);

        const sample: AttackerDirectionSampleContext = {
          touch,
          precedingContext,
          receiveEvaluation: receive?.evaluation,
          isHighBall: isHighBall(set, touch),
          isLateSet: Boolean(lateRallies.get(`${rally.setNumber}:${rally.rallyNumber}`)),
          rotation,
          attackZone: normalizedZone,
          blockerCount,
          attackSubtype: getAttackSubtypeOrDefault(touch),
          setterCall: codes.setterCall ?? undefined,
          combinationCode: codes.combinationCode ?? undefined,
          attackBallType: codes.ballType ?? undefined,
        };
        const drawing = drawingByTouch.get(touch.id);

        for (const view of views) {
          if (!matchesAttackerDirectionFilter(sample, view)) continue;
          const byPlayer = bucketsByView.get(view.id)!;
          const bucket = byPlayer.get(player.key) ?? createBucket();
          bucket.attacks += 1;
          bucket.matches.add(match.matchId);
          updateSkillStats(bucket.skillStats, touch);
          if (touch.evaluation === '#') bucket.kills += 1;
          if (touch.evaluation === '=' || touch.evaluation === '/') bucket.errors += 1;
          if (drawing) {
            bucket.directionsForDrawing.push(drawing);
            bucket.directionsForDrawingMatches.add(match.matchId);
          }
          byPlayer.set(player.key, bucket);
        }
      }
    }
  }

  return views.map((config) => {
    const byPlayer = bucketsByView.get(config.id)!;
    const attackers: AttackerCustomViewPlayerMetrics[] = baseAttackers.map((base) => {
      const bucket = byPlayer.get(base.player.key);
      if (!bucket) {
        return {
          player: base.player,
          directionsForDrawing: [],
          directionsForDrawingMatches: 0,
          attacks: 0,
          matches: 0,
          kills: 0,
          errors: 0,
          efficiency: null,
        };
      }
      return {
        player: base.player,
        directionsForDrawing: bucket.directionsForDrawing,
        directionsForDrawingMatches: bucket.directionsForDrawingMatches.size,
        attacks: bucket.attacks,
        matches: bucket.matches.size,
        kills: bucket.kills,
        errors: bucket.errors,
        efficiency: getActiveIndicators().attackEfficiency(bucket.skillStats),
      };
    });
    return { config, attackers };
  });
}
