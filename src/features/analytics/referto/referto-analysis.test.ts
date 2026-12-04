import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MatchProject } from '@src/domain/match/types';
import { analyze } from '@src/vendor/referto/analysis.js';
import { parseItems } from '@src/vendor/referto/pdf-parser.js';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import { mapDataVolleyMatchToOvsProject } from '../../import/mapping';
import { parseRefertoMatch } from '../../import/parser/referto-parser';
import { analyzeRefertoRotations, refertoForTeam, refertoOwnSide } from './referto-analysis';

const SAMPLES = [['SNUG', 'referto-snug-items.json'], ['NEWBIT', 'referto-newbit-items.json']] as const;

function load(file: string): RefertoMatch {
  const fixture = JSON.parse(readFileSync(new URL(`../../import/parser/fixtures/${file}`, import.meta.url), 'utf8'));
  return parseItems(fixture.items, fixture.width, fixture.height);
}

/** A scouted-looking match whose setters are known, with the scoresheet attached (as "Add scoresheet" will do). */
function attached(data: RefertoMatch, setters: { home: number; away: number }): MatchProject {
  const { project } = mapDataVolleyMatchToOvsProject(parseRefertoMatch(data, { setters }), {});
  return { ...project, referto: { version: 1, importedAt: '2026-12-03T00:00:00.000Z', data } };
}

const withSetter = (data: RefertoMatch, number: number): RefertoMatch => ({
  ...data,
  roster: data.roster.map((entry) => ({ ...entry, isSetter: entry.number === number })),
});

describe.each(SAMPLES)('scoresheet analysis in OVS, %s sample', (_format, file) => {
  const data = load(file);
  const homeSetter = Number(data.sets[0].lineup[1]);
  const awaySetter = Number(data.sets[0].opponentLineup[1]);
  const project = attached(data, { home: homeSetter, away: awaySetter });

  it('recognizes which team of the match is the team of the scoresheet', () => {
    expect(refertoOwnSide(project)).toBe('home');
  });

  it('gives the table of Referto Volley for the home team, setter taken from the match', () => {
    const found = refertoForTeam(project, 'home');
    expect(found?.issues).toEqual([]);
    const summary = analyzeRefertoRotations([project], () => 'home');
    expect(summary?.analysis.rows).toEqual(analyze([withSetter(data, homeSetter)]).rows);
    expect(summary?.analysis.rows.some((row) => row.turns > 0)).toBe(true);
  });

  it('turns the scoresheet around for the away team', () => {
    const summary = analyzeRefertoRotations([project], () => 'away');
    const opponentView = analyzeRefertoRotations([{ ...project, referto: project.referto }], () => 'away');
    expect(summary?.usedMatches).toBe(1);
    expect(opponentView?.analysis.scored).toBe(data.sets.reduce((total, set) => total + set.scoreOther, 0));
    expect(summary?.analysis.rows.some((row) => row.turns > 0)).toBe(true);
  });

  it('says so when the match has no setter, or no scoresheet', () => {
    const noSetter = { ...project, events: project.events.map((event) => (event.type === 'set_started'
      ? { ...event, homeLineup: { ...event.homeLineup, setterPlayerId: undefined } } : event)) };
    expect(refertoForTeam(noSetter, 'home')?.issues.map((issue) => issue.code)).toContain('setter-unknown');
    expect(refertoForTeam({ ...project, referto: undefined }, 'home')).toBeNull();
    expect(analyzeRefertoRotations([{ ...project, referto: undefined }], () => 'home')).toBeNull();
  });
});
