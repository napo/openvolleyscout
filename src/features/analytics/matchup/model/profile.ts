// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Profile of a team by rotation: side-out (CP) and break-point (BP) rates with shrinkage towards
// the team's own average, the supporting efficiencies (reception, serve, attack in side-out and
// in transition, block points), the strongest attacker, the recorded front rows, the server and a
// strong / weak / neutral label against the team itself.
//
// The profile only reads the rallies and the parameters it is given: it does not know whether they
// come from a history of matches or from the sets already played of the current match.
// Efficiency values always come from params.efficiency: no formula is defined here.
//
// Units, kept the same everywhere in this file:
//  - rates (cp, bp, cpRaw, bpRaw, teamCp, teamBp, deviations, topAttacker.share): ratios 0..1, not rounded;
//  - efficiencies: the raw value returned by params.efficiency (a ratio, null when undefined);
//  - frequencies of front rows and lineups: percent 0..100 with one decimal.
//
// Pure module: type-only imports from the engine, no browser APIs.

import type { EngineTeam } from './engine';
import type {
  EvaluationSymbol,
  MatchupParams,
  MatchupPlayers,
  Reliability,
  RotationIndex,
  SkillCounts,
  StrengthLabel,
  TeamRally,
} from './types';
import { ROTATION_INDEXES, emptySkillCounts } from './types';

/** Counters of one skill with the efficiency of the caller's formula. */
export interface SkillSummary {
  /** Number of touches (counts.total). */
  n: number;
  /** params.efficiency of the skill applied to `counts`; null when there are no touches or no formula. */
  efficiency: number | null;
  counts: SkillCounts;
}

/** The supporting indicators, of one rotation or of the whole team. */
export interface SkillProfile {
  reception: SkillSummary;
  serve: SkillSummary;
  /** Every attack, also those with no attack phase. */
  attack: SkillSummary;
  /** Attacks with attackPhase 'side_out'. */
  attackSideOut: SkillSummary;
  /** Attacks with attackPhase 'transition'. */
  attackTransition: SkillSummary;
  block: SkillSummary;
  /** Blocks with evaluation '#'. */
  blockPoints: number;
}

export interface AttackerStat {
  playerKey: string;
  attacks: number;
  efficiency: number | null;
  /** Share of the team's attacks in the rotation that went to this player, 0..1 (attacks with no player included in the total). */
  share: number;
}

/** The strong point of a rotation: the attacker with the highest efficiency among those with at least params.minAttacks attacks. */
export interface TopAttacker extends AttackerStat {
  efficiency: number;
}

export interface FrontRowFrequency {
  /** The three players at positions 4, 3 and 2, sorted (plain string order): a set, not a position list. */
  playerKeys: string[];
  /** Percent 0..100, one decimal, of the rallies of the rotation with a known front row. */
  frequency: number;
  rallies: number;
}

export interface UsualLineup {
  /** Player keys at court positions 1..6 (index 0..5). Null slots only when no rally of the rotation has all six positions known. */
  slots: Array<string | null>;
  /** Percent 0..100, one decimal, of the rallies counted for the lineup (see buildTeamProfile). */
  frequency: number;
  rallies: number;
}

/** Which rallies of a rotation a lineup is read from. */
export type LineupSide = 'serving' | 'receiving';

export interface RotationServer {
  playerKey: string;
  /** Serves of this player recorded in the rotation. */
  serves: number;
  /** Serve efficiency of the player in the rotation; null when serves < params.minServes. */
  efficiency: number | null;
  meetsMinimum: boolean;
}

export interface RotationLabels {
  cp: StrengthLabel;
  bp: StrengthLabel;
  overall: StrengthLabel;
}

