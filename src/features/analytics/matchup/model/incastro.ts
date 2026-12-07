// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Analysis of one matchup ("incastro"): team A starts in a rotation, team B in another and one of
// the two serves first. From there the set walks a cycle of 12 phases (see phaseSequence): for
// each of them this file gives the success value of A, the players of both teams, the pairs that
// face each other at the net after the exchange, and the pros and cons as structured messages.
// On top of the phases: the probability of winning the set, the key encounters weighted with the
// expected visits of each phase, and the table of who serves against whom.
//
// Units: probabilities are 0..1; success values, baselines and every number inside a message are
// 0..100 with one decimal; the values copied from the profiles (rates, efficiencies of the server
// table) keep the units of profile.ts (ratios). Visits are expected numbers of rallies.
//
// Pure module: no React, no browser APIs, no randomness, no dates. Text is never written here:
// see messages.ts for the catalogue of the message keys.

import { pRally, simulateSet } from './engine';
import { matchupMessage } from './messages';
import { labelOfDeviation, reliabilityOf } from './profile';
import type { RotationProfile, TeamProfile, TopAttacker } from './profile';
import { nextRotation, setterPositionOfRotation } from './types';
import type {
  CourtPos,
  MatchupMessage,
  MatchupParams,
  MatchupPlayers,
  Reliability,
  RoleGroup,
  RotationIndex,
  SchemeDot,
  SchemeKind,
  SchemeProvider,
  StrengthLabel,
  TeamId,
} from './types';

/** A place at the net after the exchange: 4 (left), 3 (centre), 2 (right). */
export type NetPosition = 4 | 3 | 2;

export const NET_POSITIONS: readonly NetPosition[] = [4, 3, 2];

/** The place of the opponent standing in front: 4 faces 2, 3 faces 3, 2 faces 4. */
export const facingNetPosition = (position: NetPosition): NetPosition => (6 - position) as NetPosition;

/**
 * Where a front-row player goes after the exchange, by ROLE: outside hitter in 4, middle in 3,
 * opposite or setter in 2. Null for a libero or an unknown role (never guessed).
 */
export function netPositionOfRole(role: RoleGroup | null): NetPosition | null {
  if (role === 'outside') return 4;
  if (role === 'middle') return 3;
  if (role === 'opposite' || role === 'setter') return 2;
  return null;
}

export const PHASES_PER_CYCLE = 12;

export interface PhaseStep {
  /** 0..11, 0 is the first rally of the set. */
  index: number;
  aServes: boolean;
  ra: RotationIndex;
  rb: RotationIndex;
}

/**
 * The 12 phases of a matchup, from the first of the set.
 *
 * A phase is a state (rotation of A, rotation of B, who serves). The server keeps serving in the
 * same phase as long as it wins; the phase ends when the RECEIVING team wins the rally: only that
 * team rotates, and it serves the next phase. So the phases alternate BP and CP for each team, and
 * after 12 of them (six side-outs each) both teams are back in the starting rotations.
 *
 * Every state the engine can visit from this start (simulateSet visits) is one of these 12, and
 * visits[ra][rb][aServes ? 1 : 0] is the weight of the phase: the expected number of rallies
 * played in it. The sum over the 12 phases is the expected length of the set.
 *
 * With A serving first, A in its k-th rotation serves against the k-th rotation of B and receives
 * from the next one; with B serving first it receives from the k-th and serves against the one
 * before. Each rotation of a team therefore meets two adjacent rotations of the other, one in BP
 * and one in CP, and changing the first serve shifts every pairing by one rotation.
 */
export function phaseSequence(ra0: RotationIndex, rb0: RotationIndex, aServesFirst: boolean): PhaseStep[] {
  const steps: PhaseStep[] = [];
  let ra = ra0;
  let rb = rb0;
  let aServes = aServesFirst;
  for (let index = 0; index < PHASES_PER_CYCLE; index += 1) {
    steps.push({ index, aServes, ra, rb });
    if (aServes) rb = nextRotation(rb);
    else ra = nextRotation(ra);
    aServes = !aServes;
  }
  return steps;
}

export type PhaseOutcome = 'positive' | 'neutral' | 'negative';

/**
 * Steps of colour intensity on each side of the reference, as multiples of params.outcomeThreshold:
 * a phase is level 1 (slightly good / slightly bad) beyond 1x the threshold, level 2 beyond 2.5x
 * and level 3 (very good / very bad) beyond 5x. With the default threshold of 3 rallies out of 100
 * the steps are at 3, 7.5 and 15 rallies out of 100 from the reference.
 *
 * The first step must stay 1: it is the threshold that makes a phase positive or negative. The
 * other two are tuned on one real match (the Stuttgart sample of the tests), where the phases of
 * the 72 possible starts are, in absolute distance from the reference, 3.6 at the first quarter,
 * 7.9 at the middle and 14.2 at the third quarter. With the earlier steps (2x and 3.5x, that is 6
 * and 10.5) about five phases out of twelve reached the strongest colour, which then said
 * nothing; with these, each of the four bands (even, a little, clearly, much) holds about a
 * quarter of the phases, and the strongest colour is left to about three phases out of twelve.
 */
export const OUTCOME_LEVEL_STEPS = [1, 2.5, 5] as const;

