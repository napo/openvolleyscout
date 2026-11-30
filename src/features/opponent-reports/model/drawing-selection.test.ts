// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { OpponentReportDrawing, OpponentReportShape } from '@src/domain/opponent-report/types';
import { removeSelection, shapesInRect, toggleSelection, translateSelection } from './drawing-selection';
import { buildDefenseSchemeShapes, factoryDefenseScheme } from './defense-scheme';
import { buildAttackerCourtSvg } from './report-view';
import { extractEditableDrawingFromSvg } from './tactical-board';

const legend = { fans: 'Fans', arrow: 'Arrow', scoring: '{{points}} {{share}}' };
const shapes: OpponentReportShape[] = [
  { id: 'p', kind: 'player', team: 'own', number: '1', x: 20, y: 20 },
  { id: 't', kind: 'text', text: 'A', x: 70, y: 70 },
  { id: 'a', kind: 'arrow', team: 'own', x1: 10, y1: 60, x2: 30, y2: 90 },
  { id: 'c', kind: 'cone', team: 'own', x1: 50, y1: 10, x2: 40, y2: 40, x3: 60, y3: 40 },
  { id: 'e', kind: 'area', x: 80, y: 20, rx: 5, ry: 5 },
];
const plain: OpponentReportDrawing = { id: 'd', title: '', court: 'half', orientation: 'vertical', note: '', shapes };

describe('drawing multi-selection', () => {
  it('adds and removes a shape with shift/ctrl-click', () => {
    expect(toggleSelection([], 'p')).toEqual(['p']);
    expect(toggleSelection(['p', 't'], 'p')).toEqual(['t']);
    expect(toggleSelection(['p'], 't')).toEqual(['p', 't']);
  });

  it('picks the shapes a rectangle touches, drawn in any direction', () => {
    expect(shapesInRect(shapes, { x1: 0, y1: 0, x2: 45, y2: 45 }).sort()).toEqual(['c', 'p']);
    expect(shapesInRect(shapes, { x1: 100, y1: 100, x2: 65, y2: 65 })).toEqual(['t']);
    expect(shapesInRect(shapes, { x1: 74, y1: 14, x2: 76, y2: 16 })).toEqual(['e']);
    expect(shapesInRect(shapes, { x1: 90, y1: 90, x2: 95, y2: 95 })).toEqual([]);
  });

  it('moves every selected shape by the same amount and leaves the others', () => {
    const next = translateSelection(plain, ['p', 'a', 'c'], 5, 3);
    const byId = Object.fromEntries(next.shapes.map((shape) => [shape.id, shape]));
    expect(byId.p).toMatchObject({ x: 25, y: 23 });
    expect(byId.a).toMatchObject({ x1: 15, y1: 63, x2: 35, y2: 93 });
    expect(byId.c).toMatchObject({ x1: 55, y1: 13 });
    expect(byId.t).toEqual(shapes[1]);
    expect(removeSelection(plain, ['p', 't']).shapes.map((shape) => shape.id)).toEqual(['a', 'c', 'e']);
  });

  it('stops the whole group when one defence dot reaches the court line, so the group keeps its shape', () => {
    const base = extractEditableDrawingFromSvg(buildAttackerCourtSvg([], 'A', legend), 'piece-main', 'A');
    const dots = buildDefenseSchemeShapes(base, factoryDefenseScheme('from4'), 'x');
    const drawing = { ...base, shapes: [...base.shapes, ...dots] };
    const ids = dots.map((dot) => dot.id);
    const moved = translateSelection(drawing, ids, 50, 0).shapes.filter((shape) => ids.includes(shape.id)) as Array<{ x: number; y: number }>;
    const shifts = moved.map((shape, index) => Math.round((shape.x - dots[index].x) * 1000) / 1000);
    expect(new Set(shifts).size).toBe(1);
    expect(shifts[0]).toBeGreaterThanOrEqual(0);
    expect(shifts[0]).toBeLessThan(50);
    moved.forEach((shape, index) => expect(shape.y).toBe(dots[index].y));
  });
});
