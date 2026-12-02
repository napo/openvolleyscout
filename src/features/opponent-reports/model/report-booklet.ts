import type { OpponentReport, OpponentReportBooklet, OpponentReportComponentId, OpponentReportNoteRuns, OpponentReportNoteStyle } from '@src/domain/opponent-report/types';
import { NOTE_SIZE_SCALE, normalizeNoteStyle, paragraphAlignOf, noteSizeOf, styledUbuntuMeasure } from './note-style';
import { layoutNoteRuns, noteRunsFor, trimNoteRuns, type NoteLayoutLine } from './note-runs';
import { noteLookOf, type NoteLook } from './note-look';
import { opponentReportTitle } from './report-title';
import { reportComponentOrder } from './report-components';
import { APP_METADATA } from '@src/lib/constants/app';
import { hasDefenseScheme } from './defense-scheme';
import { buildBoardPieceCatalog, resolveBoardPieces, PIECE_KEYS_MAIN, PIECE_TEAM_ROSTER, PIECE_TEAM_STARTS, PIECE_TEAM_LINEUP, PIECE_TEAM_STARTERS, PIECE_OVERVIEW_BREAK_REACTION, PIECE_RECEPTION_SERVE_TARGETS, setterPieceId, setterRepeatPieceId, attackerPieceId, attackerPlayerKeyFromPieceId, attackerViewIdFromPieceId, servePieceId, type ResolvedBoardCourt, type ResolvedBoardPiece } from './board-pieces';
import { formatViewCell, type ReportView, type ViewT } from './report-view';
import { playerLabel } from './report-keys';
import { buildQrSvg } from './qr-svg';
import { buildAttackDefenseLegendSvg, buildCustomLegendSvg, buildServeHowLegendSvg, buildServeTargetsLegendSvg } from './reception-formation';
import { collectCustomLegendEntries, drawingHasMoveArrows, findMoveArrowColor } from './tactical-board';
import { videoLinkWatchKey } from './attacker-video-links';
import { splitViewParentId } from './split-views';
import { zonesPieceId } from './report-zones';
import { SETTER_POOLED_COURT_KEY } from './setter-rotations';
import { activePrintTheme, PRINT_THEMES, readPrintLogo, type PrintTheme } from '@src/lib/theme/print-theme';
import { athleteSilhouetteSvg, type AthletePose } from '@src/components/athlete-silhouettes/athlete-silhouettes';
import { isAthletePhoto } from '@src/features/branding/athlete-photos';
import { UBUNTU_ADVANCES_FIRST, UBUNTU_REGULAR_ADVANCES } from './ubuntu-metrics';

export const BOOKLET_WIDTH = 419.528;
export const BOOKLET_HEIGHT = 595.276;
export const DEFAULT_BOOKLET: OpponentReportBooklet = { format: 'extended', base: 'extended', includeServe: true, includeServeReserves: false, includeAttackers: true, includeSecondSetter: false, includeBoardExtras: false };
const M = 20, TOP = 87;
/** Inner padding of the note box beside an attacker's court, left and right. */
export const NOTE_BOX_PAD = 5;
const xml = (s: string) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch]!);
const color = '#142e42';