/** 0 = neutral, 1..3 = how far from the reference (OUTCOME_LEVEL_STEPS). */
export type OutcomeIntensity = 0 | 1 | 2 | 3;

/** How a phase is painted: the side (tone), how strongly (level) and whether the data is thin. */
export interface OutcomeLevel {
  tone: PhaseOutcome;
  /** 0 only with the neutral tone, 1..3 otherwise. */
  level: OutcomeIntensity;
  /** True when the value rests on few rallies: drawn pale, with a dashed edge. */
  lowReliability: boolean;
}

/**
 * The tone and the intensity of a success value (0..100) against its reference value, both read
 * to one decimal as everywhere in the module. The tone is the outcome of the phase: positive or
 * negative only beyond params.outcomeThreshold. `reliability` is the level of the data behind the
 * value; left out, the value is taken as reliable.
 */
export function outcomeLevelOf(
  successValue: number,
  baseline: number,
  params: Pick<MatchupParams, 'outcomeThreshold'>,
  reliability?: Reliability,
): OutcomeLevel {
  const distanceTenths = toTenths(successValue) - toTenths(baseline);
  const thresholdTenths = params.outcomeThreshold * 10;
  const size = Math.abs(distanceTenths);
  let level: OutcomeIntensity = 0;
  if (Number.isFinite(size) && thresholdTenths >= 0) {
    for (let index = 0; index < OUTCOME_LEVEL_STEPS.length; index += 1) {
      if (size > thresholdTenths * OUTCOME_LEVEL_STEPS[index] + COMPARE_EPSILON) level = (index + 1) as OutcomeIntensity;
    }
  }
  const tone: PhaseOutcome = level === 0 ? 'neutral' : distanceTenths > 0 ? 'positive' : 'negative';
  return { tone, level, lowReliability: reliability === 'low' };
}

export type PhaseAction = 'receiving' | 'serving';

/** Where the role of a slot comes from: the player's own role, the system's role sequence, or nowhere. */
export type RoleSource = 'player' | 'system' | 'unknown';

export interface PhaseSlot {
  /** Position in the rotation at the start of the rally (before any exchange). */
  courtPosition: CourtPos;
  playerKey: string | null;
  role: RoleGroup | null;
  roleSource: RoleSource;
}

export interface NetPlayer {
  playerKey: string | null;
  role: RoleGroup;
}

export interface PhaseSchemeDot extends SchemeDot {
  playerKey: string | null;
}

export interface PhaseScheme {
  kind: SchemeKind;
  dots: PhaseSchemeDot[];
}

export interface PhaseSide {
  team: TeamId;
  rotation: RotationIndex;
  setterPosition: CourtPos;
  action: PhaseAction;
  /**
   * The six players at the start of the rally, court positions 1..6 in this order: the usual
   * lineup of the rotation in the rallies of this action (usualLineupServing for the serving
   * side, usualLineupReceiving for the receiving one, so the libero is where he really stands),
   * with the most frequent front row of the rotation. Player keys are null when the team has no
   * lineup. Only when the served rallies have no lineup of their own: if position 1 is then empty
   * or a libero, the server of the rotation is put there.
   */
  slots: PhaseSlot[];
  /** The server of the rotation (profile), only for the serving side. */
  serverKey: string | null;
  /** Reception scheme of the receiving side, defence scheme of the serving side; null with no provider or no scheme. */
  scheme: PhaseScheme | null;
  /**
   * Front row AFTER the exchange at the net, by role (see netPositionOfRole). A place is missing
   * when the role of its player is unknown, or when two front-row players claim the same place.
   */
  net: Partial<Record<NetPosition, NetPlayer>>;
  /** The setter is in the front row (setter position 2, 3 or 4): the team has two attackers at the net. */
  setterInFront: boolean;
  /** Back-row players (positions 1, 6, 5 in this order) who can attack from the second line: outside hitters and opposites. */
  backRowAttackers: string[];
  /**
   * How the front-row roles are known: 'player' when all three come from the players, 'system'
   * when at least one comes from the system's role sequence, 'unknown' when at least one is missing.
   */
  roleSource: RoleSource;
}

/** Two players facing each other at the net after the exchange. Read it both ways: each attacks into the other's block. */
export interface NetPair {
  aPos: NetPosition;
  bPos: NetPosition;
  aKey: string | null;
  bKey: string | null;
  aRole: RoleGroup;
  bRole: RoleGroup;
}

export interface PhaseTitleParams {
  aName: string;
  bName: string;
  aSetterPosition: CourtPos;
  bSetterPosition: CourtPos;
  /** BP for the serving team, CP for the receiving one. */
  aPhase: 'BP' | 'CP';
  bPhase: 'BP' | 'CP';
}

export interface PhaseReliability {
  level: Reliability;
  /** The smaller of the two samples behind the phase: rallies of A on its side (cp or bp) and of B on the opposite side. */
  rallies: number;
}

