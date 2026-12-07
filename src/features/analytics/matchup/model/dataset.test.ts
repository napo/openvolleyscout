// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DEFENSE_SYSTEM_BLOCK } from '@src/config/systems/defense-defaults';
import { DEFAULT_RECEPTION_SYSTEM_BLOCK } from '@src/config/systems/reception-defaults';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchEvent } from '@src/domain/events/types';
import { getMatchRoster } from '@src/domain/match/helpers';
import type { MatchProject } from '@src/domain/match/types';
import { ROLE_ORDER_SEQUENCES } from '@src/domain/systems/formations';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';
import {
  buildMatchupDataset,
  DEFAULT_REFERENCE_CP,
  matchupAnalysisInput,
  matchupDatasetCacheKey,
  observedRolesOf,
  setsPlayed,
  type BuildMatchupDatasetInput,
} from './dataset';
import { efficiencyFnsFromIndicators, teamRalliesOfMatch } from './from-match';
import { OUTCOME_LEVEL_STEPS, analyzeMatchup } from './incastro';
import { buildTeamProfile, referenceCpOf } from './profile';
import type { MatchupTeamSchemes } from './scheme-provider';
import { createMatchupParams, DEFAULT_MATCHUP_PARAMS, ROTATION_INDEXES, type TeamRally } from './types';

const loadProject = (file: string): MatchProject => {
  const bytes = readFileSync(file);
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'd.dvw' });
  return mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'd.dvw' }).project;
};

const project = loadProject('stuttgart-schwrein.dvw');
const stats = buildProjectMatchStats(project);
const SIDES: TeamSide[] = ['home', 'away'];

let copyCounter = 0;
/** The same match under another id, as a second match of the same teams (the match stats are cached by match id). */
function copyOf(source: MatchProject, change?: (clone: MatchProject) => void): MatchProject {
  const clone = structuredClone(source);
  copyCounter += 1;
  clone.metadata = { ...clone.metadata, id: `${source.metadata.id}-copy-${copyCounter}` };
  change?.(clone);
  return clone;
}

const schemes: MatchupTeamSchemes = { reception: DEFAULT_RECEPTION_SYSTEM_BLOCK, defense: DEFAULT_DEFENSE_SYSTEM_BLOCK };

const bothSides = (extra: Partial<BuildMatchupDatasetInput> = {}): BuildMatchupDatasetInput => ({
  teamA: { label: 'Stuttgart', matches: [{ project, side: 'home' }], schemes },
  teamB: { label: 'Schwerin', matches: [{ project, side: 'away' }], schemes },
  ...extra,
});

