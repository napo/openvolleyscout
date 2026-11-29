// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Reads everything cloud sync copies from the local database, in one
 * transaction. Kept free of the app's stores and screens so the sync worker
 * can import it too.
 */

import { matchProjectDb } from '@src/infrastructure/db/match-project-db';
import { loadStoredProject } from '@src/infrastructure/storage/match-project-storage';
import type { DeletionMap, CloudSnapshot } from './merge';

export const SYNC_TABLES = () => [
  matchProjectDb.matchProjects,
  matchProjectDb.matchSummaries,
  matchProjectDb.archivedTeams,
  matchProjectDb.archivedRosters,
  matchProjectDb.archivedCompetitions,
  matchProjectDb.opponentReports,
  matchProjectDb.systemBlocks,
  matchProjectDb.appAssets,
  matchProjectDb.syncDeletions,
];

/**
 * Lets the screen handle a tap between two pieces of work. Not while the page
 * is hidden: timers are slowed down there and the round must end before the
 * page is closed.
 */
export function pauseForScreen(): Promise<void> {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return Promise.resolve();
  return new Promise((resolve) => { setTimeout(resolve, 0); });
}

/**
 * `pause` runs between matches while they are prepared, after the database
 * transaction ended: on the main thread it lets the screen answer taps.
 */
export async function readLocalSnapshot(pause?: () => Promise<void>): Promise<CloudSnapshot> {
  const [rawMatches, teams, rosters, competitions, opponentReports, systems, appAssets, deletionRows] = await matchProjectDb.transaction('r', SYNC_TABLES(), () => Promise.all([
    matchProjectDb.matchProjects.toArray(),
    matchProjectDb.archivedTeams.toArray(),
    matchProjectDb.archivedRosters.toArray(),
    matchProjectDb.archivedCompetitions.toArray(),
    matchProjectDb.opponentReports.toArray(),
    matchProjectDb.systemBlocks.toArray(),
    matchProjectDb.appAssets.toArray(),
    matchProjectDb.syncDeletions.toArray(),
  ]));
  const deletions: DeletionMap = {};
  for (const row of deletionRows) deletions[row.key] = row.deletedAt;
  const matches = [];
  for (const match of rawMatches) {
    if (pause) await pause();
    matches.push(loadStoredProject(match));
  }
  return {
    matches,
    teams,
    rosters,
    competitions,
    opponentReports,
    receptionSystems: systems.filter((row) => row.kind === 'receptionSystems').map((row) => row.block),
    defenseSystems: systems.filter((row) => row.kind === 'defenseSystems').map((row) => row.block),
    appAssets,
    deletions,
  };
}
