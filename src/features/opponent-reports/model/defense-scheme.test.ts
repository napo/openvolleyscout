// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AttackerDirectionViewConfig, OpponentReportDrawing } from '@src/domain/opponent-report/types';
import { matchProjectDb } from '@src/infrastructure/db/match-project-db';
import { restoreAppAssets } from '@src/infrastructure/storage/app-asset-storage';
import { isUsableAppAsset, readAppAssetRecords } from '@src/features/branding/app-asset-records';
import { createLiveCloudSyncArchive } from '@src/features/sync/cloud/archive-adapter';
import { EMPTY_CLOUD_SNAPSHOT, diffCloudSnapshots, mergeCloudSnapshots, snapshotStamps } from '@src/features/sync/cloud/merge';
import {
  ATTACKER_COURT_LAYOUT,
  buildDefenseSchemeShapes,
  changedDefenseSlots,
  clampDefenseDotPosition,
  defenseSchemeAssetId,
  namedDefenseSchemeAssetId,
  cleanDefenseSchemeName,
  withDefenseSchemeSlots,
  defenseSchemeGroupForCourt,
  defenseSchemeGroupForZones,
  hasDefenseScheme,
  withDefenseScheme,
  defenseSlotsOfShapes,
  attackerPieceStartZones,
  factoryDefenseScheme,
  parseDefenseSchemeSlots,
  resolveDefenseScheme,
} from './defense-scheme';
import { deleteNamedDefenseScheme, listNamedDefenseSchemes, loadDefenseSchemeDefault, loadDefenseSchemeSlots, resetDefenseScheme, saveDefenseSchemeDefault, saveDefenseSchemeSlots, saveNamedDefenseScheme } from '../defense-scheme-storage';
import { buildAttackerCourtSvg } from './report-view';
import { attackerPieceId } from './board-pieces';
import { expandAttackerViews } from './split-views';
import {
  buildTacticalBoardSvg,
  deserializeTacticalDrawings,
  duplicateDrawingShape,
  extractEditableDrawingFromSvg,
  moveDrawingShape,
  normalizeOpponentReportShape,
  serializeTacticalDrawings,
} from './tactical-board';

const legend = { fans: 'Fans', arrow: 'Arrow', scoring: '{{points}} {{share}}' };
const courtDrawing = (): OpponentReportDrawing => extractEditableDrawingFromSvg(buildAttackerCourtSvg([], 'A', legend), 'piece-main', 'A');

beforeEach(async () => {
  await matchProjectDb.appAssets.clear();
  await matchProjectDb.syncDeletions.clear();
});

