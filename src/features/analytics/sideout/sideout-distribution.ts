import type { SkillEvaluation, TeamSide } from '@src/domain/common/enums';
import { matchesChoice } from '../../../lib/utils/choice-list';
import type { BallTouch } from '@src/domain/touch/types';
import type { MatchStats, RallyStats } from '@src/features/scouting/model/match-stats';
// Value imports must be relative (ts-node/esm cannot resolve @src/ at runtime)
import { getZoneCode } from '../../scouting/model/datavolley-code';
import { ATTACK_BALL_TYPES, isAttackBallType } from '../../../domain/match/code-tables';
import type { AttackBallType } from '../../../domain/match/code-tables';
import { resolveAttackBallType, setterCallOf } from '../attack-context/attack-codes';
import type { SetterDistributionServeType } from '../../../domain/opponent-report/types';
import {
  SERVE_START_ZONES,
  SERVE_TARGET_ZONES,
  SERVE_TYPE_GROUPS,
  receptionZone,
  serveStartZone,
  serveTypeGroup,
} from '../serve-attributes';

export const SIDEOUT_EVALUATIONS: SkillEvaluation[] = ['#', '+', '!', '-', '/', '='];

export const SIDEOUT_SERVE_BALL_TYPES = ['H', 'M', 'Q'] as const;
export type SideOutServeBallType = (typeof SIDEOUT_SERVE_BALL_TYPES)[number];

/** The attack ball type letters, the same list as every other attack filter. */
export const SIDEOUT_ATTACK_BALL_TYPES = ATTACK_BALL_TYPES;
export type SideOutAttackBallType = AttackBallType;

export const SIDEOUT_SETTER_POSITIONS = [1, 2, 3, 4, 5, 6] as const;

/**
 * Distribution targets correspond to the DataVolley half-court zone grid.
 * Near-net row (quick attacks): zone7 (left), zone8 (center), zone9 (right).
 * Front row (between net and 3 m line): zone4 (left/outside), zone3 (center), zone2 (right/back).
 * Back row (behind 3 m line): zone5 (left), zone6 (center/pipe), zone1 (right).
 */
export type SideOutDistributionTarget =
  | 'zone7'   // near-net left (quick / "fast" from 4)
  | 'zone8'   // near-net center (1m / behind setter)
  | 'zone9'   // near-net right (quick from 2)
  | 'zone4'   // front left (outside / "punta")
  | 'zone3'   // front center (middle)
  | 'zone2'   // front right (right side / "quarta")
  | 'zone5'   // back left
  | 'zone6'   // back center (pipe)
  | 'zone1'   // back right
  | 'setter'  // second-touch attack by the setter (no set touch)
  | 'unknown';

export const SIDEOUT_DISTRIBUTION_TARGETS: SideOutDistributionTarget[] = [
  'zone7',
  'zone8',
  'zone9',
  'zone4',
  'zone3',
  'zone2',
  'zone5',
  'zone6',
  'zone1',
  'setter',
  'unknown',
];

export const SIDEOUT_TARGET_TRANSLATION_KEYS = {
  zone7: 'sideOutTargetZone7',
  zone8: 'sideOutTargetZone8',
  zone9: 'sideOutTargetZone9',
  zone4: 'sideOutTargetZone4',
  zone3: 'sideOutTargetZone3',
  zone2: 'sideOutTargetZone2',
  zone5: 'sideOutTargetZone5',
  zone6: 'sideOutTargetZone6',
  zone1: 'sideOutTargetZone1',
  setter: 'sideOutTargetSetter',
  unknown: 'sideOutTargetUnknown',
} as const satisfies Record<SideOutDistributionTarget, string>;

export function isSideOutDistributionTarget(value: string): value is SideOutDistributionTarget {
  return (SIDEOUT_DISTRIBUTION_TARGETS as readonly string[]).includes(value);
}

