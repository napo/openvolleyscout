import { describe, expect, it } from 'vitest';
import type { BallTouch } from '@src/domain/touch/types';
import { buildMatchStats } from '@src/features/scouting/model/match-stats';
import { buildReferto, scouted, withReferto } from './referto-from-dvw.test-utils';
import { classifyPointEnding, POINT_ENDINGS, summarizePointEndings } from './referto-point-endings';

const touch = (sequenceNumber: number, teamSide: 'home' | 'away', skill: BallTouch['skill'], evaluation?: BallTouch['evaluation']): BallTouch => ({
  id: `t${sequenceNumber}`, setNumber: 1, rallyNumber: 1, sequenceNumber, teamSide, skill, evaluation, createdAt: sequenceNumber,
});

describe('how a point ended', () => {
  it('reads the last touch of the rally', () => {
    expect(classifyPointEnding([touch(1, 'home', 'serve', '#')], 'home')).toBe('ace');
    expect(classifyPointEnding([touch(1, 'home', 'serve', '+'), touch(2, 'away', 'receive', '-'), touch(3, 'away', 'attack', '/'), touch(4, 'home', 'block', '#')], 'home')).toBe('block');
    expect(classifyPointEnding([touch(1, 'away', 'serve', '+'), touch(2, 'home', 'receive', '+'), touch(3, 'home', 'attack', '#')], 'home')).toBe('attack');
    expect(classifyPointEnding([touch(1, 'home', 'serve', '=')], 'away')).toBe('serve_error');
    expect(classifyPointEnding([touch(1, 'away', 'serve', '+'), touch(2, 'home', 'receive', '=')], 'away')).toBe('receive_error');
    expect(classifyPointEnding([touch(1, 'away', 'serve', '+'), touch(2, 'home', 'receive', '+'), touch(3, 'home', 'attack', '=')], 'away')).toBe('attack_error');
    expect(classifyPointEnding([], 'home')).toBe('unknown');
  });
});

describe('how points end, by rotation and phase', () => {
  const stats = buildMatchStats({ homeTeam: scouted.homeTeam, awayTeam: scouted.awayTeam, eventLog: scouted.events, completedSets: scouted.scoutingSession?.completedSets });
  const total = (counts: Record<string, number>) => Object.values(counts).reduce((sum, value) => sum + value, 0);

  it('counts every rally of the aligned sets once, whichever team the scoresheet calls its own', () => {
    for (const own of ['home', 'away'] as const) {
      const summary = summarizePointEndings([withReferto(buildReferto(own))], () => 'home');
      expect(summary?.skippedSets, `own=${own}`).toEqual([]);
      const counted = (summary?.rows ?? []).reduce((sum, row) => sum + total(row.won) + total(row.lost), 0);
      expect(counted + (summary?.withoutRotation ?? 0)).toBe(stats.rallyStats.length);
      expect(summary?.rows.every((row) => POINT_ENDINGS.every((ending) => row.won[ending] >= 0 && row.lost[ending] >= 0))).toBe(true);
    }
  });

  it('puts the rallies in the same rotation as the scouting does (two independent ways of telling it)', () => {
    const summary = summarizePointEndings([withReferto(buildReferto('home'))], () => 'home');
    const official = new Map<number, number>();
    for (const row of summary?.rows ?? []) official.set(row.rotation, (official.get(row.rotation) ?? 0) + total(row.won) + total(row.lost));
    const own = new Map<number, number>();
    for (const rally of stats.rallyStats) {
      const rotation = rally.rotations?.home;
      if (rotation) own.set(rotation, (own.get(rotation) ?? 0) + 1);
    }
    expect(summary?.withoutRotation).toBe(0);
    expect([...official.entries()].sort()).toEqual([...own.entries()].sort());
  });

  it('winning attacks add up: by zone, by combination and by number of attacks', () => {
    const summary = summarizePointEndings([withReferto(buildReferto('home'))], () => 'home');
    const kills = (summary?.rows ?? []).reduce((sum, row) => sum + row.won.attack, 0);
    expect(summary?.attackKills.total).toBe(kills);
    expect(kills).toBeGreaterThan(0);
    expect(total(summary?.attackKills.byZone ?? {})).toBeLessThanOrEqual(kills);
    expect(summary?.attacksToScore.rallies).toBe(kills);
    expect(total(summary?.attacksToScore.distribution ?? {})).toBe(kills);
  });

  it('leaves out a set that does not line up with the scoresheet, and says which', () => {
    const data = buildReferto('home', (number, winners) => (number === 2 ? [...winners.slice(0, 5), ...winners.slice(6)] : winners));
    const summary = summarizePointEndings([withReferto(data)], () => 'home');
    expect(summary?.skippedSets).toEqual([{ matchId: scouted.metadata.id, setNumber: 2, reason: 'not-aligned' }]);
    expect(summary?.usedSets).toBe(2);
  });

  it('is null without a scoresheet', () => {
    expect(summarizePointEndings([scouted], () => 'home')).toBeNull();
  });
});