export interface MatchupPhase extends PhaseStep {
  /** For a title such as "P4: Team A in BP - P1: Team B in CP". */
  titleParams: PhaseTitleParams;
  /** pRally of A * 100, one decimal. */
  successA: number;
  /** Neutral value of the phase, one decimal: m * 100 when A receives, (1 - m) * 100 when A serves. */
  baseline: number;
  /** Positive / negative only when successA is farther from the baseline than params.outcomeThreshold. */
  outcome: PhaseOutcome;
  /** The same outcome with its intensity (outcomeLevelOf): what the wheel, the court and the phase list paint. */
  level: OutcomeLevel;
  reliability: PhaseReliability;
  /** Expected rallies played in the phase during the set. */
  visits: number;
  sides: { A: PhaseSide; B: PhaseSide };
  /** One entry for each net place where both players are known, in the order A4, A3, A2. */
  pairs: NetPair[];
  /** Pros and cons from the point of view of A (keys "matchup.phase.*"). */
  messages: MatchupMessage[];
}

interface KeyEncounterBase {
  /** Sum of the visits of the phases where the encounter happens: expected rallies. */
  visits: number;
  /** Math.round(visits): the "N times" of the sentence. */
  n: number;
  /** Indexes of the phases where it happens. */
  phases: number[];
  /** Ready-made sentence (keys "matchup.encounter.*"), tone from the point of view of A. */
  message: MatchupMessage;
}

/** A player attacks in front of a blocker. `team` is the attacker's team. A setter is never listed as the attacker. */
export interface AttackerVsBlockerEncounter extends KeyEncounterBase {
  kind: 'attackerVsBlocker';
  team: TeamId;
  attackerKey: string;
  blockerKey: string;
  attackerRole: RoleGroup;
  blockerRole: RoleGroup;
  attackerPos: NetPosition;
  blockerPos: NetPosition;
}

/** A server serves against a rotation of the other team. `team` is the server's team; visits = expected serves. */
export interface ServerVsRotationEncounter extends KeyEncounterBase {
  kind: 'serverVsRotation';
  team: TeamId;
  serverKey: string;
  ownRotation: RotationIndex;
  againstRotation: RotationIndex;
  ownSetterPosition: CourtPos;
  againstSetterPosition: CourtPos;
}

/** The setter of `team` is in the front row while the other team has three attackers at the net (its setter in the back row). */
export interface SetterFrontEncounter extends KeyEncounterBase {
  kind: 'setterFrontVsAttackers';
  team: TeamId;
}

export type KeyEncounter = AttackerVsBlockerEncounter | ServerVsRotationEncounter | SetterFrontEncounter;

/** A row of "who serves against whom": with the start and the first serve fixed, a rotation always serves against one rotation. */
export interface ServerRow {
  team: TeamId;
  /** The phase (0..11) in which the team serves in this rotation. */
  phaseIndex: number;
  ownRotation: RotationIndex;
  /** The rotation of the other team that receives these serves. */
  againstRotation: RotationIndex;
  serverKey: string | null;
  /** Serve efficiency of the server in the rotation (ratio, as in the profile); null when unknown or below the minimum serves. */
  serverEfficiency: number | null;
  serverMeetsMinimum: boolean;
  /** Serves of the named server in the rotation; with no named server, every serve recorded in the rotation. */
  servesInRotation: number;
  /** Reception efficiency of the receiving rotation (ratio); null with no receptions. */
  againstReceptionEfficiency: number | null;
  /** Adjusted side-out rate of the receiving rotation, 0..1. */
  againstCp: number;
  /** Expected serves from this rotation in the set (visits of the phase). */
  visits: number;
}

/**
 * The Systems of each team (reception and defence schemes, role sequence): the app assigns them
 * team by team, so each side reads its own. A team with no entry here uses params.scheme.
 */
export interface MatchupSchemes {
  A?: SchemeProvider;
  B?: SchemeProvider;
}

export interface AnalyzeMatchupInput {
  A: TeamProfile;
  B: TeamProfile;
  ra0: RotationIndex;
  rb0: RotationIndex;
  aServesFirst: boolean;
  params: MatchupParams;
  /** The systems of the two teams, when they are not the same one (see MatchupSchemes). */
  schemes?: MatchupSchemes;
  /** 25 by default, 15 for the tie-break. */
  target?: number;
  names?: { A: string; B: string };
}

export interface MatchupAnalysis {
  ra0: RotationIndex;
  rb0: RotationIndex;
  aServesFirst: boolean;
  target: number;
  names: { A: string; B: string };
  /** Probability that A wins the set, 0..1 (same value as setWinProb). */
  winProbA: number;
  /** Expected rallies of the set: the sum of the visits of the 12 phases. */
  expectedRallies: number;
  /** Always 12, in the order of phaseSequence. */
  phases: MatchupPhase[];
  /** Sorted by n, then visits, descending. */
  keyEncounters: KeyEncounter[];
  /** Six rows for each team, in the order the rotations serve. */
  serverTable: { A: ServerRow[]; B: ServerRow[] };
  /** Sentences about the whole set (keys "matchup.set.*"). */
  messages: MatchupMessage[];
}

const COURT_POSITIONS: readonly CourtPos[] = [1, 2, 3, 4, 5, 6];
const FRONT_ROW: readonly CourtPos[] = [4, 3, 2];
const BACK_ROW: readonly CourtPos[] = [1, 6, 5];
const COMPARE_EPSILON = 1e-9;

const toTenths = (value: number): number => Math.round(value * 10);
const roundToOneDecimal = (value: number): number => toTenths(value) / 10;
const percent = (ratio: number): number => roundToOneDecimal(ratio * 100);
const jerseyOf = (players: MatchupPlayers, key: string): string => players[key]?.jersey ?? key;