describe('scheme group of an attacker view', () => {
  it('maps one attack start zone to its group, and gives none for zero or several zones', () => {
    expect(['4', '5', '7'].map((zone) => defenseSchemeGroupForZones([zone]))).toEqual(['from4', 'from4', 'from4']);
    expect(['2', '1', '9'].map((zone) => defenseSchemeGroupForZones([zone]))).toEqual(['from2', 'from2', 'from2']);
    expect(['3', '6', '8'].map((zone) => defenseSchemeGroupForZones([zone]))).toEqual(['from3', 'from3', 'from3']);
    expect(defenseSchemeGroupForZones([])).toBeNull();
    expect(defenseSchemeGroupForZones(undefined)).toBeNull();
    expect(defenseSchemeGroupForZones(['4', '3'])).toBeNull();
  });

  it('reads the start zones of a board piece, a "draw separately" part included', () => {
    const views: AttackerDirectionViewConfig[] = [
      { id: 'v1', label: 'A', attackZones: ['4'] },
      { id: 'v2', label: 'B', attackZones: ['4', '2'], splitBy: 'attackZones' },
      { id: 'v3', label: 'C', attackZones: ['3'], splitBy: 'rotations' },
    ];
    expect(attackerPieceStartZones('attacker:p1:v1', views)).toEqual(['4']);
    expect(attackerPieceStartZones('attacker:p1:v2~2', views)).toEqual(['2']);
    expect(attackerPieceStartZones('attacker:p1:v3~5', views)).toEqual(['3']);
    expect(attackerPieceStartZones('attacker:p1', views)).toBeUndefined();
    expect(attackerPieceStartZones('serve:p1', views)).toBeUndefined();
  });

  it('gives every "draw separately" part of the Zone filter its own group, "All" included', () => {
    const views: AttackerDirectionViewConfig[] = [{ id: 'all', label: 'All', splitBy: 'attackZones' }];
    const parts = expandAttackerViews(views, () => '');
    const groups = Object.fromEntries(parts.map((part) => [part.attackZones![0], defenseSchemeGroupForCourt(attackerPieceId('p:1', part.id), 'main', views)]));
    expect(groups).toEqual({ 4: 'from4', 5: 'from4', 2: 'from2', 1: 'from2', 3: 'from3', 6: 'from3' });
    const chosen: AttackerDirectionViewConfig[] = [{ id: 'c', label: 'C', attackZones: ['7', '9', '8'], splitBy: 'attackZones' }];
    expect(expandAttackerViews(chosen, () => '').map((part) => defenseSchemeGroupForCourt(attackerPieceId('p', part.id), 'main', chosen)))
      .toEqual(['from4', 'from2', 'from3']);
  });

  it('shows the button only on the main court of a view with one start zone', () => {
    const views: AttackerDirectionViewConfig[] = [
      { id: 'one', label: 'One', attackZones: ['4'] },
      { id: 'many', label: 'Many', attackZones: ['4', '3'] },
      { id: 'none', label: 'None' },
      { id: 'rot', label: 'Rot', attackZones: ['4', '3'], splitBy: 'rotations' },
    ];
    expect(defenseSchemeGroupForCourt('attacker:p:one', 'main', views)).toBe('from4');
    expect(defenseSchemeGroupForCourt('attacker:p:one', 'P1', views)).toBeNull();
    expect(defenseSchemeGroupForCourt('attacker:p:many', 'main', views)).toBeNull();
    expect(defenseSchemeGroupForCourt('attacker:p:none', 'main', views)).toBeNull();
    expect(defenseSchemeGroupForCourt('attacker:p:rot~2', 'main', views)).toBeNull();
    expect(defenseSchemeGroupForCourt('attacker:p', 'main', views)).toBeNull();
    expect(defenseSchemeGroupForCourt('serve:p', 'main', views)).toBeNull();
  });

  it('adds the six dots once, from the saved layout', () => {
    const base = courtDrawing();
    const saved = [{ slot: 2, x: 40, y: 30, label: 'C', color: '#16a34a' }];
    const next = withDefenseScheme(base, 'from2', saved, 'id');
    expect(hasDefenseScheme(base)).toBe(false);
    expect(next.shapes.length).toBe(base.shapes.length + 6);
    const slot = defenseSlotsOfShapes(next, next.shapes).find((entry) => entry.slot === 2)!;
    expect(slot.label).toBe('C');
    expect(slot.x).toBeCloseTo(40, 0);
    expect(slot.y).toBeCloseTo(30, 0);
    expect(withDefenseScheme(next, 'from2', [], 'other')).toBe(next);
  });

  it('knows where our half court is on the attacker court', () => {
    const { left, top, courtWidth, courtHeight } = ATTACKER_COURT_LAYOUT;
    expect(buildAttackerCourtSvg([], 'A', legend)).toContain(`<rect x="${left}" y="${top}" width="${courtWidth}" height="${courtHeight}"`);
  });
});

describe('factory layouts', () => {
  it('labels the dots with the court zones 1 to 6, blockers at the net in front of the attacker', () => {
    const from4 = factoryDefenseScheme('from4');
    expect(from4.map((entry) => entry.label)).toEqual(['1', '2', '3', '4', '5', '6']);
    // From 4: our 2 and 3 block on the right, 2 near the sideline.
    expect(from4[1].x).toBeGreaterThan(from4[2].x);
    expect(from4[1].y).toBeLessThan(20);
    // From 2 is the mirror, with our 4 and 3 at the net on the left.
    const from2 = factoryDefenseScheme('from2');
    expect(from2[3]).toMatchObject({ label: '4', x: Math.round((100 - from4[1].x) * 10) / 10, y: from4[1].y });
    expect(from2[2]).toMatchObject({ label: '3', y: from4[2].y });
    expect(from2[4]).toMatchObject({ label: '5', y: from4[0].y });
    // From 3: our 3 at the net centre.
    expect(factoryDefenseScheme('from3')[2].x).toBeCloseTo(48.4);
  });
});