export interface RotationProfile extends SkillProfile {
  rotation: RotationIndex;
  /** Rallies received in the rotation, and how many of them were won (side-outs). */
  cpRallies: number;
  cpWins: number;
  /** Rallies served in the rotation, and how many of them were won (break points). */
  bpRallies: number;
  bpWins: number;
  /** Raw rates, null with no rallies on that side. */
  cpRaw: number | null;
  bpRaw: number | null;
  /** Rates after shrinkage towards the team average: always numbers, what the engine reads. */
  cp: number;
  bp: number;
  /** cp - TeamProfile.cpAverage and bp - TeamProfile.bpAverage. */
  cpDeviation: number;
  bpDeviation: number;
  /** cpRallies + bpRallies. */
  rallies: number;
  label: RotationLabels;
  topAttacker: TopAttacker | null;
  /** Every attacker of the rotation with a player key, most attacks first. */
  attackers: AttackerStat[];
  /** Most frequent first. Empty when no lineup is recorded. */
  frontRows: FrontRowFrequency[];
  /** The usual six over every rally of the rotation, served and received together (see buildTeamProfile). */
  usualLineup: UsualLineup | null;
  /**
   * The usual six of the rallies the team serves, and of those it receives: the back row is not
   * the same (the libero is off court while the middle serves and on court when the team
   * receives). Each falls back to `usualLineup` when that side has no fully known lineup with the usual
   * front row.
   */
  usualLineupServing: UsualLineup | null;
  usualLineupReceiving: UsualLineup | null;
  server: RotationServer | null;
  /** From params.reliability, on `rallies`. */
  reliability: Reliability;
}

/** Directly usable as EngineTeam: `rot` holds the shrunk rates (it is the same array as `rotations`). */
export interface TeamProfile extends EngineTeam {
  /** Always six, index = RotationIndex. */
  rotations: readonly RotationProfile[];
  rot: ReadonlyArray<{ cp: number; bp: number }>;
  /** Raw team rates over every rally; null with no rallies on that side. */
  teamCp: number | null;
  teamBp: number | null;
  /** The averages the rotations are shrunk towards and labelled against: teamCp / teamBp, or the reference of the context when the team has no rallies on that side. */
  cpAverage: number;
  bpAverage: number;
  totalRallies: number;
  /** The supporting indicators over every rotation. */
  teamSkills: SkillProfile;
  players: MatchupPlayers;
  /** False when the team is not scouted by player: no lineup and no action with a player key. */
  hasPlayerData: boolean;
  /** True when at least one rally has a lineup with a known player. */
  hasLineupData: boolean;
}

export interface WeakReceptionRotation {
  rotation: RotationIndex;
  /** Reception efficiency of the rotation; null with no reception recorded. */
  receptionEfficiency: number | null;
  /** Receptions recorded in the rotation. */
  receptions: number;
  /** Adjusted CP of the rotation, 0..1. */
  cp: number;
  /** Rallies received in the rotation. 0 = the rotation never received: nothing is known about it, and it is listed last. */
  cpRallies: number;
  /**
   * Mean of the two ranks (1 = weakest); the CP rank alone when there is no reception data. Lower = weaker.
   * A rotation that never received takes the rank after the last one that did.
   */
  score: number;
  /** From params.reliability, on the rallies received in the rotation. */
  reliability: Reliability;
}

const EPSILON = 1e-9;

const SYMBOL_FIELD: Record<EvaluationSymbol, Exclude<keyof SkillCounts, 'total'>> = {
  '#': 'hash',
  '+': 'plus',
  '!': 'exclamation',
  '-': 'minus',
  '/': 'slash',
  '=': 'equal',
};

const roundToOneDecimal = (value: number): number => Math.round(value * 10) / 10;

const percentOf = (part: number, total: number): number => (total > 0 ? roundToOneDecimal((part / total) * 100) : 0);

const compareKeys = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function addEvaluation(counts: SkillCounts, evaluation: EvaluationSymbol | undefined): void {
  counts.total += 1;
  const field = evaluation ? SYMBOL_FIELD[evaluation] : undefined;
  if (field) counts[field] += 1;
}

function addCounts(target: SkillCounts, source: SkillCounts): void {
  target.total += source.total;
  target.hash += source.hash;
  target.plus += source.plus;
  target.exclamation += source.exclamation;
  target.minus += source.minus;
  target.slash += source.slash;
  target.equal += source.equal;
}

function countsOf(map: Map<string, SkillCounts>, key: string): SkillCounts {
  let counts = map.get(key);
  if (!counts) {
    counts = emptySkillCounts();
    map.set(key, counts);
  }
  return counts;
}

const increment = (map: Map<string, number>, key: string): void => {
  map.set(key, (map.get(key) ?? 0) + 1);
};

/** A usable player key, or null (missing, null or empty). */
const knownKey = (key: string | null | undefined): string | null => (typeof key === 'string' && key !== '' ? key : null);

interface LineupTally {
  slots: Array<string | null>;
  rallies: number;
  /** Key of the front row of the lineup (see frontRowKeyOf); null when a front-row player is unknown. */
  frontRowKey: string | null;
}