/** The width a text is expected to take, on the generous side (the measure the wrapping uses). */
export function bookletTextWidth(value: string, size: number): number {
  return [...value].reduce((n, ch) => n + (/[^\u0000-\u024f\u0600-\u06ff]/u.test(ch) ? 1.3 : /[MW@%]/.test(ch) ? .9 : /[il.,' :]/.test(ch) ? .34 : .65), 0) * size;
}
/** Margin over the real Ubuntu widths, for kerning-free rounding and PDF engine differences. */
export const UBUNTU_MEASURE_SAFETY = 1.035;
/** Real Ubuntu Regular width of a text, in em, without the safety margin; characters the table lacks use the conservative estimate. */
export function ubuntuTextEm(value: string): number {
  return [...value].reduce((n, ch) => n + (UBUNTU_REGULAR_ADVANCES[ch.codePointAt(0)! - UBUNTU_ADVANCES_FIRST] || bookletTextWidth(ch, 1)), 0);
}
/** The width a text takes in the printed Ubuntu Regular font, with a small safety margin; CJK, Arabic and emoji keep the conservative estimate. */
export function ubuntuTextWidth(value: string, size: number): number {
  const real = [...value].map((ch) => UBUNTU_REGULAR_ADVANCES[ch.codePointAt(0)! - UBUNTU_ADVANCES_FIRST]);
  // Any character outside the table (another script, an emoji): the whole text keeps the old estimate.
  return real.every(Boolean) ? real.reduce((n, w) => n + w * UBUNTU_MEASURE_SAFETY * size, 0) : bookletTextWidth(value, size);
}
/** Conservative wrapping supports long names, manual newlines and CJK without truncation. */
export function wrapBookletText(text: string, width: number, size: number, measure: (value: string, size: number) => number = bookletTextWidth): string[] {
  const result: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '', used = 0;
    for (const token of paragraph.match(/\s+|[^\s]+/gu) ?? ['']) {
      const weight = (value: string) => measure(value, size);
      if (used + weight(token) > width && line.trim()) { result.push(line.trimEnd()); line = ''; used = 0; }
      for (const ch of token) {
        const w = weight(ch);
        if (used + w > width && line) { result.push(line.trimEnd()); line = ''; used = 0; }
        if (!line && /\s/.test(ch)) continue;
        line += ch; used += w;
      }
    }
    result.push(line.trimEnd());
  }
  return result;
}
/** The note broken into lines by paragraph (a line break of the note ends a paragraph), each line knowing its paragraph. */
export function wrapNoteParagraphs(body: string, width: number, size: number, measure?: (value: string, size: number) => number): Array<{ text: string; paragraph: number; ends: boolean }> {
  return body.split('\n').flatMap((paragraph, index) => {
    const lines = wrapBookletText(paragraph, width, size, measure);
    const list = lines.length ? lines : [''];
    return list.map((text, lineIndex) => ({ text, paragraph: index, ends: lineIndex === list.length - 1 }));
  });
}
function svgText(x: number, y: number, value: string, size = 8, bold = false, fill = color): string {
  return `<text x="${x}" y="${y}" font-size="${size}"${bold ? ' font-weight="bold"' : ''} fill="${fill}" xml:space="preserve">${xml(value)}</text>`;
}
const round2 = (value: number) => Number(value.toFixed(2));
/**
 * One line of a styled note. Alignment is worked out here (no text-anchor) and underline and
 * strikethrough are drawn as lines, so every export (PDF, slides, SVG, share link) shows the same.
 */
/** A line is spread over the full width only when it is already nearly full: a short line (end of a paragraph, a manual break) is never stretched. */
const JUSTIFY_MIN_FILL = 0.8;
function justifyExtraPerGap(natural: number, width: number, gaps: number, last: boolean): number {
  if (last || gaps < 1 || natural >= width || natural < width * JUSTIFY_MIN_FILL) return 0;
  return (width - natural) / gaps;
}
/** A gap is a run of spaces between two words: the leading and trailing ones keep their width. */
const isGapPiece = (pieces: readonly string[], index: number) => index > 0 && index < pieces.length - 1 && /^\s+$/.test(pieces[index]);
export function styledNoteLine(line: string, left: number, width: number, baseline: number, size: number, style: OpponentReportNoteStyle, measure: (value: string, size: number) => number, ink: string, last = false): string {
  const fill = style.color ?? ink;
  const textWidth = line ? measure(line, size) / UBUNTU_MEASURE_SAFETY : 0;
  const pieces = style.align === 'justify' && line.trim() ? line.split(/(\s+)/).filter(Boolean) : [];
  const extra = justifyExtraPerGap(textWidth, width, pieces.filter((_, index) => isGapPiece(pieces, index)).length, last);
  const lineWidth = extra > 0 ? width : textWidth;
  const x = round2(style.align === 'right' ? left + width - textWidth : style.align === 'center' ? left + (width - textWidth) / 2 : left);
  const attrs = `${style.bold ? ' font-weight="bold"' : ''}${style.italic ? ' font-style="italic"' : ''}`;
  const parts: string[] = [];
  if (extra > 0) {
    // Justified: each word placed on its own, so every export shows the same spacing (no word-spacing support needed).
    let px = left;
    pieces.forEach((piece, index) => {
      const w = measure(piece, size) / UBUNTU_MEASURE_SAFETY;
      if (!/^\s+$/.test(piece)) parts.push(`<text x="${round2(px)}" y="${round2(baseline)}" font-size="${round2(size)}"${attrs} fill="${fill}" xml:space="preserve">${xml(piece)}</text>`);
      px += w + (isGapPiece(pieces, index) ? extra : 0);
    });
  } else parts.push(`<text x="${x}" y="${round2(baseline)}" font-size="${round2(size)}"${attrs} fill="${fill}" xml:space="preserve">${xml(line)}</text>`);
  const rule = (y: number) => `<line x1="${x}" y1="${round2(y)}" x2="${round2(x + lineWidth)}" y2="${round2(y)}" stroke="${fill}" stroke-width="${round2(Math.max(0.3, size * (style.bold ? 0.09 : 0.065)))}"/>`;
  if (line.trim() && style.underline) parts.push(rule(baseline + size * 0.14));
  if (line.trim() && style.strike) parts.push(rule(baseline - size * 0.28));
  return parts.join('');
}
/** One line of a note with styled parts: each part is placed after the one before it (alignment worked out here as well). */
export function styledNoteRunLine(line: NoteLayoutLine, left: number, width: number, baseline: number, align: OpponentReportNoteStyle['align'], ink: string, last = false): string {
  // Justified: the words of every part are spread so the line reaches the full width.
  const pieceLists = line.segments.map((segment) => (segment.text.trim() ? segment.text.split(/(\s+)/).filter(Boolean) : [segment.text]));
  const flat = pieceLists.flat();
  const isSpace = (piece: string) => /^\s+$/.test(piece);
  const firstWord = flat.findIndex((piece) => !isSpace(piece)), lastWord = flat.length - 1 - [...flat].reverse().findIndex((piece) => !isSpace(piece));
  const gapCount = align === 'justify' ? flat.filter((piece, index) => isSpace(piece) && index > firstWord && index < lastWord).length : 0;
  const extra = justifyExtraPerGap(line.width, width, gapCount, last);
  let x = align === 'right' ? left + width - line.width : align === 'center' ? left + (width - line.width) / 2 : left;
  const parts: string[] = [];
  let flatIndex = 0;
  line.segments.forEach((segment, segmentIndex) => {
    const fill = segment.color ?? ink;
    const attrs = `${segment.bold ? ' font-weight="bold"' : ''}${segment.italic ? ' font-style="italic"' : ''}`;
    const startX = x;
    if (extra > 0) {
      const measure = styledUbuntuMeasure({ bold: segment.bold, italic: segment.italic }, UBUNTU_MEASURE_SAFETY, bookletTextWidth);
      const whole = measure(segment.text, segment.size) || 1;
      for (const piece of pieceLists[segmentIndex]) {
        const w = segment.width * (measure(piece, segment.size) / whole);
        if (!isSpace(piece) && piece) parts.push(`<text x="${round2(x)}" y="${round2(baseline)}" font-size="${round2(segment.size)}"${attrs} fill="${fill}" xml:space="preserve">${xml(piece)}</text>`);
        x += w + (isSpace(piece) && flatIndex > firstWord && flatIndex < lastWord ? extra : 0);
        flatIndex += 1;
      }
    } else {
      parts.push(`<text x="${round2(x)}" y="${round2(baseline)}" font-size="${round2(segment.size)}"${attrs} fill="${fill}" xml:space="preserve">${xml(segment.text)}</text>`);
      x += segment.width;
    }
    const rule = (y: number) => `<line x1="${round2(startX)}" y1="${round2(y)}" x2="${round2(x)}" y2="${round2(y)}" stroke="${fill}" stroke-width="${round2(Math.max(0.3, segment.size * (segment.bold ? 0.09 : 0.065)))}"/>`;
    if (segment.text.trim() && segment.underline) parts.push(rule(baseline + segment.size * 0.14));
    if (segment.text.trim() && segment.strike) parts.push(rule(baseline - segment.size * 0.28));
  });
  return parts.join('');
}
/** Reuse the entire SVG and apply ONE scale to both axes, including edited drawings. */
export function fitBookletCourt(svg: string, x: number, y: number, width: number, height: number, namespace: string): string {
  const vb = svg.match(/viewBox=["']([^"']+)["']/)?.[1].split(/[ ,]+/).map(Number);
  const sw = vb?.[2] ?? Number(svg.match(/\bwidth=["']([\d.]+)/)?.[1] ?? 240);
  const sh = vb?.[3] ?? Number(svg.match(/\bheight=["']([\d.]+)/)?.[1] ?? 270);
  const scale = Math.min(width / Math.max(1, sw), height / Math.max(1, sh));
  const ids = new Map([...svg.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => [match[1], `${namespace}-${match[1]}`]));
  let content = svg;
  for (const [id, next] of ids) {
    content = content.replaceAll(`id="${id}"`, `id="${next}"`).replaceAll(`id='${id}'`, `id='${next}'`).replaceAll(`url(#${id})`, `url(#${next})`).replaceAll(`href="#${id}"`, `href="#${next}"`);
  }
  return `<g transform="translate(${x + (width - sw * scale) / 2} ${y + (height - sh * scale) / 2}) scale(${scale})">${content}</g>`;
}
interface Page { title: string; elements: string[]; component: OpponentReportComponentId; links?: BookletLink[] }

/** A clickable area of a page, in the units of the page (the PDF puts a link over it; the SVG pages have none). */
export interface BookletLink { x: number; y: number; width: number; height: number; url: string }

/** Height of the line-up cells: the larger one when the starters' table below still fits, never less than the old one. */
export const LINEUP_CELL_HEIGHT = { a5: { base: 62, full: 78 }, a4: { base: 74, full: 94 } } as const;
export function lineupCellHeight(a4: boolean, room: number, rows: number): number {
  const { base, full } = a4 ? LINEUP_CELL_HEIGHT.a4 : LINEUP_CELL_HEIGHT.a5;
  return Math.max(base, Math.min(full, Math.floor(room / Math.max(1, rows))));
}
/**
 * The square portrait of an athlete in a line-up cell: beside the text when the athlete is alone in the cell,
 * above the name (the role beside it) when two athletes share the cell.
 */
export function lineupPortraitSize(a4: boolean, athletes: number, cellHeight: number): number {
  if (athletes <= 1) return Math.min(a4 ? 64 : 38, cellHeight - 12);
  return Math.max(10, Math.min(a4 ? 34 : 24, cellHeight - (a4 ? 56 : 50)));
}
/** The two figures of an athlete on one line, or one figure per line when they do not fit together. */
export function lineupFigureLines(figures: string, width: number): string[] {
  const whole = wrapBookletText(figures, width, 6);
  if (whole.length <= 1) return whole;
  return figures.split(' · ').flatMap((figure) => wrapBookletText(figure, width, 6)).slice(0, 2);
}
/** Height of the drawings kept in the portrait (the floor shadow and the ball included), and the middle of each pose. */
const SILHOUETTE_TOP = 4, SILHOUETTE_SPAN = 140;
const SILHOUETTE_MIDDLE: Record<AthletePose, number> = { reception: 64.5, setter: 60, attacker: 64.5, blocker: 71.7, unknown: 60 };
/**
 * A role drawing fitted in a square of the page, in the ink of the theme. The empty space around the drawing
 * is left out and each pose is centred on what it draws. Curved shapes made of several pieces become one path
 * per piece: the slide export turns each path into one outline.
 */
export function bookletSilhouette(pose: AthletePose, x: number, y: number, size: number, ink: string): string {
  const scale = size * 0.94 / SILHOUETTE_SPAN;
  const left = x + size / 2 - SILHOUETTE_MIDDLE[pose] * scale;
  const top = y + size / 2 - (SILHOUETTE_TOP + SILHOUETTE_SPAN / 2) * scale;
  // athleteSilhouetteSvg centres the 120 x 150 drawing in a square: the box is chosen so that its origin lands on (left, top).
  const markup = athleteSilhouetteSvg(pose, { x: left - 15 * scale, y: top, size: 150 * scale }, ink);
  return markup.replace(/<path d="([^"]+)"([^>]*)\/>/g, (whole, d: string, rest: string) => {
    const pieces = d.split(/(?=M)/).filter(Boolean);
    return pieces.length > 1 && /[ACQST]/i.test(d) ? pieces.map((piece) => `<path d="${piece}"${rest}/>`).join('') : whole;
  });
}

/** The highest bars; on a tie, the one used most in the latest matches, if that settles it. */
function highestBars(values: readonly number[], recent: readonly number[] | undefined): { bars: Set<number>; tieBrokenBy?: number } {
  const highest = Math.max(0, ...values);
  if (highest === 0) return { bars: new Set() };
  const tied = values.flatMap((value, i) => (value === highest ? [i] : []));
  if (tied.length === 1 || !recent) return { bars: new Set(tied) };
  const best = Math.max(...tied.map((i) => recent[i] ?? 0));
  const winners = tied.filter((i) => (recent[i] ?? 0) === best);
  return best > 0 && winners.length === 1 ? { bars: new Set(winners), tieBrokenBy: winners[0] } : { bars: new Set(tied) };
}

/** A small horizontal bar chart: one row per label, the count at the end of its bar; grey bars, the chosen ones in the report's accent, an optional note below. */
function bookletBarChart(x: number, y: number, width: number, height: number, title: string, labels: readonly string[], values: readonly number[], max: number, highlighted: ReadonlySet<number>, note: string, colors: { bar: string; highlight: string; ink: string }): string {
  const parts = [svgText(x, y + 8, title, 8, true, colors.ink)];
  const top = y + 16, labelWidth = 22, valueWidth = 16;
  const row = (height - 16) / Math.max(1, values.length), barHeight = Math.min(16, row * 0.62);
  const barSpace = width - labelWidth - valueWidth;
  parts.push(`<line x1="${x + labelWidth}" y1="${top}" x2="${x + labelWidth}" y2="${top + row * values.length}" stroke="#94a3b8" stroke-width=".6"/>`);
  values.forEach((value, i) => {
    const middle = top + row * i + row / 2;
    const barWidth = max > 0 ? barSpace * value / max : 0;
    parts.push(`<text x="${x}" y="${middle + 2.5}" font-size="7" fill="${colors.ink}">${xml(labels[i] ?? '')}</text>`);
    if (barWidth > 0) parts.push(`<rect x="${x + labelWidth}" y="${middle - barHeight / 2}" width="${barWidth}" height="${barHeight}" fill="${highlighted.has(i) ? colors.highlight : colors.bar}" rx="1.5"/>`);
    parts.push(`<text x="${x + labelWidth + barWidth + 3}" y="${middle + 2.5}" font-size="7" font-weight="bold" fill="${colors.ink}">${value}</text>`);
  });
  if (note) parts.push(svgText(x, y + height + 8, note, 6.5, true, colors.highlight));
  return parts.join('');
}


export const TEAM_CHART_BAR = '#cbd5e1';
export const TEAM_CHART_HIGHLIGHT = '#007e80';

/**
 * The starting rotations of the Team page, drawn the same in the booklet and in the editor: two bar charts
 * (on serve, on reception), or with one match only the rotations written out. Below, what they are counted on
 * and the coach's note.
 */
export function teamStartsElements(x: number, y: number, width: number, height: number, piece: Pick<ResolvedBoardPiece, 'table' | 'subtitle'>, team: ReportView['team'], colors: { bar?: string; highlight?: string } | undefined, t: ViewT, theme: PrintTheme = PRINT_THEMES.ovs): string {
  const table = piece.table;
  if (!table) return '';
  const bar = colors?.bar || theme.neutral, highlight = colors?.highlight || theme.accent;
  const labels = table.rows.map((row) => formatViewCell(row[0]));
  const counts = (column: number) => table.rows.map((row) => Math.max(0, Number.parseInt(formatViewCell(row[column]), 10) || 0));
  const serve = counts(1), receive = counts(2), max = Math.max(1, ...serve, ...receive);
  const noteLines = [team?.basis ?? '', piece.subtitle ?? ''].filter(Boolean).flatMap((line) => wrapBookletText(line, width, 6));
  const chartHeight = height - noteLines.length * 8 - 6, chartWidth = (width - 14) / 2;
  const parts: string[] = [];
  const recent = team?.recent;
  ([[1, serve], [2, receive]] as const).forEach(([column, values], index) => {
    const left = x + index * (chartWidth + 14);
    if (team?.singleMatch) {
      // One match: no chart, the rotation(s) it started in.
      const used = values.flatMap((value, i) => (value > 0 ? [{ label: labels[i], value }] : [])).sort((a, b) => b.value - a.value);
      parts.push(svgText(left, y + 8, table.columns[column] ?? '', 8, true, theme.ink));
      const written = used.length === 1 ? used[0].label : used.map((entry) => `${entry.label} (${entry.value})`).join(' · ');
      parts.push(svgText(left, y + 34, written || '-', used.length === 1 ? 24 : 13, true, highlight));
      return;
    }
    const { bars, tieBrokenBy } = highestBars(values, column === 1 ? recent?.serve : recent?.receive);
    const note = tieBrokenBy !== undefined && recent
      ? t(recent.matches === 1 ? 'teamStartsTieNoteOne' : 'teamStartsTieNote', { rotation: labels[tieBrokenBy], n: recent.matches })
      : '';
    parts.push(bookletBarChart(left, y, chartWidth, chartHeight - 10, table.columns[column] ?? '', labels, values, max, bars, note, { bar, highlight, ink: theme.ink }));
  });
  noteLines.forEach((line, i) => parts.push(svgText(x, y + height - noteLines.length * 8 + 6 + i * 8, line, 6, false, theme.muted)));
  return parts.join('');
}
/** Servers printed with their serve chart: the coach's choice, else the six main ones (or all, old switch). */
export function chartedServerKeys(booklet: Partial<OpponentReportBooklet> | undefined, servers: ReportView['serve']['servers']): string[] {
  const drawable = servers.filter((server) => server.hasDirections).map((server) => server.player.key);
  if (booklet?.serveChartKeys) return drawable.filter((key) => booklet.serveChartKeys!.includes(key));
  return booklet?.includeServeReserves ? drawable : drawable.slice(0, 6);
}
const serverKeyOf = (pieceId: string) => pieceId.slice('serve:'.length);

/** Staff note of "Back to the same attacker?" when two or more setters share it. */
export const SETTER_REPEAT_MERGED_NOTE_ID = 'setter-repeat:lines';
/** Heading of one setter's section on the shared page: the setter's name, or the title the coach wrote. */
const repeatSectionTitle = (piece: ResolvedBoardPiece) => piece.sectionTitle ?? piece.title;
type SetterGroup = ReportView['setter']['groups'][number];
/** Setters in print order: most touches of every skill first, then most sets. */
export function rankSetterGroups<G extends Pick<SetterGroup, 'player' | 'attempts' | 'touches'>>(groups: readonly G[]): G[] {
  return [...groups].sort((a, b) => (b.touches ?? b.attempts ?? 0) - (a.touches ?? a.attempts ?? 0)
    || (b.attempts ?? 0) - (a.attempts ?? 0) || a.player.key.localeCompare(b.player.key));
}
/** Setters printed with charts: the coach's choice, else every setter (old switch) or the first one. */
export function chartedSetterKeys(booklet: Partial<OpponentReportBooklet> | undefined, groups: readonly Pick<SetterGroup, 'player' | 'attempts' | 'touches'>[]): string[] {
  const ranked = rankSetterGroups(groups).map((group) => group.player.key);
  if (booklet?.setterChartKeys) return ranked.filter((key) => booklet.setterChartKeys!.includes(key));
  return booklet?.includeSecondSetter ? ranked : ranked.slice(0, 1);
}
/** Where a card of a grid goes: page, row and column, and how many rows of band headings sit above it on its page. */
interface GridSlot { page: number; row: number; col: number; headings: number; /** First card of its band on this page: the band heading is written above it. */ bandStart: boolean; /** Courts in its band. */ bandSize: number }

/**
 * Lays out cards grouped in bands (runs of cards with the same key) on pages of `columns` x `rows`.
 * A band of several courts starts a new row and keeps its rows on one page when they fit; bands of
 * one court (several rotations summed) sit side by side, and the parts of a view drawn separately
 * (one court per base) start on a row of their own. Every band gets a heading above its first card,
 * in a strip shared by the bands that start on the same row.
 */
export function placeBandCards(bandKeys: ReadonlyArray<string | undefined>, columns: number, rows: number): GridSlot[] {
  const bands: Array<{ size: number; key: string | undefined }> = [];
  bandKeys.forEach((key, index) => {
    if (index > 0 && key !== undefined && key === bandKeys[index - 1]) bands[bands.length - 1].size += 1;
    else bands.push({ size: 1, key });
  });
  const slots: GridSlot[] = [];
  let page = 0, row = 0, col = 0, headings = 0, rowHasHeading = false, previousSize = 0, previousKey: string | undefined;
  const nextRow = () => { row += 1; col = 0; rowHasHeading = false; };
  const nextPage = () => { page += 1; row = 0; col = 0; headings = 0; rowHasHeading = false; };
  // The parts of one split view stay together; another view, or its parts, starts a new row.
  const viewOf = (key: string | undefined) => (key === undefined ? undefined : splitViewParentId(key) ?? key);
  const isPart = (key: string | undefined) => key !== undefined && splitViewParentId(key) !== null;
  for (const { size, key } of bands) {
    const otherSplitView = (isPart(key) || isPart(previousKey)) && viewOf(key) !== viewOf(previousKey);
    if (col > 0 && (size > 1 || previousSize > 1 || col === columns || otherSplitView)) nextRow();
    const neededRows = Math.ceil(size / columns);
    if (row >= rows || (row > 0 && row + neededRows > rows && neededRows <= rows)) nextPage();
    for (let index = 0; index < size; index += 1) {
      if (col === columns) nextRow();
      if (row === rows) nextPage();
      // The heading is repeated when a band longer than a page goes on.
      const bandStart = index === 0 || (row === 0 && col === 0);
      if (bandStart && !rowHasHeading) { headings += 1; rowHasHeading = true; }
      slots.push({ page, row, col, headings, bandStart, bandSize: size });
      col += 1;
    }
    previousSize = size;
    previousKey = key;
  }
  return slots;
}

interface Card { title: string; court?: ResolvedBoardCourt; body?: string; bandKey?: string; descriptionBelow?: boolean; /** The court drawing prints the label itself: no heading above it. */ titleInCourt?: boolean; /** The court says the same in other words (its summed rotations): the title is left out on a page of three or four rows, where the court needs the room. */ titleWhenRoomy?: boolean; descriptionLineLimit?: number; /** Number of this card's cell on the video page, printed as a small play mark. */ videoNumber?: number; note?: { id: string; body: string; style?: OpponentReportNoteStyle; /** Style of parts of the body (made on this very text). */ runs?: OpponentReportNoteRuns } }
export interface ReportStaffNote { id: string; title: string; body: string }
/** Where a card with a note box was printed: for the "as printed" preview in the editor. */
export interface ReportNoteCard {
  /** Note id (`<piece id>:note`), as in the staff notes. */
  id: string;
  /** Index of the page in `pages`. */
  page: number;
  /** The card's rectangle on the page (court, note box and the text under them). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The whole note fits in the box. */
  fits: boolean;
  /** Lines of the whole note, and lines the box can hold. */
  lines: number;
  capacity: number;
}
export interface ReportBookletPlan {
  noteCards?: ReportNoteCard[];
  staffNotes?: ReportStaffNote[];
  pages: string[];
  /** Clickable areas by page (index into `pages`), for the PDF. */
  links?: Array<BookletLink & { page: number }>;
  width?: number;
  height?: number;
  contentPages: number;
  paddingPages: number;
  sheets: number;
  format: OpponentReportBooklet;
}

export interface ReportBookletOptions {
  a4?: boolean;
  matchLines?: string[];
  theme?: PrintTheme;
  logo?: string | null;
  /**
   * Athlete photos by report player key (PNG or JPEG data URLs), drawn in the line-up cells of the Team page;
   * an athlete with none gets the drawing of the role. Left out of the pages of the share link.
   */
  athletePhotos?: ReadonlyMap<string, string>;
}

/** Same plan drives the source-selection count, preview, A5 PDF and A4 imposition. */
/** The defence-dots caption of a court, wrapped to two lines at most (none without dots). */
function defenseCaptionLines(court: ResolvedBoardCourt | undefined, width: number): string[] {
  if (!court?.defenseCaption) return [];
  const lines = wrapBookletText(court.defenseCaption, width - 8, 6);
  return lines.length > 2 ? [lines[0], `${lines[1]}…`] : lines;
}

export function buildReportBooklet(report: OpponentReport, view: ReportView, t: ViewT, sampleLine = '', options: ReportBookletOptions = {}): ReportBookletPlan {
  const theme = options.theme ?? activePrintTheme(report.booklet?.printTheme);
  // The club logo sits at the right of the band; titles leave it room.
  const logo = options.logo !== undefined ? options.logo : report.booklet?.hideClubLogo ? null : readPrintLogo();
  const text = (x: number, y: number, value: string, size = 8, bold = false, fill = theme.ink) => svgText(x, y, value, size, bold, fill);
  // A play triangle (a shape: the printed font may lack the character) and the number of a cell on the video page.
  const markTriangle = (size: number) => size * 0.72;
  const videoMarkWidth = (n: number, size: number) => markTriangle(size) * 0.9 + 1.5 + bookletTextWidth(String(n), size);
  const videoMark = (x: number, baseline: number, n: number, size: number) => {
    const h = markTriangle(size), w = h * 0.9, top = baseline - h, f = (value: number) => Number(value.toFixed(2));
    return `<path d="M${f(x)} ${f(top)}L${f(x + w)} ${f(top + h / 2)}L${f(x)} ${f(top + h)}Z" fill="${theme.accent}" data-video-mark="${n}"/>${text(f(x + w + 1.5), baseline, String(n), size, true, theme.accent)}`;
  };
  // Legends: the frame and its words follow the theme; the coloured symbols keep their meaning.
  const legend = (svg: string) => theme.id === 'ovs' ? svg : svg
    .replaceAll('fill="#f8fafc" stroke="#cbd5e1"', `fill="${theme.soft}" stroke="${theme.border}"`)
    .replaceAll('fill="#1e293b"', `fill="${theme.ink}"`)
    .replaceAll('fill="#475569"', `fill="${theme.muted}"`);
  const lines = (x: number, y: number, value: string, width: number, size = 8): string[] => wrapBookletText(value, width, size).map((line, i) => text(x, y + i * size * 1.4, line, size));
  const a4 = options.a4 === true;
  const pageWidth = a4 ? 595.276 : BOOKLET_WIDTH;
  const pageHeight = a4 ? 841.89 : BOOKLET_HEIGHT;
  const WIDTH = pageWidth - M * 2, BOTTOM = pageHeight - 37;
  const titleWidth = logo ? WIDTH - 60 : WIDTH;
  // Only usable pictures; the share link never gets any (see buildSharedReportBooklet).
  const athletePhotos = options.athletePhotos && new Map([...options.athletePhotos].filter(([, photo]) => isAthletePhoto(photo)));
  const logoImage = logo ? `<image href="${logo}" x="${pageWidth - M - 52}" y="7" width="52" height="52" preserveAspectRatio="xMaxYMid meet"/>` : '';
  const settings = { ...DEFAULT_BOOKLET, ...report.booklet };
  const compact = !a4 && (settings.format === 'compact' || settings.format === 'custom' && settings.base === 'compact');
  const custom = settings.format === 'custom';
  const catalog = buildBoardPieceCatalog(report, view, t);
  const pages: Page[] = [];
  const deferred: Array<{ id?: string; title: string; body: string; inBox?: boolean }> = [];
  // Notes printed in full in the box beside their court: still editable, not repeated in the staff notes.
  const notesInBox = new Set<string>();
  const noteCards: Array<Omit<ReportNoteCard, 'page'> & { page: Page }> = [];
  let component: OpponentReportComponentId = 'keys';
  const add = (title: string): Page => { const page = { title, elements: [] as string[], component }; pages.push(page); return page; };
  /**
   * A note with its own look in the pages of notes: its heading in the plain text, then its lines as the
   * coach styled them (size, weight, colour, alignment, parts with their own look), the same lines as in the
   * box beside a court. A line never goes below the margin: what does not fit continues on the next page.
   */
  const styledProseLines = (body: string, look: NoteLook, width: number): Array<{ height: number; draw: (x: number, baseline: number) => string }> => {
    const style = look.style;
    const size = 8.5 * NOTE_SIZE_SCALE[noteSizeOf(style)];
    const rich = noteRunsFor(look.runs, body);
    if (rich) {
      const laid = layoutNoteRuns(rich, style, size, width, UBUNTU_MEASURE_SAFETY, bookletTextWidth);
      return laid.map((line) => ({ height: line.size * 1.41, draw: (x, baseline) => styledNoteRunLine(line, x, width, baseline - 8.5 + line.size, paragraphAlignOf(style, line.paragraph), theme.ink, line.endsParagraph) }));
    }
    const measure = style ? styledUbuntuMeasure(style, UBUNTU_MEASURE_SAFETY, bookletTextWidth) : ubuntuTextWidth;
    return wrapNoteParagraphs(body, width, size, measure).map((line) => ({
      height: size * 1.41,
      draw: (x, baseline) => styledNoteLine(line.text, x, width, baseline - 8.5 + size, size, { ...style, align: paragraphAlignOf(style, line.paragraph) }, measure, theme.ink, line.ends),
    }));
  };
  const prose = (title: string, paragraphs: Array<{ body: string; primary?: boolean; label?: string; /** The text as the coach styled it: `heading` (may be empty) printed plain above `body`. */ styled?: { heading: string; look: NoteLook } }>) => {
    let page = add(title), y = TOP;
    for (const paragraph of paragraphs) {
      if (paragraph.styled) {
        const blockWidth = WIDTH - 18;
        // A block with a label (the priorities) has it above the text and a tint behind, as the plain ones.
        const top = paragraph.label ? 27 : 15, bottomPad = paragraph.label ? 25 : 16;
        const lines = [
          ...(paragraph.styled.heading ? wrapBookletText(paragraph.styled.heading, blockWidth, 8.5).map((line) => ({ height: 12, draw: (x: number, baseline: number) => text(x, baseline, line, 8.5) })) : []),
          ...styledProseLines(paragraph.body, paragraph.styled.look, blockWidth),
        ];
        let next = 0, firstBlock = true;
        while (next < lines.length) {
          // As many lines as fit below the last note; a page that is still empty takes at least one.
          let used = 0, count = 0;
          while (next + count < lines.length && y + bottomPad + used + lines[next + count].height <= BOTTOM - 8) { used += lines[next + count].height; count += 1; }
          if (count === 0) {
            if (y > TOP) { page = add(title); y = TOP; continue; }
            used = lines[next].height; count = 1;
          }
          const height = Math.max(34, used + bottomPad);
          if (paragraph.primary) page.elements.push(`<rect x="${M}" y="${y}" width="${WIDTH}" height="${height}" rx="5" fill="${theme.accentSoft}"/>`);
          if (paragraph.label && firstBlock) page.elements.push(text(M + 8, y + 13, paragraph.label, 8, true, theme.accent));
          let baseline = y + top;
          for (const line of lines.slice(next, next + count)) { page.elements.push(line.draw(M + 8, baseline)); baseline += line.height; }
          y += height + 8;
          next += count;
          firstBlock = false;
          if (next < lines.length) { page = add(title); y = TOP; }
        }
        continue;
      }
      const content = wrapBookletText(paragraph.body, WIDTH - 18, 8.5);
      const capacity = Math.floor((BOTTOM - TOP - 32) / 12);
      for (let offset = 0; offset < Math.max(1, content.length); offset += capacity) {
        const section = content.slice(offset, offset + capacity);
        const height = Math.max(34, section.length * 12 + (paragraph.label ? 25 : 16));
        if (y + height > BOTTOM) { page = add(title); y = TOP; }
        if (paragraph.primary) page.elements.push(`<rect x="${M}" y="${y}" width="${WIDTH}" height="${height}" rx="5" fill="${theme.accentSoft}"/>`);
        if (paragraph.label) page.elements.push(text(M + 8, y + 13, paragraph.label, 8, true, theme.accent));
        const baseline = y + (paragraph.label ? 27 : 15);
        page.elements.push(...section.map((line, index) => text(M + 8, baseline + index * 12, line, 8.5)));
        y += height + 8;
      }
    }
  };
  const grids = (title: string, cards: Card[], columns: number, rows: number, bottom = BOTTOM, legend = '', bandHeadings?: Record<string, string>) => {
    const legendLines = legend ? wrapBookletText(legend, WIDTH, 6) : [];
    const top = TOP + (legendLines.length ? legendLines.length * 8 + 6 : 0);
    const capacity = columns * rows;
    if (!cards.length) { prose(title, [{ body: t('bookletMissing') }]); return; }
    const cw = (WIDTH - (columns - 1) * 10) / columns;
    // Plain grids fill the page card by card; grids with band headings are laid out band by band.
    const slots: GridSlot[] = bandHeadings
      ? placeBandCards(cards.map((card) => card.bandKey), columns, rows)
      : cards.map((_, i) => ({ page: Math.floor(i / capacity), row: Math.floor((i % capacity) / columns), col: i % columns, headings: 0, bandStart: false, bandSize: 0 }));
    const pageCount = slots[slots.length - 1].page + 1;
    // A page that goes on from a fuller one (one court, or one row, left over) keeps the rows of the
    // fullest page: its courts come out the same size as the courts before them, never larger.
    const rowsOf = (pageIndex: number) => Math.max(0, ...slots.filter((slot) => slot.page === pageIndex).map((slot) => slot.row + 1));
    const fullestRows = Math.max(...Array.from({ length: pageCount }, (_, pageIndex) => rowsOf(pageIndex)));
    for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
      const page = add(title);
      page.elements.push(...legendLines.map((line, i) => text(M, TOP + 6 + i * 8, line, 6)));
      const placed = cards.map((card, index) => ({ card, slot: slots[index], next: slots[index + 1] })).filter((entry) => entry.slot.page === pageIndex);
      // Bands of six courts (one per rotation): four rows a page with room for two headings, as always.
      // Any other page (fewer rotations, rotations summed in one court) gives its rows the height they
      // can use, up to a court as wide as its column, and its headings the lines they need.
      const sixCourtBands = !bandHeadings || placed.every((entry) => entry.slot.bandSize === columns * 2);
      const usedRows = Math.max(...placed.map((entry) => entry.slot.row)) + 1;
      // The heading above the first card of a band. A band of one court may share its row: its heading
      // wraps on two lines within the card's width, so the end of it (the base, K1) stays readable.
      const headingLines = placed.map(({ card, slot, next }) => {
        const heading = bandHeadings && card.bandKey && slot.bandStart ? bandHeadings[card.bandKey] : undefined;
        if (!heading) return [];
        if (slot.bandSize !== 1) return [heading];
        const sharesRow = next?.page === slot.page && next.row === slot.row;
        // A heading that carries the play mark of its first court leaves it room.
        const markRoom = card.videoNumber ? videoMarkWidth(card.videoNumber, 8) + 6 : 0;
        const wrapped = wrapBookletText(heading, (sharesRow ? cw - 4 : WIDTH - slot.col * (cw + 10)) - markRoom, 8);
        return wrapped.length > 2 ? [wrapped[0], `${wrapped[1]}…`] : wrapped;
      });
      // Height of the strip of headings above each row: 16 points, 9 more for a second line.
      const stripHeights = Array.from({ length: usedRows }, (_, row) => {
        const inRow = placed.flatMap((entry, i) => (entry.slot.row === row && entry.slot.bandStart ? [headingLines[i].length] : []));
        return inRow.length ? 16 + (Math.max(1, ...inRow) - 1) * 9 : 0;
      });
      const stripsAbove = (row: number) => stripHeights.slice(0, row + 1).reduce((total, height) => total + height, 0);
      const ch = sixCourtBands
        ? (bottom - top - (rows - 1) * 10 - (bandHeadings ? 32 : 0)) / rows
        : Math.min(cw * 1.125 + 60, (bottom - top - (fullestRows - 1) * 10 - stripsAbove(usedRows - 1)) / fullestRows);
      // What each card puts above and below its court. The cards of one row share the largest of
      // each, so their courts come out the same size at the same height and their captions end level.
      const cardRoom = placed.map(({ card }) => {
        const markRoom = card.videoNumber ? videoMarkWidth(card.videoNumber, 7.2) + 4 : 0;
        const fullLabel = card.titleInCourt || (card.titleWhenRoomy && usedRows > 2) ? [] : wrapBookletText(card.title, cw - 10 - markRoom, 7.2);
        const labelCount = Math.min(fullLabel.length, 3);
        if (!card.court) return { labelCount, sampleCount: 0 };
        const sample = columns === 1 && card.body ? '' : card.body ?? card.court.sample ?? '';
        const sampleLines = wrapBookletText(sample, cw - 8, 6);
        const maxLines = card.descriptionBelow ? Math.min(card.descriptionLineLimit ?? Infinity, Math.max(3, Math.floor((ch - labelCount * 10 - 80) / 8))) : 3;
        const sampleCount = (sampleLines.length <= maxLines ? sampleLines.length : card.descriptionBelow ? maxLines : 0)
          + defenseCaptionLines(card.court, cw).length;
        return { labelCount, sampleCount };
      });
      const rowRoom = (row: number) => {
        const inRow = cardRoom.filter((_, i) => placed[i].slot.row === row);
        return { labelCount: Math.max(0, ...inRow.map((room) => room.labelCount)), sampleCount: Math.max(0, ...inRow.map((room) => room.sampleCount)) };
      };
      placed.forEach(({ card, slot }, i) => {
        const shared = rowRoom(slot.row);
        const x = M + slot.col * (cw + 10), y = top + slot.row * (ch + 10) + (bandHeadings ? stripsAbove(slot.row) : 0);
        const lastLine = headingLines[i].length - 1;
        headingLines[i].forEach((line, j) => page.elements.push(text(x, y - 4 - (lastLine - j) * 9, line, 8, true, theme.accent)));
        // The play mark takes only its own width at the end of the title row, never extra height.
        const markRoom = card.videoNumber ? videoMarkWidth(card.videoNumber, 7.2) + 4 : 0;
        const fullLabel = card.titleInCourt || (card.titleWhenRoomy && usedRows > 2) ? [] : wrapBookletText(card.title, cw - 10 - markRoom, 7.2);
        const labelLines = fullLabel.length > 3 ? fullLabel.slice(0, 2).concat(['…']) : fullLabel;
        if (fullLabel.length > 3) deferred.push({ title: t('bookletNotes'), body: card.title });
        const headingHeight = labelLines.length * 10;
        page.elements.push(...labelLines.map((line, j) => text(x + 4, y + 10 + j * 10, line, 7.2, true)));
        if (card.videoNumber) {
          if (labelLines.length) page.elements.push(videoMark(x + cw - markRoom + 2, y + 10, card.videoNumber, 7.2));
          // No title row: after the band heading above the court, else in the card's top margin.
          else if (headingLines[i].length) page.elements.push(videoMark(x + bookletTextWidth(headingLines[i][lastLine], 8) * 1.08 + 5, y - 4, card.videoNumber, 8));
          else page.elements.push(videoMark(x + cw - videoMarkWidth(card.videoNumber, 6) - 2, y + 3, card.videoNumber, 6));
        }
        if (card.court) {
          const sideText = columns === 1 && card.body;
          const svgWidth = sideText ? Math.min(a4 ? 210 : 150, cw * .42) : cw;
          const sample = sideText ? '' : card.body ?? card.court.sample ?? '';
          // Long samples/notes continue on their own page rather than shrinking the SVG.
          const sampleLines = wrapBookletText(sample, cw - 8, 6);
          const maxLines = card.descriptionBelow ? Math.min(card.descriptionLineLimit ?? Infinity, Math.max(3, Math.floor((ch - headingHeight - 80) / 8))) : 3;
          const visibleSample = [
            ...(sampleLines.length <= maxLines ? sampleLines : card.descriptionBelow ? [...sampleLines.slice(0, maxLines - 1), '…'] : []),
            ...defenseCaptionLines(card.court, cw),
          ];
          if (sample && sampleLines.length > maxLines) deferred.push({ title: card.title, body: sample });
          const courtTop = shared.labelCount * 10;
          const sampleShift = card.descriptionBelow ? Math.max(0, shared.sampleCount - visibleSample.length) * 8 : 0;
          const availableHeight = Math.max(20, ch - courtTop - Math.max(visibleSample.length, shared.sampleCount) * 8 - 10);
          const vb = card.court.svg.match(/viewBox=["']([^"']+)["']/)?.[1].split(/[ ,]+/).map(Number);
          const aspect = Math.max(1, vb?.[2] ?? 240) / (vb?.[3] ?? 254);
          // A note sits in a box beside the court, which keeps its size unless the free space is too narrow.
          const minBox = a4 ? 100 : 72;
          const courtWidth = card.note && card.descriptionBelow ? Math.min(cw - minBox - 6, availableHeight * aspect) : svgWidth;
          const drawingHeight = card.descriptionBelow ? Math.min(availableHeight, courtWidth / aspect) : availableHeight;
          // The text under the court stays level with the cards beside it, which have no note.
          const rowHeight = card.descriptionBelow ? Math.min(availableHeight, svgWidth / aspect) : availableHeight;
          page.elements.push(fitBookletCourt(card.court.svg, x, y + courtTop + 4, courtWidth, drawingHeight, `p${pages.length}c${i}`));
          if (card.note && card.descriptionBelow) {
            const boxX = x + courtWidth + 6, boxY = y + courtTop + 4, boxWidth = cw - courtWidth - 6, boxHeight = Math.max(drawingHeight, rowHeight);
            // Same padding on both sides; the note wraps with the real widths of the printed font.
            // The coach's style changes the size, the weight and the slant: the measure follows the printed face.
            const style = card.note.style;
            const size = (a4 ? 7 : 6) * NOTE_SIZE_SCALE[noteSizeOf(style)], step = size * 1.35, pad = NOTE_BOX_PAD;
            const measure = style ? styledUbuntuMeasure(style, UBUNTU_MEASURE_SAFETY, bookletTextWidth) : ubuntuTextWidth;
            if (card.note.runs) {
              // Parts of the note with their own look: each line is as high as its largest part.
              const laid = layoutNoteRuns(card.note.runs, style, size, boxWidth - 2 * pad, UBUNTU_MEASURE_SAFETY, bookletTextWidth);
              const lineStep = (line: NoteLayoutLine) => line.size * 1.35;
              const room = boxHeight - 6;
              let used = 0, capacity = 0;
              for (const line of laid) { if (used + lineStep(line) > room) break; used += lineStep(line); capacity += 1; }
              capacity = Math.max(1, capacity);
              const fits = laid.length <= capacity;
              if (fits) notesInBox.add(card.note.id);
              noteCards.push({ id: card.note.id, page, x, y, width: cw, height: ch, fits, lines: laid.length, capacity });
              page.elements.push(`<rect x="${boxX}" y="${boxY}" width="${boxWidth}" height="${boxHeight}" rx="3" fill="${theme.soft}" stroke="${theme.border}" stroke-width=".6" data-court-note="${xml(card.note.id)}"/>`);
              // A longer note shows its start and continues, whole, in the staff notes.
              const shown = fits ? laid : [...laid.slice(0, capacity - 1), { segments: [{ text: '…', bold: false, italic: false, underline: false, strike: false, size, width: measure('…', size) / UBUNTU_MEASURE_SAFETY }], width: measure('…', size) / UBUNTU_MEASURE_SAFETY, size, paragraph: Number.MAX_SAFE_INTEGER, endsParagraph: true }];
              let top = boxY + 4;
              shown.forEach((line) => { page.elements.push(styledNoteRunLine(line, boxX + pad, boxWidth - 2 * pad, top + line.size, paragraphAlignOf(style, line.paragraph), theme.ink, line.endsParagraph)); top += lineStep(line); });
            } else {
            const noteLines = wrapNoteParagraphs(card.note.body, boxWidth - 2 * pad, size, measure);
            const capacity = Math.max(1, Math.floor((boxHeight - 6) / step));
            const fits = noteLines.length <= capacity;
            // A longer note shows its start and continues, whole, in the staff notes.
            const shown = fits ? noteLines : [...noteLines.slice(0, capacity - 1), { text: '…', paragraph: Number.MAX_SAFE_INTEGER, ends: true }];
            if (fits) notesInBox.add(card.note.id);
            noteCards.push({ id: card.note.id, page, x, y, width: cw, height: ch, fits, lines: noteLines.length, capacity });
            page.elements.push(`<rect x="${boxX}" y="${boxY}" width="${boxWidth}" height="${boxHeight}" rx="3" fill="${theme.soft}" stroke="${theme.border}" stroke-width=".6" data-court-note="${xml(card.note.id)}"/>`);
            if (!style) page.elements.push(...shown.map((line, j) => text(boxX + pad, boxY + 4 + size + j * step, line.text, size)));
            else page.elements.push(...shown.map((line, j) => styledNoteLine(line.text, boxX + pad, boxWidth - 2 * pad, boxY + 4 + size + j * step, size, { ...style, align: paragraphAlignOf(style, line.paragraph) }, measure, theme.ink, line.ends)));
            }
          }
          const sampleY = card.descriptionBelow ? y + courtTop + Math.max(drawingHeight, rowHeight) + 12 + sampleShift : y + ch - visibleSample.length * 8;
          visibleSample.forEach((line, j) => page.elements.push(text(x + 4, sampleY + j * 8, line, 6)));
          if (sideText) {
            const bodyLines = wrapBookletText(card.body!, cw - svgWidth - 15, 8);
            if (bodyLines.length * 11.2 > ch - headingHeight - 12) deferred.push({ title: card.title, body: card.body! });
            else page.elements.push(...lines(x + svgWidth + 10, y + headingHeight + 18, card.body!, cw - svgWidth - 15));
          }
        } else if (card.body) deferred.push({ title: card.title, body: card.body });
      });
    }
  };
  /**
   * The Zone analysis pages of the coach's views. Each view is a band: its title, its choices, its
   * courts with their captions right under them. Bands flow down the page and share it when they
   * fit; none is split. A view by rotation takes rows of three courts; views of one court (several
   * rotations summed) sit side by side, drawn larger than a rotation court: two in a row, or three
   * in a row on A4 when there are three or more of them.
   */
  const zoneViewBands = (pieces: readonly ResolvedBoardPiece[]) => {
    const sheetTitle = t('opponentReportSheet_zones');
    const prefix = `${sheetTitle} - `;
    const GAP = 10, BAND_GAP = 14;
    const bands = pieces.map((piece) => {
      const source = zonePageOf.get(report.pieceCopies?.[piece.id] ?? piece.id);
      return {
        piece,
        // The page already says "Zone analysis": the band carries the name of the view.
        heading: piece.title.startsWith(prefix) ? piece.title.slice(prefix.length) : piece.title,
        choices: source?.choices ?? '',
        valuesLegend: source?.valuesLegend ?? '',
        courts: piece.courts ?? [],
      };
    });
    // What the four values and the frames are: once per page when every view shows the same four.
    const sharedLegend = bands.every((band) => band.valuesLegend === bands[0].valuesLegend) ? bands[0].valuesLegend : '';
    const pageLegendLines = sharedLegend ? wrapBookletText(sharedLegend, WIDTH, 6) : [];
    const top = TOP + (pageLegendLines.length ? pageLegendLines.length * 8 + 6 : 0);
    const room = BOTTOM - top;
    // A row holds one band by rotation, or the next bands of one court: two side by side, each half
    // the page wide; on A4 three, a third of the page each, when three or more follow each other
    // (four make two rows of two). The courts of one run are all drawn the same width.
    type Band = (typeof bands)[number];
    const rows: Array<{ bands: Band[]; cells: number }> = [];
    for (let i = 0; i < bands.length;) {
      if (bands[i].courts.length !== 1) { rows.push({ bands: [bands[i]], cells: 1 }); i += 1; continue; }
      let run = 0;
      while (i + run < bands.length && bands[i + run].courts.length === 1) run += 1;
      const cells = a4 && run >= 3 && run !== 4 ? 3 : 2;
      for (let start = 0; start < run; start += cells) rows.push({ bands: bands.slice(i + start, i + Math.min(run, start + cells)), cells });
      i += run;
    }
    const aspectOf = (svg: string) => {
      const vb = svg.match(/viewBox=["']([^"']+)["']/)?.[1].split(/[ ,]+/).map(Number);
      return Math.max(1, vb?.[2] ?? 240) / Math.max(1, vb?.[3] ?? 254);
    };
    /** The caption of a court: three lines at most; a longer one is cut here and goes whole to the notes when drawn. */
    const captionOf = (court: ResolvedBoardCourt, width: number) => {
      const whole = court.sample ? wrapBookletText(court.sample, width - 8, 6) : [];
      const defense = defenseCaptionLines(court, width);
      return whole.length > 3 ? { lines: [...whole.slice(0, 2), '…', ...defense], cut: true } : { lines: [...whole, ...defense], cut: false };
    };
    /** The title of a band (three lines at most, the rest goes to the notes) and its choices, wrapped. */
    const wording = (band: Band, textWidth: number) => {
      const headingLines = wrapBookletText(band.heading, textWidth, 8);
      if (headingLines.length > 3) deferred.push({ title: t('bookletNotes'), body: band.piece.title });
      // The third line makes room for the ellipsis, so it stays within the band.
      let last = headingLines[2] ?? '';
      while (headingLines.length > 3 && last && bookletTextWidth(`${last}…`, 8) > textWidth) last = last.slice(0, -1).trimEnd();
      const heading = headingLines.length > 3 ? [...headingLines.slice(0, 2), `${last}…`] : headingLines;
      const legend = wrapBookletText(sharedLegend ? band.choices : [band.choices, band.valuesLegend].filter(Boolean).join('. '), textWidth, 6);
      return { heading, legend, height: heading.length * 10 + legend.length * 7.5 + 4 };
    };
    /**
     * The courts of a band under `textHeight` of wording (the tallest of its row, so the courts of a
     * row line up). `alone`: the band is the only thing on its page, so its one court may use the page.
     */
    const measure = (band: Band, width: number, columns: number, textHeight: number, shrink = 1, alone = false) => {
      const cell = (width - (columns - 1) * GAP) / columns;
      const courtRows = [];
      for (let start = 0; start < band.courts.length; start += columns) {
        const courts = band.courts.slice(start, start + columns);
        const captions = courts.map((court) => captionOf(court, cell));
        const captionHeight = Math.max(0, ...captions.map((caption) => caption.lines.length)) * 8;
        // A court the coach redrew has no label of its own: it is written above it.
        const label = courts.some((court) => court.drawing) ? 10 : 0;
        const natural = Math.max(...courts.map((court) => cell / aspectOf(court.svg)));
        // A summed court is as tall as lets two rows of them share a page, and never smaller than a rotation court.
        const smallest = Math.max(...courts.map((court) => (WIDTH - 2 * GAP) / 3 / aspectOf(court.svg)));
        const fits = room - textHeight - label - 4 - captionHeight;
        const cap = columns !== 1 ? Infinity : alone ? fits : Math.max(smallest, (room - BAND_GAP) / 2 - textHeight - label - 4 - captionHeight);
        const courtHeight = Math.min(cap, natural) * shrink;
        courtRows.push({ courts, captions, label, courtHeight, height: label + courtHeight + 4 + captionHeight });
      }
      const courtsHeight = courtRows.reduce((sum, row) => sum + row.height, 0) + Math.max(0, courtRows.length - 1) * 6;
      return { cell, courtRows, courtsHeight, height: textHeight + courtsHeight };
    };
    const laidOut = rows.map((row) => {
      const single = row.cells > 1;
      const width = (WIDTH - (row.cells - 1) * GAP) / row.cells;
      const columns = single ? 1 : 3;
      // A court alone in its row: its title and choices may run across the page.
      const textWidth = row.bands.length === 1 ? WIDTH : width;
      const words = row.bands.map((band) => wording(band, textWidth));
      const textHeight = Math.max(...words.map((entry) => entry.height));
      let measured = row.bands.map((band) => measure(band, width, columns, textHeight));
      let height = Math.max(...measured.map((entry) => entry.height));
      // A band taller than a page (never with six courts of the usual shape): its courts are drawn smaller.
      if (height > room) {
        const tallest = measured.reduce((a, b) => (b.height > a.height ? b : a));
        const courtsOnly = tallest.courtRows.reduce((sum, courtRow) => sum + courtRow.courtHeight, 0);
        const shrink = Math.max(0.3, (room - (tallest.height - courtsOnly)) / courtsOnly);
        measured = row.bands.map((band) => measure(band, width, columns, textHeight, shrink));
        height = Math.max(...measured.map((entry) => entry.height));
      }
      return { row, width, columns, words, textHeight, measured, height };
    });
    // Rows flow down the pages; a row never splits.
    const sheets: Array<typeof laidOut> = [];
    let used = 0;
    for (const entry of laidOut) {
      if (!sheets.length || used + entry.height > room + 0.5) { sheets.push([entry]); used = 0; }
      else sheets[sheets.length - 1].push(entry);
      used += entry.height + BAND_GAP;
    }
    // A summed court with a page to itself grows: two thirds of the page wide, as far as the page lets it.
    for (const sheet of sheets) {
      const [only] = sheet;
      if (sheet.length !== 1 || only.row.cells === 1 || only.row.bands.length !== 1) continue;
      only.width = (WIDTH - 2 * GAP) / 3 * 2 + GAP;
      only.measured = [measure(only.row.bands[0], only.width, 1, only.textHeight, 1, true)];
      only.height = only.measured[0].height;
    }
    let rowIndex = 0;
    for (const sheet of sheets) {
      const page = add(sheetTitle);
      page.elements.push(...pageLegendLines.map((line, i) => text(M, TOP + 6 + i * 8, line, 6)));
      let y = top;
      for (const { row, width, columns, words, textHeight, measured, height } of sheet) {
        measured.forEach((layout, bandIndex) => {
          const band = row.bands[bandIndex];
          const x = M + bandIndex * (width + GAP);
          const { heading, legend } = words[bandIndex];
          heading.forEach((line, i) => page.elements.push(text(x, y + 8 + i * 10, line, 8, true, theme.accent)));
          legend.forEach((line, i) => page.elements.push(text(x, y + heading.length * 10 + 6 + i * 7.5, line, 6)));
          let cursor = y + textHeight;
          layout.courtRows.forEach((courtRow, courtRowIndex) => {
            courtRow.courts.forEach((court, col) => {
              const cx = x + col * (layout.cell + GAP);
              const caption = courtRow.captions[col];
              if (caption.cut) deferred.push({ title: `${band.piece.title} · ${court.label}`, body: court.sample ?? '' });
              if (court.drawing) page.elements.push(text(cx + 4, cursor + 8, court.label, 7.2, true));
              // A court held back by its height starts under its title, at the left of its cell, not in the middle of it.
              const drawnWidth = Math.min(layout.cell, courtRow.courtHeight * aspectOf(court.svg));
              page.elements.push(fitBookletCourt(court.svg, cx, cursor + courtRow.label, drawnWidth, courtRow.courtHeight, `p${pages.length}z${rowIndex}b${bandIndex}c${courtRowIndex * columns + col}`));
              caption.lines.forEach((line, j) => page.elements.push(text(cx + 4, cursor + courtRow.label + courtRow.courtHeight + 10 + j * 8, line, 6)));
            });
            cursor += courtRow.height + 6;
          });
        });
        y += height + BAND_GAP;
        rowIndex += 1;
      }
    }
  };
  const rememberNotes = (piece?: ResolvedBoardPiece) => {
    if (piece?.note.trim()) deferred.push({ id: `${piece.id}:note`, title: piece.title, body: piece.note, inBox: notesInBox.has(`${piece.id}:note`) });
    if (piece && report.pieceEdits?.[piece.id]?.subtitle !== undefined && piece.subtitle) deferred.push({ id: `${piece.id}:subtitle`, title: piece.title, body: piece.subtitle });
    if (piece && report.pieceEdits?.[piece.id]?.table && piece.table) deferred.push({ id: `${piece.id}:table`, title: piece.title,
      body: [piece.table.columns.join(' | '), ...piece.table.rows.map(row => row.map(formatViewCell).join(' | '))].join('\n') });
  };
  /** The note of a piece as printed in a box beside its court (the staff-notes text wins over the piece's own). */
  const cardNote = (p: ResolvedBoardPiece) => {
    const id = `${p.id}:note`;
    const body = (report.staffNoteEdits?.[id] ?? p.note).trim();
    const style = normalizeNoteStyle(report.pieceEdits?.[p.id]?.noteStyle);
    // Style of parts of the note counts only while it was made on this very text (a note edited in the staff notes has none).
    const raw = report.staffNoteEdits?.[id] ?? p.note;
    const rich = noteRunsFor(report.pieceEdits?.[p.id]?.noteRuns, raw);
    const trimmed = rich ? trimNoteRuns(rich) : undefined;
    return body ? { id, body, ...(style ? { style } : {}), ...(trimmed?.runs ? { runs: trimmed.runs } : {}) } : undefined;
  };
  const resolvedBoardPieces = resolveBoardPieces(report, view, t);
  const hasBoardSelection = Array.isArray(report.boardPieceIds);
  const boardPieceIdSet = new Set(resolvedBoardPieces.map((p) => p.id));
  const showKeys = !hasBoardSelection || resolvedBoardPieces.some((p) => p.sheetId === 'keys');
  const showServeTargets = !hasBoardSelection || resolvedBoardPieces.some((p) => p.sheetId === 'serveTargets');
  const showSetter = !hasBoardSelection || resolvedBoardPieces.some((p) => p.sheetId === 'setter');

  const keys = catalog.get(PIECE_KEYS_MAIN);
  const legacyItems = report.pieceEdits?.[PIECE_KEYS_MAIN]?.items;
  const printable = legacyItems ? legacyItems.slice(0, 5).map((body, index) => ({ body, index, look: undefined as NoteLook | undefined })) : view.keys.slice(0, 5).flatMap((key, index) => {
    if (index >= 3 && key.includeInPrint === false) return [];
    const body = key.text + (key.sample !== undefined ? ` (${key.sampleText ?? t('opponentReportKeySample', { n: key.sample })})` : '');
    // Parts with their own look were made on the text of the priority; the sample after it prints as usual.
    const parts = noteRunsFor(key.runs, key.text);
    const style = normalizeNoteStyle(key.style);
    const look: NoteLook | undefined = style || parts ? { ...(style ? { style } : {}), ...(parts ? { runs: { text: body, runs: parts.runs } } : {}) } : undefined;
    return [{ body, index, look }];
  });
  // Reaction after a conceded break: a short block under the priorities in every layout.
  const breakReaction = catalog.get(PIECE_OVERVIEW_BREAK_REACTION);
  const breakTable = breakReaction?.table ?? view.overview.breakReaction;
  const breakLines = breakTable.rows
    .filter((row) => row[1] && formatViewCell(row[1]) !== '-')
    .map((row) => `${formatViewCell(row[0])}: ${formatViewCell(row[1])}${row[2] ? ` (${formatViewCell(row[2])})` : ''}`);
  // Team indicators: one compact line per phase, under the priorities.
  const indicatorRows = view.overview.teamIndicators.rows.filter((row) => formatViewCell(row[1]) !== '-');
  const indicatorBody = [indicatorRows.slice(0, 4), indicatorRows.slice(4)]
    .map((group) => group.map((row) => `${formatViewCell(row[0])} ${formatViewCell(row[1])}`).join(' · '))
    .filter(Boolean).join('\n');
  // "Team": the athletes who played, then the sets started in each rotation as two bar charts.
  const teamRoster = resolvedBoardPieces.find((p) => p.id === PIECE_TEAM_ROSTER);
  const teamStarts = resolvedBoardPieces.find((p) => p.id === PIECE_TEAM_STARTS);
  const teamLineup = resolvedBoardPieces.find((p) => p.id === PIECE_TEAM_LINEUP);
  const teamStarters = resolvedBoardPieces.find((p) => p.id === PIECE_TEAM_STARTERS);
  if (teamRoster?.table || teamStarts?.table || teamLineup?.lineupCells || teamStarters?.table) {
    component = 'team';
    if (teamRoster?.table || teamStarts?.table) {
    const page = add(t('teamPageTitle', { team: report.opponent.name }));
    const chartBlock = teamStarts?.table ? (a4 ? 190 : 150) : 0;
    let y = TOP;
    if (teamRoster?.table) {
      page.elements.push(text(M, y + 10, teamRoster.title, 10, true));
      y += 18;
      const headers = teamRoster.table.columns;
      y += 9;
      const size = a4 ? 9 : 8, step = size * 1.45;
      const rows = teamRoster.table.rows.map((row) => row.map(formatViewCell));
      const perColumn = Math.max(1, Math.floor((BOTTOM - chartBlock - y - 6) / step));
      const columns = rows.length > perColumn ? 2 : 1;
      const columnWidth = columns === 2 ? (WIDTH - 12) / 2 : WIDTH;
      const shown = rows.slice(0, perColumn * columns);
      shown.forEach((row, i) => {
        const x = M + Math.floor(i / perColumn) * (columnWidth + 12), rowY = y + (i % perColumn) * step + size;
        // Same look as the other tables of the printed reports: a band in the theme colour, light stripes.
        if (i % perColumn % 2 === 1) page.elements.push(`<rect x="${x}" y="${rowY - size - 1}" width="${columnWidth}" height="${step}" fill="${theme.soft}"/>`);
        page.elements.push(text(x + 2, rowY, row[0] ?? '', size, true, theme.accent));
        const nameX = x + size * 2.6, nameWidth = Math.min(columnWidth * 0.5, size * 20) - size * 2.6;
        const roleX = nameX + nameWidth + 6, roleWidth = Math.min(size * 11, columnWidth - (roleX - x) - size * 3);
        page.elements.push(text(nameX, rowY, wrapBookletText(row[1] ?? '', nameWidth, size)[0] ?? '', size));
        page.elements.push(text(roleX, rowY, wrapBookletText(row[2] ?? '', roleWidth, size)[0] ?? '', size, false, theme.muted));
        const matchesX = roleX + roleWidth + size * 4;
        if (i % perColumn === 0) {
          // Column headings above each column of athletes.
          const headingY = y - 3;
          page.elements.push(`<rect x="${x}" y="${y - 12}" width="${columnWidth}" height="12" fill="${theme.primary}"/>`);
          [[x + 2, headers[0]], [nameX, headers[1]], [roleX, headers[2]]].forEach(([left, label]) => { if (label) page.elements.push(text(left as number, headingY, label as string, 6.5, true, theme.onPrimary)); });
          if (headers[3]) page.elements.push(`<text x="${matchesX}" y="${headingY}" font-size="6.5" font-weight="bold" fill="${theme.onPrimary}" text-anchor="end">${xml(headers[3])}</text>`);
        }
        if (row[3]) page.elements.push(`<text x="${matchesX}" y="${rowY}" font-size="${size}" fill="${theme.ink}" text-anchor="end">${xml(row[3])}</text>`);
      });
      if (rows.length > shown.length) deferred.push({ title: teamRoster.title, body: rows.slice(shown.length).map((row) => row.filter(Boolean).join(' ')).join('\n') });
      rememberNotes(teamRoster);
    }
    if (teamStarts?.table) {
      const top = BOTTOM - chartBlock + 8;
      page.elements.push(text(M, top, teamStarts.title, 10, true));
      page.elements.push(teamStartsElements(M, top + 8, WIDTH, BOTTOM - top - 8, teamStarts, view.team, report.pieceEdits?.[PIECE_TEAM_STARTS]?.chartColors, t, theme));
      rememberNotes(teamStarts);
    }
    }
    // Second page: the most used line-up drawn by zone (setter in zone 1), then the starters' statistics.
    if (teamLineup?.lineupCells || teamStarters?.table) {
      const second = add(t('teamPageTitle', { team: report.opponent.name }));
      let top = TOP;
      if (teamLineup?.lineupCells) {
        second.elements.push(text(M, top + 10, teamLineup.title, 10, true));
        top += 18;
        const cells = teamLineup.lineupCells, labels = teamLineup.lineupLabels ?? [];
        const gap = 6, cellWidth = (WIDTH - 12) / 3;
        const caption = wrapBookletText(teamLineup.subtitle ?? '', WIDTH, 6);
        const liberoCells = [6, 7].filter((index) => (cells[index] ?? []).length > 0);
        const rows = 2 + (liberoCells.length ? 1 : 0);
        // Taller cells for the portraits, as long as the starters' table below still fits on the page.
        const startersStep = (a4 ? 8 : 7) * 1.6;
        const startersHeight = teamStarters?.table ? 26 + (teamStarters.table.rows.length + 1) * startersStep + 4 : 0;
        const room = BOTTOM - top - 6 - rows * gap - 10 - caption.length * 8 - startersHeight;
        const cellHeight = lineupCellHeight(a4, room, rows);
        // The net above the front row: zones 4, 3, 2 in front, 5, 6, 1 behind; the liberos below.
        second.elements.push(`<line x1="${M}" y1="${top}" x2="${M + WIDTH}" y2="${top}" stroke="${theme.ink}" stroke-width="2"/>`);
        const portrait = (athlete: { key: string; pose?: AthletePose }, x: number, y: number, size: number, id: string) => {
          const photo = athletePhotos?.get(athlete.key);
          const frame = (fill: string) => `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="3" fill="${fill}" stroke="${theme.border}" stroke-width=".6"/>`;
          if (photo) {
            second.elements.push(`<defs><clipPath id="${id}"><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="3"/></clipPath></defs>`);
            second.elements.push(`<image href="${photo}" x="${x}" y="${y}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})" data-athlete-photo="1"/>`);
            second.elements.push(frame('none'));
          } else {
            second.elements.push(frame('#fff'));
            second.elements.push(bookletSilhouette(athlete.pose ?? 'attacker', x, y, size, theme.ink));
          }
        };
        const drawCell = (index: number, x: number, y: number) => {
          const athletes = cells[index] ?? [];
          second.elements.push(`<rect x="${x}" y="${y}" width="${cellWidth}" height="${cellHeight}" rx="4" fill="${theme.soft}" stroke="${theme.border}" stroke-width=".8"/>`);
          const label = index < 6 ? `${t('teamColZone')} ${labels[index] ?? index + 1}` : labels[index] ?? 'L';
          second.elements.push(`<text x="${x + cellWidth - 4}" y="${y + 9}" font-size="6" fill="${theme.muted}" text-anchor="end">${xml(label)}</text>`);
          // Two athletes share the cell side by side, in the order the coach chose.
          const part = cellWidth / Math.max(1, athletes.length);
          const shared = athletes.length > 1;
          const fullNameSize = shared ? (a4 ? 8 : 7) : (a4 ? 9 : 8), figureStep = 7.5;
          const bottom = y + cellHeight - 5, lastFigure = bottom - 8;
          let size = lineupPortraitSize(a4, athletes.length, cellHeight);
          const largest = size;
          const labelLeft = x + cellWidth - 4 - bookletTextWidth(label, 6);
          // In a shared cell the role is written beside the portrait: it must stay in its column and clear the zone label.
          const roleClashAt = (n: number, portrait: number) => {
            const left = x + n * part;
            const limit = n === athletes.length - 1 ? labelLeft - 3 : left + part - 2;
            return left + 4 + portrait + 4 + bookletTextWidth(athletes[n].role, 8) > limit;
          };
          const layout = athletes.map((athlete) => {
            const width = shared ? part - 8 : part - size - 13;
            const name = `#${athlete.jersey} ${athlete.name}`;
            const figures = lineupFigureLines(athlete.figures, width);
            // A word too long for the column is written smaller rather than cut in two.
            let nameSize = fullNameSize;
            while (nameSize > 5.5 && name.split(/\s+/).some((word) => wrapBookletText(word, width, nameSize).length > 1)) nameSize -= 0.5;
            let lines = wrapBookletText(name, width, nameSize);
            // Alone in the cell: a slightly smaller name rather than a figure lost at the bottom.
            const fits = () => 12 + nameSize + 3 + Math.min(lines.length, 3) * (nameSize + 1.5) + 1 + (figures.length - 1) * figureStep <= cellHeight - 13;
            while (!shared && nameSize > fullNameSize - 1.5 && !fits()) {
              nameSize -= 0.5;
              lines = wrapBookletText(name, width, nameSize);
            }
            return { nameSize, name: lines.slice(0, shared ? 2 : 3), figures, roleLine: false };
          });
          // Shared cells: the text goes below the portraits, which are made smaller until the names and figures fit.
          if (shared) {
            const textHeight = (entry: typeof layout[number]) => (entry.roleLine ? entry.nameSize + 1.5 : 0)
              + entry.nameSize + 1 + entry.name.length * (entry.nameSize + 1.5) + (entry.figures.length - 1) * figureStep;
            const fit = () => Math.max(10, Math.min(largest, lastFigure - 1 - Math.max(...layout.map(textHeight)) - y - 5));
            size = fit();
            // A role with no room beside a small portrait goes on its own line above the name, for both
            // athletes so that their names stay level (a large portrait moves the role one line down instead).
            if (size < 18 && athletes.some((_, n) => roleClashAt(n, size))) {
              layout.forEach((entry) => { entry.roleLine = true; });
              size = fit();
            }
          }
          // Beside a large portrait, the roles go one line down when the zone label leaves one of them no room.
          const roleDown = shared && athletes.some((_, n) => roleClashAt(n, size));
          athletes.forEach((athlete, n) => {
            const left = x + n * part;
            if (n > 0) second.elements.push(`<line x1="${left}" y1="${y + 4}" x2="${left}" y2="${y + cellHeight - 4}" stroke="${theme.border}" stroke-width=".6"/>`);
            portrait(athlete, left + 4, y + 5, size, `lineup-photo-${index}-${n}`);
            // Alone: the text beside the portrait. Shared: the role beside the portrait, the rest below it.
            const textX = shared ? left + 4 : left + 4 + size + 5;
            const { name, figures, nameSize, roleLine } = layout[n];
            const nameStep = nameSize + 1.5;
            let lineY = shared ? y + 5 + size + nameSize + 1 : y + 12 + nameSize + 3;
            if (roleLine) {
              second.elements.push(text(textX, lineY, athlete.role, nameSize, true, theme.accent));
              lineY += nameStep;
            } else {
              const roleX = shared ? left + 4 + size + 4 : textX;
              second.elements.push(text(roleX, roleDown ? y + 21 : y + 12, athlete.role, 8, true, theme.accent));
            }
            // A long name gives up its third line before the figures lose theirs.
            const names = !shared && name.length > 2 && lineY + name.length * nameStep + (figures.length - 1) * figureStep + 1 > lastFigure ? name.slice(0, 2) : name;
            names.forEach((line) => { second.elements.push(text(textX, lineY, line, nameSize, true)); lineY += nameStep; });
            // The figures stop above the matches line.
            figures.forEach((line) => {
              if (lineY + 1 > lastFigure) return;
              second.elements.push(text(textX, lineY + 1, line, 6, false, theme.muted)); lineY += figureStep;
            });
            second.elements.push(text(textX, bottom, t('teamCellMatches', { n: athlete.matches }), 6, false, theme.muted));
          });
        };
        [[3, 2, 1], [4, 5, 0]].forEach((indexes, line) => indexes.forEach((index, column) => drawCell(index, M + column * (cellWidth + gap), top + 6 + line * (cellHeight + gap))));
        let y = top + 6 + 2 * (cellHeight + gap);
        liberoCells.forEach((index, n) => drawCell(index, M + n * (cellWidth + gap), y));
        if (liberoCells.length) y += cellHeight + gap;
        caption.forEach((line, n) => second.elements.push(text(M, y + 6 + n * 8, line, 6, false, theme.muted)));
        top = y + 10 + caption.length * 8;
        rememberNotes(teamLineup);
      }
      if (teamStarters?.table) {
        const table = teamStarters.table;
        second.elements.push(text(M, top + 12, teamStarters.title, 10, true));
        top += 26;
        const size = a4 ? 8 : 7, step = size * 1.6;
        const numberWidth = size * 2.4, nameWidth = WIDTH * (a4 ? 0.3 : 0.27);
        const valueWidth = (WIDTH - numberWidth - nameWidth) / Math.max(1, table.columns.length - 2);
        const columnRight = (index: number) => M + numberWidth + nameWidth + valueWidth * (index - 1) - 3;
        const drawRow = (cells: string[], y: number, header: boolean) => {
          const fill = header ? theme.onPrimary : theme.ink;
          second.elements.push(text(M + 2, y, cells[0] ?? '', size, true, header ? fill : theme.accent));
          second.elements.push(text(M + numberWidth, y, wrapBookletText(cells[1] ?? '', nameWidth - 4, size)[0] ?? '', size, header, fill));
          cells.slice(2).forEach((value, i) => second.elements.push(`<text x="${columnRight(i + 2)}" y="${y}" font-size="${size}"${header ? ' font-weight="bold"' : ''} fill="${fill}" text-anchor="end">${xml(value)}</text>`));
        };
        // Same look as the other tables of the printed reports: a band in the theme colour, light stripes.
        second.elements.push(`<rect x="${M}" y="${top - size - 2}" width="${WIDTH}" height="${size + 6}" fill="${theme.primary}"/>`);
        drawRow(table.columns, top, true);
        table.rows.map((row) => row.map(formatViewCell)).forEach((row, i) => {
          const rowY = top + (i + 1) * step;
          if (rowY >= BOTTOM) return;
          if (i % 2 === 1) second.elements.push(`<rect x="${M}" y="${rowY - size - 1.5}" width="${WIDTH}" height="${step}" fill="${theme.soft}"/>`);
          drawRow(row, rowY, false);
        });
        rememberNotes(teamStarters);
      }
    }
    component = 'keys';
  }
  if (showKeys) {
    prose(keys?.title ?? t('opponentReportSheet_keys'), [
      ...(printable.length ? printable.map(({ body, index, look }) => ({ body, primary: index < 3, label: `${index + 1}. ${t(index < 3 ? 'priorityPrimary' : 'prioritySecondary')}`, ...(look ? { styled: { heading: '', look } } : {}) })) : [{ body: t('opponentReportKeysNoProposals') }]),
      ...(breakLines.length ? [{ body: breakLines.join('\n'), label: breakReaction?.title ?? t('opponentReportBreakReaction') }] : []),
      ...(indicatorBody ? [{ body: indicatorBody, label: t('opponentReportTeamIndicators') }] : []),
    ]);
    rememberNotes(keys);
    if (breakLines.length) rememberNotes(breakReaction);
  }
  component = 'serveTargets';
  const reception = catalog.get(PIECE_RECEPTION_SERVE_TARGETS);
  if (showServeTargets) {
    const serveTargetDrawings = (reception?.courts ?? []).map((court) => court.drawing);
    const serveTargetsHasMove = serveTargetDrawings.some((drawing) => drawingHasMoveArrows(drawing));
    const serveTargetsLegendSvg = buildServeTargetsLegendSvg(
      {
        good: t('serveTargetLegendGood'),
        mid: t('serveTargetLegendMid'),
        weak: t('serveTargetLegendWeak'),
        none: t('serveTargetLegendNone'),
        setter: t('serveTargetLegendSetter'),
        target: t('serveTargetLegendTarget'),
        zone: t('serveTargetLegendZone'),
        move: t('serveTargetLegendMove'),
        courtNote: t('serveTargetLegendCourt'),
      },
      serveTargetsHasMove,
      {
        moveColor: findMoveArrowColor(serveTargetDrawings),
        customEntries: collectCustomLegendEntries(serveTargetDrawings),
      },
    );
    const serveTargetPageStart = pages.length;
    grids(reception?.title ?? t('opponentReportFormations'), (reception?.courts ?? []).map((court) => ({ title: court.label, court, body: court.sample, descriptionBelow: true })), 3, 2, BOTTOM - 52, '');
    if (pages.length > serveTargetPageStart) {
      pages[pages.length - 1].elements.push(fitBookletCourt(legend(serveTargetsLegendSvg), M, BOTTOM - 46, WIDTH, 46, 'serve-legend'));
    }
    rememberNotes(reception);
  }
  component = 'attackers';
  const isAttackerPieceId = (id: string) => id.startsWith('attacker:') || Boolean(report.pieceCopies?.[id]?.startsWith('attacker:'));
  const boardAttackers = resolvedBoardPieces.filter((p) => isAttackerPieceId(p.id));
  const seenAttackerIds = new Set(boardAttackers.map((p) => p.id));
  const defaultAttackerPieces = view.attackerViews?.length
    ? view.attackerViews.flatMap((customView) =>
      customView.attackers
        .map((a) => catalog.get(attackerPieceId(a.player.key, customView.id)))
        .filter((p): p is ResolvedBoardPiece => Boolean(p)),
    )
    : view.attackers
      .map((a) => catalog.get(attackerPieceId(a.player.key)))
      .filter((p): p is ResolvedBoardPiece => Boolean(p));
  const attackers = hasBoardSelection
    ? boardAttackers
    : [
      ...boardAttackers,
      ...defaultAttackerPieces.filter((p) => !seenAttackerIds.has(p.id)),
    ];
  const textOnlyAttackers = new Set(settings.textOnlyAttackerKeys ?? []);
  // An attacker with no scouted directions would print an empty court: describe her in text instead.
  const withoutDirections = new Set<string>([
    ...view.attackers.filter((a) => a.hasDirections === false).map((a) => attackerPieceId(a.player.key)),
    ...(view.attackerViews ?? []).flatMap((customView) =>
      customView.attackers.filter((a) => a.hasDirections === false).map((a) => attackerPieceId(a.player.key, customView.id)),
    ),
  ]);
  const isTextOnly = (piece: ResolvedBoardPiece) => {
    const baseId = report.pieceCopies?.[piece.id] ?? piece.id;
    return textOnlyAttackers.has(attackerPlayerKeyFromPieceId(baseId)) || withoutDirections.has(baseId);
  };
  const drawnAttackers = attackers.filter(piece => !isTextOnly(piece));
  const showAttackers = hasBoardSelection
    ? settings.includeAttackers !== false && attackers.length > 0
    : settings.includeAttackers !== false;
  // Paper has no links: one QR code per chart with synced YouTube video, on the video page at the end.
  // Its cells are numbered, and each chart prints the number of its cell as a small play mark.
  const videoPieces = [...catalog.values()].filter((piece) => piece.videoLink
    && (showAttackers || piece.sheetId !== 'attackers')
    && (settings.includeServe !== false || piece.sheetId !== 'serve'));
  const videoNumbers = new Map(videoPieces.map((piece, index) => [piece.id, index + 1]));
  if (showAttackers && (drawnAttackers.length || !attackers.length)) {
    const attackerDrawings = drawnAttackers.map((p) => p.court?.drawing);
    const attackLegendSvg = buildAttackDefenseLegendSvg(
      {
        primary: t('attackDefenseLegendPrimary'),
        other: t('attackDefenseLegendOther'),
        scoring: t('attackDefenseLegendScoring'),
        move: t('serveTargetLegendMove'),
        courtNote: t('attackDefenseLegendCourt'),
      },
      {
        drawings: attackerDrawings,
        customEntries: collectCustomLegendEntries(attackerDrawings),
      },
    );
    const attackPageStart = pages.length;
    const toGridCard = (p: ResolvedBoardPiece) => ({
      title: p.title,
      court: p.court,
      body: [p.subtitle, p.court?.sample].filter(Boolean).join('\n'),
      descriptionBelow: true,
      descriptionLineLimit: a4 ? 5 : 3,
      videoNumber: videoNumbers.get(p.id),
      note: cardNote(p),
    });
    if (view.attackerViews?.length) {
      for (const customView of view.attackerViews) {
        const viewPieces = drawnAttackers.filter((p) => {
          const baseId = report.pieceCopies?.[p.id] ?? p.id;
          return attackerViewIdFromPieceId(baseId) === customView.id;
        });
        if (viewPieces.length === 0) continue;
        grids(`${t('opponentReportSheet_attackers')} · ${customView.label}`, viewPieces.map(toGridCard), 2, 3, BOTTOM - 46);
      }
      const ungrouped = drawnAttackers.filter((p) => {
        const baseId = report.pieceCopies?.[p.id] ?? p.id;
        return !attackerViewIdFromPieceId(baseId);
      });
      if (ungrouped.length > 0) {
        grids(t('opponentReportSheet_attackers'), ungrouped.map(toGridCard), 2, 3, BOTTOM - 46);
      }
    } else {
      grids(t('opponentReportSheet_attackers'), drawnAttackers.map(toGridCard), 2, 3, BOTTOM - 46);
    }
    if (pages.length > attackPageStart) {
      pages[pages.length - 1].elements.push(fitBookletCourt(legend(attackLegendSvg), M, BOTTOM - 40, WIDTH, 40, 'attack-legend'));
    }
  }
  // One block per attacker: name as heading, then "situation: value" lines,
  // rows with no data left out, the sample once at the end.
  const seenTextOnlyPlayers = new Set<string>();
  const descriptions = attackers.filter(isTextOnly).flatMap((piece) => {
    const baseId = report.pieceCopies?.[piece.id] ?? piece.id;
    const playerKey = attackerPlayerKeyFromPieceId(baseId);
    if (seenTextOnlyPlayers.has(playerKey)) return [];
    const attacker = view.attackers.find((entry) => entry.player.key === playerKey);
    if (!attacker) return [];
    seenTextOnlyPlayers.add(playerKey);
    const filled = (cell: unknown) => { if (!cell) return ''; const text = formatViewCell(cell as never); return text && text !== '-' ? text : ''; };
    const lines = (table: typeof attacker.distribution, dropLast: boolean) => table.rows
      .map(row => {
        const values = (dropLast ? row.slice(1, -1) : row.slice(1)).map(filled).filter(Boolean);
        return values.length ? `${formatViewCell(row[0])}: ${values.join(' · ')}` : '';
      })
      .filter(Boolean);
    const body = [
      piece.subtitle,
      ...(piece.table ? lines(piece.table, piece.table.columns.length > 2) : []),
      // Category, value, count (matches dropped): "Zone 3: 2".
      ...attacker.distribution.rows
        .map((row) => {
          const value = filled(row[1]);
          const count = filled(row[2]);
          return value && row[0] ? `${formatViewCell(row[0])} ${value}${count ? `: ${count}` : ''}` : '';
        })
        .filter(Boolean),
      // The court sample counts drawn directions, absent here by definition.
    ].filter(Boolean).join('\n');
    return [{ label: piece.title, body }];
  });
  if (showAttackers && descriptions.length) prose(t('bookletAttackTextOnly'), descriptions);
  if (showAttackers) attackers.forEach(rememberNotes);
  component = 'setter';
  const setters = rankSetterGroups(view.setter.groups);
  const chartedKeys = new Set(chartedSetterKeys(settings, setters));
  const charted = setters.filter((setter) => chartedKeys.has(setter.player.key));
  const textSetters = setters.filter((setter) => !chartedKeys.has(setter.player.key));
  const setterCards = (group: SetterGroup | undefined) => {
    const orderedBands = report.setterViews?.length
      ? (group?.bands ?? [])
      : (group?.bands ?? []).slice().sort((a, b) => Number(a.key === 'negative') - Number(b.key === 'negative'));
    const activeBands = hasBoardSelection && group
      ? orderedBands.filter((band) => boardPieceIdSet.has(setterPieceId(group.player.key, band.key)))
      : orderedBands;
    return activeBands.flatMap((band) => {
      const p = catalog.get(setterPieceId(group!.player.key, band.key));
      rememberNotes(p);
      return (p?.courts ?? []).map((court, idx) => ({ title: report.pieceEdits?.[p?.id ?? '']?.title ? `${p?.title} · ${court.label}` : court.label, titleWhenRoomy: court.key === SETTER_POOLED_COURT_KEY && !report.pieceEdits?.[p?.id ?? '']?.title, court, body: [court.sample, report.pieceEdits?.[p?.id ?? '']?.courtBadges?.[court.key]].filter(Boolean).join('\n'), bandKey: band.key, videoNumber: idx === 0 && p ? videoNumbers.get(p.id) : undefined }));
    });
  };
  const setterGrid = (group: SetterGroup | undefined, bottom = BOTTOM) => {
    const cards = setterCards(group);
    if (hasBoardSelection && cards.length === 0) return;
    const customLegend = collectCustomLegendEntries(cards.map((c) => c.court?.drawing));
    const pageStart = pages.length;
    const bandHeadings: Record<string, string> = report.setterViews?.length
      ? {
          positive: t('opponentReportSetterPositiveBand'),
          negative: t('opponentReportSetterNegativeBand'),
          ...Object.fromEntries((group?.bands ?? []).map((band) => [band.key, band.title])),
        }
      : {
          ...Object.fromEntries((group?.bands ?? []).map((band) => [band.key, band.title])),
          positive: t('opponentReportSetterPositiveBand'),
          negative: t('opponentReportSetterNegativeBand'),
        };
    grids(
      `${t('opponentReportSheet_setter')}${group ? ' · ' + playerLabel(group.player) : ''}`,
      cards, 3, 4, customLegend.length ? bottom - 32 : bottom, t('bookletSetterLegend'), bandHeadings,
    );
    if (customLegend.length && pages.length > pageStart) {
      pages[pages.length - 1].elements.push(
        fitBookletCourt(legend(buildCustomLegendSvg(customLegend)), M, bottom - 28, WIDTH, 28, 'setter-legend'),
      );
    }
  };
  if (showSetter) {
    const firstPage = pages.length;
    if (charted[0]) setterGrid(charted[0], compact && textSetters.length > 0 ? BOTTOM - 86 : BOTTOM);
    else if (!setters.length) setterGrid(undefined);
    const drewFirst = pages.length > firstPage;
    textSetters.forEach(setter => setter.bands.forEach(band => rememberNotes(catalog.get(setterPieceId(setter.player.key, band.key)))));
    const summaries = textSetters.map(setter => ({body: t('bookletSetterSummarySentence', {
      player: playerLabel(setter.player),
      positive: setter.bands.find(band => band.key === 'positive')?.summary || t('bookletMissing'),
      negative: setter.bands.find(band => band.key === 'negative')?.summary || t('bookletMissing'),
    })}));
    if (summaries.length) {
      // Compact summaries are placed in the lower band of the last setting page when short enough.
      // Native setting diagrams need their full grid: keep long summaries on a readable continuation.
      if (compact && drewFirst) {
        const summaryText = report.staffNoteEdits?.['setter-summary'] ?? summaries.map(entry => entry.body).join('\n');
        const summaryLines = wrapBookletText(summaryText, WIDTH - 8, 6.4);
        if (summaryLines.length <= 8) pages[pages.length - 1].elements.push(...summaryLines.map((line, index) => text(M + 4, BOTTOM - 72 + index * 9, line, 6.4)));
        else deferred.push({ id: 'setter-summary', title: t('bookletSecondSummary'), body: summaryText });
      }
      else deferred.push({ id: 'setter-summary', title: t('bookletSecondSummary'), body: summaries.map(entry => entry.body).join('\n') });
    }
    for (const group of charted.slice(1)) setterGrid(group);
    // "Back to the same attacker?": a table in A4 (with the detail tables), lines in the booklet's notes.
    if (!a4) {
      const repeatPieces = charted
        .map((group) => (boardPieceIdSet.has(setterRepeatPieceId(group.player.key)) || !hasBoardSelection ? catalog.get(setterRepeatPieceId(group.player.key)) : undefined))
        .filter((piece): piece is ResolvedBoardPiece => Boolean(piece?.table));
      const repeatLines = (piece: ResolvedBoardPiece) => {
        const [, afterError, afterBlocked, usual, inRally] = piece.table!.columns;
        return piece.table!.rows.map((row) => {
          const cells = row.map(formatViewCell);
          return `${cells[0]}: ${afterError} ${cells[1]} · ${afterBlocked} ${cells[2]} · ${usual} ${cells[3]} · ${inRally} ${cells[4]}`;
        });
      };
      if (repeatPieces.length === 1) {
        const [piece] = repeatPieces;
        deferred.push({ id: `${piece.id}:lines`, title: piece.title, body: [piece.subtitle, ...repeatLines(piece)].filter(Boolean).join('\n') });
      } else if (repeatPieces.length > 1) {
        // Two or more setters: one note, the explanation once, then each setter's name and lines.
        const [first] = repeatPieces;
        const body = [
          ...(first.subtitle ? [first.subtitle] : []),
          ...repeatPieces.flatMap((piece, index) => [
            ...(index > 0 || first.subtitle ? [''] : []),
            repeatSectionTitle(piece),
            ...(piece.subtitle && piece.subtitle !== first.subtitle ? [piece.subtitle] : []),
            ...repeatLines(piece),
          ]),
        ].join('\n');
        deferred.push({ id: SETTER_REPEAT_MERGED_NOTE_ID, title: t('setterRepeatTitle'), body });
      }
    }
  }
  // Zone analysis: one page per phase (or per custom view), the six rotations as on the setter's page.
  // On the board, or (without a board selection) when the sheet is switched on.
  // A view with no attack in it stays on the board and is not printed.
  const zonePieces = resolvedBoardPieces.filter((p) => p.sheetId === 'zones' && !p.unprinted);
  const zonePageOf = new Map((view.zones?.pages ?? []).map((zonePage) => [zonesPieceId(zonePage.key), zonePage]));
  const zonePage = (piece: ResolvedBoardPiece) => zonePageOf.get(report.pieceCopies?.[piece.id] ?? piece.id);
  if (zonePieces.length && zonePieces.every((piece) => zonePage(piece)?.custom)) {
    // The coach's views: bands that share the pages (see zoneViewBands).
    component = 'zones';
    zonePieces.forEach(rememberNotes);
    zoneViewBands(zonePieces);
  } else if (zonePieces.length) {
    component = 'zones';
    for (const piece of zonePieces) {
      rememberNotes(piece);
      const legend = zonePage(piece)?.legend ?? view.zones?.legend ?? '';
      grids(piece.title, (piece.courts ?? []).map((court) => ({ title: court.label, court, body: court.sample, descriptionBelow: true, titleInCourt: !court.drawing })), 3, 2, BOTTOM, legend);
    }
  }
  // "How they serve": the six main servers with serve directions on one page; the others
  // as text or an optional sheet. Without any scouted direction the sheet is left out.
  const servePiece = (s: ReportView['serve']['servers'][number]) => catalog.get(servePieceId(s.player.key));
  const servers = settings.includeServe
    ? view.serve.servers.map(servePiece).filter((p): p is ResolvedBoardPiece => Boolean(p))
    : [];
  const serveText = new Map(view.serve.servers.map((s) => [servePieceId(s.player.key), s.textSummary]));
  const drawable = new Set(view.serve.servers.filter((s) => s.hasDirections).map((s) => servePieceId(s.player.key)));
  if (settings.includeServe && drawable.size) {
    component = 'serve';
    const serveCard = (p: ResolvedBoardPiece) => ({ title: p.title, court: p.court, body: [p.subtitle, p.court?.sample].filter(Boolean).join('\n'), descriptionBelow: true, descriptionLineLimit: 2, videoNumber: videoNumbers.get(p.id) });
    const withDirections = servers.filter((p) => drawable.has(p.id));
    const chartedServers = new Set(chartedServerKeys(settings, view.serve.servers));
    const starters = withDirections.filter((p) => chartedServers.has(serverKeyOf(p.id))), reserves = withDirections.filter((p) => !chartedServers.has(serverKeyOf(p.id)));
    const textOnly = servers.filter((p) => !drawable.has(p.id));
    const serveDrawings = withDirections.map((p) => p.court?.drawing);
    const serveHowLegendSvg = buildServeHowLegendSvg(
      {
        heat: t('serveHowLegendHeat'),
        routes: t('serveHowLegendRoutes'),
        ace: t('serveHowLegendAce'),
        move: t('serveTargetLegendMove'),
      },
      {
        drawings: serveDrawings,
        customEntries: collectCustomLegendEntries(serveDrawings),
      },
    );
    const servePageStart = pages.length;
    // Six servers per page: the chosen ones (the six main ones unless the coach picked others).
    if (starters.length) grids(t('opponentReportSheet_serve'), starters.map(serveCard), 2, 3, BOTTOM - 38);
    if (pages.length > servePageStart) {
      pages[pages.length - 1].elements.push(fitBookletCourt(legend(serveHowLegendSvg), M, BOTTOM - 32, WIDTH, 32, 'serve-how-legend'));
    }
    const listed = [...reserves, ...textOnly];
    if (listed.length) deferred.push({ id: 'serve-reserves', title: t('serveHowReserves'), body: listed.map((p) => serveText.get(p.id) ?? p.title).join('\n') });
    servers.forEach(rememberNotes);
  } else if (settings.includeServe && servers.length) {
    // No scouted directions: no court sheet, only what is known about each server.
    deferred.push({ id: 'serve-text', title: t('opponentReportSheet_serve'), body: servers.map((p) => serveText.get(p.id) ?? p.title).join('\n') });
  }
  if (custom && settings.includeBoardExtras) {
    // "Back to the same attacker?" is already in the merged setter note (or left out on purpose): never a page of its own.
    const included = new Set([...setters.map((setter) => setterRepeatPieceId(setter.player.key)), ...zonePieces.map((p) => p.id), PIECE_TEAM_ROSTER, PIECE_TEAM_STARTS, PIECE_TEAM_LINEUP, PIECE_TEAM_STARTERS, PIECE_KEYS_MAIN, PIECE_OVERVIEW_BREAK_REACTION, PIECE_RECEPTION_SERVE_TARGETS, ...attackers.map(p => p.id), ...setters.flatMap(s => s.bands.map(b => setterPieceId(s.player.key,b.key))),
      ...(drawable.size ? servers.map(p => p.id) : [])]);
    const extraPieces = resolveBoardPieces(report, view, t).filter((p) => !included.has(p.id) && !p.unprinted);
    const extraCards: Card[] = [];
    const extraNoted: ResolvedBoardPiece[] = [];
    // Several charts share these pages, so the title is generic; a single chart keeps its own.
    const extraPageTitle = () => {
      const charted = extraPieces.filter((p) => p.courts?.length || p.court);
      if (charted.length === 0) return t('bookletNotes');
      if (charted.length === 1) return charted[0].title;
      const onlyDefence = charted.every((p) => [p.court, ...(p.courts ?? [])].every((court) => !court || (court.drawing && hasDefenseScheme(court.drawing))));
      return onlyDefence ? t('opponentReportDefenseSystemsTitle') : t('opponentReportSheet_board');
    };
    const extraParagraphs: Array<{ label?: string; body: string }> = [];
    for (const piece of extraPieces) {
      component = piece.sheetId;
      const courts = piece.courts ?? (piece.court ? [piece.court] : []);
      if (courts.length) {
        // The note of a chart goes in a box beside it (the first court of a piece with several).
        const beside = cardNote(piece);
        courts.forEach((court, courtIndex) => {
          extraCards.push({
            title: piece.title === court.label ? piece.title : `${piece.title} · ${court.label}`,
            court,
            body: [piece.subtitle, court.sample].filter(Boolean).join('\n'),
            descriptionBelow: true,
            descriptionLineLimit: a4 ? 5 : 3,
            ...(courtIndex === 0 && beside ? { note: beside } : {}),
          });
        });
        extraNoted.push(piece);
        const extraLines = [...(piece.items ?? []), ...(piece.secondaryItems ?? []), ...(!a4 && piece.table ? [piece.table.columns.join(' | '), ...piece.table.rows.map(row => row.map(formatViewCell).join(' | '))] : []), beside ? '' : piece.note].filter(Boolean).join('\n');
        if (extraLines) extraParagraphs.push({ label: piece.title, body: extraLines });
      } else {
        const body = [piece.subtitle, ...(piece.items ?? []), ...(piece.secondaryItems ?? []), ...(!a4 && piece.table ? [piece.table.columns.join(' | '), ...piece.table.rows.map(row => row.map(formatViewCell).join(' | '))] : []), piece.note].filter(Boolean).join('\n');
        if (body) extraParagraphs.push({ label: piece.title, body });
      }
    }
    if (extraCards.length) {
      const extraCustomLegend = collectCustomLegendEntries(extraCards.map((c) => c.court?.drawing));
      grids(
        extraPageTitle(),
        extraCards,
        2,
        3,
        extraCustomLegend.length ? BOTTOM - 32 : BOTTOM,
      );
      if (extraCustomLegend.length) {
        pages[pages.length - 1].elements.push(
          fitBookletCourt(legend(buildCustomLegendSvg(extraCustomLegend)), M, BOTTOM - 28, WIDTH, 28, 'extra-legend'),
        );
      }
      // A note that did not fit in its box goes to the staff notes at the end, as for the other charts.
      for (const piece of extraNoted) {
        if (piece.note.trim() || report.staffNoteEdits?.[`${piece.id}:note`]?.trim()) {
          deferred.push({ id: `${piece.id}:note`, title: piece.title, body: report.staffNoteEdits?.[`${piece.id}:note`] ?? piece.note, inBox: notesInBox.has(`${piece.id}:note`) });
        }
      }
    }
    if (extraParagraphs.length) {
      prose(extraParagraphs[0].label ?? t('bookletNotes'), extraParagraphs);
    }
  }
  if (a4) {
    // Keep the full report's statistical detail alongside the mandatory booklet diagrams.
    const detailed = new Map(resolveBoardPieces(report, view, t).filter(piece => !piece.unprinted).map(piece => [piece.id, piece]));
    if (!showAttackers) for (const piece of attackers) detailed.delete(piece.id);
    if (breakLines.length) detailed.delete(PIECE_OVERVIEW_BREAK_REACTION);
    // Already drawn on the "Team" page.
    detailed.delete(PIECE_TEAM_ROSTER);
    detailed.delete(PIECE_TEAM_STARTS);
    detailed.delete(PIECE_TEAM_LINEUP);
    detailed.delete(PIECE_TEAM_STARTERS);
    // Setters printed as text only: their "back to the same attacker" table stays out too.
    for (const group of textSetters) detailed.delete(setterRepeatPieceId(group.player.key));
    for (const piece of [
      ...(showServeTargets ? [reception] : []),
      ...(showAttackers ? attackers : []),
      ...(showSetter ? charted.flatMap((group) => group.bands.filter((b) => !hasBoardSelection || boardPieceIdSet.has(setterPieceId(group.player.key, b.key))).map(b => catalog.get(setterPieceId(group.player.key, b.key)))) : []),
      ...(showSetter ? charted.filter((group) => !hasBoardSelection || boardPieceIdSet.has(setterRepeatPieceId(group.player.key))).map((group) => catalog.get(setterRepeatPieceId(group.player.key))) : []),
    ]) {
      if (piece) detailed.set(piece.id, piece);
    }
    /** A detail table from `y` down, going on over new pages (its header repeated) when it is long. */
    const drawDetailTable = (startPage: Page, startY: number, table: NonNullable<ResolvedBoardPiece['table']>, pageTitle: string) => {
      let page = startPage, y = startY;
      const cellWidth = WIDTH / table.columns.length;
      const drawRow = (cells: string[], header: boolean) => {
        const wrapped = cells.map(value => wrapBookletText(value, cellWidth - 12, 8));
        const totalLines = Math.max(1, ...wrapped.map(value => value.length));
        const chunkLines = Math.floor((BOTTOM - TOP - 60) / 12);
        for (let offset = 0; offset < totalLines; offset += chunkLines) {
          const chunk = wrapped.map(value => value.slice(offset, offset + chunkLines));
          const height = Math.max(26, Math.max(...chunk.map(value => value.length)) * 12 + 12);
          if (y + height > BOTTOM) { page = add(pageTitle); y = TOP; if (!header) drawRow(table.columns, true); }
          page.elements.push(`<rect x="${M}" y="${y}" width="${WIDTH}" height="${height}" fill="${header ? theme.accentSoft : theme.soft}"/>`);
          chunk.forEach((value, col) => value.forEach((line, row) => page.elements.push(text(M + col * cellWidth + 6, y + 16 + row * 12, line, 8, header))));
          y += height + 2;
        }
      };
      drawRow(table.columns, true);
      table.rows.forEach(row => drawRow(row.map(formatViewCell), false));
      return { page, y };
    };
    let detailPage: Page | undefined, detailY = TOP;
    for (const piece of detailed.values()) {
      if (report.pieceCopies?.[piece.id]) continue;
      component = piece.sheetId;
      if (piece.table?.columns.length && (piece.kind !== 'player-card' || drawnAttackers.some(a => a.id === piece.id) || !attackers.some(a => a.id === piece.id) && !(settings.includeServe && drawable.size && piece.sheetId === 'serve'))) {
        const table = piece.table;
        // "Back to the same attacker?": its explanation sits between the heading and its table.
        const intro = piece.id.startsWith('setter-repeat:') && piece.subtitle ? wrapBookletText(piece.subtitle, WIDTH, 8, ubuntuTextWidth) : [];
        const estimatedHeight = 24 + intro.length * 11 + (intro.length ? 6 : 0) + (1 + table.rows.length) * 32;
        const fitsSinglePage = estimatedHeight <= BOTTOM - TOP;
        const needsBreak = !detailPage || detailPage.component !== component || detailY + (fitsSinglePage ? estimatedHeight : 80) > BOTTOM;
        if (needsBreak) { detailPage = add(t(`opponentReportSheet_${piece.sheetId}`)); detailY = TOP; }
        detailPage!.elements.push(text(M, detailY + 12, piece.title, 10, true));
        let tableY = detailY + 24;
        intro.forEach((line) => { detailPage!.elements.push(text(M, tableY + 6, line, 8, false, theme.muted)); tableY += 11; });
        if (intro.length) tableY += 6;
        const drawn = drawDetailTable(detailPage!, tableY, table, t(`opponentReportSheet_${piece.sheetId}`));
        detailPage = drawn.page; detailY = drawn.y + 20;
      }
      // The legend of a zone view of the coach is printed on its own page: not again in the notes.
      if (piece.sheetId === 'zones' && zonePage(piece)?.custom && report.pieceEdits?.[piece.id]?.subtitle === undefined) continue;
      if (piece.id.startsWith('setter-repeat:') && piece.table?.columns.length) continue;
      const body = [piece.subtitle, ...(piece.id === PIECE_KEYS_MAIN ? [] : piece.items ?? []), ...(piece.secondaryItems ?? [])].filter(Boolean).join('\n');
      if (body) deferred.push({ id: `${piece.id}:details`, title: piece.title, body });
    }
    if (options.matchLines?.length) deferred.push({ id: 'sources', title: t('opponentReportPdfMatches'), body: options.matchLines.join('\n') });
  }
  if (report.notes.trim()) deferred.push({ id: 'manual', title: t('bookletNotes'), body: report.notes });
  const context = [opponentReportTitle(report), sampleLine].filter(Boolean).join(' · ');
  if (wrapBookletText(context, WIDTH, 6).length > 1) deferred.unshift({ title: t('bookletNotes'), body: context });
  // Preserve long headings in a continuation rather than losing their trailing text.
  for (const page of pages) if (wrapBookletText(page.title, titleWidth, 13).length > 2) deferred.push({ title: t('bookletNotes'), body: page.title });
  // Coalesce identical sheet-level notes repeated by several cards/bands.
  const seen = new Set<string>();
  const staffNotes: ReportStaffNote[] = [];
  const annotations: Array<{ body: string; styled?: { heading: string; look: NoteLook } }> = [];
  for (const entry of deferred) {
    const fingerprint = entry.title + '\u0000' + entry.body + (entry.inBox ? '\u0001' : '');
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    // Source-based ids keep coach edits stable across layout and language changes.
    const id = entry.id ?? `continuation:${fingerprint}`;
    const body = entry.id === 'manual' ? entry.body : report.staffNoteEdits?.[id] ?? entry.body;
    if (entry.id !== 'manual') staffNotes.push({ id, title: entry.title, body });
    if (body.trim() && !entry.inBox) {
      // A note with a look of its own prints with it; one without prints as always.
      const look = noteLookOf(report, entry.id === 'manual' ? 'manual' : id, body);
      annotations.push(look ? { body, styled: { heading: entry.title, look } } : { body: `${entry.title}\n${body}` });
    }
  }
  component = 'notes';
  const qrColumns = a4 ? 4 : 3, qrSize = a4 ? 96 : 88, qrCell = WIDTH / qrColumns, qrRowHeight = qrSize + 52;
  let qrPage: Page | undefined, qrY = TOP;
  const qrExpiry = videoPieces.length ? new Date(Math.min(...videoPieces.map((piece) => piece.videoLink!.expiresAt))).toLocaleDateString() : '';
  const qrHelp = `${t('bookletVideoHelp')} ${t('opponentReportVideoLink', { date: qrExpiry })}`;
  // The grid position follows the printed cells only: a chart whose link is too long for a QR code
  // still gets its cell (caption and a note), so rows never overlap and cells are never left empty.
  videoPieces.forEach((piece, index) => {
    const link = piece.videoLink!;
    const qr = buildQrSvg(link.url);
    const column = index % qrColumns;
    if (!qrPage || column === 0 && qrY + qrRowHeight > BOTTOM) { qrPage = add(t('bookletVideoTitle')); const help = lines(M, TOP + 6, qrHelp, WIDTH, 6.5); qrPage.elements.push(...help); qrY = TOP + 8 + help.length * 9; }
    const x = M + column * qrCell;
    if (qr) qrPage.elements.push(fitBookletCourt(qr, x, qrY, qrSize, qrSize, `qr${index}`));
    // The number of the cell, as printed on the chart that points here, in front of the title.
    const number = index + 1, markRoom = videoMarkWidth(number, 6.5) + 3;
    const titleLines = wrapBookletText(piece.title, qrCell - 8 - markRoom, 6.5);
    // Without a QR code the line saying what the link shows ("Watch the sets") is itself the link to the page the QR code would open.
    const wrapped = (value: string, url?: string) => wrapBookletText(value, qrCell - 8, 6.5).map((line) => ({ line, url }));
    const caption = [
      ...[titleLines[0] ?? '', ...titleLines.slice(1)].map((line) => ({ line, url: undefined as string | undefined })),
      ...wrapped(t(videoLinkWatchKey(link)), qr ? undefined : link.url),
      ...wrapped(t('tacticalVideoCoverage', { available: link.actions ?? link.clips, total: link.totalActions ?? link.clips })),
    ];
    const captionTop = qrY + (qr ? qrSize : 0) + 9;
    qrPage.elements.push(videoMark(x, captionTop, number, 6.5));
    caption.slice(0, 4).forEach(({ line, url }, j) => {
      const lineX = j === 0 ? x + markRoom : x, baseline = captionTop + j * 8.5;
      qrPage!.elements.push(text(lineX, baseline, line, 6.5, j === 0, url ? theme.accent : theme.ink));
      if (!url) return;
      const width = bookletTextWidth(line, 6.5);
      qrPage!.elements.push(`<line x1="${lineX}" y1="${baseline + 1.2}" x2="${lineX + width}" y2="${baseline + 1.2}" stroke="${theme.accent}" stroke-width="0.4"/>`);
      (qrPage!.links ??= []).push({ x: lineX, y: baseline - 6.5, width, height: 8.5, url });
    });
    if (column === qrColumns - 1) qrY += qrRowHeight;
  });
  if (annotations.length) prose(t('bookletNotes'), annotations);
  const order = reportComponentOrder(report);
  pages.sort((a,b) => order.indexOf(a.component) - order.indexOf(b.component));
  const contentPages = pages.length;
  const minimum = compact || custom ? 4 : 8;
  const target = a4 ? contentPages : Math.ceil(Math.max(minimum, contentPages) / 4) * 4;
  while (pages.length < target) {
    const page = add(t('bookletNotes'));
    for (let y = TOP + 20; y < BOTTOM; y += 26) page.elements.push(`<line x1="${M}" y1="${y}" x2="${pageWidth - M}" y2="${y}" stroke="${theme.border}" stroke-width="0.5"/>`);
  }
  const footer = `${APP_METADATA.name} · ${APP_METADATA.author.displayName} · ${APP_METADATA.urls.webApp} · ${t('bookletFreeSoftware')} · GNU AGPL v3 or later (${APP_METADATA.license})`;
  const footerSize = Math.min(4.5, WIDTH / Math.max(1, [...footer].length * .64));
  const attribution = t('tacticalAttributionFooter');
  // Two lines at a readable size instead of one squeezed line.
  const attributionSize = 3.8;
  const attributionLines = wrapBookletText(attribution, WIDTH, attributionSize).slice(0, 2);
  return {
    pages: pages.map((page, i) => `<svg xmlns="http://www.w3.org/2000/svg" width="${pageWidth}" height="${pageHeight}" viewBox="0 0 ${pageWidth} ${pageHeight}"><rect width="100%" height="100%" fill="#fff"/><rect width="100%" height="65" fill="${theme.primary}"/>${text(M, 18, report.opponent.name, 8, true, theme.onPrimary)}${logoImage}${wrapBookletText(page.title, titleWidth, 13).slice(0, 2).map((line, j) => text(M, 36 + j * 15, line, 13, true, theme.onPrimary)).join('')}${text(M, 77, wrapBookletText(context, WIDTH, 6)[0] ?? '', 6)}${page.elements.join('')}<line x1="${M}" y1="${pageHeight - 30}" x2="${pageWidth - M}" y2="${pageHeight - 30}" stroke="${theme.border}"/>${text(M, pageHeight - 24, footer, footerSize)}${attributionLines.map((line, j) => text(M, pageHeight - 18 + j * 4.6, line, attributionSize)).join('')}${text(M, pageHeight - 4, `${i + 1} / ${pages.length}`, 5)}</svg>`),
    links: pages.flatMap((page, index) => (page.links ?? []).map((link) => ({ ...link, page: index }))),
    staffNotes,
    noteCards: noteCards.map(({ page, ...card }) => ({ ...card, page: pages.indexOf(page) })),
    width: pageWidth, height: pageHeight,
    contentPages, paddingPages: pages.length - contentPages, sheets: pages.length / 4, format: settings,
  };
}

/**
 * The pages put in a share link: the line-up shows the drawing of each role, never the athlete photos,
 * which would make the link too long (each photo is a different picture, so the link cannot share them).
 */
export function buildSharedReportBooklet(report: OpponentReport, view: ReportView, t: ViewT, sampleLine = '', options: ReportBookletOptions = {}): ReportBookletPlan {
  return buildReportBooklet(report, view, t, sampleLine, { ...options, athletePhotos: undefined });
}

export function bookletImposition(pageCount: number): Array<[number, number]> {
  if (pageCount < 4 || pageCount % 4 !== 0) throw new Error('Booklets require a multiple of four pages');
  const faces: Array<[number, number]> = [];
  for (let sheet = 0; sheet < pageCount / 4; sheet++) faces.push([pageCount - 1 - sheet * 2, sheet * 2], [sheet * 2 + 1, pageCount - 2 - sheet * 2]);
  return faces;
}

/** The links of an imposed sheet (two pages side by side, each fitted as `fitBookletCourt` does), in the units of the sheet. */
export function imposedBookletLinks(plan: ReportBookletPlan): BookletLink[][] {
  const width = 841.89, height = BOOKLET_HEIGHT, pageWidth = plan.width ?? BOOKLET_WIDTH, pageHeight = plan.height ?? BOOKLET_HEIGHT;
  const scale = Math.min(width / 2 / pageWidth, height / pageHeight);
  return bookletImposition(plan.pages.length).map((pair) => pair.flatMap((index, side) => (plan.links ?? []).filter((link) => link.page === index).map((link) => ({
    url: link.url,
    x: side * width / 2 + (width / 2 - pageWidth * scale) / 2 + link.x * scale,
    y: (height - pageHeight * scale) / 2 + link.y * scale,
    width: link.width * scale,
    height: link.height * scale,
  }))));
}

export function imposeBooklet(plan: ReportBookletPlan): string[] {
  const width = 841.89, height = BOOKLET_HEIGHT;
  return bookletImposition(plan.pages.length).map((pair) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${pair.map((index, side) => fitBookletCourt(plan.pages[index], side * width / 2, 0, width / 2, height, `sheet-${index}`)).join('')}</svg>`);
}