describe('dots in a drawing', () => {
  it('copies the layout into the drawing inside our half court, own colour and seats', () => {
    const drawing = courtDrawing();
    const shapes = buildDefenseSchemeShapes(drawing, factoryDefenseScheme('from4'), 'x');
    expect(shapes).toHaveLength(6);
    expect(shapes.map((shape) => shape.defenseSlot)).toEqual([0, 1, 2, 3, 4, 5]);
    // Our zone 2 at the right margin, below the net (y of the net is 76/356 = 21.3%).
    expect(shapes[1].x).toBeGreaterThan(75);
    expect(shapes[1].y).toBeGreaterThan(21.3);
    // And back to court percentages.
    const back = defenseSlotsOfShapes(drawing, shapes);
    back.forEach((entry, index) => {
      expect(entry.x).toBeCloseTo(factoryDefenseScheme('from4')[index].x, 0);
      expect(entry.y).toBeCloseTo(factoryDefenseScheme('from4')[index].y, 0);
    });
  });

  it('starts a new scheme from the saved layout, slot by slot', () => {
    const saved = [{ slot: 1, x: 90, y: 10, label: 'O', color: '#dc2626' }];
    const layout = resolveDefenseScheme('from4', saved);
    expect(layout[1]).toEqual(saved[0]);
    expect(layout[0]).toEqual(factoryDefenseScheme('from4')[0]);
  });

  it('finds which dots were moved, renumbered or recoloured', () => {
    const drawing = courtDrawing();
    const shapes = buildDefenseSchemeShapes(drawing, factoryDefenseScheme('from3'), 'x');
    const withDots = { ...drawing, shapes: [...drawing.shapes, ...shapes] };
    expect(changedDefenseSlots(drawing, withDots.shapes, withDots.shapes)).toEqual([]);
    const moved = moveDrawingShape(withDots, shapes[2].id, { x: 40, y: 30 });
    const relabelled = moved.shapes.map((shape) => (shape.id === shapes[4].id && shape.kind === 'player' ? { ...shape, number: 'L', fillColor: '#16a34a' } : shape));
    expect(changedDefenseSlots(drawing, withDots.shapes, relabelled).map((entry) => [entry.slot, entry.label, entry.color]))
      .toEqual([[2, '3', '#2563eb'], [4, 'L', '#16a34a']]);
  });

  it('a copied dot is a plain dot', () => {
    const drawing = courtDrawing();
    const shapes = buildDefenseSchemeShapes(drawing, factoryDefenseScheme('from4'), 'x');
    const copy = duplicateDrawingShape({ ...drawing, shapes }, shapes[0].id, 'copy');
    expect(copy.shapes.find((shape) => shape.id === 'copy')).not.toHaveProperty('defenseSlot');
  });

  it('keeps the seat through saving and reading the report, and drops a bad one', () => {
    const drawing = courtDrawing();
    const withDots = { ...drawing, shapes: [...drawing.shapes, ...buildDefenseSchemeShapes(drawing, factoryDefenseScheme('from2'), 'x')] };
    expect(deserializeTacticalDrawings(serializeTacticalDrawings([withDots]))).toEqual([withDots]);
    expect(normalizeOpponentReportShape({ id: 'a', kind: 'player', team: 'own', number: '1', x: 1, y: 2, defenseSlot: 9 })).not.toHaveProperty('defenseSlot');
    expect(normalizeOpponentReportShape({ id: 'a', kind: 'player', team: 'own', number: '1', x: 1, y: 2 })).not.toHaveProperty('defenseSlot');
  });

  it('draws the dots in the court output like any player dot, the rest unchanged', () => {
    const drawing = courtDrawing();
    const plain = buildTacticalBoardSvg(drawing);
    const dots = buildDefenseSchemeShapes(drawing, factoryDefenseScheme('from4'), 'x');
    const svg = buildTacticalBoardSvg({ ...drawing, shapes: [...drawing.shapes, ...dots] });
    expect(svg.match(/data-shape-kind="player" data-team="own"/g)).toHaveLength(6);
    expect(svg).toContain('>6</text>');
    expect(buildTacticalBoardSvg(drawing)).toBe(plain);
  });
});

