// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { BallTouch } from '../../../domain/touch/types';
import { computeZoneAnalysis, type ZoneAnalysisAttack, type ZoneAnalysisGrid } from './zone-analysis';
import { buildZoneAnalysisCourtSvg, type ZoneCourtSvgOptions } from './zone-analysis-svg';

let n = 0;
const attack = (playerId: string, zone: '4' | '2'): ZoneAnalysisAttack => ({
  touch: { id: `t${++n}`, playerId, skill: 'attack', evaluation: '#', teamSide: 'home' } as unknown as BallTouch,
  setNumber: 1, rallyNumber: n, teamSide: 'home', rotation: 1, phase: 'reception', realZone: zone, servedZone: zone, rallyWon: true,
});
// Zone 4: five attackers with 5, 4, 3, 2 and 1 attacks; zone 2: one attacker.
const attacks = [...['a', 'b', 'c', 'd', 'e'].flatMap((player, index) => Array.from({ length: 5 - index }, () => attack(player, '4'))), attack('a', '2')];
const draw = (grid: ZoneAnalysisGrid, options: Partial<ZoneCourtSvgOptions> = {}) => buildZoneAnalysisCourtSvg(computeZoneAnalysis(attacks, 'classic', grid), {
  title: 'P1', values: ['total', 'totalPct', 'errors', 'killPct'], grid, setterLabel: 'Setter', playerLabel: (id) => `Player ${id}`, ...options,
});
const zone = (svg: string, tag: string) => svg.match(new RegExp(`<g data-zone="${tag}">.*?</g>`))![0];
/** The attacker lines of a zone, with the baseline and the size they are written at. */
const lines = (svg: string, tag: string) => [...zone(svg, tag).matchAll(/y="([\d.]+)" text-anchor="middle" font-size="([\d.]+)"[^>]*>([^<]*)</g)]
  .map((match) => ({ y: Number(match[1]), size: Number(match[2]), text: match[3] }));
/** Baseline of the zone number in the corner of the box. */
const tagBaseline = (svg: string, tag: string) => Number(zone(svg, tag).match(/y="([\d.]+)" text-anchor="end" font-size="8"/)![1]);

describe('zone analysis court drawing', () => {
  it('names three attackers of a zone by default, as the tactical report always printed them', () => {
    expect(lines(draw(6), '4').map((line) => line.text)).toEqual(['Player a 5', 'Player b 4', 'Player c 3']);
    expect(lines(draw(6), '2').map((line) => line.text)).toEqual(['Player a 1']);
    // Nine zones: the boxes are lower and hold two lines; the others are simply left out.
    expect(lines(draw(9), '4').map((line) => line.text)).toEqual(['Player a 5', 'Player b 4']);
    expect(draw(6)).not.toContain('>+');
  });

  it('counts the attackers left out as "+N" when asked to, and keeps the lines above the zone number', () => {
    for (const grid of [6, 9] as const) {
      const svg = draw(grid, { overflowMark: true });
      const drawn = lines(svg, '4');
      expect(drawn.map((line) => line.text), `grid ${grid}`).toEqual(grid === 6 ? ['Player a 5', 'Player b 4', '+3'] : ['Player a 5', '+4']);
      // The last baseline stays above the top of the zone number (8 px letters, about 6 px tall), tails included.
      expect(Math.max(...drawn.map((line) => line.y)), `grid ${grid}`).toBeLessThanOrEqual(tagBaseline(svg, '4') - 6 - 2);
      // A zone with fewer attackers than lines names them all.
      expect(lines(svg, '2').map((line) => line.text)).toEqual(['Player a 1']);
    }
    // In the low boxes of nine zones the lines are a little smaller.
    expect(new Set(lines(draw(9, { overflowMark: true }), '4').map((line) => line.size))).toEqual(new Set([7]));
    expect(new Set(lines(draw(6, { overflowMark: true }), '4').map((line) => line.size))).toEqual(new Set([8]));
  });

  it('holds more attacker lines in a large court: more of them asked for, taller boxes', () => {
    expect(lines(draw(6, { overflowMark: true, maxPlayers: 5 }), '4').map((line) => line.text)).toEqual(['Player a 5', 'Player b 4', 'Player c 3', '+2']);
    expect(lines(draw(6, { overflowMark: true, maxPlayers: 5, boxHeight: 100 }), '4').map((line) => line.text)).toEqual(['Player a 5', 'Player b 4', 'Player c 3', 'Player d 2', 'Player e 1']);
    const nine = draw(9, { overflowMark: true, maxPlayers: 5, boxHeight: 74 });
    expect(lines(nine, '4').map((line) => line.text)).toEqual(['Player a 5', 'Player b 4', '+3']);
    // Taller boxes make a taller court.
    const height = (svg: string) => Number(svg.match(/<svg[^>]* height="([\d.]+)"/)![1]);
    expect(height(nine)).toBe(height(draw(9)) + 3 * 12);
  });

  it('sets a long attacker name smaller, or on two lines, so it stays inside its box', () => {
    const svg = draw(6, { playerLabel: () => '12 GYLLING NIELSEN-BERGSTROM' });
    const drawn = lines(svg, '4');
    // Nothing is written at the normal size: the name would run over the neighbouring box.
    expect(drawn.length).toBeGreaterThan(0);
    for (const line of drawn) expect(line.size).toBeLessThan(8);
    // The count stays with the last word when the name goes on two lines.
    expect(drawn.some((line) => /\s5$|^5$|\b5$/.test(line.text))).toBe(true);
  });
});