/** One reception-phase possession: serve → reception → set → attack. */
export interface SideOutSequence {
  setNumber: number;
  rallyNumber: number;
  teamSide: TeamSide;
  /** The serve this reception answers (missing when the rally has none recorded). */
  serve?: BallTouch | null;
  receive: BallTouch;
  set: BallTouch | null;
  attack: BallTouch | null;
  /** Serve ball height (H/M/Q) taken from the reception, falling back to the serve. */
  serveBallType: SideOutServeBallType | null;
  /** Court position (1-6) of the receiving team's setter at reception time. */
  setterPosition: number | null;
  /** Player who distributed: the setter of the set touch, or the second-touch attacker. */
  setterPlayerId: string | null;
  /** Attack ball type/height (H/M/Q/T/U/N/O) of the attack after reception. */
  attackBallType: SideOutAttackBallType | null;
  target: SideOutDistributionTarget;
  /**
   * Setter call / middle-blocker base code (DataVolley "chiamata" / "base", e.g. K1, K7, K2):
   * taken from the set's `setterCallCode` (or legacy `K…` codes stored on the attack).
   * Attack combinations (e.g. X5, V6, C1) describe the resulting set/attack, not the base,
   * and must not be used here because each attack combination maps to a single zone (100%).
   */
  callCode: string | null;
  rallyWon: boolean | null;
}

export interface SideOutStudyFilters {
  team: TeamSide;
  /** The sets studied; empty = every set. */
  setNumbers: number[];
  setterPosition: 'all' | number;
  /** The setters studied (empty or 'all' = every setter; older versions saved one id). */
  setterPlayerId: string | string[];
  receptionEvaluations: SkillEvaluation[];
  attackEvaluations: SkillEvaluation[];
  attackBallTypes: SideOutAttackBallType[];
  /** DataVolley serve start zones kept (all five = no filter). */
  serveStartZones: string[];
  /** Serve types kept: jump spin, jump float, float, other (all four = no filter). */
  serveTypes: SetterDistributionServeType[];
  /** Zones the serve went to / was received in, i.e. the serve direction (all nine = no filter). */
  receptionZones: string[];
  /** The players who received (empty or 'all' = everyone; older versions saved one id). */
  receiverPlayerId: string | string[];
}

export function createDefaultSideOutStudyFilters(team: TeamSide = 'home'): SideOutStudyFilters {
  return {
    team,
    setNumbers: [],
    setterPosition: 'all',
    setterPlayerId: 'all',
    receptionEvaluations: [...SIDEOUT_EVALUATIONS],
    attackEvaluations: [...SIDEOUT_EVALUATIONS],
    attackBallTypes: [...SIDEOUT_ATTACK_BALL_TYPES],
    serveStartZones: [...SERVE_START_ZONES],
    serveTypes: [...SERVE_TYPE_GROUPS],
    receptionZones: [...SERVE_TARGET_ZONES],
    receiverPlayerId: 'all',
  };
}

export interface SideOutDistributionBucket {
  target: SideOutDistributionTarget;
  /** Sequences routed to this target among those matching the reception filters. */
  total: number;
  /** Subset of `total` whose attack also matches the attack-outcome filter. */
  matching: number;
  /** total / totalSets - share of the whole filtered distribution (unaffected by attack filter). */
  pctOfSets: number | null;
  /** matching / total - efficacy on this target given the attack filter. Null when total === 0. */
  successRate: number | null;
}

export interface SideOutDistributionResult {
  /** Denominator: sets (or setter second-touch attacks) after the reception filters. */
  totalSets: number;
  /** Receptions matching the filters that never produced a set or attack. */
  receptionsWithoutSet: number;
  buckets: Record<SideOutDistributionTarget, SideOutDistributionBucket>;
}

function isSideOutServeBallType(code: string | undefined): code is SideOutServeBallType {
  return code === 'H' || code === 'M' || code === 'Q';
}

export function attackZoneNumber(attack: BallTouch): number | null {
  const code = attack.startZoneCode ?? getZoneCode(attack.originZone ?? attack.direction?.start);
  const zone = Number.parseInt(code.charAt(0), 10);
  return Number.isInteger(zone) && zone >= 1 && zone <= 9 ? zone : null;
}

