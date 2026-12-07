// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PRINT_THEMES } from '@src/lib/theme/print-theme';
import type { CourtSvgInput, SuccessIndicatorInput } from './court-svg';
import { buildLineupSheetData, type LineupSheetSvgInput } from './lineup-svg';
import { MATCHUP_PAGE_SIZE, renderMatchupPagesSvg, type MatchupPageLine, type MatchupPagesInput } from './pages-svg';
import { DEFAULT_MATCHUP_SVG_THEME, escapeXml, estimateTextWidth, fitText, matchupSvgTheme, num, wrapText } from './svg-common';
import { fixtureAnalysis } from './svg-fixtures';
import { EM_DASH, NASTY, all, numberAttr, parseSvg } from './svg-test-utils';
import type { WheelSvgInput } from './wheel-svg';

const fixture = fixtureAnalysis({ names: { A: 'Home', B: 'Guests' }, ra0: 2, rb0: 0 });
const wheel: WheelSvgInput = { analysis: fixture.analysis, selectedPhase: 3, labels: { rotations: ['P1', 'P6', 'P5', 'P4', 'P3', 'P2'], cp: 'CP', bp: 'BP' } };
const courtOf = (phaseIndex: number): CourtSvgInput => ({
  phase: fixture.analysis.phases[phaseIndex],
  names: fixture.analysis.names,
  players: { A: fixture.A.players, B: fixture.B.players },
  labels: { title: `Phase ${phaseIndex + 1}` },
});
const indicator: SuccessIndicatorInput = { outcome: 'positive', value: '72,5', outcomeLabel: 'Positive', reliability: { level: 'high', label: 'High reliability' } };
const lineup: LineupSheetSvgInput = { data: buildLineupSheetData(fixture.A, 2), labels: { title: 'Lineup to write down' } };

/** Sentences that can be told apart and counted on the pages. */
const sentences = (prefix: string, count: number): MatchupPageLine[] =>
  Array.from({ length: count }, (_, index) => ({ text: `${prefix}${index}.`, tone: (['pro', 'con', 'info'] as const)[index % 3] }));

const baseInput = (extra: Partial<MatchupPagesInput> = {}): MatchupPagesInput => ({
  title: 'Matchup: Home - Guests',
  subtitle: 'Start P5 against P1',
  wheel,
  phase: { court: courtOf(3), indicator, heading: 'Considerations', lines: sentences('phase-', 3) },
  lineup,
  sections: [{ heading: 'Diagnosis', lines: sentences('diagnosis-', 4) }],
  footer: 'napo',
  ...extra,
});

const lineTexts = (pages: readonly string[]): string[] => pages.flatMap((page) => all(parseSvg(page), '[data-page-line]').map((line) => line.textContent ?? ''));

describe('svg-common', () => {
  it('escapes the five XML characters', () => {
    expect(escapeXml(NASTY)).toBe('R&amp;D &lt;b&gt;&quot;Volley&quot;&lt;/b&gt; &apos;A&apos;');
    expect(escapeXml('plain')).toBe('plain');
  });

  it('writes coordinates with two decimals at most and never a negative zero', () => {
    expect(num(1)).toBe('1');
    expect(num(1.006)).toBe('1.01');
    expect(num(12.3456)).toBe('12.35');
    expect(num(-0.001)).toBe('0');
    expect(num(-2.5)).toBe('-2.5');
  });

  it('wraps at spaces, breaks only the words longer than a line, and loses no character', () => {
    const text = 'The server of Home meets the weakest reception rotation of Guests three times';
    const lines = wrapText(text, 120, 10);
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.join(' ')).toBe(text);
    expect(lines.every((line) => estimateTextWidth(line, 10) <= 120)).toBe(true);
    const long = wrapText(`a ${'x'.repeat(100)} b`, 100, 10);
    expect(long.join('').replace(/ /g, '')).toBe(`a${'x'.repeat(100)}b`);
    expect(long.every((line) => estimateTextWidth(line, 10) <= 100)).toBe(true);
    expect(wrapText('', 100, 10)).toEqual([]);
    expect(wrapText('one\n\ntwo', 100, 10)).toEqual(['one', 'two']);
    // Wide scripts count a full square for each character.
    expect(estimateTextWidth('バレー', 10)).toBe(30);
  });

  it('cuts a text to a width with an ellipsis', () => {
    expect(fitText('short', 100, 10)).toBe('short');
    const cut = fitText('a very long name that cannot fit', 60, 10);
    expect(cut.endsWith('…')).toBe(true);
    expect(estimateTextWidth(cut, 10)).toBeLessThanOrEqual(60);
  });

  it('builds the theme from plain values and ignores what is not a colour string', () => {
    expect(matchupSvgTheme()).toBe(DEFAULT_MATCHUP_SVG_THEME);
    expect(matchupSvgTheme(null)).toBe(DEFAULT_MATCHUP_SVG_THEME);
    const theme = matchupSvgTheme({ ...PRINT_THEMES['high-contrast'], paper: '', fontFamily: undefined });
    expect(theme.ink).toBe(PRINT_THEMES['high-contrast'].ink);
    expect(theme.border).toBe(PRINT_THEMES['high-contrast'].border);
    expect(theme.paper).toBe('#ffffff');
    expect(theme.fontFamily).toBe('sans-serif');
    expect(Object.keys(theme).sort()).toEqual(['accent', 'border', 'fontFamily', 'ink', 'muted', 'paper', 'soft', 'text']);
  });
});

