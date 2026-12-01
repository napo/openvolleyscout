// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A page of the tactical report showing one of the coach's saved defence schemes: the attacker court
 * with our six defenders, titled with the zone the attack comes from. The page is an ordinary drawing
 * sheet of the board holding a COPY of the scheme, so changing the page never changes the saved scheme.
 */
import type { OpponentReportDrawing } from '@src/domain/opponent-report/types';
import { withDefenseScheme, withDefenseSchemeObjects, type DefenseSchemeGroup, type DefenseSchemeObject, type DefenseSchemeSlot } from './defense-scheme';
import { buildAttackerCourtSvg } from './report-view';
import { extractEditableDrawingFromSvg } from './tactical-board';

/** The attack start zones of each scheme group; the first one is the main zone of the group. */
export const DEFENSE_GROUP_ZONES: Record<DefenseSchemeGroup, readonly string[]> = {
  from4: ['4', '5', '7'],
  from2: ['2', '1', '9'],
  from3: ['3', '6', '8'],
};

/** The zone offered first for a group. */
export const defenseGroupMainZone = (group: DefenseSchemeGroup): string => DEFENSE_GROUP_ZONES[group][0];

/** The drawing of a defence page: an empty attacker court (no legend) with the scheme's six dots. */
export function buildDefenseSystemDrawing(input: {
  id: string;
  title: string;
  group: DefenseSchemeGroup;
  slots: readonly DefenseSchemeSlot[];
  objects?: readonly DefenseSchemeObject[];
}): OpponentReportDrawing {
  const court = buildAttackerCourtSvg([], input.title, { fans: '', arrow: '', scoring: '' });
  const base = extractEditableDrawingFromSvg(court, input.id, input.title);
  const { legendFooter: _legend, ...rest } = base;
  const drawing: OpponentReportDrawing = { ...rest, title: input.title, note: '', court: 'half', orientation: 'vertical' };
  const withDots = withDefenseScheme(drawing, input.group, input.slots, `${input.id}-d`);
  return input.objects?.length ? { ...withDots, shapes: withDefenseSchemeObjects(withDots.shapes, input.objects, `${input.id}-d`) } : withDots;
}
