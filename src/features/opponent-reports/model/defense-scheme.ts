// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Defence scheme on an attacker court of the tactical report ("Block and defence"): six dots of
 * our defenders, labelled with their court zone (1 to 6), placed for the attack start zone the
 * attacker view keeps. The coach's last layout of each scheme group is kept as app data (see
 * `defense-scheme-storage.ts`) and copied into every new scheme of that group: drawings made
 * earlier keep their own copy and never change.
 */
import type {
  AttackerDirectionViewConfig,
  OpponentReportArrowShape,
  OpponentReportAreaShape,
  OpponentReportDrawing,
  OpponentReportPlayerShape,
  OpponentReportShape,
  OpponentReportTextShape,
} from '@src/domain/opponent-report/types';
import { clampCourtCoord, drawingTextContrast } from './tactical-board';
import { splitViewParentId } from './split-views';

export type DefenseSchemeGroup = 'from4' | 'from2' | 'from3';

export const DEFENSE_SCHEME_GROUPS: readonly DefenseSchemeGroup[] = ['from4', 'from2', 'from3'];

/** One dot of a scheme, in percentages of OUR half court (0..100, net at the top). */
export interface DefenseSchemeSlot {
  slot: number;
  x: number;
  y: number;
  label: string;
  color: string;
}

export const DEFENSE_SCHEME_COLOR = '#2563eb';
export const DEFENSE_SLOT_COUNT = 6;
/** Default radius of a defence dot, in the units of the attacker court drawing. */
export const DEFENSE_DOT_RADIUS = 16;

/** Attack start zone (DataVolley 1..9) to the scheme group: 3, 6 and 8 share the "from 3" scheme. */
const ZONE_GROUP: Record<string, DefenseSchemeGroup> = {
  4: 'from4', 5: 'from4', 7: 'from4',
  2: 'from2', 1: 'from2', 9: 'from2',
  3: 'from3', 6: 'from3', 8: 'from3',
};

/** The scheme group of a view that keeps exactly one attack start zone; null otherwise. */
export function defenseSchemeGroupForZones(zones: readonly string[] | undefined): DefenseSchemeGroup | null {
  const unique = [...new Set(zones ?? [])];
  return unique.length === 1 ? ZONE_GROUP[unique[0]] ?? null : null;
}

/**
 * The attack start zones kept by the attacker view of a board piece (`attacker:<player>:<view>`),
 * a "draw separately" part included (`<view>~<value>`). Undefined when the piece is not a
 * custom attacker view.
 */
export function attackerPieceStartZones(
  pieceId: string,
  views: readonly AttackerDirectionViewConfig[] | undefined,
): string[] | undefined {
  if (!pieceId.startsWith('attacker:') || !views?.length) return undefined;
  const viewId = pieceId.slice(pieceId.lastIndexOf(':') + 1);
  const parentId = splitViewParentId(viewId);
  const view = views.find((entry) => entry.id === (parentId ?? viewId));
  if (!view) return undefined;
  if (parentId && view.splitBy === 'attackZones') return [viewId.slice(viewId.indexOf('~') + 1)];
  return view.attackZones ?? [];
}

/**
 * The scheme group of one court of a board piece: only the main court of an attacker view that
 * keeps exactly one attack start zone (a "draw separately" part of the Zone filter included).
 */
export function defenseSchemeGroupForCourt(
  pieceId: string,
  courtKey: string,
  views: readonly AttackerDirectionViewConfig[] | undefined,
): DefenseSchemeGroup | null {
  if (courtKey !== 'main') return null;
  return defenseSchemeGroupForZones(attackerPieceStartZones(pieceId, views));
}

const dot = (slot: number, x: number, y: number): DefenseSchemeSlot => ({ slot, x, y, label: String(slot + 1), color: DEFENSE_SCHEME_COLOR });

/**
 * Factory layouts measured on the owner's drawings. Slot n is the defender of zone n + 1:
 * 2 = opposite, 3 = middle, 4 = outside (front), 1 = setter, 5 = outside (back), 6 = middle (back).
 */
/**
 * The two blockers (2 at the margin, 3 beside it toward the centre) stand almost touching: their
 * centres are two dot radii plus a 2-unit gap apart (34 of the 230 units of the half court).
 */
export const BLOCKER_GAP_PERCENT = Math.round(((2 * 16 + 2) / 230) * 100 * 10) / 10;
const FROM4: DefenseSchemeSlot[] = [
  dot(0, 88.2, 50.0), dot(1, 88.4, 13.9), dot(2, Math.round((88.4 - BLOCKER_GAP_PERCENT) * 10) / 10, 13.9),
  dot(3, 21.1, 42.6), dot(4, 25.0, 70.8), dot(5, 56.3, 75.5),
];