describe('buildMatchupDataset: one match, both sides', () => {
  const dataset = buildMatchupDataset(bothSides());

  it('takes m from the pooled side-out rate of the two teams', () => {
    // The same number from the rotation table of the match: side-outs won over rallies received, both teams together.
    let received = 0;
    let won = 0;
    for (const side of SIDES) {
      for (const row of stats.rotationStats[side]) {
        received += row.sideOutAttempts;
        won += row.sideOutWins;
      }
    }
    expect(received).toBeGreaterThan(150);
    expect(dataset.params.referenceCp).toBeCloseTo(won / received, 12);
    expect(dataset.params.referenceCp).toBe(referenceCpOf(dataset.rallies.A, dataset.rallies.B));
    expect(dataset.referenceSource).toBe('rallies');
    // Every rally of the match is received by one of the two teams.
    expect(received).toBe(dataset.rallies.A.length);
  });

  it('uses the defaults of the module for the other parameters, shrinkage k = 10 included', () => {
    expect(dataset.params.shrinkageK).toBe(10);
    expect(dataset.params).toMatchObject({ ...DEFAULT_MATCHUP_PARAMS });
    expect(dataset.params.scheme).toBeUndefined();
    expect(typeof dataset.params.efficiency.attack).toBe('function');
  });

  it('builds a profile of six rotations for each team, from the rallies of teamRalliesOfMatch', () => {
    for (const [team, side] of [['A', 'home'], ['B', 'away']] as const) {
      const profile = dataset.profiles[team];
      expect(profile.rotations).toHaveLength(6);
      expect(profile.rot).toBe(profile.rotations);
      expect(profile.rotations.map((rotation) => rotation.rotation)).toEqual([0, 1, 2, 3, 4, 5]);
      expect(profile.hasPlayerData).toBe(true);
      expect(profile.hasLineupData).toBe(true);

      const direct = teamRalliesOfMatch(project, side);
      expect(dataset.rallies[team]).toEqual(direct.rallies);
      expect(dataset.players[team]).toEqual(direct.players);
      expect(profile.totalRallies).toBe(direct.rallies.length);
      expect(profile.players).toBe(dataset.players[team]);
      // Same numbers as a profile built by hand with the same parameters.
      const byHand = buildTeamProfile(direct.rallies, direct.players, dataset.params);
      expect(profile.rotations.map((rotation) => [rotation.cp, rotation.bp, rotation.cpRallies, rotation.bpRallies]))
        .toEqual(byHand.rotations.map((rotation) => [rotation.cp, rotation.bp, rotation.cpRallies, rotation.bpRallies]));
      expect(profile.cpAverage).toBe(byHand.cpAverage);
    }
    // Each team is shrunk towards its own average, not towards m.
    expect(dataset.profiles.A.cpAverage).toBe(dataset.profiles.A.teamCp);
    expect(dataset.profiles.A.cpAverage).not.toBe(dataset.profiles.B.cpAverage);
  });

  it('tells what the numbers rest on: matches, sets, rallies', () => {
    const playedSets = stats.setStats.length;
    expect(playedSets).toBe(5);
    for (const team of ['A', 'B'] as const) {
      expect(dataset.sample[team]).toEqual({ matches: 1, sets: playedSets, rallies: dataset.rallies[team].length, matchesWithoutData: 0 });
    }
    expect(setsPlayed(dataset)).toEqual({ A: playedSets, B: playedSets });
    expect(dataset.names).toEqual({ A: 'Stuttgart', B: 'Schwerin' });
  });

  it('keeps the rally records of each team, by set and rally, with the match id on each', () => {
    for (const team of ['A', 'B'] as const) {
      const rallies = dataset.rallies[team];
      expect(rallies.every((rally) => rally.matchId === project.metadata.id)).toBe(true);
      const order = rallies.map((rally) => rally.setNumber * 1000 + rally.rallyNumber);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(new Set(rallies.map((rally) => rally.setNumber))).toEqual(new Set(stats.setStats.map((set) => set.setNumber)));
    }
    // The two lists are the same rallies seen from the two sides.
    dataset.rallies.A.forEach((rally, index) => {
      const mirror = dataset.rallies.B[index];
      expect([mirror.setNumber, mirror.rallyNumber, mirror.serving, mirror.won]).toEqual([rally.setNumber, rally.rallyNumber, !rally.serving, !rally.won]);
      expect(mirror.opponentRotation).toBe(rally.rotation);
    });
  });

  it('gives each team its own systems, ready for analyzeMatchup', () => {
    expect(dataset.schemes.A).toBeDefined();
    expect(dataset.schemes.B).toBeDefined();
    const input = matchupAnalysisInput(dataset, { ra0: 0, rb0: 3, aServesFirst: true });
    expect(input.schemes).toEqual({ A: dataset.schemes.A, B: dataset.schemes.B });
    expect(input.names).toEqual({ A: 'Stuttgart', B: 'Schwerin' });
    expect(input.target).toBeUndefined();

    const analysis = analyzeMatchup(input);
    expect(analysis.phases).toHaveLength(12);
    expect(analysis.names).toEqual({ A: 'Stuttgart', B: 'Schwerin' });
    for (const phase of analysis.phases) {
      for (const team of ['A', 'B'] as const) {
        const side = phase.sides[team];
        // The receiving side shows its reception, the serving side its defence.
        expect(side.scheme?.kind).toBe(side.action === 'receiving' ? 'reception' : 'defense');
        expect(side.scheme?.dots).toHaveLength(6);
        expect(side.scheme!.dots.map((dot) => dot.courtPosition)).toEqual([1, 2, 3, 4, 5, 6]);
        // Each dot carries the player of its court position.
        for (const dot of side.scheme!.dots) expect(dot.playerKey).toBe(side.slots[dot.courtPosition - 1].playerKey);
      }
    }
    expect(matchupAnalysisInput(dataset, { ra0: 0, rb0: 0, aServesFirst: false, target: 15 }).target).toBe(15);
  });

  it('leaves a team with no systems without a provider', () => {
    const input = bothSides();
    const noSchemes = buildMatchupDataset({ ...input, teamB: { ...input.teamB, schemes: null } });
    expect(noSchemes.schemes.A).toBeDefined();
    expect(noSchemes.schemes.B).toBeUndefined();
    const analysisInput = matchupAnalysisInput(noSchemes, { ra0: 1, rb0: 1, aServesFirst: false });
    expect(analysisInput.schemes).toEqual({ A: noSchemes.schemes.A });
    const analysis = analyzeMatchup(analysisInput);
    expect(analysis.phases.every((phase) => phase.sides.B.scheme === null && phase.sides.A.scheme !== null)).toBe(true);
  });

  it('labels the dots in the language asked for', () => {
    const italian = buildMatchupDataset(bothSides({ locale: 'it' }));
    expect(italian.schemes.A!.dots('reception', 1)!.map((dot) => dot.roleLabel)).toEqual(['P', 'S1', 'C2', 'O', 'S2', 'C1']);
    expect(dataset.schemes.A!.dots('reception', 1)!.map((dot) => dot.roleLabel)).toEqual(['S', 'OH1', 'M2', 'O', 'OH2', 'M1']);
  });
});

