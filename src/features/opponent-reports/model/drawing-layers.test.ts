import { describe, expect, it } from 'vitest';
import type { OpponentReportDrawing, OpponentReportShape } from '@src/domain/opponent-report/types';
import { canMoveDrawingLayer, moveDrawingLayer } from './drawing-layers';
import { drawingPaintOrder } from './tactical-board';

const area: OpponentReportShape = { id: 'a', kind: 'area', x: 50, y: 50, rx: 10, ry: 10 };
const dot: OpponentReportShape = { id: 'p', kind: 'player', team: 'own', number: '1', x: 40, y: 40 };
const label: OpponentReportShape = { id: 't', kind: 'text', text: 'Zone', x: 10, y: 10 };
const drawing = (shapes: OpponentReportShape[]): OpponentReportDrawing => ({ id: 'd', title: '', note: '', court: 'half', orientation: 'vertical', shapes });
const ids = (value: OpponentReportDrawing) => drawingPaintOrder(value).map((shape) => shape.id);

describe('drawing layers', () => {
  it('keeps the look until a shape moves, then follows the list', () => {
    const start = drawing([label, dot, area]);
    expect(ids(start)).toEqual(['a', 'p', 't']);
    const moved = moveDrawingLayer(start, ['a'], 'forward');
    expect(moved.layered).toBe(true);
    expect(ids(moved)).toEqual(['p', 'a', 't']);
    expect(ids(moveDrawingLayer(moved, ['a'], 'backward'))).toEqual(['a', 'p', 't']);
  });
  it('goes to the very front or back, and several shapes keep their order', () => {
    const start = drawing([area, dot, label]);
    expect(ids(moveDrawingLayer(start, ['a'], 'front'))).toEqual(['p', 't', 'a']);
    expect(ids(moveDrawingLayer(start, ['t', 'p'], 'back'))).toEqual(['p', 't', 'a']);
    expect(ids(moveDrawingLayer(start, ['a', 'p'], 'forward'))).toEqual(['t', 'a', 'p']);
  });
  it('does nothing at the ends and tells the buttons', () => {
    const start = drawing([area, dot, label]);
    expect(moveDrawingLayer(start, ['t'], 'forward')).toBe(start);
    expect(canMoveDrawingLayer(start, ['t'], 'forward')).toBe(false);
    expect(canMoveDrawingLayer(start, ['t'], 'backward')).toBe(true);
    expect(canMoveDrawingLayer(start, ['a'], 'backward')).toBe(false);
  });
});