function buildSide(
  team: TeamId,
  profile: TeamProfile,
  rotation: RotationIndex,
  action: PhaseAction,
  /** The system of this team; undefined when it has none. */
  scheme: SchemeProvider | undefined,
): PhaseSide {
  const setterPosition = setterPositionOfRotation(rotation);
  const rotationProfile = profile.rotations[rotation];
  const systemRoles = scheme?.roleByPosition?.(setterPosition) ?? null;
  const serverKey = action === 'serving' ? rotationProfile.server?.playerKey ?? null : null;

  // The six of the rallies of this action: the back row is not the same when the team serves and
  // when it receives (libero in or out), the front row is the most frequent one of the rotation.
  const usual = action === 'serving' ? rotationProfile.usualLineupServing : rotationProfile.usualLineupReceiving;
  const keys: Array<string | null> = COURT_POSITIONS.map((position) => usual?.slots[position - 1] ?? null);
  // Fallback, for a team whose served rallies have no lineup of their own (the lineup then comes from the received ones).
  if (serverKey !== null && !keys.includes(serverKey)) {
    const inZoneOne = keys[0];
    if (inZoneOne === null || profile.players[inZoneOne]?.role === 'libero') keys[0] = serverKey;
  }

  const slots = COURT_POSITIONS.map((courtPosition, index): PhaseSlot => {
    const playerKey = keys[index];
    const playerRole = playerKey !== null ? profile.players[playerKey]?.role ?? null : null;
    if (playerRole !== null) return { courtPosition, playerKey, role: playerRole, roleSource: 'player' };
    const systemRole = systemRoles?.[courtPosition] ?? null;
    return { courtPosition, playerKey, role: systemRole, roleSource: systemRole !== null ? 'system' : 'unknown' };
  });
  const slotAt = (position: CourtPos): PhaseSlot => slots[position - 1];

  const frontSlots = FRONT_ROW.map(slotAt);
  const net: Partial<Record<NetPosition, NetPlayer>> = {};
  for (const place of NET_POSITIONS) {
    const claimants = frontSlots.filter((slot) => netPositionOfRole(slot.role) === place);
    const only = claimants.length === 1 ? claimants[0] : null;
    if (only && only.role !== null) net[place] = { playerKey: only.playerKey, role: only.role };
  }

  const kind: SchemeKind = action === 'receiving' ? 'reception' : 'defense';
  const dots = scheme?.dots(kind, setterPosition) ?? null;

  return {
    team,
    rotation,
    setterPosition,
    action,
    slots,
    serverKey,
    scheme: dots ? { kind, dots: dots.map((dot) => ({ ...dot, playerKey: slots[dot.courtPosition - 1]?.playerKey ?? null })) } : null,
    net,
    setterInFront: FRONT_ROW.includes(setterPosition),
    backRowAttackers: BACK_ROW.map(slotAt)
      .filter((slot) => slot.role === 'outside' || slot.role === 'opposite')
      .flatMap((slot) => (slot.playerKey !== null ? [slot.playerKey] : [])),
    roleSource: frontSlots.some((slot) => slot.roleSource === 'unknown')
      ? 'unknown'
      : frontSlots.some((slot) => slot.roleSource === 'system') ? 'system' : 'player',
  };
}

function buildPairs(a: PhaseSide, b: PhaseSide): NetPair[] {
  const pairs: NetPair[] = [];
  for (const aPos of NET_POSITIONS) {
    const bPos = facingNetPosition(aPos);
    const aPlayer = a.net[aPos];
    const bPlayer = b.net[bPos];
    if (!aPlayer || !bPlayer) continue;
    pairs.push({ aPos, bPos, aKey: aPlayer.playerKey, bKey: bPlayer.playerKey, aRole: aPlayer.role, bRole: bPlayer.role });
  }
  return pairs;
}

/** Strong / weak / neutral of an efficiency against the team's own value; null when it cannot be judged. */
function efficiencyLabel(
  value: number | null,
  teamValue: number | null,
  sample: number,
  minimum: number,
  threshold: number,
): StrengthLabel | null {
  if (value === null || teamValue === null || sample < minimum) return null;
  return labelOfDeviation(value - teamValue, threshold);
}

interface PhaseContext {
  step: PhaseStep;
  A: TeamProfile;
  B: TeamProfile;
  sideA: PhaseSide;
  sideB: PhaseSide;
  names: { A: string; B: string };
  params: MatchupParams;
  successA: number;
  baseline: number;
  outcome: PhaseOutcome;
}

