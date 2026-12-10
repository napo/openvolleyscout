// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import type { MatchEvent } from '@src/domain/events/types';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import type { LiveMatchState } from './index';
import { buildGroupedUndoResult } from './live-undo-stack';
import { replayLiveMatchFromEvents } from './replay';

const ROOT = resolve(__dirname, '../../../..');

const courtOf = (lineup: LiveMatchState['homeActiveLineup']) => (lineup?.slots ?? [])
  .map((slot) => `${slot.courtPosition}:${slot.playerId}`).sort().join('|');

describe('undo of a point and the rotation', () => {
  it('gives back the lineups of both teams as they were before the point, for every rally of a match', () => {
    const text = readFileSync(resolve(ROOT, 'public/samples/demo-melodic-spikers-hollywood-blockers.dvw'), 'latin1');
    const project = mapDataVolleyMatchToOvsProject(parseDataVolleyFile(text, {} as never), {}).project;
    const events: MatchEvent[] = project.events;
    let checked = 0;
    let rotated = 0;
    events.forEach((event, index) => {
      if (event.type !== 'rally_ended') return;
      const after = replayLiveMatchFromEvents(project.metadata.id, events.slice(0, index + 1));
      const pointIndex = events.slice(0, index + 1).map((entry) => entry.type).lastIndexOf('point_awarded');
      const before = replayLiveMatchFromEvents(project.metadata.id, events.slice(0, pointIndex));
      if (!after || !before) return;
      const undone = buildGroupedUndoResult(after, []);
      if (!undone) return;
      const back = replayLiveMatchFromEvents(project.metadata.id, undone.nextEventLog);
      if (!back || back.eventLog.length !== pointIndex) return;
      checked += 1;
      if (courtOf(before.homeActiveLineup) !== courtOf(after.homeActiveLineup) || courtOf(before.awayActiveLineup) !== courtOf(after.awayActiveLineup)) rotated += 1;
      expect(courtOf(back.homeActiveLineup)).toBe(courtOf(before.homeActiveLineup));
      expect(courtOf(back.awayActiveLineup)).toBe(courtOf(before.awayActiveLineup));
      expect(back.servingTeam).toBe(before.servingTeam);
    });
    expect(checked).toBeGreaterThan(20);
    expect(rotated).toBeGreaterThan(5);
  });
});
