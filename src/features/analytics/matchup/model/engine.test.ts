// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { SET_POINT_CAP, odds, pRally, prob, setWinProb, simulateSet, type EngineTeam } from './engine';

const M = 0.62;
const team = (cp: number, bp: number): EngineTeam => ({ rot: Array.from({ length: 6 }, () => ({ cp, bp })) });
const average = team(M, 1 - M);
const uneven = (seed: number): EngineTeam => ({
  rot: Array.from({ length: 6 }, (_, i) => ({ cp: 0.5 + ((i * 7 + seed) % 6) * 0.04, bp: 0.28 + ((i * 5 + seed) % 6) * 0.03 })),
});

describe('pRally', () => {
  it('returns m when both teams are average, when A receives', () => {
    expect(pRally(average, average, 2, 3, false, M)).toBeCloseTo(M, 10);
  });
  it('returns 1 - m when both teams are average, when A serves', () => {
    expect(pRally(average, average, 2, 3, true, M)).toBeCloseTo(1 - M, 10);
  });
  it('is complementary seen from the other team', () => {
    const A = uneven(1);
    const B = uneven(4);
    expect(pRally(A, B, 1, 4, true, M) + pRally(B, A, 4, 1, false, M)).toBeCloseTo(1, 10);
    expect(pRally(A, B, 5, 0, false, M) + pRally(B, A, 0, 5, true, M)).toBeCloseTo(1, 10);
  });
  it('clamps to [0.01, 0.99]', () => {
    expect(pRally(team(0.999, 0.999), team(0.001, 0.001), 0, 0, false, M)).toBe(0.99);
    expect(pRally(team(0.001, 0.001), team(0.999, 0.999), 0, 0, false, M)).toBe(0.01);
  });
  it('hand-computed, both teams away from the average: the odds multiply, the rates do not add up', () => {
    // m = 0.6. A sides out 70% and receives from a rotation of B that wins 50% of its serving rallies:
    // odds (0.7 / 0.3) * (0.5 / 0.5) / (0.6 / 0.4) = 1.5556, that is 60.87% (adding the rates would give 60%).
    const receiver = team(0.7, 0.4);
    const server = team(0.6, 0.5);
    expect(pRally(receiver, server, 0, 0, false, 0.6)).toBeCloseTo(0.6087, 4);
    expect(pRally(receiver, server, 0, 0, false, 0.6)).toBeCloseTo(14 / 23, 12);
    // The same rally seen by the team that serves.
    expect(pRally(server, receiver, 0, 0, true, 0.6)).toBeCloseTo(0.3913, 4);
    // Against a weak server (30%): odds (0.7 / 0.3) * (0.7 / 0.3) / 1.5 = 3.6296, that is 78.40% (not 80%).
    expect(pRally(receiver, team(0.6, 0.3), 0, 0, false, 0.6)).toBeCloseTo(0.784, 4);
    expect(pRally(team(0.6, 0.3), receiver, 0, 0, true, 0.6)).toBeCloseTo(0.216, 4);
    // Only the rotations asked for are read.
    const mixed: EngineTeam = { rot: [{ cp: 0.7, bp: 0.4 }, { cp: 0.2, bp: 0.2 }, { cp: 0.2, bp: 0.2 }, { cp: 0.2, bp: 0.2 }, { cp: 0.2, bp: 0.2 }, { cp: 0.2, bp: 0.2 }] };
    expect(pRally(mixed, server, 0, 4, false, 0.6)).toBeCloseTo(14 / 23, 12);
  });
  it('odds and prob are inverse', () => {
    expect(prob(odds(0.37))).toBeCloseTo(0.37, 12);
  });
});

describe('setWinProb', () => {
  it('two equal teams: the one receiving first is not favoured beyond the serve, and the sum is 1 with the serve inverted', () => {
    const A = uneven(2);
    const B = uneven(5);
    for (const target of [25, 15]) {
      for (const aFirst of [true, false]) {
        const forA = setWinProb(A, B, 2, 4, aFirst, M, target);
        const forB = setWinProb(B, A, 4, 2, !aFirst, M, target);
        expect(forA + forB).toBeCloseTo(1, 9);
      }
    }
  });
  it('an average team beats a weaker one', () => {
    expect(setWinProb(average, team(0.5, 0.4), 0, 0, true, M)).toBeGreaterThan(0.7);
  });
  it('a stronger tie-break (15) is closer to 50% than the 25-point set for the same favourite', () => {
    const strong = team(0.7, 0.45);
    expect(setWinProb(strong, average, 0, 0, true, M, 15)).toBeLessThan(setWinProb(strong, average, 0, 0, true, M, 25));
  });
});

