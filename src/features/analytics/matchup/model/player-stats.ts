// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The athletes of a team as the coach chooses them: servers and attackers listed by efficiency,
// the most efficient first, so that the first one is the suggested one. Read from the profile
// only; nothing is invented (an athlete without data is listed last, with no efficiency).
//
// Pure module: no React, no browser APIs. Text is never written here.

import { bestServerOf } from './constraints';
import type { TeamProfile } from './profile';

export interface PlayerEfficiency {
  playerKey: string;
  /** Serves or attacks counted. */
  n: number;
  /** Ratio as in the profile (weighted by the touches over the rotations); null with no usable data. */
  efficiency: number | null;
}

/** Fewer attacks than this are too few to put an attacker first. */
export const MIN_ATTACKS_FOR_DEFAULT = 5;

const EPSILON = 1e-9;

function sortByEfficiency(entries: PlayerEfficiency[], key: (entry: PlayerEfficiency) => string): PlayerEfficiency[] {
  return entries.sort((a, b) => {
    if (a.efficiency === null || b.efficiency === null) {
      if (a.efficiency === b.efficiency) return b.n - a.n || key(a).localeCompare(key(b));
      return a.efficiency === null ? 1 : -1;
    }
    const difference = b.efficiency - a.efficiency;
    if (Math.abs(difference) > EPSILON) return difference;
    return b.n - a.n || key(a).localeCompare(key(b));
  });
}

/** The athletes who serve in at least one rotation, most efficient first. */
export function serverStatsOf(profile: TeamProfile): PlayerEfficiency[] {
  const byPlayer = new Map<string, { n: number; weighted: number; counted: number }>();
  for (const rotation of profile.rotations) {
    const server = rotation.server;
    if (!server) continue;
    const entry = byPlayer.get(server.playerKey) ?? { n: 0, weighted: 0, counted: 0 };
    entry.n += server.serves;
    if (server.efficiency !== null && server.serves > 0) {
      entry.weighted += server.efficiency * server.serves;
      entry.counted += server.serves;
    }
    byPlayer.set(server.playerKey, entry);
  }
  const entries = [...byPlayer].map(([playerKey, entry]): PlayerEfficiency => ({
    playerKey, n: entry.n, efficiency: entry.counted > 0 ? entry.weighted / entry.counted : null,
  }));
  return sortByEfficiency(entries, (entry) => entry.playerKey);
}

/** The athlete suggested as my server: the best one of the profile (bestServerOf), else the first of the list. */
export function defaultServerKey(profile: TeamProfile): string | null {
  return bestServerOf(profile)?.playerKey ?? serverStatsOf(profile)[0]?.playerKey ?? null;
}

/** The athletes with attacks recorded in any rotation, most efficient first. */
export function attackerStatsOf(profile: TeamProfile): PlayerEfficiency[] {
  const byPlayer = new Map<string, { n: number; weighted: number; counted: number }>();
  for (const rotation of profile.rotations) {
    for (const attacker of rotation.attackers) {
      const entry = byPlayer.get(attacker.playerKey) ?? { n: 0, weighted: 0, counted: 0 };
      entry.n += attacker.attacks;
      if (attacker.efficiency !== null && attacker.attacks > 0) {
        entry.weighted += attacker.efficiency * attacker.attacks;
        entry.counted += attacker.attacks;
      }
      byPlayer.set(attacker.playerKey, entry);
    }
  }
  const entries = [...byPlayer].map(([playerKey, entry]): PlayerEfficiency => ({
    playerKey, n: entry.n, efficiency: entry.counted > 0 ? entry.weighted / entry.counted : null,
  }));
  return sortByEfficiency(entries, (entry) => entry.playerKey);
}

/** The attacker suggested first: the most efficient one with enough attacks, else the first of the list. */
export function defaultAttackerKey(profile: TeamProfile, minAttacks: number = MIN_ATTACKS_FOR_DEFAULT): string | null {
  const list = attackerStatsOf(profile);
  return (list.find((entry) => entry.efficiency !== null && entry.n >= minAttacks) ?? list[0])?.playerKey ?? null;
}
