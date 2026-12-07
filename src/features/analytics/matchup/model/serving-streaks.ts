// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Serving runs: the points a team wins one after the other on the serve of the same player, while
// the other team stays in the same rotation ("stuck in P4 on the serve of #9: 5 points in a row").
// From the runs a team suffered come proposals of "avoid" requests, in the same shape as those of
// the diagnosis (diagnosis.ts), so the UI can accept, edit or drop them in the same way.
//
// A run is counted on the rallies the server's team serves AND wins. It ends with a side-out (the
// receiving team wins a rally), with the end of the set, when the receiving team is found in
// another rotation (a correction made by hand), when another player serves (a substitution), or
// when the score says that a rally in between is missing.
//
// Pure module: it reads TeamRally records only.

import type { AvoidServerConstraint } from './constraints';
import { proposeAvoidConstraints } from './diagnosis';
import type { AvoidProposal } from './diagnosis';
import { currentMatchMessage } from './history-messages';
import type { TeamProfile } from './profile';
import { setterPositionOfRotation } from './types';
import type { CourtPos, MatchupMessage, MatchupParams, MatchupPlayers, RotationIndex, TeamRally } from './types';

/** A run is reported from this many points in a row. */
export const MIN_STREAK_LENGTH = 4;

/** Points of the receiving team (own) and of the serving team (opponent). */
export interface StreakScore {
  own: number;
  opponent: number;
}

export interface ServingStreak {
  matchId: string;
  setNumber: number;
  /** The rotation the RECEIVING team was stuck in. */
  rotation: RotationIndex;
  setterPosition: CourtPos;
  /** The rotation of the serving team, when known. */
  serverRotation: RotationIndex | null;
  /** The player who served the run; null when the file does not say who served. */
  serverKey: string | null;
  /** Points in a row won on that serve. */
  length: number;
  /** First and last rally of the run. */
  fromRally: number;
  toRally: number;
  /** The score before the first point of the run and after its last one; null when the score is not recorded. */
  from: StreakScore | null;
  to: StreakScore | null;
}

export interface ServingStreaksOptions {
  /** Shortest run returned. Default MIN_STREAK_LENGTH. */
  minLength?: number;
}

const rallyId = (rally: Pick<TeamRally, 'matchId' | 'setNumber' | 'rallyNumber'>): string =>
  `${rally.matchId}|${rally.setNumber}|${rally.rallyNumber}`;

/** Who serves a rally of the serving team: the player of its serve, else the athlete in position 1. */
function serverOf(rally: TeamRally | undefined): string | null {
  if (!rally) return null;
  const serve = rally.actions.find((action) => action.skill === 'serve' && action.playerKey);
  return serve?.playerKey ?? rally.lineup?.[0] ?? null;
}

interface OpenRun {
  first: TeamRally;
  last: TeamRally;
  serverKey: string | null;
  serverRotation: RotationIndex | null;
  length: number;
}

/**
 * The serving runs a team suffered.
 *
 * `receiving` are the rally records of the team that receives (the one stuck in a rotation),
 * `serving` those of the other team for the same matches (they name the server; without them the
 * runs are still found, with no server). To read the runs a team MADE on its own serve, pass the
 * two lists the other way round.
 *
 * Longest run first; runs of the same length in the order they were played.
 */
