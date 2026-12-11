// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import type { MatchEvent } from '@src/domain/events/types';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { replayLiveMatchFromEvents } from '@src/features/scouting/model/replay';
import { deleteMidPointFromEventLog, planMidPointDeletion } from './code-list-mutations';

const file = 'public/samples/demo-melodic-spikers-hollywood-blockers.dvw';
const project = mapDataVolleyMatchToOvsProject(
  parseDataVolleyFile(readFileSync(resolve(process.cwd(), file), 'latin1'), { sourceName: file } as never),
  { sourceName: file },
).project;
const events = (project as unknown as { events: MatchEvent[] }).events.filter((event) => event.type !== 'set_ended');
const lastSet = Math.max(...events.filter((event) => event.type === 'set_started').map((event) => (event as { setNumber: number }).setNumber));

describe('deleteMidPointFromEventLog', () => {
  it('removes a point in the middle of a set: the log still replays, one point fewer, rallies renumbered', () => {
    const before = replayLiveMatchFromEvents('p', events);
    expect(before).not.toBeNull();
    const pointIndexes = events
      .map((event, index) => (event.type === 'point_awarded' && event.setNumber === lastSet ? index : -1))
      .filter((index) => index >= 0);
    const index = pointIndexes.slice(Math.floor(pointIndexes.length / 2)).find((candidate) => deleteMidPointFromEventLog(events, candidate) !== null)!;
    expect(index).toBeDefined();
    const point = events[index] as Extract<MatchEvent, { type: 'point_awarded' }>;

    const next = deleteMidPointFromEventLog(events, index);
    expect(next).not.toBeNull();
    const after = replayLiveMatchFromEvents('p', next!);
    expect(after).not.toBeNull();
    expect(after!.homeScore + after!.awayScore).toBe(before!.homeScore + before!.awayScore - 1);
    expect(point.teamSide === 'home' ? after!.homeScore : after!.awayScore).toBe((point.teamSide === 'home' ? before!.homeScore : before!.awayScore) - 1);
    expect(after!.currentRallyNumber).toBe(before!.currentRallyNumber - 1);
    expect(next!.filter((event) => event.type === 'rally_started').length).toBe(events.filter((event) => event.type === 'rally_started').length - 1);
  });

  it('refuses a point that is followed by a substitution or by the end of the set', () => {
    const lastPoint = events.map((event, index) => (event.type === 'point_awarded' ? index : -1)).filter((i) => i >= 0).pop()!;
    expect(deleteMidPointFromEventLog(events, lastPoint)).toBeNull();
    expect(deleteMidPointFromEventLog(events, 0)).toBeNull();
  });
});

describe('planMidPointDeletion with a substitution in between', () => {
  it('moves the substitution to a safe edge: nothing is lost and the log still replays', () => {
    const before = replayLiveMatchFromEvents('p', events);
    const candidates = events
      .map((event, index) => {
        if (event.type !== 'point_awarded') return -1;
        let i = index + 1;
        let hasSub = false;
        while (i < events.length && (events[i].type === 'rally_ended' || events[i].type === 'substitution_made' || events[i].type === 'timeout_called')) {
          if (events[i].type === 'substitution_made') hasSub = true;
          i += 1;
        }
        return hasSub && events[i]?.type === 'rally_started' ? index : -1;
      })
      .filter((index) => index >= 0);
    expect(candidates.length).toBeGreaterThan(0);
    const subs = events.filter((event) => event.type === 'substitution_made').length;
    for (const index of candidates) {
      const plan = planMidPointDeletion(events, index);
      if (!plan) continue;
      expect(plan.moved.length).toBeGreaterThan(0);
      expect(plan.eventLog.filter((event) => event.type === 'substitution_made').length).toBe(subs);
      const after = replayLiveMatchFromEvents('p', plan.eventLog);
      if ((events[index] as { setNumber: number }).setNumber === lastSet) {
        expect(after).not.toBeNull();
        expect(after!.homeScore + after!.awayScore).toBe(before!.homeScore + before!.awayScore - 1);
      }
    }
  });
});
