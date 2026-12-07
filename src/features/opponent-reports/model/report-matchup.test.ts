// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MatchProject } from '@src/domain/match/types';
import { createOpponentReport, duplicateOpponentReport, type OpponentReport } from '@src/domain/opponent-report/types';
import { rankStartsAgainstDistribution } from '@src/features/analytics/matchup/model/constraints';
import { buildMatchupDataset } from '@src/features/analytics/matchup/model/dataset';
import { buildOpponentStartHabits, distributionForSet, opponentStartHabitsOfMatches, setStartsOfMatch, type SetStartRecord } from '@src/features/analytics/matchup/model/opponent-start-habits';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { listMatchesOfTeam, listTeamsInMatches } from './opponent-matches';
import {
  buildReportMatchupRanking,
  defaultOwnMatchIds,
  habitsSetNumber,
  isSameTeam,
  mostLikelyStart,
  opponentMatchesOfReport,
  ownTeamCandidates,
  ownTeamOfReport,
  previousSetOf,
  resolveOwnMatches,
  sanitizeMatchupRequest,
  sanitizeReportMatchup,
  serializeReportMatchup,
  withMatchupFieldsOf,
  withReportMatchup,
} from './report-matchup';
import { matchScopeKey } from './report-scope';

const loadProject = (file: string): MatchProject => {
  const bytes = readFileSync(file);
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'd.dvw' });
  return mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'd.dvw' }).project;
};

const project = loadProject('stuttgart-schwrein.dvw');
const teams = listTeamsInMatches([project]);
const home = { name: project.homeSelection.teamName || project.homeTeam.name };
const away = { name: project.awaySelection.teamName || project.awayTeam.name };

let copies = 0;
function copyOf(source: MatchProject, metadata: Partial<MatchProject['metadata']>): MatchProject {
  const clone = structuredClone(source);
  copies += 1;
  clone.metadata = { ...clone.metadata, id: `copy-${copies}`, ...metadata };
  return clone;
}

const report = (extra: Partial<OpponentReport> = {}): OpponentReport => ({
  ...createOpponentReport({ id: 'r1', title: '', opponent: away, matchIds: [project.metadata.id], now: 1 }),
  draftStatus: 'editing',
  ...extra,
});