describe('colour steps of the phases on one real match', () => {
  // OUTCOME_LEVEL_STEPS is tuned on this match: the strongest colour must stay rare enough to say something.
  const strongestBy = (sideA: TeamSide) => {
    const dataset = buildMatchupDataset({
      teamA: { label: 'A', matches: [{ project, side: sideA }] },
      teamB: { label: 'B', matches: [{ project, side: sideA === 'home' ? 'away' : 'home' }] },
    });
    const counts: number[] = [];
    const levels = [0, 0, 0, 0];
    for (const ra0 of ROTATION_INDEXES) {
      for (const rb0 of ROTATION_INDEXES) {
        for (const aServesFirst of [true, false]) {
          const { phases } = analyzeMatchup(matchupAnalysisInput(dataset, { ra0, rb0, aServesFirst }));
          expect(phases).toHaveLength(12);
          counts.push(phases.filter((phase) => phase.level.level === 3).length);
          for (const phase of phases) levels[phase.level.level] += 1;
        }
      }
    }
    return { dataset, counts, levels };
  };

  it('leaves the strongest step to about three phases out of twelve, whatever the start', () => {
    for (const side of SIDES) {
      const { dataset, counts, levels } = strongestBy(side);
      expect(dataset.params.outcomeThreshold).toBe(3);
      expect(counts).toHaveLength(72);
      const average = counts.reduce((sum, count) => sum + count, 0) / counts.length;
      expect(average).toBeLessThanOrEqual(3);
      expect(Math.max(...counts)).toBeLessThanOrEqual(4);
      // Every step is used: none of the four bands holds less than 15 phases out of 100, nor more than 40.
      const total = levels.reduce((sum, count) => sum + count, 0);
      for (const count of levels) {
        expect(count / total).toBeGreaterThan(0.15);
        expect(count / total).toBeLessThan(0.4);
      }
    }
    expect(OUTCOME_LEVEL_STEPS).toEqual([1, 2.5, 5]);
  });
});

describe('buildMatchupDataset: blocks of the wrong role order', () => {
  it('draws each team in the role order it really lines up with, whatever order its blocks have', () => {
    // Blocks where the middle follows the setter, given to two teams whose outside hitter does.
    const otherOrder: MatchupTeamSchemes = {
      reception: { ...DEFAULT_RECEPTION_SYSTEM_BLOCK, id: 'pcs', roleSequence: [...ROLE_ORDER_SEQUENCES.PCS], rotations: [] },
      defense: null,
    };
    const input = bothSides();
    const wrong = buildMatchupDataset({ ...input, teamA: { ...input.teamA, schemes: otherOrder }, teamB: { ...input.teamB, schemes: otherOrder } });
    const right = buildMatchupDataset(input);
    for (const team of ['A', 'B'] as const) {
      const observed = observedRolesOf(wrong.profiles[team]);
      expect(observed.length).toBe(6);
      let compared = 0;
      for (const rotation of observed) {
        const roles = wrong.schemes[team]!.roleByPosition!(rotation.setterPosition)!;
        expect(roles).toEqual(right.schemes[team]!.roleByPosition!(rotation.setterPosition));
        for (const position of [1, 2, 3, 4, 5, 6] as const) {
          const seen = rotation.roles[position];
          if (!seen || seen === 'libero') continue;
          compared += 1;
          expect(roles[position]).toBe(seen);
        }
      }
      expect(compared).toBeGreaterThan(24);
    }
  });
});