interface LineupTallies {
  lineups: Map<string, LineupTally>;
  rallies: number;
}

const emptyLineupTallies = (): LineupTallies => ({ lineups: new Map(), rallies: 0 });

interface FrontRowTally {
  playerKeys: string[];
  rallies: number;
}

interface SkillTallies {
  reception: SkillCounts;
  serve: SkillCounts;
  attack: SkillCounts;
  attackSideOut: SkillCounts;
  attackTransition: SkillCounts;
  block: SkillCounts;
}

interface RotationTally extends SkillTallies {
  cpRallies: number;
  cpWins: number;
  bpRallies: number;
  bpWins: number;
  attackByPlayer: Map<string, SkillCounts>;
  serveByPlayer: Map<string, SkillCounts>;
  frontRows: Map<string, FrontRowTally>;
  frontRowRallies: number;
  /** Lineups with all six positions known: every rally, then the served and the received ones apart. */
  fullLineups: LineupTallies;
  fullLineupsBySide: Record<LineupSide, LineupTallies>;
  partialLineups: LineupTallies;
  zoneOneServing: Map<string, number>;
  zoneOneAny: Map<string, number>;
}

const emptySkillTallies = (): SkillTallies => ({
  reception: emptySkillCounts(),
  serve: emptySkillCounts(),
  attack: emptySkillCounts(),
  attackSideOut: emptySkillCounts(),
  attackTransition: emptySkillCounts(),
  block: emptySkillCounts(),
});

const emptyRotationTally = (): RotationTally => ({
  ...emptySkillTallies(),
  cpRallies: 0,
  cpWins: 0,
  bpRallies: 0,
  bpWins: 0,
  attackByPlayer: new Map(),
  serveByPlayer: new Map(),
  frontRows: new Map(),
  frontRowRallies: 0,
  fullLineups: emptyLineupTallies(),
  fullLineupsBySide: { serving: emptyLineupTallies(), receiving: emptyLineupTallies() },
  partialLineups: emptyLineupTallies(),
  zoneOneServing: new Map(),
  zoneOneAny: new Map(),
});

// A separator that cannot be part of a player key built from ids or jersey numbers.
const KEY_SEPARATOR = '\u0000';

/** The key of a front row: its three player keys, already sorted. */
const frontRowKeyOf = (sortedPlayerKeys: readonly string[]): string => sortedPlayerKeys.join(KEY_SEPARATOR);

function tallyLineup(tally: RotationTally, rally: TeamRally): boolean {
  if (!rally.lineup) return false;
  const slots: Array<string | null> = [0, 1, 2, 3, 4, 5].map((index) => knownKey(rally.lineup?.[index]));
  const known = slots.filter((slot) => slot !== null).length;
  if (known === 0) return false;

  // Front row: court positions 2, 3 and 4. A rally with an unknown front-row player is skipped.
  const front = [slots[1], slots[2], slots[3]];
  let frontRowKey: string | null = null;
  if (front.every((slot): slot is string => slot !== null)) {
    const playerKeys = [...(front as string[])].sort(compareKeys);
    frontRowKey = frontRowKeyOf(playerKeys);
    const entry = tally.frontRows.get(frontRowKey);
    if (entry) entry.rallies += 1;
    else tally.frontRows.set(frontRowKey, { playerKeys, rallies: 1 });
    tally.frontRowRallies += 1;
  }

  const lineupKey = slots.map((slot) => slot ?? '').join(KEY_SEPARATOR);
  const targets = known === 6
    ? [tally.fullLineups, tally.fullLineupsBySide[rally.serving ? 'serving' : 'receiving']]
    : [tally.partialLineups];
  for (const target of targets) {
    const lineup = target.lineups.get(lineupKey);
    if (lineup) lineup.rallies += 1;
    else target.lineups.set(lineupKey, { slots, rallies: 1, frontRowKey });
    target.rallies += 1;
  }

  const zoneOne = slots[0];
  if (zoneOne !== null) {
    increment(tally.zoneOneAny, zoneOne);
    if (rally.serving) increment(tally.zoneOneServing, zoneOne);
  }
  return true;
}

