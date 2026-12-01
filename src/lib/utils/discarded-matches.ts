// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Matches thrown away on purpose from the scouting screen ("Delete this match and start again").
 * Saves that were already on their way (the video position, the automatic save of the scouting)
 * would otherwise write the match back and open it again; they check this list first.
 */
const discarded = new Set<string>();

export function discardMatch(matchId: string): void {
  discarded.add(matchId);
}

export function isMatchDiscarded(matchId: string): boolean {
  return discarded.has(matchId);
}