/**
 * Classify the attack's landing target. `attackerIsSetter` distinguishes a
 * genuine second-touch attack by the setter (no set exists because the
 * setter herself hit the ball) from the far more common case where the
 * source scouting file simply never logs a "set" row at all - DataVolley
 * scouts (Click&Scout included) routinely record only receive → attack and
 * expect the set to be inferred. In that case the attacker is some other
 * player, so the ball was still set to them; skip straight to zone
 * classification instead of misfiling every such rally under "setter".
 */
function classifyTarget(
  set: BallTouch | null,
  attack: BallTouch | null,
  attackerIsSetter: boolean,
): SideOutDistributionTarget {
  if (!attack) return 'unknown';
  if (!set && attackerIsSetter) return 'setter';

  const zone = attackZoneNumber(attack);
  switch (zone) {
    case 7: return 'zone7';
    case 8: return 'zone8';
    case 9: return 'zone9';
    case 4: return 'zone4';
    case 3: return 'zone3';
    case 2: return 'zone2';
    case 5: return 'zone5';
    case 6: return 'zone6';
    case 1: return 'zone1';
    default: return 'unknown';
  }
}

/**
 * Extract the reception-phase possession (receive → set → attack) of the
 * receiving team from each rally. The scan stops at the first serving-team
 * touch after the reception: by then the ball has crossed, so any later
 * receiving-team touch belongs to a transition phase, not to side-out.
 *
 * `setterPlayerIds` (per team, the ids of roster players whose role is
 * "setter") resolves the ambiguity of a missing "set" touch - see
 * `classifyTarget`. Omit it when that distinction isn't available; every
 * no-set rally then falls back to zone classification, which is the safer
 * default given how rarely a non-setter's zone1-9 read would otherwise be
 * mistaken for a real setter attack.
 */
export function extractSideOutSequences(
  rallies: readonly RallyStats[],
  setterPlayerIds: Record<TeamSide, ReadonlySet<string>> = { home: new Set(), away: new Set() },
): SideOutSequence[] {
  const sequences: SideOutSequence[] = [];

  for (const rally of rallies) {
    if (!rally.servingTeam) continue;
    const receivingTeam: TeamSide = rally.servingTeam === 'home' ? 'away' : 'home';

    const touches = [...rally.touches].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
    const receiveIndex = touches.findIndex(
      (touch) => touch.teamSide === receivingTeam && touch.skill === 'receive',
    );
    if (receiveIndex === -1) continue;
    const receive = touches[receiveIndex];

    let set: BallTouch | null = null;
    let attack: BallTouch | null = null;
    for (let i = receiveIndex + 1; i < touches.length; i += 1) {
      const touch = touches[i];
      if (touch.teamSide !== receivingTeam) break;
      if (!set && touch.skill === 'set') set = touch;
      if (!attack && touch.skill === 'attack') attack = touch;
      if (attack) break;
    }

    const serveTouch = touches.find(
      (touch) => touch.teamSide === rally.servingTeam && touch.skill === 'serve',
    );
    const receiveBallType = receive.skillTypeCode;
    const serveBallType = isSideOutServeBallType(receiveBallType)
      ? receiveBallType
      : (() => {
        const code = serveTouch?.serveType ?? serveTouch?.skillTypeCode;
        return isSideOutServeBallType(code) ? code : null;
      })();

    const setterPosition = (receivingTeam === 'home'
      ? receive.homeSetterPosition
      : receive.awaySetterPosition) ?? null;

    const attackBallTypeCode = attack ? resolveAttackBallType(attack) : null;
    const teamSetterIds = setterPlayerIds[receivingTeam];
    const attackerIsSetter = !set && !!attack?.playerId && teamSetterIds.has(attack.playerId);
    // No set touch and the attacker isn't a known setter: the set was never
    // logged but clearly happened, so attribute it to the setter on court: the
    // one recorded on the reception, else the one of the lineup. Only when
    // neither is known (older shared links) take the team's first setter.
    const recordedSetterId = receivingTeam === 'home' ? receive.homeSetterPlayerId : receive.awaySetterPlayerId;
    const inferredSetterPlayerId = !set && !attackerIsSetter
      ? (recordedSetterId && teamSetterIds.has(recordedSetterId) ? recordedSetterId : null)
        ?? rally.setterIds?.[receivingTeam]
        ?? [...teamSetterIds][0]
        ?? null
      : null;

    // Base: the set's call first, then the attack's (K codes only, also from older data).
    const setterCallCode = setterCallOf(set, attack);

    sequences.push({
      setNumber: rally.setNumber,
      rallyNumber: rally.rallyNumber,
      teamSide: receivingTeam,
      serve: serveTouch ?? null,
      receive,
      set,
      attack,
      serveBallType,
      setterPosition,
      setterPlayerId: set?.playerId
        ?? (attackerIsSetter ? attack?.playerId ?? null : inferredSetterPlayerId),
      attackBallType: isAttackBallType(attackBallTypeCode) ? attackBallTypeCode : null,
      target: classifyTarget(set, attack, attackerIsSetter),
      callCode: setterCallCode,
      rallyWon: rally.pointWinner ? rally.pointWinner === receivingTeam : null,
    });
  }

  return sequences;
}

