// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./matchup.css', import.meta.url), 'utf8');

/** The declarations of every rule with exactly this selector (media queries included). */
function rulesOf(selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp(`(?:^|[},])\\s*${escaped}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, 'gm'))].map((match) => match[1]);
}

describe('matchup.css: rules a test in jsdom cannot see', () => {
  it('the wheel takes the finger on the svg itself: touch-action on an inner <g> is ignored by the browser', () => {
    expect(rulesOf('.matchup-wheel__drawing svg').some((rule) => /touch-action:\s*none/.test(rule))).toBe(true);
    // The only touch-action of the wheel is the one on the svg.
    const withTouchAction = [...css.matchAll(/([^{}]+)\{[^}]*touch-action[^}]*\}/g)].map((match) => match[1].trim().split('\n').pop()!.trim());
    expect(withTouchAction).toEqual(['.matchup-wheel__drawing svg']);
  });

  it('on a phone a strip beside the wheel stays free, to scroll the page', () => {
    expect(css).toMatch(/@media \(max-width: 600px\) \{[^@]*\.matchup-wheel__drawing svg \{\s*max-width: min\(420px, 88%\);/);
  });

  it('on a phone the two start selectors of the wheel are one under the other, so their text is not cut', () => {
    expect(css).toMatch(/@media \(max-width: 600px\) \{[^@]*\.matchup-wheel__starts \{\s*grid-template-columns: minmax\(0, 1fr\);/);
  });

  it('on a phone the sets of the look back are cards: no header row, each fact with its name, no sideways scroll', () => {
    const phone = css.slice(css.lastIndexOf('@media (max-width: 600px)'));
    expect(phone).toMatch(/\.matchup-memory__table thead \{\s*display: none;/);
    expect(phone).toMatch(/\.matchup-memory__table td \{\s*display: block;/);
    expect(phone).toMatch(/\.matchup-memory__table td\[data-label\]::before \{\s*content: attr\(data-label\) ': ';/);
    // The table of the sets is not inside a scrolling box any more.
    expect(rulesOf('.matchup-memory__sets').some((rule) => /overflow/.test(rule))).toBe(false);
  });

  it('the lineup sheet keeps its size when it is drawn alone', () => {
    expect(rulesOf('.matchup-lineup__drawing svg').some((rule) => /max-width:\s*340px/.test(rule))).toBe(true);
  });

  it('the links of the tables are finger sized on a touch screen', () => {
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.matchup-table \.matchup-link-button \{[^}]*min-width: 2\.75rem;[^}]*min-height: 2\.75rem;/);
    expect(rulesOf('.matchup-table__row--tap').some((rule) => /cursor:\s*pointer/.test(rule))).toBe(true);
  });

  it('on paper the detail sections and the table of the lineup are printed open, even when closed on the screen', () => {
    const print = css.slice(css.lastIndexOf('@media print'));
    expect(print).toMatch(/\.matchup-section::details-content,\s*\.matchup-lineup__details::details-content \{\s*content-visibility: visible;/);
    // The arrow that says "this opens" has no meaning on paper.
    expect(print).toMatch(/\.matchup-section__header::before \{\s*display: none;/);
  });
});
