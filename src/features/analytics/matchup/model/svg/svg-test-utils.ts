// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Helpers of the SVG renderer tests (they need a DOM: the test files ask for the jsdom environment).

/** Parses an SVG string as XML and fails loudly when it is not well formed. */
export function parseSvg(svg: string): Document {
  const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const error = document.querySelector('parsererror');
  if (error) throw new Error(`SVG is not well-formed XML: ${error.textContent}`);
  if (document.documentElement.localName !== 'svg') throw new Error('The root element is not <svg>');
  return document;
}

export const all = (root: ParentNode, selector: string): Element[] => Array.from(root.querySelectorAll(selector));

export const numberAttr = (element: Element, name: string): number => Number(element.getAttribute(name));

/** The em-dash character, built from its code so that this file never holds one. */
export const EM_DASH = String.fromCharCode(0x2014);

/** Strings that break a naive SVG writer. */
export const NASTY = `R&D <b>"Volley"</b> 'A'`;