function topAttackerMessage(
  own: boolean,
  top: TopAttacker,
  attackSide: PhaseSide,
  blockSide: PhaseSide,
  attackPlayers: MatchupPlayers,
  blockPlayers: MatchupPlayers,
  names: { A: string; B: string },
): MatchupMessage {
  const group = own ? 'ownTop' : 'opponentTop';
  const base = {
    aName: names.A,
    bName: names.B,
    attackerKey: top.playerKey,
    attackerJersey: jerseyOf(attackPlayers, top.playerKey),
    efficiency: percent(top.efficiency),
    share: percent(top.share),
    attacks: top.attacks,
  };
  const netPosition = NET_POSITIONS.find((place) => attackSide.net[place]?.playerKey === top.playerKey);
  if (netPosition !== undefined) {
    const blockerNetPosition = facingNetPosition(netPosition);
    const blocker = blockSide.net[blockerNetPosition];
    if (blocker && blocker.playerKey !== null) {
      const againstSetter = blocker.role === 'setter';
      return matchupMessage(`matchup.phase.attack.${group}.vsBlocker`, againstSetter ? (own ? 'pro' : 'con') : 'info', {
        ...base,
        netPosition,
        blockerKey: blocker.playerKey,
        blockerJersey: jerseyOf(blockPlayers, blocker.playerKey),
        blockerRole: blocker.role,
        blockerNetPosition,
      });
    }
    return matchupMessage(`matchup.phase.attack.${group}.unmatched`, 'info', base);
  }
  const inBackRow = attackSide.slots.some((slot) => BACK_ROW.includes(slot.courtPosition) && slot.playerKey === top.playerKey);
  return matchupMessage(`matchup.phase.attack.${group}.${inBackRow ? 'backRow' : 'unmatched'}`, 'info', base);
}

function buildPhaseMessages(context: PhaseContext): MatchupMessage[] {
  const { step, A, B, sideA, sideB, names, params, successA, baseline, outcome } = context;
  const messages: MatchupMessage[] = [];
  const rotA = A.rotations[step.ra];
  const rotB = B.rotations[step.rb];
  const aSetterPosition = sideA.setterPosition;
  const bSetterPosition = sideB.setterPosition;
  const aSide = step.aServes ? 'bp' : 'cp';
  const bSide = step.aServes ? 'cp' : 'bp';

  // 1. Level of A in the phase against the baseline.
  const level = outcome === 'positive' ? 'above' : outcome === 'negative' ? 'below' : 'level';
  messages.push(matchupMessage(
    `matchup.phase.${aSide}.${level}`,
    outcome === 'positive' ? 'pro' : outcome === 'negative' ? 'con' : 'info',
    {
      aName: names.A,
      bName: names.B,
      aSetterPosition,
      bSetterPosition,
      success: successA,
      baseline,
      delta: (toTenths(successA) - toTenths(baseline)) / 10,
    },
  ));

  // 2. Strong / weak rotations of each team on the side they play (labels of the profiles).
  const rotationFacts = (rotation: RotationProfile, team: TeamProfile, side: 'cp' | 'bp') => ({
    side,
    rate: percent(side === 'cp' ? rotation.cp : rotation.bp),
    teamRate: percent(side === 'cp' ? team.cpAverage : team.bpAverage),
    rallies: side === 'cp' ? rotation.cpRallies : rotation.bpRallies,
  });
  const aLabel = rotA.label[aSide];
  if (aLabel !== 'neutral') {
    messages.push(matchupMessage(`matchup.phase.ownRotation.${aLabel}`, aLabel === 'strong' ? 'pro' : 'con', {
      aName: names.A,
      aSetterPosition,
      ...rotationFacts(rotA, A, aSide),
    }));
  }
  const bLabel = rotB.label[bSide];
  if (bLabel !== 'neutral') {
    messages.push(matchupMessage(`matchup.phase.opponentRotation.${bLabel}`, bLabel === 'strong' ? 'con' : 'pro', {
      bName: names.B,
      bSetterPosition,
      ...rotationFacts(rotB, B, bSide),
    }));
  }

  // 3. Who serves against whom, the server against his own team, the reception against its own team.
  const servingOwn = step.aServes;
  const servingTeam = servingOwn ? A : B;
  const receivingTeam = servingOwn ? B : A;
  const servingRotation = servingOwn ? rotA : rotB;
  const receivingRotation = servingOwn ? rotB : rotA;
  const server = servingRotation.server;

  if (server) {
    messages.push(matchupMessage(servingOwn ? 'matchup.phase.server.own' : 'matchup.phase.server.opponent', 'info', {
      aName: names.A,
      bName: names.B,
      serverKey: server.playerKey,
      serverJersey: jerseyOf(servingTeam.players, server.playerKey),
      aSetterPosition,
      bSetterPosition,
    }));
  }

  const teamServeEfficiency = servingTeam.teamSkills.serve.efficiency;
  const teamReceptionEfficiency = receivingTeam.teamSkills.reception.efficiency;
  const receptionEfficiency = receivingRotation.reception.efficiency;
  const serveLabel = server && server.meetsMinimum
    ? efficiencyLabel(server.efficiency, teamServeEfficiency, server.serves, params.minServes, params.labelThreshold)
    : null;
  const receptionLabel = efficiencyLabel(
    receptionEfficiency,
    teamReceptionEfficiency,
    receivingRotation.reception.n,
    params.minRalliesForLabel,
    params.labelThreshold,
  );
  const duel = serveLabel === 'strong' && receptionLabel === 'weak'
    ? 'edge'
    : serveLabel === 'weak' && receptionLabel === 'strong' ? 'handicap' : null;

  if (
    duel !== null && server && server.efficiency !== null && teamServeEfficiency !== null
    && receptionEfficiency !== null && teamReceptionEfficiency !== null
  ) {
    // The serving team has the edge when its strong server meets a weak reception.
    const goodForA = (duel === 'edge') === servingOwn;
    const key = servingOwn
      ? (duel === 'edge' ? 'matchup.phase.serveDuel.ownEdge' : 'matchup.phase.serveDuel.ownHandicap')
      : (duel === 'edge' ? 'matchup.phase.serveDuel.opponentEdge' : 'matchup.phase.serveDuel.opponentHandicap');
    messages.push(matchupMessage(key, goodForA ? 'pro' : 'con', {
      aName: names.A,
      bName: names.B,
      aSetterPosition,
      bSetterPosition,
      serverKey: server.playerKey,
      serverJersey: jerseyOf(servingTeam.players, server.playerKey),
      serverEfficiency: percent(server.efficiency),
      teamServeEfficiency: percent(teamServeEfficiency),
      serves: server.serves,
      receptionEfficiency: percent(receptionEfficiency),
      teamReceptionEfficiency: percent(teamReceptionEfficiency),
      receptions: receivingRotation.reception.n,
    }));
  } else {
    if (server && server.efficiency !== null && teamServeEfficiency !== null && (serveLabel === 'strong' || serveLabel === 'weak')) {
      const facts = {
        serverKey: server.playerKey,
        serverJersey: jerseyOf(servingTeam.players, server.playerKey),
        efficiency: percent(server.efficiency),
        teamEfficiency: percent(teamServeEfficiency),
        serves: server.serves,
      };
      if (servingOwn) {
        messages.push(matchupMessage(
          serveLabel === 'strong' ? 'matchup.phase.serve.ownStrong' : 'matchup.phase.serve.ownWeak',
          serveLabel === 'strong' ? 'pro' : 'con',
          { aName: names.A, aSetterPosition, ...facts },
        ));
      } else {
        messages.push(matchupMessage(
          serveLabel === 'strong' ? 'matchup.phase.serve.opponentStrong' : 'matchup.phase.serve.opponentWeak',
          serveLabel === 'strong' ? 'con' : 'pro',
          { bName: names.B, bSetterPosition, ...facts },
        ));
      }
    }
    if (receptionEfficiency !== null && teamReceptionEfficiency !== null && (receptionLabel === 'strong' || receptionLabel === 'weak')) {
      const facts = {
        efficiency: percent(receptionEfficiency),
        teamEfficiency: percent(teamReceptionEfficiency),
        receptions: receivingRotation.reception.n,
      };
      if (servingOwn) {
        messages.push(matchupMessage(
          receptionLabel === 'strong' ? 'matchup.phase.reception.opponentGood' : 'matchup.phase.reception.opponentWeak',
          receptionLabel === 'strong' ? 'con' : 'pro',
          { bName: names.B, bSetterPosition, ...facts },
        ));
      } else {
        messages.push(matchupMessage(
          receptionLabel === 'strong' ? 'matchup.phase.reception.ownGood' : 'matchup.phase.reception.ownWeak',
          receptionLabel === 'strong' ? 'pro' : 'con',
          { aName: names.A, aSetterPosition, ...facts },
        ));
      }
    }
  }

  // 4. The strong point of each team against the blocker in front of him.
  if (rotA.topAttacker) messages.push(topAttackerMessage(true, rotA.topAttacker, sideA, sideB, A.players, B.players, names));
  if (rotB.topAttacker) messages.push(topAttackerMessage(false, rotB.topAttacker, sideB, sideA, B.players, A.players, names));

  // 5. Setter in the front row.
  if (sideA.setterInFront || sideB.setterInFront) {
    const setterParams = { aName: names.A, bName: names.B, aSetterPosition, bSetterPosition };
    if (sideA.setterInFront && sideB.setterInFront) messages.push(matchupMessage('matchup.phase.setter.bothFront', 'info', setterParams));
    else if (sideA.setterInFront) messages.push(matchupMessage('matchup.phase.setter.ownFront', 'con', setterParams));
    else messages.push(matchupMessage('matchup.phase.setter.opponentFront', 'pro', setterParams));
  }

  return messages;
}

