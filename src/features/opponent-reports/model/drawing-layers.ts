// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The level of a shape in a drawing: moving it one step up or down puts it in front of, or behind, the
 * shape next to it. A drawing that paints by kind (areas, arrows, dots, texts) is first written out in
 * that very order and marked as layered, so nothing changes on the page until a shape is moved.
 */
import type { OpponentReportDrawing, OpponentReportShape } from '@src/domain/opponent-report/types';
import { drawingPaintOrder } from './tactical-board';

export type DrawingLayerMove = 'forward' | 'backward' | 'front' | 'back';

/** The drawing with the chosen shapes moved in the paint order; unchanged when they cannot move that way. */
export function moveDrawingLayer(drawing: OpponentReportDrawing, ids: readonly string[], move: DrawingLayerMove): OpponentReportDrawing {
  const chosen = new Set(ids);
  const order = drawingPaintOrder(drawing);
  if (!order.some((shape) => chosen.has(shape.id))) return drawing;
  let next = [...order];
  if (move === 'front' || move === 'back') {
    const picked = next.filter((shape) => chosen.has(shape.id));
    const rest = next.filter((shape) => !chosen.has(shape.id));
    next = move === 'front' ? [...rest, ...picked] : [...picked, ...rest];
  } else if (move === 'forward') {
    for (let index = next.length - 2; index >= 0; index -= 1) {
      if (chosen.has(next[index].id) && !chosen.has(next[index + 1].id)) [next[index], next[index + 1]] = [next[index + 1], next[index]];
    }
  } else {
    for (let index = 1; index < next.length; index += 1) {
      if (chosen.has(next[index].id) && !chosen.has(next[index - 1].id)) [next[index], next[index - 1]] = [next[index - 1], next[index]];
    }
  }
  const unchanged = next.every((shape, index) => shape === order[index]);
  if (unchanged) return drawing;
  return { ...drawing, shapes: next, layered: true };
}

/** Whether the first chosen shape can still go up (or down): to enable the buttons. */
export function canMoveDrawingLayer(drawing: OpponentReportDrawing, ids: readonly string[], move: 'forward' | 'backward'): boolean {
  const chosen = new Set(ids);
  const order = drawingPaintOrder(drawing);
  return order.some((shape, index) => chosen.has(shape.id) && order[move === 'forward' ? index + 1 : index - 1] !== undefined && !chosen.has(order[move === 'forward' ? index + 1 : index - 1].id));
}

/**
 * The shapes with a new one added. A drawing that paints by kind shows an area behind everything on its
 * own; a layered one (list order) would put it in front of the dots, so a new area goes to the back there.
 */
export function addShapeAtLevel(drawing: Pick<OpponentReportDrawing, 'shapes' | 'layered'>, shape: OpponentReportShape): OpponentReportShape[] {
  return drawing.layered && shape.kind === 'area' ? [shape, ...drawing.shapes] : [...drawing.shapes, shape];
}