describe('simulateSet', () => {
  it('forward pass gives the same win probability as the backward recursion', () => {
    const A = uneven(3);
    const B = uneven(0);
    for (const target of [25, 15]) {
      for (let ra = 0; ra < 6; ra += 2) {
        for (const aFirst of [true, false]) {
          const sim = simulateSet(A, B, ra, (ra + 3) % 6, aFirst, M, target);
          expect(sim.winProbA).toBeCloseTo(setWinProb(A, B, ra, (ra + 3) % 6, aFirst, M, target), 9);
        }
      }
    }
  });
  /**
   * Expected number of rallies played in the states accepted by `counts`, by a backward recursion
   * written here on purpose: an independent count to hold the forward pass of simulateSet against.
   */
  function expectedVisits(
    A: EngineTeam,
    B: EngineTeam,
    start: { ra: number; rb: number; aServes: boolean },
    m: number,
    target: number,
    counts: (ra: number, rb: number, aServes: boolean) => boolean,
  ): number {
    const memo = new Map<string, number>();
    const from = (a: number, b: number, ra: number, rb: number, aServes: boolean): number => {
      if ((a >= target && a - b >= 2) || (b >= target && b - a >= 2) || a + b > SET_POINT_CAP) return 0;
      const key = `${a},${b},${ra},${rb},${aServes}`;
      const known = memo.get(key);
      if (known !== undefined) return known;
      const p = pRally(A, B, ra, rb, aServes, m);
      // A wins the rally: it rotates if it was receiving, and serves. B wins: the same for B.
      const value = (counts(ra, rb, aServes) ? 1 : 0)
        + p * from(a + 1, b, aServes ? ra : (ra + 1) % 6, rb, true)
        + (1 - p) * from(a, b + 1, ra, aServes ? (rb + 1) % 6 : rb, false);
      memo.set(key, value);
      return value;
    };
    return from(0, 0, start.ra, start.rb, start.aServes);
  }

  it('the expected rallies and the visits of each state are those of an independent count', () => {
    const A = uneven(3);
    const B = uneven(0);
    for (const target of [25, 15]) {
      for (const aServes of [true, false]) {
        const start = { ra: 2, rb: 5, aServes };
        const sim = simulateSet(A, B, start.ra, start.rb, aServes, M, target);
        expect(sim.expectedRallies).toBeCloseTo(expectedVisits(A, B, start, M, target, () => true), 9);
        let sum = 0;
        sim.visits.forEach((byB, ra) => byB.forEach((pair, rb) => pair.forEach((value, serves) => {
          sum += value;
          if (value > 0) expect(value).toBeCloseTo(expectedVisits(A, B, start, M, target, (a, b, s) => a === ra && b === rb && s === (serves === 1)), 9);
        })));
        expect(sum).toBeCloseTo(sim.expectedRallies, 9);
      }
    }
  });

  it('a set is as long as the points played: 25 points at 99% take 25.25 rallies, a rally more would be one too many', () => {
    // The rates clamp at 0.99 / 0.01: the dominant team wins 99% of the rallies whoever serves.
    const dominant = team(0.99, 0.99);
    const helpless = team(0.01, 0.01);
    const set = simulateSet(dominant, helpless, 0, 0, true, M, 25);
    expect(set.expectedRallies).toBeCloseTo(25 / 0.99, 2);
    expect(simulateSet(dominant, helpless, 0, 0, true, M, 15).expectedRallies).toBeCloseTo(15 / 0.99, 2);
    // Visits weighted with the probability of winning the rally are the expected points: 25 for the winner.
    let pointsA = 0;
    let pointsB = 0;
    set.visits.forEach((byB, ra) => byB.forEach((pair, rb) => pair.forEach((value, serves) => {
      const p = pRally(dominant, helpless, ra, rb, serves === 1, M);
      pointsA += value * p;
      pointsB += value * (1 - p);
    })));
    expect(pointsA).toBeCloseTo(25, 5);
    expect(pointsA + pointsB).toBeCloseTo(set.expectedRallies, 9);
    expect(pointsB).toBeLessThan(0.3);
  });

  it('two average teams play about 46 rallies to 25, fewer in the tie-break', () => {
    const sim = simulateSet(average, average, 0, 0, true, M, 25);
    expect(sim.expectedRallies).toBeGreaterThan(45.5);
    expect(sim.expectedRallies).toBeLessThan(46.5);
    const tieBreak = simulateSet(average, average, 0, 0, true, M, 15);
    expect(tieBreak.expectedRallies).toBeLessThan(sim.expectedRallies);
    expect(tieBreak.expectedRallies).toBeCloseTo(expectedVisits(average, average, { ra: 0, rb: 0, aServes: true }, M, 15, () => true), 9);
  });
  it('only 12 states can be visited, and they follow the side-out chain', () => {
    const A = uneven(1);
    const B = uneven(2);
    const ra0 = 2;
    const rb0 = 5;
    const sim = simulateSet(A, B, ra0, rb0, true, M);
    const seen: string[] = [];
    sim.visits.forEach((byB, ra) => byB.forEach((pair, rb) => pair.forEach((v, aS) => { if (v > 1e-12) seen.push(`${ra},${rb},${aS}`); })));
    expect(seen.length).toBeLessThanOrEqual(12);
    // A serves first: A serving states are (ra0 + k, rb0 + k), B serving states are (ra0 + k, rb0 + k + 1)
    for (const key of seen) {
      const [ra, rb, aS] = key.split(',').map(Number);
      const k = (ra - ra0 + 6) % 6;
      expect(rb).toBe(aS === 1 ? (rb0 + k) % 6 : (rb0 + k + 1) % 6);
    }
  });
  it('the first state is visited at least once (the first serve)', () => {
    const sim = simulateSet(average, average, 3, 1, false, M);
    expect(sim.visits[3][1][0]).toBeGreaterThanOrEqual(1);
  });
});