function matchesReceptionFilters(sequence: SideOutSequence, filters: SideOutStudyFilters): boolean {
  if (sequence.teamSide !== filters.team) return false;
  if (filters.setNumbers.length > 0 && !filters.setNumbers.includes(sequence.setNumber)) return false;
  if (filters.setterPosition !== 'all' && sequence.setterPosition !== filters.setterPosition) return false;
  if (!matchesChoice(filters.setterPlayerId, sequence.setterPlayerId)) return false;

  if (
    filters.receptionEvaluations.length < SIDEOUT_EVALUATIONS.length
    && (!sequence.receive.evaluation || !filters.receptionEvaluations.includes(sequence.receive.evaluation))
  ) {
    return false;
  }

  // The serve filters below read the serve itself, or the reception when the serve was not recorded.
  // `?? []` / `?? 'all'`: filters built before these fields existed leave them unset.
  const serveStartZones = filters.serveStartZones ?? [...SERVE_START_ZONES];
  if (serveStartZones.length < SERVE_START_ZONES.length) {
    // DataVolley writes the serve origin on the reception too, so it is the fallback.
    const zone = (sequence.serve && serveStartZone(sequence.serve)) || serveStartZone(sequence.receive);
    if (!zone || !serveStartZones.includes(zone)) return false;
  }

  const serveTypes = filters.serveTypes ?? [...SERVE_TYPE_GROUPS];
  if (serveTypes.length < SERVE_TYPE_GROUPS.length) {
    if (!serveTypes.includes(serveTypeGroup(sequence.serve ?? sequence.receive, sequence.receive))) return false;
  }

  const receptionZones = filters.receptionZones ?? [...SERVE_TARGET_ZONES];
  if (receptionZones.length < SERVE_TARGET_ZONES.length) {
    const zone = receptionZone(sequence.receive, sequence.serve ?? undefined);
    if (!zone || !receptionZones.includes(zone)) return false;
  }

  if (!matchesChoice(filters.receiverPlayerId, sequence.receive.playerId)) return false;

  return true;
}

function matchesAttackFilter(sequence: SideOutSequence, filters: SideOutStudyFilters): boolean {
  if (filters.attackEvaluations.length < SIDEOUT_EVALUATIONS.length) {
    if (!sequence.attack?.evaluation) return false;
    if (!filters.attackEvaluations.includes(sequence.attack.evaluation)) return false;
  }

  if (filters.attackBallTypes.length < SIDEOUT_ATTACK_BALL_TYPES.length) {
    if (!sequence.attackBallType) return false;
    if (!filters.attackBallTypes.includes(sequence.attackBallType)) return false;
  }

  return true;
}

/**
 * Return the sequences that pass the reception-side filters (team, set,
 * rotation, reception evaluation, serve ball height). This is the same
 * predicate used as the denominator in computeSideOutDistribution.
 */
export function filterSideOutSequences(
  sequences: readonly SideOutSequence[],
  filters: SideOutStudyFilters,
): SideOutSequence[] {
  return sequences.filter((seq) => matchesReceptionFilters(seq, filters));
}

