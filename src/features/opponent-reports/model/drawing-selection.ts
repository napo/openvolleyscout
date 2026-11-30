// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Several shapes selected at once in the drawing editor: shift/ctrl-click to add or remove one,
 * a rectangle drawn on an empty area to pick every shape it touches, and a group move that keeps
 * the defence dots inside the court (the whole group stops at the first dot that reaches a line).
 */
import type { OpponentReportDrawing, OpponentReportShape } from '@src/domain/opponent-report/types';
import { clampCourtCoord, translateDrawingArrow, translateDrawingCone } from './tactical-board';
import { clampDefenseDotPosition } from './defense-scheme';

export interface SelectionRect { x1: number; y1: number; x2: number; y2: number }

/** Shift/ctrl-click: adds the shape, or removes it when it is already selected. */
export function toggleSelection(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((entry) => entry !== id) : [...selected, id];
}

/** The box of a shape, in court percentages. */
export function shapeBounds(shape: OpponentReportShape): SelectionRect {
  const box = (xs: number[], ys: number[]) => ({ x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) });
  switch (shape.kind) {
    case 'area': return { x1: shape.x - shape.rx, y1: shape.y - shape.ry, x2: shape.x + shape.rx, y2: shape.y + shape.ry };
    case 'arrow': return box([shape.x1, shape.x2, ...(shape.cx !== undefined ? [shape.cx] : [])], [shape.y1, shape.y2, ...(shape.cy !== undefined ? [shape.cy] : [])]);
    case 'cone': return box(
      [shape.x1, shape.x2, shape.x3, ...(shape.extraPoints ?? []).map((point) => point.x)],
      [shape.y1, shape.y2, shape.y3, ...(shape.extraPoints ?? []).map((point) => point.y)],
    );
    default: return { x1: shape.x, y1: shape.y, x2: shape.x, y2: shape.y };
  }
}

/** The shapes a selection rectangle touches (drawn in any direction). */
export function shapesInRect(shapes: readonly OpponentReportShape[], rect: SelectionRect): string[] {
  const left = Math.min(rect.x1, rect.x2);
  const right = Math.max(rect.x1, rect.x2);
  const top = Math.min(rect.y1, rect.y2);
  const bottom = Math.max(rect.y1, rect.y2);
  return shapes.filter((shape) => {
    const box = shapeBounds(shape);
    return box.x2 >= left && box.x1 <= right && box.y2 >= top && box.y1 <= bottom;
  }).map((shape) => shape.id);
}

/**
 * Moves the selected shapes together by (dx, dy) court percentages. Defence dots never leave the
 * court: the move is shortened for the whole group so it keeps its shape.
 */
export function translateSelection(
  drawing: OpponentReportDrawing,
  ids: readonly string[],
  dx: number,
  dy: number,
): OpponentReportDrawing {
  const selected = new Set(ids);
  let lowX = -Infinity; let highX = Infinity; let lowY = -Infinity; let highY = Infinity;
  for (const shape of drawing.shapes) {
    if (!selected.has(shape.id) || shape.kind !== 'player' || shape.defenseSlot === undefined) continue;
    const far = 1000;
    const min = clampDefenseDotPosition(drawing, shape, { x: shape.x - far, y: shape.y - far });
    const max = clampDefenseDotPosition(drawing, shape, { x: shape.x + far, y: shape.y + far });
    lowX = Math.max(lowX, Math.min(0, min.x - shape.x)); highX = Math.min(highX, Math.max(0, max.x - shape.x));
    lowY = Math.max(lowY, Math.min(0, min.y - shape.y)); highY = Math.min(highY, Math.max(0, max.y - shape.y));
  }
  const moveX = Math.min(highX, Math.max(lowX, dx));
  const moveY = Math.min(highY, Math.max(lowY, dy));
  let next = drawing;
  for (const shape of drawing.shapes) {
    if (!selected.has(shape.id)) continue;
    if (shape.kind === 'arrow') next = translateDrawingArrow(next, shape.id, moveX, moveY);
    else if (shape.kind === 'cone') next = translateDrawingCone(next, shape.id, moveX, moveY);
    else {
      next = {
        ...next,
        shapes: next.shapes.map((entry) => entry.id === shape.id && 'x' in entry
          ? { ...entry, x: clampCourtCoord(shape.x + moveX), y: clampCourtCoord(shape.y + moveY) } as OpponentReportShape
          : entry),
      };
    }
  }
  return next;
}

/** The drawing without the selected shapes. */
export function removeSelection(drawing: OpponentReportDrawing, ids: readonly string[]): OpponentReportDrawing {
  const selected = new Set(ids);
  return { ...drawing, shapes: drawing.shapes.filter((shape) => !selected.has(shape.id)) };
}
