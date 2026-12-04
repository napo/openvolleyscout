import { describe, expect, it } from 'vitest';
import type { MatchProject } from '@src/domain/match/types';
import { buildReferto, scouted, withReferto } from './referto-from-dvw.test-utils';
import { reconcileWithReferto } from './referto-reconciliation';

const statusOf = (project: MatchProject) => reconcileWithReferto(project)?.sets.map((set) => set.status);

describe('scouting against the scoresheet', () => {
  it('agrees when the scoresheet is the same match, whichever team the scoresheet calls its own', () => {
    for (const own of ['home', 'away'] as const) {
      const result = reconcileWithReferto(withReferto(buildReferto(own)));
      expect(result?.consistent, `own=${own}`).toBe(true);
      expect(result?.sets.every((set) => set.official.home === set.scouted.home && set.official.away === set.scouted.away)).toBe(true);
    }
  });

  it('finds a rally the scouting lost', () => {
    // the scoresheet has one more rally in set 1 than the scouting
    const data = buildReferto('home', (number, winners) => (number === 1 ? [...winners.slice(0, 9), winners[9], ...winners.slice(9)] : winners));
    const result = reconcileWithReferto(withReferto(data));
    expect(result?.sets[0].status).toBe('missing-in-scouting');
    expect(result?.sets[0].firstDifference?.rally).toBeGreaterThan(0);
    expect(result?.consistent).toBe(false);
    expect(result?.sets.slice(1).every((set) => set.status === 'consistent')).toBe(true);
  });

  it('finds a rally the scouting added', () => {
    const data = buildReferto('home', (number, winners) => (number === 2 ? [...winners.slice(0, 5), ...winners.slice(6)] : winners));
    const result = reconcileWithReferto(withReferto(data));
    expect(result?.sets[1].status).toBe('extra-in-scouting');
    expect(result?.sets[0].status).toBe('consistent');
  });

  it('finds a point given to the other team, with the score before it', () => {
    const data = buildReferto('home', (number, winners) => (number === 1
      ? winners.map((winner, index) => (index === 7 ? (winner === 'home' ? 'away' : 'home') : winner)) : winners));
    const set = reconcileWithReferto(withReferto(data))?.sets[0];
    expect(set?.status).toBe('different-winner');
    expect(set?.firstDifference).toMatchObject({ rally: 8 });
    expect((set?.firstDifference?.scoreBefore.home ?? 0) + (set?.firstDifference?.scoreBefore.away ?? 0)).toBe(7);
  });

  it('says nothing when there is no scoresheet', () => {
    expect(reconcileWithReferto(scouted)).toBeNull();
    expect(statusOf({ ...scouted })).toBeUndefined();
  });
});