describe('sanitizeReportMatchup', () => {
  it('reads nothing from what is not an object', () => {
    for (const value of [undefined, null, 3, 'x', [], true]) expect(sanitizeReportMatchup(value)).toBeUndefined();
    expect(sanitizeReportMatchup({})).toBeUndefined();
    expect(sanitizeReportMatchup({ aStart: 'P1', target: 21, firstServe: 'home' })).toBeUndefined();
  });

  it('turns the saved setter positions into rotation indexes and keeps auto', () => {
    // Rotation order is P1, P6, P5, P4, P3, P2.
    expect(sanitizeReportMatchup({ aStart: 1, bStart: 6 })).toEqual({ aStart: 0, bStart: 1 });
    expect(sanitizeReportMatchup({ aStart: 2, bStart: 'auto' })).toEqual({ aStart: 5, bStart: 'auto' });
    expect(sanitizeReportMatchup({ aStart: 0, bStart: 7 })).toBeUndefined();
    expect(sanitizeReportMatchup({ aStart: 2.5, bStart: '3' })).toBeUndefined();
  });

  it('keeps the valid fields and drops the others one by one', () => {
    expect(sanitizeReportMatchup({
      ownMatchIds: ['a', 3, '', 'a', 'b', null],
      firstServe: 'B',
      target: 15,
      setStage: 'later',
      savedAt: 12,
      aStart: 9,
      unknown: 'kept out',
    })).toEqual({ ownMatchIds: ['a', 'b'], firstServe: 'B', target: 15, setStage: 'later', savedAt: 12 });
    expect(sanitizeReportMatchup({ ownMatchIds: 'a', savedAt: -1, setStage: 'last', target: '25' })).toBeUndefined();
  });

  it('keeps an empty list of own matches: the coach removed them all', () => {
    expect(sanitizeReportMatchup({ ownMatchIds: [] })).toEqual({ ownMatchIds: [] });
  });

  it('reads the three kinds of request and drops the broken ones', () => {
    const state = sanitizeReportMatchup({
      constraints: [
        { id: 'a', kind: 'attack', priority: 1, myPlayerKey: 'm', theirPlayerKey: 't', role: 'blocker', label: 'note' },
        { id: 'b', kind: 'avoidServer', priority: 3, theirServerKey: 's', against: { rotations: [0, 5, 5, 6, -1, 1.5, 'x'] } },
        { id: 'c', kind: 'avoidServer', priority: 9, theirServerKey: 's', against: { weakestN: 2 } },
        { id: 'd', kind: 'seekServer', against: { weakestN: 3 } },
        { id: 'a', kind: 'seekServer', priority: 2, against: { weakestN: 1 } },
        { id: 'e', kind: 'attack', priority: 1, myPlayerKey: 'm', theirPlayerKey: 't', role: 'setter' },
        { id: 'f', kind: 'avoidServer', priority: 1, against: { weakestN: 2 } },
        { id: 'g', kind: 'seekServer', priority: 1, against: { rotations: [0] } },
        { id: 'h', kind: 'seekServer', priority: 1, against: { weakestN: 0 } },
        { id: '', kind: 'seekServer', priority: 1, against: { weakestN: 1 } },
        { kind: 'other', id: 'i' },
        null,
        'text',
      ],
    });
    expect(state?.constraints).toEqual([
      { id: 'a', kind: 'attack', priority: 1, myPlayerKey: 'm', theirPlayerKey: 't', role: 'blocker', label: 'note' },
      { id: 'b', kind: 'avoidServer', priority: 3, theirServerKey: 's', against: { rotations: [0, 5] } },
      { id: 'c', kind: 'avoidServer', priority: 2, theirServerKey: 's', against: { weakestN: 2 } },
      { id: 'd', kind: 'seekServer', priority: 2, against: { weakestN: 3 } },
      { id: 'g', kind: 'seekServer', priority: 1, against: { rotations: [0] } },
    ]);
    expect(sanitizeMatchupRequest({ id: 'k', kind: 'seekServer', priority: 1, against: { weakestN: 2 }, myServerKey: 'm7' }))
      .toEqual({ id: 'k', kind: 'seekServer', priority: 1, against: { weakestN: 2 }, myServerKey: 'm7' });
    expect(sanitizeMatchupRequest({ id: 'x', kind: 'attack', priority: 1, myPlayerKey: 'm', theirPlayerKey: '', role: 'attacker' })).toBeNull();
  });

  it('writes back what it reads: starts as setter positions, requests as plain data', () => {
    const stored = {
      ownMatchIds: ['a'],
      aStart: 4,
      bStart: 'auto' as const,
      firstServe: 'B' as const,
      target: 15 as const,
      setStage: 'later' as const,
      constraints: [{ id: 'b', kind: 'avoidServer' as const, priority: 3 as const, theirServerKey: 's', against: { rotations: [0, 5] } }],
      savedAt: 7,
    };
    const state = sanitizeReportMatchup(stored)!;
    expect(state.aStart).toBe(3);
    expect(serializeReportMatchup(state)).toEqual(stored);
    expect(serializeReportMatchup(state, 99).savedAt).toBe(99);
    expect(serializeReportMatchup({ bStart: 1 })).toEqual({ bStart: 6 });
    expect(JSON.parse(JSON.stringify(serializeReportMatchup(state)))).toEqual(stored);
  });
});

