// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { buildDefenseSystemDrawing, DEFENSE_GROUP_ZONES, defenseGroupMainZone } from './defense-system-page';
import { defenseSlotsOfShapes, factoryDefenseScheme, hasDefenseScheme } from './defense-scheme';
import { buildTacticalBoardSvg } from './tactical-board';

describe('defence system page', () => {
  it('draws the saved scheme on an attacker court, without the attack legend, as a copy', () => {
    const slots = factoryDefenseScheme('from4').map((slot) => ({ ...slot, x: slot.x - 4 }));
    const drawing = buildDefenseSystemDrawing({ id: 'sheet-1', title: 'Defence with attack from zone 4 · High ball', group: 'from4', slots });
    expect(hasDefenseScheme(drawing)).toBe(true);
    expect(drawing.legendFooter).toBeUndefined();
    expect(drawing.title).toContain('High ball');
    const read = defenseSlotsOfShapes(drawing, drawing.shapes);
    expect(read).toHaveLength(6);
    expect(read.find((slot) => slot.slot === 0)!.x).toBeCloseTo(slots[0].x, 0);
    const svg = buildTacticalBoardSvg(drawing, { netLabel: 'Net' });
    expect(svg).toContain('>6<');
    // Changing the page later leaves the saved slots alone.
    expect(slots[0].x).toBeCloseTo(factoryDefenseScheme('from4')[0].x - 4, 5);
  });

  it('offers the zones of the group, the main one first', () => {
    expect(DEFENSE_GROUP_ZONES.from4).toEqual(['4', '5', '7']);
    expect(defenseGroupMainZone('from2')).toBe('2');
    expect(defenseGroupMainZone('from3')).toBe('3');
  });
});
