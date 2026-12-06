// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchEvent } from '@src/domain/events/types';
import type { StartingLineup } from '@src/domain/lineup/types';
import { createMatchTeamSelectionFromTeam, getMatchRoster, normalizeMatchProject } from '@src/domain/match/helpers';
import type { MatchProject } from '@src/domain/match/types';
import type { Player, Team } from '@src/domain/roster/types';
import { PlayerRole } from '@src/domain/systems/types';
import type { BallTouch } from '@src/domain/touch/types';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';
import { efficiencyFnsFromIndicators, mergeMatchupPlayers, teamRalliesOfMatch } from './from-match';
import { buildTeamProfile, referenceCpOf } from './profile';
import {
  createMatchupParams,
  emptySkillCounts,
  ROTATION_SETTER_POSITIONS,
  type MatchupPlayers,
  type MatchupSkill,
  type SkillCounts,
  type TeamRally,
} from './types';

const loadProject = (file: string): MatchProject => {
  const bytes = readFileSync(file);
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'd.dvw' });
  return mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'd.dvw' }).project;
};

const project = loadProject('stuttgart-schwrein.dvw');
const stats = buildProjectMatchStats(project);
const SIDES: TeamSide[] = ['home', 'away'];
const otherSide = (side: TeamSide): TeamSide => (side === 'home' ? 'away' : 'home');

let variantCounter = 0;
/** A changed copy of the fixture, under its own match id (the match stats are cached by match id). */
function variant(change: (events: MatchEvent[]) => MatchEvent[]): MatchProject {
  const clone = structuredClone(project);
  variantCounter += 1;
  clone.metadata = { ...clone.metadata, id: `${project.metadata.id}-variant-${variantCounter}` };
  clone.events = change(clone.events);
  return clone;
}

/** Share of the rallies in which the player at the setter position of `rotation` is a setter. */
function setterAtRotationShare(rallies: readonly TeamRally[], players: MatchupPlayers): number {
  let matching = 0;
  for (const rally of rallies) {
    const atSetterPosition = rally.lineup?.[ROTATION_SETTER_POSITIONS[rally.rotation] - 1];
    if (atSetterPosition && players[atSetterPosition]?.role === 'setter') matching += 1;
  }
  return rallies.length > 0 ? matching / rallies.length : 0;
}

/** Share of the served rallies with a recorded serve in which the server is the player in position 1. */
function serverInZoneOneShare(rallies: readonly TeamRally[]): number {
  let serves = 0;
  let matching = 0;
  for (const rally of rallies) {
    const serve = rally.actions.find((action) => action.skill === 'serve');
    if (!rally.serving || !serve) continue;
    serves += 1;
    if (serve.playerKey !== undefined && rally.lineup?.[0] === serve.playerKey) matching += 1;
  }
  return serves > 0 ? matching / serves : 0;
}

function perRotation(rallies: readonly TeamRally[]) {
  const rows = ROTATION_SETTER_POSITIONS.map(() => ({ soA: 0, soW: 0, bpA: 0, bpW: 0 }));
  for (const rally of rallies) {
    const row = rows[rally.rotation];
    if (rally.serving) { row.bpA += 1; if (rally.won) row.bpW += 1; } else { row.soA += 1; if (rally.won) row.soW += 1; }
  }
  return rows;
}

function counts(rallies: readonly TeamRally[], skill: MatchupSkill): SkillCounts {
  const result = emptySkillCounts();
  const field = { '#': 'hash', '+': 'plus', '!': 'exclamation', '-': 'minus', '/': 'slash', '=': 'equal' } as const;
  for (const rally of rallies) {
    for (const action of rally.actions) {
      if (action.skill !== skill) continue;
      result.total += 1;
      if (action.evaluation) result[field[action.evaluation]] += 1;
    }
  }
  return result;
}

