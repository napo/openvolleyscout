import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MatchProject } from '@src/domain/match/types';
import { parseItems } from '@src/vendor/referto/pdf-parser.js';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import { mapDataVolleyMatchToOvsProject } from '../../import/mapping';
import { parseRefertoMatch } from '../../import/parser/referto-parser';
import { getMatchTeamSnapshot } from '@src/domain/match';
import { buildRefertoSetPlan, dueRefertoChanges, hasRefertoSet } from './referto-set-plan';

function load(file: string): RefertoMatch {
  const fixture = JSON.parse(readFileSync(new URL(`../../import/parser/fixtures/${file}`, import.meta.url), 'utf8'));
  return parseItems(fixture.items, fixture.width, fixture.height);
}

describe.each([['SNUG', 'referto-snug-items.json'], ['NEWBIT', 'referto-newbit-items.json']])('scoresheet set plan, %s', (_name, file) => {
  const data = load(file);
  const { project: base } = mapDataVolleyMatchToOvsProject(parseRefertoMatch(data, { setters: { home: Number(data.sets[0].lineup[1]), away: Number(data.sets[0].opponentLineup[1]) } }), {});
  const project: MatchProject = { ...base, referto: { version: 1, importedAt: '2026-12-09T00:00:00.000Z', data } };
  const home = getMatchTeamSnapshot(project, 'home');
  const away = getMatchTeamSnapshot(project, 'away');

  it('gives the starting lineup of every set from the scoresheet', () => {
    expect(hasRefertoSet(project, 1)).toBe(true);
    const plan = buildRefertoSetPlan(project, 1, home, away, {});
    expect(plan).not.toBeNull();
    const jerseys = plan!.home.slots.map((slot) => home.players.find((player) => player.id === slot.playerId)?.jerseyNumber);
    expect(jerseys).toEqual(data.sets[0].lineup.map(Number));
  });

  it('plans the substitutions at the scoresheet score and asks for them only once', () => {
    const plan = buildRefertoSetPlan(project, 1, home, away, {})!;
    for (const change of plan.changes) {
      const due = dueRefertoChanges(plan.changes, change.teamSide, change.teamPoints, change.otherPoints, new Set([change.outJersey]));
      expect(due).toContainEqual(change);
      expect(dueRefertoChanges(plan.changes, change.teamSide, change.teamPoints, change.otherPoints, new Set([change.inJersey]))).toEqual([]);
    }
  });

  it('has no plan without a scoresheet or for a set it does not have', () => {
    expect(buildRefertoSetPlan({ ...project, referto: undefined }, 1, home, away, {})).toBeNull();
    expect(hasRefertoSet(project, 9)).toBe(false);
  });
});
