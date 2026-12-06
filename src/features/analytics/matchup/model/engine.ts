// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Clash engine: probability of winning a rally, and a set, for two teams in given rotations, and
// the expected number of times each (rotation A, rotation B, who serves) state is visited.
//
// A rally is modelled on the odds of the rates of each team in the rotation it plays (log5 style):
// the side-out rate of the receiver (CP) against the break-point rate of the server (BP), both
// taken against the reference side-out rate m of the context. Pure module.

import type { RotationIndex } from './types';
import { nextRotation } from './types';

export const PROB_MIN = 0.01;
export const PROB_MAX = 0.99;
/** After this many points in a set without a winner the remaining probability is split 50/50. */
export const SET_POINT_CAP = 80;

export const clampProb = (p: number): number => Math.min(PROB_MAX, Math.max(PROB_MIN, p));
export const odds = (p: number): number => p / (1 - p);
export const prob = (o: number): number => o / (1 + o);

/** What the engine reads of a team: side-out (cp) and break-point (bp) rate, 0..1, of each rotation index. */
export interface EngineTeam {
  rot: ReadonlyArray<{ cp: number; bp: number }>;
}

/** Probability that A wins the rally, A in rotation `ra`, B in `rb`; m is the reference CP% of the context. */
export function pRally(A: EngineTeam, B: EngineTeam, ra: number, rb: number, aServes: boolean, m: number): number {
  const mm = clampProb(m);
  const aCp = clampProb(A.rot[ra].cp);
  const aBp = clampProb(A.rot[ra].bp);
  const bCp = clampProb(B.rot[rb].cp);
  const bBp = clampProb(B.rot[rb].bp);
  if (!aServes) return clampProb(prob((odds(aCp) * odds(1 - bBp)) / odds(mm)));
  return clampProb(1 - prob((odds(bCp) * odds(1 - aBp)) / odds(mm)));
}

/**
 * Probability that A wins the set (backward recursion). Both teams start in the given rotations
 * and `aServesFirst` tells who serves first. `target` is 25, or 15 in the tie-break.
 */
export function setWinProb(
  A: EngineTeam,
  B: EngineTeam,
  ra0: number,
  rb0: number,
  aServesFirst: boolean,
  m: number,
  target = 25,
): number {
  const memo = new Map<string, number>();
  const f = (a: number, b: number, ra: number, rb: number, aS: boolean): number => {
    if (a >= target && a - b >= 2) return 1;
    if (b >= target && b - a >= 2) return 0;
    if (a + b > SET_POINT_CAP) return 0.5;
    const key = `${a},${b},${ra},${rb},${aS}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const p = pRally(A, B, ra, rb, aS, m);
    const value = p * f(a + 1, b, aS ? ra : nextRotation(ra as RotationIndex), rb, true)
      + (1 - p) * f(a, b + 1, ra, aS ? nextRotation(rb as RotationIndex) : rb, false);
    memo.set(key, value);
    return value;
  };
  return f(0, 0, ra0, rb0, aServesFirst);
}

export interface SetSimulation {
  /** Same value as setWinProb. */
  winProbA: number;
  /** Expected number of rallies played in each state: visits[ra][rb][aServes ? 1 : 0]. */
  visits: number[][][];
  /** Sum of all visits: expected rallies of the set. */
  expectedRallies: number;
}

const emptyVisits = (): number[][][] => Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => [0, 0]));

/**
 * Forward pass over the same model as setWinProb: the probability of being in each score and
 * state is spread rally by rally, and the visits of each (rotation A, rotation B, who serves)
 * are added up. Given a start, only 12 states can be visited: both teams rotate only when they
 * win a side-out, so the rotations move together, one side-out after the other.
 */
export function simulateSet(
  A: EngineTeam,
  B: EngineTeam,
  ra0: number,
  rb0: number,
  aServesFirst: boolean,
  m: number,
  target = 25,
): SetSimulation {
  const visits = emptyVisits();
  let winProbA = 0;
  const size = SET_POINT_CAP + 2;
  // mass[a][b] = 72 values: index = (ra * 6 + rb) * 2 + (aServes ? 1 : 0)
  const mass: Array<Array<Float64Array | undefined>> = Array.from({ length: size }, () => new Array(size).fill(undefined));
  const slot = (a: number, b: number): Float64Array => (mass[a][b] ??= new Float64Array(72));
  slot(0, 0)[(ra0 * 6 + rb0) * 2 + (aServesFirst ? 1 : 0)] = 1;
  for (let total = 0; total <= SET_POINT_CAP + 1; total += 1) {
    for (let a = 0; a <= total; a += 1) {
      const b = total - a;
      const cell = mass[a]?.[b];
      if (!cell) continue;
      const aWon = a >= target && a - b >= 2;
      const bWon = b >= target && b - a >= 2;
      for (let index = 0; index < 72; index += 1) {
        const value = cell[index];
        if (value === 0) continue;
        if (aWon) { winProbA += value; continue; }
        if (bWon) continue;
        if (total > SET_POINT_CAP) { winProbA += value * 0.5; continue; }
        const aS = index % 2 === 1;
        const pair = Math.floor(index / 2);
        const ra = Math.floor(pair / 6);
        const rb = pair % 6;
        visits[ra][rb][aS ? 1 : 0] += value;
        const p = pRally(A, B, ra, rb, aS, m);
        const aNext = aS ? ra : nextRotation(ra as RotationIndex);
        const bNext = aS ? nextRotation(rb as RotationIndex) : rb;
        slot(a + 1, b)[(aNext * 6 + rb) * 2 + 1] += value * p;
        slot(a, b + 1)[(ra * 6 + bNext) * 2 + 0] += value * (1 - p);
      }
    }
  }
  let expectedRallies = 0;
  for (const byA of visits) for (const byB of byA) expectedRallies += byB[0] + byB[1];
  return { winProbA, visits, expectedRallies };
}