describe('teamRalliesOfMatch', () => {
  it.each(SIDES)('gives the same side-out and break-point counts per rotation as the match stats (%s)', (side) => {
    const { rallies } = teamRalliesOfMatch(project, side);
    expect(rallies.length).toBeGreaterThan(100);
    const mine = perRotation(rallies);
    for (const row of stats.rotationStats[side]) {
      const index = ROTATION_SETTER_POSITIONS.indexOf(row.rotationNumber);
      expect(mine[index]).toEqual({ soA: row.sideOutAttempts, soW: row.sideOutWins, bpA: row.breakPointAttempts, bpW: row.breakPointWins });
    }
  });

  it.each(SIDES)('puts the setter at the position of the rotation in nearly every rally (%s)', (side) => {
    const { rallies, players } = teamRalliesOfMatch(project, side);
    let withLineup = 0;
    let matching = 0;
    for (const rally of rallies) {
      if (!rally.lineup) continue;
      withLineup += 1;
      expect(rally.lineup).toHaveLength(6);
      const atSetterPosition = rally.lineup[ROTATION_SETTER_POSITIONS[rally.rotation] - 1];
      if (atSetterPosition && players[atSetterPosition]?.role === 'setter') matching += 1;
    }
    expect(withLineup).toBe(rallies.length);
    expect(matching / withLineup).toBeGreaterThan(0.95);
  });

  it('keeps only the requested sets, in set and rally order', () => {
    const { rallies } = teamRalliesOfMatch(project, 'home', { setNumbers: [1, 2] });
    expect(rallies.length).toBeGreaterThan(0);
    expect(new Set(rallies.map((rally) => rally.setNumber))).toEqual(new Set([1, 2]));
    const order = rallies.map((rally) => rally.setNumber * 1000 + rally.rallyNumber);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('gives no lineup and no player keys for a team with no roster', () => {
    const clone = structuredClone(project);
    clone.homeSelection = { ...clone.homeSelection!, roster: [] };
    const { rallies, players } = teamRalliesOfMatch(clone, 'home');
    expect(rallies.length).toBeGreaterThan(100);
    expect(Object.keys(players)).toHaveLength(0);
    expect(rallies.every((rally) => rally.lineup === undefined && rally.actions.every((action) => action.playerKey === undefined))).toBe(true);
  });

  it.each(SIDES)('splits the attacks in side-out (after the reception) and transition (after a dig, or when the team serves) (%s)', (side) => {
    const { rallies } = teamRalliesOfMatch(project, side);
    const byKey = new Map(rallies.map((rally) => [`${rally.setNumber}:${rally.rallyNumber}`, rally]));
    let afterReception = 0;
    let afterDig = 0;
    let whileServing = 0;
    for (const rally of stats.rallyStats) {
      const record = byKey.get(`${rally.setNumber}:${rally.rallyNumber}`);
      if (!record) continue;
      const sorted = [...rally.touches].sort((a, b) => a.sequenceNumber - b.sequenceNumber || a.createdAt - b.createdAt);
      const attackActions = record.actions.filter((action) => action.skill === 'attack');
      const attackTouches = sorted.filter((touch) => touch.teamSide === side && touch.skill === 'attack');
      expect(attackActions).toHaveLength(attackTouches.length);
      attackTouches.forEach((touch, order) => {
        // The touch of the team right before the attack, read from the raw touches (sets skipped).
        let index = sorted.indexOf(touch) - 1;
        while (index >= 0 && sorted[index].teamSide === side && sorted[index].skill === 'set') index -= 1;
        const before = index >= 0 && sorted[index].teamSide === side ? sorted[index].skill : null;
        const phase = attackActions[order].attackPhase;
        if (rally.servingTeam === side) {
          whileServing += 1;
          expect(phase).toBe('transition');
        } else if (before === 'receive') {
          afterReception += 1;
          expect(phase).toBe('side_out');
        } else if (before === 'dig') {
          afterDig += 1;
          expect(phase).toBe('transition');
        }
      });
    }
    expect(afterReception).toBeGreaterThan(50);
    expect(afterDig).toBeGreaterThan(10);
    expect(whileServing).toBeGreaterThan(50);
    // The totals of the file (the app's classifier leaves no attack of this match without a phase).
    const attacks = rallies.flatMap((rally) => rally.actions.filter((action) => action.skill === 'attack'));
    expect([
      attacks.filter((action) => action.attackPhase === 'side_out').length,
      attacks.filter((action) => action.attackPhase === 'transition').length,
      attacks.filter((action) => action.attackPhase === undefined).length,
    ]).toEqual(side === 'home' ? [80, 80, 0] : [87, 95, 0]);
  });

  it.each(SIDES)('gives the actions the key of their player, and the server is the player in position 1 (%s)', (side) => {
    const { rallies, players } = teamRalliesOfMatch(project, side);
    const actions = rallies.flatMap((rally) => rally.actions);
    const keyed = actions.filter((action) => action.playerKey !== undefined);
    expect(actions.length).toBeGreaterThan(400);
    expect(keyed.length / actions.length).toBeGreaterThan(0.99);
    for (const action of keyed) expect(Object.keys(players)).toContain(action.playerKey);
    expect(serverInZoneOneShare(rallies)).toBe(1);

    // What the profile needs from the keys: a server with serves in every rotation, and a strong point in attack.
    const params = createMatchupParams({ referenceCp: referenceCpOf(rallies) ?? 0.6, efficiency: efficiencyFnsFromIndicators() });
    const profile = buildTeamProfile(rallies, players, params);
    expect(profile.hasPlayerData).toBe(true);
    for (const rotation of profile.rotations) {
      expect(rotation.server).not.toBeNull();
      expect(rotation.server?.serves).toBeGreaterThan(0);
      expect(Object.keys(players)).toContain(rotation.server?.playerKey);
    }
    expect(profile.rotations.some((rotation) => rotation.topAttacker !== null)).toBe(true);
  });

  it.each(SIDES)('credits every action to the athlete who made the touch, read from the jersey of the raw touch (%s)', (side) => {
    const { rallies, players } = teamRalliesOfMatch(project, side);
    const jerseyById = new Map(getMatchRoster(project, side).map((entry) => [entry.id, String(entry.jerseyNumber)]));
    // No two athletes of a team share a jersey, so the jersey names the athlete.
    expect(new Set(jerseyById.values()).size).toBe(jerseyById.size);
    const byKey = new Map(rallies.map((rally) => [`${rally.setNumber}:${rally.rallyNumber}`, rally]));
    const checked: Record<MatchupSkill, number> = { serve: 0, receive: 0, attack: 0, block: 0 };
    const attackers = new Set<string>();
    for (const rally of stats.rallyStats) {
      const record = byKey.get(`${rally.setNumber}:${rally.rallyNumber}`);
      if (!record) continue;
      const touches = [...rally.touches]
        .sort((a, b) => a.sequenceNumber - b.sequenceNumber || a.createdAt - b.createdAt)
        .filter((touch) => touch.teamSide === side && ['serve', 'receive', 'attack', 'block'].includes(touch.skill));
      expect(record.actions.map((action) => action.skill)).toEqual(touches.map((touch) => touch.skill));
      touches.forEach((touch, order) => {
        const action = record.actions[order];
        const jersey = touch.playerId ? jerseyById.get(touch.playerId) : undefined;
        if (jersey === undefined) {
          expect(action.playerKey).toBeUndefined();
          return;
        }
        expect(players[action.playerKey ?? '']?.jersey).toBe(jersey);
        checked[action.skill] += 1;
        if (action.skill === 'attack') attackers.add(jersey);
      });
    }
    // Every skill is covered, and the attacks are spread over several athletes (not all on one key).
    expect(checked.serve).toBeGreaterThan(90);
    expect(checked.receive).toBeGreaterThan(70);
    expect(checked.attack).toBeGreaterThan(150);
    expect(checked.block).toBeGreaterThan(10);
    expect(attackers.size).toBeGreaterThan(4);
  });

  it.each(SIDES)('carries the rotation of the opponent and the score before the rally, each from its own side (%s)', (side) => {
    const mine = teamRalliesOfMatch(project, side).rallies;
    const theirs = new Map(teamRalliesOfMatch(project, otherSide(side)).rallies.map((rally) => [`${rally.setNumber}:${rally.rallyNumber}`, rally]));
    const fromStats = new Map(stats.rallyStats.map((rally) => [`${rally.setNumber}:${rally.rallyNumber}`, rally]));
    let differentRotations = 0;
    let differentScores = 0;
    for (const rally of mine) {
      const key = `${rally.setNumber}:${rally.rallyNumber}`;
      const mirrored = theirs.get(key)!;
      expect(rally.opponentRotation).toBe(mirrored.rotation);
      expect(mirrored.opponentRotation).toBe(rally.rotation);
      expect(rally.serving).toBe(!mirrored.serving);
      expect(rally.won).toBe(!mirrored.won);
      expect(rally.scoreBefore).toEqual({ own: mirrored.scoreBefore?.opponent, opponent: mirrored.scoreBefore?.own });
      // The same score as the match stats, own points first.
      const recorded = fromStats.get(key)?.scoreBefore;
      expect(rally.scoreBefore).toEqual({ own: recorded?.[side], opponent: recorded?.[otherSide(side)] });
      if (rally.opponentRotation !== rally.rotation) differentRotations += 1;
      if (rally.scoreBefore?.own !== rally.scoreBefore?.opponent) differentScores += 1;
    }
    // The checks above can tell the two sides apart: most rallies differ in both.
    expect(differentRotations).toBeGreaterThan(100);
    expect(differentScores).toBeGreaterThan(100);
    // The first rally of every set starts from 0-0.
    for (const rally of mine.filter((entry) => entry.rallyNumber === 1)) expect(rally.scoreBefore).toEqual({ own: 0, opponent: 0 });
  });

  it.each(SIDES)('reads lineups and rotations in one pass: a log with no point events keeps the setter in the place of the rotation (%s)', (side) => {
    // Older imports end a rally with its terminal touch alone: the point is derived, and the lineup must rotate with it.
    const noPoints = variant((events) => events.filter((event) => event.type !== 'point_awarded'));
    const original = teamRalliesOfMatch(project, side);
    const { rallies, players } = teamRalliesOfMatch(noPoints, side);
    expect(rallies).toHaveLength(original.rallies.length);
    expect(perRotation(rallies)).toEqual(perRotation(original.rallies));
    expect(setterAtRotationShare(rallies, players)).toBeGreaterThan(0.95);
    expect(serverInZoneOneShare(rallies)).toBe(1);
  });

  it.each(SIDES)('a point given twice for one rally counts once, for the lineups as for the rotations (%s)', (side) => {
    // The point of rally 6 of set 1 is first given to the wrong team, then to the right one: the latest counts.
    const twice = variant((events) => events.flatMap((event): MatchEvent[] => {
      if (event.type !== 'point_awarded' || event.setNumber !== 1 || event.rallyNumber !== 6) return [event];
      return [{ ...event, id: `${event.id}-first-call`, teamSide: otherSide(event.teamSide), createdAt: event.createdAt - 1 }, event];
    }));
    expect(twice.events).toHaveLength(project.events.length + 1);
    const original = teamRalliesOfMatch(project, side);
    const { rallies, players } = teamRalliesOfMatch(twice, side);
    expect(rallies.map((rally) => ({ ...rally, matchId: project.metadata.id }))).toEqual(original.rallies);
    expect(setterAtRotationShare(rallies, players)).toBeGreaterThan(0.95);
  });
});

type ScriptTouch = (rallyNumber: number, teamSide: TeamSide, skill: BallTouch['skill'], evaluation: BallTouch['evaluation'], playerId?: string) => void;
interface OneTeamScript {
  touch: ScriptTouch;
  point: (rallyNumber: number, teamSide: TeamSide) => void;
  /** Any other event of the log, stamped with the next time of the clock. */
  push: (event: (createdAt: number) => MatchEvent) => void;
}

/**
 * A set scouted live for one team only: the home team by player, the opponent by name. The home
 * libero #2 is on court for the middle #16 in position 6 from the start, with no event (the live
 * court makes that exchange by itself). The script writes the touches and the points of the set.
 */
function oneTeamProject(
  id: string,
  firstServer: TeamSide,
  script: (log: OneTeamScript) => void,
  liberoRosterRole: Player['role'] = 'libero',
): MatchProject {
  const player = (id: string, jerseyNumber: number, lastName: string, role: Player['role'], isLibero = false): Player => ({
    id, jerseyNumber, firstName: 'Test', lastName, shortName: lastName, playerCode: `T-${jerseyNumber}`, role, isCaptain: false, isLibero,
  });
  const homeTeam: Team = {
    id: 'live-home',
    code: 'HOM',
    name: 'Home',
    players: [
      player('hp-1', 4, 'Setter', 'setter'),
      player('hp-2', 7, 'OutsideOne', 'outside_hitter'),
      player('hp-3', 9, 'MiddleOne', 'middle_blocker'),
      player('hp-4', 11, 'Opposite', 'opposite'),
      player('hp-5', 14, 'OutsideTwo', 'outside_hitter'),
      player('hp-6', 16, 'MiddleTwo', 'middle_blocker'),
      player('hp-8', 2, 'Libero', liberoRosterRole, true),
    ],
    staff: { headCoach: '', assistantCoach: '' },
  };
  const awayTeam: Team = { id: 'live-away', code: 'OPP', name: 'Opponent', players: [], staff: { headCoach: '', assistantCoach: '' } };
  const homeLineup: StartingLineup = {
    teamSide: 'home',
    setterPlayerId: 'hp-1',
    liberoPlayerIds: ['hp-8'],
    liberoAutoMiddleReplacement: true,
    slots: [
      { courtPosition: 1, playerId: 'hp-1', tacticalRole: PlayerRole.SETTER },
      { courtPosition: 2, playerId: 'hp-2', tacticalRole: PlayerRole.OUTSIDE_HITTER_1 },
      { courtPosition: 3, playerId: 'hp-3', tacticalRole: PlayerRole.MIDDLE_BLOCKER_1 },
      { courtPosition: 4, playerId: 'hp-4', tacticalRole: PlayerRole.OPPOSITE },
      { courtPosition: 5, playerId: 'hp-5', tacticalRole: PlayerRole.OUTSIDE_HITTER_2 },
      { courtPosition: 6, playerId: 'hp-6', tacticalRole: PlayerRole.MIDDLE_BLOCKER_2 },
    ],
    displaySide: 'left',
  };
  const awayLineup: StartingLineup = { teamSide: 'away', setterPlayerId: undefined, liberoPlayerIds: [], slots: [], displaySide: 'right' };

  const t0 = 1_710_000_000_000;
  let clock = t0;
  let sequence = 0;
  const tick = (): number => { clock += 100; return clock; };
  const events: MatchEvent[] = [
    { id: 'live-created', type: 'match_created', createdAt: tick() },
    { id: 'live-set-1', type: 'set_started', setNumber: 1, createdAt: tick(), homeLineup, awayLineup, servingTeam: firstServer },
  ];
  const touch: ScriptTouch = (rallyNumber, teamSide, skill, evaluation, playerId) => {
    sequence += 1;
    const createdAt = tick();
    const id = `live-touch-${sequence}`;
    events.push({
      id: `${id}-recorded`,
      type: 'touch_recorded',
      createdAt,
      touch: { id, setNumber: 1, rallyNumber, sequenceNumber: sequence, teamSide, playerId, skill, evaluation, source: 'explicit', createdAt },
    });
  };
  const point = (rallyNumber: number, teamSide: TeamSide): void => {
    events.push({ id: `live-point-${rallyNumber}`, type: 'point_awarded', setNumber: 1, rallyNumber, teamSide, createdAt: tick() });
  };

  script({ touch, point, push: (event) => { events.push(event(tick())); } });

  return normalizeMatchProject({
    metadata: { id, title: 'Live one team', format: 'best_of_5', schemaVersion: 5, playedAt: '2026-04-12' },
    homeTeam,
    awayTeam,
    homeSelection: createMatchTeamSelectionFromTeam(homeTeam),
    awaySelection: { ...createMatchTeamSelectionFromTeam(awayTeam), unnamedOpponent: true },
    phase: 'analysis',
    events,
    createdAt: t0,
    updatedAt: clock,
  });
}

// A short set, away serving first:
//  - rally 1: away serve, home reception, home attack error: 0-1;
//  - a red card gives a point and the serve to home (1-1): home rotates to P6;
//  - rally 2: home serve, home attack point (no dig recorded): 2-1;
//  - rally 3: home serve error: 2-2;
//  - rally 4: away serve, home reception, home attack kept in play, second home attack point: 3-2.
function liveOneTeamProject(liberoRosterRole: Player['role'] = 'libero'): MatchProject {
  return oneTeamProject(`live-one-team-${liberoRosterRole}`, 'away', ({ touch, point, push }) => {
    touch(1, 'away', 'serve', '+');
    touch(1, 'home', 'receive', '#', 'hp-8');
    touch(1, 'home', 'attack', '=', 'hp-4');
    point(1, 'away');
    push((createdAt) => ({ id: 'live-red-card', type: 'red_card_point', createdAt, setNumber: 1, rallyNumber: 2, teamSide: 'home', penalizedTeamSide: 'away', reason: 'red_card' }));
    touch(2, 'home', 'serve', '+', 'hp-2');
    touch(2, 'home', 'attack', '#', 'hp-4');
    point(2, 'home');
    touch(3, 'home', 'serve', '=', 'hp-2');
    point(3, 'away');
    touch(4, 'away', 'serve', '+');
    touch(4, 'home', 'receive', '+', 'hp-8');
    touch(4, 'home', 'attack', '-', 'hp-5');
    touch(4, 'home', 'attack', '#', 'hp-4');
    point(4, 'home');
  }, liberoRosterRole);
}

describe('teamRalliesOfMatch: a set scouted live for one team', () => {
  const live = liveOneTeamProject();
  const byId = { playerKey: (playerId: string) => playerId };
  const home = teamRalliesOfMatch(live, 'home', byId);

  it('gives no rally and no rotation for the team entered by name only', () => {
    // Nothing says where the setter of the opponent is: its rotations would be invented.
    expect(teamRalliesOfMatch(live, 'away', byId)).toEqual({ rallies: [], players: {} });
    expect(home.rallies).toHaveLength(4);
    for (const rally of home.rallies) expect(rally.opponentRotation).toBeUndefined();
    // The rotations of the scouted team are known: P1 at the start, P6 after the point that gives it the serve.
    expect(home.rallies.map((rally) => rally.rotation)).toEqual([0, 1, 1, 1]);
  });

  it('has the libero on court from the first rally, as on the live court', () => {
    expect(home.rallies[0].lineup).toEqual(['hp-1', 'hp-2', 'hp-3', 'hp-4', 'hp-5', 'hp-8']);
    expect(home.rallies[1].lineup).toEqual(['hp-2', 'hp-3', 'hp-4', 'hp-5', 'hp-8', 'hp-1']);
    expect(home.players['hp-8'].role).toBe('libero');
    // The reception of rally 1 is of a player who is in the lineup of that rally.
    expect(home.rallies[0].lineup).toContain(home.rallies[0].actions[0].playerKey);
  });

  it('credits each action to the athlete who made the touch', () => {
    expect(home.rallies.map((rally) => rally.actions.map((action) => [action.skill, action.playerKey]))).toEqual([
      [['receive', 'hp-8'], ['attack', 'hp-4']],
      [['serve', 'hp-2'], ['attack', 'hp-4']],
      [['serve', 'hp-2']],
      [['receive', 'hp-8'], ['attack', 'hp-5'], ['attack', 'hp-4']],
    ]);
  });

  it('reads who serves and the score from the court: a red-card point moves both', () => {
    expect(home.rallies.map((rally) => [rally.rallyNumber, rally.serving, rally.won, rally.scoreBefore])).toEqual([
      [1, false, false, { own: 0, opponent: 0 }],
      [2, true, true, { own: 1, opponent: 1 }], // home serves after the red card, although away won rally 1
      [3, true, false, { own: 2, opponent: 1 }],
      [4, false, true, { own: 2, opponent: 2 }],
    ]);
  });

  it('calls transition every attack of the serving team, and the later attacks of the receiving team', () => {
    const phases = home.rallies.map((rally) => rally.actions.filter((action) => action.skill === 'attack').map((action) => action.attackPhase));
    expect(phases).toEqual([
      ['side_out'], // after the reception
      ['transition'], // home serves: [serve, attack], no dig recorded
      [],
      ['side_out', 'transition'], // the ball came back after the first attack: no dig recorded
    ]);
  });

  // One rally each, written as one-team scouting stores it: the touches of the home team, and at
  // most the serve of the opponent. Expected phases written by hand, one per home attack.
  type Step = [skill: BallTouch['skill'], evaluation: BallTouch['evaluation'], playerId: string];
  const RECEPTION: Step = ['receive', '+', 'hp-8'];
  const phaseCases: Array<[title: string, serving: boolean, steps: Step[], expected: Array<'side_out' | 'transition' | undefined>]> = [
    ['serving: attack after its own block', true, [['serve', '+', 'hp-1'], ['block', '+', 'hp-3'], ['attack', '#', 'hp-4']], ['transition']],
    ['serving: two attacks, the first blocked back', true, [['serve', '+', 'hp-1'], ['attack', '!', 'hp-2'], ['attack', '#', 'hp-4']], ['transition', 'transition']],
    ['serving: an attack and no serve recorded', true, [['attack', '#', 'hp-4']], ['transition']],
    ['receiving: first attack kept in play, then a second one', false, [RECEPTION, ['attack', '-', 'hp-2'], ['attack', '#', 'hp-4']], ['side_out', 'transition']],
    // "!" = blocked back for a new attack: the same possession, so the phase of the attack before it.
    ['receiving: first attack blocked back, then a second one', false, [RECEPTION, ['attack', '!', 'hp-2'], ['attack', '#', 'hp-4']], ['side_out', 'side_out']],
    ['receiving: blocked back twice', false, [RECEPTION, ['attack', '!', 'hp-2'], ['attack', '!', 'hp-5'], ['attack', '#', 'hp-4']], ['side_out', 'side_out', 'side_out']],
    ['receiving: a transition attack blocked back, then another', false, [RECEPTION, ['attack', '-', 'hp-2'], ['attack', '!', 'hp-5'], ['attack', '#', 'hp-4']], ['side_out', 'transition', 'transition']],
    ['receiving: blocked back, a new attack kept in play, then another', false, [RECEPTION, ['attack', '!', 'hp-2'], ['attack', '-', 'hp-5'], ['attack', '#', 'hp-4']], ['side_out', 'side_out', 'transition']],
    // A block of the team says that the opponent has attacked: what follows is not a first ball.
    ['receiving: first attack after its own block', false, [['receive', '-', 'hp-8'], ['block', '+', 'hp-3'], ['attack', '#', 'hp-4']], ['transition']],
    ['receiving: blocked back, then its own block, then an attack', false, [RECEPTION, ['attack', '!', 'hp-2'], ['block', '+', 'hp-3'], ['attack', '#', 'hp-4']], ['side_out', 'transition']],
    ['receiving: its own block, an attack blocked back, then another', false, [['receive', '-', 'hp-8'], ['block', '+', 'hp-3'], ['attack', '!', 'hp-2'], ['attack', '#', 'hp-4']], ['transition', 'transition']],
  ];
  let phaseCaseCounter = 0;
  describe.each([
    ['with no touch of the opponent', false],
    ['with the serve of the opponent recorded', true],
  ])('attack phases of one rally, %s', (_title, opponentServeRecorded) => {
    it.each(phaseCases)('%s', (_name, serving, steps, expected) => {
      phaseCaseCounter += 1;
      const rallyProject = oneTeamProject(`one-rally-${phaseCaseCounter}`, serving ? 'home' : 'away', ({ touch, point }) => {
        if (!serving && opponentServeRecorded) touch(1, 'away', 'serve', '+');
        for (const [skill, evaluation, playerId] of steps) touch(1, 'home', skill, evaluation, playerId);
        point(1, 'home');
      });
      const { rallies } = teamRalliesOfMatch(rallyProject, 'home', byId);
      expect(rallies).toHaveLength(1);
      expect(rallies[0].serving).toBe(serving);
      expect(rallies[0].actions.filter((action) => action.skill === 'attack').map((action) => action.attackPhase)).toEqual(expected);
    });
  });

  it('the libero flag wins over another role of the team list', () => {
    const flagged = teamRalliesOfMatch(liveOneTeamProject('outside_hitter'), 'home', byId);
    expect(flagged.players['hp-8'].role).toBe('libero');
    expect(flagged.rallies[0].lineup?.[5]).toBe('hp-8');
    expect(flagged.players['hp-2'].role).toBe('outside');
  });
});

describe('mergeMatchupPlayers', () => {
  it('keeps the first record of a key, fills a missing role or name from later lists and adds new keys', () => {
    const first: MatchupPlayers = {
      x: { key: 'x', jersey: '1', role: null },
      y: { key: 'y', jersey: '2', name: 'Y first', role: 'outside' },
    };
    const second: MatchupPlayers = {
      x: { key: 'x', jersey: '11', name: 'X second', role: 'setter' },
      y: { key: 'y', jersey: '22', name: 'Y second', role: 'middle' },
      z: { key: 'z', jersey: '3', role: 'libero' },
    };
    expect(mergeMatchupPlayers(first, second)).toEqual({
      x: { key: 'x', jersey: '1', name: 'X second', role: 'setter' },
      y: { key: 'y', jersey: '2', name: 'Y first', role: 'outside' },
      z: { key: 'z', jersey: '3', role: 'libero' },
    });
    // The lists given are left as they were.
    expect(first.x).toEqual({ key: 'x', jersey: '1', role: null });
    expect(mergeMatchupPlayers()).toEqual({});
    const { players } = teamRalliesOfMatch(project, 'away');
    expect(mergeMatchupPlayers(players, players)).toEqual(players);
  });
});

describe('efficiencyFnsFromIndicators', () => {
  it.each(SIDES)('matches the team efficiency of the match stats (%s)', (side) => {
    const fns = efficiencyFnsFromIndicators();
    const { rallies } = teamRalliesOfMatch(project, side);
    const team = stats.quickStats.teams[side];
    expect(fns.serve(counts(rallies, 'serve'))).toBeCloseTo(team.serve.efficiency ?? NaN, 10);
    expect(fns.receive(counts(rallies, 'receive'))).toBeCloseTo(team.reception.efficiency ?? NaN, 10);
    expect(fns.attack(counts(rallies, 'attack'))).toBeCloseTo(team.attack.efficiency ?? NaN, 10);
    expect(fns.block(counts(rallies, 'block'))).toBeCloseTo(team.block.efficiency ?? NaN, 10);
  });
});