describe('withReportMatchup', () => {
  it('changes only the matchup of the report and stamps the time', () => {
    const base = report({ notes: 'keep me', matchup: { firstServe: 'B', aStart: 1 } });
    const next = withReportMatchup(base, { target: 15, aStart: 5 }, 50);
    expect(next.matchup).toEqual({ firstServe: 'B', aStart: 2, target: 15, savedAt: 50 });
    expect({ ...next, matchup: undefined }).toEqual({ ...base, matchup: undefined });
    expect(base.matchup).toEqual({ firstServe: 'B', aStart: 1 });
  });

  it('removes a field given as undefined and cleans what a synced report held', () => {
    const base = report({ matchup: { ownMatchIds: ['a'], aStart: 44, bogus: true } as never });
    expect(withReportMatchup(base, { ownMatchIds: undefined }, 5).matchup).toEqual({ savedAt: 5 });
  });

  it('a copy of the report carries the matchup, detached from the original', () => {
    const base = report({ ownTeam: home, matchup: { ownMatchIds: ['a'], constraints: [{ id: 'd', kind: 'seekServer', priority: 2, against: { weakestN: 3 } }] } });
    const copy = duplicateOpponentReport(base, 'r2', 'Copy', 9);
    expect(copy.matchup).toEqual(base.matchup);
    expect(copy.ownTeam).toEqual(home);
    copy.matchup!.ownMatchIds!.push('b');
    expect(base.matchup!.ownMatchIds).toEqual(['a']);
  });
});

describe('the start of the set before', () => {
  it('is saved as a setter position, with the result only when the start is known', () => {
    const stored = serializeReportMatchup({ previousStart: 1, previousWon: false });
    expect(stored).toEqual({ previousStart: 6, previousWon: false });
    expect(sanitizeReportMatchup(stored)).toEqual({ previousStart: 1, previousWon: false });
    expect(sanitizeReportMatchup({ previousStart: 3 })).toEqual({ previousStart: 4 });
    // A result with no start says nothing, and a broken value is dropped.
    expect(sanitizeReportMatchup({ previousWon: true })).toBeUndefined();
    expect(sanitizeReportMatchup({ previousStart: 9, previousWon: true })).toBeUndefined();
    expect(sanitizeReportMatchup({ previousStart: 2, previousWon: 'yes' })).toEqual({ previousStart: 5 });
    expect(serializeReportMatchup({ previousWon: true })).toEqual({});
  });

  it('becomes the input of the habits, or nothing when the coach did not say it', () => {
    expect(previousSetOf({})).toBeNull();
    expect(previousSetOf({ previousWon: true })).toBeNull();
    expect(previousSetOf({ previousStart: 2 })).toEqual({ startRotation: 2, won: null });
    expect(previousSetOf({ previousStart: 0, previousWon: false })).toEqual({ startRotation: 0, won: false });
  });
});

describe('withMatchupFieldsOf', () => {
  it('takes the own team and the matchup from the page and everything else from the stored report', () => {
    const stored = report({ notes: 'typed in the editor', title: 'New title', ownTeam: { name: 'Old' }, matchup: { aStart: 1 } });
    const page = report({ notes: 'old notes', title: '', ownTeam: home, matchup: { aStart: 4, firstServe: 'B' } });
    const merged = withMatchupFieldsOf(stored, page);
    expect(merged.notes).toBe('typed in the editor');
    expect(merged.title).toBe('New title');
    expect(merged.ownTeam).toEqual(home);
    expect(merged.matchup).toEqual({ aStart: 4, firstServe: 'B' });
    expect(stored.matchup).toEqual({ aStart: 1 });
  });

  it('removes the own team or the matchup the page no longer has', () => {
    const merged = withMatchupFieldsOf(report({ ownTeam: home, matchup: { aStart: 1 } }), report());
    expect('ownTeam' in merged).toBe(false);
    expect('matchup' in merged).toBe(false);
  });
});

