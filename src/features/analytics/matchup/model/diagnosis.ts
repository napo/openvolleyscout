// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Text content of the shared "Diagnosis" block, as data: strong and weak points of a team by
// rotation, the proposals of "avoid" constraints, and the recommended start with an alternative.
// Nothing is written in a language here: every sentence is a MatchupMessage { key, params, tone }
// and DIAGNOSIS_MESSAGE_KEYS lists each key with the exact names of its params.
//
// Units inside the messages: every rate, efficiency, success value and win probability is a number
// 0..100 with one decimal (efficiencies that subtract errors can be negative); differences are
// percentage points with one decimal; `n` values are whole expected rallies. The structured
// helpers (dangerousServersOf, sufferingReceptionRotationsOf) keep the units of profile.ts (ratios).
//
// Unknown data is never invented: a sentence whose data is missing (a team not scouted by player,
// a rotation never played) is simply not produced.
//
// Pure module: no React, no browser APIs, no randomness, no dates.

import { bestServerOf } from './constraints';
import type { AvoidServerConstraint, StartConstraintResult, StartEvaluation } from './constraints';
import type { MatchupPhase, ServerRow } from './incastro';
import { labelOfDeviation, weakReceptionRotations } from './profile';
import type { TeamProfile, WeakReceptionRotation } from './profile';
import { ROTATION_INDEXES, setterPositionOfRotation } from './types';
import type { CourtPos, MatchupMessage, MatchupParams, MatchupPlayers, RotationIndex, StrengthLabel, TeamId } from './types';

// ---------------------------------------------------------------------------------------------
// Catalogue of the message keys
// ---------------------------------------------------------------------------------------------

const TEAM_CP_PARAMS = ['team', 'cp', 'reference', 'rallies'] as const;
const TEAM_BP_PARAMS = ['team', 'bp', 'reference', 'rallies'] as const;
const ROTATION_CP_PARAMS = ['team', 'setterPosition', 'cp', 'teamCp', 'rallies'] as const;
const ROTATION_BP_PARAMS = ['team', 'setterPosition', 'bp', 'teamBp', 'rallies'] as const;
const WEAK_RECEPTION_PARAMS = ['team', 'setterPosition', 'cp', 'teamCp', 'rallies', 'rank'] as const;
const START_PARAMS = ['start', 'winProbability', 'otherStart', 'deltaPoints'] as const;
const CONSTRAINT_REASON_PARAMS = ['start', 'otherStart', 'constraintId', 'priority', 'n', 'otherN'] as const;
const CONSTRAINT_PLAYERS_PARAMS = ['myKey', 'myJersey', 'theirKey', 'theirJersey'] as const;
const CONSTRAINT_SERVER_PARAMS = ['serverKey', 'serverJersey', 'rotations'] as const;

/**
 * Every sentence of the diagnosis (prefix "matchup.diagnosis."): key -> names of the params.
 *
 * Conventions of the params:
 *  - team: "A" or "B", the team the sentence is about (the UI puts the name).
 *  - setterPosition and every xxxSetterPosition: the P number 1..6 of a rotation.
 *  - start / otherStart: the P number of a start of team A, and of the start it is compared with.
 *  - cp / bp in the team sentences are RAW rates (wins / rallies), with `rallies` as the sample;
 *    teamCp / teamBp are the raw rates of the team over every rotation.
 *  - xxxKey is the stable player key, xxxJersey the shirt number as text (the key when unknown).
 *  - n / otherN: expected rallies of the set (whole numbers), in the start and in the compared one.
 *
 * Tone:
 *  - sentences of buildTeamDiagnosis describe `team` itself: "pro" is a strength of that team,
 *    "con" a weakness, "info" a plain fact. The UI decides whether a strength of B is bad news.
 *  - proposals, recommendation and reasons are written for team A: "pro" is good for A.
 */
