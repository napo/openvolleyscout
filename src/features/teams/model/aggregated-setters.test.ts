// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';
import { buildAggregatedTeamMatchStats } from './aggregated-stats';

it('keeps the rotation and the setter of each team when an away match is turned to the home side', () => {
  const bytes = readFileSync('stuttgart-schwrein.dvw');
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'd.dvw' });
  const stats = buildProjectMatchStats(mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'd.dvw' }).project);
  const turned = buildAggregatedTeamMatchStats([{ stats, focusTeamSide: 'away' }], 'Focus', 'Opponent');
  expect(stats.rallyStats.some((rally) => rally.setterIds?.away)).toBe(true);
  turned.rallyStats.forEach((rally, index) => {
    const original = stats.rallyStats[index];
    expect(rally.setterIds?.home).toBe(original.setterIds?.away);
    rally.touches.forEach((touch, i) => {
      expect(touch.homeSetterPosition).toBe(original.touches[i].awaySetterPosition);
      expect(touch.awaySetterPlayerId).toBe(original.touches[i].homeSetterPlayerId);
    });
  });
});
