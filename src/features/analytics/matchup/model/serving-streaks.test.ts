// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { AvoidProposal } from './diagnosis';
import { proposeAvoidConstraints } from './diagnosis';
import { playSet as play } from './history-test-utils';
import { buildTeamProfile } from './profile';
import {
  avoidServerConstraintId,
  MIN_STREAK_LENGTH,
  ownStreakMessage,
  proposeAvoidFromStreaks,
  servingStreaks,
  streakMessage,
  type ServingStreak,
} from './serving-streaks';
import { createMatchupParams, type EfficiencyFns, type MatchupPlayers, type RotationIndex } from './types';

const efficiency: EfficiencyFns = { serve: () => null, receive: () => null, attack: () => null, block: () => null };
const params = createMatchupParams({ referenceCp: 0.6, efficiency });

const lengths = (streaks: ServingStreak[]) => streaks.map((streak) => streak.length);

describe('servingStreaks', () => {
  it('reports runs from four points in a row (the exported threshold)', () => {
    expect(MIN_STREAK_LENGTH).toBe(4);
    expect(servingStreaks(play('bbb').A, play('bbb').B)).toEqual([]);
    const four = play('bbbb');
    expect(lengths(servingStreaks(four.A, four.B))).toEqual([4]);
    expect(lengths(servingStreaks(play('bbb').A, play('bbb').B, { minLength: 3 }))).toEqual([3]);
  });

  it('gives the set, the rotation A was stuck in, the server and the score from and to', () => {
    // A side-out first (A rotates to P6), then A serves and loses, then five points on the serve of b6.
    const { A, B } = play('aBbbbbba');
    expect(servingStreaks(A, B)).toEqual([{
      matchId: 'm',
      setNumber: 1,
      rotation: 1,
      setterPosition: 6,
      serverRotation: 1,
      serverKey: 'b6',
      length: 5,
      fromRally: 3,
      toRally: 7,
      from: { own: 1, opponent: 1 },
      to: { own: 1, opponent: 6 },
    }]);
  });

  it('a side-out breaks the run: three points, a side-out, three points are not six', () => {
    const { A, B } = play('bbbaBbbb');
    expect(servingStreaks(A, B)).toEqual([]);
    expect(lengths(servingStreaks(A, B, { minLength: 3 }))).toEqual([3, 3]);
  });

  it('a rotation change of A inside the run breaks it (a correction made by hand)', () => {
    const { A, B } = play('bbbbbb');
    const moved = A.map((rally, index) => (index >= 3 ? { ...rally, rotation: 4 as RotationIndex } : rally));
    expect(lengths(servingStreaks(A, B))).toEqual([6]);
    expect(servingStreaks(moved, B)).toEqual([]);
    expect(servingStreaks(moved, B, { minLength: 3 }).map((streak) => [streak.rotation, streak.length])).toEqual([[0, 3], [4, 3]]);
  });

  it('another player at the serve breaks the run (a substitution)', () => {
    const { A, B } = play('bbbbbb');
    const substituted = B.map((rally, index) => (index >= 2 ? { ...rally, actions: [{ skill: 'serve' as const, playerKey: 'sub' }] } : rally));
    expect(servingStreaks(A, substituted).map((streak) => [streak.serverKey, streak.length])).toEqual([['sub', 4]]);
  });

  it('never runs across two sets', () => {
    const first = play('bbb', { set: 1 });
    const second = play('bbb', { set: 2 });
    expect(servingStreaks([...first.A, ...second.A], [...first.B, ...second.B], { minLength: 3 }).map((streak) => [streak.setNumber, streak.length]))
      .toEqual([[1, 3], [2, 3]]);
    expect(servingStreaks([...first.A, ...second.A], [...first.B, ...second.B])).toEqual([]);
  });

  it('never runs across two matches', () => {
    const first = play('bbb', { matchId: 'm1' });
    const second = play('bbb', { matchId: 'm2' });
    expect(servingStreaks([...first.A, ...second.A], [...first.B, ...second.B])).toEqual([]);
  });

  it('lists the longest run first and equal runs in the order they were played', () => {
    const one = play('bbbbaBbbbbbaBbbbb', { set: 1 });
    const two = play('bbbb', { set: 2, rb: 3 });
    const streaks = servingStreaks([...two.A, ...one.A], [...one.B, ...two.B]);
    expect(streaks.map((streak) => [streak.length, streak.setNumber, streak.fromRally, streak.serverKey])).toEqual([
      [5, 1, 7, 'b6'],
      [4, 1, 1, 'b1'],
      [4, 1, 14, 'b5'],
      [4, 2, 1, 'b4'],
    ]);
  });

  it('a missing rally in between shows in the score and breaks the run', () => {
    const { A, B } = play('bbbbbb');
    const holed = A.filter((_, index) => index !== 2);
    expect(servingStreaks(holed, B)).toEqual([]);
    expect(lengths(servingStreaks(holed, B, { minLength: 2 }))).toEqual([3, 2]);
  });

  it('names the athlete in position 1 when the serve has no player, and no one without the records of the serving team', () => {
    const { A, B } = play('bbbb');
    const byLineup = B.map((rally) => ({ ...rally, actions: [], lineup: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'] }));
    expect(servingStreaks(A, byLineup)[0].serverKey).toBe('p1');
    const alone = servingStreaks(A);
    expect(alone).toHaveLength(1);
    expect(alone[0].serverKey).toBeNull();
    expect(alone[0].serverRotation).toBe(0);
    expect(alone[0].length).toBe(4);
  });

  it('with no named server, the same server is the same rotation of the serving team', () => {
    const { A } = play('bbbb');
    const twoRotations = A.map((rally, index) => (index >= 2 ? { ...rally, opponentRotation: 1 as RotationIndex } : rally));
    expect(servingStreaks(twoRotations)).toEqual([]);
  });

  it('has no score when the records have none', () => {
    const { A, B } = play('bbbb');
    const bare = A.map(({ scoreBefore: _scoreBefore, ...rally }) => rally);
    const [streak] = servingStreaks(bare, B);
    expect(streak.length).toBe(4);
    expect(streak.from).toBeNull();
    expect(streak.to).toBeNull();
  });

  it('read the other way round gives the runs a team made on its own serve', () => {
    const { A, B } = play('bbbbb', { ra: 2, rb: 4 });
    const [made] = servingStreaks(A, B);
    // From the side of B: B is the serving team, in P3 (index 4).
    expect(made.rotation).toBe(2);
    expect(made.serverRotation).toBe(4);
    expect(servingStreaks(B, A)).toEqual([]);
  });

  it('is empty with no rally', () => {
    expect(servingStreaks([], [])).toEqual([]);
  });
});

describe('streak sentences', () => {
  const players: MatchupPlayers = { b6: { key: 'b6', jersey: '9', name: 'Rossi', role: null } };
  const [streak] = servingStreaks(play('aBbbbbba').A, play('aBbbbbba').B);

  it('says where the team was stuck, on whose serve, how many points and from which score to which', () => {
    expect(streakMessage(streak, players)).toEqual({
      key: 'matchup.streak.run',
      tone: 'con',
      params: {
        setNumber: 1, setterPosition: 6, serverKey: 'b6', serverJersey: '9', points: 5,
        ownScoreFrom: 1, opponentScoreFrom: 1, ownScoreTo: 1, opponentScoreTo: 6,
      },
    });
  });

  it('falls back to the key as the shirt number, to a sentence with no score, to one with no server', () => {
    expect(streakMessage(streak).params.serverJersey).toBe('b6');
    expect(streakMessage({ ...streak, from: null }, players)).toEqual({
      key: 'matchup.streak.runNoScore', tone: 'con',
      params: { setNumber: 1, setterPosition: 6, serverKey: 'b6', serverJersey: '9', points: 5 },
    });
    expect(streakMessage({ ...streak, serverKey: null }, players)).toEqual({
      key: 'matchup.streak.runUnknownServer', tone: 'con', params: { setNumber: 1, setterPosition: 6, points: 5 },
    });
  });

  it('a run made on the own serve names the rotation of the serving team', () => {
    expect(ownStreakMessage({ ...streak, serverRotation: 3 }, players)).toEqual({
      key: 'matchup.streak.ownRun', tone: 'pro',
      params: { setNumber: 1, setterPosition: 4, serverKey: 'b6', serverJersey: '9', points: 5 },
    });
    expect(ownStreakMessage({ ...streak, serverKey: null })).toBeNull();
    expect(ownStreakMessage({ ...streak, serverRotation: null })).toBeNull();
  });
});

describe('proposeAvoidFromStreaks', () => {
  const empty = buildTeamProfile([], {}, params);
  const B = buildTeamProfile([], { b1: { key: 'b1', jersey: '9', role: null }, b6: { key: 'b6', jersey: '4', role: null } }, params);
  const base = { A: empty, B, params };
  const streakOf = (serverKey: string | null, rotation: number, length: number, setNumber = 1, fromRally = 1): ServingStreak => ({
    matchId: 'm', setNumber, rotation: rotation as RotationIndex, setterPosition: ([1, 6, 5, 4, 3, 2] as const)[rotation],
    serverRotation: 0, serverKey, length, fromRally, toRally: fromRally + length - 1, from: null, to: null,
  });
  const profileProposal = (serverKey: string, rotations: number[], priority: 1 | 2 | 3 = 1): AvoidProposal => ({
    constraint: { kind: 'avoidServer', id: avoidServerConstraintId(serverKey), priority, theirServerKey: serverKey, against: { rotations: rotations as RotationIndex[] } },
    reason: { key: 'matchup.diagnosis.proposal.avoidServer', params: { serverKey }, tone: 'info' },
    accepted: 'proposed',
  });

  it('proposes nothing with no run and no profile proposal', () => {
    expect(proposeAvoidFromStreaks([], base)).toEqual([]);
    expect(proposeAvoidConstraints(base)).toEqual([]);
  });

  it('turns the runs of a server into one request: keep him away from the rotations where the team was stuck', () => {
    const proposals = proposeAvoidFromStreaks([streakOf('b1', 3, 5), streakOf('b1', 0, 4, 2), streakOf('b1', 3, 4, 3)], base);
    expect(proposals).toHaveLength(1);
    expect(proposals[0].constraint).toEqual({
      kind: 'avoidServer', id: 'avoid-server-b1', priority: 1, theirServerKey: 'b1', against: { rotations: [3, 0] },
    });
    expect(proposals[0].accepted).toBe('proposed');
    expect(proposals[0].source).toBe('streak');
    expect(proposals[0].streaks.map((streak) => streak.length)).toEqual([5, 4, 4]);
    expect(proposals[0].reason).toEqual({
      key: 'matchup.streak.proposal.avoidServer', tone: 'info',
      params: { serverKey: 'b1', serverJersey: '9', setterPositions: '4,1', points: 5, runs: 3 },
    });
    expect(proposals[0].reasons).toEqual([proposals[0].reason]);
  });

  it('ignores runs below the threshold and runs with no named server', () => {
    expect(proposeAvoidFromStreaks([streakOf('b1', 3, 3), streakOf(null, 2, 7)], base)).toEqual([]);
    expect(proposeAvoidFromStreaks([streakOf('b1', 3, 3)], { ...base, minLength: 3 })).toHaveLength(1);
  });

  it('orders the servers by their longest run and gives priorities 1, 2, 3, 3', () => {
    const streaks = [streakOf('b6', 1, 4), streakOf('b1', 3, 6), streakOf('x', 2, 5), streakOf('y', 2, 4, 2)];
    const proposals = proposeAvoidFromStreaks(streaks, { ...base, maxProposals: 10 });
    expect(proposals.map((proposal) => [proposal.constraint.theirServerKey, proposal.constraint.priority]))
      .toEqual([['b1', 1], ['x', 2], ['b6', 3], ['y', 3]]);
    expect(proposeAvoidFromStreaks(streaks, base)).toHaveLength(3);
    expect(proposeAvoidFromStreaks(streaks, { ...base, maxProposals: 0 })).toEqual([]);
  });

  it('merges a server named by the runs and by the profiles into one request, with both reasons', () => {
    const fromProfile = [profileProposal('b1', [5, 3]), profileProposal('b6', [5], 2)];
    const proposals = proposeAvoidFromStreaks([streakOf('b1', 3, 5)], { ...base, profileProposals: fromProfile });
    expect(proposals.map((proposal) => proposal.constraint.id)).toEqual(['avoid-server-b1', 'avoid-server-b6']);
    expect(new Set(proposals.map((proposal) => proposal.constraint.id)).size).toBe(proposals.length);
    const [both, profileOnly] = proposals;
    expect(both.source).toBe('both');
    // The rotation of the run first, then the other one of the profile, each once.
    expect(both.constraint.against).toEqual({ rotations: [3, 5] });
    expect(both.reason.key).toBe('matchup.streak.proposal.avoidServer');
    expect(both.reasons.map((reason) => reason.key)).toEqual(['matchup.streak.proposal.avoidServer', 'matchup.diagnosis.proposal.avoidServer']);
    expect(profileOnly.source).toBe('profile');
    expect(profileOnly.streaks).toEqual([]);
    expect(profileOnly.reason).toBe(fromProfile[1].reason);
    expect(profileOnly.constraint).toEqual({ ...fromProfile[1].constraint, priority: 2 });
  });

  it('with no run gives the proposals of the profiles as they are', () => {
    const fromProfile = [profileProposal('b6', [5])];
    const proposals = proposeAvoidFromStreaks([], { ...base, profileProposals: fromProfile });
    expect(proposals).toHaveLength(1);
    expect(proposals[0].constraint).toEqual(fromProfile[0].constraint);
    expect(proposals[0].reason).toBe(fromProfile[0].reason);
  });

  it('uses the same id as the proposals of the diagnosis', () => {
    expect(avoidServerConstraintId('k')).toBe('avoid-server-k');
  });
});
