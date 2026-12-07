// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Printable pages of one matchup: the wheel, the court of the chosen phase with its success
// indicator, the lineup to write down and a column of text (sentences already translated by the
// caller). The result is an array of SVG strings, one for each A4 page, ready for the report PDF.
//
// Layout: every page has two columns. On the first page the left column holds the wheel, the
// lineup sheet and the text sections; the right column holds the court of the chosen phase, its
// indicator and its sentences. What does not fit continues on the next pages, column after
// column, followed by the other phases (court, indicator, sentences) when they are given.
// Drawings are never cut; a heading is never left alone at the bottom of a column.
//
// Pure module: strings in, strings out. No i18n: every visible string is in the input.

import { buildCourtFragment, buildSuccessIndicatorFragment, type CourtSvgInput, type SuccessIndicatorInput } from './court-svg';
import { buildLineupSheetFragment, type LineupSheetSvgInput } from './lineup-svg';
import {
  MATCHUP_OUTCOME_STYLES,
  escapeXml,
  fitText,
  matchupSvgTheme,
  num,
  placeFragment,
  textEl,
  wrapText,
  type MatchupSvgTheme,
  type SvgFragment,
} from './svg-common';
import { buildWheelFragment, type WheelSvgInput } from './wheel-svg';

export type MatchupPageTone = 'pro' | 'con' | 'info';

/** A sentence of the text column; a plain string is a neutral one. */
export type MatchupPageLine = string | { text: string; tone?: MatchupPageTone };

export interface MatchupPageSection {
  heading?: string;
  lines: readonly MatchupPageLine[];
}

/** One phase on the pages: its court, and optionally its indicator and its sentences. */
export interface MatchupPagePhase {
  court: CourtSvgInput;
  indicator?: SuccessIndicatorInput;
  /** Heading above the sentences of the phase. */
  heading?: string;
  lines?: readonly MatchupPageLine[];
}

export interface MatchupPagesInput {
  title: string;
  subtitle?: string;
  wheel?: WheelSvgInput;
  /** The chosen phase, beside the wheel on the first page. */
  phase: MatchupPagePhase;
  /** Other phases, after the first page (two for each page when their sentences are short). */
  morePhases?: readonly MatchupPagePhase[];
  lineup?: LineupSheetSvgInput;
  /** The text column: diagnosis, key encounters, constraints... already translated. */
  sections?: readonly MatchupPageSection[];
  /** Small line at the bottom of every page (for example the signature and the date). */
  footer?: string;
  /** Theme of the frame, also given to the nested drawings that have none of their own. */
  theme?: Partial<MatchupSvgTheme> | null;
  /** Page size in px at 96 dpi. Default A4 portrait (794 x 1123). */
  page?: { width: number; height: number };
}

export const MATCHUP_PAGE_SIZE = { width: 794, height: 1123 } as const;

const MARGIN = 36;
const COLUMN_GAP = 20;
const HEADER_HEIGHT = 58;
const FOOTER_HEIGHT = 30;
const TEXT_SIZE = 10.5;
const LINE_HEIGHT = 14.5;
const HEADING_SIZE = 12.5;
const BULLET_INDENT = 14;

const TONE_OUTCOME = { pro: 'positive', con: 'negative', info: 'neutral' } as const;

interface Box {
  height: number;
  /** A heading stays with the box that follows it. */
  keepWithNext?: boolean;
  /** The heading of the section of a sentence: written again when the section goes on in a new column. */
  heading?: Box;
  render(x: number, y: number): string;
}

function fragmentBox(fragment: SvgFragment, columnWidth: number, enlarge: boolean, spaceAfter = 12): Box {
  const width = enlarge ? columnWidth : Math.min(columnWidth, fragment.width);
  const height = (fragment.height * width) / fragment.width;
  return {
    height: height + spaceAfter,
    render: (x, y) => placeFragment(fragment, x + (columnWidth - width) / 2, y, width).markup,
  };
}