describe('renderMatchupPagesSvg', () => {
  it('returns one well-formed A4 page with the wheel, the court, the indicator, the lineup and the text', () => {
    const pages = renderMatchupPagesSvg(baseInput());
    expect(pages).toHaveLength(1);
    const document = parseSvg(pages[0]);
    const root = document.documentElement;
    expect(root.getAttribute('viewBox')).toBe(`0 0 ${MATCHUP_PAGE_SIZE.width} ${MATCHUP_PAGE_SIZE.height}`);
    expect(root.getAttribute('data-matchup-page')).toBe('1');
    expect(document.querySelector('[data-page-title]')?.textContent).toBe('Matchup: Home - Guests');
    expect(document.querySelector('[data-page-subtitle]')?.textContent).toBe('Start P5 against P1');
    expect(document.querySelector('[data-page-footer]')?.textContent).toBe('napo');
    expect(document.querySelector('[data-page-number]')?.textContent).toBe('1 / 1');
    expect(all(document, 'path[data-slice]')).toHaveLength(24);
    expect(all(document, 'path[data-selected="true"]')).toHaveLength(2);
    // The selected phase is one polygon around its two halves.
    expect(all(document, 'path[data-phase-polygon]')).toHaveLength(1);
    expect(all(document, '[data-selected-outline], [data-selected-link]')).toHaveLength(0);
    expect(all(document, 'g[data-player]')).toHaveLength(12);
    expect(all(document, 'g[data-lineup-position]')).toHaveLength(6);
    expect(document.querySelector('[data-indicator-value]')?.textContent).toBe('72,5 - Positive');
    expect(all(document, '[data-page-heading]').map((heading) => heading.textContent)).toEqual(['Diagnosis', 'Considerations']);
    expect(lineTexts(pages)).toEqual(['diagnosis-0.', 'diagnosis-1.', 'diagnosis-2.', 'diagnosis-3.', 'phase-0.', 'phase-1.', 'phase-2.']);
    // The drawings are nested as groups, not as inner <svg> elements, and nothing needs an id.
    expect(all(document, 'svg svg')).toHaveLength(0);
    expect(pages[0]).not.toMatch(/\sid="/);
    expect(pages[0]).not.toContain('<defs');
    expect(pages[0]).not.toContain(EM_DASH);
  });

  it('puts the wheel in the left column and the court in the right one', () => {
    const document = parseSvg(renderMatchupPagesSvg(baseInput())[0]);
    const translateX = (element: Element): number => Number(/translate\((-?[\d.]+)/.exec(element.closest('g[transform]')!.getAttribute('transform')!)![1]);
    const middle = MATCHUP_PAGE_SIZE.width / 2;
    expect(translateX(document.querySelector('[data-ring="A"]')!)).toBeLessThan(middle - 300);
    expect(translateX(document.querySelector('rect[data-court]')!)).toBeGreaterThan(middle);
    expect(translateX(document.querySelector('g[data-lineup-position]')!)).toBeLessThan(middle - 300);
  });

  it('marks the tone of every sentence with a coloured bullet, no sign', () => {
    const document = parseSvg(renderMatchupPagesSvg(baseInput({ wheel: undefined, lineup: undefined, sections: [{ lines: ['plain', { text: 'good', tone: 'pro' }, { text: 'bad', tone: 'con' }, { text: 'fact', tone: 'info' }] }] }))[0]);
    expect(all(document, '[data-line-tone]').map((mark) => mark.getAttribute('data-line-tone')).slice(0, 4)).toEqual(['info', 'pro', 'con', 'info']);
    expect(all(document, '[data-outcome-symbol]')).toHaveLength(0);
    const fillOf = (tone: string) => document.querySelector(`[data-line-tone="${tone}"]`)?.getAttribute('fill');
    expect(new Set([fillOf('pro'), fillOf('con'), fillOf('info')]).size).toBe(3);
  });

  it('continues on more pages without losing or repeating a sentence', () => {
    const input = baseInput({
      phase: { court: courtOf(3), indicator, heading: 'Considerations', lines: sentences('phase-', 40) },
      sections: [{ heading: 'Diagnosis', lines: sentences('diagnosis-', 60) }, { heading: 'Key encounters', lines: sentences('encounter-', 30) }],
    });
    const pages = renderMatchupPagesSvg(input);
    expect(pages.length).toBeGreaterThan(1);
    const expected = [...sentences('diagnosis-', 60), ...sentences('encounter-', 30), ...sentences('phase-', 40)].map((line) => (line as { text: string }).text);
    expect([...lineTexts(pages)].sort()).toEqual([...expected].sort());
    pages.forEach((page, index) => {
      const document = parseSvg(page);
      expect(document.querySelector('[data-page-number]')?.textContent).toBe(`${index + 1} / ${pages.length}`);
      expect(document.documentElement.getAttribute('data-matchup-page')).toBe(String(index + 1));
      expect(document.querySelector('[data-page-title]')?.textContent).toBe('Matchup: Home - Guests');
      // Nothing is written in the footer band or outside the page.
      for (const line of all(document, '[data-page-line], [data-page-heading]')) {
        expect(numberAttr(line, 'y')).toBeGreaterThan(36 + 46);
        expect(numberAttr(line, 'y')).toBeLessThan(MATCHUP_PAGE_SIZE.height - 36 - 20);
        expect(numberAttr(line, 'x')).toBeGreaterThanOrEqual(36);
        expect(numberAttr(line, 'x')).toBeLessThan(MATCHUP_PAGE_SIZE.width - 36);
      }
    });
    // The drawings are on the first page only.
    expect(pages.filter((page) => page.includes('data-matchup-wheel') || page.includes('data-ring="A"'))).toHaveLength(1);
    expect(pages.filter((page) => page.includes('data-court="true"'))).toHaveLength(1);
  });

  it.each([45, 46, 47, 48, 49, 50, 51, 52, 53, 63])('never leaves a heading alone at the bottom of a column, and repeats it when its section goes on (%i sentences first)', (firstCount) => {
    const input = baseInput({
      wheel: undefined,
      lineup: undefined,
      phase: { court: courtOf(3) },
      sections: [{ heading: 'First', lines: sentences('first-', firstCount) }, { heading: 'Second', lines: sentences('second-', 70) }],
    });
    const pages = renderMatchupPagesSvg(input);
    expect(pages.length).toBeGreaterThan(1);
    let headings = 0;
    for (const page of pages) {
      const document = parseSvg(page);
      const items = all(document, '[data-page-line], [data-page-heading]');
      for (const heading of all(document, '[data-page-heading]')) {
        headings += 1;
        // A sentence of the same section follows in the same column, below the heading.
        const next = items[items.indexOf(heading) + 1];
        expect(next?.hasAttribute('data-page-line')).toBe(true);
        expect(numberAttr(next, 'y')).toBeGreaterThan(numberAttr(heading, 'y'));
        expect(Math.abs(numberAttr(next, 'x') - numberAttr(heading, 'x'))).toBeLessThan(20);
        expect(next.textContent?.startsWith(heading.textContent === 'First' ? 'first-' : 'second-')).toBe(true);
      }
      // The first text of every column of a continued section is its heading.
      const columns = new Map<number, Element[]>();
      for (const item of items) {
        const column = numberAttr(item, 'x') < MATCHUP_PAGE_SIZE.width / 2 ? 0 : 1;
        columns.set(column, [...(columns.get(column) ?? []), item]);
      }
      for (const [, column] of columns) expect(column[0].hasAttribute('data-page-heading')).toBe(true);
    }
    expect(headings).toBeGreaterThan(2);
    expect(lineTexts(pages)).toHaveLength(firstCount + 70);
  });

  it('adds the other phases after the first page, each with its court, indicator and sentences', () => {
    const more = [4, 5, 6].map((phaseIndex) => ({ court: courtOf(phaseIndex), indicator, heading: `Notes ${phaseIndex + 1}`, lines: sentences(`more${phaseIndex}-`, 2) }));
    const pages = renderMatchupPagesSvg(baseInput({ morePhases: more }));
    expect(pages).toHaveLength(3);
    const titles = pages.map((page) => all(parseSvg(page), '[data-court-title]').map((title) => title.textContent));
    expect(titles).toEqual([['Phase 4'], ['Phase 5', 'Phase 6'], ['Phase 7']]);
    expect(pages.map((page) => all(parseSvg(page), '[data-indicator-value]').length)).toEqual([1, 2, 1]);
    expect(lineTexts(pages).filter((text) => text.startsWith('more'))).toEqual(['more4-0.', 'more4-1.', 'more5-0.', 'more5-1.', 'more6-0.', 'more6-1.']);
    // Every court stays whole inside its page.
    for (const page of pages) {
      const document = parseSvg(page);
      for (const court of all(document, 'rect[data-court]')) {
        const transform = court.closest('g[transform]')!.getAttribute('transform')!;
        const [, y, scale] = /translate\(-?[\d.]+ (-?[\d.]+)\) scale\(([\d.]+)\)/.exec(transform)!.map(Number);
        expect(y + (numberAttr(court, 'y') + numberAttr(court, 'height')) * scale).toBeLessThan(MATCHUP_PAGE_SIZE.height - 36);
      }
    }
  });

  it('works with the court alone and with a custom page size', () => {
    const pages = renderMatchupPagesSvg({ title: 'T', phase: { court: courtOf(0) }, page: { width: 1123, height: 794 } });
    expect(pages).toHaveLength(1);
    const document = parseSvg(pages[0]);
    expect(document.documentElement.getAttribute('viewBox')).toBe('0 0 1123 794');
    expect(all(document, 'g[data-player]')).toHaveLength(12);
    expect(all(document, 'path[data-slice], [data-page-subtitle], [data-page-footer], [data-page-heading], [data-page-line]')).toHaveLength(0);
    // A size that makes no sense falls back to A4.
    const fallback = parseSvg(renderMatchupPagesSvg({ title: 'T', phase: { court: courtOf(0) }, page: { width: 0, height: -1 } })[0]);
    expect(fallback.documentElement.getAttribute('viewBox')).toBe('0 0 794 1123');
  });

  it('escapes titles, headings, sentences and footer', () => {
    const pages = renderMatchupPagesSvg(baseInput({
      title: 'A & B <vs> "C"',
      subtitle: "it's <sub>",
      footer: '<napo> & co',
      sections: [{ heading: 'H <1> & "2"', lines: ['a < b & c > d', { text: `${NASTY}`, tone: 'con' }] }],
    }));
    const document = parseSvg(pages[0]);
    expect(pages[0]).not.toContain('<b>');
    expect(pages[0]).not.toContain('<sub>');
    expect(document.querySelector('[data-page-title]')?.textContent).toBe('A & B <vs> "C"');
    expect(document.querySelector('[data-page-subtitle]')?.textContent).toBe("it's <sub>");
    expect(document.querySelector('[data-page-footer]')?.textContent).toBe('<napo> & co');
    expect(all(document, '[data-page-heading]')[0].textContent).toBe('H <1> & "2"');
    expect(lineTexts(pages).slice(0, 2)).toEqual(['a < b & c > d', NASTY]);
  });

  it('gives its theme to the nested drawings', () => {
    const page = renderMatchupPagesSvg(baseInput({ theme: { ink: '#010203', fontFamily: 'Ubuntu' } }))[0];
    const document = parseSvg(page);
    expect(document.documentElement.getAttribute('font-family')).toBe('Ubuntu');
    expect(document.querySelector('line[data-net]')?.getAttribute('stroke')).toBe('#010203');
    expect(document.querySelector('[data-start-block-underline]')?.getAttribute('stroke')).toBe('#010203');
    expect(document.querySelector('[data-page-title]')?.getAttribute('fill')).toBe('#010203');
  });
});

describe('source files of the SVG renderers', () => {
  const folder = dirname(fileURLToPath(import.meta.url));
  const files = readdirSync(folder).filter((file) => file.endsWith('.ts'));

  it('start with the licence header and never hold an em-dash', () => {
    expect(files.length).toBeGreaterThanOrEqual(10);
    for (const file of files) {
      const source = readFileSync(join(folder, file), 'utf8');
      expect(source.startsWith('// SPDX-License-Identifier: AGPL-3.0-or-later\n'), file).toBe(true);
      expect(source.includes(EM_DASH), file).toBe(false);
    }
  });

  it('have no i18n and no browser API in the renderers', () => {
    for (const file of files.filter((name) => !name.includes('.test.') && name !== 'svg-test-utils.ts')) {
      const source = readFileSync(join(folder, file), 'utf8');
      expect(source, file).not.toMatch(/from ['"][^'"]*i18n/);
      expect(source, file).not.toMatch(/\b(document|window|navigator)\./);
      expect(source, file).not.toMatch(/from ['"]react/);
    }
  });
});