export function servingStreaks(
  receiving: ReadonlyArray<TeamRally>,
  serving: ReadonlyArray<TeamRally> = [],
  options: ServingStreaksOptions = {},
): ServingStreak[] {
  const minLength = Math.max(1, Math.floor(options.minLength ?? MIN_STREAK_LENGTH));
  const servingById = new Map(serving.map((rally) => [rallyId(rally), rally]));
  const ordered = [...receiving].sort((a, b) =>
    (a.matchId < b.matchId ? -1 : a.matchId > b.matchId ? 1 : 0) || a.setNumber - b.setNumber || a.rallyNumber - b.rallyNumber);

  const streaks: ServingStreak[] = [];
  // Held in an object: the compiler cannot follow a variable that a closure sets back to null.
  const state: { run: OpenRun | null } = { run: null };
  const close = (): void => {
    const run = state.run;
    if (run && run.length >= minLength) {
      const { first, last } = run;
      streaks.push({
        matchId: first.matchId,
        setNumber: first.setNumber,
        rotation: first.rotation,
        setterPosition: setterPositionOfRotation(first.rotation),
        serverRotation: run.serverRotation,
        serverKey: run.serverKey,
        length: run.length,
        fromRally: first.rallyNumber,
        toRally: last.rallyNumber,
        from: first.scoreBefore ? { ...first.scoreBefore } : null,
        to: last.scoreBefore ? { own: last.scoreBefore.own, opponent: last.scoreBefore.opponent + 1 } : null,
      });
    }
    state.run = null;
  };

  for (const rally of ordered) {
    // A rally the team serves, or a side-out it wins, ends any run.
    if (rally.serving || rally.won) {
      close();
      continue;
    }
    const serverKey = serverOf(servingById.get(rallyId(rally)));
    const serverRotation = rally.opponentRotation ?? servingById.get(rallyId(rally))?.rotation ?? null;
    const open = state.run;
    const continues = open !== null
      && open.first.matchId === rally.matchId
      && open.first.setNumber === rally.setNumber
      && open.first.rotation === rally.rotation
      && open.serverKey === serverKey
      // With no name, the same server is the same rotation of the serving team.
      && (serverKey !== null || open.serverRotation === serverRotation)
      // The score tells when a rally in between is missing from the records.
      && (!open.last.scoreBefore || !rally.scoreBefore
        || (rally.scoreBefore.own === open.last.scoreBefore.own && rally.scoreBefore.opponent === open.last.scoreBefore.opponent + 1));
    if (open !== null && continues) {
      open.last = rally;
      open.length += 1;
    } else {
      close();
      state.run = { first: rally, last: rally, serverKey, serverRotation, length: 1 };
    }
  }
  close();

  return streaks.sort((a, b) =>
    b.length - a.length
    || (a.matchId < b.matchId ? -1 : a.matchId > b.matchId ? 1 : 0)
    || a.setNumber - b.setNumber
    || a.fromRally - b.fromRally);
}

const jerseyOf = (players: MatchupPlayers | undefined, key: string): string => players?.[key]?.jersey ?? key;

/**
 * The sentence of a run the team suffered (tone "con"): "stuck in P4 on the serve of #9: 5 points
 * in a row". `serverPlayers` are the athletes of the serving team.
 */
export function streakMessage(streak: ServingStreak, serverPlayers?: MatchupPlayers): MatchupMessage {
  const base = { setNumber: streak.setNumber, setterPosition: streak.setterPosition, points: streak.length };
  if (streak.serverKey === null) return currentMatchMessage('matchup.streak.runUnknownServer', 'con', base);
  const run = { ...base, serverKey: streak.serverKey, serverJersey: jerseyOf(serverPlayers, streak.serverKey) };
  if (!streak.from || !streak.to) return currentMatchMessage('matchup.streak.runNoScore', 'con', run);
  return currentMatchMessage('matchup.streak.run', 'con', {
    ...run,
    ownScoreFrom: streak.from.own,
    opponentScoreFrom: streak.from.opponent,
    ownScoreTo: streak.to.own,
    opponentScoreTo: streak.to.opponent,
  });
}

/** True for the sentences of a serving run (suffered or made): the UI lists them apart from the rotation sentences. */
export function isStreakMessage(message: Pick<MatchupMessage, 'key'>): boolean {
  return message.key === 'matchup.streak.run' || message.key === 'matchup.streak.runNoScore'
    || message.key === 'matchup.streak.runUnknownServer' || message.key === 'matchup.streak.ownRun';
}

/**
 * The sentence of a run the team MADE on its own serve (tone "pro"), for a streak read with the
 * lists the other way round: its rotation is then the one of the opponent, so the rotation named
 * is `serverRotation`, the one of the team itself. Null when the server or that rotation is unknown.
 */
export function ownStreakMessage(streak: ServingStreak, serverPlayers?: MatchupPlayers): MatchupMessage | null {
  if (streak.serverKey === null || streak.serverRotation === null) return null;
  return currentMatchMessage('matchup.streak.ownRun', 'pro', {
    setNumber: streak.setNumber,
    setterPosition: setterPositionOfRotation(streak.serverRotation),
    serverKey: streak.serverKey,
    serverJersey: jerseyOf(serverPlayers, streak.serverKey),
    points: streak.length,
  });
}

// ---------------------------------------------------------------------------------------------
// Proposals of "avoid" requests from the runs
// ---------------------------------------------------------------------------------------------

/** An AvoidProposal that says where it comes from: usable wherever an AvoidProposal is. */
export interface StreakAvoidProposal extends AvoidProposal {
  /** 'streak': from the runs of this match; 'profile': from proposeAvoidConstraints; 'both': the same server in the two. */
  source: 'streak' | 'profile' | 'both';
  /** The runs of that server, longest first; empty for 'profile'. */
  streaks: ServingStreak[];
  /** Every reason: the sentence of the runs first, then the one of the profile. `reason` is the first of them. */
  reasons: MatchupMessage[];
}