function headingBox(text: string, columnWidth: number, theme: MatchupSvgTheme): Box {
  const lines = wrapText(text, columnWidth, HEADING_SIZE, true);
  return {
    height: lines.length * (HEADING_SIZE + 3) + 9,
    keepWithNext: true,
    render: (x, y) => [
      ...lines.map((line, index) => textEl(x, y + 6 + HEADING_SIZE + index * (HEADING_SIZE + 3), line, { size: HEADING_SIZE, fill: theme.ink, bold: true, attrs: 'data-page-heading="true"' })),
      `<line x1="${num(x)}" y1="${num(y + 6 + lines.length * (HEADING_SIZE + 3) + 1)}" x2="${num(x + columnWidth)}" y2="${num(y + 6 + lines.length * (HEADING_SIZE + 3) + 1)}" stroke="${theme.border}" stroke-width="1"/>`,
    ].join(''),
  };
}

function lineBox(line: MatchupPageLine, columnWidth: number, theme: MatchupSvgTheme): Box | null {
  const text = typeof line === 'string' ? line : line.text;
  const tone: MatchupPageTone = (typeof line === 'string' ? undefined : line.tone) ?? 'info';
  const rows = wrapText(text ?? '', columnWidth - BULLET_INDENT, TEXT_SIZE);
  if (rows.length === 0) return null;
  const outcome = TONE_OUTCOME[tone] ?? 'neutral';
  return {
    height: rows.length * LINE_HEIGHT + 4,
    render: (x, y) => {
      const bullet = tone === 'info'
        ? `<circle data-line-tone="info" cx="${num(x + 4.5)}" cy="${num(y + LINE_HEIGHT - 7.5)}" r="2" fill="${MATCHUP_OUTCOME_STYLES.neutral.strong}"/>`
        : `<circle data-line-tone="${tone}" cx="${num(x + 4.5)}" cy="${num(y + LINE_HEIGHT - 7.5)}" r="2.6" fill="${MATCHUP_OUTCOME_STYLES[outcome].strong}"/>`;
      return bullet + rows.map((row, index) => textEl(x + BULLET_INDENT, y + LINE_HEIGHT - 4 + index * LINE_HEIGHT, row, { size: TEXT_SIZE, fill: theme.text, attrs: 'data-page-line="true"' })).join('');
    },
  };
}

function textBoxes(heading: string | undefined, lines: readonly MatchupPageLine[] | undefined, columnWidth: number, theme: MatchupSvgTheme): Box[] {
  const boxes = (lines ?? []).map((line) => lineBox(line, columnWidth, theme)).filter((box): box is Box => box !== null);
  if (boxes.length === 0) return [];
  if (!heading?.trim()) return boxes;
  const head = headingBox(heading, columnWidth, theme);
  return [head, ...boxes.map((box) => ({ ...box, heading: head }))];
}

function phaseBoxes(phase: MatchupPagePhase, columnWidth: number, theme: MatchupSvgTheme): Box[] {
  const boxes: Box[] = [];
  const hasIndicator = Boolean(phase.indicator);
  const court = fragmentBox(buildCourtFragment({ ...phase.court, theme: phase.court.theme ?? theme }), columnWidth, true, hasIndicator ? 6 : 12);
  if (phase.indicator) {
    // Court and indicator are one block: they are never split between two columns.
    const indicator = fragmentBox(buildSuccessIndicatorFragment({ ...phase.indicator, width: columnWidth, theme: phase.indicator.theme ?? theme }), columnWidth, false, 10);
    boxes.push({
      height: court.height + indicator.height,
      render: (x, y) => court.render(x, y) + indicator.render(x, y + court.height),
    });
  } else {
    boxes.push(court);
  }
  boxes.push(...textBoxes(phase.heading, phase.lines, columnWidth, theme));
  return boxes;
}

/**
 * Fills one column from the top with as many boxes as fit and returns the others. A box taller
 * than a whole column is placed anyway when the column is empty, so the flow always ends.
 */