/**
 * From 2: the mirror of from 4. The blockers at the left margin are our 4 and 3, so the numbers
 * follow the court zone of each mirrored spot (2 and 4 swap, 1 and 5 swap; 3 and 6 stay).
 */
const MIRROR_LABEL: Record<number, number> = { 0: 4, 1: 3, 2: 2, 3: 1, 4: 0, 5: 5 };
const FROM2: DefenseSchemeSlot[] = FROM4
  .map((entry) => dot(MIRROR_LABEL[entry.slot], Math.round((100 - entry.x) * 10) / 10, entry.y))
  .sort((left, right) => left.slot - right.slot);

/** "From 3" as drawn for an attack from 3 (owner's image 7). */
const FROM3_FRONT: DefenseSchemeSlot[] = [
  dot(0, 76.4, 47.4), dot(1, 73.7, 16.9), dot(2, 48.4, 5.6),
  dot(3, 24.4, 16.8), dot(4, 21.9, 45.9), dot(5, 50.7, 68.7),
];

/** "From 3" as drawn for an attack from 6 (owner's image 8): the back players stand deeper. */
const FROM3_DEEP: DefenseSchemeSlot[] = [
  dot(0, 76.6, 57.6), dot(1, 71.4, 17.2), dot(2, 47.8, 7.4),
  dot(3, 27.9, 18.7), dot(4, 25.0, 57.4), dot(5, 49.9, 77.9),
];

/**
 * The factory "from 3" layout (attacks from 3, 6 and 8). Swap to FROM3_DEEP to make the deeper
 * back row the default.
 */
const FROM3_DEFAULT: DefenseSchemeSlot[] = FROM3_FRONT;
void FROM3_DEEP;

const FACTORY: Record<DefenseSchemeGroup, DefenseSchemeSlot[]> = { from4: FROM4, from2: FROM2, from3: FROM3_DEFAULT };

export function factoryDefenseScheme(group: DefenseSchemeGroup): DefenseSchemeSlot[] {
  return FACTORY[group].map((entry) => ({ ...entry }));
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** A saved layout read back (from the database, a backup or the cloud); invalid slots are dropped. */
export function parseDefenseSchemeSlots(raw: unknown): DefenseSchemeSlot[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { slots?: unknown }).slots)
    ? (raw as { slots: unknown[] }).slots
    : [];
  const bySlot = new Map<number, DefenseSchemeSlot>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const { slot, x, y, label, color } = item as Record<string, unknown>;
    if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= DEFENSE_SLOT_COUNT) continue;
    if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) continue;
    bySlot.set(slot, {
      slot,
      x: clampCourtCoord(x),
      y: clampCourtCoord(y),
      label: typeof label === 'string' ? label.slice(0, 12) : String(slot + 1),
      color: typeof color === 'string' && HEX.test(color) ? color : DEFENSE_SCHEME_COLOR,
    });
  }
  return [...bySlot.values()].sort((left, right) => left.slot - right.slot);
}

/** The layout a new scheme starts from: the saved slots, the factory ones for the rest. */
export function resolveDefenseScheme(group: DefenseSchemeGroup, saved: readonly DefenseSchemeSlot[]): DefenseSchemeSlot[] {
  return factoryDefenseScheme(group).map((entry) => {
    const own = saved.find((item) => item.slot === entry.slot);
    return own ? { ...own } : entry;
  });
}

/** The saved layout with these slots replaced: the last change of each slot wins. */
export function mergeDefenseSchemeSlots(
  saved: readonly DefenseSchemeSlot[],
  changed: readonly DefenseSchemeSlot[],
): DefenseSchemeSlot[] {
  const bySlot = new Map(saved.map((entry) => [entry.slot, { ...entry }]));
  changed.forEach((entry) => bySlot.set(entry.slot, { ...entry }));
  return [...bySlot.values()].sort((left, right) => left.slot - right.slot);
}

/** Our half court inside a drawing, in drawing percentages. */
interface CourtBox { left: number; top: number; width: number; height: number }

/** The attacker court (`buildAttackerCourtSvg`): 330 x 356, our half at x 50..280, y 76..288. */
export const ATTACKER_COURT_LAYOUT = { width: 330, height: 356, left: 50, top: 76, courtWidth: 230, courtHeight: 212 } as const;

