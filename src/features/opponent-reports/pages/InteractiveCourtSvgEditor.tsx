import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from '@src/i18n';
import type {
  OpponentReportDrawing,
  OpponentReportDrawingTeam,
  OpponentReportShape,
} from '@src/domain/opponent-report/types';
import type { ReportPlayer } from '../model/report-metrics';
import {
  addDrawingShape,
  buildTacticalBoardCourtLinesSvg,
  clampCourtCoord,
  courtPercentToSvgPoint,
  createDrawingHistory,
  drawingPaintOrder,
  duplicateDrawingShape,
  drawingTextContrast,
  curveDrawingArrow,
  getTacticalBoardDimensionsForDrawing,
  moveDrawingShape,
  playerNumberFontSize,
  pushDrawingHistory,
  redoDrawingHistory,
  removeDrawingShape,
  TEAM_COLORS,
  translateDrawingArrow,
  translateDrawingCone,
  undoDrawingHistory,
  updateArrowHandle,
  updateConeHandle,
  updateDrawingShape,
  type DrawingHistoryState } from '../model/tactical-board';

import { DrawingToolbar, DRAWING_TOOLS, type DrawingTool } from './DrawingToolbar';
import { DrawingProperties, type DrawingPointHandle } from './DrawingProperties';
import { drawingViewport, clampDrawingZoom, clientPointToDrawingCourt } from '../model/drawing-viewport';
import type { ChartRotation } from '@src/lib/utils/chart-rotation';
import { removeSelection, shapesInRect, toggleSelection, translateSelection } from '../model/drawing-selection';
import { addShapeAtLevel, moveDrawingLayer, canMoveDrawingLayer, type DrawingLayerMove } from '../model/drawing-layers';
import { clampDefenseDotPosition, cleanDefenseSchemeName, defenseSchemeObjectsOfShapes, defenseSlotsOfShapes, withDefenseSchemeObjects, DEFENSE_SCHEME_NAME_MAX, hasDefenseScheme, withDefaultDefenseScheme, withDefenseSchemeSlots, type DefenseSchemeGroup } from '../model/defense-scheme';
import { deleteNamedDefenseScheme, listNamedDefenseSchemes, loadDefenseSchemeDefault, resetDefenseScheme, saveDefenseSchemeDefault, saveNamedDefenseScheme, type NamedDefenseScheme } from '../defense-scheme-storage';
type ToolMode = DrawingTool;

type DragOperation =
  | { kind: 'shape'; shapeId: string; offsetX?: number; offsetY?: number }
  | { kind: 'pan'; clientX: number; clientY: number; panX: number; panY: number }
  | { kind: 'area-handle'; shapeId: string }
  | { kind: 'arrow-body'; shapeId: string; lastX: number; lastY: number }
  | { kind: 'arrow-handle'; shapeId: string; handle: 'start' | 'end' | 'control' }
  | { kind: 'cone-body'; shapeId: string; lastX: number; lastY: number }
  | { kind: 'cone-handle'; shapeId: string; handle: 'apex' | 'left' | 'right' }
  | { kind: 'new-arrow'; shapeId: string }
  | { kind: 'new-cone'; shapeId: string; originX: number; originY: number }
  | { kind: 'group'; shapeId: string; ids: string[]; originX: number; originY: number; start: OpponentReportShape[] }
  | { kind: 'marquee'; originX: number; originY: number; additive: boolean };

