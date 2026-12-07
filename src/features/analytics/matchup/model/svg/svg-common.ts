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
import { EVALUATION_COLOR_NEUTRAL, getEvaluationColor, getEvaluationInk, getEvaluationTint } from '@src/domain/touch/evaluation-scale';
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
  /** Colour of the sign and of the bullets on the paper (the lines of a page): dark enough to read on white. */
  strong: string;
  /** The sign that says the same thing without colour. */
  symbol: 'plus' | 'equal' | 'minus';
}

/**
 * The sign of each outcome, from the point of view of team A: plus (positive), equal (neutral),
 * minus (negative), and its colour when it is drawn on the paper. The fills of the phases are not
 * here: they are the colours of the evaluation scale of the app (outcomeLevelStyle).
 */
export const MATCHUP_OUTCOME_STYLES: Readonly<Record<PhaseOutcome, OutcomeStyle>> = {
  positive: { strong: '#00664b', symbol: 'plus' },
  neutral: { strong: '#475569', symbol: 'equal' },
  negative: { strong: '#9a3f00', symbol: 'minus' },
};

/** The colours of one step of intensity. */
export interface OutcomeLevelStyle {
  /** Fill of a half-slice, of a badge or of a button. */
  fill: string;
  /** Text on that fill: the ink of the evaluation scale, or the better of dark and white when that one reads badly. */
  ink: string;
  /** The sign (plus / equal / minus) on that fill: the same colour as the text. */
  sign: string;
  /** Border around the fill when it stands alone (a button, a legend swatch). */
  edge: string;
  /** True for a value that rests on few rallies: the border is dashed (and the fill is the pale one). */
  dashed: boolean;
}

const DARK_INK = '#111111';
const LIGHT_INK = '#ffffff';
/** Border of the pale fills of a value with little data. */
export const MATCHUP_LOW_DATA_EDGE = '#475569';
/** How much paper is mixed into the fill of a value with little data. */
const LOW_DATA_PALE = 0.55;
/** How much paper is mixed into the grey of the neutral step (0 = the grey of the scale, 1 = white). */
export const NEUTRAL_TINT_PAPER = 0.62;
/** How much of the colour of "-" is left in the fill of the first negative step (the rest is white). */
export const MATCHUP_NEGATIVE_TINT_STRENGTH = 0.4;
/** Smallest contrast between a fill and the text on it (WCAG AA for normal text). */
export const MATCHUP_MIN_INK_CONTRAST = 4.5;