describe('buildMatchupDataset: parameters', () => {
  it('falls back to a usual side-out rate when no rally was received', () => {
    const empty = buildMatchupDataset({ teamA: { label: 'A', matches: [] }, teamB: { label: 'B', matches: [] } });
    expect(DEFAULT_REFERENCE_CP).toBe(0.6);
    expect(empty.params.referenceCp).toBe(0.6);
    expect(empty.referenceSource).toBe('fallback');
    expect(empty.sample.A).toEqual({ matches: 0, sets: 0, rallies: 0, matchesWithoutData: 0 });
    expect(empty.profiles.A.rotations).toHaveLength(6);
    expect(empty.profiles.A.totalRallies).toBe(0);
    // With no rally of its own a team is read at the reference of the context.
    expect(empty.profiles.A.cpAverage).toBe(0.6);
    expect(empty.schemes).toEqual({ A: undefined, B: undefined });
    expect(setsPlayed(empty)).toEqual({ A: 0, B: 0 });
  });

  it('lets the caller replace parameters, and ignores undefined entries', () => {
    const custom = buildMatchupDataset(bothSides({ overrides: { referenceCp: 0.7, shrinkageK: 25, minAttacks: undefined } }));
    expect(custom.params.referenceCp).toBe(0.7);
    expect(custom.referenceSource).toBe('override');
    expect(custom.params.shrinkageK).toBe(25);
    expect(custom.params.minAttacks).toBe(DEFAULT_MATCHUP_PARAMS.minAttacks);

    const plain = buildMatchupDataset(bothSides({ overrides: { referenceCp: undefined, shrinkageK: 25 } }));
    expect(plain.referenceSource).toBe('rallies');
    expect(plain.params.referenceCp).toBe(buildMatchupDataset(bothSides()).params.referenceCp);
    // k changes the shrunk rates.
    const base = buildMatchupDataset(bothSides());
    expect(plain.profiles.A.rotations.map((rotation) => rotation.cp)).not.toEqual(base.profiles.A.rotations.map((rotation) => rotation.cp));
  });

  it('uses the formulas of the caller when given, the active ones of the app otherwise', () => {
    const constant = { serve: () => 0.11, receive: () => 0.22, attack: () => 0.33, block: () => 0.44 };
    const custom = buildMatchupDataset(bothSides({ efficiency: constant }));
    expect(custom.params.efficiency).toBe(constant);
    expect(custom.profiles.A.teamSkills.attack.efficiency).toBe(0.33);

    const base = buildMatchupDataset(bothSides());
    const expected = buildTeamProfile(
      base.rallies.A,
      base.players.A,
      createMatchupParams({ referenceCp: base.params.referenceCp, efficiency: efficiencyFnsFromIndicators() }),
    );
    expect(base.profiles.A.teamSkills.attack.efficiency).toBe(expected.teamSkills.attack.efficiency);
    expect(base.profiles.A.teamSkills.attack.efficiency).not.toBe(0.33);
  });
});

