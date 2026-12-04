// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MatchProject } from '@src/domain/match/types';
import type { RallyStats, RotationNumber } from '@src/features/scouting/model/match-stats';
import { buildTimelines } from './referto-timeline';

const isRotation = (value: number | null): value is RotationNumber => value !== null && value >= 1 && value <= 6;

/**
 * The rallies of a match as the cross-rotation analysis counts them, but with the rotations of the
 * scoresheet (official lineups) instead of the ones the scouting tracked: the same table can then be drawn
 * from either source. The home team of the match is the first side. Null when there is no usable scoresheet.
 */
export function refertoCrossRotationRallies(project: MatchProject): RallyStats[] | null {
  const timelines = project.referto ? buildTimelines(project, 'home') : null;
  if (!timelines) return null;
  const rallies: RallyStats[] = [];
  for (const timeline of timelines) {
    for (const rally of timeline.rallies) {
      if (!isRotation(rally.rotation) || !isRotation(rally.opponentRotation)) continue;
      const servingTeam = rally.servingTeam === 'own' ? 'home' : 'away';
      const winner = rally.winner === 'own' ? 'home' : 'away';
      rallies.push({
        setNumber: timeline.setNumber,
        rallyNumber: rally.index,
        touches: [],
        dataVolleyCode: '',
        servingTeam,
        pointWinner: winner,
        // What the scouting says ended it, in the words the cross-rotation analysis uses for its S and R marks.
        terminalReason: rally.ending === 'serve_error' ? 'serve_error' : rally.ending === 'receive_error' ? 'receive_=' : null,
        rotations: { home: rally.rotation, away: rally.opponentRotation },
      });
    }
  }
  return rallies;
}
