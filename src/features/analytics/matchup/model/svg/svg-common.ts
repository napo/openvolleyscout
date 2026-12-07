// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Small shared pieces of the matchup SVG renderers (wheel, court, lineup sheet, printable pages).
//
// Every renderer returns a plain SVG string that is valid on screen and in print/PDF: colours and
// fonts are inline attributes, there is no CSS, no <defs>, no id (so several drawings can live in
// the same HTML document or be nested in a page without clashes) and no feature the PDF converter
// of the app does not draw (patterns, markers, paint-order).
//
// No i18n here: every visible string comes in through a `labels` object the caller translates, and
// numbers arrive already formatted as strings. Pure module: no React, no browser APIs.

import { PRINT_THEMES, type PrintTheme } from '@src/lib/theme/print-theme';
import type { OutcomeIntensity, OutcomeLevel, PhaseOutcome } from '../incastro';

export function escapeXml(value: string): string {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!);
}

/** A coordinate as text: two decimals at most, no trailing zeros, never "-0". */
export function num(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/** The plain colours a drawing takes from the print theme of the app (the frame, not the meaning). */
export type MatchupSvgTheme = Pick<PrintTheme, 'ink' | 'text' | 'muted' | 'border' | 'soft' | 'accent'> & {
  /** Background of the drawing. */
  paper: string;
  fontFamily: string;
};

export const MATCHUP_SVG_FONT = 'sans-serif';

export const DEFAULT_MATCHUP_SVG_THEME: MatchupSvgTheme = {
  ink: PRINT_THEMES.ovs.ink,
  text: PRINT_THEMES.ovs.text,
  muted: PRINT_THEMES.ovs.muted,
  border: PRINT_THEMES.ovs.border,
  soft: PRINT_THEMES.ovs.soft,
  accent: PRINT_THEMES.ovs.accent,
  paper: '#ffffff',
  fontFamily: MATCHUP_SVG_FONT,
};

/** A print theme of the app (or a part of it) as the theme of a matchup drawing. */
export function matchupSvgTheme(theme?: Partial<MatchupSvgTheme> | null): MatchupSvgTheme {
  if (!theme) return DEFAULT_MATCHUP_SVG_THEME;
  const picked: Partial<MatchupSvgTheme> = {};
  for (const key of ['ink', 'text', 'muted', 'border', 'soft', 'accent', 'paper', 'fontFamily'] as const) {
    const value = theme[key];
    if (typeof value === 'string' && value) picked[key] = value;
  }
  return { ...DEFAULT_MATCHUP_SVG_THEME, ...picked };
}

export interface OutcomeStyle {
  /** Pale fill of a slice or of a badge: dark text stays readable on it. */
  fill: string;
  /** Strong colour of the same meaning, for symbols and borders. */
  strong: string;
  /** The sign that says the same thing without colour. */
  symbol: 'plus' | 'equal' | 'minus';
}

/**
 * Colours of the three outcomes, from the point of view of team A. Bluish green against vermilion
 * (Okabe-Ito) stay apart for colour-blind readers and in grey print the sign carries the meaning:
 * plus (positive), equal (neutral), minus (negative).
 */
export const MATCHUP_OUTCOME_STYLES: Readonly<Record<PhaseOutcome, OutcomeStyle>> = {
  positive: { fill: '#a6dccb', strong: '#00664b', symbol: 'plus' },
  neutral: { fill: '#eceef1', strong: '#475569', symbol: 'equal' },
  negative: { fill: '#f6b48d', strong: '#9a3f00', symbol: 'minus' },
};

/** The colours of one step of intensity. */
export interface OutcomeLevelStyle {
  /** Fill of a half-slice, of a badge or of a chip. */
  fill: string;
  /** Text on that fill (dark on the light and medium steps, white on the dark one). */
  ink: string;
  /** The sign (plus / equal / minus) on that fill. */
  sign: string;
  /** Border around the fill when it stands alone (a chip, a legend swatch). */
  edge: string;
  /** True for a value that rests on few rallies: the border is dashed (and the fill is the pale one). */
  dashed: boolean;
}

const DARK_INK = '#111827';
const LIGHT_INK = '#ffffff';
/** Border of the pale fills of a value with little data. */
export const MATCHUP_LOW_DATA_EDGE = '#475569';
/** How much paper is mixed into the fill of a value with little data. */
const LOW_DATA_PALE = 0.55;

/**
 * Fills of the three steps of intensity on each side (index 0 = level 1, slightly good or bad;
 * index 2 = level 3, very good or bad). Same hues as MATCHUP_OUTCOME_STYLES: the lightness alone
 * grows, so the scale also reads in grey print. Plain values: the PDF renderers use them too.
 */
export const MATCHUP_LEVEL_FILLS: Readonly<Record<'positive' | 'negative', readonly [string, string, string]>> = {
  positive: ['#c9ecdd', '#6fc4a6', '#00664b'],
  negative: ['#fbdcc6', '#f1a06c', '#9a3f00'],
};

const channelsOf = (hex: string): [number, number, number] | null => {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

/** A colour between two "#rrggbb" colours: `amount` 0 = the first, 1 = the second. A colour in another form is returned as it is. */
export function mixHex(from: string, to: string, amount: number): string {
  const a = channelsOf(from);
  const b = channelsOf(to);
  if (!a || !b) return from;
  const t = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : 0));
  return `#${a.map((channel, index) => Math.round(channel + (b[index] - channel) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** WCAG relative luminance of a "#rrggbb" colour, 0 (black) .. 1 (white); 1 for a colour in another form. */
export function hexLuminance(hex: string): number {
  const channels = channelsOf(hex);
  if (!channels) return 1;
  const [r, g, b] = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two "#rrggbb" colours, 1..21. */
export function hexContrast(a: string, b: string): number {
  const [light, dark] = [hexLuminance(a), hexLuminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const clampIntensity = (level: number): OutcomeIntensity => (level >= 3 ? 3 : level >= 2 ? 2 : level >= 1 ? 1 : 0);

/**
 * The colours of a phase for its tone, its intensity and the reliability of its data. A value with
 * little data keeps its hue but is mixed with the paper (pale) and asks for a dashed border. The
 * ink is always the one that reads best on the fill, so the same style works on a white sheet and
 * in the dark theme of the app.
 */
export function outcomeLevelStyle(level: Pick<OutcomeLevel, 'tone'> & Partial<OutcomeLevel>, paper = '#ffffff'): OutcomeLevelStyle {
  const base = MATCHUP_OUTCOME_STYLES[level.tone] ?? MATCHUP_OUTCOME_STYLES.neutral;
  const intensity = level.tone === 'neutral' ? 0 : Math.max(1, clampIntensity(level.level ?? 1));
  const solid = level.tone === 'neutral' ? base.fill : MATCHUP_LEVEL_FILLS[level.tone][intensity - 1];
  const dashed = level.lowReliability === true;
  const fill = dashed ? mixHex(solid, channelsOf(paper) ? paper : '#ffffff', LOW_DATA_PALE) : solid;
  const ink = hexContrast(fill, DARK_INK) >= hexContrast(fill, LIGHT_INK) ? DARK_INK : LIGHT_INK;
  // The strong colour of the tone reads on the light fills only; elsewhere the sign takes the ink.
  const sign = hexContrast(fill, base.strong) >= 4.5 ? base.strong : ink;
  return { fill, ink, sign, edge: dashed ? MATCHUP_LOW_DATA_EDGE : base.strong, dashed };
}

/** The seven steps of the scale, from very bad to very good: for a legend. */
export const MATCHUP_LEVEL_SCALE: ReadonlyArray<Pick<OutcomeLevel, 'tone' | 'level'>> = [
  { tone: 'negative', level: 3 },
  { tone: 'negative', level: 2 },
  { tone: 'negative', level: 1 },
  { tone: 'neutral', level: 0 },
  { tone: 'positive', level: 1 },
  { tone: 'positive', level: 2 },
  { tone: 'positive', level: 3 },
];

/** The border of the selected phase: dark green, on a paper-coloured casing so it shows on every fill and in print. */
export const MATCHUP_PHASE_OUTLINE_COLOR = '#14532d';

/** Stroke attributes of the outline of the selected phase: a CSS variable with a fixed fallback, as for the teams. */
export function phaseOutlineStrokeAttrs(width: number): string {
  return `stroke="${MATCHUP_PHASE_OUTLINE_COLOR}" style="stroke:var(--matchup-phase-outline,${MATCHUP_PHASE_OUTLINE_COLOR})" stroke-width="${num(width)}"`;
}

/** The sign of an outcome drawn with lines (never a font glyph), centred on (cx, cy). */
export function outcomeSymbol(outcome: PhaseOutcome, cx: number, cy: number, size: number, color?: string): string {
  const style = MATCHUP_OUTCOME_STYLES[outcome];
  const half = size / 2;
  const stroke = `stroke="${color ?? style.strong}" stroke-width="${num(Math.max(1.4, size / 4.5))}" stroke-linecap="round" fill="none"`;
  const horizontal = (dy: number) => `M ${num(cx - half)} ${num(cy + dy)} L ${num(cx + half)} ${num(cy + dy)}`;
  let d = horizontal(0);
  if (style.symbol === 'plus') d = `${horizontal(0)} M ${num(cx)} ${num(cy - half)} L ${num(cx)} ${num(cy + half)}`;
  if (style.symbol === 'equal') d = `${horizontal(-size / 4.5)} ${horizontal(size / 4.5)}`;
  return `<path data-outcome-symbol="${style.symbol}" pointer-events="none" d="${d}" ${stroke}/>`;
}

const isWideChar = (char: string): boolean => (char.codePointAt(0) ?? 0) >= 0x2e80;

/** Conservative width of a text in a sans-serif font: enough to wrap and to cut, not to justify. */
export function estimateTextWidth(text: string, fontSize: number, bold = false): number {
  let units = 0;
  for (const char of text) units += isWideChar(char) ? 1 : char === ' ' ? 0.3 : bold ? 0.62 : 0.56;
  return units * fontSize;
}

/** The text cut to `maxWidth` with a final ellipsis when it does not fit. */
export function fitText(text: string, maxWidth: number, fontSize: number, bold = false): string {
  const trimmed = text.trim();
  if (estimateTextWidth(trimmed, fontSize, bold) <= maxWidth) return trimmed;
  const chars = Array.from(trimmed);
  while (chars.length > 1 && estimateTextWidth(`${chars.join('')}…`, fontSize, bold) > maxWidth) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

/** Lines of a paragraph that fit `maxWidth`: breaks at spaces, and inside a word only when it is longer than a line. */
export function wrapText(text: string, maxWidth: number, fontSize: number, bold = false): string[] {
  const lines: string[] = [];
  for (const paragraph of String(text).split('\n')) {
    let line = '';
    const push = () => {
      if (line.trim()) lines.push(line.trim());
      line = '';
    };
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (estimateTextWidth(candidate, fontSize, bold) <= maxWidth) {
        line = candidate;
        continue;
      }
      push();
      let rest = Array.from(word);
      while (estimateTextWidth(rest.join(''), fontSize, bold) > maxWidth && rest.length > 1) {
        let count = rest.length - 1;
        while (count > 1 && estimateTextWidth(rest.slice(0, count).join(''), fontSize, bold) > maxWidth) count -= 1;
        lines.push(rest.slice(0, count).join(''));
        rest = rest.slice(count);
      }
      line = rest.join('');
    }
    push();
  }
  return lines;
}

export interface TextOptions {
  size: number;
  fill: string;
  anchor?: 'start' | 'middle' | 'end';
  bold?: boolean;
  /** Extra attributes, already escaped (data-* marks). */
  attrs?: string;
}

/** One <text> element; the content is escaped here. Texts never take pointer events, so a click reaches the shape below. */
export function textEl(x: number, y: number, content: string, options: TextOptions): string {
  const anchor = options.anchor && options.anchor !== 'start' ? ` text-anchor="${options.anchor}"` : '';
  const weight = options.bold ? ' font-weight="bold"' : '';
  const attrs = options.attrs ? ` ${options.attrs}` : '';
  return `<text x="${num(x)}" y="${num(y)}" font-size="${num(options.size)}" fill="${options.fill}"${anchor}${weight} pointer-events="none"${attrs}>${escapeXml(content)}</text>`;
}

/** A drawing before it is wrapped in <svg>: the pages nest it in a <g> with a scale. */
export interface SvgFragment {
  width: number;
  height: number;
  /** Markup that goes inside the <svg> element. */
  body: string;
}

/** The standalone SVG of a fragment. `attrs` are extra attributes of the root, already escaped. */
export function fragmentToSvg(fragment: SvgFragment, theme: MatchupSvgTheme, attrs = ''): string {
  const width = num(fragment.width);
  const height = num(fragment.height);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${escapeXml(theme.fontFamily)}"${attrs ? ` ${attrs}` : ''}>${fragment.body}</svg>`;
}

/** A fragment placed at (x, y) and scaled to `width`, for a page. Returns the markup and the height it takes. */
export function placeFragment(fragment: SvgFragment, x: number, y: number, width: number): { markup: string; height: number } {
  const scale = width / fragment.width;
  return {
    markup: `<g transform="translate(${num(x)} ${num(y)}) scale(${Math.round(scale * 10000) / 10000})">${fragment.body}</g>`,
    height: fragment.height * scale,
  };
}

/** Default colours of the two teams: A (the team that chooses its start) and B (the other team). */
export const MATCHUP_TEAM_COLORS = { A: '#1d4ed8', B: '#a21caf' } as const;
/** The contour of the start slice: yellow, never used for a team. */
export const MATCHUP_START_COLOR = '#facc15';

/**
 * Stroke attributes of a team contour. The colour is a CSS variable with a fixed fallback: in the
 * app the accessibility palette changes the variable; in a standalone file (a PDF) the fallback
 * is used.
 */
export function teamStrokeAttrs(team: 'A' | 'B', width: number): string {
  const color = MATCHUP_TEAM_COLORS[team];
  return `stroke="${color}" style="stroke:var(--matchup-team-${team.toLowerCase()},${color})" stroke-width="${num(width)}"`;
}