describe('buildMatchupDataset: a history of several matches', () => {
  const second = copyOf(project);
  const history = buildMatchupDataset({
    teamA: { label: 'Stuttgart', matches: [{ project, side: 'home' }, { project: second, side: 'home' }] },
    teamB: { label: 'Schwerin', matches: [{ project, side: 'away' }] },
  });
  const single = buildMatchupDataset(bothSides());

  it('adds up the rallies of the matches, in the order of the input', () => {
    expect(history.sample.A).toEqual({ matches: 2, sets: 10, rallies: single.sample.A.rallies * 2, matchesWithoutData: 0 });
    expect(history.sample.B).toEqual(single.sample.B);
    const half = single.rallies.A.length;
    expect(history.rallies.A.slice(0, half).every((rally) => rally.matchId === project.metadata.id)).toBe(true);
    expect(history.rallies.A.slice(half).every((rally) => rally.matchId === second.metadata.id)).toBe(true);
    // Twice the same rallies: same raw rates, twice the counts.
    expect(history.profiles.A.teamCp).toBe(single.profiles.A.teamCp);
    expect(history.profiles.A.rotations.map((rotation) => rotation.cpRallies))
      .toEqual(single.profiles.A.rotations.map((rotation) => rotation.cpRallies * 2));
  });

  it('pools m over every match of both teams', () => {
    expect(history.params.referenceCp).toBe(referenceCpOf(history.rallies.A, history.rallies.B));
    // A received more rallies than B now: the pooled value moves towards the side-out rate of A.
    const cpA = single.profiles.A.teamCp!;
    const cpB = single.profiles.B.teamCp!;
    expect(cpA).not.toBe(cpB);
    expect(Math.abs(history.params.referenceCp - cpA)).toBeLessThan(Math.abs(single.params.referenceCp - cpA));
  });

  it('keeps one key for the same athlete across the matches', () => {
    // The two matches have different player ids (the copy keeps them, a second import would not):
    // the key is jersey + surname, so the athletes are the same ones.
    expect(Object.keys(history.players.A).sort()).toEqual(Object.keys(single.players.A).sort());
    const reimported = loadProject('stuttgart-schwrein.dvw');
    expect(reimported.metadata.id).not.toBe(project.metadata.id);
    const twoImports = buildMatchupDataset({
      teamA: { label: 'Stuttgart', matches: [{ project, side: 'home' }, { project: reimported, side: 'home' }] },
      teamB: { label: 'Schwerin', matches: [{ project, side: 'away' }] },
    });
    expect(getMatchRoster(reimported, 'home')[0].id).not.toBe(getMatchRoster(project, 'home')[0].id);
    expect(Object.keys(twoImports.players.A).sort()).toEqual(Object.keys(single.players.A).sort());
    expect(twoImports.sample.A.matches).toBe(2);
    // The usual lineups are found over both matches: same six as in one match.
    expect(twoImports.profiles.A.rotations.map((rotation) => rotation.usualLineup?.slots))
      .toEqual(single.profiles.A.rotations.map((rotation) => rotation.usualLineup?.slots));
  });

  it('gives an athlete of the archive the same key in a match that is not linked to it', () => {
    // The second match is linked to the archive, the first one is not.
    const linked = copyOf(project, (clone) => {
      clone.homeSelection = {
        ...clone.homeSelection,
        roster: clone.homeSelection.roster.map((entry) => ({ ...entry, archivedPlayerId: `archive-${entry.jerseyNumber}` })),
      };
    });
    const mixed = buildMatchupDataset({
      teamA: { label: 'Stuttgart', matches: [{ project, side: 'home' }, { project: linked, side: 'home' }] },
      teamB: { label: 'Schwerin', matches: [{ project, side: 'away' }] },
    });
    const roster = getMatchRoster(project, 'home');
    expect(Object.keys(mixed.players.A).sort()).toEqual(roster.map((entry) => `archive-${entry.jerseyNumber}`).sort());
    for (const player of Object.values(mixed.players.A)) expect(player.key).toBe(`archive-${player.jersey}`);
    // The rallies of the unlinked match carry the archive ids too: lineups and actions.
    const firstMatch = mixed.rallies.A.filter((rally) => rally.matchId === project.metadata.id);
    expect(firstMatch).toHaveLength(single.rallies.A.length);
    for (const rally of firstMatch) {
      for (const key of rally.lineup ?? []) if (key !== null) expect(key.startsWith('archive-')).toBe(true);
      for (const action of rally.actions) if (action.playerKey) expect(action.playerKey.startsWith('archive-')).toBe(true);
    }
    // Same athletes on court: the usual lineups are those of one match, under the archive ids.
    const jerseyOf = (players: typeof mixed.players.A, key: string | null) => (key === null ? null : players[key]?.jersey ?? null);
    expect(mixed.profiles.A.rotations.map((rotation) => rotation.usualLineup?.slots.map((key) => jerseyOf(mixed.players.A, key))))
      .toEqual(single.profiles.A.rotations.map((rotation) => rotation.usualLineup?.slots.map((key) => jerseyOf(single.players.A, key))));
    // The other team is untouched.
    expect(mixed.players.B).toEqual(single.players.B);
  });

  it('does not join a name that two athletes of the archive carry', () => {
    const roster = getMatchRoster(project, 'home');
    const target = roster[0];
    const linked = copyOf(project, (clone) => {
      clone.homeSelection = {
        ...clone.homeSelection,
        roster: clone.homeSelection.roster.map((entry) => ({ ...entry, archivedPlayerId: `archive-${entry.jerseyNumber}` })),
      };
    });
    // A third match where another athlete of the archive has the same jersey and surname.
    const namesake = copyOf(project, (clone) => {
      clone.homeSelection = {
        ...clone.homeSelection,
        roster: clone.homeSelection.roster.map((entry) => (entry.id === target.id ? { ...entry, archivedPlayerId: 'archive-other' } : entry)),
      };
    });
    const ambiguous = buildMatchupDataset({
      teamA: { label: 'Stuttgart', matches: [{ project, side: 'home' }, { project: linked, side: 'home' }, { project: namesake, side: 'home' }] },
      teamB: { label: 'Schwerin', matches: [] },
    });
    const keys = Object.keys(ambiguous.players.A);
    const unlinkedKey = Object.keys(single.players.A).find((key) => single.players.A[key].jersey === String(target.jerseyNumber))!;
    expect(keys).toContain(unlinkedKey);
    expect(keys).toContain(`archive-${target.jerseyNumber}`);
    expect(keys).toContain('archive-other');
    // Everybody else is joined: one key each.
    expect(keys).toHaveLength(roster.length + 2);
  });

  it('counts once a match listed twice', () => {
    const twice = buildMatchupDataset({
      teamA: { label: 'Stuttgart', matches: [{ project, side: 'home' }, { project, side: 'home' }] },
      teamB: { label: 'Schwerin', matches: [{ project, side: 'away' }] },
    });
    expect(twice.sample).toEqual(single.sample);
    expect(twice.params.referenceCp).toBe(single.params.referenceCp);
  });

  it('counts apart the matches that give no rally', () => {
    const noRoster = copyOf(project, (clone) => {
      clone.homeSelection = { ...clone.homeSelection, unnamedOpponent: true, roster: [] };
      // No setter position on the touches and no lineup: nothing says the rotation of the team.
      clone.events = clone.events.map((event): MatchEvent => {
        if (event.type === 'touch_recorded') {
          const { homeSetterPosition: _home, ...touch } = event.touch;
          return { ...event, touch };
        }
        if (event.type === 'set_started') return { ...event, homeLineup: { ...event.homeLineup, slots: [] } };
        return event;
      });
    });
    expect(teamRalliesOfMatch(noRoster, 'home').rallies).toHaveLength(0);
    const withEmpty = buildMatchupDataset({
      teamA: { label: 'Stuttgart', matches: [{ project, side: 'home' }, { project: noRoster, side: 'home' }] },
      teamB: { label: 'Schwerin', matches: [{ project, side: 'away' }] },
    });
    expect(withEmpty.sample.A).toEqual({ ...single.sample.A, matchesWithoutData: 1 });
    expect(withEmpty.profiles.A.teamCp).toBe(single.profiles.A.teamCp);
  });
});

