import { describe, expect, it } from 'vitest';
import type { OpponentReportArrowShape, OpponentReportAreaShape, OpponentReportShape, OpponentReportTextShape } from '@src/domain/opponent-report/types';
import {
  defenseSchemeObjectsOfShapes, isDefenseSchemeObject, parseDefenseSchemeObjects, withDefenseSchemeObjects, factoryDefenseScheme,
} from './defense-scheme';
import { buildDefenseSystemDrawing } from './defense-system-page';

const own = (shape: OpponentReportShape) => shape;
const text: OpponentReportTextShape = { id: 'shape-1-a', kind: 'text', text: 'Competence', x: 20, y: 30, color: '#dc2626' };
const area: OpponentReportAreaShape = { id: 'shape-2-b', kind: 'area', x: 40, y: 50, rx: 12, ry: 9, opacity: 0.4 };
const dashed: OpponentReportArrowShape = { id: 'shape-3-c', kind: 'arrow', team: 'own', x1: 10, y1: 10, x2: 60, y2: 70, variant: 'move', cx: 30, cy: 20 };

describe('defence scheme objects', () => {
  it('keeps what the coach drew, not dots or shapes of the analysis court', () => {
    const dot = own({ id: 'shape-9-defense-0', kind: 'player', team: 'own', number: '1', x: 1, y: 1, defenseSlot: 0 });
    const extracted = own({ id: 'arrow-3', kind: 'arrow', team: 'own', x1: 0, y1: 0, x2: 5, y2: 5 });
    expect(isDefenseSchemeObject(dot)).toBe(false);
    expect(isDefenseSchemeObject(extracted)).toBe(false);
    expect(defenseSchemeObjectsOfShapes([dot, extracted, text, area, dashed]).map((shape) => shape.kind)).toEqual(['text', 'area', 'arrow']);
  });

  it('reads them back from the stored value, dropping what is unusable', () => {
    const stored = { objects: JSON.parse(JSON.stringify([text, area, dashed, { kind: 'text', text: 'x' }, { kind: 'area', x: 'a' }, null, { kind: 'cone' }])) };
    const read = parseDefenseSchemeObjects(stored);
    expect(read.map((shape) => shape.kind)).toEqual(['text', 'area', 'arrow']);
    expect(read[2]).toMatchObject({ variant: 'move', cx: 30, cy: 20 });
    expect(parseDefenseSchemeObjects({ slots: [] })).toEqual([]);
  });

  it('replaces the objects of an earlier scheme and keeps the hand-drawn ones', () => {
    const first = withDefenseSchemeObjects([], [text, area], 'p1');
    expect(first.map((shape) => shape.id)).toEqual(['p1-obj-0', 'p1-obj-1']);
    const mine = own({ id: 'shape-77-z', kind: 'text', text: 'mine', x: 5, y: 5 });
    const second = withDefenseSchemeObjects([...first, mine], [dashed], 'p2');
    expect(second.map((shape) => shape.id)).toEqual(['shape-77-z', 'p2-obj-0']);
    // Copied objects are objects of the scheme too: they go with the next save.
    expect(defenseSchemeObjectsOfShapes(second)).toHaveLength(2);
  });

  it('puts them on a defence page', () => {
    const drawing = buildDefenseSystemDrawing({ id: 'page', title: 'From 4', group: 'from4', slots: factoryDefenseScheme('from4'), objects: [text, dashed] });
    expect(drawing.shapes.filter((shape) => shape.kind === 'text' || shape.kind === 'arrow')).toHaveLength(2);
    expect(drawing.shapes.filter((shape) => shape.kind === 'player')).toHaveLength(6);
  });
});
