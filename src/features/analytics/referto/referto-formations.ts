// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchProject } from '@src/domain/match/types';
import { courtsOnField, doubleChangeStretches, formations, type CourtGroup, type DoubleChangeStretch, type FormationGroup } from '@src/vendor/referto/court-stats.js';
import { setStates, type RefertoRallyState } from '@src/vendor/referto/rally-state.js';
import { refertoForTeam } from './referto-analysis';

export interface RefertoFormations {
  /** Nominal formations (libero left out) of our team, most played first. */
  formations: FormationGroup[];
  /** Who was physically on court (libero included) with the server, most played first. */
  courts: CourtGroup[];
  /** Stretches played with a player entered in a double change, both teams. */
  doubleChanges: DoubleChangeStretch[];
  rallies: number;
}

/** Formations and double changes of one match seen from `side`; null without a usable scoresheet. */
export function refertoFormations(project: MatchProject, side: TeamSide): RefertoFormations | null {
  const found = refertoForTeam(project, side);
  if (!found || found.issues.some((issue) => issue.code === 'team-not-recognized')) return null;
  const states: RefertoRallyState[] = found.referto.sets.flatMap((_, index) => setStates(found.referto, index).states);
  return {
    formations: formations(states, 'own'),
    courts: courtsOnField(states, 'own'),
    doubleChanges: doubleChangeStretches(states),
    rallies: states.length,
  };
}
