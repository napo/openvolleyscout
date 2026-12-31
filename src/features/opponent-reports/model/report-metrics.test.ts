import { describe, expect, it } from 'vitest';
import type { SkillEvaluation, SkillType, TeamSide } from '@src/domain/common/enums';
import type { MatchEvent } from '@src/domain/events/types';
import type { MatchRosterPlayer } from '@src/domain/match/types';
import type { BallTouch } from '@src/domain/touch/types';
import type { RallyStats } from '@src/features/scouting/model/match-stats';
import { teamListRoles } from './athlete-roles';
import { buildTouchCourtContext } from './court-context';
import { computeOpponentReportMetrics, toReportPlayer } from './report-metrics';

function lineup(side: TeamSide, prefix: string, setterPosition = 1) {
  return {
    teamSide: side,
    setterPlayerId: `${prefix}${setterPosition}`,
    liberoPlayerIds: [],
    displaySide: 'left' as const,
    slots: [1, 2, 3, 4, 5, 6].map((position) => ({ courtPosition: position, playerId: `${prefix}${position}` })),
  };
}

let touchSeq = 0;
function touch(
  setNumber: number,
  rallyNumber: number,
  teamSide: TeamSide,
  playerId: string,
  skill: SkillType,
  evaluation: SkillEvaluation,
  extra: Partial<BallTouch> = {},
): BallTouch {
  touchSeq += 1;
  return { id: `t${touchSeq}`, setNumber, rallyNumber, sequenceNumber: touchSeq, teamSide, playerId, skill, evaluation, createdAt: touchSeq, ...extra };
}

/** Events + rally stats for a list of rallies of set 1. */
function buildMatch(rallies: Array<{ serving: TeamSide; winner: TeamSide; touches: BallTouch[] }>) {
  const events: MatchEvent[] = [{
    id: 'set1', type: 'set_started', setNumber: 1, createdAt: 0,
    homeLineup: lineup('home', 'h'), awayLineup: lineup('away', 'a'), servingTeam: 'home',
  } as MatchEvent];
  const rallyStats: RallyStats[] = rallies.map((rally, index) => {
    rally.touches.forEach((entry) => events.push({ id: `e-${entry.id}`, type: 'touch_recorded', createdAt: entry.createdAt, touch: entry }));
    events.push({ id: `p${index}`, type: 'point_awarded', createdAt: 1000 + index, setNumber: 1, rallyNumber: index + 1, teamSide: rally.winner });
    return {
      setNumber: 1, rallyNumber: index + 1, touches: rally.touches, dataVolleyCode: '',
      servingTeam: rally.serving, pointWinner: rally.winner, terminalReason: null,
    };
  });
  return { events, rallyStats };
}