const newShapeId = () => `shape-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const NEUTRAL_BG_COLORS = new Set(['#ffffff', '#f8fafc', '#f1f5f9', '#e2e8f0', '#cbd5e1', '#94a3b8']);

function normalizeHexColor(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/.test(trimmed)) return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  return null;
}

function extractDrawingColors(drawing: OpponentReportDrawing): string[] {
  const seen = new Set<string>();
  const add = (raw: string | undefined) => {
    const hex = normalizeHexColor(raw);
    if (!hex || NEUTRAL_BG_COLORS.has(hex) || seen.has(hex)) return;
    seen.add(hex);
  };
  for (const shape of drawing.shapes) {
    if (shape.kind === 'player') { add(shape.fillColor); add(shape.strokeColor); }
    else add(shape.color);
  }
  if (drawing.backgroundSvg) {
    for (const match of drawing.backgroundSvg.matchAll(/(?:fill|stroke)\s*=\s*["'](#[0-9a-fA-F]{3,6})["']/g)) {
      add(match[1]);
      if (seen.size >= 8) break;
    }
  }
  add(TEAM_COLORS.opponent.fill);
  add(TEAM_COLORS.own.fill);
  return [...seen].slice(0, 10);
}

export function InteractiveCourtSvgEditor({
  drawing,
  rosterPlayers,
  opponentTeamName,
  ownTeamName,
  allowLayoutChange = false,
  rotation,
  defenseSchemeGroup = null,
  onChange,
  onOpenHeatmapGrid,
  onReset,
  onClose,
}: {
  drawing: OpponentReportDrawing;
  rosterPlayers: readonly ReportPlayer[];
  opponentTeamName?: string;
  ownTeamName?: string;
  allowLayoutChange?: boolean;
  rotation?: ChartRotation;
  /** Scheme group of an attacker court whose view keeps one attack start zone; null = no defence scheme. */
  defenseSchemeGroup?: DefenseSchemeGroup | null;
  onChange: (next: OpponentReportDrawing) => void;
  onOpenHeatmapGrid?: () => void;
  onReset?: () => void;
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const favoriteColors = useMemo(() => extractDrawingColors(drawing), [drawing]);
  const [tool, setTool] = useState<ToolMode>('select');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [inkColor, setInkColor] = useState<string>(() => favoriteColors[0] ?? TEAM_COLORS.opponent.fill);
  const editorId = useId().replace(/:/g, '');
  const propertyStartRef = useRef<OpponentReportShape[] | null>(null);
  const [team, setTeam] = useState<OpponentReportDrawingTeam>('opponent');
  const [jerseyInput, setJerseyInput] = useState<string>('1');
  const [textInput, setTextInput] = useState<string>('');
  const [selection, setSelection] = useState<string[]>([]);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  // The properties panel and the handles work on one shape: they show only for a single selection.
  const selectedShapeId = selection.length === 1 ? selection[0] : null;
  const setSelectedShapeId = (id: string | null) => setSelection(id ? [id] : []);
  const selectedIds = useMemo(() => new Set(selection), [selection]);
  const [newShapeNeedsLegendId, setNewShapeNeedsLegendId] = useState<string | null>(null);
  const [history, setHistory] = useState<DrawingHistoryState>(() => createDrawingHistory(drawing.shapes));

  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<DragOperation | null>(null);
  const liveShapesRef = useRef(drawing.shapes);
  liveShapesRef.current = drawing.shapes;
  const preDragShapesRef = useRef<OpponentReportShape[] | null>(null);

  // The group's default changes only when the coach presses the button: moving a dot never saves anything by itself.
  const [defenseNotice, setDefenseNotice] = useState('');
  useEffect(() => { setDefenseNotice(''); }, [drawing.id, defenseSchemeGroup]);
  const addDefenseScheme = async () => {
    if (!defenseSchemeGroup || hasDefenseScheme(drawing)) return;
    const saved = await loadDefenseSchemeDefault(defenseSchemeGroup).catch(() => ({ slots: [], objects: [] }));
    const next = withDefaultDefenseScheme({ ...drawing, shapes: liveShapesRef.current }, defenseSchemeGroup, saved, newShapeId()).shapes;
    applyShapesWithHistory(next);
  };

  // Schemes saved under a name ("High ball"): chosen into this drawing as a copy, saved only on request.
  const [namedSchemes, setNamedSchemes] = useState<NamedDefenseScheme[]>([]);
  const [pickedSchemeId, setPickedSchemeId] = useState('');
  const [schemeName, setSchemeName] = useState('');
  const [schemeNotice, setSchemeNotice] = useState('');
  const refreshNamedSchemes = async () => {
    if (!defenseSchemeGroup) { setNamedSchemes([]); return; }
    setNamedSchemes(await listNamedDefenseSchemes(defenseSchemeGroup).catch(() => []));
  };
  useEffect(() => { setPickedSchemeId(''); setSchemeNotice(''); void refreshNamedSchemes(); }, [defenseSchemeGroup]);
  const pickDefenseScheme = (id: string) => {
    setPickedSchemeId(id);
    setSchemeNotice('');
    const scheme = namedSchemes.find((entry) => entry.id === id);
    if (!scheme || !defenseSchemeGroup) return;
    // The dots become a copy of the scheme; the last layout of the group is not touched by choosing it.
    const prefix = newShapeId();
    const next = withDefenseSchemeObjects(withDefenseSchemeSlots({ ...drawing, shapes: liveShapesRef.current }, defenseSchemeGroup, scheme.slots, prefix).shapes, scheme.objects, prefix);
    applyShapesWithHistory(next);
  };
  const saveDefenseSchemeAsNamed = async () => {
    if (!defenseSchemeGroup) return;
    const name = cleanDefenseSchemeName(schemeName);
    const slots = defenseSlotsOfShapes(drawing, liveShapesRef.current);
    if (!name || slots.length === 0) return;
    const id = await saveNamedDefenseScheme(defenseSchemeGroup, name, slots, defenseSchemeObjectsOfShapes(liveShapesRef.current)).catch(() => null);
    if (!id) return;
    await refreshNamedSchemes();
    setPickedSchemeId(id);
    setSchemeName('');
    setSchemeNotice(t('tacticalEditorDefenseSchemeSaved', { name, group: t(`tacticalEditorDefenseGroup_${defenseSchemeGroup}`) }));
  };
  // Replaces the picked scheme with the current dots: only on request, after a question asked in the window itself.
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  useEffect(() => { setConfirmOverwrite(false); }, [pickedSchemeId, drawing.id]);
  const overwritePickedDefenseScheme = async () => {
    const scheme = namedSchemes.find((entry) => entry.id === pickedSchemeId);
    if (!scheme || !defenseSchemeGroup) return;
    const slots = defenseSlotsOfShapes(drawing, liveShapesRef.current);
    if (slots.length === 0) return;
    setConfirmOverwrite(false);
    const id = await saveNamedDefenseScheme(defenseSchemeGroup, scheme.name, slots, defenseSchemeObjectsOfShapes(liveShapesRef.current)).catch(() => null);
    if (!id) return;
    await refreshNamedSchemes();
    setPickedSchemeId(id);
    setSchemeNotice(t('tacticalEditorDefenseSchemeOverwritten', { name: scheme.name }));
  };
  const makeDefenseSchemeDefault = async () => {
    if (!defenseSchemeGroup) return;
    const slots = defenseSlotsOfShapes(drawing, liveShapesRef.current);
    if (slots.length === 0) return;
    const written = await saveDefenseSchemeDefault(defenseSchemeGroup, slots, defenseSchemeObjectsOfShapes(liveShapesRef.current)).catch(() => false);
    if (written) setDefenseNotice(t('tacticalEditorDefenseDefaultSaved', { group: t(`tacticalEditorDefenseGroup_${defenseSchemeGroup}`) }));
  };
  const deletePickedDefenseScheme = async () => {
    const scheme = namedSchemes.find((entry) => entry.id === pickedSchemeId);
    if (!scheme) return;
    await deleteNamedDefenseScheme(scheme.id).catch(() => false);
    await refreshNamedSchemes();
    setPickedSchemeId('');
    setSchemeNotice(t('tacticalEditorDefenseSchemeDeleted', { name: scheme.name }));
  };

  useEffect(() => {
    setHistory(createDrawingHistory(drawing.shapes));
    setSelectedShapeId(null);
    setZoom(1); setPan({ x: 0, y: 0 });
  }, [drawing.id]);

  const dims = useMemo(
    () => getTacticalBoardDimensionsForDrawing(drawing),
    [drawing.court, drawing.orientation, drawing.backgroundSvg, drawing.viewBoxWidth, drawing.viewBoxHeight],
  );

  const isQuarterRotated = rotation === 90 || rotation === 270;
  const canvasWidth = isQuarterRotated ? dims.height : dims.width;
  const canvasHeight = isQuarterRotated ? dims.width : dims.height;
  const rotationTransform = rotation === 90
    ? `translate(${dims.height} 0) rotate(90)`
    : rotation === 180
      ? `translate(${dims.width} ${dims.height}) rotate(180)`
      : rotation === 270
        ? `translate(0 ${dims.width}) rotate(270)`
        : undefined;

  const viewport = drawingViewport(canvasWidth, canvasHeight, zoom, pan);

  const selectedShape = useMemo(
    () => drawing.shapes.find((shape) => shape.id === selectedShapeId) ?? null,
    [drawing.shapes, selectedShapeId],
  );

  const applyShapesWithHistory = (nextShapes: OpponentReportShape[]) => {
    liveShapesRef.current = nextShapes;
    setHistory((prev) => pushDrawingHistory(prev, nextShapes));
    onChange({ ...drawing, shapes: nextShapes });
  };

  const applyShapesLive = (nextShapes: OpponentReportShape[]) => {
    liveShapesRef.current = nextShapes;
    onChange({ ...drawing, shapes: nextShapes });
  };

  const handleUndo = () => {
    if (history.past.length === 0) return;
    const nextHistory = undoDrawingHistory(history);
    setHistory(nextHistory);
    onChange({ ...drawing, shapes: nextHistory.present });
  };

  const handleRedo = () => {
    if (history.future.length === 0) return;
    const nextHistory = redoDrawingHistory(history);
    setHistory(nextHistory);
    onChange({ ...drawing, shapes: nextHistory.present });
  };

  const clientToCourtPercent = (clientX: number, clientY: number): { x: number; y: number } => {
    const svg = svgRef.current;
    if (!svg) return { x: 50, y: 50 };
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { x: 50, y: 50 };
    return clientPointToDrawingCourt({ x: clientX, y: clientY }, rect, viewport, dims, rotation);
  };

  const handleCanvasPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.currentTarget.focus();
    if (tool === 'pan') {
      dragRef.current = { kind: 'pan', clientX: event.clientX, clientY: event.clientY, panX: pan.x, panY: pan.y };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    const pt = clientToCourtPercent(event.clientX, event.clientY);

    if (tool === 'area') {
      const shape: OpponentReportShape = { id: newShapeId(), kind: 'area', x: pt.x, y: pt.y, rx: 12, ry: 10, color: inkColor };
      applyShapesWithHistory(addShapeAtLevel(drawing, shape));
      setSelectedShapeId(shape.id);
      return;
    }
    if (tool === 'player') {
      const id = newShapeId();
      const shape: OpponentReportShape = {
        id,
        kind: 'player',
        team,
        number: jerseyInput.trim(),
        fillColor: inkColor, strokeColor: inkColor, textColor: drawingTextContrast(inkColor),
        x: pt.x,
        y: pt.y,
      };
      const updated = addDrawingShape(drawing, shape);
      applyShapesWithHistory(updated.shapes);
      setSelectedShapeId(id);
      setNewShapeNeedsLegendId(id);
      return;
    }

    if (tool === 'text') {
      const id = newShapeId();
      const shape: OpponentReportShape = {
        id,
        kind: 'text',
        color: inkColor,
        text: textInput.trim() || t('opponentReportBoardTextValue'),
        x: pt.x,
        y: pt.y,
      };
      const updated = addDrawingShape(drawing, shape);
      applyShapesWithHistory(updated.shapes);
      setSelectedShapeId(id);
      setNewShapeNeedsLegendId(id);
      return;
    }

    if (tool === 'arrow' || tool === 'move') {
      const id = newShapeId();
      const isMove = tool === 'move';
      const shape: OpponentReportShape = {
        id,
        kind: 'arrow',
        ...(isMove ? { variant: 'move', strokeWidth: 1.6 } : {}),
        color: isMove ? '#475569' : inkColor,
        team,
        x1: pt.x,
        y1: pt.y,
        x2: clampCourtCoord(pt.x + 8),
        y2: clampCourtCoord(pt.y + 8),
      };
      preDragShapesRef.current = drawing.shapes;
      const updated = addDrawingShape(drawing, shape);
      applyShapesLive(updated.shapes);
      setSelectedShapeId(id);
      setNewShapeNeedsLegendId(id);
      dragRef.current = { kind: 'new-arrow', shapeId: id };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (tool === 'cone') {
      const id = newShapeId();
      const shape: OpponentReportShape = {
        id,
        kind: 'cone',
        team,
        x1: pt.x,
        y1: pt.y,
        x2: clampCourtCoord(pt.x - 12),
        y2: clampCourtCoord(pt.y + 35),
        x3: clampCourtCoord(pt.x + 12),
        y3: clampCourtCoord(pt.y + 35),
        color: inkColor,
        opacity: 0.28,
      };
      preDragShapesRef.current = drawing.shapes;
      const updated = addDrawingShape(drawing, shape);
      applyShapesLive(updated.shapes);
      setSelectedShapeId(id);
      setNewShapeNeedsLegendId(id);
      dragRef.current = { kind: 'new-cone', shapeId: id, originX: pt.x, originY: pt.y };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (tool === 'select') {
      const additive = event.shiftKey || event.ctrlKey || event.metaKey;
      if (!additive) setSelectedShapeId(null);
      dragRef.current = { kind: 'marquee', originX: pt.x, originY: pt.y, additive };
      setMarquee({ x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    setSelectedShapeId(null);
  };

  const startShapeDrag = (
    event: ReactPointerEvent<SVGElement>,
    operation: DragOperation,
    shapeId: string,
  ) => {
    if (!event.isPrimary || event.button !== 0 || (tool !== 'select' && !['arrow-handle', 'cone-handle', 'area-handle'].includes(operation.kind))) return;
    event.stopPropagation();
    const isHandle = ['arrow-handle', 'cone-handle', 'area-handle'].includes(operation.kind);
    if (!isHandle && (event.shiftKey || event.ctrlKey || event.metaKey)) {
      setSelection((current) => toggleSelection(current, shapeId));
      svgRef.current?.focus();
      return;
    }
    preDragShapesRef.current = drawing.shapes;
    if (!isHandle && selection.length > 1 && selection.includes(shapeId)) {
      // Dragging one shape of a multi-selection moves the whole selection.
      const point = clientToCourtPercent(event.clientX, event.clientY);
      svgRef.current?.focus();
      dragRef.current = { kind: 'group', shapeId, ids: selection, originX: point.x, originY: point.y, start: drawing.shapes };
      svgRef.current?.setPointerCapture(event.pointerId);
      return;
    }
    setSelectedShapeId(shapeId);
    if (operation.kind === 'shape') {
      const shape = drawing.shapes.find((entry) => entry.id === shapeId);
      const point = clientToCourtPercent(event.clientX, event.clientY);
      if (shape && 'x' in shape) operation = { ...operation, offsetX: shape.x - point.x, offsetY: shape.y - point.y };
    }
    svgRef.current?.focus();
    dragRef.current = operation;
    svgRef.current?.setPointerCapture(event.pointerId);
  };

  const handleCanvasPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const op = dragRef.current;
    if (!op) return;
    if (op.kind === 'pan') {
      const rect = event.currentTarget.getBoundingClientRect();
      const next = drawingViewport(dims.width, dims.height, zoom, {
        x: op.panX - (event.clientX - op.clientX) / rect.width * viewport.width,
        y: op.panY - (event.clientY - op.clientY) / rect.height * viewport.height,
      });
      setPan({ x: next.x - (dims.width - next.width) / 2, y: next.y - (dims.height - next.height) / 2 });
      return;
    }
    const currentDrawing = { ...drawing, shapes: liveShapesRef.current };
    const pt = clientToCourtPercent(event.clientX, event.clientY);
    if (op.kind === 'marquee') {
      setMarquee({ x1: op.originX, y1: op.originY, x2: pt.x, y2: pt.y });
      return;
    }
    if (op.kind === 'group') {
      applyShapesLive(translateSelection({ ...drawing, shapes: op.start }, op.ids, pt.x - op.originX, pt.y - op.originY).shapes);
      return;
    }
    if (op.kind === 'area-handle') {
      applyShapesLive(updateDrawingShape(currentDrawing, op.shapeId, (shape) => shape.kind === 'area' ? { ...shape, rx: Math.max(1, Math.min(50, Math.abs(pt.x - shape.x))), ry: Math.max(1, Math.min(50, Math.abs(pt.y - shape.y))) } : shape).shapes);
      return;
    }

    if (op.kind === 'shape') {
      const updated = moveDrawingShape(currentDrawing, op.shapeId, clampDefenseDotPosition(currentDrawing, currentDrawing.shapes.find((entry) => entry.id === op.shapeId), { x: pt.x + (op.offsetX ?? 0), y: pt.y + (op.offsetY ?? 0) }));
      applyShapesLive(updated.shapes);
      return;
    }

    if (op.kind === 'arrow-body') {
      const dx = pt.x - op.lastX;
      const dy = pt.y - op.lastY;
      dragRef.current = { ...op, lastX: pt.x, lastY: pt.y };
      const updated = translateDrawingArrow(currentDrawing, op.shapeId, dx, dy);
      applyShapesLive(updated.shapes);
      return;
    }

    if (op.kind === 'cone-body') {
      const dx = pt.x - op.lastX;
      const dy = pt.y - op.lastY;
      dragRef.current = { ...op, lastX: pt.x, lastY: pt.y };
      const updated = translateDrawingCone(currentDrawing, op.shapeId, dx, dy);
      applyShapesLive(updated.shapes);
      return;
    }

    if (op.kind === 'arrow-handle') {
      const updated = updateArrowHandle(currentDrawing, op.shapeId, op.handle, pt.x, pt.y);
      applyShapesLive(updated.shapes);
      return;
    }

    if (op.kind === 'cone-handle') {
      const updated = updateConeHandle(currentDrawing, op.shapeId, op.handle, pt.x, pt.y);
      applyShapesLive(updated.shapes);
      return;
    }

    if (op.kind === 'new-arrow') {
      const updated = updateArrowHandle(currentDrawing, op.shapeId, 'end', pt.x, pt.y);
      applyShapesLive(updated.shapes);
      return;
    }

    if (op.kind === 'new-cone') {
      const spread = 12;
      const updated = updateDrawingShape(currentDrawing, op.shapeId, (shape) => (
        shape.kind === 'cone'
          ? {
            ...shape,
            x2: clampCourtCoord(pt.x - spread),
            y2: pt.y,
            x3: clampCourtCoord(pt.x + spread),
            y3: pt.y,
          }
          : shape
      ));
      applyShapesLive(updated.shapes);
    }
  };

  const handleCanvasPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    const op = dragRef.current;
    if (!op) return;
    dragRef.current = null;
    if (op.kind === 'marquee') {
      const pt = clientToCourtPercent(event.clientX, event.clientY);
      const rect = { x1: op.originX, y1: op.originY, x2: pt.x, y2: pt.y };
      const moved = Math.abs(rect.x2 - rect.x1) > 0.5 || Math.abs(rect.y2 - rect.y1) > 0.5;
      const picked = moved ? shapesInRect(liveShapesRef.current, rect) : [];
      setSelection((current) => op.additive ? [...new Set([...current, ...picked])] : picked);
      setMarquee(null);
    }
    // A click on one shape of a multi-selection, without moving it, selects only that shape.
    if (op.kind === 'group' && liveShapesRef.current === op.start) setSelectedShapeId(op.shapeId);
    if (svgRef.current?.hasPointerCapture(event.pointerId)) {
      svgRef.current.releasePointerCapture(event.pointerId);
    }
    if (preDragShapesRef.current) {
      const before = preDragShapesRef.current;
      const after = liveShapesRef.current;
      setHistory((prev) => pushDrawingHistory({ ...prev, present: before }, after));
      preDragShapesRef.current = null;
    }
  };

  const handleDeleteSelected = () => {
    if (selection.length === 0) return;
    const updated = selection.length === 1 ? removeDrawingShape(drawing, selection[0]) : removeSelection(drawing, selection);
    applyShapesWithHistory(updated.shapes);
    setSelectedShapeId(null);
  };

  const beginProperty = () => { propertyStartRef.current ??= liveShapesRef.current.map((shape) => ({ ...shape })); };
  const finishProperty = () => {
    const before = propertyStartRef.current;
    if (!before) return;
    propertyStartRef.current = null;
    const after = liveShapesRef.current;
    setHistory((previous) => pushDrawingHistory({ ...previous, present: before }, after));
  };
  const patchSelected = (change: (shape: OpponentReportShape) => OpponentReportShape) => {
    if (selection.length === 0) return;
    const next = { ...drawing, shapes: liveShapesRef.current.map((shape) => selectedIds.has(shape.id) ? change(shape) : shape) };
    if (propertyStartRef.current) applyShapesLive(next.shapes); else applyShapesWithHistory(next.shapes);
  };
  const changeColor = (color: string) => {
    setInkColor(color);
    patchSelected((shape) => shape.kind === 'player' ? { ...shape, fillColor: color, strokeColor: color, textColor: drawingTextContrast(color) } : { ...shape, color });
  };
  const chooseTeam = (side: OpponentReportDrawingTeam) => {
    setTeam(side);
    setInkColor(TEAM_COLORS[side].fill);
    patchSelected((shape) => 'team' in shape ? { ...shape, team: side, ...(shape.kind === 'player' ? { fillColor: TEAM_COLORS[side].fill, strokeColor: TEAM_COLORS[side].stroke, textColor: TEAM_COLORS[side].text } : { color: TEAM_COLORS[side].stroke }) } : shape);
  };
  const chooseTool = (next: DrawingTool) => {
    finishProperty();
    setTool(next); setSelectedShapeId(null);
    setInkColor(next === 'text' ? '#0f172a' : next === 'area' ? '#facc15' : (favoriteColors[0] ?? TEAM_COLORS[team].fill));
  };
  // The level of the chosen shapes: a step up or down in the paint order (the drawing becomes layered, looking the same).
  const moveSelectedLayer = (move: DrawingLayerMove) => {
    if (selection.length === 0) return;
    const current = { ...drawing, shapes: liveShapesRef.current };
    const next = moveDrawingLayer(current, selection, move);
    if (next === current) return;
    liveShapesRef.current = next.shapes;
    setHistory((prev) => pushDrawingHistory(prev, next.shapes));
    onChange(next);
  };
  const duplicateSelected = () => {
    if (!selectedShapeId) return;
    const id = newShapeId();
    applyShapesWithHistory(duplicateDrawingShape(drawing, selectedShapeId, id).shapes);
    setSelectedShapeId(id);
  };
  const changePoint = (handle: DrawingPointHandle, x: number, y: number) => {
    if (!selectedShapeId) return;
    const next = handle === 'position' ? moveDrawingShape(drawing, selectedShapeId, clampDefenseDotPosition(drawing, drawing.shapes.find((entry) => entry.id === selectedShapeId), { x, y }))
      : handle === 'start' || handle === 'end' || handle === 'control' ? updateArrowHandle(drawing, selectedShapeId, handle, x, y)
      : updateConeHandle(drawing, selectedShapeId, handle, x, y);
    applyShapesWithHistory(next.shapes);
  };
  const selectedColor = selectedShape?.kind === 'player' ? selectedShape.fillColor ?? TEAM_COLORS[selectedShape.team].fill
    : selectedShape?.kind === 'arrow' ? selectedShape.color ?? TEAM_COLORS[selectedShape.team].stroke
    : selectedShape?.kind === 'cone' ? selectedShape.color ?? TEAM_COLORS[selectedShape.team].fill
    : selectedShape?.kind === 'area' ? selectedShape.color ?? '#facc15'
    : selectedShape?.kind === 'text' ? selectedShape.color ?? '#0f172a' : inkColor;

  return (
    <div className="opponent-report__svg-editor tactical-drawing-editor" onKeyDown={(event) => {
      if (event.target instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName) || event.target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      if (event.ctrlKey || event.metaKey) {
        if (key === 'z') { event.preventDefault(); event.shiftKey ? handleRedo() : handleUndo(); }
        if (key === 'y') { event.preventDefault(); handleRedo(); }
        if (key === 'd') { event.preventDefault(); duplicateSelected(); }
        return;
      }
      if (event.altKey) return;
      const entry = DRAWING_TOOLS.find((item) => item.key === key);
      if (entry) { event.preventDefault(); chooseTool(entry.tool); }
      if (['Delete', 'Backspace'].includes(event.key) && selection.length > 0) { event.preventDefault(); handleDeleteSelected(); }
      if (event.key === 'Escape') {
        // A first Escape clears the selection (or the tool); only a second one closes the editor.
        if (selection.length > 0 || tool !== 'select') event.preventDefault();
        setTool('select'); setSelectedShapeId(null);
      }
    }}>
      <DrawingToolbar tool={tool} onTool={chooseTool} canUndo={history.past.length > 0} canRedo={history.future.length > 0} selected={selection.length > 0} onUndo={handleUndo} onRedo={handleRedo} onDuplicate={duplicateSelected} onDelete={handleDeleteSelected} canForward={selection.length > 0 && canMoveDrawingLayer({ ...drawing, shapes: liveShapesRef.current }, selection, 'forward')} canBackward={selection.length > 0 && canMoveDrawingLayer({ ...drawing, shapes: liveShapesRef.current }, selection, 'backward')} onLayer={moveSelectedLayer} zoom={zoom} canFit={zoom > 1 || pan.x !== 0 || pan.y !== 0} onZoom={(value) => setZoom(clampDrawingZoom(value))} onFit={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} onOpenHeatmapGrid={onOpenHeatmapGrid} onClose={onClose} onReset={onReset} />
      {defenseSchemeGroup ? <div className="tactical-defense-scheme" data-defense-group={defenseSchemeGroup}>
        {!hasDefenseScheme(drawing) ? <button type="button" className="btn-secondary btn-small" onClick={() => { void addDefenseScheme(); }}>{t('tacticalEditorDefenseAdd')}</button> : null}
        {hasDefenseScheme(drawing) ? <button type="button" className="btn-secondary btn-small" onClick={() => { void makeDefenseSchemeDefault(); }}>{t('tacticalEditorDefenseMakeDefault')}</button> : null}
        <button type="button" className="btn-secondary btn-small" onClick={() => { void resetDefenseScheme(defenseSchemeGroup).then(() => setDefenseNotice(t('tacticalEditorDefenseResetDone', { group: t(`tacticalEditorDefenseGroup_${defenseSchemeGroup}`) }))).catch(() => undefined); }}>{t('tacticalEditorDefenseReset')}</button>
        <span className="opponent-report__hint" aria-live="polite">{defenseNotice || t('tacticalEditorDefenseHint', { group: t(`tacticalEditorDefenseGroup_${defenseSchemeGroup}`) })}</span>
        <div className="tactical-defense-schemes">
          {namedSchemes.length > 0 ? <>
            <select value={pickedSchemeId} aria-label={t('tacticalEditorDefenseSchemes')} onChange={(event) => pickDefenseScheme(event.target.value)}>
              <option value="">{t('tacticalEditorDefenseSchemePick')}</option>
              {namedSchemes.map((scheme) => <option key={scheme.id} value={scheme.id}>{scheme.name}</option>)}
            </select>
            {pickedSchemeId && hasDefenseScheme(drawing) && !confirmOverwrite ? <button type="button" className="btn-secondary btn-small" onClick={() => setConfirmOverwrite(true)}>{t('tacticalEditorDefenseSchemeOverwrite')}</button> : null}
            {pickedSchemeId && hasDefenseScheme(drawing) && confirmOverwrite ? <span role="alertdialog" aria-label={t('tacticalEditorDefenseSchemeOverwrite')} className="opponent-report__hint">
              {t('tacticalEditorDefenseSchemeOverwriteConfirm', { name: namedSchemes.find((entry) => entry.id === pickedSchemeId)?.name ?? '' })}{' '}
              <button type="button" className="btn-primary btn-small" onClick={() => { void overwritePickedDefenseScheme(); }}>{t('tacticalEditorDefenseSchemeOverwrite')}</button>{' '}
              <button type="button" className="btn-secondary btn-small" onClick={() => setConfirmOverwrite(false)}>{t('cancel')}</button>
            </span> : null}
            {pickedSchemeId ? <button type="button" className="btn-secondary btn-small" onClick={() => { void deletePickedDefenseScheme(); }}>{t('tacticalEditorDefenseSchemeDelete')}</button> : null}
          </> : null}
          {hasDefenseScheme(drawing) ? <>
            <input type="text" value={schemeName} maxLength={DEFENSE_SCHEME_NAME_MAX} placeholder={t('tacticalEditorDefenseSchemeName')} aria-label={t('tacticalEditorDefenseSchemeName')} onChange={(event) => setSchemeName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void saveDefenseSchemeAsNamed(); } }} />
            <button type="button" className="btn-secondary btn-small" disabled={!cleanDefenseSchemeName(schemeName)} onClick={() => { void saveDefenseSchemeAsNamed(); }}>{t('tacticalEditorDefenseSchemeSave')}</button>
          </> : null}
          <span className="opponent-report__hint" aria-live="polite">{schemeNotice}</span>
        </div>
      </div> : null}
      {allowLayoutChange ? <details className="tactical-court-settings"><summary>{t('tacticalEditorCourtSettings')}</summary><div className="tactical-court-settings-fields">
        <label>{t('opponentReportBoardCourt')}<select value={drawing.court} onChange={(event) => { onChange({ ...drawing, court: event.target.value === 'full' ? 'full' : 'half' }); setPan({ x: 0, y: 0 }); }}><option value="half">{t('opponentReportBoardCourtHalf')}</option><option value="full">{t('opponentReportBoardCourtFull')}</option></select></label>
        <label>{t('opponentReportBoardOrientation')}<select value={drawing.orientation} onChange={(event) => { onChange({ ...drawing, orientation: event.target.value === 'horizontal' ? 'horizontal' : 'vertical' }); setPan({ x: 0, y: 0 }); }}><option value="vertical">{t('opponentReportBoardOrientationVertical')}</option><option value="horizontal">{t('opponentReportBoardOrientationHorizontal')}</option></select></label>
      </div></details> : null}
      <div className="opponent-report__board-workspace">
        <div className="opponent-report__board-canvas-wrap" style={{ maxWidth: `min(100%, ${62 * dims.width / dims.height}vh)` }}>
          <svg
            ref={svgRef}
            className="opponent-report__board-canvas"
            width={canvasWidth}
            height={canvasHeight}
            viewBox={`${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}`}
            tabIndex={0}
            aria-label={t('tacticalEditorCanvas')}
            data-tool={tool}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={() => {
              const before = preDragShapesRef.current;
              const operation = dragRef.current;
              if (operation?.kind === 'pan') setPan({ x: operation.panX, y: operation.panY });
              dragRef.current = null;
              preDragShapesRef.current = null;
              if (before) applyShapesLive(before);
            }}
            onLostPointerCapture={(event) => { if (dragRef.current) handleCanvasPointerUp(event); }}
            style={{ touchAction: 'none', userSelect: 'none' }}
          >
            {drawing.defsSvg ? (
              // Arrowheads kept from the analysis court diagram.
              // eslint-disable-next-line react/no-danger
              <defs dangerouslySetInnerHTML={{ __html: drawing.defsSvg }} />
            ) : null}
            <defs>{drawing.shapes.filter((shape): shape is Extract<OpponentReportShape, { kind: 'arrow' }> => shape.kind === 'arrow').map((arrow) => {
              const size = arrow.variant === 'move' ? 4.2 : 6;
              return <marker key={arrow.id} id={`${editorId}-${arrow.id}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth={size} markerHeight={size} orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill={arrow.color ?? (arrow.variant === 'move' ? '#475569' : TEAM_COLORS[arrow.team].stroke)} /></marker>;
            })}</defs>
            <g transform={rotationTransform}>
            {drawing.backgroundSvg ? (
              // Extracted court backdrop from pure report view SVG builders.
              // eslint-disable-next-line react/no-danger
              <g dangerouslySetInnerHTML={{ __html: drawing.backgroundSvg }} />
            ) : (
              <>
                <rect width={dims.width} height={dims.height} fill="#ffffff" />
                {/* eslint-disable-next-line react/no-danger */}
                <g dangerouslySetInnerHTML={{
                  __html: buildTacticalBoardCourtLinesSvg(
                    drawing.court,
                    drawing.orientation,
                    dims,
                    t('opponentReportNet'),
                  ),
                }} />
              </>
            )}

            {drawingPaintOrder(drawing).map((shape) => {
              if (shape.kind === 'area') {
              const p = courtPercentToSvgPoint(shape.x, shape.y, dims);
              const handle = courtPercentToSvgPoint(shape.x + shape.rx, shape.y + shape.ry, dims);
              return <g key={shape.id} data-shape-id={shape.id} data-selected={selectedIds.has(shape.id) || undefined}>
                <ellipse cx={p.x} cy={p.y} rx={shape.rx * dims.courtWidth / 100} ry={shape.ry * dims.courtHeight / 100} fill={shape.color ?? '#facc15'} fillOpacity={shape.opacity ?? .3} stroke={selectedIds.has(shape.id) ? '#2563eb' : shape.color ?? '#92400e'} strokeWidth={2} strokeDasharray="5 3" onPointerDown={(event) => startShapeDrag(event, { kind: 'shape', shapeId: shape.id }, shape.id)} />
                {selectedShapeId === shape.id ? <circle data-handle="resize" cx={handle.x} cy={handle.y} r={9} fill="#fff" stroke="#2563eb" strokeWidth={2} onPointerDown={(event) => startShapeDrag(event, { kind: 'area-handle', shapeId: shape.id }, shape.id)} /> : null}
              </g>;
              }
              if (shape.kind === 'cone') {
              const p1 = courtPercentToSvgPoint(shape.x1, shape.y1, dims);
              const p2 = courtPercentToSvgPoint(shape.x2, shape.y2, dims);
              const p3 = courtPercentToSvgPoint(shape.x3, shape.y3, dims);
              const extra = (shape.extraPoints ?? []).map((point) => courtPercentToSvgPoint(point.x, point.y, dims));
              const fill = shape.color ?? TEAM_COLORS[shape.team].fill;
              const opacity = shape.opacity ?? 0.28;
              const isSelected = selectedIds.has(shape.id);
              const showHandles = shape.id === selectedShapeId;
              return (
                <g key={shape.id} data-shape-id={shape.id} data-selected={isSelected || undefined}>
                  <polygon
                    points={[p1, p2, p3, ...extra].map((point) => `${point.x},${point.y}`).join(' ')}
                    fill={fill}
                    fillOpacity={opacity}
                    stroke={fill}
                    strokeOpacity={isSelected ? 0.95 : 0.55}
                    strokeWidth={isSelected ? 2.2 : 1}
                    style={{ cursor: 'move' }}
                    onPointerDown={(event) => {
                      const pt = clientToCourtPercent(event.clientX, event.clientY);
                      startShapeDrag(event, { kind: 'cone-body', shapeId: shape.id, lastX: pt.x, lastY: pt.y }, shape.id);
                    }}
                  />
                  <circle cx={p1.x} cy={p1.y} r={3.5} fill={shape.dotColor ?? fill} stroke="#ffffff" strokeWidth={1} />
                  {showHandles ? (
                    <>
                      <circle
                        cx={p1.x}
                        cy={p1.y}
                        r={9}
                        fill="#f59e0b"
                        stroke="#0f172a"
                        strokeWidth={1.5}
                        style={{ cursor: 'grab' }}
                        onPointerDown={(event) => startShapeDrag(event, { kind: 'cone-handle', shapeId: shape.id, handle: 'apex' }, shape.id)}
                      />
                      <circle
                        cx={p2.x}
                        cy={p2.y}
                        r={9}
                        fill="#ffffff"
                        stroke={fill}
                        strokeWidth={2}
                        style={{ cursor: 'grab' }}
                        onPointerDown={(event) => startShapeDrag(event, { kind: 'cone-handle', shapeId: shape.id, handle: 'left' }, shape.id)}
                      />
                      <circle
                        cx={p3.x}
                        cy={p3.y}
                        r={9}
                        fill="#ffffff"
                        stroke={fill}
                        strokeWidth={2}
                        style={{ cursor: 'grab' }}
                        onPointerDown={(event) => startShapeDrag(event, { kind: 'cone-handle', shapeId: shape.id, handle: 'right' }, shape.id)}
                      />
                    </>
                  ) : null}
                </g>
              );
              }
              if (shape.kind === 'arrow') {
              const start = courtPercentToSvgPoint(shape.x1, shape.y1, dims);
              const end = courtPercentToSvgPoint(shape.x2, shape.y2, dims);
              const mid = { x: shape.cx ?? (shape.x1 + shape.x2) / 2, y: shape.cy ?? (shape.y1 + shape.y2) / 2 };
              const midSvg = courtPercentToSvgPoint(mid.x, mid.y, dims);
              const isMove = shape.variant === 'move';
              const color = shape.color ?? (isMove ? '#475569' : TEAM_COLORS[shape.team].stroke);
              const strokeWidth = shape.strokeWidth ?? (isMove ? 1.6 : 2.6);
              const isSelected = selectedIds.has(shape.id);
              const showHandles = shape.id === selectedShapeId;
              const sourceMarker = drawing.defsSvg && shape.marker && shape.marker.color === color ? shape.marker.id : undefined;
              const markerId = sourceMarker ?? `${editorId}-${shape.id}`;
              const pathD = shape.cx !== undefined && shape.cy !== undefined
                ? (() => {
                  const ctrl = courtPercentToSvgPoint(shape.cx, shape.cy, dims);
                  return `M ${start.x} ${start.y} Q ${ctrl.x} ${ctrl.y} ${end.x} ${end.y}`;
                })()
                : `M ${start.x} ${start.y} L ${end.x} ${end.y}`;

              return (
                <g key={shape.id} data-shape-id={shape.id} data-selected={isSelected || undefined}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    style={{ cursor: 'move' }}
                    onPointerDown={(event) => {
                      const pt = clientToCourtPercent(event.clientX, event.clientY);
                      startShapeDrag(event, { kind: 'arrow-body', shapeId: shape.id, lastX: pt.x, lastY: pt.y }, shape.id);
                    }}
                  />
                  <path
                    d={pathD}
                    fill="none"
                    stroke={color}
                    strokeWidth={isSelected ? strokeWidth + 0.8 : strokeWidth}
                    strokeDasharray={shape.dash === 'none' ? undefined : shape.dash ?? (isMove ? '4 3' : undefined)}
                    strokeOpacity={shape.opacity ?? (isMove ? 0.85 : undefined)}
                    strokeLinecap={shape.linecap ?? 'round'}
                    markerEnd={`url(#${markerId})`}
                    pointerEvents="none"
                  />
                  {showHandles ? (
                    <>
                      <circle
                        cx={start.x}
                        cy={start.y}
                        r={9}
                        fill="#ffffff"
                        stroke={color}
                        strokeWidth={2}
                        style={{ cursor: 'grab' }}
                        onPointerDown={(event) => startShapeDrag(event, { kind: 'arrow-handle', shapeId: shape.id, handle: 'start' }, shape.id)}
                      />
                      <circle
                        cx={end.x}
                        cy={end.y}
                        r={9}
                        fill="#ffffff"
                        stroke={color}
                        strokeWidth={2}
                        style={{ cursor: 'grab' }}
                        onPointerDown={(event) => startShapeDrag(event, { kind: 'arrow-handle', shapeId: shape.id, handle: 'end' }, shape.id)}
                      />
                      <circle
                        cx={midSvg.x}
                        cy={midSvg.y}
                        r={9}
                        fill="#f59e0b"
                        stroke="#ffffff"
                        strokeWidth={1.5}
                        style={{ cursor: 'grab' }}
                        onPointerDown={(event) => startShapeDrag(event, { kind: 'arrow-handle', shapeId: shape.id, handle: 'control' }, shape.id)}
                      />
                    </>
                  ) : null}
                </g>
              );
              }
              if (shape.kind === 'player') {
              const pt = courtPercentToSvgPoint(shape.x, shape.y, dims);
              const colors = TEAM_COLORS[shape.team];
              const fill = shape.fillColor ?? colors.fill;
              const stroke = shape.strokeColor ?? colors.stroke;
              const textColor = shape.textColor ?? colors.text;
              const radius = shape.radius ?? 15;
              const isSelected = selectedIds.has(shape.id);
              const text = shape.number || '•';
              const fontSize = playerNumberFontSize(shape);
              return (
                <g
                  key={shape.id}
                  data-shape-id={shape.id}
                  data-selected={isSelected || undefined}
                  style={{ cursor: 'grab' }}
                  onPointerDown={(event) => startShapeDrag(event, { kind: 'shape', shapeId: shape.id }, shape.id)}
                >
                  {isSelected ? (
                    <circle cx={pt.x} cy={pt.y} r={radius + 4} fill="none" stroke="#f59e0b" strokeWidth={2.5} strokeDasharray="3 2" />
                  ) : null}
                  <circle cx={pt.x} cy={pt.y} r={radius} fill={fill} stroke={stroke} strokeWidth={shape.strokeWidth ?? 1.6} />
                  <text
                    x={pt.x}
                    y={pt.y + (shape.textDy ?? 4)}
                    fontSize={fontSize}
                    fontWeight={shape.fontWeight ?? 'bold'}
                    fill={textColor}
                    textAnchor="middle"
                    transform={rotation ? `rotate(${-rotation} ${pt.x} ${pt.y})` : undefined}
                  >
                    {text}
                  </text>
                  {shape.label ? (
                    <text
                      x={pt.x}
                      y={pt.y + radius + 11}
                      fontSize={8.5}
                      fontWeight={600}
                      fill="#1e293b"
                      textAnchor="middle"
                      transform={rotation ? `rotate(${-rotation} ${pt.x} ${pt.y})` : undefined}
                    >
                      {shape.label}
                    </text>
                  ) : null}
                </g>
              );
              }
              if (shape.kind === 'text') {
              const pt = courtPercentToSvgPoint(shape.x, shape.y, dims);
              const isSelected = selectedIds.has(shape.id);
              const fontSize = shape.fontSize ?? 11;
              const color = shape.color ?? '#0f172a';
              const anchor = shape.anchor ?? 'middle';
              return (
                <g
                  key={shape.id}
                  data-shape-id={shape.id}
                  data-selected={isSelected || undefined}
                  style={{ cursor: 'grab' }}
                  onPointerDown={(event) => startShapeDrag(event, { kind: 'shape', shapeId: shape.id }, shape.id)}
                >
                  <text
                    x={pt.x}
                    y={pt.y}
                    fontSize={fontSize}
                    fontWeight={shape.fontWeight ?? 'bold'}
                    fill={color}
                    stroke={isSelected ? '#fde68a' : shape.halo === false ? undefined : '#ffffff'}
                    strokeWidth={isSelected || shape.halo !== false ? 3.5 : undefined}
                    paintOrder="stroke"
                    textAnchor={anchor}
                    fontStyle={shape.fontStyle}
                    transform={rotation ? `rotate(${-rotation} ${pt.x} ${pt.y - fontSize * 0.35})` : undefined}
                  >
                    {shape.text}
                  </text>
                </g>
              );
              }
              return null;
            })}
            {marquee ? (() => {
              const a = courtPercentToSvgPoint(Math.min(marquee.x1, marquee.x2), Math.min(marquee.y1, marquee.y2), dims);
              const b = courtPercentToSvgPoint(Math.max(marquee.x1, marquee.x2), Math.max(marquee.y1, marquee.y2), dims);
              return <rect data-marquee x={a.x} y={a.y} width={b.x - a.x} height={b.y - a.y} fill="#2563eb" fillOpacity={0.08} stroke="#2563eb" strokeDasharray="4 3" pointerEvents="none" />;
            })() : null}
            {drawing.overlaySvg ? (
              // Non-editable dots kept from the analysis court diagram.
              // eslint-disable-next-line react/no-danger
              <g pointerEvents="none" dangerouslySetInnerHTML={{ __html: drawing.overlaySvg }} />
            ) : null}
            </g>
          </svg>
          <p className="opponent-report__hint">{t(tool === 'pan' ? 'tacticalEditorPanHint' : 'tacticalEditorCanvasHint')}</p>
          {selection.length > 1 ? <p className="opponent-report__hint" data-multi-selection aria-live="polite">{t('tacticalEditorMultiSelected', { count: selection.length })}</p> : null}
        </div>

        <DrawingProperties shape={selectedShape} tool={tool} team={team} onTeam={chooseTeam} opponentTeamName={opponentTeamName} ownTeamName={ownTeamName} color={selectedColor} favoriteColors={favoriteColors} onColor={changeColor} number={jerseyInput} onNumber={(number) => { setJerseyInput(number); patchSelected((shape) => shape.kind === 'player' ? { ...shape, number } : shape); }} text={textInput} onText={(text) => { setTextInput(text); patchSelected((shape) => shape.kind === 'text' ? { ...shape, text } : shape); }} roster={rosterPlayers} needsLegendPrompt={Boolean(selectedShape && selectedShape.id === newShapeNeedsLegendId && !selectedShape.legendLabel?.trim())} onPatch={patchSelected} onPoint={changePoint} onBend={(bend) => {
          if (!selectedShapeId) return;
          const next = curveDrawingArrow({ ...drawing, shapes: liveShapesRef.current }, selectedShapeId, bend);
          if (propertyStartRef.current) applyShapesLive(next.shapes); else applyShapesWithHistory(next.shapes);
        }} begin={beginProperty} finish={finishProperty} />
      </div>
    </div>
  );
}