function courtBox(drawing: Pick<OpponentReportDrawing, 'viewBoxWidth' | 'viewBoxHeight' | 'backgroundSvg'>): CourtBox {
  const layout = ATTACKER_COURT_LAYOUT;
  if (drawing.backgroundSvg && drawing.viewBoxWidth === layout.width && drawing.viewBoxHeight === layout.height) {
    return {
      left: (layout.left / layout.width) * 100,
      top: (layout.top / layout.height) * 100,
      width: (layout.courtWidth / layout.width) * 100,
      height: (layout.courtHeight / layout.height) * 100,
    };
  }
  return { left: 0, top: 0, width: 100, height: 100 };
}

const round2 = (value: number) => Math.round(value * 100) / 100;


/**
 * Keeps a defence dot inside our half court: its whole circle, border included, stays within the
 * drawn court lines. Other shapes, and drawings that are not an attacker court, are not limited.
 */
export function clampDefenseDotPosition(
  drawing: Pick<OpponentReportDrawing, 'viewBoxWidth' | 'viewBoxHeight' | 'backgroundSvg'>,
  shape: OpponentReportShape | undefined,
  position: { x: number; y: number },
): { x: number; y: number } {
  if (!shape || shape.kind !== 'player' || shape.defenseSlot === undefined) return position;
  const box = courtBox(drawing);
  if (box.width >= 100) return position;
  const radius = shape.radius ?? DEFENSE_DOT_RADIUS;
  const marginX = (radius / ATTACKER_COURT_LAYOUT.width) * 100;
  const marginY = (radius / ATTACKER_COURT_LAYOUT.height) * 100;
  return {
    x: Math.min(box.left + box.width - marginX, Math.max(box.left + marginX, position.x)),
    y: Math.min(box.top + box.height - marginY, Math.max(box.top + marginY, position.y)),
  };
}

/** The six dots of a new scheme, copied into the drawing (a later change of the saved layout does not reach them). */
export function buildDefenseSchemeShapes(
  drawing: Pick<OpponentReportDrawing, 'viewBoxWidth' | 'viewBoxHeight' | 'backgroundSvg'>,
  layout: readonly DefenseSchemeSlot[],
  idPrefix: string,
): OpponentReportPlayerShape[] {
  const box = courtBox(drawing);
  return layout.map((entry): OpponentReportPlayerShape => ({
    id: `${idPrefix}-defense-${entry.slot}`,
    kind: 'player',
    team: 'own',
    number: entry.label,
    x: clampCourtCoord(box.left + (entry.x / 100) * box.width),
    y: clampCourtCoord(box.top + (entry.y / 100) * box.height),
    fillColor: entry.color,
    strokeColor: '#ffffff',
    textColor: drawingTextContrast(entry.color),
    radius: DEFENSE_DOT_RADIUS,
    defenseSlot: entry.slot,
  })).map((shape) => ({ ...shape, ...clampDefenseDotPosition(drawing, shape, shape) }));
}

/** The defence dots of a drawing as layout slots (court percentages). */
export function defenseSlotsOfShapes(
  drawing: Pick<OpponentReportDrawing, 'viewBoxWidth' | 'viewBoxHeight' | 'backgroundSvg'>,
  shapes: readonly OpponentReportShape[],
): DefenseSchemeSlot[] {
  const box = courtBox(drawing);
  return shapes
    .filter((shape): shape is OpponentReportPlayerShape => shape.kind === 'player' && shape.defenseSlot !== undefined)
    .map((shape) => ({
      slot: shape.defenseSlot!,
      x: clampCourtCoord(round2(((shape.x - box.left) / box.width) * 100)),
      y: clampCourtCoord(round2(((shape.y - box.top) / box.height) * 100)),
      label: shape.number,
      color: shape.fillColor && HEX.test(shape.fillColor) ? shape.fillColor : DEFENSE_SCHEME_COLOR,
    }));
}

/** The drawing with its defence dots put as in a saved scheme (other shapes stay); the dots are copies. */
export function withDefenseSchemeSlots(
  drawing: OpponentReportDrawing,
  group: DefenseSchemeGroup,
  slots: readonly DefenseSchemeSlot[],
  idPrefix: string,
): OpponentReportDrawing {
  const rest = drawing.shapes.filter((shape) => !(shape.kind === 'player' && shape.defenseSlot !== undefined));
  return { ...drawing, shapes: [...rest, ...buildDefenseSchemeShapes(drawing, resolveDefenseScheme(group, slots), idPrefix)] };
}