const ENCOUNTER_KIND_ORDER: Record<KeyEncounter['kind'], number> = {
  attackerVsBlocker: 0,
  serverVsRotation: 1,
  setterFrontVsAttackers: 2,
};

function encounterIdentity(encounter: KeyEncounter): string {
  if (encounter.kind === 'attackerVsBlocker') return `${encounter.attackerKey}\u0000${encounter.blockerKey}`;
  if (encounter.kind === 'serverVsRotation') return `${encounter.ownRotation}\u0000${encounter.serverKey}`;
  return '';
}

function compareEncounters(a: KeyEncounter, b: KeyEncounter): number {
  if (a.n !== b.n) return b.n - a.n;
  if (Math.abs(a.visits - b.visits) > COMPARE_EPSILON) return b.visits - a.visits;
  if (a.kind !== b.kind) return ENCOUNTER_KIND_ORDER[a.kind] - ENCOUNTER_KIND_ORDER[b.kind];
  if (a.team !== b.team) return a.team === 'A' ? -1 : 1;
  const aId = encounterIdentity(a);
  const bId = encounterIdentity(b);
  return aId < bId ? -1 : aId > bId ? 1 : 0;
}

interface EncounterTally<T> {
  facts: T;
  visits: number;
  phases: number[];
}

function addToTally<T>(map: Map<string, EncounterTally<T>>, id: string, facts: T, phase: MatchupPhase): void {
  const entry = map.get(id);
  if (entry) {
    entry.visits += phase.visits;
    entry.phases.push(phase.index);
  } else {
    map.set(id, { facts, visits: phase.visits, phases: [phase.index] });
  }
}