function tallyActions(tally: RotationTally, rally: TeamRally): boolean {
  let keyed = false;
  for (const action of rally.actions) {
    const playerKey = knownKey(action.playerKey);
    if (playerKey !== null) keyed = true;
    switch (action.skill) {
      case 'receive':
        addEvaluation(tally.reception, action.evaluation);
        break;
      case 'serve':
        addEvaluation(tally.serve, action.evaluation);
        if (playerKey !== null) addEvaluation(countsOf(tally.serveByPlayer, playerKey), action.evaluation);
        break;
      case 'attack':
        addEvaluation(tally.attack, action.evaluation);
        if (action.attackPhase === 'side_out') addEvaluation(tally.attackSideOut, action.evaluation);
        else if (action.attackPhase === 'transition') addEvaluation(tally.attackTransition, action.evaluation);
        if (playerKey !== null) addEvaluation(countsOf(tally.attackByPlayer, playerKey), action.evaluation);
        break;
      case 'block':
        addEvaluation(tally.block, action.evaluation);
        break;
      default:
        break;
    }
  }
  return keyed;
}

/** adj = (wins + k * average) / (rallies + k). With no rallies (and with k = 0 too) the value is the average. */
export function shrunkRate(wins: number, rallies: number, average: number, k: number): number {
  const weight = Math.max(0, k);
  const denominator = rallies + weight;
  return denominator > 0 ? (wins + weight * average) / denominator : average;
}

/** Reliability of a number of rallies: below mediumFrom low, from highFrom high, medium in between. */
export function reliabilityOf(rallies: number, params: Pick<MatchupParams, 'reliability'>): Reliability {
  if (rallies >= params.reliability.highFrom) return 'high';
  if (rallies >= params.reliability.mediumFrom) return 'medium';
  return 'low';
}

/** Strong when the deviation reaches the threshold, weak when it reaches minus the threshold, neutral otherwise. */
export function labelOfDeviation(deviation: number, threshold: number): StrengthLabel {
  if (deviation >= threshold - EPSILON) return 'strong';
  if (deviation <= -threshold + EPSILON) return 'weak';
  return 'neutral';
}

/**
 * Pooled raw CP over several lists of rallies: side-outs won / rallies received. Null when no
 * list holds a received rally. Callers use it to build params.referenceCp (the m of the context).
 */
export function referenceCpOf(...ralliesLists: ReadonlyArray<readonly TeamRally[]>): number | null {
  let received = 0;
  let won = 0;
  for (const rallies of ralliesLists) {
    for (const rally of rallies) {
      if (rally.serving) continue;
      received += 1;
      if (rally.won) won += 1;
    }
  }
  return received > 0 ? won / received : null;
}

function summarize(counts: SkillCounts, formula: (counts: SkillCounts) => number | null): SkillSummary {
  return { n: counts.total, efficiency: counts.total > 0 ? formula(counts) : null, counts };
}

function skillProfileOf(tally: SkillTallies, params: MatchupParams): SkillProfile {
  const { efficiency } = params;
  return {
    reception: summarize(tally.reception, efficiency.receive),
    serve: summarize(tally.serve, efficiency.serve),
    attack: summarize(tally.attack, efficiency.attack),
    attackSideOut: summarize(tally.attackSideOut, efficiency.attack),
    attackTransition: summarize(tally.attackTransition, efficiency.attack),
    block: summarize(tally.block, efficiency.block),
    blockPoints: tally.block.hash,
  };
}

function attackersOf(tally: RotationTally, params: MatchupParams): AttackerStat[] {
  const teamAttacks = tally.attack.total;
  return [...tally.attackByPlayer.entries()]
    .map(([playerKey, counts]): AttackerStat => ({
      playerKey,
      attacks: counts.total,
      efficiency: params.efficiency.attack(counts),
      share: teamAttacks > 0 ? counts.total / teamAttacks : 0,
    }))
    .sort((a, b) => b.attacks - a.attacks || compareKeys(a.playerKey, b.playerKey));
}

function topAttackerOf(attackers: readonly AttackerStat[], params: MatchupParams): TopAttacker | null {
  let best: TopAttacker | null = null;
  // `attackers` is sorted by attacks: with the same efficiency the player with more attacks is kept.
  for (const attacker of attackers) {
    if (attacker.attacks < params.minAttacks || attacker.attacks <= 0 || attacker.efficiency === null) continue;
    if (best === null || attacker.efficiency > best.efficiency) best = { ...attacker, efficiency: attacker.efficiency };
  }
  return best;
}