/** The drawing with the six dots of a new scheme added; unchanged when it already has one. */
export function withDefenseScheme(
  drawing: OpponentReportDrawing,
  group: DefenseSchemeGroup,
  saved: readonly DefenseSchemeSlot[],
  idPrefix: string,
): OpponentReportDrawing {
  if (hasDefenseScheme(drawing)) return drawing;
  return { ...drawing, shapes: [...drawing.shapes, ...buildDefenseSchemeShapes(drawing, resolveDefenseScheme(group, saved), idPrefix)] };
}

/** A new scheme from the group's default (its dots, and the objects the coach saved with it). */
export function withDefaultDefenseScheme(
  drawing: OpponentReportDrawing,
  group: DefenseSchemeGroup,
  defaults: { slots: readonly DefenseSchemeSlot[]; objects: readonly DefenseSchemeObject[] },
  idPrefix: string,
): OpponentReportDrawing {
  if (hasDefenseScheme(drawing)) return drawing;
  const withDots = withDefenseScheme(drawing, group, defaults.slots, idPrefix);
  return defaults.objects.length ? { ...withDots, shapes: withDefenseSchemeObjects(withDots.shapes, defaults.objects, idPrefix) } : withDots;
}

export function hasDefenseScheme(drawing: Pick<OpponentReportDrawing, 'shapes'>): boolean {
  return drawing.shapes.some((shape) => shape.kind === 'player' && shape.defenseSlot !== undefined);
}

/** Slots whose dot was moved, relabelled or recoloured between two versions of the shapes (deleted dots are left out). */
export function changedDefenseSlots(
  drawing: Pick<OpponentReportDrawing, 'viewBoxWidth' | 'viewBoxHeight' | 'backgroundSvg'>,
  before: readonly OpponentReportShape[],
  after: readonly OpponentReportShape[],
): DefenseSchemeSlot[] {
  const old = new Map(defenseSlotsOfShapes(drawing, before).map((entry) => [entry.slot, entry]));
  return defenseSlotsOfShapes(drawing, after).filter((entry) => {
    const previous = old.get(entry.slot);
    return !previous || previous.x !== entry.x || previous.y !== entry.y
      || previous.label !== entry.label || previous.color.toLowerCase() !== entry.color.toLowerCase();
  });
}

// ── Other objects of a scheme: text, area, arrow, dashed arrow ──

/** An object kept in a saved scheme next to the six dots (drawing percentages, like the dots' court). */
export type DefenseSchemeObject = OpponentReportTextShape | OpponentReportAreaShape | OpponentReportArrowShape;

/** Objects copied from a scheme get an id ending like this, so a later pick of a scheme can replace them. */
const COPIED_OBJECT_ID = /-obj-\d+$/;
export const DEFENSE_SCHEME_OBJECT_MAX = 40;

/**
 * A shape the coach drew by hand (text, area, arrow, dashed arrow; ids made by the editor or copied
 * from a scheme) and not a dot of the defence or a shape of the analysis court. These go with a saved scheme.
 */
export function isDefenseSchemeObject(shape: OpponentReportShape): shape is DefenseSchemeObject {
  if (shape.kind !== 'text' && shape.kind !== 'area' && shape.kind !== 'arrow') return false;
  return shape.id.startsWith('shape-') || COPIED_OBJECT_ID.test(shape.id);
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const pick = (source: Record<string, unknown>, numbers: readonly string[], strings: readonly string[]): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const key of numbers) if (finite(source[key])) out[key] = source[key];
  for (const key of strings) if (typeof source[key] === 'string') out[key] = (source[key] as string).slice(0, 200);
  return out;
};

