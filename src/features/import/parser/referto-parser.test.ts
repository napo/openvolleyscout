import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseItems } from '@src/vendor/referto/pdf-parser.js';
import { setStates } from '@src/vendor/referto/rally-state.js';
import { replayLiveMatchFromEvents } from '@src/features/scouting/model/replay';
import type { MatchEvent } from '@src/domain/events/types';
import { mapDataVolleyMatchToOvsProject } from '../mapping';
import { parseRefertoMatch } from './referto-parser';

// Text items of the sample scoresheets of analisirefertogara (names are made up, game data are real).
const SAMPLES = [['SNUG', 'referto-snug-items.json'], ['NEWBIT', 'referto-newbit-items.json']] as const;

describe.each(SAMPLES)('scoresheet (referto) importer, %s sample', (_format, file) => {
  const fixture = JSON.parse(readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8'));
  const referto = parseItems(fixture.items, fixture.width, fixture.height);
  it('reads sets, first server and set duration from the scoresheet', () => {
    const parsed = parseRefertoMatch(referto);
    expect(parsed.sets.map((set) => set.score)).toEqual(referto.sets.map((set) => ({ home: set.scoreOwn, away: set.scoreOther })));
    expect(parsed.sets.every((set) => set.firstServingSide)).toBe(true);
    expect(parsed.players.some((player) => player.isLibero)).toBe(true);
    expect(parsed.actions).toEqual([]);
  });

  it('does not warn about every point having no actions: that is what a scoresheet is', () => {
    const record = { version: 1 as const, importedAt: '2026-12-03T00:00:00.000Z', data: referto };
    const { warnings } = mapDataVolleyMatchToOvsProject(parseRefertoMatch(referto, { referto: record }), {});
    expect(warnings.filter((warning) => /no rally actions/.test(warning.message))).toEqual([]);
  });

  it('becomes a match with the official score of every set and no touches', () => {
    const { project } = mapDataVolleyMatchToOvsProject(parseRefertoMatch(referto, { setters: {} }), {});
    expect(project.events.some((event) => event.type === 'touch_recorded')).toBe(false);
    const completed = project.scoutingSession?.completedSets ?? [];
    expect(completed.map((set) => [set.homeScore, set.awayScore])).toEqual(referto.sets.map((set) => [set.scoreOwn, set.scoreOther]));
    const firstSet = project.events.find((event) => event.type === 'set_started');
    expect(firstSet?.type === 'set_started' ? firstSet.servingTeam : null)
      .toBe(parseRefertoMatch(referto).sets[0].firstServingSide);
  });

  it('puts the same players in the same positions as Referto Volley, rally by rally (libero apart)', () => {
    const { project } = mapDataVolleyMatchToOvsProject(parseRefertoMatch(referto), {});
    const jersey = new Map<string, number>();
    for (const player of [...project.homeSelection.roster, ...project.awaySelection.roster]) jersey.set(player.id, player.jerseyNumber);
    const liberos = new Set([...project.homeSelection.roster, ...project.awaySelection.roster].filter((player) => player.isLibero).map((player) => player.jerseyNumber));
    const starts = project.events.map((event, index) => (event.type === 'set_started' ? index : -1)).filter((index) => index >= 0);
    let compared = 0;
    referto.sets.forEach((_, setIndex) => {
      const upTo = starts[setIndex + 1] ?? project.events.length;
      const setEvents: MatchEvent[] = project.events.slice(0, upTo).filter((event) => event.type !== 'set_ended');
      const pointIndexes = setEvents.map((event, index) => (event.type === 'point_awarded' && event.setNumber === setIndex + 1 ? index : -1)).filter((index) => index >= 0);
      const states = setStates(referto, setIndex).states;
      expect(pointIndexes.length).toBe(states.length);
      states.forEach((state, rallyIndex) => {
        const cut = rallyIndex < pointIndexes.length ? pointIndexes[rallyIndex] : setEvents.length;
        const live = replayLiveMatchFromEvents(project.metadata.id, setEvents.slice(0, cut));
        expect(live).not.toBeNull();
        for (const [team, lineup] of [['own', live?.homeActiveLineup], ['other', live?.awayActiveLineup]] as const) {
          const mine = new Map(lineup?.slots.map((slot) => [slot.courtPosition, jersey.get(slot.playerId)]));
          state.teams[team].positions.forEach((expected, index) => {
            if (expected === null || liberos.has(Number(expected))) return;
            expect(mine.get((index + 1) as 1 | 2 | 3 | 4 | 5 | 6), `set ${setIndex + 1} rally ${rallyIndex + 1} ${team} position ${index + 1}`).toBe(Number(expected));
            compared += 1;
          });
        }
      });
    });
    expect(compared).toBeGreaterThan(100);
  });
});