function fillColumn(boxes: readonly Box[], x: number, top: number, height: number, out: string[]): Box[] {
  let y = top;
  let index = 0;
  while (index < boxes.length) {
    const box = boxes[index];
    const next = box.keepWithNext ? boxes[index + 1] : undefined;
    const needed = box.height + (next ? next.height : 0);
    if (y + needed > top + height && y > top) break;
    if (y === top && box.heading) {
      out.push(box.heading.render(x, y));
      y += box.heading.height;
    }
    out.push(box.render(x, y));
    y += box.height;
    index += 1;
  }
  return boxes.slice(index);
}

/** The printable pages of one matchup: an array of standalone SVG strings, one for each page. */
export function renderMatchupPagesSvg(input: MatchupPagesInput): string[] {
  const theme = matchupSvgTheme(input.theme);
  const pageWidth = input.page && input.page.width > 300 ? input.page.width : MATCHUP_PAGE_SIZE.width;
  const pageHeight = input.page && input.page.height > 300 ? input.page.height : MATCHUP_PAGE_SIZE.height;
  const columnWidth = (pageWidth - MARGIN * 2 - COLUMN_GAP) / 2;
  const columnX = [MARGIN, MARGIN + columnWidth + COLUMN_GAP];
  const top = MARGIN + HEADER_HEIGHT;
  const columnHeight = pageHeight - top - MARGIN - FOOTER_HEIGHT;

  const left: Box[] = [];
  if (input.wheel) left.push(fragmentBox(buildWheelFragment({ ...input.wheel, theme: input.wheel.theme ?? theme }), columnWidth, false));
  if (input.lineup) left.push(fragmentBox(buildLineupSheetFragment({ ...input.lineup, theme: input.lineup.theme ?? theme }), columnWidth, false));
  for (const section of input.sections ?? []) left.push(...textBoxes(section.heading, section.lines, columnWidth, theme));
  const right = phaseBoxes(input.phase, columnWidth, theme);

  const pages: string[][] = [];
  const first: string[] = [];
  pages.push(first);
  // What is left of the two columns of the first page, then the other phases.
  let rest: Box[] = [
    ...fillColumn(left, columnX[0], top, columnHeight, first),
    ...fillColumn(right, columnX[1], top, columnHeight, first),
  ];
  for (const phase of input.morePhases ?? []) rest.push(...phaseBoxes(phase, columnWidth, theme));
  while (rest.length > 0) {
    const page: string[] = [];
    pages.push(page);
    for (const x of columnX) {
      if (rest.length === 0) break;
      rest = fillColumn(rest, x, top, columnHeight, page);
    }
  }

  const total = pages.length;
  return pages.map((content, index) => {
    const frame: string[] = [
      `<rect width="${num(pageWidth)}" height="${num(pageHeight)}" fill="${theme.paper}"/>`,
      textEl(MARGIN, MARGIN + 18, fitText(input.title, pageWidth - MARGIN * 2, 18, true), { size: 18, fill: theme.ink, bold: true, attrs: 'data-page-title="true"' }),
    ];
    if (input.subtitle) {
      frame.push(textEl(MARGIN, MARGIN + 36, fitText(input.subtitle, pageWidth - MARGIN * 2, 11), { size: 11, fill: theme.muted, attrs: 'data-page-subtitle="true"' }));
    }
    frame.push(`<line x1="${MARGIN}" y1="${MARGIN + 46}" x2="${num(pageWidth - MARGIN)}" y2="${MARGIN + 46}" stroke="${theme.ink}" stroke-width="1.5"/>`);
    const footerY = pageHeight - MARGIN;
    if (input.footer) {
      frame.push(textEl(MARGIN, footerY, fitText(input.footer, pageWidth - MARGIN * 2 - 60, 9), { size: 9, fill: theme.muted, attrs: 'data-page-footer="true"' }));
    }
    frame.push(textEl(pageWidth - MARGIN, footerY, `${index + 1} / ${total}`, { size: 9, fill: theme.muted, anchor: 'end', attrs: 'data-page-number="true"' }));
    const width = num(pageWidth);
    const height = num(pageHeight);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${escapeXml(theme.fontFamily)}" data-matchup-page="${index + 1}">${frame.join('')}${content.join('')}</svg>`;
  });
}