export const DIAGNOSIS_MESSAGE_KEYS = {
  // --- buildTeamDiagnosis -----------------------------------------------------------------
  // The team's raw side-out rate over every rotation against the reference m of the context (pro above, con below).
  'matchup.diagnosis.teamCpAbove': TEAM_CP_PARAMS,
  'matchup.diagnosis.teamCpBelow': TEAM_CP_PARAMS,
  // The team's raw break-point rate against 100 - m (what an average team wins when it serves).
  'matchup.diagnosis.teamBpAbove': TEAM_BP_PARAMS,
  'matchup.diagnosis.teamBpBelow': TEAM_BP_PARAMS,
  // A rotation labelled strong (pro) or weak (con) by the profile, when the team receives (cp) or serves (bp).
  'matchup.diagnosis.strongRotationCp': ROTATION_CP_PARAMS,
  'matchup.diagnosis.strongRotationBp': ROTATION_BP_PARAMS,
  'matchup.diagnosis.weakRotationCp': ROTATION_CP_PARAMS,
  'matchup.diagnosis.weakRotationBp': ROTATION_BP_PARAMS,
  // The strong point of a rotation: its best attacker, with the share of the team's attacks he gets (pro).
  'matchup.diagnosis.topAttacker': ['team', 'setterPosition', 'attackerKey', 'attackerJersey', 'efficiency', 'share', 'attacks'],
  // A server above the serve efficiency of his team, with the rotation in which he serves.
  // Tone: pro when he is above by the label threshold, info otherwise.
  'matchup.diagnosis.dangerousServer': ['team', 'setterPosition', 'serverKey', 'serverJersey', 'efficiency', 'teamEfficiency', 'serves'],
  // A rotation that suffers in reception (con). rank 1 = the weakest. The second key is used when the
  // reception efficiency of the rotation and of the team are known (receptions = receptions of the rotation).
  'matchup.diagnosis.weakReceptionRotation': WEAK_RECEPTION_PARAMS,
  'matchup.diagnosis.weakReceptionRotationEfficiency': [
    ...WEAK_RECEPTION_PARAMS, 'receptionEfficiency', 'teamReceptionEfficiency', 'receptions',
  ],

  // --- proposeAvoidConstraints --------------------------------------------------------------
  // Proposal (info): keep the server of B away from the weak reception rotations of A.
  // rotations = how many weak rotations, setterPositions = their P numbers joined by "," (weakest first),
  // weakestSetterPosition / weakestCp = the weakest of them with its raw side-out rate.
  'matchup.diagnosis.proposal.avoidServer': [
    'serverKey', 'serverJersey', 'serverSetterPosition', 'serverEfficiency', 'teamServeEfficiency', 'serves',
    'rotations', 'setterPositions', 'weakestSetterPosition', 'weakestCp',
  ],

  // --- buildRecommendation ------------------------------------------------------------------
  // The recommended start of A (pro): deltaPoints = its win probability minus the one of otherStart (the alternative), >= 0.
  'matchup.diagnosis.recommended': START_PARAMS,
  // The best start, but only by a hair (info): used when the second start is closer than the threshold.
  // otherStart = the SECOND start by win probability and deltaPoints = the lead over it, always below
  // thresholdPoints of notSignificant (the same number as its deltaPoints).
  'matchup.diagnosis.bestByAHair': START_PARAMS,
  // The best start by a real margin, but on small samples (info): used when only the samples make the result
  // not significant. Same params as recommended: otherStart = the alternative, deltaPoints = the lead over it.
  'matchup.diagnosis.bestSmallSample': START_PARAMS,
  // The alternative start (info): deltaPoints = its win probability minus the one of otherStart (the recommended), <= 0.
  'matchup.diagnosis.alternative': START_PARAMS,
  // "Differences not significant" (info). reason: "smallDifference", "smallSample", "both" or "noComparison".
  // deltaPoints = best minus second-best win probability, thresholdPoints = the minimum asked;
  // lowRalliesShare = share 0..100 of the expected rallies of the best start played in phases with fewer than minRallies rallies behind.
  'matchup.diagnosis.notSignificant': ['reason', 'deltaPoints', 'thresholdPoints', 'lowRalliesShare', 'minRallies'],
  // Range of the starts compared (info): best and worst start with the distance between them.
  'matchup.diagnosis.spread': ['bestStart', 'bestWinProbability', 'worstStart', 'worstWinProbability', 'spreadPoints', 'starts'],

  // --- reasons: `start` compared with `otherStart` ------------------------------------------
  // Always the first reason: the change in set win probability. Tone pro / con / info by the sign of deltaPoints.
  'matchup.diagnosis.reason.winProbability': ['start', 'winProbability', 'otherStart', 'otherWinProbability', 'deltaPoints'],
  // A constraint of the coach is covered better in `start` than in otherStart (pro), by at least one expected rally.
  // The last part of the key says what it is about, as in the "matchup.start.tradeoff.*" sentences:
  //  attacker: my player (myKey) attacks in front of theirs (theirKey), n > otherN;
  //  blocker: my player blocks theirs, n > otherN;
  //  avoidServer: their server serves against my rotations (`rotations` = their P numbers joined by ","), n < otherN;
  //  seekServer: my best server serves against their rotations, n > otherN.
  'matchup.diagnosis.reason.constraint.attacker': [...CONSTRAINT_REASON_PARAMS, ...CONSTRAINT_PLAYERS_PARAMS],
  'matchup.diagnosis.reason.constraint.blocker': [...CONSTRAINT_REASON_PARAMS, ...CONSTRAINT_PLAYERS_PARAMS],
  'matchup.diagnosis.reason.constraint.avoidServer': [...CONSTRAINT_REASON_PARAMS, ...CONSTRAINT_SERVER_PARAMS],
  'matchup.diagnosis.reason.constraint.seekServer': [...CONSTRAINT_REASON_PARAMS, ...CONSTRAINT_SERVER_PARAMS],
  // The weakest reception rotation of A (setterPosition, raw cp) receives from a weaker server of B than in otherStart (pro).
  'matchup.diagnosis.reason.weakReceptionServer': [
    'start', 'otherStart', 'setterPosition', 'cp', 'serverKey', 'serverJersey', 'serverSetterPosition', 'serverEfficiency',
    'otherServerKey', 'otherServerJersey', 'otherServerSetterPosition', 'otherServerEfficiency', 'n',
  ],
  // The best server of A serves against a rotation of B that sides out less (adjusted cp) than the one he meets in otherStart (pro).
  'matchup.diagnosis.reason.bestServerTarget': [
    'start', 'otherStart', 'serverKey', 'serverJersey', 'serverSetterPosition', 'serverEfficiency',
    'againstSetterPosition', 'againstCp', 'otherAgainstSetterPosition', 'otherAgainstCp', 'n',
  ],
  // The strongest attacker of A hits in front of the setter of B (the weakest block) more often than in otherStart (pro).
  'matchup.diagnosis.reason.attackerVsSetter': ['start', 'otherStart', 'attackerKey', 'attackerJersey', 'efficiency', 'n', 'otherN'],
  // The weakest reception rotation of A (setterPosition, raw cp) costs less than in otherStart (pro): in `start` it
  // receives from opponentSetterPosition with success value `success` for n rallies, in otherStart from
  // otherOpponentSetterPosition with otherSuccess for otherN rallies (a better success value, or fewer rallies).
  'matchup.diagnosis.reason.weakRotationPhase': [
    'start', 'otherStart', 'setterPosition', 'cp', 'opponentSetterPosition', 'success', 'n',
    'otherOpponentSetterPosition', 'otherSuccess', 'otherN',
  ],
  // The phase of A (rotation setterPosition, side "cp" or "bp") that gains most against otherStart (pro), in expected
  // rallies won above the neutral value: same params as above, read on the side given.
  'matchup.diagnosis.reason.phaseGain': [
    'start', 'otherStart', 'setterPosition', 'side', 'opponentSetterPosition', 'success', 'n',
    'otherOpponentSetterPosition', 'otherSuccess', 'otherN',
  ],
  // Balance of the 12 phases: how many are positive / negative for A and the expected rallies played in them,
  // in `start` and in otherStart. Tone: pro when the balance of rallies is better, con when worse, info when equal.
  'matchup.diagnosis.reason.phaseBalance': [
    'start', 'otherStart', 'positivePhases', 'negativePhases', 'positiveRallies', 'negativeRallies',
    'otherPositivePhases', 'otherNegativePhases', 'otherPositiveRallies', 'otherNegativeRallies',
  ],
} as const;

export type DiagnosisMessageKey = keyof typeof DIAGNOSIS_MESSAGE_KEYS;

/** The params of a key: exactly the names of the catalogue, each a string or a number. */
export type DiagnosisMessageParams<K extends DiagnosisMessageKey> = Record<
  (typeof DIAGNOSIS_MESSAGE_KEYS)[K][number],
  string | number
>;

/** Builds a message of the catalogue: the compiler checks the names of the params. */
export function diagnosisMessage<K extends DiagnosisMessageKey>(
  key: K,
  tone: MatchupMessage['tone'],
  params: DiagnosisMessageParams<K>,
): MatchupMessage {
  return { key, params, tone };
}

