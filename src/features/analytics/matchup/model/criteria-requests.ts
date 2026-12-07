// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The requests behind the criteria of "How to choose the starting lineup": the default request
// a criterion starts with when the coach ticks it, and the lists of athletes the coach picks from
// (most efficient first). Pure module: no React, no browser APIs. Text is never written here.

import type { Constraint, ConstraintPriority } from './constraints';
import { attackerStatsOf, defaultAttackerKey, defaultServerKey, serverStatsOf } from './player-stats';
import type { PlayerEfficiency } from './player-stats';
import type { TeamProfile } from './profile';
import type { MatchupPlayer, RoleGroup } from './types';
import type { StartCriterionId } from './start-criteria';

export const DEFAULT_REQUEST_PRIORITY: ConstraintPriority = 2;

/** A free id for a new request ("request-N"). */
export function nextConstraintId(constraints: readonly Constraint[]): string {
  let index = constraints.length + 1;
  while (constraints.some((constraint) => constraint.id === `request-${index}`)) index += 1;
  return `request-${index}`;
}

const ROLE_ORDER: Record<RoleGroup, number> = { middle: 0, opposite: 1, outside: 2, setter: 3, libero: 4 };

const byJersey = (a: MatchupPlayer, b: MatchupPlayer): number =>
  (Number(a.jersey) || 0) - (Number(b.jersey) || 0) || a.jersey.localeCompare(b.jersey) || a.key.localeCompare(b.key);

/** The athletes who are in a usual lineup of the team: the only ones a pairing can be counted for. */
function lineupKeysOf(profile: TeamProfile): Set<string> {
  const keys = new Set<string>();
  for (const rotation of profile.rotations) {
    for (const key of rotation.usualLineup?.slots ?? []) if (key) keys.add(key);
  }
  return keys;
}

/** The athletes of the team who can face the net (no libero): those in a usual lineup first, middles first, then by jersey. */
export function courtPlayersOf(profile: TeamProfile): MatchupPlayer[] {
  const inLineup = lineupKeysOf(profile);
  const known = inLineup.size > 0;
  return Object.values(profile.players)
    .filter((player) => player.role !== 'libero')
    .sort((a, b) => (known ? Number(inLineup.has(b.key)) - Number(inLineup.has(a.key)) : 0)
      || (a.role ? ROLE_ORDER[a.role] : 5) - (b.role ? ROLE_ORDER[b.role] : 5) || byJersey(a, b));
}

export interface PlayerChoice {
  playerKey: string;
  /** Serves or attacks with the efficiency of the athlete, when the profile holds them. */
  stats: PlayerEfficiency | null;
}

/** The athletes who serve in the team, most efficient first. */
export function serverChoicesOf(profile: TeamProfile): PlayerChoice[] {
  return serverStatsOf(profile).map((stats) => ({ playerKey: stats.playerKey, stats }));
}

/** Attackers by efficiency first (athletes with attacks), then the other athletes of the court. */
export function attackerChoicesOf(profile: TeamProfile): PlayerChoice[] {
  const stats = attackerStatsOf(profile).filter((entry) => profile.players[entry.playerKey]?.role !== 'libero');
  const known = new Set(stats.map((entry) => entry.playerKey));
  return [
    ...stats.map((entry) => ({ playerKey: entry.playerKey, stats: entry })),
    ...courtPlayersOf(profile).filter((player) => !known.has(player.key)).map((player) => ({ playerKey: player.key, stats: null })),
  ];
}

/** The athletes of the court with no figures (the blockers: the profile holds no block figures by athlete). */
export function blockerChoicesOf(profile: TeamProfile): PlayerChoice[] {
  return courtPlayersOf(profile).map((player) => ({ playerKey: player.key, stats: null }));
}

/**
 * The request a criterion starts with when it is ticked: the best athlete of the profile is
 * already picked. Null when the criterion has no request, or the data to start one is missing.
 */
export function defaultRequestFor(criterion: StartCriterionId, profiles: { A: TeamProfile; B: TeamProfile }, constraints: readonly Constraint[], minAttacks?: number): Constraint | null {
  const id = nextConstraintId(constraints);
  const priority = DEFAULT_REQUEST_PRIORITY;
  if (criterion === 'server') {
    const myServerKey = defaultServerKey(profiles.A);
    return { id, priority, kind: 'seekServer', against: { weakestN: 2 }, ...(myServerKey ? { myServerKey } : {}) };
  }
  if (criterion === 'opponent') {
    const theirServerKey = defaultServerKey(profiles.B);
    return theirServerKey ? { id, priority, kind: 'avoidServer', theirServerKey, against: { weakestN: 2 } } : null;
  }
  if (criterion === 'pairings') {
    const myPlayerKey = defaultAttackerKey(profiles.A, minAttacks) ?? courtPlayersOf(profiles.A)[0]?.key;
    const theirPlayerKey = blockerChoicesOf(profiles.B)[0]?.playerKey;
    return myPlayerKey && theirPlayerKey ? { id, priority, kind: 'attack', role: 'attacker', myPlayerKey, theirPlayerKey } : null;
  }
  return null;
}
