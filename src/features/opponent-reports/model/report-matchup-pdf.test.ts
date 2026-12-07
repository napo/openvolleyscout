// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MatchProject } from '@src/domain/match/types';
import { createMatchupText } from '@src/features/analytics/matchup/components/matchup-text';
import { buildMatchupDataset } from '@src/features/analytics/matchup/model/dataset';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { en } from '@src/i18n/locales/en';
import { it as itLocale } from '@src/i18n/locales/it';
import { buildMatchupReportPages } from './report-matchup-pdf';

const loadProject = (file: string): MatchProject => {
  const bytes = readFileSync(file);
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'd.dvw' });
  return mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'd.dvw' }).project;
};

const translate = (dictionary: Record<string, string>) => (key: string, params: Record<string, string | number> = {}): string => {
  const template = dictionary[key];
  if (template === undefined) throw new Error(`missing locale key ${key}`);
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(params[name] ?? `{{${name}}}`));
};

const project = loadProject('stuttgart-schwrein.dvw');
const dataset = buildMatchupDataset({
  teamA: { label: 'Stuttgart', matches: [{ project, side: 'home' }] },
  teamB: { label: 'Schwerin', matches: [{ project, side: 'away' }] },
});
const textOf = (dictionary: Record<string, string>, locale: string) => createMatchupText(translate(dictionary) as never, locale, {
  names: dataset.names,
  players: { A: dataset.profiles.A.players, B: dataset.profiles.B.players },
});
const parse = (svg: string) => new DOMParser().parseFromString(svg, 'image/svg+xml');

describe('buildMatchupReportPages', () => {
  const selection = {
    aStart: 3 as const,
    bStart: 0 as const,
    firstServe: 'B' as const,
    target: 25 as const,
    constraints: [{ id: 'seek', kind: 'seekServer' as const, priority: 1 as const, against: { weakestN: 2 } }],
  };

  it('draws the chosen matchup as well-formed A4 pages, with every text translated', () => {
    const pages = buildMatchupReportPages(selection, dataset, { text: textOf(itLocale, 'it'), title: 'Matchup', footer: 'napo' });
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      const document = parse(page);
      expect(document.querySelector('parsererror')).toBeNull();
      expect(document.documentElement.getAttribute('width')).toBe('794');
      expect(document.documentElement.getAttribute('height')).toBe('1123');
      expect(page).not.toContain('{{');
      expect(page).not.toContain(String.fromCharCode(0x2014));
      expect(page).not.toContain('matchupMsg_');
    }
    const first = parse(pages[0]);
    const whole = pages.map((page) => parse(page).documentElement.textContent ?? '').join('\n');
    // The subtitle names the two starts (P4 for index 3, P1 for index 0) and who serves first.
    expect(first.documentElement.textContent).toContain('Stuttgart parte in P4, Schwerin parte in P1. Primo servizio: Schwerin.');
    expect(whole).toContain(itLocale.matchupRequestsTitle);
    expect(whole).toContain('napo');
    // The wheel of the chosen starts and the court of the first phase are on the first page.
    expect(first.querySelectorAll('path[data-slice]').length).toBe(24);
    expect(first.querySelector('g[data-ring="A"]')).not.toBeNull();
    expect(first.querySelectorAll('g[data-player]').length).toBeGreaterThanOrEqual(12);
    // B serves first: in the first phase the own team receives.
    expect(first.querySelector('g[data-side="A"]')?.getAttribute('data-action')).toBe('receiving');
  });

  it('prints the twelve phases, or the first one only when asked', () => {
    const courts = (pages: string[]) => pages.reduce((count, page) => count + parse(page).querySelectorAll('g[data-side="A"]').length, 0);
    const text = textOf(en, 'en');
    const all = buildMatchupReportPages(selection, dataset, { text, title: 'Matchup' });
    const one = buildMatchupReportPages(selection, dataset, { text, title: 'Matchup', phases: 'first' });
    expect(courts(all)).toBe(12);
    expect(courts(one)).toBe(1);
    expect(one.length).toBeLessThan(all.length);
    expect(parse(one[0]).documentElement.textContent).toContain('Stuttgart starts in P4, Schwerin starts in P1. First serve: Schwerin.');
  });

  it('another start gives other pages; the decimal separator follows the language', () => {
    const italian = buildMatchupReportPages(selection, dataset, { text: textOf(itLocale, 'it'), title: 'Matchup', phases: 'first' });
    const other = buildMatchupReportPages({ ...selection, aStart: 0 }, dataset, { text: textOf(itLocale, 'it'), title: 'Matchup', phases: 'first' });
    expect(other[0]).not.toBe(italian[0]);
    const english = buildMatchupReportPages(selection, dataset, { text: textOf(en, 'en'), title: 'Matchup', phases: 'first' });
    expect(parse(italian[0]).documentElement.textContent).toMatch(/\d,\d/);
    expect(parse(english[0]).documentElement.textContent).toMatch(/\d\.\d/);
  });

  it('gives no page when a team has no rally', () => {
    const empty = buildMatchupDataset({ teamA: { label: 'Stuttgart', matches: [] }, teamB: { label: 'Schwerin', matches: [{ project, side: 'away' }] } });
    expect(buildMatchupReportPages(selection, empty, { text: textOf(en, 'en'), title: 'Matchup' })).toEqual([]);
  });
});