describe('own team of a report', () => {
  it('the opponent can never be the own team', () => {
    expect(teams).toHaveLength(2);
    const candidates = ownTeamCandidates(teams, away);
    expect(candidates.map((team) => team.name)).toEqual([home.name]);
    expect(ownTeamOfReport(report({ ownTeam: away }))).toBeNull();
    expect(ownTeamOfReport(report({ ownTeam: home }))).toEqual(home);
    expect(ownTeamOfReport(report())).toBeNull();
    expect(ownTeamOfReport(report({ ownTeam: 'x' as never }))).toBeNull();
    expect(ownTeamOfReport(report({ ownTeam: { name: '  ' } }))).toBeNull();
  });

  it('compares teams by archive id when both have one, else by name', () => {
    expect(isSameTeam({ archivedTeamId: 't1', name: 'A' }, { archivedTeamId: 't1', name: 'B' })).toBe(true);
    expect(isSameTeam({ archivedTeamId: 't1', name: 'A' }, { archivedTeamId: 't2', name: 'A' })).toBe(false);
    expect(isSameTeam({ archivedTeamId: 't1', name: 'Alfa' }, { name: ' alfa ' })).toBe(true);
    expect(isSameTeam({ name: '' }, { name: '' })).toBe(false);
    expect(isSameTeam(null, { name: 'A' })).toBe(false);
  });
});

describe('matches of the two teams', () => {
  const cup = copyOf(project, { competition: 'Cup', season: '2025', playedAt: '2025-01-10' });
  const league1 = copyOf(project, { competition: 'League', season: '2025', playedAt: '2025-02-10' });
  const league2 = copyOf(project, { competition: 'League', season: '2025', playedAt: '2025-03-10' });
  const all = [cup, league1, league2];
  const leagueScope = matchScopeKey(league1);
  const ownMatches = listMatchesOfTeam(all, home);

  it('the default own matches are those of the competition and season of the report', () => {
    expect(defaultOwnMatchIds(ownMatches, leagueScope).sort()).toEqual([league1.metadata.id, league2.metadata.id].sort());
    expect(defaultOwnMatchIds(ownMatches, matchScopeKey(cup))).toEqual([cup.metadata.id]);
  });

  it('with no own match in that competition, the latest competition of the own team is used', () => {
    const elsewhere = matchScopeKey(copyOf(project, { competition: 'Friendly', season: '2024' }));
    expect(defaultOwnMatchIds(ownMatches, elsewhere).sort()).toEqual([league1.metadata.id, league2.metadata.id].sort());
    expect(defaultOwnMatchIds(ownMatches, undefined).sort()).toEqual([league1.metadata.id, league2.metadata.id].sort());
    expect(defaultOwnMatchIds([], leagueScope)).toEqual([]);
  });

  it('the saved choice wins over the default, also when it is empty; lost matches are skipped', () => {
    expect(resolveOwnMatches(ownMatches, undefined, leagueScope).map(({ project: p }) => p.metadata.id).sort()).toEqual([league1.metadata.id, league2.metadata.id].sort());
    expect(resolveOwnMatches(ownMatches, [cup.metadata.id, 'deleted'], leagueScope).map(({ project: p }) => p.metadata.id)).toEqual([cup.metadata.id]);
    expect(resolveOwnMatches(ownMatches, [], leagueScope)).toEqual([]);
    expect(resolveOwnMatches(ownMatches, [cup.metadata.id], leagueScope)[0].side).toBe('home');
  });

  it('the opponent matches are the ones chosen in the report', () => {
    const chosen = opponentMatchesOfReport(report({ matchIds: [cup.metadata.id, 'deleted'], sourceScopeKey: leagueScope }), all);
    expect(chosen.matches.map(({ project: p }) => p.metadata.id)).toEqual([cup.metadata.id]);
    expect(chosen.matches[0].side).toBe('away');
    expect(chosen.scopeKey).toBe(leagueScope);
    expect(opponentMatchesOfReport(report({ matchIds: [cup.metadata.id] }), all).scopeKey).toBe(matchScopeKey(cup));
  });

  it('a report still being prepared with no match uses the latest competition of the opponent, like the editor', () => {
    const preparing = opponentMatchesOfReport(report({ matchIds: [], draftStatus: 'preparing' }), all);
    expect(preparing.matches.map(({ project: p }) => p.metadata.id).sort()).toEqual([league1.metadata.id, league2.metadata.id].sort());
    expect(preparing.scopeKey).toBe(leagueScope);
    expect(opponentMatchesOfReport(report({ matchIds: [], draftStatus: 'editing' }), all).matches).toEqual([]);
    expect(opponentMatchesOfReport(report({ opponent: { name: '' }, matchIds: [], draftStatus: 'preparing' }), all).matches).toEqual([]);
  });
});

