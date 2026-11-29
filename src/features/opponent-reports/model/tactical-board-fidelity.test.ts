// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createOpponentReport, type OpponentReportDrawing } from '@src/domain/opponent-report/types';
import { DEFAULT_RECEPTION_SYSTEM_BLOCK } from '@src/config/systems/reception-defaults';
import { en } from '@src/i18n/locales/en';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { computeOpponentReportMetrics } from './report-metrics';
import { collectSetterCallCodes, computeAttackingReportMetrics, computeSetterDistributionViews } from './attacking-metrics';
import { computeServingReportMetrics } from './serving-metrics';
import { DEFAULT_THRESHOLDS } from './traffic-light';
import { buildReportView, type ViewT } from './report-view';
import { buildReportMatchInputs } from './report-inputs';
import { expandSetterViews } from './split-views';
import { buildReportZoneView } from './report-zones';
import { buildBoardPieceCatalog, openPieceCourtForEditing, type ResolvedBoardPiece } from './board-pieces';
import { buildTacticalBoardSvg, moveDrawingShape, normalizeOpponentReportDrawing } from './tactical-board';

const t: ViewT = (key, params) => ((en as Record<string, string>)[key] ?? key).replace(/{{(\w+)}}/g, (_, name) => String(params?.[name] ?? name));
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

/** Every court of the demo match the tactical report draws, with Melodic Spikers as the studied team. */
function demoCatalog(withSetterView: boolean) {
  const bytes = readFileSync('public/samples/demo-melodic-spikers-hollywood-blockers.dvw');
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'demo.dvw' });
  const project = mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'demo.dvw' }).project;
  const inputs = buildReportMatchInputs([{ project, side: 'home', faced: { name: project.awayTeam.name } }]);
  const metrics = computeOpponentReportMetrics(inputs, { minReceptions: DEFAULT_THRESHOLDS.minSample });
  const attacking = computeAttackingReportMetrics(inputs);
  const report = createOpponentReport({ id: 'demo', title: 'Demo', opponent: { name: project.homeTeam.name }, matchIds: [project.metadata.id], now: 0 });
  report.booklet = { ...report.booklet!, includeZones: true };
  if (withSetterView) report.setterViews = [{ id: 'back', label: 'Back row', receptionBand: 'all', rotations: [1, 6, 5], rotationsTogether: true }];
  const groups = report.setterViews
    ? computeSetterDistributionViews(inputs, expandSetterViews(report.setterViews, (_field, value) => String(value), collectSetterCallCodes(inputs)), attacking.setters)
    : [];
  const zones = buildReportZoneView(inputs, t, report.zoneViews);
  const view = buildReportView(report, metrics, [], DEFAULT_THRESHOLDS, t, DEFAULT_RECEPTION_SYSTEM_BLOCK, attacking, new Map(), computeServingReportMetrics(inputs), new Map(), {}, groups, [], zones);
  return buildBoardPieceCatalog(report, view, t);
}

const withView = demoCatalog(true);
const withoutView = demoCatalog(false);
const firstPiece = (catalog: Map<string, ResolvedBoardPiece>, match: (id: string) => boolean) => [...catalog.values()].find((piece) => match(piece.id) && (piece.court || piece.courts?.length))!;
const courtsOf = (piece: ResolvedBoardPiece) => [piece.court, ...(piece.courts ?? [])].filter((court) => court !== undefined);

const KINDS: Array<[string, ResolvedBoardPiece]> = [
  ['attackers court (fans and arrow)', firstPiece(withView, (id) => id.startsWith('attacker:'))],
  ['serve court (routes and ace arrow)', firstPiece(withView, (id) => id.startsWith('serve:'))],
  ['reception formations', firstPiece(withView, (id) => id === 'reception:formations')],
  ['serve targets', firstPiece(withView, (id) => id === 'reception:serve-targets')],
  ['setter distribution', firstPiece(withoutView, (id) => id.startsWith('setter:'))],
  ['setter pool (summed rotations)', firstPiece(withView, (id) => id.startsWith('setter:') && courtsOf(withView.get(id)!).some((court) => court.key === 'pool'))],
  ['zone analysis', firstPiece(withView, (id) => id.startsWith('zones:'))],
];