/** One object read back from a stored scheme: known fields only, anything else dropped; null when unusable. */
function parseDefenseSchemeObject(raw: unknown, index: number): DefenseSchemeObject | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = `scheme-obj-${index}`;
  const color = typeof item.color === 'string' && HEX.test(item.color) ? { color: item.color } : {};
  if (item.kind === 'text' && typeof item.text === 'string' && finite(item.x) && finite(item.y)) {
    const extra = pick(item, ['fontSize'], ['legendLabel']);
    return {
      id, kind: 'text', text: item.text.slice(0, 200), x: clampCourtCoord(item.x), y: clampCourtCoord(item.y), ...color, ...extra,
      ...(item.fontWeight === 'bold' || item.fontWeight === 'normal' ? { fontWeight: item.fontWeight } : {}),
      ...(item.anchor === 'start' || item.anchor === 'middle' || item.anchor === 'end' ? { anchor: item.anchor } : {}),
      ...(item.halo === false ? { halo: false } : {}),
      ...(item.fontStyle === 'italic' ? { fontStyle: 'italic' as const } : {}),
    } as OpponentReportTextShape;
  }
  if (item.kind === 'area' && finite(item.x) && finite(item.y) && finite(item.rx) && finite(item.ry)) {
    return { id, kind: 'area', x: clampCourtCoord(item.x), y: clampCourtCoord(item.y), rx: Math.max(1, Math.min(100, item.rx)), ry: Math.max(1, Math.min(100, item.ry)), ...color, ...pick(item, ['opacity'], ['legendLabel']) } as OpponentReportAreaShape;
  }
  if (item.kind === 'arrow' && finite(item.x1) && finite(item.y1) && finite(item.x2) && finite(item.y2)) {
    return {
      id, kind: 'arrow', team: item.team === 'opponent' ? 'opponent' : 'own',
      x1: clampCourtCoord(item.x1), y1: clampCourtCoord(item.y1), x2: clampCourtCoord(item.x2), y2: clampCourtCoord(item.y2),
      ...(finite(item.cx) && finite(item.cy) ? { cx: clampCourtCoord(item.cx), cy: clampCourtCoord(item.cy) } : {}),
      ...color, ...pick(item, ['strokeWidth', 'opacity'], ['dash', 'legendLabel']),
      ...(item.variant === 'move' ? { variant: 'move' as const } : {}),
      ...(item.linecap === 'butt' || item.linecap === 'square' || item.linecap === 'round' ? { linecap: item.linecap } : {}),
    } as OpponentReportArrowShape;
  }
  return null;
}

/** The objects of a stored scheme (none for schemes saved before objects existed). */
export function parseDefenseSchemeObjects(raw: unknown): DefenseSchemeObject[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { objects?: unknown }).objects) ? (raw as { objects: unknown[] }).objects : [];
  return list.slice(0, DEFENSE_SCHEME_OBJECT_MAX).map((entry, index) => parseDefenseSchemeObject(entry, index)).filter((entry): entry is DefenseSchemeObject => entry !== null);
}

/** The objects of a drawing to keep in a scheme (ids dropped on reading back; copies get fresh ones). */
export function defenseSchemeObjectsOfShapes(shapes: readonly OpponentReportShape[]): DefenseSchemeObject[] {
  return shapes.filter(isDefenseSchemeObject).slice(0, DEFENSE_SCHEME_OBJECT_MAX).map((shape) => ({ ...shape }));
}

/**
 * The shapes with the objects of a scheme put in: objects copied from an earlier scheme are replaced,
 * what the coach drew by hand on this drawing stays. The copies sit above the existing shapes.
 */
export function withDefenseSchemeObjects(shapes: readonly OpponentReportShape[], objects: readonly DefenseSchemeObject[], idPrefix: string): OpponentReportShape[] {
  const kept = shapes.filter((shape) => !COPIED_OBJECT_ID.test(shape.id));
  return [...kept, ...objects.map((entry, index) => ({ ...entry, id: `${idPrefix}-obj-${index}` }))];
}

// ── Saved layout as app data (backups and cloud sync carry every app asset) ──

export const DEFENSE_SCHEME_ASSET_KIND = 'defenseScheme' as const;
const ASSET_PREFIX = 'defense-scheme:';

export function defenseSchemeAssetId(group: DefenseSchemeGroup): string {
  return `${ASSET_PREFIX}${group}`;
}

/** Longest name of a saved scheme. */
export const DEFENSE_SCHEME_NAME_MAX = 40;

/** A name as the coach typed it, cleaned up; empty when there is nothing to keep. */
export function cleanDefenseSchemeName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, DEFENSE_SCHEME_NAME_MAX);
}

/**
 * A scheme the coach saved under a name ("High ball"), next to the last layout of the group. The
 * same name (any capitals) is the same scheme: saving it again replaces it.
 */
export function namedDefenseSchemeAssetId(group: DefenseSchemeGroup, name: string): string {
  return `${ASSET_PREFIX}${group}:${encodeURIComponent(cleanDefenseSchemeName(name).toLowerCase())}`;
}

/** The name kept in a saved scheme, or undefined for the last layout of a group (it has none). */
export function parseDefenseSchemeName(raw: unknown): string | undefined {
  const name = raw && typeof raw === 'object' ? (raw as { name?: unknown }).name : undefined;
  return typeof name === 'string' && cleanDefenseSchemeName(name) ? cleanDefenseSchemeName(name) : undefined;
}

export function isDefenseSchemeAssetId(id: string): boolean {
  return id.startsWith(ASSET_PREFIX);
}

/** Whether a stored value is a saved layout this version can read. */
export function isDefenseSchemeValue(value: unknown): boolean {
  return Boolean(value) && typeof value === 'object' && Array.isArray((value as { slots?: unknown }).slots);
}