export interface ProposeAvoidFromStreaksInput {
  /** The team that chooses the start (the one that suffered the runs). */
  A: TeamProfile;
  /** The opponent (its servers made the runs). */
  B: TeamProfile;
  params: MatchupParams;
  /** Runs shorter than this give no proposal. Default MIN_STREAK_LENGTH. */
  minLength?: number;
  /** Most proposals returned. Default 3. */
  maxProposals?: number;
  /** The proposals of the profiles; proposeAvoidConstraints({ A, B, params }) when omitted, none with an empty list. */
  profileProposals?: readonly AvoidProposal[];
}

const DEFAULT_MAX_STREAK_PROPOSALS = 3;

/** Same id as the proposals of the diagnosis: one request for each server, whoever proposes it. */
export const avoidServerConstraintId = (serverKey: string): string => `avoid-server-${serverKey}`;

const rotationsOf = (constraint: AvoidServerConstraint): readonly RotationIndex[] =>
  ('rotations' in constraint.against ? constraint.against.rotations : []);

/**
 * "Keep their server X away from the serve when I am in the rotations where he ran away".
 *
 * One proposal for each server of B with a run of at least `minLength` points (runs with no named
 * server give none), the longest run first; the rotations are those A was stuck in, the worst
 * first. They are merged with the proposals of the profiles (proposeAvoidConstraints): a server
 * named by both gives ONE proposal, with the rotations of the runs first and then the others,
 * and both reasons. Proposals that come from the runs are listed first; the priority follows the
 * final order (1, 2, then 3).
 *
 * A server whom the profile of B never shows at the serve of a rotation (he came in for a few
 * rallies) is still proposed: the run is a fact. Its request is then not measurable and takes no
 * part in the comparison of the starts, as for any request (ConstraintMeasure.resolved).
 */
export function proposeAvoidFromStreaks(streaks: ReadonlyArray<ServingStreak>, input: ProposeAvoidFromStreaksInput): StreakAvoidProposal[] {
  const minLength = Math.max(1, Math.floor(input.minLength ?? MIN_STREAK_LENGTH));
  const limit = Math.max(0, Math.floor(input.maxProposals ?? DEFAULT_MAX_STREAK_PROPOSALS));
  const profileProposals = input.profileProposals ?? proposeAvoidConstraints({ A: input.A, B: input.B, params: input.params });
  const profileByServer = new Map(profileProposals.map((proposal) => [proposal.constraint.theirServerKey, proposal]));

  // Runs by server, in the order of the list (longest first).
  const byServer = new Map<string, ServingStreak[]>();
  const sorted = [...streaks].sort((a, b) => b.length - a.length || a.setNumber - b.setNumber || a.fromRally - b.fromRally);
  for (const streak of sorted) {
    if (streak.serverKey === null || streak.length < minLength) continue;
    const list = byServer.get(streak.serverKey) ?? [];
    list.push(streak);
    byServer.set(streak.serverKey, list);
  }

  const merged: Array<Omit<StreakAvoidProposal, 'constraint'> & { constraint: Omit<AvoidServerConstraint, 'priority'> }> = [];
  for (const [serverKey, runs] of byServer) {
    const fromProfile = profileByServer.get(serverKey);
    const rotations: RotationIndex[] = [];
    for (const rotation of [...runs.map((run) => run.rotation), ...(fromProfile ? rotationsOf(fromProfile.constraint) : [])]) {
      if (!rotations.includes(rotation)) rotations.push(rotation);
    }
    const reason = currentMatchMessage('matchup.streak.proposal.avoidServer', 'info', {
      serverKey,
      serverJersey: jerseyOf(input.B.players, serverKey),
      setterPositions: [...new Set(runs.map((run) => run.setterPosition))].join(','),
      points: runs[0].length,
      runs: runs.length,
    });
    merged.push({
      constraint: {
        kind: 'avoidServer',
        id: fromProfile?.constraint.id ?? avoidServerConstraintId(serverKey),
        theirServerKey: serverKey,
        against: { rotations },
        ...(fromProfile?.constraint.label !== undefined ? { label: fromProfile.constraint.label } : {}),
      },
      reason,
      reasons: fromProfile ? [reason, fromProfile.reason] : [reason],
      accepted: 'proposed',
      source: fromProfile ? 'both' : 'streak',
      streaks: runs,
    });
  }
  for (const proposal of profileProposals) {
    if (byServer.has(proposal.constraint.theirServerKey)) continue;
    merged.push({ ...proposal, reasons: [proposal.reason], source: 'profile', streaks: [] });
  }

  return merged.slice(0, limit).map((proposal, index): StreakAvoidProposal => ({
    ...proposal,
    constraint: { ...proposal.constraint, priority: Math.min(3, index + 1) as 1 | 2 | 3 },
  }));
}
