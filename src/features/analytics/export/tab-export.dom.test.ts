// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UNBREAKABLE_BLOCKS, buildTabSvg, collectTabRows, isCapturedNode } from './tab-export';

// jsdom lays nothing out: every element gets a box, so the export sees it as drawn.
const box = { x: 10, y: 20, left: 10, top: 20, right: 110, bottom: 60, width: 100, height: 40, toJSON: () => ({}) } as DOMRect;
const rects = () => [box] as unknown as DOMRectList;
const saved = {
  elementRects: Element.prototype.getClientRects,
  elementBox: Element.prototype.getBoundingClientRect,
  rangeRects: Range.prototype.getClientRects,
  rangeBox: Range.prototype.getBoundingClientRect,
};
beforeAll(() => {
  Element.prototype.getClientRects = rects;
  Element.prototype.getBoundingClientRect = () => box;
  Range.prototype.getClientRects = rects;
  Range.prototype.getBoundingClientRect = () => box;
});
afterAll(() => {
  Element.prototype.getClientRects = saved.elementRects;
  Element.prototype.getBoundingClientRect = saved.elementBox;
  Range.prototype.getClientRects = saved.rangeRects;
  Range.prototype.getBoundingClientRect = saved.rangeBox;
});

const side = (edge: string, color: string) => `border-${edge}-width:2px;border-${edge}-style:solid;border-${edge}-color:${color};`;
const border = (color: string) => ['top', 'right', 'bottom', 'left'].map((edge) => side(edge, color)).join('');

/** A zone analysis court as the tab draws it, with the controls that sit around it. */
function court(rows?: string[][]): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = `
    <div class="filters">
      <span class="group-title">Rotation</span>
      <button type="button" class="chip">CHIP-P1</button>
      <select><option>MENU-VALUE</option></select>
      <input type="text" value="FIELD">
      <textarea>NOTE-FIELD</textarea>
    </div>
    <section class="zone-analysis__court-card" data-export-frame="true">
      <header><strong>P1 + P6 + P5</strong><span>64 attacks</span></header>
      <button type="button" class="zone-analysis__nozone" data-export-content="true">No zone: 2</button>
      <div class="zone-analysis__court" data-export-frame="true" style="${side('left', 'rgb(127, 127, 127)')}${side('right', 'rgb(127, 127, 127)')}${side('bottom', 'rgb(127, 127, 127)')}">
        <button type="button" class="zone-analysis__box is-low" data-export-content="true" data-export-frame="true" style="${border('rgb(220, 38, 38)')}border-top-left-radius:8px;outline-width:1px;outline-style:dashed;outline-color:rgb(1, 2, 3);outline-offset:-1px;">
          <span class="zone-analysis__zone-tag" style="opacity:0.4">4</span>
          <span class="zone-analysis__values"><span>20</span><span>31%</span><span>6</span><span>14</span></span>
          <span class="zone-analysis__players"><span>Toffoli E 12</span><span>Grandi I 8</span></span>
        </button>
        <button type="button" class="zone-analysis__box" data-export-content="true" data-export-frame="true" disabled><span class="zone-analysis__zone-tag">3</span></button>
      </div>
      <footer>Melodic Spikers · Classic zones · 9 zones</footer>
      <button type="button" class="play">PLAY-VIDEO</button>
    </section>`;
  if (rows) root.querySelector<HTMLElement>('.zone-analysis__court-card')!.dataset.exportRows = JSON.stringify(rows);
  document.body.replaceChildren(root);
  return root;
}