describe('ranking of the starts from the habits of the opponent', () => {
  const dataset = buildMatchupDataset({
    teamA: { label: home.name, matches: [{ project, side: 'home' }] },
    teamB: { label: away.name, matches: [{ project, side: 'away' }] },
  });
  const habits = opponentStartHabitsOfMatches([{ project, side: 'away', rallies: dataset.rallies.B }]);

  it('the rallies of the dataset give the same habits as the match itself', () => {
    expect(habits).toEqual(buildOpponentStartHabits(setStartsOfMatch(project, 'away')));
    // Schwerin starts in P1 in every set but the second (P6).
    expect(habits.sets).toBe(5);
    expect(habits.firstSet.mostFrequent).toEqual([0]);
  });

  it('reads set 1, a later set or the tie-break', () => {
    expect(habitsSetNumber(25, 'first')).toBe(1);
    expect(habitsSetNumber(25, 'later')).toBe(2);
    expect(habitsSetNumber(15, 'first')).toBe(5);
    expect(habitsSetNumber(15, 'later')).toBe(5);
  });

  it('first set: one set behind, six starts ranked for both first serves', () => {
    const ranking = buildReportMatchupRanking({ dataset, habits, target: 25, setStage: 'first' });
    expect(ranking.sets).toBe(1);
    expect(ranking.lowSample).toBe(true);
    expect(ranking.mostLikelyOpponentStart).toBe(0);
    expect(ranking.distribution).toHaveLength(6);
    expect(ranking.distribution.reduce((sum, entry) => sum + entry.weight, 0)).toBeCloseTo(1, 9);
    expect(ranking.both.aFirst).toHaveLength(6);
    expect(ranking.both.bFirst).toHaveLength(6);
    expect(ranking.both.aFirst[0].samples).toBe(1);
    // Same numbers as the module gives when asked directly.
    expect(ranking.both.aFirst).toEqual(rankStartsAgainstDistribution({
      A: dataset.profiles.A, B: dataset.profiles.B, rbDistribution: ranking.distribution, aServesFirst: true, params: dataset.params, target: 25, samples: 1,
    }));
    for (const row of ranking.both.aFirst) {
      expect(row.expected).toBeGreaterThan(0);
      expect(row.expected).toBeLessThan(1);
      expect(row.worst).toBeLessThanOrEqual(row.expected + 1e-12);
    }
  });

  it('later sets and the tie-break use the later-set habits; the tie-break is played to 15', () => {
    const first = buildReportMatchupRanking({ dataset, habits, target: 25, setStage: 'first' });
    const later = buildReportMatchupRanking({ dataset, habits, target: 25, setStage: 'later' });
    const tieBreak = buildReportMatchupRanking({ dataset, habits, target: 15, setStage: 'first' });
    expect(later.sets).toBe(4);
    expect(tieBreak.sets).toBe(4);
    expect(tieBreak.distribution).toEqual(later.distribution);
    expect(later.distribution).not.toEqual(first.distribution);
    // P6 was seen in a later set only: it is likelier there than in the first set.
    expect(later.distribution[1].weight).toBeGreaterThan(first.distribution[1].weight);
    expect(tieBreak.both.aFirst).toEqual(rankStartsAgainstDistribution({
      A: dataset.profiles.A, B: dataset.profiles.B, rbDistribution: tieBreak.distribution, aServesFirst: true, params: dataset.params, target: 15, samples: 4,
    }));
    expect(tieBreak.both.aFirst.map((row) => row.expected)).not.toEqual(later.both.aFirst.map((row) => row.expected));
  });

  describe('with the start of the set before', () => {
    // A coach who keeps the start after a won set and always changes it after a lost one.
    const rec = (matchId: string, setNumber: number, startRotation: SetStartRecord['startRotation'], won: boolean): SetStartRecord => ({ matchId, setNumber, startRotation, won });
    const changer = buildOpponentStartHabits([
      rec('a', 1, 0, false), rec('a', 2, 3, true), rec('a', 3, 3, false), rec('a', 4, 0, true),
      rec('b', 1, 0, false), rec('b', 2, 2, true), rec('b', 3, 2, false), rec('b', 4, 0, false), rec('b', 5, 4, true),
      rec('c', 1, 0, true), rec('c', 2, 0, false), rec('c', 3, 5, true), rec('c', 4, 5, true),
    ]);
    const weightOf = (ranking: ReturnType<typeof buildReportMatchupRanking>, rb0: number): number => ranking.distribution.find((entry) => entry.rb0 === rb0)?.weight ?? 0;

    it('the same start is likelier after a won set than after a lost one', () => {
      const plain = buildReportMatchupRanking({ dataset, habits: changer, target: 25, setStage: 'later' });
      const afterLost = buildReportMatchupRanking({ dataset, habits: changer, target: 25, setStage: 'later', previous: { startRotation: 0, won: false } });
      const afterWon = buildReportMatchupRanking({ dataset, habits: changer, target: 25, setStage: 'later', previous: { startRotation: 0, won: true } });
      expect(afterLost.distribution).toEqual(distributionForSet(changer, 2, { startRotation: 0, won: false }));
      // After a won set the same start is much likelier than after a lost one.
      expect(weightOf(afterWon, 0)).toBeGreaterThan(weightOf(plain, 0));
      expect(weightOf(afterWon, 0)).toBeGreaterThan(weightOf(afterLost, 0) + 0.2);
      expect(afterWon.mostLikelyOpponentStart).toBe(0);
      // The ranking of the own starts is computed on the new estimate.
      expect(afterLost.both.aFirst).toEqual(rankStartsAgainstDistribution({
        A: dataset.profiles.A, B: dataset.profiles.B, rbDistribution: afterLost.distribution, aServesFirst: true, params: dataset.params, target: 25, samples: afterLost.sets,
      }));
      expect(afterLost.both.aFirst.map((row) => row.expected)).not.toEqual(plain.both.aFirst.map((row) => row.expected));
    });

    it('is used for the tie-break too, never for the first set, and nothing changes when it is not given', () => {
      const previous = { startRotation: 0 as const, won: false };
      const first = buildReportMatchupRanking({ dataset, habits: changer, target: 25, setStage: 'first' });
      expect(buildReportMatchupRanking({ dataset, habits: changer, target: 25, setStage: 'first', previous }).distribution).toEqual(first.distribution);
      const tieBreak = buildReportMatchupRanking({ dataset, habits: changer, target: 15, setStage: 'later' });
      expect(buildReportMatchupRanking({ dataset, habits: changer, target: 15, setStage: 'later', previous }).distribution).not.toEqual(tieBreak.distribution);
      expect(buildReportMatchupRanking({ dataset, habits: changer, target: 25, setStage: 'later', previous: null }).distribution)
        .toEqual(buildReportMatchupRanking({ dataset, habits: changer, target: 25, setStage: 'later' }).distribution);
    });
  });

  it('with no set of the opponent every start is equally likely', () => {
    const ranking = buildReportMatchupRanking({ dataset, habits: buildOpponentStartHabits([]), target: 25, setStage: 'first' });
    expect(ranking.sets).toBe(0);
    expect(new Set(ranking.distribution.map((entry) => entry.weight.toFixed(9))).size).toBe(1);
    expect(ranking.both.aFirst).toHaveLength(6);
  });

  it('the most likely start is the first one on a tie and P1 with nothing', () => {
    expect(mostLikelyStart([])).toBe(0);
    expect(mostLikelyStart([{ rb0: 3, weight: 2 }, { rb0: 1, weight: 2 }, { rb0: 4, weight: 1 }])).toBe(1);
    expect(mostLikelyStart([{ rb0: 3, weight: 5 }, { rb0: 1, weight: 2 }])).toBe(3);
  });
});