/**
 * Compute the setter distribution over the filtered side-out sequences.
 *
 * The denominator is the number of sets after the reception-side filters
 * (team, set, rotation, reception evaluation, serve ball height). The
 * attack-outcome filter only narrows the numerator of each target bucket,
 * so percentages always read as a share of the whole filtered distribution.
 */
export function computeSideOutDistribution(
  sequences: readonly SideOutSequence[],
  filters: SideOutStudyFilters,
): SideOutDistributionResult {
  const buckets = Object.fromEntries(
    SIDEOUT_DISTRIBUTION_TARGETS.map((target) => [
      target,
      { target, total: 0, matching: 0, pctOfSets: null, successRate: null } satisfies SideOutDistributionBucket,
    ]),
  ) as Record<SideOutDistributionTarget, SideOutDistributionBucket>;

  let totalSets = 0;
  let receptionsWithoutSet = 0;

  for (const sequence of sequences) {
    if (!matchesReceptionFilters(sequence, filters)) continue;

    if (!sequence.set && !sequence.attack) {
      receptionsWithoutSet += 1;
      continue;
    }

    totalSets += 1;
    const bucket = buckets[sequence.target];
    bucket.total += 1;
    if (matchesAttackFilter(sequence, filters)) {
      bucket.matching += 1;
    }
  }

  for (const bucket of Object.values(buckets)) {
    bucket.pctOfSets = totalSets === 0 ? null : bucket.total / totalSets;
    bucket.successRate = bucket.total === 0 ? null : bucket.matching / bucket.total;
  }

  return { totalSets, receptionsWithoutSet, buckets };
}

export interface SideOutCallGroup {
  /** Raw call code as recorded (e.g. "X5", "V6"); null when the sequence has no call code. */
  callCode: string | null;
  result: SideOutDistributionResult;
}

/** True when at least one sequence carries a recorded call code (combination or setter call). */
export function hasSideOutCallCodes(sequences: readonly SideOutSequence[]): boolean {
  return sequences.some((sequence) => sequence.callCode !== null);
}

/**
 * True when the match (or locked team) has at least one side-out sequence with
 * a set/attack and a known distribution target (court zone, setter attack, or call code).
 */
export function hasSideOutStudyData(
  stats: Pick<MatchStats, 'rallyStats' | 'playerStats'>,
  lockedTeam?: TeamSide,
): boolean {
  const setterPlayerIds: Record<TeamSide, Set<string>> = { home: new Set(), away: new Set() };
  for (const player of stats.playerStats) {
    if (player.role === 'setter') setterPlayerIds[player.teamSide].add(player.playerId);
  }
  const sequences = extractSideOutSequences(stats.rallyStats, setterPlayerIds);
  return sequences.some((sequence) => {
    if (lockedTeam && sequence.teamSide !== lockedTeam) return false;
    if (!sequence.set && !sequence.attack) return false;
    return sequence.target !== 'unknown' || sequence.callCode !== null;
  });
}

/**
 * Group the filtered side-out sequences by setter call / attack combination
 * code, mirroring DataVolley's "Distribuzione su basi": one court per
 * distinct call, each showing the same zone breakdown as the aggregate view.
 * Sequences whose call was not recorded are grouped under `callCode: null`.
 */
export function computeSideOutDistributionByCall(
  sequences: readonly SideOutSequence[],
  filters: SideOutStudyFilters,
): SideOutCallGroup[] {
  const matched = sequences.filter(
    (sequence) => matchesReceptionFilters(sequence, filters) && (sequence.set || sequence.attack),
  );
  const codes = new Set(matched.map((sequence) => sequence.callCode));

  const groups = Array.from(codes).map((callCode) => ({
    callCode,
    result: computeSideOutDistribution(
      matched.filter((sequence) => sequence.callCode === callCode),
      filters,
    ),
  }));

  groups.sort((a, b) => {
    if (b.result.totalSets !== a.result.totalSets) return b.result.totalSets - a.result.totalSets;
    return (a.callCode ?? '￿').localeCompare(b.callCode ?? '￿');
  });

  return groups;
}