function frontRowsOf(tally: RotationTally): FrontRowFrequency[] {
  return [...tally.frontRows.values()]
    .sort((a, b) => b.rallies - a.rallies || compareKeys(frontRowKeyOf(a.playerKeys), frontRowKeyOf(b.playerKeys)))
    .map((entry) => ({
      playerKeys: entry.playerKeys,
      frequency: percentOf(entry.rallies, tally.frontRowRallies),
      rallies: entry.rallies,
    }));
}

/**
 * The most frequent lineup of a tally (same count: the lower key). With `frontRowKey`, only the
 * lineups that have that front row are looked at. The frequency is on `rallies`: every rally of
 * the tally, unless the caller counts on a wider set.
 */
function mostFrequentLineup(tallies: LineupTallies, frontRowKey?: string, rallies: number = tallies.rallies): UsualLineup | null {
  let best: LineupTally | null = null;
  let bestKey = '';
  for (const [key, entry] of tallies.lineups) {
    if (frontRowKey !== undefined && entry.frontRowKey !== frontRowKey) continue;
    if (best === null || entry.rallies > best.rallies || (entry.rallies === best.rallies && compareKeys(key, bestKey) < 0)) {
      best = entry;
      bestKey = key;
    }
  }
  return best ? { slots: [...best.slots], frequency: percentOf(best.rallies, rallies), rallies: best.rallies } : null;
}

/**
 * The usual lineups of a rotation. The front row is chosen first: it is the most frequent one
 * (frontRows[0]), and the six are the most frequent lineup that has it. Counting whole lineups
 * alone would let a less frequent front row win whenever the back row of the usual one changes
 * (another libero, a back-row substitution, several matches).
 *
 * Front rows are counted on every lineup with positions 2, 3 and 4 known, so the most frequent
 * one may be seen only in lineups with an unknown back-row player: the usual lineup is then the
 * most frequent of those, unknown slot included, never a full six with another front row.
 */
function usualLineupsOf(
  tally: RotationTally,
  frontRows: readonly FrontRowFrequency[],
): Pick<RotationProfile, 'usualLineup' | 'usualLineupServing' | 'usualLineupReceiving'> {
  const topFrontRow = frontRows.length > 0 ? frontRowKeyOf(frontRows[0].playerKeys) : undefined;
  const withTopFrontRow = (tallies: LineupTallies): UsualLineup | null =>
    (topFrontRow === undefined ? null : mostFrequentLineup(tallies, topFrontRow));
  // A partly known lineup is counted on every rally of the rotation that has a lineup.
  const lineupRallies = tally.fullLineups.rallies + tally.partialLineups.rallies;
  // Every lineup with a known front row has a place in `frontRows`, so the last step is reached
  // only when no rally of the rotation has its front row known (then no lineup is full either).
  const usualLineup = withTopFrontRow(tally.fullLineups)
    ?? mostFrequentLineup(tally.partialLineups, topFrontRow, lineupRallies);
  return {
    usualLineup,
    usualLineupServing: withTopFrontRow(tally.fullLineupsBySide.serving) ?? usualLineup,
    usualLineupReceiving: withTopFrontRow(tally.fullLineupsBySide.receiving) ?? usualLineup,
  };
}

/** The most frequent key; ties go to the player with more serves, then to the lower key. */
function mostFrequentKey(
  counts: Map<string, number>,
  serveByPlayer: Map<string, SkillCounts>,
  accept: (key: string) => boolean = () => true,
): string | null {
  let best: string | null = null;
  let bestCount = 0;
  let bestServes = 0;
  for (const [key, count] of counts) {
    if (!accept(key)) continue;
    const serves = serveByPlayer.get(key)?.total ?? 0;
    const better = best === null
      || count > bestCount
      || (count === bestCount && (serves > bestServes || (serves === bestServes && compareKeys(key, best) < 0)));
    if (better) {
      best = key;
      bestCount = count;
      bestServes = serves;
    }
  }
  return best;
}