type AttackerFacts = Pick<
  AttackerVsBlockerEncounter,
  'team' | 'attackerKey' | 'blockerKey' | 'attackerRole' | 'blockerRole' | 'attackerPos' | 'blockerPos'
>;

function buildKeyEncounters(
  phases: readonly MatchupPhase[],
  A: TeamProfile,
  B: TeamProfile,
  names: { A: string; B: string },
): KeyEncounter[] {
  const encounters: KeyEncounter[] = [];
  const playersOf = (team: TeamId): MatchupPlayers => (team === 'A' ? A.players : B.players);

  // Attacker in front of a blocker: both directions of every pair, never with a setter as the attacker.
  const duels = new Map<string, EncounterTally<AttackerFacts>>();
  for (const phase of phases) {
    for (const pair of phase.pairs) {
      if (pair.aKey === null || pair.bKey === null) continue;
      if (pair.aRole !== 'setter') {
        addToTally(duels, `A\u0000${pair.aKey}\u0000${pair.bKey}`, {
          team: 'A', attackerKey: pair.aKey, blockerKey: pair.bKey,
          attackerRole: pair.aRole, blockerRole: pair.bRole, attackerPos: pair.aPos, blockerPos: pair.bPos,
        }, phase);
      }
      if (pair.bRole !== 'setter') {
        addToTally(duels, `B\u0000${pair.bKey}\u0000${pair.aKey}`, {
          team: 'B', attackerKey: pair.bKey, blockerKey: pair.aKey,
          attackerRole: pair.bRole, blockerRole: pair.aRole, attackerPos: pair.bPos, blockerPos: pair.aPos,
        }, phase);
      }
    }
  }
  for (const { facts, visits, phases: phaseIndexes } of duels.values()) {
    const n = Math.round(visits);
    const againstSetter = facts.blockerRole === 'setter';
    encounters.push({
      kind: 'attackerVsBlocker',
      ...facts,
      visits,
      n,
      phases: phaseIndexes,
      message: matchupMessage('matchup.encounter.attackerVsBlocker', againstSetter ? (facts.team === 'A' ? 'pro' : 'con') : 'info', {
        aName: names.A,
        bName: names.B,
        team: facts.team,
        attackerKey: facts.attackerKey,
        attackerJersey: jerseyOf(playersOf(facts.team), facts.attackerKey),
        blockerKey: facts.blockerKey,
        blockerJersey: jerseyOf(playersOf(facts.team === 'A' ? 'B' : 'A'), facts.blockerKey),
        blockerRole: facts.blockerRole,
        attackerNetPosition: facts.attackerPos,
        blockerNetPosition: facts.blockerPos,
        n,
      }),
    });
  }

  // Server against the rotation that receives him: one for each serving phase with a known server.
  for (const phase of phases) {
    const team: TeamId = phase.aServes ? 'A' : 'B';
    const serving = phase.sides[team];
    const receiving = phase.sides[team === 'A' ? 'B' : 'A'];
    if (serving.serverKey === null) continue;
    const n = Math.round(phase.visits);
    encounters.push({
      kind: 'serverVsRotation',
      team,
      serverKey: serving.serverKey,
      ownRotation: serving.rotation,
      againstRotation: receiving.rotation,
      ownSetterPosition: serving.setterPosition,
      againstSetterPosition: receiving.setterPosition,
      visits: phase.visits,
      n,
      phases: [phase.index],
      message: matchupMessage('matchup.encounter.serverVsRotation', 'info', {
        aName: names.A,
        bName: names.B,
        team,
        serverKey: serving.serverKey,
        serverJersey: jerseyOf(playersOf(team), serving.serverKey),
        ownSetterPosition: serving.setterPosition,
        againstSetterPosition: receiving.setterPosition,
        n,
      }),
    });
  }

  // Setter in the front row against three attackers at the net.
  for (const team of ['A', 'B'] as const) {
    const other: TeamId = team === 'A' ? 'B' : 'A';
    const exposed = phases.filter((phase) => phase.sides[team].setterInFront && !phase.sides[other].setterInFront);
    if (exposed.length === 0) continue;
    const visits = exposed.reduce((sum, phase) => sum + phase.visits, 0);
    const n = Math.round(visits);
    encounters.push({
      kind: 'setterFrontVsAttackers',
      team,
      visits,
      n,
      phases: exposed.map((phase) => phase.index),
      message: matchupMessage('matchup.encounter.setterFrontVsAttackers', team === 'A' ? 'con' : 'pro', {
        aName: names.A,
        bName: names.B,
        team,
        phases: exposed.length,
        n,
      }),
    });
  }

  return encounters.sort(compareEncounters);
}

function buildServerTable(phases: readonly MatchupPhase[], A: TeamProfile, B: TeamProfile): { A: ServerRow[]; B: ServerRow[] } {
  const table: { A: ServerRow[]; B: ServerRow[] } = { A: [], B: [] };
  for (const phase of phases) {
    const team: TeamId = phase.aServes ? 'A' : 'B';
    const servingRotation = (team === 'A' ? A : B).rotations[team === 'A' ? phase.ra : phase.rb];
    const receivingRotation = (team === 'A' ? B : A).rotations[team === 'A' ? phase.rb : phase.ra];
    const server = servingRotation.server;
    table[team].push({
      team,
      phaseIndex: phase.index,
      ownRotation: servingRotation.rotation,
      againstRotation: receivingRotation.rotation,
      serverKey: server?.playerKey ?? null,
      serverEfficiency: server?.efficiency ?? null,
      serverMeetsMinimum: server?.meetsMinimum ?? false,
      servesInRotation: server ? server.serves : servingRotation.serve.n,
      againstReceptionEfficiency: receivingRotation.reception.efficiency,
      againstCp: receivingRotation.cp,
      visits: phase.visits,
    });
  }
  return table;
}