const SHAPE_ATTRS = ['stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'stroke-linecap', 'fill', 'fill-opacity', 'r'];
const TEXT_ATTRS = ['fill', 'font-size', 'font-weight', 'font-style', 'text-anchor'];
/** SVG defaults, so that a value written out equals the same value left out. */
const DEFAULTS: Record<string, string> = { 'stroke-width': '1', 'stroke-linecap': 'butt', stroke: 'none', 'font-weight': 'normal', 'text-anchor': 'start', fill: '#000000' };
/** The look of the visible elements, as a sorted list without repeats: tag, the attributes that matter, the text. */
function look(svg: string, kind: 'shapes' | 'texts'): string[] {
  const body = svg.replace(/<defs>[\s\S]*?<\/defs>/g, '').replace(/<title>[\s\S]*?<\/title>/g, '');
  const entries = new Set<string>();
  for (const match of body.matchAll(/<(line|polygon|circle|text)\b([^>]*?)\/?>(?:([^<]*)<\/text>)?/g)) {
    const [, tag, attrs, text] = match;
    if ((tag === 'text') !== (kind === 'texts')) continue;
    const names = tag === 'text' ? TEXT_ATTRS : SHAPE_ATTRS;
    const values = names.map((name) => attrs.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? DEFAULTS[name] ?? '').join('|');
    const points = tag === 'polygon' ? `|${(attrs.match(/points="([^"]*)"/)?.[1] ?? '').trim().split(/\s+/).length}` : '';
    const marker = /marker-end=/.test(attrs) ? '|marker' : '';
    entries.add(`${tag}|${values}${points}${marker}|${text?.trim() ?? ''}`);
  }
  return [...entries].sort();
}
/** Texts drawn with a white outline. */
const outlined = (svg: string) => [...new Set([...svg.matchAll(/<text\b[^>]*paint-order="stroke"[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]))].sort();

describe('an edited analysis court keeps the look of the calculated one', () => {
  it.each(KINDS)('%s', (_kind, piece) => {
    expect(piece).toBeDefined();
    for (const court of courtsOf(piece).slice(0, 2)) {
      const drawing = openPieceCourtForEditing(piece, court.key)!;
      const edited = buildTacticalBoardSvg(drawing, { netLabel: t('opponentReportNet') });
      expect(look(court.rawSvg, 'texts').length + look(court.rawSvg, 'shapes').length, court.key).toBeGreaterThan(3);
      // Arrows, fans and circles: same strokes, dashes, opacity, line ends, arrowheads, fills.
      expect(look(edited, 'shapes'), court.key).toEqual(look(court.rawSvg, 'shapes'));
      // Labels: same text, colour, size, weight, style and anchor.
      expect(look(edited, 'texts'), court.key).toEqual(look(court.rawSvg, 'texts'));
      // Labels drawn without the white outline stay without it, outlined ones keep it.
      expect(outlined(edited), court.key).toEqual(outlined(court.rawSvg));
      // Dots (attack origins, serve start) keep their colour: the last one painted on each spot.
      const dots = (svg: string) => {
        const found = new Map<string, string>();
        for (const dot of svg.matchAll(/<circle\b[^>]*\bcx="([\d.]+)"[^>]*\bcy="([\d.]+)"[^>]*\br="3.2"[^>]*\bfill="([^"]+)"/g)) found.set(`${Math.round(Number(dot[1]))},${Math.round(Number(dot[2]))}`, dot[3]);
        return [...found.entries()].sort();
      };
      expect(dots(edited), court.key).toEqual(dots(court.rawSvg));
      // The legend footer and the arrowheads come along.
      expect(edited.includes('data-legend-footer'), court.key).toBe(court.rawSvg.includes('data-legend-footer'));
      for (const id of edited.matchAll(/marker-end="url\(#([^)]+)\)"/g)) expect(edited, court.key).toContain(`id="${id[1]}"`);
    }
  });

  it('keeps the dashed ace arrow dashed after another shape of the court is moved', () => {
    const piece = [...withView.values()].find((entry) => entry.id.startsWith('serve:') && entry.court?.rawSvg.includes('data-serve-ace-route'))!;
    expect(piece).toBeDefined();
    const drawing = openPieceCourtForEditing(piece, 'main')!;
    const label = drawing.shapes.find((shape) => shape.kind === 'text')!;
    const moved = moveDrawingShape(drawing, label.id, { x: 40, y: 40 });
    // Saved and read back, as the report store does.
    const saved = normalizeOpponentReportDrawing(JSON.parse(JSON.stringify(moved)))!;
    expect(saved).toEqual(moved);
    const edited = buildTacticalBoardSvg(saved);
    const ace = edited.match(/<line\b[^>]*stroke="#111827"[^>]*stroke-dasharray="5 3"[^>]*\/>/);
    expect(ace).not.toBeNull();
    const markerId = ace![0].match(/marker-end="url\(#([^)]+)\)"/)![1];
    expect(edited).toMatch(new RegExp(`<marker id="${markerId}"[^>]*markerWidth="6"`));
    // The route arrows keep their opacity and their start dot.
    expect(edited).toMatch(/<line\b[^>]*stroke="#1e3a8a"[^>]*stroke-opacity="0.85"[^>]*stroke-linecap="round"/);
    expect(edited).toContain('data-serve-start-zone');
  });

  it('keeps the fans that reach a corner of the court with all their corners, also when moved', () => {
    const piece = firstPiece(withView, (id) => id.startsWith('attacker:'));
    const drawing = openPieceCourtForEditing(piece, 'main')!;
    const fan = drawing.shapes.find((shape) => shape.kind === 'cone' && shape.extraPoints?.length);
    expect(fan).toBeDefined();
    const moved = moveDrawingShape(drawing, fan!.id, { x: 30, y: 50 });
    const svg = buildTacticalBoardSvg(moved);
    const tag = svg.slice(svg.indexOf(`data-shape-id="${fan!.id}"`)).split('>')[0];
    const polygon = tag.match(/points="([^"]*)"/)![1];
    expect(polygon.trim().split(/\s+/)).toHaveLength(4);
  });
});

describe('drawings saved before keep their look', () => {
  const saved: OpponentReportDrawing = {
    id: 'saved', title: 'Saved before', note: '', court: 'half', orientation: 'vertical',
    shapes: [
      { id: 't1', kind: 'text', text: 'Late', x: 20, y: 20, color: '#0f172a', fontSize: 10, fontWeight: 'normal', anchor: 'start' },
      { id: 'p1', kind: 'player', team: 'opponent', number: '7', label: 'Rossi', x: 50, y: 60, fillColor: '#475569', strokeColor: '#ffffff', textColor: '#ffffff', radius: 11 },
      { id: 'a1', kind: 'arrow', team: 'own', x1: 10, y1: 90, x2: 80, y2: 30, color: '#111827', strokeWidth: 2.2 },
      { id: 'a2', kind: 'arrow', team: 'opponent', x1: 30, y1: 30, x2: 60, y2: 40, cx: 45, cy: 20, variant: 'move' },
      { id: 'a3', kind: 'arrow', team: 'opponent', x1: 5, y1: 5, x2: 15, y2: 50 },
      { id: 'c1', kind: 'cone', team: 'opponent', x1: 50, y1: 5, x2: 10, y2: 95, x3: 40, y3: 95, color: '#dc2626', opacity: 0.3 },
      { id: 'n1', kind: 'text', text: 'Bianchi', x: 70, y: 70, isPlayerName: true },
      { id: 'z1', kind: 'area', x: 60, y: 80, rx: 10, ry: 8 },
    ],
  };

  it('renders a drawing without the new details exactly as version 0.55.0 did', () => {
    // Hashes of the markup 0.55.0 produced for this drawing, with and without names.
    expect(sha(buildTacticalBoardSvg(saved, { netLabel: 'Net', showNames: true }))).toBe('0b28250f6523d3b837d8c02737b8ee0f464609edc71b213d14568483fb0a307c');
    expect(sha(buildTacticalBoardSvg(saved, { netLabel: 'Net', showNames: false }))).toBe('70f23e171a7b099642c69e4907d1a67948dc3d0e7fa7f3f402f15f28f369c757');
    expect(normalizeOpponentReportDrawing(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });
});
