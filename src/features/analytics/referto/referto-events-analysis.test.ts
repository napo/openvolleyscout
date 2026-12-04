import { describe, expect, it } from 'vitest';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import { buildReferto, scouted, withReferto } from './referto-from-dvw.test-utils';
import {
  EFFECT_WINDOW, closingFrom, emptyEndings, bestAndWorst, findRuns, rotationBalances, rotationMatrix, setClosings, setIndicators, substitutionEffects, summarizeRuns, summarizeTimeouts, timeoutEffects,
} from './referto-events-analysis';
import { buildTimelines, type SetTimeline } from './referto-timeline';

const pairOf = (timeline: SetTimeline, after: number, team: 'own' | 'other') => {
  const rally = timeline.rallies[after - 1];
  return team === 'own' ? `${rally.own}:${rally.other}` : `${rally.other}:${rally.own}`;
};

function withEvents() {
  const data = buildReferto('home') as RefertoMatch & { sets: Array<Record<string, unknown>> };
  const plain = buildTimelines(withReferto(data), 'home') as SetTimeline[];
  const first = plain[0];
  const set = data.sets[0] as unknown as Record<string, unknown> & { lineup: string[] };
  set.timeouts = [pairOf(first, 10, 'own'), ''];
  set.opponentTimeouts = [pairOf(first, 14, 'other'), ''];
  const starter = Number(set.lineup[1]);
  const bench = (data.roster as Array<{ number: number }>).map((entry) => entry.number).find((number) => !set.lineup.map(Number).includes(number)) as number;
  (set.substitutions as unknown[]) = ['', '', '', '', '', ''].map((_, column) => (column === 1
    ? { in: String(bench), scoreIn: pairOf(first, 16, 'own'), scoreOut: pairOf(first, 30, 'own') }
    : { in: '', scoreIn: '', scoreOut: '' }));
  return { timelines: buildTimelines(withReferto(data), 'home') as SetTimeline[], starter, bench };
}

describe('timeline of the scoresheet and the scouting', () => {
  const { timelines, starter, bench } = withEvents();

  it('has one rally per scouted rally, each with what ended it', () => {
    const rallies = timelines.flatMap((timeline) => timeline.rallies);
    expect(timelines.every((timeline) => timeline.scouted)).toBe(true);
    expect(rallies.length).toBeGreaterThan(50);
    expect(rallies.every((rally) => rally.ending !== null)).toBe(true);
  });

  it('places time-outs and substitutions after the rally where the score was reached', () => {
    const events = timelines[0].events;
    expect(events.find((event) => event.type === 'timeout' && event.team === 'own')?.after).toBe(10);
    expect(events.find((event) => event.type === 'timeout' && event.team === 'other')?.after).toBe(14);
    const subs = events.filter((event) => event.type === 'substitution');
    expect(subs.map((event) => [event.after, event.playerIn, event.playerOut, Boolean(event.returning)])).toEqual([
      [16, bench, starter, false], [30, starter, bench, true],
    ]);
  });

  it('is null without a scoresheet', () => {
    expect(buildTimelines(scouted, 'home')).toBeNull();
  });

  it('measures the rallies before and after a time-out for the team that called it', () => {
    const effects = timeoutEffects(timelines);
    const own = effects.find((effect) => effect.team === 'own');
    expect(own?.before.rallies).toBe(EFFECT_WINDOW);
    expect(own?.next.rallies).toBe(EFFECT_WINDOW);
    const rallies = timelines[0].rallies;
    expect(own?.before.won).toBe(rallies.slice(5, 10).filter((rally) => rally.winner === 'own').length);
    expect(own?.next.won).toBe(rallies.slice(10, 15).filter((rally) => rally.winner === 'own').length);
    const other = effects.find((effect) => effect.team === 'other');
    expect(other?.before.won).toBe(rallies.slice(9, 14).filter((rally) => rally.winner === 'other').length);
    const summary = summarizeTimeouts(effects);
    expect(summary.own.calls).toBe(1);
    expect(summary.other.calls).toBe(1);
  });

  it('follows the player who came on until he went off', () => {
    const jerseyOf = (touch: { playerId?: string }) => scouted.homeSelection.roster.find((player) => player.id === touch.playerId)?.jerseyNumber;
    const effects = substitutionEffects(timelines, jerseyOf);
    const comeOn = effects.find((effect) => !effect.returning);
    expect(comeOn?.stint?.rallies).toBe(30 - 16);
    expect(effects.find((effect) => effect.returning)?.stint).toBeNull();
  });
});