const channelsOf = (hex: string): [number, number, number] | null => {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

/** A CSS colour written as "rgb(r, g, b)" brought to "#rrggbb"; any other form is returned as it is. */
export function rgbToHex(color: string): string {
  const match = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(color.trim());
  if (!match) return color;
  return `#${match.slice(1, 4).map((channel) => Math.min(255, Number(channel)).toString(16).padStart(2, '0')).join('')}`;
}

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
 * The evaluation of the app whose colour paints a step. The scale is the one of the serve, the
 * only one where "/" is a good result: positive 3 / 2 / 1 are "#" (green), "/" (light green) and
 * "+" (lime); negative 2 and 3 are "-" (orange) and "=" (red); negative 1 is a light tint of "-".
 */
const POSITIVE_EVALUATIONS = ['+', '/', '#'] as const;
const NEGATIVE_EVALUATIONS = ['-', '-', '='] as const;

const SCALE_EVALUATIONS = ['#', '/', '+', '!', '-', '='] as const;

const isGrey = (hex: string): boolean => {
  const channels = channelsOf(hex);
  return channels !== null && channels[0] === channels[1] && channels[1] === channels[2];
};

/** True when the palette active now has no hue at all (the grey one): lightness is then the only cue. */
function paletteIsGreyOnly(): boolean {
  return SCALE_EVALUATIONS.every((evaluation) => isGrey(getEvaluationColor('serve', evaluation)));
}

/**
 * The fill of a step and the ink the evaluation scale pairs with it, read from the palette that is
 * active NOW (default, colour-blind or grey, chosen in the accessibility panel): a drawing built
 * after the palette changes takes the new colours, a standalone file keeps the ones of its build.
 * The neutral step is the grey of a touch with no evaluation: yellow is left to the start outline.
 *
 * In the grey palette lightness is the only cue, so the seven steps must go from dark (worst) to
 * light (best) without a break: there the neutral step takes the middle place of the scale (the
 * grey of "!") and the first negative step a grey half way between it and the grey of "-".
 */
function scaleColorsOf(tone: PhaseOutcome, intensity: OutcomeIntensity): { fill: string; ink: string } {
  const greyOnly = paletteIsGreyOnly();
  if (tone === 'neutral') {
    return greyOnly
      ? { fill: getEvaluationColor('serve', '!'), ink: getEvaluationInk('serve', '!') }
      // A light tint of the neutral grey with dark text: when most phases are even the wheel must not turn into a dark mass.
      : { fill: mixHex(EVALUATION_COLOR_NEUTRAL, '#ffffff', NEUTRAL_TINT_PAPER), ink: DARK_INK };
  }
  const step = Math.max(1, intensity) - 1;
  if (tone === 'positive') {
    const evaluation = POSITIVE_EVALUATIONS[step];
    return { fill: getEvaluationColor('serve', evaluation), ink: getEvaluationInk('serve', evaluation) };
  }
  const evaluation = NEGATIVE_EVALUATIONS[step];
  const ink = getEvaluationInk('serve', evaluation);
  if (step === 0) {
    return greyOnly
      ? { fill: mixHex(getEvaluationColor('serve', '!'), getEvaluationColor('serve', evaluation), 0.5), ink }
      : { fill: rgbToHex(getEvaluationTint('serve', evaluation, MATCHUP_NEGATIVE_TINT_STRENGTH)), ink };
  }
  return { fill: getEvaluationColor('serve', evaluation), ink };
}

/** The solid fill of a step of the scale in the palette active now (no paling for little data). */
export function matchupLevelFill(tone: PhaseOutcome, level: number): string {
  return scaleColorsOf(tone, clampIntensity(level)).fill;
}

/**
 * The colours of a phase for its tone, its intensity and the reliability of its data: the colours
 * of the evaluation scale of the app (see scaleColorsOf). A value with little data keeps its hue
 * but is mixed with the paper (pale) and asks for a dashed border. The text takes the ink of the
 * scale when it reads well on the fill (contrast of 4.5 at least); otherwise the better of dark
 * and white. With the palettes of today that happens on the red of "=" and on the dark orange of
 * the colour-blind palette, where the white of the scale stays below 4.5 and dark is used.
 */
export function outcomeLevelStyle(level: Pick<OutcomeLevel, 'tone'> & Partial<OutcomeLevel>, paper = '#ffffff'): OutcomeLevelStyle {
  const tone: PhaseOutcome = level.tone === 'positive' || level.tone === 'negative' ? level.tone : 'neutral';
  const scale = scaleColorsOf(tone, tone === 'neutral' ? 0 : clampIntensity(level.level ?? 1));
  const dashed = level.lowReliability === true;
  const fill = dashed ? mixHex(scale.fill, channelsOf(paper) ? paper : '#ffffff', LOW_DATA_PALE) : scale.fill;
  let ink = scale.ink;
  if (hexContrast(fill, ink) < MATCHUP_MIN_INK_CONTRAST) {
    ink = hexContrast(fill, DARK_INK) >= hexContrast(fill, LIGHT_INK) ? DARK_INK : LIGHT_INK;
  }
  // A darker shade of the fill (a lighter one on the black of the grey palette): it also closes the white and the pale fills on a white sheet.
  const edge = dashed ? MATCHUP_LOW_DATA_EDGE : mixHex(fill, hexLuminance(fill) < 0.1 ? '#ffffff' : '#000000', 0.4);
  return { fill, ink, sign: ink, edge, dashed };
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
/** The contour of the starting block (the first phase of the set): yellow, never used for a team nor for a step of the scale. */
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
