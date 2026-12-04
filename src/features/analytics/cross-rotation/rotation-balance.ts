// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CrossRotationMatrix, RotationNumber } from '@src/features/scouting/model/match-stats';

/** Fewest rallies for a rotation or a crossing to count as solid, and to be named best or worst. */
export const MIN_ROTATION_SAMPLE = 4;

export interface RotationBalance {
  rotation: RotationNumber;
  rallies: number;
  won: number;
  /** Rallies won minus rallies lost while the team was in this rotation (serving and receiving). */
  balance: number;
}

const ROTATIONS: readonly RotationNumber[] = [1, 2, 3, 4, 5, 6];

/**
 * Balance of each rotation of a team: its rallies serving (`serving` is the matrix where the team serves,
 * by row) plus its rallies receiving (`receiving` is the matrix where the other team serves, by column).
 */
export function rotationBalances(serving: CrossRotationMatrix, receiving: CrossRotationMatrix): RotationBalance[] {
  return ROTATIONS.map((rotation) => {
    const served = serving.rowTotals[rotation];
    const received = receiving.columnTotals[rotation];
    const rallies = served.attempts + received.attempts;
    const won = served.breakPointWins + received.sideOutWins;
    return { rotation, rallies, won, balance: 2 * won - rallies };
  });
}

/** Best and worst rotation among those with enough rallies; the worst is null when it is the best or there is only one. */
export function bestAndWorst(balances: readonly RotationBalance[]): { best: RotationBalance | null; worst: RotationBalance | null } {
  const eligible = balances.filter((entry) => entry.rallies >= MIN_ROTATION_SAMPLE);
  if (eligible.length === 0) return { best: null, worst: null };
  const best = eligible.reduce((a, b) => (b.balance > a.balance ? b : a));
  const worst = eligible.reduce((a, b) => (b.balance < a.balance ? b : a));
  return { best, worst: worst.rotation === best.rotation ? null : worst };
}
