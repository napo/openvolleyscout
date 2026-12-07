// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ROTATION_INDEXES, setterPositionOfRotation, type CourtPos } from '../types';
import { buildLineupSheetData, renderLineupSheetSvg, type LineupSheetLabels } from './lineup-svg';
import { fixtureLineup, fixtureParams, fixtureRallies, fixturePlayers, fixtureRallyLineup, fixtureTeam } from './svg-fixtures';
import { buildTeamProfile } from '../profile';
import { EM_DASH, NASTY, all, numberAttr, parseSvg } from './svg-test-utils';

const labels: LineupSheetLabels = {
  title: 'Lineup to write down - start in P1',
  subtitle: 'Home',
  net: 'Net',
  positions: { 1: 'I', 2: 'II', 3: 'III', 4: 'IV', 5: 'V', 6: 'VI' },
  roles: { setter: 'S', outside: 'OH', opposite: 'OPP', middle: 'MB', libero: 'L' },
  liberos: 'Libero',
  frequency: 'Seen in 100,0% of the rallies',
  unknown: 'not known',
};

const names = { S: 'Anna Rossi', OH1: 'Bianchi', MB2: 'Verdi', OPP: 'Neri', OH2: 'Gallo', MB1: 'Gialli', L: 'Libera' };

describe('buildLineupSheetData', () => {
  it('gives the six of the lineup card for every rotation: the libero never among them', () => {
    const team = fixtureTeam({ prefix: 'a', names });
    for (const rotation of ROTATION_INDEXES) {
      // The profile really holds the libero in the back row of the usual lineup.
      expect(team.rotations[rotation].usualLineupReceiving?.slots).toEqual(fixtureRallyLineup('a', rotation, false, true));
      expect(team.rotations[rotation].usualLineupReceiving?.slots).toContain('aL');
      const data = buildLineupSheetData(team, rotation);
      expect(data.rotation).toBe(rotation);
      expect(data.setterPosition).toBe(setterPositionOfRotation(rotation));
      expect(data.rows.map((row) => row.courtPosition)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(data.rows.map((row) => row.playerKey)).toEqual(fixtureLineup('a', rotation));
      expect(data.rows.every((row) => row.role !== 'libero')).toBe(true);
      expect(data.rows.find((row) => row.courtPosition === data.setterPosition)?.role).toBe('setter');
      expect(data.liberos).toEqual([{ playerKey: 'aL', jersey: '6', name: 'Libera' }]);
      expect(data.frequency).toBe(team.rotations[rotation].usualLineup!.frequency);
      expect(data.rallies).toBe(team.rotations[rotation].usualLineup!.rallies);
    }
  });

  it('reads a player from the other rotations only where the libero always plays', () => {
    const team = fixtureTeam({ prefix: 'a', names });
    // Rotation 0: middles in positions 3 (front) and 6 (back). The back one never serves: always the libero there.
    const first = buildLineupSheetData(team, 0);
    expect(first.rows.filter((row) => row.fromOtherRotations).map((row) => row.courtPosition)).toEqual([6]);
    expect(first.rows[5]).toMatchObject({ playerKey: 'aMB1', jersey: '5', name: 'Gialli', role: 'middle' });
    // Rotation 5: the back-row middle is in position 1 and serves, so the serving lineup has him.
    const serving = buildLineupSheetData(team, 5);
    expect(serving.rows[0].playerKey).toBe('aMB1');
    expect(serving.rows.some((row) => row.fromOtherRotations)).toBe(false);
  });

  it('is the usual lineup itself for a team with no libero', () => {
    const team = fixtureTeam({ prefix: 'a', withLibero: false });
    for (const rotation of ROTATION_INDEXES) {
      const data = buildLineupSheetData(team, rotation);
      expect(data.rows.map((row) => row.playerKey)).toEqual(team.rotations[rotation].usualLineup!.slots);
      expect(data.rows.some((row) => row.fromOtherRotations)).toBe(false);
      expect(data.liberos).toEqual([]);
      expect(data.rows.every((row) => row.name === '')).toBe(true);
    }
  });

  it('never writes the same player twice and leaves a position empty when nobody is known for it', () => {
    // Only rotation 0 is recorded, and only while receiving: the libero holds position 6 and nobody else is ever seen there.
    const spec = { prefix: 'a', names };
    const rallies = fixtureRallies(spec).filter((rally) => rally.rotation === 0 && !rally.serving);
    const team = buildTeamProfile(rallies, fixturePlayers(spec), fixtureParams());
    const data = buildLineupSheetData(team, 0);
    expect(data.rows.map((row) => row.playerKey)).toEqual(['aS', 'aOH1', 'aMB2', 'aOPP', 'aOH2', null]);
    expect(data.rows[5]).toMatchObject({ playerKey: null, jersey: '', name: '', role: null, fromOtherRotations: false });
    const keys = data.rows.map((row) => row.playerKey).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
    // A rotation that was never played: each player is where the rotation order puts him (three
    // side-outs later the player of position 4 is in 1, and so on); the place the libero held stays empty.
    const empty = buildLineupSheetData(team, 3);
    expect(empty.rows.map((row) => row.playerKey)).toEqual(['aOPP', 'aOH2', null, 'aS', 'aOH1', 'aMB2']);
    expect(empty.rows.map((row) => row.playerKey)).toEqual(fixtureLineup('a', 3).map((key) => (key === 'aMB1' ? null : key)));
    // One side-out later (not a half turn): the player of position 2 is in 1, the setter in 6.
    const next = buildLineupSheetData(team, 1);
    expect(next.rows.map((row) => row.playerKey)).toEqual(['aOH1', 'aMB2', 'aOPP', 'aOH2', null, 'aS']);
    expect(buildLineupSheetData(team, 5).rows.map((row) => row.playerKey)).toEqual([null, 'aS', 'aOH1', 'aMB2', 'aOPP', 'aOH2']);
    expect(empty.frequency).toBeNull();
    expect(empty.rallies).toBe(0);
    expect(empty.rows.filter((row) => row.playerKey !== null).every((row) => row.fromOtherRotations)).toBe(true);
  });

  it('gives six empty rows for a team that is not recorded by player', () => {
    const team = fixtureTeam({ prefix: 'a', byPlayer: false });
    const data = buildLineupSheetData(team, 2);
    expect(data.rows).toHaveLength(6);
    expect(data.rows.every((row) => row.playerKey === null)).toBe(true);
    expect(data.liberos).toEqual([]);
    expect(data.frequency).toBeNull();
  });

  it('lists the liberos of the roster when none is in the lineups', () => {
    const spec = { prefix: 'a' };
    const players = fixturePlayers(spec);
    const rallies = fixtureRallies({ ...spec, withLibero: false });
    const team = buildTeamProfile(rallies, players, fixtureParams());
    expect(buildLineupSheetData(team, 0).liberos.map((libero) => libero.playerKey)).toEqual(['aL']);
  });
});

describe('renderLineupSheetSvg', () => {
  const team = fixtureTeam({ prefix: 'a', names });

  it('is well-formed XML with the six positions: front row on top (4, 3, 2), back row below (5, 6, 1)', () => {
    const data = buildLineupSheetData(team, 0);
    const svg = renderLineupSheetSvg({ data, labels });
    const document = parseSvg(svg);
    expect(document.documentElement.getAttribute('data-matchup-lineup')).toBe('true');
    expect(document.documentElement.getAttribute('data-rotation')).toBe('0');
    const cells = all(document, 'g[data-lineup-position]');
    expect(cells.map((cell) => numberAttr(cell, 'data-lineup-position'))).toEqual([4, 3, 2, 5, 6, 1]);
    const boxOf = (position: CourtPos) => document.querySelector(`g[data-lineup-position="${position}"] rect`)!;
    expect(numberAttr(boxOf(4), 'x')).toBeLessThan(numberAttr(boxOf(3), 'x'));
    expect(numberAttr(boxOf(3), 'x')).toBeLessThan(numberAttr(boxOf(2), 'x'));
    expect(numberAttr(boxOf(4), 'y')).toBeLessThan(numberAttr(boxOf(5), 'y'));
    expect(numberAttr(boxOf(5), 'x')).toBe(numberAttr(boxOf(4), 'x'));
    expect(numberAttr(boxOf(1), 'x')).toBe(numberAttr(boxOf(2), 'x'));
    // The net is above the front row.
    expect(numberAttr(document.querySelector('line[data-net]')!, 'y1')).toBeLessThan(numberAttr(boxOf(4), 'y'));
    expect(svg).not.toMatch(/\sid="/);
    expect(svg).not.toContain('<defs');
    expect(svg).not.toContain(EM_DASH);
  });

  it('writes jersey, name, role and position of every player, and marks the setter', () => {
    for (const rotation of ROTATION_INDEXES) {
      const data = buildLineupSheetData(team, rotation);
      const document = parseSvg(renderLineupSheetSvg({ data, labels }));
      for (const row of data.rows) {
        const cell = document.querySelector(`g[data-lineup-position="${row.courtPosition}"]`)!;
        expect(cell.getAttribute('data-player-key')).toBe(row.playerKey);
        expect(cell.querySelector('[data-jersey]')?.textContent).toBe(row.jersey);
        expect(cell.querySelector('[data-player-name]')?.textContent).toBe(row.name);
        expect(cell.querySelector('[data-role-label]')?.textContent).toBe(labels.roles![row.role!]);
        expect(cell.querySelector('[data-position-label]')?.textContent).toBe(labels.positions![row.courtPosition]);
        expect(cell.getAttribute('data-setter')).toBe(row.courtPosition === data.setterPosition ? 'true' : null);
        expect(cell.getAttribute('data-from-other-rotations')).toBe(row.fromOtherRotations ? 'true' : null);
      }
      expect(all(document, 'g[data-setter="true"]')).toHaveLength(1);
    }
  });

  it('writes the liberos, the frequency sentence and the titles', () => {
    const document = parseSvg(renderLineupSheetSvg({ data: buildLineupSheetData(team, 1), labels }));
    expect(document.querySelector('[data-lineup-title]')?.textContent).toBe(labels.title);
    expect(document.querySelector('[data-liberos-heading]')?.textContent).toBe('Libero');
    expect(document.querySelector('[data-liberos]')?.textContent).toBe('6 Libera');
    expect(document.querySelector('[data-lineup-frequency]')?.textContent).toBe(labels.frequency);
    const texts = all(document, 'text').map((text) => text.textContent);
    expect(texts).toContain('Home');
    expect(texts).toContain('Net');
  });

  it('uses plain position numbers by default and leaves out what is not given', () => {
    const data = buildLineupSheetData(fixtureTeam({ prefix: 'a', withLibero: false }), 0);
    const document = parseSvg(renderLineupSheetSvg({ data, labels: { title: 'T' } }));
    expect(all(document, '[data-position-label]').map((label) => label.textContent)).toEqual(['4', '3', '2', '5', '6', '1']);
    expect(all(document, '[data-role-label], [data-liberos], [data-liberos-heading], [data-lineup-frequency], [data-player-name]')).toHaveLength(0);
    expect(all(document, '[data-jersey]')).toHaveLength(6);
  });

  it('writes the "unknown" label in the positions with no player', () => {
    const data = buildLineupSheetData(fixtureTeam({ prefix: 'a', byPlayer: false }), 0);
    const document = parseSvg(renderLineupSheetSvg({ data, labels }));
    expect(all(document, '[data-unknown]').map((text) => text.textContent)).toEqual(Array(6).fill('not known'));
    expect(all(document, '[data-jersey]')).toHaveLength(0);
    expect(all(document, 'g[data-lineup-position]').every((cell) => cell.getAttribute('data-player-key') === '')).toBe(true);
  });

  it('escapes every text and the player keys', () => {
    const data = buildLineupSheetData(team, 0);
    data.rows[0] = { ...data.rows[0], playerKey: 'k"<&>', jersey: '<9>', name: 'O\'Neil & "Co"' };
    data.liberos = [{ playerKey: 'l', jersey: '6', name: '<Lib & Co>' }];
    const svg = renderLineupSheetSvg({ data, labels: { ...labels, title: NASTY, subtitle: '<sub>', frequency: 'a < b & c', description: NASTY } });
    const document = parseSvg(svg);
    expect(svg).not.toContain('<b>');
    expect(svg).not.toContain('<sub>');
    expect(document.querySelector('title')?.textContent).toBe(NASTY);
    expect(document.querySelector('[data-lineup-title]')?.textContent).toBe(NASTY);
    const cell = document.querySelector('g[data-lineup-position="1"]')!;
    expect(cell.getAttribute('data-player-key')).toBe('k"<&>');
    expect(cell.querySelector('[data-jersey]')?.textContent).toBe('<9>');
    expect(cell.querySelector('[data-player-name]')?.textContent).toBe('O\'Neil & "Co"');
    expect(document.querySelector('[data-liberos]')?.textContent).toBe('6 <Lib & Co>');
    expect(document.querySelector('[data-lineup-frequency]')?.textContent).toBe('a < b & c');
  });

  it('cuts a name that does not fit its cell', () => {
    const data = buildLineupSheetData(team, 0);
    data.rows[2] = { ...data.rows[2], name: 'Maria Antonietta De Angelis Montefiori' };
    const document = parseSvg(renderLineupSheetSvg({ data, labels }));
    const name = document.querySelector('g[data-lineup-position="3"] [data-player-name]')!.textContent!;
    expect(name.endsWith('…')).toBe(true);
    expect(name.length).toBeLessThan(24);
    expect('Maria Antonietta De Angelis Montefiori'.startsWith(name.slice(0, -1).trimEnd())).toBe(true);
  });
});