describe('runs, closings', () => {
  const { timelines } = withEvents();

  it('finds runs of at least 3 points, whose endings add up to their length', () => {
    const runs = findRuns(timelines);
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) {
      expect(run.length).toBe(run.end - run.start + 1);
      expect(run.length).toBeGreaterThanOrEqual(3);
      expect(Object.values(run.endings).reduce((sum, value) => sum + value, 0)).toBe(run.length);
      expect(run.phases.BP + run.phases.CP).toBe(run.length);
    }
    const summary = summarizeRuns(runs);
    expect(summary.own.count + summary.other.count).toBe(runs.length);
    expect(summary.own.points + summary.other.points).toBe(runs.reduce((sum, run) => sum + run.length, 0));
  });

  it('a run is found on a hand-made sequence and notes the time-out that came with it', () => {
    const rally = (index: number, winner: 'own' | 'other') => ({
      index, own: 0, other: 0, winner, phase: 'BP' as const, rotation: 1, opponentRotation: 1, serverNumber: 5, servingTeam: winner, ending: null, errorBy: null, touches: [],
    });
    const winners: Array<'own' | 'other'> = ['own', 'other', 'other', 'other', 'other', 'own'];
    const rallies = winners.map((winner, index) => rally(index + 1, winner));
    const timeline: SetTimeline = { setNumber: 1, scouted: false, rallies, events: [{ type: 'timeout', team: 'own', after: 4, score: { own: 1, other: 3 } }] };
    const [run] = findRuns([timeline]);
    expect(run).toMatchObject({ team: 'other', length: 4, start: 2, end: 5, timeoutDuring: true, timeoutAfter: false, scouted: false });
    expect(run.servers).toEqual([{ number: 5, rallies: 4 }]);
  });

  it('closing counts the rallies played from 20 (10 in the fifth set)', () => {
    expect(closingFrom(1)).toBe(20);
    expect(closingFrom(5)).toBe(10);
    const closings = setClosings(timelines);
    for (const [index, closing] of closings.entries()) {
      const timeline = timelines[index];
      expect(closing.rallies + closing.earlier.rallies).toBe(timeline.rallies.length);
      expect(closing.ownWon + closing.otherWon).toBe(closing.rallies);
      expect(closing.bp.rallies + closing.cp.rallies).toBe(closing.rallies);
      expect(Object.values(closing.won).reduce((sum, value) => sum + value, 0) + Object.values(closing.lost).reduce((sum, value) => sum + value, 0)).toBe(closing.rallies);
      expect(closing.lastPoint?.winner).toBe(timeline.rallies[timeline.rallies.length - 1].winner);
    }
    expect(emptyEndings().ace).toBe(0);
  });
});

describe('flow indicators of a set', () => {
  const mk = (winners: Array<'own' | 'other'>): SetTimeline => {
    let own = 0;
    let other = 0;
    const rallies = winners.map((winner, index) => {
      if (winner === 'own') own += 1; else other += 1;
      return { index: index + 1, own, other, winner, phase: 'BP' as const, rotation: 1, opponentRotation: 1, serverNumber: 1, servingTeam: winner, ending: null, errorBy: null, touches: [] };
    });
    return { setNumber: 1, scouted: false, rallies, events: [] };
  };

  it('reads lead, deficit, ties, lead changes and longest runs', () => {
    // 1-0, 1-1, 1-2, 1-3, 2-3, 3-3, 4-3, 5-3
    const result = setIndicators(mk(['own', 'other', 'other', 'other', 'own', 'own', 'own', 'own']));
    expect(result.maxLead).toEqual({ diff: 2, rally: 8 });
    expect(result.maxDeficit).toEqual({ diff: -2, rally: 4 });
    expect(result.ties).toBe(2);
    expect(result.leadChanges).toBe(2);
    expect(result.longestOwnRun).toBe(4);
    expect(result.longestOtherRun).toBe(3);
  });
});

describe('rotations against each other', () => {
  const { timelines } = withEvents();
  const total = timelines.flatMap((timeline) => timeline.rallies).length;
  const sum = (grid: Array<Array<{ rallies: number; won: number }>>, key: 'rallies' | 'won') => grid.flat().reduce((acc, cell) => acc + cell[key], 0);

  it('counts every rally once, split by who served', () => {
    const matrix = rotationMatrix(timelines);
    expect(matrix.used + matrix.excluded).toBe(total);
    expect(sum(matrix.all, 'rallies')).toBe(matrix.used);
    expect(sum(matrix.serve, 'rallies') + sum(matrix.receive, 'rallies')).toBe(matrix.used);
    expect(sum(matrix.serve, 'won') + sum(matrix.receive, 'won')).toBe(sum(matrix.all, 'won'));
    expect(matrix.used).toBeGreaterThan(0);
  });

  it('gives each team a balance by rotation that adds up to its points minus the other team points', () => {
    for (const team of ['own', 'other'] as const) {
      const balances = rotationBalances(timelines, team);
      const known = balances.reduce((acc, entry) => acc + entry.rallies, 0);
      expect(known).toBeGreaterThan(0);
      expect(balances.reduce((acc, entry) => acc + entry.balance, 0)).toBe(2 * balances.reduce((acc, entry) => acc + entry.won, 0) - known);
    }
    const { best, worst } = bestAndWorst(rotationBalances(timelines, 'own'));
    expect(best).not.toBeNull();
    if (worst) expect(worst.balance).toBeLessThanOrEqual((best as { balance: number }).balance);
  });
});
