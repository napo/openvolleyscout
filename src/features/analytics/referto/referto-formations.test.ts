import { describe, expect, it } from 'vitest';
import { buildReferto, scouted, withReferto } from './referto-from-dvw.test-utils';
import { refertoFormations } from './referto-formations';

describe('formations and double changes from the scoresheet', () => {
  it('counts every rally in the formations and the courts', () => {
    const result = refertoFormations(withReferto(buildReferto('home')), 'home');
    expect(result).not.toBeNull();
    const total = (groups: Array<{ rallies: number }>) => groups.reduce((sum, group) => sum + group.rallies, 0);
    expect(total(result!.formations)).toBe(result!.rallies);
    expect(total(result!.courts)).toBe(result!.rallies);
    for (const group of result!.formations) expect(group.won + group.lost).toBe(group.rallies);
  });
  it('is null without a scoresheet', () => {
    expect(refertoFormations(scouted, 'home')).toBeNull();
  });
});