describe('buildMatchupDataset: only some sets', () => {
  it('keeps the sets asked for the team, or for one match', () => {
    const firstTwo = buildMatchupDataset({
      teamA: { label: 'A', matches: [{ project, side: 'home' }], setNumbers: [1, 2] },
      teamB: { label: 'B', matches: [{ project, side: 'away' }], setNumbers: [1, 2] },
    });
    expect(setsPlayed(firstTwo)).toEqual({ A: 2, B: 2 });
    expect(new Set(firstTwo.rallies.A.map((rally) => rally.setNumber))).toEqual(new Set([1, 2]));
    expect(firstTwo.rallies.A).toEqual(teamRalliesOfMatch(project, 'home', { setNumbers: [1, 2] }).rallies);
    expect(firstTwo.params.referenceCp).toBe(referenceCpOf(firstTwo.rallies.A, firstTwo.rallies.B));
    expect(firstTwo.params.referenceCp).not.toBe(buildMatchupDataset(bothSides()).params.referenceCp);

    const second = copyOf(project);
    const perMatch = buildMatchupDataset({
      teamA: { label: 'A', matches: [{ project, side: 'home', setNumbers: [3] }, { project: second, side: 'home' }], setNumbers: [1, 2] },
      teamB: { label: 'B', matches: [] },
    });
    const setsOf = (rallies: readonly TeamRally[]) => [...new Set(rallies.map((rally) => `${rally.matchId === project.metadata.id ? 1 : 2}:${rally.setNumber}`))];
    expect(setsOf(perMatch.rallies.A)).toEqual(['1:3', '2:1', '2:2']);
    expect(perMatch.sample.A).toMatchObject({ matches: 2, sets: 3, matchesWithoutData: 0 });

    const none = buildMatchupDataset({
      teamA: { label: 'A', matches: [{ project, side: 'home' }], setNumbers: [] },
      teamB: { label: 'B', matches: [] },
    });
    expect(none.sample.A).toEqual({ matches: 0, sets: 0, rallies: 0, matchesWithoutData: 1 });
  });
});