describe('saved layout', () => {
  it('is saved per group, the last change wins, and reset brings back the factory layout', async () => {
    expect(await loadDefenseSchemeSlots('from4')).toEqual([]);
    await saveDefenseSchemeSlots('from4', [{ slot: 1, x: 80, y: 12, label: '2', color: '#2563eb' }]);
    await saveDefenseSchemeSlots('from4', [{ slot: 3, x: 20, y: 40, label: 'S', color: '#dc2626' }]);
    await saveDefenseSchemeSlots('from4', [{ slot: 1, x: 85, y: 15, label: '2', color: '#2563eb' }]);
    expect(await loadDefenseSchemeSlots('from4')).toEqual([
      { slot: 1, x: 85, y: 15, label: '2', color: '#2563eb' },
      { slot: 3, x: 20, y: 40, label: 'S', color: '#dc2626' },
    ]);
    expect(await loadDefenseSchemeSlots('from2')).toEqual([]);
    expect(await resetDefenseScheme('from4')).toBe(true);
    expect(await loadDefenseSchemeSlots('from4')).toEqual([]);
    expect(await matchProjectDb.syncDeletions.get(`appAssets:${defenseSchemeAssetId('from4')}`)).toBeDefined();
  });

  it('the default of a group is replaced only on request, with its objects, and reset brings back the factory layout', async () => {
    const dots = [{ slot: 0, x: 70, y: 40, label: '1', color: '#2563eb' }];
    const note = { id: 'shape-1-a', kind: 'text' as const, text: 'Zone', x: 20, y: 30 };
    expect(await saveDefenseSchemeDefault('from3', [], [note])).toBe(false);
    expect(await saveDefenseSchemeDefault('from3', dots, [note])).toBe(true);
    expect(await saveDefenseSchemeDefault('from3', [{ ...dots[0], x: 60 }], [])).toBe(true);
    const saved = await loadDefenseSchemeDefault('from3');
    expect(saved.slots).toEqual([{ ...dots[0], x: 60 }]);
    expect(saved.objects).toEqual([]);
    await saveDefenseSchemeDefault('from3', dots, [note]);
    expect((await loadDefenseSchemeDefault('from3')).objects.map((entry) => entry.kind)).toEqual(['text']);
    expect(await resetDefenseScheme('from3')).toBe(true);
    expect(await loadDefenseSchemeDefault('from3')).toEqual({ slots: [], objects: [] });
  });

  it('never changes a drawing made earlier', async () => {
    const drawing = courtDrawing();
    const first = buildDefenseSchemeShapes(drawing, resolveDefenseScheme('from3', await loadDefenseSchemeSlots('from3')), 'a');
    const frozen = JSON.stringify(first);
    await saveDefenseSchemeSlots('from3', [{ slot: 0, x: 60, y: 60, label: '1', color: '#16a34a' }]);
    expect(JSON.stringify(first)).toBe(frozen);
    const second = buildDefenseSchemeShapes(drawing, resolveDefenseScheme('from3', await loadDefenseSchemeSlots('from3')), 'b');
    expect(second[0].fillColor).toBe('#16a34a');
    expect(first[0].fillColor).toBe('#2563eb');
  });

  it('reads back only good slots', () => {
    expect(parseDefenseSchemeSlots({ slots: [{ slot: 0, x: 1, y: 2, label: '1', color: 'red' }, { slot: 7, x: 1, y: 1 }, null] }))
      .toEqual([{ slot: 0, x: 1, y: 2, label: '1', color: '#2563eb' }]);
    expect(parseDefenseSchemeSlots(null)).toEqual([]);
  });

  it('travels in a backup', async () => {
    await saveDefenseSchemeSlots('from3', [{ slot: 5, x: 50, y: 90, label: '6', color: '#2563eb' }]);
    const backup = readAppAssetRecords(JSON.parse(JSON.stringify(await matchProjectDb.appAssets.toArray()))).filter(isUsableAppAsset);
    expect(backup).toHaveLength(1);
    expect(isUsableAppAsset({ ...backup[0], value: 'nope' })).toBe(false);
    await resetDefenseScheme('from3');
    expect(await restoreAppAssets(backup)).toBe(1);
    expect((await loadDefenseSchemeSlots('from3'))[0].y).toBe(90);
  });

  it('travels with cloud sync, the newer change winning', async () => {
    const older = { id: defenseSchemeAssetId('from4'), kind: 'defenseScheme' as const, value: { slots: [{ slot: 0, x: 1, y: 1, label: '1', color: '#2563eb' }] }, updatedAt: '2026-11-30T10:00:00.000Z' };
    const newer = { ...older, value: { slots: [{ slot: 0, x: 2, y: 2, label: '1', color: '#2563eb' }] }, updatedAt: '2026-11-30T11:00:00.000Z' };
    const local = { ...EMPTY_CLOUD_SNAPSHOT, appAssets: [older] };
    const remote = { ...EMPTY_CLOUD_SNAPSHOT, appAssets: [newer] };
    expect(mergeCloudSnapshots(local, remote, {}, () => 'id').merged.appAssets).toEqual([newer]);
    expect(mergeCloudSnapshots(remote, local, {}, () => 'id').merged.appAssets).toEqual([newer]);

    const archive = createLiveCloudSyncArchive();
    const here = await archive.snapshot();
    expect(await archive.applySync(diffCloudSnapshots(here, { ...here, appAssets: [newer] }), snapshotStamps(here))).toBe(1);
    expect((await loadDefenseSchemeSlots('from4'))[0].x).toBe(2);
  });

  it('puts the two blockers almost touching, and every factory dot inside the court at radius 16', () => {
    const base = courtDrawing();
    const { left, top, courtWidth, courtHeight, width, height } = ATTACKER_COURT_LAYOUT;
    const units = (shape: { x: number; y: number }) => ({ x: shape.x / 100 * width, y: shape.y / 100 * height });
    for (const [group, margin, beside] of [['from4', 1, 2], ['from2', 3, 2]] as const) {
      const dots = buildDefenseSchemeShapes(base, factoryDefenseScheme(group), 'x');
      const a = units(dots[margin]);
      const b = units(dots[beside]);
      expect(Math.abs(a.x - b.x)).toBeGreaterThan(32);
      expect(Math.abs(a.x - b.x)).toBeLessThan(36);
      expect(a.y).toBeCloseTo(b.y, 0);
    }
    for (const group of ['from4', 'from2', 'from3'] as const) {
      for (const shape of buildDefenseSchemeShapes(base, factoryDefenseScheme(group), 'x')) {
        expect(shape.radius).toBe(16);
        const p = units(shape);
        expect(p.x - 16).toBeGreaterThanOrEqual(left - 0.01);
        expect(p.x + 16).toBeLessThanOrEqual(left + courtWidth + 0.01);
        expect(p.y - 16).toBeGreaterThanOrEqual(top - 0.01);
        expect(p.y + 16).toBeLessThanOrEqual(top + courtHeight + 0.01);
      }
    }
  });

  it('keeps a defence dot inside the drawn half court, whole circle included', () => {
    const base = courtDrawing();
    const drawing = { ...base, shapes: buildDefenseSchemeShapes(base, factoryDefenseScheme('from4'), 'x') };
    const dot = drawing.shapes.find((shape) => shape.kind === 'player' && shape.defenseSlot !== undefined)!;
    const { left, top, courtWidth, courtHeight, width, height } = ATTACKER_COURT_LAYOUT;
    const far = clampDefenseDotPosition(drawing, dot, { x: -50, y: 500 });
    // Left and bottom lines, minus the radius of the dot.
    expect(far.x).toBeCloseTo((left + 16) / width * 100, 5);
    expect(far.y).toBeCloseTo((top + courtHeight - 16) / height * 100, 5);
    const farRight = clampDefenseDotPosition(drawing, dot, { x: 500, y: -50 });
    expect(farRight.x).toBeCloseTo((left + courtWidth - 16) / width * 100, 5);
    expect(farRight.y).toBeCloseTo((top + 16) / height * 100, 5);
    // A position already inside is left alone, and other shapes are not limited.
    expect(clampDefenseDotPosition(drawing, dot, { x: 60, y: 50 })).toEqual({ x: 60, y: 50 });
    expect(clampDefenseDotPosition(drawing, { ...dot, defenseSlot: undefined }, { x: -50, y: 500 })).toEqual({ x: -50, y: 500 });
  });
});