function buildSetMessages(
  analysis: Pick<MatchupAnalysis, 'ra0' | 'rb0' | 'aServesFirst' | 'target' | 'names' | 'winProbA' | 'expectedRallies' | 'phases'>,
  params: MatchupParams,
): MatchupMessage[] {
  const messages: MatchupMessage[] = [];
  const winProbability = percent(analysis.winProbA);
  const distanceTenths = toTenths(winProbability) - 500;
  const thresholdTenths = params.outcomeThreshold * 10;
  messages.push(matchupMessage(
    'matchup.set.winProbability',
    distanceTenths > thresholdTenths + COMPARE_EPSILON ? 'pro' : distanceTenths < -thresholdTenths - COMPARE_EPSILON ? 'con' : 'info',
    {
      aName: analysis.names.A,
      bName: analysis.names.B,
      winProbability,
      aSetterPosition: setterPositionOfRotation(analysis.ra0),
      bSetterPosition: setterPositionOfRotation(analysis.rb0),
      firstServe: analysis.aServesFirst ? 'A' : 'B',
      target: analysis.target,
    },
  ));
  messages.push(matchupMessage('matchup.set.expectedRallies', 'info', {
    rallies: Math.round(analysis.expectedRallies),
    target: analysis.target,
  }));
  const low = analysis.phases.filter((phase) => phase.reliability.level === 'low');
  if (low.length > 0) {
    const lowVisits = low.reduce((sum, phase) => sum + phase.visits, 0);
    messages.push(matchupMessage('matchup.set.lowReliability', 'info', {
      lowPhases: low.length,
      phases: analysis.phases.length,
      ralliesShare: analysis.expectedRallies > 0 ? percent(lowVisits / analysis.expectedRallies) : 0,
    }));
  }
  return messages;
}

/**
 * Full analysis of a matchup: A starts in `ra0`, B in `rb0`, and `aServesFirst` tells who serves
 * the first rally. The rates of the two profiles are used as they are (already shrunk); the
 * reference side-out rate m is params.referenceCp. Each team reads its own system from
 * input.schemes (or the shared params.scheme).
 */
export function analyzeMatchup(input: AnalyzeMatchupInput): MatchupAnalysis {
  const { A, B, ra0, rb0, aServesFirst, params } = input;
  const target = input.target ?? 25;
  const names = { A: input.names?.A ?? 'A', B: input.names?.B ?? 'B' };
  const m = params.referenceCp;
  const simulation = simulateSet(A, B, ra0, rb0, aServesFirst, m, target);
  const schemeA = input.schemes?.A ?? params.scheme;
  const schemeB = input.schemes?.B ?? params.scheme;

  const phases = phaseSequence(ra0, rb0, aServesFirst).map((step): MatchupPhase => {
    const sideA = buildSide('A', A, step.ra, step.aServes ? 'serving' : 'receiving', schemeA);
    const sideB = buildSide('B', B, step.rb, step.aServes ? 'receiving' : 'serving', schemeB);
    const successTenths = toTenths(pRally(A, B, step.ra, step.rb, step.aServes, m) * 100);
    const baselineTenths = toTenths((step.aServes ? 1 - m : m) * 100);
    const successA = successTenths / 10;
    const baseline = baselineTenths / 10;
    const rotA = A.rotations[step.ra];
    const rotB = B.rotations[step.rb];
    const rallies = step.aServes ? Math.min(rotA.bpRallies, rotB.cpRallies) : Math.min(rotA.cpRallies, rotB.bpRallies);
    const reliability = reliabilityOf(rallies, params);
    const level = outcomeLevelOf(successA, baseline, params, reliability);
    const outcome = level.tone;
    return {
      ...step,
      titleParams: {
        aName: names.A,
        bName: names.B,
        aSetterPosition: sideA.setterPosition,
        bSetterPosition: sideB.setterPosition,
        aPhase: step.aServes ? 'BP' : 'CP',
        bPhase: step.aServes ? 'CP' : 'BP',
      },
      successA,
      baseline,
      outcome,
      level,
      reliability: { level: reliability, rallies },
      visits: simulation.visits[step.ra][step.rb][step.aServes ? 1 : 0],
      sides: { A: sideA, B: sideB },
      pairs: buildPairs(sideA, sideB),
      messages: buildPhaseMessages({ step, A, B, sideA, sideB, names, params, successA, baseline, outcome }),
    };
  });

  const core = {
    ra0,
    rb0,
    aServesFirst,
    target,
    names,
    winProbA: simulation.winProbA,
    expectedRallies: simulation.expectedRallies,
    phases,
  };
  return {
    ...core,
    keyEncounters: buildKeyEncounters(phases, A, B, names),
    serverTable: buildServerTable(phases, A, B),
    messages: buildSetMessages(core, params),
  };
}