describe('a zone analysis court in the exported files', () => {
  it('keeps the zone boxes in the picture of the tab and drops the real controls', () => {
    const root = court();
    const kept = (selector: string) => isCapturedNode(root.querySelector(selector));
    expect(kept('.zone-analysis__box')).toBe(true);
    expect(kept('.zone-analysis__box[disabled]')).toBe(true);
    expect(kept('.zone-analysis__nozone')).toBe(true);
    expect(kept('.zone-analysis__court')).toBe(true);
    expect(kept('.zone-analysis__values span')).toBe(true);
    // Controls stay out: a chip, a text field, a note field, a play button, anything marked as left out.
    expect(kept('.chip')).toBe(false);
    expect(kept('.play')).toBe(false);
    expect(kept('input')).toBe(false);
    expect(kept('textarea')).toBe(false);
    const ignored = document.createElement('div');
    ignored.dataset.htmlToImageIgnore = 'true';
    expect(isCapturedNode(ignored)).toBe(false);
    // Text nodes and anything that is not an element pass.
    expect(isCapturedNode(document.createTextNode('20'))).toBe(true);
  });

  it('never cuts a court between two pages', () => {
    const root = court();
    expect(UNBREAKABLE_BLOCKS.split(',').map((selector) => selector.trim())).toContain('.zone-analysis__court-card');
    expect(root.querySelector('.zone-analysis__court-card')!.matches(UNBREAKABLE_BLOCKS)).toBe(true);
    expect([...root.querySelectorAll(UNBREAKABLE_BLOCKS)].map((block) => block.className)).toEqual(['zone-analysis__court-card']);
  });

  it('puts the club logo in the band of the SVG only when there is one', () => {
    const logo = 'data:image/png;base64,iVBORw0KGgo=';
    expect(buildTabSvg(court(), 'Zone analysis', 'A - B', { logo: null })).not.toContain('<image href="data:image/png');
    expect(buildTabSvg(court(), 'Zone analysis', 'A - B', { logo })).toContain(`<image href="${logo}"`);
  });

  it('writes the box values and the athlete lines in the SVG, with the borders that mark a zone, and no control', () => {
    const svg = buildTabSvg(court(), 'Zone analysis', 'A - B');
    for (const text of ['P1 + P6 + P5', '64 attacks', '20', '31%', '6', '14', 'Toffoli E 12', 'Grandi I 8', 'No zone: 2', 'Melodic Spikers · Classic zones · 9 zones']) {
      expect(svg, text).toContain(`>${text}</text>`);
    }
    for (const control of ['CHIP-P1', 'MENU-VALUE', 'FIELD', 'NOTE-FIELD', 'PLAY-VIDEO']) expect(svg, control).not.toContain(control);
    // The red border of the lowest zone, rounded as on the page, and the dashed outline of every box.
    expect(svg).toMatch(/<rect [^>]*rx="7" fill="none" stroke="rgb\(220, 38, 38\)" stroke-width="2"\/>/);
    expect(svg).toMatch(/<rect [^>]*fill="none" stroke="rgb\(1, 2, 3\)" stroke-width="1" stroke-dasharray="3 2"\/>/);
    // The court has no top border (the net is there): three lines, not a rectangle.
    expect(svg.match(/<line [^>]*stroke="rgb\(127, 127, 127\)" stroke-width="2"\/>/g)).toHaveLength(3);
    // The zone number is as light as on the page.
    expect(svg).toMatch(/opacity="0.4"[^>]*>4<\/text>/);
    expect(svg).not.toMatch(/opacity="[^"]*"[^>]*>20<\/text>/);
  });

  it('gives the spreadsheet the words of the court, or the table the court hands over, and no control', () => {
    const loose = collectTabRows(court(), 'Zone analysis', 'A - B', 'footer').flat();
    for (const text of ['Rotation', 'P1 + P6 + P5', '64 attacks', 'No zone: 2', '4', '20', '31%', '6', '14', 'Toffoli E 12', 'Grandi I 8', '3']) expect(loose, text).toContain(text);
    for (const control of ['CHIP-P1', 'MENU-VALUE', 'FIELD', 'NOTE-FIELD', 'PLAY-VIDEO']) expect(loose, control).not.toContain(control);

    const table = [['P1 + P6 + P5', '64 attacks'], ['Zone', 'Total', 'Total %', 'Points lost', 'Points won', 'Attacker', ''], ['4', '20', '31%', '6', '14', 'Toffoli E 12, Grandi I 8', 'Lowest first value']];
    const rows = collectTabRows(court(table), 'Zone analysis', 'A - B', 'footer');
    expect(rows).toEqual([['Zone analysis'], ['A - B'], ['Rotation'], [], ...table, [], ['footer']]);
    // Rows that cannot be read: the court is read word by word, as any other block.
    const broken = court();
    broken.querySelector<HTMLElement>('.zone-analysis__court-card')!.dataset.exportRows = '{not json';
    expect(collectTabRows(broken, 'Zone analysis', 'A - B', 'footer').flat()).toContain('Toffoli E 12');
  });
});