describe('matchupDatasetCacheKey', () => {
  const key = (input: BuildMatchupDatasetInput, extra?: string | number) => matchupDatasetCacheKey(input, extra);
  const base = key(bothSides());

  it('is the same for the same input, also when rebuilt', () => {
    expect(key(bothSides())).toBe(base);
    expect(key({ ...bothSides(), overrides: {} })).toBe(base);
    expect(key({ ...bothSides(), overrides: { shrinkageK: undefined } })).toBe(base);
    // A match listed twice gives the same dataset.
    const input = bothSides();
    expect(key({ ...input, teamA: { ...input.teamA, matches: [...input.teamA.matches, ...input.teamA.matches] } })).toBe(base);
    // The order of the set numbers does not matter.
    expect(key({ ...input, teamA: { ...input.teamA, setNumbers: [2, 1] } })).toBe(key({ ...input, teamA: { ...input.teamA, setNumbers: [1, 2] } }));
  });

  it('changes with everything that changes the dataset', () => {
    const input = bothSides();
    const second = copyOf(project);
    const changed: BuildMatchupDatasetInput[] = [
      { ...input, teamA: { ...input.teamA, label: 'Other' } },
      { ...input, teamA: { ...input.teamA, matches: [{ project, side: 'away' }] } },
      { ...input, teamA: { ...input.teamA, matches: [...input.teamA.matches, { project: second, side: 'home' }] } },
      { ...input, teamA: { ...input.teamA, matches: [{ project: second, side: 'home' }, ...input.teamA.matches] } },
      { ...input, teamA: { ...input.teamA, matches: [{ project: { ...project, updatedAt: project.updatedAt + 1 }, side: 'home' }] } },
      { ...input, teamA: { ...input.teamA, matches: [{ project: { ...project, events: project.events.slice(0, -1) }, side: 'home' }] } },
      { ...input, teamA: { ...input.teamA, setNumbers: [1, 2] } },
      { ...input, teamA: { ...input.teamA, matches: [{ project, side: 'home', setNumbers: [1] }] } },
      { ...input, teamA: { ...input.teamA, schemes: null } },
      { ...input, teamA: { ...input.teamA, schemes: { ...schemes, reception: { ...schemes.reception, roleSequence: [...ROLE_ORDER_SEQUENCES.PCS] } } } },
      { ...input, teamB: { ...input.teamB, schemes: { ...schemes, defense: null } } },
      { ...input, overrides: { shrinkageK: 20 } },
      { ...input, overrides: { reliability: { mediumFrom: 5, highFrom: 30 } } },
      { ...input, locale: 'it' },
      { ...input, efficiency: efficiencyFnsFromIndicators() },
      // The two teams swapped.
      { ...input, teamA: input.teamB, teamB: input.teamA },
    ];
    const keys = changed.map((entry) => key(entry));
    for (const value of keys) expect(value).not.toBe(base);
    expect(new Set(keys).size).toBe(keys.length);
    expect(key(input, 'formulas-2')).not.toBe(base);
    expect(key(input, 'formulas-2')).toBe(key(bothSides(), 'formulas-2'));
  });
});