function serverOf(tally: RotationTally, players: MatchupPlayers, params: MatchupParams): RotationServer | null {
  const serveCounts = new Map<string, number>();
  for (const [key, counts] of tally.serveByPlayer) serveCounts.set(key, counts.total);
  // 1. zone 1 of the rallies the team serves; 2. who is recorded serving; 3. zone 1 of any rally
  //    of the rotation, never a libero (the libero often stands in zone 1 when the team receives).
  const playerKey = mostFrequentKey(tally.zoneOneServing, tally.serveByPlayer)
    ?? mostFrequentKey(serveCounts, tally.serveByPlayer)
    ?? mostFrequentKey(tally.zoneOneAny, tally.serveByPlayer, (key) => players[key]?.role !== 'libero');
  if (playerKey === null) return null;
  const counts = tally.serveByPlayer.get(playerKey);
  const serves = counts?.total ?? 0;
  const meetsMinimum = serves > 0 && serves >= params.minServes;
  return {
    playerKey,
    serves,
    efficiency: meetsMinimum && counts ? params.efficiency.serve(counts) : null,
    meetsMinimum,
  };
}

/**
 * Builds the profile of a team from its rallies.
 *
 * - Shrinkage: cp = (cpWins + k * cpAverage) / (cpRallies + k), the same for bp. The average is
 *   the team's own raw rate over every rotation; when the team has no rally on that side it is
 *   params.referenceCp for CP and 1 - params.referenceCp for BP.
 * - Labels: against the same average, see RotationLabels and params.labelThreshold /
 *   params.minRalliesForLabel. The overall label reads the mean of the two deviations.
 * - Front rows: positions 2, 3 and 4 of the lineup of each rally; rallies with an unknown front
 *   row player are skipped, the frequency is on the others.
 * - Usual lineup: among the lineups with all six positions known, the most frequent one that has
 *   the most frequent front row (frequency on the rallies with six known positions); when no full
 *   lineup has that front row, the most frequent partly known lineup that has it (frequency on
 *   every rally with a lineup); when no front row is known at all, the most frequent partly
 *   known lineup. usualLineupServing / usualLineupReceiving are the same thing on the full
 *   lineups of the served / received rallies alone, and fall back to the usual lineup.
 * - Server: the most frequent zone-1 player when the team serves in the rotation; without lineups
 *   the player recorded serving most; last, zone 1 of any rally of the rotation (liberos excluded).
 * - Actions with no player key count for the team indicators, never for a player.
 * - Rallies whose rotation is not 0..5 are ignored.
 */
export function buildTeamProfile(rallies: readonly TeamRally[], players: MatchupPlayers, params: MatchupParams): TeamProfile {
  const tallies = ROTATION_INDEXES.map(() => emptyRotationTally());
  let hasLineupData = false;
  let hasKeyedActions = false;

  for (const rally of rallies) {
    const tally = tallies[rally.rotation];
    if (!tally) continue;
    if (rally.serving) {
      tally.bpRallies += 1;
      if (rally.won) tally.bpWins += 1;
    } else {
      tally.cpRallies += 1;
      if (rally.won) tally.cpWins += 1;
    }
    if (tallyLineup(tally, rally)) hasLineupData = true;
    if (tallyActions(tally, rally)) hasKeyedActions = true;
  }

  const team = { cpRallies: 0, cpWins: 0, bpRallies: 0, bpWins: 0 };
  const teamTally = emptySkillTallies();
  for (const tally of tallies) {
    team.cpRallies += tally.cpRallies;
    team.cpWins += tally.cpWins;
    team.bpRallies += tally.bpRallies;
    team.bpWins += tally.bpWins;
    addCounts(teamTally.reception, tally.reception);
    addCounts(teamTally.serve, tally.serve);
    addCounts(teamTally.attack, tally.attack);
    addCounts(teamTally.attackSideOut, tally.attackSideOut);
    addCounts(teamTally.attackTransition, tally.attackTransition);
    addCounts(teamTally.block, tally.block);
  }

  const teamCp = team.cpRallies > 0 ? team.cpWins / team.cpRallies : null;
  const teamBp = team.bpRallies > 0 ? team.bpWins / team.bpRallies : null;
  const cpAverage = teamCp ?? params.referenceCp;
  const bpAverage = teamBp ?? 1 - params.referenceCp;

  const rotations = ROTATION_INDEXES.map((rotation): RotationProfile => {
    const tally = tallies[rotation];
    const cp = shrunkRate(tally.cpWins, tally.cpRallies, cpAverage, params.shrinkageK);
    const bp = shrunkRate(tally.bpWins, tally.bpRallies, bpAverage, params.shrinkageK);
    const cpDeviation = cp - cpAverage;
    const bpDeviation = bp - bpAverage;
    const cpEnough = tally.cpRallies >= params.minRalliesForLabel;
    const bpEnough = tally.bpRallies >= params.minRalliesForLabel;
    const rotationRallies = tally.cpRallies + tally.bpRallies;
    const attackers = attackersOf(tally, params);
    const frontRows = frontRowsOf(tally);
    return {
      rotation,
      cpRallies: tally.cpRallies,
      cpWins: tally.cpWins,
      bpRallies: tally.bpRallies,
      bpWins: tally.bpWins,
      cpRaw: tally.cpRallies > 0 ? tally.cpWins / tally.cpRallies : null,
      bpRaw: tally.bpRallies > 0 ? tally.bpWins / tally.bpRallies : null,
      cp,
      bp,
      cpDeviation,
      bpDeviation,
      rallies: rotationRallies,
      label: {
        cp: cpEnough ? labelOfDeviation(cpDeviation, params.labelThreshold) : 'neutral',
        bp: bpEnough ? labelOfDeviation(bpDeviation, params.labelThreshold) : 'neutral',
        overall: cpEnough || bpEnough ? labelOfDeviation((cpDeviation + bpDeviation) / 2, params.labelThreshold) : 'neutral',
      },
      ...skillProfileOf(tally, params),
      topAttacker: topAttackerOf(attackers, params),
      attackers,
      frontRows,
      ...usualLineupsOf(tally, frontRows),
      server: serverOf(tally, players, params),
      reliability: reliabilityOf(rotationRallies, params),
    };
  });

  return {
    rotations,
    rot: rotations,
    teamCp,
    teamBp,
    cpAverage,
    bpAverage,
    totalRallies: team.cpRallies + team.bpRallies,
    teamSkills: skillProfileOf(teamTally, params),
    players,
    hasPlayerData: hasLineupData || hasKeyedActions,
    hasLineupData,
  };
}