describe('court context', () => {
  it('follows rotations and substitutions', () => {
    const events: MatchEvent[] = [
      { id: 's', type: 'set_started', setNumber: 1, createdAt: 0, homeLineup: lineup('home', 'h'), awayLineup: lineup('away', 'a'), servingTeam: 'away' } as MatchEvent,
      { id: 'x1', type: 'touch_recorded', createdAt: 1, touch: touch(1, 1, 'home', 'h2', 'receive', '#') },
      { id: 'p1', type: 'point_awarded', createdAt: 2, setNumber: 1, rallyNumber: 1, teamSide: 'home' },
      { id: 'sub', type: 'substitution_made', createdAt: 3, setNumber: 1, teamSide: 'home', playerOutId: 'h3', playerInId: 'h7' },
      { id: 'x2', type: 'touch_recorded', createdAt: 4, touch: touch(1, 2, 'home', 'h7', 'attack', '#') },
      { id: 'x3', type: 'touch_recorded', createdAt: 5, touch: touch(1, 2, 'home', 'h2', 'serve', '+') },
    ];
    const context = buildTouchCourtContext(events);
    const [first, second, third] = events.filter((event) => event.type === 'touch_recorded').map((event) => context.get((event as { touch: BallTouch }).touch.id));
    expect(first).toMatchObject({ rotation: 1, playerPosition: 2 });
    expect(first?.lineup).toEqual(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
    // Side-out: everyone moves one place, the setter from 1 to 6; h3 (now in 2) was replaced by h7.
    expect(second).toMatchObject({ rotation: 6, playerPosition: 2 });
    expect(third).toMatchObject({ rotation: 6, playerPosition: 1 });
    expect(third?.lineup).toEqual(['h2', 'h7', 'h4', 'h5', 'h6', 'h1']);
  });
});

describe('opponent report metrics', () => {
  const roster = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((id, index) => ({
    id, jerseyNumber: index + 1, firstName: '', lastName: `Player${index + 1}`, source: 'manual',
  })) as unknown as MatchRosterPlayer[];

  const { events, rallyStats } = buildMatch([
    // Away (the opponent) receives badly in back row, attacks out.
    { serving: 'home', winner: 'home', touches: [
      touch(1, 1, 'home', 'h1', 'serve', '+'),
      touch(1, 1, 'away', 'a5', 'receive', '-', { endZoneCode: '5' }),
      touch(1, 1, 'away', 'a1', 'set', '+'),
      touch(1, 1, 'away', 'a4', 'attack', '='),
    ] },
    // Perfect reception by a front-row receiver who then scores herself: side-out.
    { serving: 'home', winner: 'away', touches: [
      touch(1, 2, 'home', 'h1', 'serve', '-'),
      touch(1, 2, 'away', 'a2', 'receive', '#', { endZoneCode: '1' }),
      touch(1, 2, 'away', 'a1', 'set', '#'),
      touch(1, 2, 'away', 'a2', 'attack', '#'),
    ] },
    // Away now serves (rotated: setter in 6) and misses.
    { serving: 'away', winner: 'home', touches: [touch(1, 3, 'away', 'a2', 'serve', '=')] },
  ]);

  const metrics = computeOpponentReportMetrics([{
    matchId: 'm1', side: 'away', events, rallies: rallyStats, roster,
    rotationStats: [{ rotationNumber: 1, sideOutAttempts: 2, sideOutWins: 1, sideOutPercentage: 0.5, breakPointAttempts: 0, breakPointWins: 0, breakPointPercentage: null, pointsScored: 1, pointsConceded: 1 }],
  }]);

  it('counts the sample and the starting rotation', () => {
    expect(metrics.sample).toEqual({ matches: 1, sets: 1, rallies: 3 });
    expect(metrics.startingRotations).toEqual([{ matchId: 'm1', setNumber: 1, rotation: 1, serving: false }]);
    expect(metrics.startingRotationCounts[1]).toEqual({ serve: 0, receive: 1 });
    expect(metrics.rotations.find((row) => row.rotation === 1)?.sideOut).toEqual({ count: 1, total: 2, rate: 0.5 });
  });

  it('counts every touch of each player of the analysed team', () => {
    const keyOf = (id: string) => toReportPlayer(roster.find((entry) => entry.id === id)!).key;
    expect(metrics.touchesByPlayer).toMatchObject({ [keyOf('a1')]: 2, [keyOf('a2')]: 3, [keyOf('a4')]: 1, [keyOf('a5')]: 1 });
  });

  it('counts the attacks with no written set before them as sets of the setter on court', () => {
    const built = buildMatch([{ serving: 'home', winner: 'home', touches: [
      touch(1, 1, 'home', 'h1', 'serve', '+'),
      touch(1, 1, 'away', 'a5', 'receive', '+'),
      touch(1, 1, 'away', 'a4', 'attack', '-'), // set not written: one for a1
      touch(1, 1, 'home', 'h2', 'dig', '+'),
      touch(1, 1, 'home', 'h3', 'attack', '-'),
      touch(1, 1, 'away', 'a5', 'dig', '+'),
      touch(1, 1, 'away', 'a6', 'set', '+'), // written, by another athlete
      touch(1, 1, 'away', 'a2', 'attack', '-'),
      touch(1, 1, 'away', 'a1', 'attack', '='), // the setter's own attack
    ] }]);
    const result = computeOpponentReportMetrics([{ matchId: 'm', side: 'away', events: built.events, rallies: built.rallyStats, roster, rotationStats: [] }]);
    const count = (id: string) => result.touchesByPlayer?.[toReportPlayer(roster.find((entry) => entry.id === id)!).key];
    expect([count('a1'), count('a6'), count('a4')]).toEqual([2, 1, 1]);
  });

  it('takes the role from the team list, else from most of the matches', () => {
    const as = (role?: string) => roster.map((entry) => (entry.id === 'a3' ? { ...entry, role } : entry)) as unknown as MatchRosterPlayer[];
    const base = { side: 'away' as const, events, rallies: rallyStats, rotationStats: [] };
    const inputs = [as('opposite'), as('outside_hitter'), as('outside_hitter')].map((entries, i) => ({ ...base, matchId: `m${i}`, roster: entries }));
    const roleOf3 = (list: typeof inputs, teamRoles?: ReturnType<typeof teamListRoles>) => computeOpponentReportMetrics(list.map((input) => ({ ...input, teamRoles })))
      .teamPlayers?.find((entry) => entry.player.jersey === '3')?.role;
    expect(roleOf3(inputs)).toBe('outside_hitter');
    const listed = teamListRoles([{ id: 'archive-3', jerseyNumber: 3, firstName: '', lastName: 'Player3', playerCode: '', role: 'middle_blocker' }]);
    expect(listed.get('archive-3')).toBe('middle_blocker');
    expect(roleOf3(inputs, listed)).toBe('middle_blocker');
  });

  it('lists the athletes who played, by jersey, starters included even without a touch', () => {
    expect(metrics.teamPlayers?.map((entry) => entry.player.jersey)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(metrics.teamPlayers?.every((entry) => entry.matches === 1)).toBe(true);
    const twice = computeOpponentReportMetrics(['m1', 'm2'].map((matchId) => ({ matchId, side: 'away' as const, events, rallies: rallyStats, roster, rotationStats: [] })));
    expect(twice.teamPlayers?.[0].matches).toBe(2);
  });

  it('counts the starting rotations of the latest matches, ordered by date', () => {
    const base = { side: 'away' as const, events, rallies: rallyStats, roster, rotationStats: [] };
    const latest = computeOpponentReportMetrics([
      { ...base, matchId: 'old', playedAt: '2026-01-01', events: [] },
      ...['b', 'c', 'd', 'e'].map((id, i) => ({ ...base, matchId: id, playedAt: `2026-0${i + 2}-01` })),
    ]).recentStartingRotationCounts!;
    expect(latest.matches).toBe(4);
    expect(latest.counts[1]).toEqual({ serve: 0, receive: 4 });
  });

  it('finds the six that started together, turned so the setter is in zone 1, with one libero per job', () => {
    const lineupOf = (keys: string[]) => keys.map((id) => toReportPlayer(roster.find((entry) => entry.id === id)!).key);
    expect(metrics.startingLineup?.slots.map((player) => player.key)).toEqual(lineupOf(['a1', 'a2', 'a3', 'a4', 'a5', 'a6']));
    expect(metrics.startingLineup).toMatchObject({ sets: 1, totalSets: 1 });
    const liberoRoster = [...roster, ...['l1', 'l2'].map((id, index) => ({ id, jerseyNumber: 20 + index, firstName: '', lastName: `Libero${index + 1}`, isLibero: true, source: 'manual' }))] as unknown as MatchRosterPlayer[];
    const rallies = [{ ...rallyStats[0], rallyNumber: 9, touches: [
      touch(1, 9, 'away', 'l1', 'receive', '#'), touch(1, 9, 'away', 'l1', 'receive', '+'), touch(1, 9, 'away', 'l2', 'dig', '+'),
    ] }];
    const withLiberos = computeOpponentReportMetrics([{ matchId: 'm1', side: 'away', events, rallies, roster: liberoRoster, rotationStats: [] }]);
    expect(withLiberos.startingLineup?.liberos.map((entry) => [entry.player.name, entry.use])).toEqual([['Libero1', 'reception'], ['Libero2', 'defence']]);
  });

  it('measures reception per receiver and per rotation', () => {
    const byName = Object.fromEntries(metrics.receivers.map((row) => [row.player.name, row.positive]));
    expect(byName.Player2).toEqual({ count: 1, total: 1, rate: 1 });
    expect(byName.Player5).toEqual({ count: 0, total: 1, rate: 0 });
    expect(metrics.receptionTeam.positive.rate).toBe(0.5);
    expect(metrics.rotations.find((row) => row.rotation === 1)?.receptionPositive.total).toBe(2);
  });

  it('compares rally outcomes after different receivers in the same rotation', () => {
    const p5 = metrics.receiverSideOut?.find(row => row.player.name === 'Player5');
    const p2 = metrics.receiverSideOut?.find(row => row.player.name === 'Player2');
    expect(p5).toMatchObject({ rotation: 1, sideOut: { count: 0, total: 1 }, others: { count: 1, total: 1 } });
    expect(p2).toMatchObject({ rotation: 1, sideOut: { count: 1, total: 1 }, others: { count: 0, total: 1 } });
  });

  it('follows the first ball after reception, and the front-row receiver', () => {
    const perfect = metrics.firstBall.find((row) => row.evaluation === '#')!;
    expect(perfect.kill.rate).toBe(1);
    expect(perfect.sideOut.rate).toBe(1);
    const poor = metrics.firstBall.find((row) => row.evaluation === '-')!;
    expect(poor.attackLost.rate).toBe(1);
    expect(metrics.positiveReception.receiverFrontRow.total).toBe(1);
    expect(metrics.positiveReception.frontRowReceiverAttacks.kill.rate).toBe(1);
    expect(metrics.positiveReception.receiverBackRow.total).toBe(0);
  });

  it('counts direct errors and suggests the weakest receiver as serve target', () => {
    const errors = Object.fromEntries(metrics.errors.map((row) => [row.player.name, row]));
    expect(errors.Player2.serve).toEqual({ count: 1, total: 1, rate: 1 });
    expect(errors.Player4.attack).toEqual({ count: 1, total: 1, rate: 1 });
    expect(metrics.serveTargets).toEqual([expect.objectContaining({ rotation: 1, zone: '5', zoneShare: 1 })]);
    expect(metrics.serveTargets[0].player.name).toBe('Player5');
  });

  it('records who stood where when receiving in each rotation', () => {
    const rotationOne = metrics.receptionLineups.find((row) => row.rotation === 1)!;
    expect(rotationOne.receptions).toBe(2);
    expect(rotationOne.slots.map((slot) => slot.player?.name)).toEqual(['Player1', 'Player2', 'Player3', 'Player4', 'Player5', 'Player6']);
    expect(rotationOne.slots[0].share).toBe(1);
  });

  it('chooses serve targets only among receivers with enough receptions', () => {
    const strict = computeOpponentReportMetrics([{
      matchId: 'm1', side: 'away', events, rallies: rallyStats, roster, rotationStats: [],
    }], { minReceptions: 2 });
    expect(strict.serveTargets).toEqual([]);
  });

  it('uses a stable label and key when a roster player has neither jersey nor name', () => {
    const rosterEntry: MatchRosterPlayer = { ...roster[0], firstName: '', lastName: '' };
    Object.defineProperty(rosterEntry, 'jerseyNumber', { value: undefined });
    expect(toReportPlayer(rosterEntry)).toEqual({
      key: `#|${rosterEntry.id}`,
      jersey: '',
      name: rosterEntry.id,
    });
  });

  describe('libero placement in receptionLineups', () => {
    const rosterWithRoles = [
      { id: 'a1', jerseyNumber: 1, firstName: '', lastName: 'Setter1', role: 'setter', source: 'manual' },
      { id: 'a2', jerseyNumber: 2, firstName: '', lastName: 'OH1', role: 'outside_hitter', source: 'manual' },
      { id: 'a3', jerseyNumber: 3, firstName: '', lastName: 'MB2', role: 'middle_blocker', source: 'manual' },
      { id: 'a4', jerseyNumber: 4, firstName: '', lastName: 'OPP', role: 'opposite', source: 'manual' },
      { id: 'a5', jerseyNumber: 5, firstName: '', lastName: 'OH2', role: 'outside_hitter', source: 'manual' },
      { id: 'a6', jerseyNumber: 6, firstName: '', lastName: 'MB1', role: 'middle_blocker', source: 'manual' },
      { id: 'aL', jerseyNumber: 12, firstName: '', lastName: 'Libero', role: 'libero', isLibero: true, source: 'manual' },
    ] as unknown as MatchRosterPlayer[];

    it('replaces the back-row middle blocker with the libero when the libero receives', () => {
      const built = buildMatch([
        {
          serving: 'home',
          winner: 'away',
          touches: [
            touch(1, 1, 'home', 'h1', 'serve', '+'),
            touch(1, 1, 'away', 'aL', 'receive', '#', { endZoneCode: '6' }),
            touch(1, 1, 'away', 'a1', 'set', '#'),
            touch(1, 1, 'away', 'a2', 'attack', '#'),
          ],
        },
      ]);
      const result = computeOpponentReportMetrics([{
        matchId: 'm-lib-1', side: 'away', events: built.events, rallies: built.rallyStats, roster: rosterWithRoles, rotationStats: [],
      }]);
      const p1 = result.receptionLineups.find((row) => row.rotation === 1)!;
      expect(p1.slots.map((slot) => slot.player?.name)).toEqual(['Setter1', 'OH1', 'MB2', 'OPP', 'OH2', 'Libero']);
    });

    it('gives precedence to the libero when neither middle blocker nor libero received in that rotation', () => {
      const built = buildMatch([
        {
          serving: 'home',
          winner: 'away',
          touches: [
            touch(1, 1, 'home', 'h1', 'serve', '+'),
            touch(1, 1, 'away', 'a5', 'receive', '+', { endZoneCode: '5' }),
            touch(1, 1, 'away', 'a1', 'set', '+'),
            touch(1, 1, 'away', 'a4', 'attack', '#'),
          ],
        },
      ]);
      const result = computeOpponentReportMetrics([{
        matchId: 'm-lib-2', side: 'away', events: built.events, rallies: built.rallyStats, roster: rosterWithRoles, rotationStats: [],
      }]);
      const p1 = result.receptionLineups.find((row) => row.rotation === 1)!;
      expect(p1.slots.map((slot) => slot.player?.name)).toEqual(['Setter1', 'OH1', 'MB2', 'OPP', 'OH2', 'Libero']);
    });

    it('keeps the middle blocker if the middle blocker received and the libero did not', () => {
      const built = buildMatch([
        {
          serving: 'home',
          winner: 'away',
          touches: [
            touch(1, 1, 'home', 'h1', 'serve', '+'),
            touch(1, 1, 'away', 'a6', 'receive', '+', { endZoneCode: '6' }),
            touch(1, 1, 'away', 'a1', 'set', '+'),
            touch(1, 1, 'away', 'a2', 'attack', '#'),
          ],
        },
      ]);
      const result = computeOpponentReportMetrics([{
        matchId: 'm-lib-3', side: 'away', events: built.events, rallies: built.rallyStats, roster: rosterWithRoles, rotationStats: [],
      }]);
      const p1 = result.receptionLineups.find((row) => row.rotation === 1)!;
      expect(p1.slots.map((slot) => slot.player?.name)).toEqual(['Setter1', 'OH1', 'MB2', 'OPP', 'OH2', 'MB1']);
    });

    it('replaces the back-row non-receiving player when middle blocker roles are not set', () => {
      const untaggedRoster = [
        ...roster,
        { id: 'aL', jerseyNumber: 12, firstName: '', lastName: 'Libero', isLibero: true, source: 'manual' },
      ] as unknown as MatchRosterPlayer[];
      const built = buildMatch([
        {
          serving: 'home',
          winner: 'home',
          touches: [
            touch(1, 1, 'home', 'h1', 'serve', '+'),
            touch(1, 1, 'away', 'a5', 'receive', '-', { endZoneCode: '5' }),
          ],
        },
        {
          serving: 'home',
          winner: 'away',
          touches: [
            touch(1, 2, 'home', 'h1', 'serve', '+'),
            touch(1, 2, 'away', 'aL', 'receive', '#', { endZoneCode: '6' }),
          ],
        },
      ]);
      const result = computeOpponentReportMetrics([{
        matchId: 'm-lib-4', side: 'away', events: built.events, rallies: built.rallyStats, roster: untaggedRoster, rotationStats: [],
      }]);
      const p1 = result.receptionLineups.find((row) => row.rotation === 1)!;
      expect(p1.slots.map((slot) => slot.player?.name)).toEqual(['Player1', 'Player2', 'Player3', 'Player4', 'Player5', 'Libero']);
    });

    it('does not duplicate the libero when libero_replacement_made already put the libero on court', () => {
      const built = buildMatch([
        {
          serving: 'home',
          winner: 'away',
          touches: [
            touch(1, 1, 'home', 'h1', 'serve', '+'),
            touch(1, 1, 'away', 'aL', 'receive', '#', { endZoneCode: '6' }),
          ],
        },
      ]);
      const eventsWithReplacement: MatchEvent[] = [
        built.events[0],
        { id: 'lib-in', type: 'libero_replacement_made', createdAt: 0.5, setNumber: 1, teamSide: 'away', playerOutId: 'a6', playerInId: 'aL' } as MatchEvent,
        ...built.events.slice(1),
      ];
      const result = computeOpponentReportMetrics([{
        matchId: 'm-lib-5', side: 'away', events: eventsWithReplacement, rallies: built.rallyStats, roster: rosterWithRoles, rotationStats: [],
      }]);
      const p1 = result.receptionLineups.find((row) => row.rotation === 1)!;
      expect(p1.slots.filter((slot) => slot.player?.name === 'Libero')).toHaveLength(1);
      expect(p1.slots.map((slot) => slot.player?.name)).toEqual(['Setter1', 'OH1', 'MB2', 'OPP', 'OH2', 'Libero']);
    });
  });
});