/** The param names of a diagnosis key, or null when the key is not in this catalogue. */
export function diagnosisMessageParamNames(key: string): readonly string[] | null {
  return Object.prototype.hasOwnProperty.call(DIAGNOSIS_MESSAGE_KEYS, key)
    ? DIAGNOSIS_MESSAGE_KEYS[key as DiagnosisMessageKey]
    : null;
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

const EPSILON = 1e-9;

const toTenths = (value: number): number => Math.round(value * 10);
/** Ratio 0..1 -> 0..100 with one decimal. */
const percent = (ratio: number): number => toTenths(ratio * 100) / 10;
const jerseyOf = (players: MatchupPlayers, key: string): string => players[key]?.jersey ?? key;
const compareKeys = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** A stable integer for sorting floating point weights without rounding noise. */
const sortKey = (value: number): number => Math.round(value / EPSILON);

// ---------------------------------------------------------------------------------------------
// Structured facts of a team (also useful to the UI and to the constraints)
// ---------------------------------------------------------------------------------------------

/** A server above the serve efficiency of his own team, in the rotation where he serves. */
export interface DangerousServer {
  rotation: RotationIndex;
  setterPosition: CourtPos;
  playerKey: string;
  serves: number;
  /** Serve efficiency of the player in the rotation (ratio, as in the profile). */
  efficiency: number;
  /** Serve efficiency of the team over every rotation (ratio); null when the formula gives none. */
  teamEfficiency: number | null;
  /** 'strong' when he is above the team by params.labelThreshold, 'neutral' otherwise. */
  label: StrengthLabel;
}

/**
 * The servers of a team worth a warning, best first: the server of a rotation who meets
 * params.minServes and whose serve efficiency is above the one of his team. Same efficiency:
 * more serves first, then the rotation order. Empty for a team not scouted by player.
 */
export function dangerousServersOf(profile: TeamProfile, params: MatchupParams): DangerousServer[] {
  const teamEfficiency = profile.teamSkills.serve.efficiency;
  const servers: DangerousServer[] = [];
  for (const rotation of profile.rotations) {
    const server = rotation.server;
    if (!server || !server.meetsMinimum || server.efficiency === null) continue;
    if (teamEfficiency !== null && server.efficiency <= teamEfficiency + EPSILON) continue;
    const label = teamEfficiency !== null && labelOfDeviation(server.efficiency - teamEfficiency, params.labelThreshold) === 'strong'
      ? 'strong'
      : 'neutral';
    servers.push({
      rotation: rotation.rotation,
      setterPosition: setterPositionOfRotation(rotation.rotation),
      playerKey: server.playerKey,
      serves: server.serves,
      efficiency: server.efficiency,
      teamEfficiency,
      label,
    });
  }
  return servers.sort((a, b) => sortKey(b.efficiency) - sortKey(a.efficiency) || b.serves - a.serves || a.rotation - b.rotation);
}

/** A rotation that really suffers in reception: an entry of weakReceptionRotations with the raw numbers of the sentence. */
export interface SufferingReceptionRotation extends WeakReceptionRotation {
  setterPosition: CourtPos;
  /** Raw side-out rate of the rotation, 0..1. */
  cpRaw: number;
  /** Rallies received in the rotation. */
  cpRallies: number;
  /** Reception efficiency of the team over every rotation (ratio); null when unknown. */
  teamReceptionEfficiency: number | null;
  /** The side-out label of the profile is weak. */
  weakCp: boolean;
  /** The reception efficiency is below the team's by params.labelThreshold, on at least params.minRalliesForLabel receptions. */
  weakReceptionEfficiency: boolean;
}

/**
 * The rotations that suffer in reception, weakest first: the order is the one of
 * weakReceptionRotations (reception efficiency and adjusted CP together), and a rotation is kept
 * only when it is weak for real, that is when its side-out label is weak or its reception
 * efficiency is below the team's by the label threshold. Rotations with fewer than
 * params.minRalliesForLabel received rallies are never listed.
 */
export function sufferingReceptionRotationsOf(profile: TeamProfile, params: MatchupParams): SufferingReceptionRotation[] {
  const teamReceptionEfficiency = profile.teamSkills.reception.efficiency;
  const result: SufferingReceptionRotation[] = [];
  for (const entry of weakReceptionRotations(profile, params)) {
    const rotation = profile.rotations[entry.rotation];
    if (rotation.cpRaw === null || rotation.cpRallies < params.minRalliesForLabel) continue;
    const weakCp = rotation.label.cp === 'weak';
    const weakReceptionEfficiency = entry.receptionEfficiency !== null
      && teamReceptionEfficiency !== null
      && entry.receptions >= params.minRalliesForLabel
      && labelOfDeviation(entry.receptionEfficiency - teamReceptionEfficiency, params.labelThreshold) === 'weak';
    if (!weakCp && !weakReceptionEfficiency) continue;
    result.push({
      ...entry,
      setterPosition: setterPositionOfRotation(entry.rotation),
      cpRaw: rotation.cpRaw,
      cpRallies: rotation.cpRallies,
      teamReceptionEfficiency,
      weakCp,
      weakReceptionEfficiency,
    });
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Diagnosis of one team
// ---------------------------------------------------------------------------------------------

export interface TeamDiagnosis {
  /** Team level first, then the strong rotations (largest distance from the team average first), then the top attackers in rotation order. */
  strengths: MatchupMessage[];
  /** Team level first, then the weak rotations, largest distance from the team average first. */
  weaknesses: MatchupMessage[];
  /** Best server first. */
  dangerousServers: MatchupMessage[];
  /** Weakest rotation first. A rotation listed here can also be in `weaknesses` (weak side-out label): the measure is not the same. */
  weakReception: MatchupMessage[];
  /** False when the samples are small: fewer than MIN_RELIABLE_ROTATIONS rotations above low reliability. */
  reliableEnough: boolean;
}

export interface TeamDiagnosisOptions {
  /** Most servers listed in dangerousServers. Default 3. */
  maxDangerousServers?: number;
  /** Most rotations listed in weakReception. Default 3. */
  maxWeakReception?: number;
}

/** A team diagnosis is "reliable enough" when at least this many of its six rotations are above low reliability. */
export const MIN_RELIABLE_ROTATIONS = 4;

const DEFAULT_MAX_DANGEROUS_SERVERS = 3;
const DEFAULT_MAX_WEAK_RECEPTION = 3;

const limitOf = (value: number | undefined, fallback: number): number =>
  (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback);

interface RankedSentence {
  message: MatchupMessage;
  /** Distance from the team average (adjusted rates), as a sortable integer. */
  weight: number;
  rotation: RotationIndex;
  /** 0 = cp, 1 = bp. */
  side: number;
}

const byImportance = (a: RankedSentence, b: RankedSentence): number =>
  b.weight - a.weight || a.rotation - b.rotation || a.side - b.side;

/**
 * Strong and weak points of a team, as short sentences.
 *
 * - Team level: the raw CP of the team against params.referenceCp and its raw BP against
 *   1 - referenceCp, when the distance reaches params.labelThreshold and the side has at least
 *   six times params.minRalliesForLabel rallies (what six labelled rotations need).
 * - Rotations: one sentence for each strong / weak label of the profile (cp and bp apart), with
 *   the RAW rate of the rotation and its sample. The labels are already neutral under
 *   params.minRalliesForLabel, so small samples give no sentence.
 * - Top attackers: the strong point of each rotation that has one (params.minAttacks).
 * - Dangerous servers: see dangerousServersOf. Weak reception: see sufferingReceptionRotationsOf.
 *
 * Tone is about the team itself: pro = strength, con = weakness.
 */
export function buildTeamDiagnosis(
  team: TeamId,
  profile: TeamProfile,
  params: MatchupParams,
  options: TeamDiagnosisOptions = {},
): TeamDiagnosis {
  const strengths: MatchupMessage[] = [];
  const weaknesses: MatchupMessage[] = [];

  // 1. The team against the reference of the context.
  const received = profile.rotations.reduce((sum, rotation) => sum + rotation.cpRallies, 0);
  const served = profile.rotations.reduce((sum, rotation) => sum + rotation.bpRallies, 0);
  const teamMinimum = ROTATION_INDEXES.length * params.minRalliesForLabel;
  if (profile.teamCp !== null && received > 0 && received >= teamMinimum) {
    const label = labelOfDeviation(profile.teamCp - params.referenceCp, params.labelThreshold);
    const facts = { team, cp: percent(profile.teamCp), reference: percent(params.referenceCp), rallies: received };
    if (label === 'strong') strengths.push(diagnosisMessage('matchup.diagnosis.teamCpAbove', 'pro', facts));
    else if (label === 'weak') weaknesses.push(diagnosisMessage('matchup.diagnosis.teamCpBelow', 'con', facts));
  }
  if (profile.teamBp !== null && served > 0 && served >= teamMinimum) {
    const reference = 1 - params.referenceCp;
    const label = labelOfDeviation(profile.teamBp - reference, params.labelThreshold);
    const facts = { team, bp: percent(profile.teamBp), reference: percent(reference), rallies: served };
    if (label === 'strong') strengths.push(diagnosisMessage('matchup.diagnosis.teamBpAbove', 'pro', facts));
    else if (label === 'weak') weaknesses.push(diagnosisMessage('matchup.diagnosis.teamBpBelow', 'con', facts));
  }

  // 2. Strong and weak rotations, from the labels of the profile.
  const strongRotations: RankedSentence[] = [];
  const weakRotations: RankedSentence[] = [];
  for (const rotation of profile.rotations) {
    const setterPosition = setterPositionOfRotation(rotation.rotation);
    if (rotation.label.cp !== 'neutral' && rotation.cpRaw !== null) {
      const strong = rotation.label.cp === 'strong';
      const facts = { team, setterPosition, cp: percent(rotation.cpRaw), teamCp: percent(profile.cpAverage), rallies: rotation.cpRallies };
      (strong ? strongRotations : weakRotations).push({
        message: strong
          ? diagnosisMessage('matchup.diagnosis.strongRotationCp', 'pro', facts)
          : diagnosisMessage('matchup.diagnosis.weakRotationCp', 'con', facts),
        weight: sortKey(Math.abs(rotation.cpDeviation)),
        rotation: rotation.rotation,
        side: 0,
      });
    }
    if (rotation.label.bp !== 'neutral' && rotation.bpRaw !== null) {
      const strong = rotation.label.bp === 'strong';
      const facts = { team, setterPosition, bp: percent(rotation.bpRaw), teamBp: percent(profile.bpAverage), rallies: rotation.bpRallies };
      (strong ? strongRotations : weakRotations).push({
        message: strong
          ? diagnosisMessage('matchup.diagnosis.strongRotationBp', 'pro', facts)
          : diagnosisMessage('matchup.diagnosis.weakRotationBp', 'con', facts),
        weight: sortKey(Math.abs(rotation.bpDeviation)),
        rotation: rotation.rotation,
        side: 1,
      });
    }
  }
  strengths.push(...strongRotations.sort(byImportance).map((entry) => entry.message));
  weaknesses.push(...weakRotations.sort(byImportance).map((entry) => entry.message));

  // 3. The strong point in attack of each rotation.
  for (const rotation of profile.rotations) {
    const top = rotation.topAttacker;
    if (!top) continue;
    strengths.push(diagnosisMessage('matchup.diagnosis.topAttacker', 'pro', {
      team,
      setterPosition: setterPositionOfRotation(rotation.rotation),
      attackerKey: top.playerKey,
      attackerJersey: jerseyOf(profile.players, top.playerKey),
      efficiency: percent(top.efficiency),
      share: percent(top.share),
      attacks: top.attacks,
    }));
  }

  // 4. The most dangerous servers.
  const dangerousServers = dangerousServersOf(profile, params)
    .slice(0, limitOf(options.maxDangerousServers, DEFAULT_MAX_DANGEROUS_SERVERS))
    .flatMap((server): MatchupMessage[] => (server.teamEfficiency === null ? [] : [
      diagnosisMessage('matchup.diagnosis.dangerousServer', server.label === 'strong' ? 'pro' : 'info', {
        team,
        setterPosition: server.setterPosition,
        serverKey: server.playerKey,
        serverJersey: jerseyOf(profile.players, server.playerKey),
        efficiency: percent(server.efficiency),
        teamEfficiency: percent(server.teamEfficiency),
        serves: server.serves,
      }),
    ]));

  // 5. The rotations that suffer most in reception.
  const weakReception = sufferingReceptionRotationsOf(profile, params)
    .slice(0, limitOf(options.maxWeakReception, DEFAULT_MAX_WEAK_RECEPTION))
    .map((entry, index): MatchupMessage => {
      const facts = {
        team,
        setterPosition: entry.setterPosition,
        cp: percent(entry.cpRaw),
        teamCp: percent(profile.cpAverage),
        rallies: entry.cpRallies,
        rank: index + 1,
      };
      if (entry.receptionEfficiency === null || entry.teamReceptionEfficiency === null) {
        return diagnosisMessage('matchup.diagnosis.weakReceptionRotation', 'con', facts);
      }
      return diagnosisMessage('matchup.diagnosis.weakReceptionRotationEfficiency', 'con', {
        ...facts,
        receptionEfficiency: percent(entry.receptionEfficiency),
        teamReceptionEfficiency: percent(entry.teamReceptionEfficiency),
        receptions: entry.receptions,
      });
    });

  const reliableRotations = profile.rotations.filter((rotation) => rotation.reliability !== 'low').length;
  return { strengths, weaknesses, dangerousServers, weakReception, reliableEnough: reliableRotations >= MIN_RELIABLE_ROTATIONS };
}

// ---------------------------------------------------------------------------------------------
// Proposals of "avoid" constraints
// ---------------------------------------------------------------------------------------------

export interface AvoidProposal {
  /** A plain constraint: the UI can accept it as it is, edit it or drop it. */
  constraint: AvoidServerConstraint;
  reason: MatchupMessage;
  /** Every reason, when the proposal has more than one source (`reason` is the first of them): the UI writes them all. */
  reasons?: MatchupMessage[];
  accepted: 'proposed';
}

export interface ProposeAvoidConstraintsInput {
  /** The team that chooses the start (its weak reception rotations are protected). */
  A: TeamProfile;
  /** The opponent (its dangerous servers are kept away). */
  B: TeamProfile;
  params: MatchupParams;
  /** Most proposals returned, one for each dangerous server of B. Default 2. */
  maxProposals?: number;
  /** Most weak reception rotations of A named in a proposal. Default 2. */
  maxWeakRotations?: number;
}

const DEFAULT_MAX_PROPOSALS = 2;
const DEFAULT_MAX_WEAK_ROTATIONS = 2;

/**
 * "Avoid that their dangerous server X serves against my weak reception rotations".
 *
 * One proposal for each server of B who is above his team by the label threshold (label 'strong'
 * of dangerousServersOf), best server first; each names the weak reception rotations of A
 * (sufferingReceptionRotationsOf, weakest first). No proposal when B has no such server (also
 * when B is not scouted by player) or when A has no rotation that really suffers in reception.
 * The best server gets priority 1, the next 2, the others 3.
 */
export function proposeAvoidConstraints(input: ProposeAvoidConstraintsInput): AvoidProposal[] {
  const { A, B, params } = input;
  const weak = sufferingReceptionRotationsOf(A, params).slice(0, limitOf(input.maxWeakRotations, DEFAULT_MAX_WEAK_ROTATIONS));
  if (weak.length === 0) return [];

  const proposals: AvoidProposal[] = [];
  const seen = new Set<string>();
  const limit = limitOf(input.maxProposals, DEFAULT_MAX_PROPOSALS);
  for (const server of dangerousServersOf(B, params)) {
    if (proposals.length >= limit) break;
    if (server.label !== 'strong' || server.teamEfficiency === null || seen.has(server.playerKey)) continue;
    seen.add(server.playerKey);
    const priority = Math.min(3, proposals.length + 1) as 1 | 2 | 3;
    proposals.push({
      constraint: {
        kind: 'avoidServer',
        id: `avoid-server-${server.playerKey}`,
        priority,
        theirServerKey: server.playerKey,
        against: { rotations: weak.map((entry) => entry.rotation) },
      },
      reason: diagnosisMessage('matchup.diagnosis.proposal.avoidServer', 'info', {
        serverKey: server.playerKey,
        serverJersey: jerseyOf(B.players, server.playerKey),
        serverSetterPosition: server.setterPosition,
        serverEfficiency: percent(server.efficiency),
        teamServeEfficiency: percent(server.teamEfficiency),
        serves: server.serves,
        rotations: weak.length,
        setterPositions: weak.map((entry) => entry.setterPosition).join(','),
        weakestSetterPosition: weak[0].setterPosition,
        weakestCp: percent(weak[0].cpRaw),
      }),
      accepted: 'proposed',
    });
  }
  return proposals;
}

// ---------------------------------------------------------------------------------------------
// Recommended start
// ---------------------------------------------------------------------------------------------

export interface RecommendationSignificance {
  /** Minimum distance, in points of set win probability, between the best and the second start. Default 1.5. */
  minDeltaPoints?: number;
  /** A phase with fewer rallies behind it counts as a small sample. Default params.reliability.mediumFrom. */
  minRallies?: number;
}

export interface BuildRecommendationInput {
  /** The starts of A to compare (normally the six of evaluateStarts). */
  evaluations: readonly StartEvaluation[];
  params: MatchupParams;
  significance?: RecommendationSignificance;
  profileA: TeamProfile;
  profileB: TeamProfile;
}

export interface RecommendedStart {
  ra0: RotationIndex;
  /** 0..1, as in the evaluation. */
  winProbA: number;
  /** 2 or 3 sentences; the first is always the change in set win probability against the other start. */
  reasons: MatchupMessage[];
}

export interface AlternativeStart extends RecommendedStart {
  /** Win probability of the alternative minus the recommended one, percentage points with one decimal: never above 0. */
  deltaPoints: number;
}

export interface Recommendation {
  /** 'not_significant': the best start is too close to the second one, or the samples behind it are small. */
  kind: 'clear' | 'not_significant';
  /** The start with the highest win probability (also when not significant: best by a hair, or on small samples). Null with no evaluation. */
  recommended: RecommendedStart | null;
  alternative: AlternativeStart | null;
  messages: MatchupMessage[];
}

export const DEFAULT_MIN_DELTA_POINTS = 1.5;
/** The samples behind a start are small when at least this share of its expected rallies is played in under-sampled phases. */
export const LOW_SAMPLE_RALLIES_SHARE = 0.5;
/** Count-based reasons need at least this many expected rallies of difference between the two starts. */
const MIN_RALLY_DIFFERENCE = 2;
/** Phase reasons need at least this gain, in expected rallies won above the baseline (see marginOf). */
const MIN_MARGIN_GAIN = 0.25;
const MAX_REASONS = 3;
const MIN_REASONS = 2;

const startOf = (evaluation: StartEvaluation): CourtPos => setterPositionOfRotation(evaluation.ra0);
const winTenths = (evaluation: StartEvaluation): number => toTenths(evaluation.winProbA * 100);

/**
 * Highest win probability first, compared on the value the user reads (tenths of a point). Among
 * starts that show the same value, one that the evaluation marks as Pareto-optimal comes first:
 * the other is no better on the number shown and worse on a constraint, so it must not be the
 * one recommended. Then the exact value, when it is not rounding noise, then the rotation order.
 */
function byWinProbability(a: StartEvaluation, b: StartEvaluation): number {
  if (winTenths(a) !== winTenths(b)) return winTenths(b) - winTenths(a);
  if (a.paretoOptimal !== b.paretoOptimal) return a.paretoOptimal ? -1 : 1;
  if (Math.abs(a.winProbA - b.winProbA) > EPSILON) return b.winProbA - a.winProbA;
  return a.ra0 - b.ra0;
}

interface ReasonContext {
  params: MatchupParams;
  profileA: TeamProfile;
  profileB: TeamProfile;
  /** The weakest reception rotation of A with a usable sample; null when no rotation has one. */
  weakRotation: { rotation: RotationIndex; cpRaw: number } | null;
  /** The best server of A (bestServerOf of the constraints), in the rotation where he serves most; null when nobody has the minimum serves. */
  bestServer: { playerKey: string; efficiency: number; rotation: RotationIndex } | null;
  /** The attacker of A with the highest efficiency among the strong points of its rotations. */
  topAttacker: { playerKey: string; efficiency: number } | null;
}

function reasonContextOf(input: BuildRecommendationInput): ReasonContext {
  const { params, profileA, profileB } = input;

  let weakRotation: ReasonContext['weakRotation'] = null;
  for (const entry of weakReceptionRotations(profileA, params)) {
    const rotation = profileA.rotations[entry.rotation];
    if (rotation.cpRaw === null || rotation.cpRallies < params.minRalliesForLabel) continue;
    weakRotation = { rotation: entry.rotation, cpRaw: rotation.cpRaw };
    break;
  }

  let topAttacker: { playerKey: string; efficiency: number; attacks: number } | null = null;
  for (const rotation of profileA.rotations) {
    const top = rotation.topAttacker;
    if (!top) continue;
    const better = topAttacker === null
      || top.efficiency > topAttacker.efficiency + EPSILON
      || (Math.abs(top.efficiency - topAttacker.efficiency) <= EPSILON
        && (top.attacks > topAttacker.attacks || (top.attacks === topAttacker.attacks && compareKeys(top.playerKey, topAttacker.playerKey) < 0)));
    if (better) topAttacker = { playerKey: top.playerKey, efficiency: top.efficiency, attacks: top.attacks };
  }

  let bestServer: ReasonContext['bestServer'] = null;
  const server = bestServerOf(profileA);
  if (server) {
    let mostServes = -1;
    for (const rotation of server.rotations) {
      const serves = profileA.rotations[rotation].server?.serves ?? 0;
      if (serves > mostServes) {
        mostServes = serves;
        bestServer = { playerKey: server.playerKey, efficiency: server.efficiency, rotation };
      }
    }
  }

  return { params, profileA, profileB, weakRotation, bestServer, topAttacker };
}

/** A reason with what it talks about, so two reasons never tell the same thing twice. */
interface ReasonCandidate {
  message: MatchupMessage;
  /** Ids of the subjects of the reason: the phases of A (phaseId) and the attacker of A (attackerTopic) it is about. */
  topics: string[];
}

const phaseId = (rotation: RotationIndex, serving: boolean): string => `phase:${rotation}:${serving ? 'bp' : 'cp'}`;
const attackerTopic = (playerKey: string): string => `attacker:${playerKey}`;

const phaseOfA = (evaluation: StartEvaluation, rotation: RotationIndex, serving: boolean): MatchupPhase | undefined =>
  evaluation.analysis.phases.find((phase) => phase.ra === rotation && phase.aServes === serving);

function winProbabilityReason(subject: StartEvaluation, other: StartEvaluation): MatchupMessage {
  const deltaTenths = winTenths(subject) - winTenths(other);
  // The sentence writes whole numbers: when the two it shows are the same, it is neither good nor bad news.
  const sameShown = Math.round(winTenths(subject) / 10) === Math.round(winTenths(other) / 10);
  return diagnosisMessage('matchup.diagnosis.reason.winProbability', sameShown ? 'info' : deltaTenths > 0 ? 'pro' : 'con', {
    start: startOf(subject),
    winProbability: winTenths(subject) / 10,
    otherStart: startOf(other),
    otherWinProbability: winTenths(other) / 10,
    deltaPoints: deltaTenths / 10,
  });
}

/** The sentence of a constraint covered better in `subject`, by what the constraint is about. */
function constraintReasonMessage(
  result: StartConstraintResult,
  otherN: number,
  subject: StartEvaluation,
  other: StartEvaluation,
  context: ReasonContext,
): MatchupMessage {
  const { constraint, measure } = result;
  const common = {
    start: startOf(subject),
    otherStart: startOf(other),
    constraintId: constraint.id,
    priority: constraint.priority,
    n: measure.n,
    otherN,
  };
  if (constraint.kind === 'attack') {
    return diagnosisMessage(`matchup.diagnosis.reason.constraint.${constraint.role}`, 'pro', {
      ...common,
      myKey: constraint.myPlayerKey,
      myJersey: jerseyOf(context.profileA.players, constraint.myPlayerKey),
      theirKey: constraint.theirPlayerKey,
      theirJersey: jerseyOf(context.profileB.players, constraint.theirPlayerKey),
    });
  }
  const serverKey = measure.serverKey ?? '';
  const players = constraint.kind === 'avoidServer' ? context.profileB.players : context.profileA.players;
  return diagnosisMessage(`matchup.diagnosis.reason.constraint.${constraint.kind}`, 'pro', {
    ...common,
    serverKey,
    serverJersey: jerseyOf(players, serverKey),
    rotations: measure.targetRotations.map(setterPositionOfRotation).join(','),
  });
}

/**
 * The constraints of the coach that `subject` covers better than `other` by at least one expected
 * rally (whole numbers, as the constraints are compared everywhere), most important first. Only
 * constraints measured from every start take part.
 */
function constraintReasons(subject: StartEvaluation, other: StartEvaluation, context: ReasonContext): ReasonCandidate[] {
  const reasons: Array<{ candidate: ReasonCandidate; priority: number; gain: number; order: number }> = [];
  subject.constraints.forEach((result, order) => {
    if (!result.compared) return;
    const otherResult = other.constraints.find((entry) => entry.constraint.id === result.constraint.id);
    if (!otherResult || !otherResult.measure.resolved) return;
    const { constraint, measure } = result;
    const otherN = otherResult.measure.n;
    const gain = measure.goal === 'maximize' ? measure.n - otherN : otherN - measure.n;
    if (gain < 1) return;
    // What the constraint talks about: the phases where A receives (avoid), those where its best server serves
    // (seek), or my attacker in front of their blocker.
    const topics = constraint.kind === 'avoidServer'
      ? measure.targetRotations.map((rotation) => phaseId(rotation, false))
      : constraint.kind === 'seekServer'
        ? context.profileA.rotations
          .filter((rotation) => rotation.server?.playerKey === measure.serverKey)
          .map((rotation) => phaseId(rotation.rotation, true))
        : constraint.role === 'attacker' ? [attackerTopic(constraint.myPlayerKey)] : [];
    reasons.push({
      candidate: { message: constraintReasonMessage(result, otherN, subject, other, context), topics },
      priority: constraint.priority,
      gain,
      order,
    });
  });
  return reasons
    .sort((a, b) => a.priority - b.priority || b.gain - a.gain || a.order - b.order)
    .map((entry) => entry.candidate);
}

const serverRowAgainst = (rows: readonly ServerRow[], rotation: RotationIndex): ServerRow | undefined =>
  rows.find((row) => row.againstRotation === rotation);

/** The weakest reception rotation of A receives from a weaker server of B than in the other start. */
function weakReceptionServerReason(subject: StartEvaluation, other: StartEvaluation, context: ReasonContext): ReasonCandidate | null {
  const weak = context.weakRotation;
  if (!weak) return null;
  const mine = serverRowAgainst(subject.analysis.serverTable.B, weak.rotation);
  const theirs = serverRowAgainst(other.analysis.serverTable.B, weak.rotation);
  if (!mine || !theirs || mine.serverKey === null || theirs.serverKey === null) return null;
  if (mine.serverEfficiency === null || theirs.serverEfficiency === null) return null;
  if (theirs.serverEfficiency - mine.serverEfficiency < context.params.labelThreshold - EPSILON) return null;
  const players = context.profileB.players;
  return {
    message: diagnosisMessage('matchup.diagnosis.reason.weakReceptionServer', 'pro', {
      start: startOf(subject),
      otherStart: startOf(other),
      setterPosition: setterPositionOfRotation(weak.rotation),
      cp: percent(weak.cpRaw),
      serverKey: mine.serverKey,
      serverJersey: jerseyOf(players, mine.serverKey),
      serverSetterPosition: setterPositionOfRotation(mine.ownRotation),
      serverEfficiency: percent(mine.serverEfficiency),
      otherServerKey: theirs.serverKey,
      otherServerJersey: jerseyOf(players, theirs.serverKey),
      otherServerSetterPosition: setterPositionOfRotation(theirs.ownRotation),
      otherServerEfficiency: percent(theirs.serverEfficiency),
      n: Math.round(mine.visits),
    }),
    topics: [phaseId(weak.rotation, false)],
  };
}

/** The best server of A serves against a rotation of B that sides out less than the one he meets in the other start. */
function bestServerTargetReason(subject: StartEvaluation, other: StartEvaluation, context: ReasonContext): ReasonCandidate | null {
  const best = context.bestServer;
  if (!best) return null;
  const mine = subject.analysis.serverTable.A.find((row) => row.ownRotation === best.rotation);
  const theirs = other.analysis.serverTable.A.find((row) => row.ownRotation === best.rotation);
  if (!mine || !theirs) return null;
  if (theirs.againstCp - mine.againstCp < context.params.labelThreshold - EPSILON) return null;
  return {
    message: diagnosisMessage('matchup.diagnosis.reason.bestServerTarget', 'pro', {
      start: startOf(subject),
      otherStart: startOf(other),
      serverKey: best.playerKey,
      serverJersey: jerseyOf(context.profileA.players, best.playerKey),
      serverSetterPosition: setterPositionOfRotation(best.rotation),
      serverEfficiency: percent(best.efficiency),
      againstSetterPosition: setterPositionOfRotation(mine.againstRotation),
      againstCp: percent(mine.againstCp),
      otherAgainstSetterPosition: setterPositionOfRotation(theirs.againstRotation),
      otherAgainstCp: percent(theirs.againstCp),
      n: Math.round(mine.visits),
    }),
    topics: [phaseId(best.rotation, true)],
  };
}

/** Expected rallies in which the attacker of A hits in front of a setter of B. */
function visitsAgainstSetter(evaluation: StartEvaluation, attackerKey: string): number {
  let visits = 0;
  for (const encounter of evaluation.analysis.keyEncounters) {
    if (encounter.kind !== 'attackerVsBlocker' || encounter.team !== 'A') continue;
    if (encounter.attackerKey === attackerKey && encounter.blockerRole === 'setter') visits += encounter.visits;
  }
  return visits;
}

/** The strongest attacker of A meets the setter of B at the net more often than in the other start. */
function attackerVsSetterReason(subject: StartEvaluation, other: StartEvaluation, context: ReasonContext): ReasonCandidate | null {
  const top = context.topAttacker;
  if (!top) return null;
  const n = Math.round(visitsAgainstSetter(subject, top.playerKey));
  const otherN = Math.round(visitsAgainstSetter(other, top.playerKey));
  if (n - otherN < MIN_RALLY_DIFFERENCE) return null;
  return {
    message: diagnosisMessage('matchup.diagnosis.reason.attackerVsSetter', 'pro', {
      start: startOf(subject),
      otherStart: startOf(other),
      attackerKey: top.playerKey,
      attackerJersey: jerseyOf(context.profileA.players, top.playerKey),
      efficiency: percent(top.efficiency),
      n,
      otherN,
    }),
    topics: [attackerTopic(top.playerKey)],
  };
}

/**
 * What a phase is worth for A in a set: the expected rallies A wins in it above the neutral value
 * of the phase, visits * (successA - baseline) / 100. Negative when A is below the baseline. A
 * weak phase costs less when it is played less often, or against a rotation that hurts it less.
 */
const marginOf = (phase: MatchupPhase): number => (phase.visits * (phase.successA - phase.baseline)) / 100;

/** The two phases show different numbers: the success value, or the expected rallies. */
const readsDifferently = (mine: MatchupPhase, theirs: MatchupPhase): boolean =>
  toTenths(mine.successA) !== toTenths(theirs.successA) || Math.round(mine.visits) !== Math.round(theirs.visits);

const phaseComparisonFacts = (subject: StartEvaluation, other: StartEvaluation, mine: MatchupPhase, theirs: MatchupPhase) => ({
  start: startOf(subject),
  otherStart: startOf(other),
  setterPosition: setterPositionOfRotation(mine.ra),
  opponentSetterPosition: setterPositionOfRotation(mine.rb),
  success: mine.successA,
  n: Math.round(mine.visits),
  otherOpponentSetterPosition: setterPositionOfRotation(theirs.rb),
  otherSuccess: theirs.successA,
  otherN: Math.round(theirs.visits),
});

/**
 * The weakest reception rotation of A costs less than in the other start, by the rates alone: it
 * receives from a rotation of B against which it does better, or it is played less often.
 */
function weakRotationPhaseReason(subject: StartEvaluation, other: StartEvaluation, context: ReasonContext): ReasonCandidate | null {
  const weak = context.weakRotation;
  if (!weak) return null;
  const mine = phaseOfA(subject, weak.rotation, false);
  const theirs = phaseOfA(other, weak.rotation, false);
  if (!mine || !theirs || !readsDifferently(mine, theirs)) return null;
  if (marginOf(mine) - marginOf(theirs) < MIN_MARGIN_GAIN - EPSILON) return null;
  return {
    message: diagnosisMessage('matchup.diagnosis.reason.weakRotationPhase', 'pro', {
      ...phaseComparisonFacts(subject, other, mine, theirs),
      cp: percent(weak.cpRaw),
    }),
    topics: [phaseId(weak.rotation, false)],
  };
}

/** The phase of A that gains most against the other start, in expected rallies won above the baseline (marginOf). */
function phaseGainReason(subject: StartEvaluation, other: StartEvaluation, usedTopics: ReadonlySet<string>): ReasonCandidate | null {
  let best: { mine: MatchupPhase; theirs: MatchupPhase; gain: number } | null = null;
  for (const mine of subject.analysis.phases) {
    if (usedTopics.has(phaseId(mine.ra, mine.aServes))) continue;
    const theirs = phaseOfA(other, mine.ra, mine.aServes);
    if (!theirs || !readsDifferently(mine, theirs)) continue;
    const gain = marginOf(mine) - marginOf(theirs);
    if (gain < MIN_MARGIN_GAIN - EPSILON) continue;
    if (best === null || gain > best.gain + EPSILON) best = { mine, theirs, gain };
  }
  if (!best) return null;
  const { mine, theirs } = best;
  return {
    message: diagnosisMessage('matchup.diagnosis.reason.phaseGain', 'pro', {
      ...phaseComparisonFacts(subject, other, mine, theirs),
      side: mine.aServes ? 'bp' : 'cp',
    }),
    topics: [phaseId(mine.ra, mine.aServes)],
  };
}

interface PhaseBalance {
  positivePhases: number;
  negativePhases: number;
  positiveVisits: number;
  negativeVisits: number;
}

function phaseBalanceOf(evaluation: StartEvaluation): PhaseBalance {
  const balance: PhaseBalance = { positivePhases: 0, negativePhases: 0, positiveVisits: 0, negativeVisits: 0 };
  for (const phase of evaluation.analysis.phases) {
    if (phase.outcome === 'positive') {
      balance.positivePhases += 1;
      balance.positiveVisits += phase.visits;
    } else if (phase.outcome === 'negative') {
      balance.negativePhases += 1;
      balance.negativeVisits += phase.visits;
    }
  }
  return balance;
}

/** Always available: how many phases are positive / negative for A in the two starts, with the expected rallies. */
function phaseBalanceReason(subject: StartEvaluation, other: StartEvaluation): MatchupMessage {
  const mine = phaseBalanceOf(subject);
  const theirs = phaseBalanceOf(other);
  const facts = {
    positiveRallies: Math.round(mine.positiveVisits),
    negativeRallies: Math.round(mine.negativeVisits),
    otherPositiveRallies: Math.round(theirs.positiveVisits),
    otherNegativeRallies: Math.round(theirs.negativeVisits),
  };
  const difference = (facts.positiveRallies - facts.negativeRallies) - (facts.otherPositiveRallies - facts.otherNegativeRallies);
  return diagnosisMessage('matchup.diagnosis.reason.phaseBalance', difference > 0 ? 'pro' : difference < 0 ? 'con' : 'info', {
    start: startOf(subject),
    otherStart: startOf(other),
    positivePhases: mine.positivePhases,
    negativePhases: mine.negativePhases,
    ...facts,
    otherPositivePhases: theirs.positivePhases,
    otherNegativePhases: theirs.negativePhases,
  });
}

/**
 * The reasons of `subject` against `other`: the change in win probability first, then the facts
 * of the two analyses in which `subject` does better, in this order of importance: constraints of
 * the coach, weak reception rotation against their server, best server against their reception,
 * strongest attacker against their setter, weak rotation by the rates, largest phase gain (see
 * marginOf: the expected rallies won above the neutral value). When
 * fewer than two reasons hold, the balance of the phases is added, so the list always has 2 or 3.
 */
function reasonsOf(subject: StartEvaluation, other: StartEvaluation, context: ReasonContext): MatchupMessage[] {
  const reasons: MatchupMessage[] = [winProbabilityReason(subject, other)];
  const usedTopics = new Set<string>();
  const add = (candidate: ReasonCandidate | null): void => {
    if (!candidate || reasons.length >= MAX_REASONS) return;
    if (candidate.topics.some((id) => usedTopics.has(id))) return;
    reasons.push(candidate.message);
    for (const id of candidate.topics) usedTopics.add(id);
  };

  for (const candidate of constraintReasons(subject, other, context)) add(candidate);
  add(weakReceptionServerReason(subject, other, context));
  add(bestServerTargetReason(subject, other, context));
  add(attackerVsSetterReason(subject, other, context));
  add(weakRotationPhaseReason(subject, other, context));
  if (reasons.length < MAX_REASONS) add(phaseGainReason(subject, other, usedTopics));
  if (reasons.length < MIN_REASONS) reasons.push(phaseBalanceReason(subject, other));
  return reasons;
}

/** Share 0..1 of the expected rallies of a start played in phases with fewer than `minRallies` rallies behind them. */
export function lowRalliesShareOf(evaluation: Pick<StartEvaluation, 'analysis'>, minRallies: number): number {
  let total = 0;
  let low = 0;
  for (const phase of evaluation.analysis.phases) {
    total += phase.visits;
    if (phase.reliability.rallies < minRallies) low += phase.visits;
  }
  return total > 0 ? low / total : 1;
}

/**
 * The recommended start of A and an alternative.
 *
 * - Recommended: the start with the highest set win probability, on the value shown (tenths of a
 *   point). Among starts that show the same value: one that is Pareto-optimal (never a start that
 *   another one equals on the win probability and beats on a constraint), then the higher exact
 *   value, then the first in rotation order, P1, P6, P5, P4, P3, P2. Constraints are never merged
 *   into the choice beyond that tie: they show in the reasons and in the alternative.
 * - Alternative: the best of the other starts that the evaluation marks as Pareto-optimal (a
 *   start that covers some constraint better at a lower win probability); with none, the second
 *   start by win probability.
 * - Significance: 'not_significant' when the best start is less than `minDeltaPoints` points of
 *   win probability above the second one (compared on the one-decimal values, a distance equal to
 *   the threshold is enough), or when at least half of its expected rallies are played in phases
 *   with fewer than `minRallies` rallies behind them. The recommended start is still reported:
 *   as the best by a hair, with its lead over the second start, when that lead is below the
 *   threshold ('bestByAHair'); as the best on small samples, with its lead over the alternative,
 *   when only the samples are small ('bestSmallSample').
 * - Reasons: see reasonsOf. Those of the recommended start compare it with the alternative, those
 *   of the alternative compare it with the recommended one (what it gains at a lower win
 *   probability). With a single evaluation there is nothing to compare: the reasons are the
 *   set-level sentences of its analysis.
 */
export function buildRecommendation(input: BuildRecommendationInput): Recommendation {
  const { params, significance } = input;
  const thresholdPoints = Math.max(0, significance?.minDeltaPoints ?? DEFAULT_MIN_DELTA_POINTS);
  const minRallies = Math.max(0, significance?.minRallies ?? params.reliability.mediumFrom);
  const ranked = [...input.evaluations].sort(byWinProbability);
  const best = ranked[0];

  if (!best) {
    return {
      kind: 'not_significant',
      recommended: null,
      alternative: null,
      messages: [diagnosisMessage('matchup.diagnosis.notSignificant', 'info', {
        reason: 'noComparison', deltaPoints: 0, thresholdPoints, lowRalliesShare: 100, minRallies,
      })],
    };
  }

  const lowRalliesShare = lowRalliesShareOf(best, minRallies);
  const second = ranked[1];
  if (!second) {
    return {
      kind: 'not_significant',
      recommended: { ra0: best.ra0, winProbA: best.winProbA, reasons: best.analysis.messages.slice(0, MAX_REASONS) },
      alternative: null,
      messages: [diagnosisMessage('matchup.diagnosis.notSignificant', 'info', {
        reason: 'noComparison', deltaPoints: 0, thresholdPoints, lowRalliesShare: percent(lowRalliesShare), minRallies,
      })],
    };
  }

  const alternative = ranked.slice(1).find((evaluation) => evaluation.paretoOptimal) ?? second;
  const context = reasonContextOf(input);

  const gapTenths = winTenths(best) - winTenths(second);
  const smallDifference = gapTenths < toTenths(thresholdPoints);
  const smallSample = lowRalliesShare >= LOW_SAMPLE_RALLIES_SHARE - EPSILON;
  const significant = !smallDifference && !smallSample;

  // `best` has the highest value in tenths, so the difference is never negative (and never -0).
  const leadTenths = Math.max(0, winTenths(best) - winTenths(alternative));
  const alternativeDelta = leadTenths === 0 ? 0 : -leadTenths / 10;
  const messages: MatchupMessage[] = [];
  if (!significant) {
    messages.push(diagnosisMessage('matchup.diagnosis.notSignificant', 'info', {
      reason: smallDifference && smallSample ? 'both' : smallDifference ? 'smallDifference' : 'smallSample',
      deltaPoints: gapTenths / 10,
      thresholdPoints,
      lowRalliesShare: percent(lowRalliesShare),
      minRallies,
    }));
  }
  if (smallDifference) {
    // "By a hair" is about the second start, whoever the alternative is: the lead it reports is the
    // one judged against the threshold, so the sentence can never show a lead above it.
    messages.push(diagnosisMessage('matchup.diagnosis.bestByAHair', 'info', {
      start: startOf(best),
      winProbability: winTenths(best) / 10,
      otherStart: startOf(second),
      deltaPoints: gapTenths / 10,
    }));
  } else {
    messages.push(diagnosisMessage(significant ? 'matchup.diagnosis.recommended' : 'matchup.diagnosis.bestSmallSample', significant ? 'pro' : 'info', {
      start: startOf(best),
      winProbability: winTenths(best) / 10,
      otherStart: startOf(alternative),
      deltaPoints: leadTenths / 10,
    }));
  }
  messages.push(diagnosisMessage('matchup.diagnosis.alternative', 'info', {
    start: startOf(alternative),
    winProbability: winTenths(alternative) / 10,
    otherStart: startOf(best),
    deltaPoints: alternativeDelta,
  }));
  const worst = ranked[ranked.length - 1];
  messages.push(diagnosisMessage('matchup.diagnosis.spread', 'info', {
    bestStart: startOf(best),
    bestWinProbability: winTenths(best) / 10,
    worstStart: startOf(worst),
    worstWinProbability: winTenths(worst) / 10,
    spreadPoints: (winTenths(best) - winTenths(worst)) / 10,
    starts: ranked.length,
  }));

  return {
    kind: significant ? 'clear' : 'not_significant',
    recommended: { ra0: best.ra0, winProbA: best.winProbA, reasons: reasonsOf(best, alternative, context) },
    alternative: {
      ra0: alternative.ra0,
      winProbA: alternative.winProbA,
      deltaPoints: alternativeDelta,
      reasons: reasonsOf(alternative, best, context),
    },
    messages,
  };
}