describe('defence schemes saved under a name', () => {
  beforeEach(async () => { await matchProjectDb.appAssets.clear(); await matchProjectDb.syncDeletions.clear(); });
  const slotsAt = (shift: number) => factoryDefenseScheme('from3').map((entry) => ({ ...entry, x: entry.x - shift }));

  it('keeps several schemes for the same group next to the last layout, and a name is one scheme in any capitals', async () => {
    await saveDefenseSchemeSlots('from3', [slotsAt(0)[0]]);
    const first = await saveNamedDefenseScheme('from3', '  High   ball ', slotsAt(5));
    await saveNamedDefenseScheme('from3', 'Quick ball', slotsAt(9));
    await saveNamedDefenseScheme('from3', 'high ball', slotsAt(7));
    await saveNamedDefenseScheme('from4', 'High ball', slotsAt(1));
    expect(first).toBe(namedDefenseSchemeAssetId('from3', 'HIGH BALL'));
    const list = await listNamedDefenseSchemes('from3');
    expect(list.map((entry) => entry.name)).toEqual(['high ball', 'Quick ball']);
    expect(list[0].slots[0].x).toBeCloseTo(slotsAt(7)[0].x);
    // The last layout of the group is not one of them and keeps its own content.
    expect((await loadDefenseSchemeSlots('from3'))).toHaveLength(1);
    expect(await saveNamedDefenseScheme('from3', '   ', slotsAt(1))).toBeNull();
    expect(await deleteNamedDefenseScheme(list[1].id)).toBe(true);
    expect((await listNamedDefenseSchemes('from3')).map((entry) => entry.name)).toEqual(['high ball']);
    expect(cleanDefenseSchemeName('x'.repeat(80))).toHaveLength(40);
  });

  it('travels in backups like the last layout', async () => {
    await saveNamedDefenseScheme('from2', 'Diagonal block', slotsAt(3));
    const records = readAppAssetRecords(JSON.parse(JSON.stringify(await matchProjectDb.appAssets.toArray()))).filter(isUsableAppAsset);
    expect(records.map((entry) => entry.id)).toContain(namedDefenseSchemeAssetId('from2', 'Diagonal block'));
  });

  it('puts a scheme into a drawing as a copy and leaves the other shapes alone', () => {
    const base = { id: 'd', court: 'half', orientation: 'vertical', viewBoxWidth: ATTACKER_COURT_LAYOUT.width, viewBoxHeight: ATTACKER_COURT_LAYOUT.height, backgroundSvg: '<g/>', shapes: [] } as unknown as OpponentReportDrawing;
    const note = { id: 'n', kind: 'text', x: 10, y: 10, text: 'diagonal block' } as unknown as OpponentReportDrawing['shapes'][number];
    const drawing = { ...base, shapes: [note, ...buildDefenseSchemeShapes(base, factoryDefenseScheme('from3'), 'a')] };
    const swapped = withDefenseSchemeSlots(drawing, 'from3', slotsAt(10), 'b');
    expect(swapped.shapes.filter((shape) => shape.kind === 'player' && shape.defenseSlot !== undefined)).toHaveLength(6);
    expect(swapped.shapes.some((shape) => shape.id === 'n')).toBe(true);
    const slots = defenseSlotsOfShapes(swapped, swapped.shapes);
    expect(slots.find((entry) => entry.slot === 0)!.x).toBeCloseTo(slotsAt(10)[0].x, 0);
    // The original drawing is untouched.
    expect(defenseSlotsOfShapes(drawing, drawing.shapes).find((entry) => entry.slot === 0)!.x).toBeCloseTo(factoryDefenseScheme('from3')[0].x, 0);
  });
});
