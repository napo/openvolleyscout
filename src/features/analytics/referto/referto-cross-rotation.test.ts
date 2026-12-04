import { describe, expect, it } from 'vitest';
import { buildCrossRotationStatsFromRallies, buildMatchStats } from '@src/features/scouting/model/match-stats';
import { buildReferto, scouted, withReferto } from './referto-from-dvw.test-utils';
import { refertoCrossRotationRallies } from './referto-cross-rotation';

describe('cross-rotation table from the scoresheet', () => {
  const stats = buildMatchStats({ homeTeam: scouted.homeTeam, awayTeam: scouted.awayTeam, eventLog: scouted.events, completedSets: scouted.scoutingSession?.completedSets });

  it('counts the same rallies and break points as the scouting does, whichever team the scoresheet calls its own', () => {
    const fromScouting = buildCrossRotationStatsFromRallies(stats.rallyStats);
    for (const own of ['home', 'away'] as const) {
      const rallies = refertoCrossRotationRallies(withReferto(buildReferto(own)));
      expect(rallies, `own=${own}`).not.toBeNull();
      const fromReferto = buildCrossRotationStatsFromRallies(rallies ?? []);
      for (const side of ['home', 'away'] as const) {
        for (const row of [1, 2, 3, 4, 5, 6] as const) {
          for (const column of [1, 2, 3, 4, 5, 6] as const) {
            const left = fromScouting.bySide[side].cells[row][column];
            const right = fromReferto.bySide[side].cells[row][column];
            expect([right.attempts, right.breakPointWins, right.sideOutWins], `${side} ${row}-${column}`).toEqual([left.attempts, left.breakPointWins, left.sideOutWins]);
          }
        }
      }
    }
  });

  it('is null without a scoresheet', () => {
    expect(refertoCrossRotationRallies(scouted)).toBeNull();
  });
});