/** Ranks from 1 (lowest value); equal values share the mean of their ranks. */
function ascendingRanks(values: readonly number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length).fill(0);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end + 1 < order.length && Math.abs(order[end + 1].value - order[start].value) <= EPSILON) end += 1;
    const rank = (start + end) / 2 + 1;
    for (let position = start; position <= end; position += 1) ranks[order[position].index] = rank;
    start = end + 1;
  }
  return ranks;
}

/**
 * The six rotations ordered from the weakest in reception. Two ranks are combined, both from 1
 * (weakest) and both among the rotations that received at least one rally: the reception
 * efficiency (among those of them that have receptions recorded) and the adjusted CP. The score
 * is the mean of the two ranks; a rotation with rallies but no reception recorded keeps its CP
 * rank alone. Same score: the lower CP comes first, then the rotation order.
 *
 * A rotation that never received has nothing to rank: its CP is the team average by
 * construction. It is listed after all the others (cpRallies 0), in rotation order, and whoever
 * asks for "the N weakest" must leave it out.
 */
export function weakReceptionRotations(
  profile: TeamProfile,
  params: Pick<MatchupParams, 'reliability'>,
): WeakReceptionRotation[] {
  const rotations = profile.rotations;
  const ranksAmong = (indexes: readonly number[], valueOf: (index: number) => number): Map<number, number> => {
    const ranks = new Map<number, number>();
    ascendingRanks(indexes.map(valueOf)).forEach((rank, position) => ranks.set(indexes[position], rank));
    return ranks;
  };
  const played = rotations.map((_, index) => index).filter((index) => rotations[index].cpRallies > 0);
  const withReception = played.filter((index) => rotations[index].reception.efficiency !== null);
  const cpRanks = ranksAmong(played, (index) => rotations[index].cp);
  const receptionRanks = ranksAmong(withReception, (index) => rotations[index].reception.efficiency ?? 0);
  const afterLast = played.length + 1;

  return rotations
    .map((rotation, index): WeakReceptionRotation => {
      const cpRank = cpRanks.get(index);
      const receptionRank = receptionRanks.get(index);
      return {
        rotation: rotation.rotation,
        receptionEfficiency: rotation.reception.efficiency,
        receptions: rotation.reception.n,
        cp: rotation.cp,
        cpRallies: rotation.cpRallies,
        score: cpRank === undefined ? afterLast : receptionRank === undefined ? cpRank : (receptionRank + cpRank) / 2,
        reliability: reliabilityOf(rotation.cpRallies, params),
      };
    })
    .sort((a, b) => a.score - b.score || a.cp - b.cp || a.rotation - b.rotation);
}
