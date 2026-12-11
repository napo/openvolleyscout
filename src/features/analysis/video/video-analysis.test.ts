/**
 * Video analysis tests: sync math, event index, filters.
 * Runs under ts-node/esm; value imports use relative paths only
 * (@src/ aliases are type-only).
 */
import assert from 'node:assert';
import { describe, it } from 'node:test';
import type { BallTouch } from '@src/domain/touch/types';
import type { MatchEvent } from '@src/domain/events/types';
import type { StartingLineup } from '@src/domain/lineup/types';
import type { SkillType, TeamSide, CourtPosition } from '@src/domain/common/enums';
import type { VideoSyncPoint } from '@src/domain/video/types';
import {
  computeVideoSeconds,
  shiftVideoSync,
  getTouchEventClockSeconds,
  parseDataVolleyTimeToSeconds,
  resolveEventClockDomain,
  resolveSyncPointClocks,
  cycleSyncPointScope,
} from './video-sync';
import {
  buildTouchClockMap,
  buildVideoEventIndex,
  createApproximateTimeCheck,
  createProjectsTouchVideoLocator,
  createTouchVideoSecondsResolver,
  resolveIndexSyncPoints,
} from './video-event-index';
import { sortVideoEventEntries } from './video-filters';
import { annotateVideoEntries, applyVideoChainFilters, createDefaultVideoChainFilters, type VideoChainFilters } from './video-chain-filters';
import { buildClipIntervals, totalClipDurationSeconds } from './clip-export';

function createTouch(overrides: Partial<BallTouch> & { id: string; teamSide: TeamSide; skill: SkillType }): BallTouch {
  return {
    setNumber: 1,
    rallyNumber: 1,
    sequenceNumber: 1,
    createdAt: 1,
    ...overrides,
  };
}

function createLineup(teamSide: TeamSide, playerIds: string[], setterPlayerId: string): StartingLineup {
  return {
    teamSide,
    setterPlayerId,
    liberoPlayerIds: [],
    slots: playerIds.map((playerId, index) => ({
      courtPosition: (index + 1) as CourtPosition,
      playerId,
    })),
    displaySide: teamSide === 'home' ? 'left' : 'right',
  };
}

function createSyncPoint(overrides: Partial<VideoSyncPoint> & { eventClockSeconds: number; videoSeconds: number }): VideoSyncPoint {
  return {
    id: `sync-${overrides.eventClockSeconds}`,
    touchId: 'touch-anchor',
    createdAt: 0,
    ...overrides,
  };
}

describe('video-sync', () => {
  it('parses DataVolley times with dot and colon separators', () => {
    assert.strictEqual(parseDataVolleyTimeToSeconds('18.32.05'), 18 * 3600 + 32 * 60 + 5);
    assert.strictEqual(parseDataVolleyTimeToSeconds('18:32:05'), 18 * 3600 + 32 * 60 + 5);
    assert.strictEqual(parseDataVolleyTimeToSeconds('9.05'), 9 * 3600 + 5 * 60);
    assert.strictEqual(parseDataVolleyTimeToSeconds('not-a-time'), null);
    assert.strictEqual(parseDataVolleyTimeToSeconds(undefined), null);
  });

  it('resolves the clock domain by preferring DVW video times', () => {
    const withVideo = [createTouch({ id: 't1', teamSide: 'home', skill: 'serve', videoTimeSeconds: 12 })];
    const withTimeOfDay = [createTouch({ id: 't2', teamSide: 'home', skill: 'serve', recordedAtTime: '18.00.00' })];
    const withNothing = [createTouch({ id: 't3', teamSide: 'home', skill: 'serve', createdAt: 5 })];

    assert.strictEqual(resolveEventClockDomain(withVideo), 'video');
    assert.strictEqual(resolveEventClockDomain(withTimeOfDay), 'time-of-day');
    assert.strictEqual(resolveEventClockDomain(withNothing), 'none');
  });

  it('reads the event clock for the resolved domain', () => {
    const touch = createTouch({
      id: 't1',
      teamSide: 'home',
      skill: 'serve',
      videoTimeSeconds: 42,
      recordedAtTime: '18.00.10',
    });
    assert.strictEqual(getTouchEventClockSeconds(touch, 'video'), 42);
    assert.strictEqual(getTouchEventClockSeconds(touch, 'time-of-day'), 18 * 3600 + 10);
    assert.strictEqual(getTouchEventClockSeconds(touch, 'none'), null);
  });

  it('uses DVW video times directly when no sync points exist', () => {
    assert.strictEqual(computeVideoSeconds(125, [], 'video'), 125);
    assert.strictEqual(computeVideoSeconds(125, [], 'time-of-day'), null);
  });

  it('applies the offset of the nearest preceding sync point', () => {
    const syncPoints = [
      createSyncPoint({ eventClockSeconds: 100, videoSeconds: 10 }),
      createSyncPoint({ eventClockSeconds: 1000, videoSeconds: 950 }),
    ];
    // Before the first anchor: still uses the first anchor.
    assert.strictEqual(computeVideoSeconds(40, syncPoints, 'time-of-day'), 0);
    // Between the anchors: first anchor offset (-90).
    assert.strictEqual(computeVideoSeconds(400, syncPoints, 'time-of-day'), 310);
    // After the second anchor: second anchor offset (-50).
    assert.strictEqual(computeVideoSeconds(1200, syncPoints, 'time-of-day'), 1150);
  });

  it('a single-action correction moves only that action', () => {
    const anchor = createSyncPoint({ eventClockSeconds: 100, videoSeconds: 10 });
    const correction = createSyncPoint({
      id: 'fix', touchId: 'touch-late', scope: 'single', eventClockSeconds: 400, videoSeconds: 305,
    });
    const syncPoints = [anchor, correction];
    for (const mode of ['step', 'linear'] as const) {
      // The corrected action lands exactly where the user put it.
      assert.strictEqual(computeVideoSeconds(400, syncPoints, 'time-of-day', mode, 'touch-late'), 305);
      // Every other action keeps the anchor offset (-90), before and after it.
      assert.strictEqual(computeVideoSeconds(300, syncPoints, 'time-of-day', mode, 'other'), 210);
      assert.strictEqual(computeVideoSeconds(400, syncPoints, 'time-of-day', mode, 'other'), 310);
      assert.strictEqual(computeVideoSeconds(1200, syncPoints, 'time-of-day', mode, 'other'), 1110);
    }
    // Corrections alone never map a clock domain that needs calibration.
    assert.strictEqual(computeVideoSeconds(1200, [correction], 'time-of-day', 'step', 'other'), null);
  });

  it('an anchor moves every following action', () => {
    const syncPoints = [
      createSyncPoint({ eventClockSeconds: 100, videoSeconds: 10 }),
      createSyncPoint({ id: 'a2', eventClockSeconds: 400, videoSeconds: 305 }),
    ];
    assert.strictEqual(computeVideoSeconds(1200, syncPoints, 'time-of-day', 'step', 'other'), 1105);
  });

  it('a global shift moves corrections too and adds an anchor when there is none', () => {
    const correction = createSyncPoint({
      id: 'fix', touchId: 'touch-late', scope: 'single', eventClockSeconds: 400, videoSeconds: 305,
    });
    const shifted = shiftVideoSync([correction], 2, 'video', { touchId: 'first', eventClockSeconds: 10 }, 0);
    assert.ok(shifted);
    assert.strictEqual(shifted.find((point) => point.id === 'fix')?.videoSeconds, 307);
    assert.strictEqual(computeVideoSeconds(900, shifted, 'video', 'step', 'other'), 902);
  });

  it('spreads the correction between anchors in linear mode', () => {
    const syncPoints = [
      createSyncPoint({ eventClockSeconds: 100, videoSeconds: 10 }),
      createSyncPoint({ eventClockSeconds: 1000, videoSeconds: 950 }),
    ];
    // The anchors themselves are reached exactly.
    assert.strictEqual(computeVideoSeconds(100, syncPoints, 'time-of-day', 'linear'), 10);
    assert.strictEqual(computeVideoSeconds(1000, syncPoints, 'time-of-day', 'linear'), 950);
    // Halfway: offset moves halfway from -90 to -50, i.e. -70.
    assert.strictEqual(computeVideoSeconds(550, syncPoints, 'time-of-day', 'linear'), 480);
    // Outside the anchors: same as step mode.
    assert.strictEqual(computeVideoSeconds(40, syncPoints, 'time-of-day', 'linear'), 0);
    assert.strictEqual(computeVideoSeconds(1200, syncPoints, 'time-of-day', 'linear'), 1150);
  });

  it('never moves actions before a newly added anchor in step mode', () => {
    const first = createSyncPoint({ eventClockSeconds: 100, videoSeconds: 80 });
    const before = computeVideoSeconds(130, [first], 'video');
    const withSecond = [first, createSyncPoint({ eventClockSeconds: 150, videoSeconds: 170 })];
    assert.strictEqual(computeVideoSeconds(130, withSecond, 'video'), before);
    assert.strictEqual(computeVideoSeconds(150, withSecond, 'video'), 170);
  });
});

describe('video-event-index', () => {
  const homePlayers = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
  const awayPlayers = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];

  function buildEvents(): MatchEvent[] {
    let clock = 0;
    const next = () => {
      clock += 1;
      return clock;
    };
    const touchEvent = (touch: BallTouch): MatchEvent => ({
      id: `event-${touch.id}`,
      type: 'touch_recorded',
      createdAt: next(),
      touch,
    });

    return [
      {
        id: 'set-1',
        type: 'set_started',
        setNumber: 1,
        createdAt: next(),
        // Home setter starts in P1, away setter starts in P2.
        homeLineup: createLineup('home', homePlayers, 'h1'),
        awayLineup: createLineup('away', awayPlayers, 'a2'),
        servingTeam: 'home',
      },
      touchEvent(createTouch({
        id: 'serve-1', teamSide: 'home', skill: 'serve', evaluation: '-', playerId: 'h1', recordedAtTime: '18.00.00',
      })),
      touchEvent(createTouch({
        id: 'receive-1', teamSide: 'away', skill: 'receive', evaluation: '+', playerId: 'a5', sequenceNumber: 2, recordedAtTime: '18.00.02',
      })),
      touchEvent(createTouch({
        id: 'attack-1', teamSide: 'away', skill: 'attack', evaluation: '#', playerId: 'a4', sequenceNumber: 3, recordedAtTime: '18.00.05',
      })),
      {
        id: 'point-1', type: 'point_awarded', createdAt: next(), setNumber: 1, rallyNumber: 1, teamSide: 'away',
      },
      touchEvent(createTouch({
        id: 'serve-2', teamSide: 'away', skill: 'serve', evaluation: '=', playerId: 'a3', rallyNumber: 2, recordedAtTime: '18.00.40',
      })),
      {
        id: 'point-2', type: 'point_awarded', createdAt: next(), setNumber: 1, rallyNumber: 2, teamSide: 'home',
      },
    ];
  }

  it('classifies breakpoint/sideout phases from the serving team', () => {
    const index = buildVideoEventIndex(buildEvents());
    const [serve1, receive1, attack1, serve2] = index.entries;

    assert.strictEqual(index.entries.length, 4);
    assert.strictEqual(serve1.phase, 'breakpoint');
    assert.strictEqual(receive1.phase, 'sideout');
    assert.strictEqual(attack1.phase, 'sideout');
    // Away won the previous rally, so away serves rally 2.
    assert.strictEqual(serve2.phase, 'breakpoint');
    assert.strictEqual(serve2.servingTeam, 'away');
  });

  it('tracks rally winner and score before the rally', () => {
    const index = buildVideoEventIndex(buildEvents());
    const [serve1, , attack1, serve2] = index.entries;

    assert.strictEqual(serve1.rallyWinner, 'away');
    assert.strictEqual(attack1.rallyWinner, 'away');
    assert.strictEqual(serve1.homeScore, 0);
    assert.strictEqual(serve1.awayScore, 0);
    assert.strictEqual(serve2.homeScore, 0);
    assert.strictEqual(serve2.awayScore, 1);
    assert.strictEqual(serve2.rallyWinner, 'home');
  });

  it('tracks setter positions through rotations', () => {
    const index = buildVideoEventIndex(buildEvents());
    const [serve1, , , serve2] = index.entries;

    // Rally 1: home setter in P1, away setter in P2.
    assert.strictEqual(serve1.homeSetterPosition, 1);
    assert.strictEqual(serve1.awaySetterPosition, 2);
    assert.strictEqual(serve1.setterPosition, 1);
    // Away won serve, so away rotated: setter moves from P2 to P1.
    assert.strictEqual(serve2.awaySetterPosition, 1);
    assert.strictEqual(serve2.homeSetterPosition, 1);
    assert.strictEqual(serve2.setterPosition, 1);
  });

  it('prefers DVW setter positions stored on the touch', () => {
    const events = buildEvents().map((event) => (
      event.type === 'touch_recorded' && event.touch.id === 'serve-1'
        ? { ...event, touch: { ...event.touch, homeSetterPosition: 6, awaySetterPosition: 3 } }
        : event
    ));
    const index = buildVideoEventIndex(events);
    assert.strictEqual(index.entries[0].homeSetterPosition, 6);
    assert.strictEqual(index.entries[0].awaySetterPosition, 3);
  });

  it('finds the first serve as the calibration anchor', () => {
    const index = buildVideoEventIndex(buildEvents());
    assert.strictEqual(index.firstServeEntry?.touchId, 'serve-1');
    assert.deepStrictEqual(index.setNumbers, [1]);
    assert.strictEqual(index.clockDomain, 'time-of-day');
    assert.strictEqual(index.entries[0].eventClockSeconds, 18 * 3600);
  });

  it('filters entries by skill chain, phase, rotation, outcome, evaluation and player', () => {
    const index = buildVideoEventIndex(buildEvents());
    const items = annotateVideoEntries(index.entries);
    const filter = (patch: Partial<VideoChainFilters>) => applyVideoChainFilters(items, { ...createDefaultVideoChainFilters(), ...patch });

    assert.deepStrictEqual(filter({ chain: ['serve'] }).map((entry) => entry.touchId), ['serve-1', 'serve-2']);
    // A chain shows its last skill after the previous ones: the attacks that followed a serve.
    assert.deepStrictEqual(filter({ chain: ['serve', 'attack'] }).map((entry) => entry.touchId), ['attack-1']);
    assert.deepStrictEqual(filter({ phases: ['break_point'] }).map((entry) => entry.touchId), ['serve-1', 'serve-2']);
    assert.deepStrictEqual(filter({ team: 'away', rotations: [1] }).map((entry) => entry.touchId), ['serve-2']);
    assert.deepStrictEqual(filter({ rallyOutcome: 'won' }).map((entry) => entry.touchId), ['receive-1', 'attack-1']);
    assert.deepStrictEqual(filter({ attributes: { any: { evaluations: ['='] } } }).map((entry) => entry.touchId), ['serve-2']);
    assert.deepStrictEqual(filter({ attributes: { any: { playerIds: ['h1', 'a4'] } } }).map((entry) => entry.touchId), ['serve-1', 'attack-1']);
  });

  it('sorts entries by skill and player while keeping ties in original (chronological) order', () => {
    const index = buildVideoEventIndex(buildEvents());
    // Original order: serve-1 (serve/h1), receive-1 (receive/a5), attack-1 (attack/a4), serve-2 (serve/a3).

    const byTime = sortVideoEventEntries(index.entries, 'time');
    assert.deepStrictEqual(byTime.map((entry) => entry.touchId), index.entries.map((entry) => entry.touchId));

    const bySkill = sortVideoEventEntries(index.entries, 'skill');
    assert.deepStrictEqual(
      bySkill.map((entry) => entry.touchId),
      ['attack-1', 'receive-1', 'serve-1', 'serve-2'],
    );

    const byPlayer = sortVideoEventEntries(index.entries, 'player', (playerId) => playerId);
    assert.deepStrictEqual(
      byPlayer.map((entry) => entry.touchId),
      ['serve-2', 'attack-1', 'receive-1', 'serve-1'],
    );
  });
});

describe('smart-time', () => {
  // A real-ish epoch value that passes the REAL_TIMESTAMP_MINIMUM check
  // (anything on or after 2000-01-01 UTC works).
  const BASE_MS = Date.UTC(2000, 0, 1, 10, 0, 0); // some morning in 2000

  function liveTouch(
    id: string,
    skill: SkillType,
    teamSide: TeamSide,
    seqNum: number,
    offsetMs: number,
  ): BallTouch {
    return createTouch({
      id,
      teamSide,
      skill,
      sequenceNumber: seqNum,
      createdAt: BASE_MS + offsetMs,
      // No recordedAtTime, no videoTimeSeconds → Smart Time will be applied
    });
  }

  function touchEvent(touch: BallTouch): MatchEvent {
    return { id: `ev-${touch.id}`, type: 'touch_recorded', createdAt: touch.createdAt, touch };
  }

  it('smooths receive to serve timecode and set to attack − 1 s', () => {
    const events: MatchEvent[] = [
      {
        id: 'set-1',
        type: 'set_started',
        setNumber: 1,
        createdAt: BASE_MS,
        homeLineup: createLineup('home', ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'], 'h1'),
        awayLineup: createLineup('away', ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'], 'a1'),
        servingTeam: 'home',
      },
      touchEvent(liveTouch('serve-1',   'serve',   'home',  1,     0)),
      touchEvent(liveTouch('receive-1', 'receive', 'away',  2,  2500)), // +2.5 s delay
      touchEvent(liveTouch('set-1',     'set',     'away',  3,  3200)), // +3.2 s
      touchEvent(liveTouch('attack-1',  'attack',  'away',  4,  5000)), // +5 s
      {
        id: 'pt-1',
        type: 'point_awarded',
        createdAt: BASE_MS + 6000,
        setNumber: 1,
        rallyNumber: 1,
        teamSide: 'away',
      },
    ];

    const index = buildVideoEventIndex(events);
    assert.strictEqual(index.clockDomain, 'time-of-day');

    const [serve, recv, set, atk] = index.entries;
    assert.ok(serve.eventClockSeconds !== null, 'serve should have a clock');
    assert.ok(atk.eventClockSeconds !== null, 'attack should have a clock');

    // Receive must be smoothed to the serve's timecode.
    assert.strictEqual(recv.eventClockSeconds, serve.eventClockSeconds);
    // Set must be smoothed to attack − 1 s.
    assert.strictEqual(set.eventClockSeconds, (atk.eventClockSeconds as number) - 1);
    // Attack keeps its own timecode (anchor, not modified).
    assert.ok((atk.eventClockSeconds as number) > (serve.eventClockSeconds as number));
  });

  it('smooths block and dig to the attack timecode in a long rally', () => {
    const events: MatchEvent[] = [
      {
        id: 'set-1',
        type: 'set_started',
        setNumber: 1,
        createdAt: BASE_MS,
        homeLineup: createLineup('home', ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'], 'h1'),
        awayLineup: createLineup('away', ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'], 'a1'),
        servingTeam: 'home',
      },
      touchEvent(liveTouch('serve-1',   'serve',   'home', 1,     0)),
      touchEvent(liveTouch('receive-1', 'receive', 'away', 2,  1000)),
      touchEvent(liveTouch('set-1',     'set',     'away', 3,  2000)),
      touchEvent(liveTouch('attack-1',  'attack',  'away', 4,  4000)),  // T=+4 s
      touchEvent(liveTouch('block-1',   'block',   'home', 5,  4300)),  // 300 ms later
      touchEvent(liveTouch('dig-1',     'dig',     'away', 6,  4700)),  // 700 ms later
      touchEvent(liveTouch('set-2',     'set',     'away', 7,  5500)),
      touchEvent(liveTouch('attack-2',  'attack',  'away', 8,  7000)),  // T=+7 s
      {
        id: 'pt-1',
        type: 'point_awarded',
        createdAt: BASE_MS + 8000,
        setNumber: 1,
        rallyNumber: 1,
        teamSide: 'away',
      },
    ];

    const index = buildVideoEventIndex(events);
    const [, , set1, atk1, block1, dig1, set2, atk2] = index.entries;

    assert.ok(atk1.eventClockSeconds !== null);
    assert.ok(atk2.eventClockSeconds !== null);

    // Attack cycle 1: set1 = atk1-1, block1 = atk1, dig1 = atk1
    assert.strictEqual(set1.eventClockSeconds, (atk1.eventClockSeconds as number) - 1);
    assert.strictEqual(block1.eventClockSeconds, atk1.eventClockSeconds);
    assert.strictEqual(dig1.eventClockSeconds, atk1.eventClockSeconds);

    // Attack cycle 2: set2 = atk2-1
    assert.strictEqual(set2.eventClockSeconds, (atk2.eventClockSeconds as number) - 1);

    // The two attacks should have different timecodes.
    assert.ok((atk2.eventClockSeconds as number) > (atk1.eventClockSeconds as number));
  });

  it('does not apply Smart Time to DVW-imported events (recordedAtTime present)', () => {
    const events: MatchEvent[] = [
      {
        id: 'set-1',
        type: 'set_started',
        setNumber: 1,
        createdAt: BASE_MS,
        homeLineup: createLineup('home', ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'], 'h1'),
        awayLineup: createLineup('away', ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'], 'a1'),
        servingTeam: 'home',
      },
      { id: 'e1', type: 'touch_recorded', createdAt: BASE_MS, touch: createTouch({ id: 'serve-1',   teamSide: 'home', skill: 'serve',   sequenceNumber: 1, recordedAtTime: '10.00.00' }) },
      { id: 'e2', type: 'touch_recorded', createdAt: BASE_MS, touch: createTouch({ id: 'receive-1', teamSide: 'away', skill: 'receive', sequenceNumber: 2, recordedAtTime: '10.00.00' }) },
      { id: 'e3', type: 'touch_recorded', createdAt: BASE_MS, touch: createTouch({ id: 'set-1',     teamSide: 'away', skill: 'set',     sequenceNumber: 3, recordedAtTime: '10.00.04' }) },
      { id: 'e4', type: 'touch_recorded', createdAt: BASE_MS, touch: createTouch({ id: 'attack-1',  teamSide: 'away', skill: 'attack',  sequenceNumber: 4, recordedAtTime: '10.00.05' }) },
      {
        id: 'pt-1',
        type: 'point_awarded',
        createdAt: BASE_MS + 6000,
        setNumber: 1,
        rallyNumber: 1,
        teamSide: 'away',
      },
    ];

    const index = buildVideoEventIndex(events);
    const [, , set, atk] = index.entries;

    // DV's own Smart Time already set these; we must not override them.
    assert.strictEqual(set.eventClockSeconds, 10 * 3600 + 4);   // 10:00:04 preserved
    assert.strictEqual(atk.eventClockSeconds, 10 * 3600 + 5);   // 10:00:05 preserved
    // set should NOT be forced to attack-1 (which would be 10:00:04 anyway here, but
    // the key invariant is that recordedAtTime values are left unchanged).
    assert.ok((atk.eventClockSeconds as number) > (set.eventClockSeconds as number));
  });
});

describe('clip-export', () => {
  it('builds padded intervals in the order given, skipping unsyncable entries', () => {
    const intervals = buildClipIntervals([
      { videoSeconds: 120, label: 'a' },
      { videoSeconds: null, label: 'skipped' },
      { videoSeconds: 40, label: 'b' },
    ], 3, 5);
    assert.deepStrictEqual(intervals, [
      { startSeconds: 117, endSeconds: 125, labels: [{ startSeconds: 117, endSeconds: 125, text: 'a' }] },
      { startSeconds: 37, endSeconds: 45, labels: [{ startSeconds: 37, endSeconds: 45, text: 'b' }] },
    ]);
  });

  it('does not merge a clip that comes back in the video before the one it follows', () => {
    const intervals = buildClipIntervals([
      { videoSeconds: 104, label: 'later' },
      { videoSeconds: 100, label: 'earlier' },
    ], 3, 5);
    assert.strictEqual(intervals.length, 2);
    assert.deepStrictEqual(intervals.map((interval) => interval.labels[0].text), ['later', 'earlier']);
  });

  it('clamps the clip start at zero and enforces a one-second minimum', () => {
    assert.deepStrictEqual(
      buildClipIntervals([{ videoSeconds: 2, label: 'a' }], 5, 4),
      [{ startSeconds: 0, endSeconds: 6, labels: [{ startSeconds: 0, endSeconds: 6, text: 'a' }] }],
    );
    assert.deepStrictEqual(
      buildClipIntervals([{ videoSeconds: 10, label: 'a' }], 0, 0),
      [{ startSeconds: 10, endSeconds: 11, labels: [{ startSeconds: 10, endSeconds: 11, text: 'a' }] }],
    );
  });

  it('merges overlapping clips keeping each code on its own window', () => {
    const intervals = buildClipIntervals([
      { videoSeconds: 100, label: 'a' },
      { videoSeconds: 104, label: 'b' },
      { videoSeconds: 130, label: 'c' },
    ], 3, 5);
    assert.deepStrictEqual(intervals, [
      {
        startSeconds: 97,
        endSeconds: 109,
        labels: [
          { startSeconds: 97, endSeconds: 105, text: 'a' },
          { startSeconds: 101, endSeconds: 109, text: 'b' },
        ],
      },
      {
        startSeconds: 127,
        endSeconds: 135,
        labels: [{ startSeconds: 127, endSeconds: 135, text: 'c' }],
      },
    ]);
    assert.strictEqual(totalClipDurationSeconds(intervals), 20);
  });
});

describe('shiftVideoSync', () => {
  const point = (touchId: string, eventClockSeconds: number, videoSeconds: number): VideoSyncPoint => ({
    id: touchId, touchId, eventClockSeconds, videoSeconds, createdAt: 0,
  });

  it('moves every mapped action by the same amount, in both interpolation modes', () => {
    const points = [point('a', 100, 10), point('b', 200, 130)];
    const shifted = shiftVideoSync(points, -4.5, 'time-of-day', null);
    assert.ok(shifted);
    for (const mode of ['step', 'linear'] as const) {
      for (const clock of [96, 100, 150, 200, 260]) {
        const before = computeVideoSeconds(clock, points, 'time-of-day', mode) as number;
        const after = computeVideoSeconds(clock, shifted, 'time-of-day', mode) as number;
        assert.ok(Math.abs(after - before - -4.5) < 1e-9, `${mode} @ ${clock}`);
      }
    }
  });

  it('adds one anchor carrying the offset to trusted DVW video times', () => {
    const shifted = shiftVideoSync([], 3, 'video', { touchId: 't', label: 'a5SM#', eventClockSeconds: 40 }, 7);
    assert.deepStrictEqual(shifted, [{
      id: 'sync-t-7', touchId: 't', label: 'a5SM#', eventClockSeconds: 40, videoSeconds: 43, createdAt: 7,
    }]);
    assert.strictEqual(computeVideoSeconds(500, shifted ?? [], 'video'), 503);
  });

  it('has nothing to shift without anchors on other clocks', () => {
    assert.strictEqual(shiftVideoSync([], 3, 'time-of-day', { touchId: 't', eventClockSeconds: 40 }), null);
    assert.strictEqual(shiftVideoSync([], 3, 'video', null), null);
  });
});

describe('computeVideoSeconds multi-anchor edge cases', () => {
  it('handles midnight wrap in time-of-day domain for step and linear interpolation', () => {
    const anchors: VideoSyncPoint[] = [
      { id: 'a2', touchId: 't2', eventClockSeconds: 15 * 60, videoSeconds: 1660, scope: 'anchor', createdAt: 2 },
      { id: 'a1', touchId: 't1', eventClockSeconds: 23 * 3600 + 50 * 60, videoSeconds: 100, scope: 'anchor', createdAt: 1 },
    ];
    // Before the first anchor (23:49:00 -> -60s before 23:50:00)
    assert.strictEqual(computeVideoSeconds(23 * 3600 + 49 * 60, anchors, 'time-of-day', 'step'), 40);
    // 00:02:30 is halfway (750s after 23:50:00, 750s before 00:15:00)
    const midpoint = 2 * 60 + 30;
    assert.strictEqual(computeVideoSeconds(midpoint, anchors, 'time-of-day', 'step'), 850);
    assert.strictEqual(computeVideoSeconds(midpoint, anchors, 'time-of-day', 'linear'), 880);
    // After the second anchor (00:20:00 -> +300s after 00:15:00)
    assert.strictEqual(computeVideoSeconds(20 * 60, anchors, 'time-of-day', 'step'), 1960);
    assert.strictEqual(computeVideoSeconds(20 * 60, anchors, 'time-of-day', 'linear'), 1960);
  });

  it('breaks equal eventClockSeconds ties deterministically by createdAt', () => {
    const anchors: VideoSyncPoint[] = [
      { id: 'a2', touchId: 't2', eventClockSeconds: 1000, videoSeconds: 55, scope: 'anchor', createdAt: 20 },
      { id: 'a1', touchId: 't1', eventClockSeconds: 1000, videoSeconds: 50, scope: 'anchor', createdAt: 10 },
    ];
    assert.strictEqual(computeVideoSeconds(1010, anchors, 'time-of-day', 'step'), 65);
  });

  it('keeps single-action sync points from shifting subsequent actions', () => {
    const syncPoints: VideoSyncPoint[] = [
      { id: 'a1', touchId: 't1', eventClockSeconds: 100, videoSeconds: 10, scope: 'anchor', createdAt: 1 },
      { id: 's1', touchId: 't2', eventClockSeconds: 120, videoSeconds: 45, scope: 'single', createdAt: 2 },
    ];
    assert.strictEqual(computeVideoSeconds(120, syncPoints, 'time-of-day', 'step', 't2'), 45);
    assert.strictEqual(computeVideoSeconds(130, syncPoints, 'time-of-day', 'step', 't3'), 40);
  });
});

describe('rallyTimingMode realistic', () => {
  const touchEvt = (
    seq: number,
    skill: 'serve' | 'receive' | 'set' | 'attack' | 'block' | 'dig',
    teamSide: 'home' | 'away',
    recordedAtTime: string,
  ): MatchEvent => ({
    id: `e-${seq}`,
    type: 'touch_recorded',
    createdAt: seq * 1000,
    touch: {
      id: `t-${seq}`,
      setNumber: 1,
      rallyNumber: 1,
      sequenceNumber: seq,
      teamSide,
      playerId: `${teamSide}-1`,
      skill,
      evaluation: '+',
      recordedAtTime,
      createdAt: seq * 1000,
    },
  });

  it('aligns first phase to serve and clamps counter-attack deltas to [2, 5] seconds', () => {
    const events: MatchEvent[] = [
      touchEvt(1, 'serve', 'home', '10.00.00'),
      touchEvt(2, 'receive', 'away', '10.00.04'),
      touchEvt(3, 'set', 'away', '10.00.08'),
      touchEvt(4, 'attack', 'away', '10.00.12'),
      touchEvt(5, 'dig', 'home', '10.00.15'),
      touchEvt(6, 'set', 'home', '10.00.28'),
      touchEvt(7, 'attack', 'home', '10.00.30'), // +18s raw delta -> clamped to +5s
      touchEvt(8, 'block', 'away', '10.00.35'),
      { id: 'pt', type: 'point_awarded', setNumber: 1, rallyNumber: 1, createdAt: 9000, teamSide: 'home' },
    ];

    const recorded = buildVideoEventIndex(events);
    assert.strictEqual(recorded.entries[3].eventClockSeconds, 10 * 3600 + 12);

    const realistic = buildVideoEventIndex(events, { rallyTimingMode: 'realistic' });
    const base = 10 * 3600;
    assert.strictEqual(realistic.entries[0].eventClockSeconds, base);     // serve
    assert.strictEqual(realistic.entries[1].eventClockSeconds, base + 1); // receive
    assert.strictEqual(realistic.entries[2].eventClockSeconds, base + 2); // set #1
    assert.strictEqual(realistic.entries[3].eventClockSeconds, base + 3); // attack #1
    assert.strictEqual(realistic.entries[4].eventClockSeconds, base + 3); // dig #1
    assert.strictEqual(realistic.entries[5].eventClockSeconds, base + 7); // set #2 (attack2 - 1)
    assert.strictEqual(realistic.entries[6].eventClockSeconds, base + 8); // attack #2 (attack1 + 5)
    assert.strictEqual(realistic.entries[7].eventClockSeconds, base + 8); // block #2
  });
});

describe('matches not scouted in real time', () => {
  const clock = (seconds: number): string => {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${pad(Math.floor(seconds / 3600))}.${pad(Math.floor((seconds % 3600) / 60))}.${pad(seconds % 60)}`;
  };
  let seq = 0;
  const touchEvt = (
    rallyNumber: number,
    skill: 'serve' | 'receive' | 'set' | 'attack' | 'dig' | 'freeball',
    seconds: number,
  ): MatchEvent => {
    seq += 1;
    return {
      id: `e-${seq}`,
      type: 'touch_recorded',
      createdAt: seq * 1000,
      touch: {
        id: `t-${rallyNumber}-${skill}-${seq}`,
        setNumber: 1,
        rallyNumber,
        sequenceNumber: seq,
        teamSide: skill === 'serve' || skill === 'dig' ? 'home' : 'away',
        playerId: 'p-1',
        skill,
        evaluation: '+',
        recordedAtTime: clock(seconds),
        createdAt: seq * 1000,
      },
    };
  };
  /** Six rallies, each with `gap` seconds between consecutive touches. */
  const buildMatch = (gap: number): MatchEvent[] => {
    seq = 0;
    const events: MatchEvent[] = [];
    for (let rally = 1; rally <= 6; rally += 1) {
      const start = 10 * 3600 + rally * 600;
      events.push(
        touchEvt(rally, 'serve', start),
        touchEvt(rally, 'receive', start + gap),
        touchEvt(rally, 'set', start + gap * 2),
        touchEvt(rally, 'attack', start + gap * 3),
        touchEvt(rally, 'dig', start + gap * 4),
        touchEvt(rally, 'set', start + gap * 5),
        touchEvt(rally, 'attack', start + gap * 6),
        { id: `pt-${rally}`, type: 'point_awarded', setNumber: 1, rallyNumber: rally, createdAt: seq * 1000 + 1, teamSide: 'home' },
      );
    }
    return events;
  };

  it('keeps the recorded times of a match scouted live', () => {
    const index = buildVideoEventIndex(buildMatch(2));
    assert.strictEqual(index.clockFollowsPlay, true);
    assert.strictEqual(index.rallyTimingMode, 'recorded');
  });

  it('rebuilds the rally cadence when the clocks carry pauses and rewinds', () => {
    const index = buildVideoEventIndex(buildMatch(40));
    assert.strictEqual(index.clockFollowsPlay, false);
    assert.strictEqual(index.rallyTimingMode, 'realistic');
    const base = 10 * 3600 + 600;
    assert.deepStrictEqual(
      index.entries.slice(0, 7).map((entry) => (entry.eventClockSeconds as number) - base),
      // serve, receive, set, attack, dig, set, counter-attack at the fixed cadence
      [0, 1, 2, 3, 3, 5.5, 6.5],
    );
  });

  it('also catches rallies typed in one go', () => {
    assert.strictEqual(buildVideoEventIndex(buildMatch(0)).rallyTimingMode, 'realistic');
  });

  it('leaves the choice to the user when one was made', () => {
    assert.strictEqual(buildVideoEventIndex(buildMatch(40), { rallyTimingMode: 'recorded' }).rallyTimingMode, 'recorded');
  });

  it('keeps ungrouped touches before the next placed touch', () => {
    seq = 0;
    const start = 10 * 3600;
    const events: MatchEvent[] = [
      touchEvt(1, 'serve', start),
      touchEvt(1, 'receive', start + 1),
      touchEvt(1, 'set', start + 2),
      touchEvt(1, 'attack', start + 3),
      touchEvt(1, 'freeball', start + 4),
      touchEvt(1, 'freeball', start + 5),
      touchEvt(1, 'set', start + 6),
      touchEvt(1, 'attack', start + 5), // +2 s on the first attack
    ];
    const index = buildVideoEventIndex(events, { rallyTimingMode: 'realistic' });
    const clocks = index.entries.map((entry) => (entry.eventClockSeconds as number) - start);
    assert.deepStrictEqual(clocks, [0, 1, 2, 3, 4, 4, 4, 5]);
  });

  it('keeps a sync point on its action when the timing mode moves that action', () => {
    const events = buildMatch(40);
    const recorded = buildVideoEventIndex(events, { rallyTimingMode: 'recorded' });
    const attack = recorded.entries[3];
    const anchor: VideoSyncPoint = {
      id: 'a', touchId: attack.touchId, eventClockSeconds: attack.eventClockSeconds as number, videoSeconds: 500, createdAt: 1,
    };
    const realistic = buildVideoEventIndex(events, { rallyTimingMode: 'realistic' });
    const moved = realistic.entries[3];
    assert.notStrictEqual(moved.eventClockSeconds, attack.eventClockSeconds);
    const resolved = resolveSyncPointClocks([anchor], buildTouchClockMap(realistic));
    assert.strictEqual(computeVideoSeconds(moved.eventClockSeconds, resolved, 'time-of-day'), 500);
    // The serve of that rally is three seconds before its first attack.
    assert.strictEqual(computeVideoSeconds(realistic.entries[0].eventClockSeconds, resolved, 'time-of-day'), 497);
    // Same result for exports and links built outside the tab.
    const resolve = createTouchVideoSecondsResolver(events, { syncPoints: [anchor], rallyTimingMode: 'realistic' });
    assert.strictEqual(resolve(moved.touch), 500);
  });

  it('finds the match and the video second of a touch among several matches', () => {
    const events = buildMatch(40);
    const index = buildVideoEventIndex(events, { rallyTimingMode: 'recorded' });
    const attack = index.entries[3];
    const anchor: VideoSyncPoint = {
      id: 'a', touchId: attack.touchId, eventClockSeconds: attack.eventClockSeconds as number, videoSeconds: 500, createdAt: 1,
    };
    const withVideo = {
      metadata: { id: 'with-video' },
      events,
      videoAnalysis: { source: { kind: 'file', path: 'x.mp4' }, syncPoints: [anchor], rallyTimingMode: 'recorded' },
    } as unknown as Parameters<typeof createProjectsTouchVideoLocator>[0][number];
    const withoutVideo = { metadata: { id: 'no-video' }, events: [] } as Parameters<typeof createProjectsTouchVideoLocator>[0][number];
    const locate = createProjectsTouchVideoLocator([withoutVideo, withVideo]);
    assert.deepStrictEqual(locate(attack.touch), { projectId: 'with-video', seconds: 500 });
    assert.strictEqual(locate({ ...attack.touch, id: 'unknown' }), null);
  });
});

describe('sync points on a match not scouted in real time', () => {
  const touch = (id: string, rallyNumber: number, skill: 'serve' | 'receive' | 'set' | 'attack', seq: number, time: string): MatchEvent => ({
    id: `e-${id}`,
    type: 'touch_recorded',
    createdAt: seq,
    touch: { id, setNumber: 1, rallyNumber, sequenceNumber: seq, teamSide: 'home', playerId: 'p', skill, evaluation: '+', recordedAtTime: time, createdAt: seq },
  });
  // Six rallies typed with a minute between touches: far too slow to be live.
  const events: MatchEvent[] = [];
  for (let rally = 1; rally <= 6; rally += 1) {
    const hour = 10 + rally;
    events.push(
      touch(`s${rally}`, rally, 'serve', rally * 10, `${hour}.00.00`),
      touch(`r${rally}`, rally, 'receive', rally * 10 + 1, `${hour}.01.00`),
      touch(`e${rally}`, rally, 'set', rally * 10 + 2, `${hour}.02.00`),
      touch(`a${rally}`, rally, 'attack', rally * 10 + 3, `${hour}.03.00`),
      { id: `pt-${rally}`, type: 'point_awarded', setNumber: 1, rallyNumber: rally, createdAt: rally * 10 + 4, teamSide: 'home' },
    );
  }
  const index = buildVideoEventIndex(events);
  const tap = (touchId: string, hour: number, videoSeconds: number, until?: number): VideoSyncPoint => ({
    id: touchId, touchId, eventClockSeconds: hour * 3600, videoSeconds, scope: 'anchor', createdAt: hour,
    ...(until !== undefined ? { untilEventClockSeconds: until } : {}),
  });

  it('treats older rally-bounded taps as "from here on"', () => {
    assert.strictEqual(index.clockFollowsPlay, false);
    const stored = [tap('s1', 11, 100), tap('s2', 12, 140, 13 * 3600)];
    // As stored, the untapped rally 3 falls back to the first tap.
    assert.strictEqual(computeVideoSeconds(13 * 3600, stored, 'time-of-day'), 100 + 2 * 3600);
    const effective = resolveIndexSyncPoints(stored, index);
    assert.strictEqual(effective.every((point) => point.untilEventClockSeconds === undefined), true);
    assert.strictEqual(computeVideoSeconds(13 * 3600, effective, 'time-of-day'), 140 + 3600);
    assert.strictEqual(stored[1].untilEventClockSeconds, 13 * 3600, 'stored points are left untouched');
  });

  it('marks the actions of rallies without a sync point as approximate', () => {
    const isApproximate = createApproximateTimeCheck(index, [tap('s1', 11, 100), { ...tap('a3', 13, 300), scope: 'single' }]);
    const byId = (id: string) => index.entries.find((entry) => entry.touchId === id)!;
    assert.strictEqual(isApproximate(byId('a1')), false, 'rally with a tap');
    assert.strictEqual(isApproximate(byId('s2')), true, 'rally without a tap');
    assert.strictEqual(isApproximate(byId('a3')), false, 'action with its own correction');
    assert.strictEqual(isApproximate(byId('s3')), true, 'a correction covers its action only');
    assert.strictEqual(createApproximateTimeCheck(index, [])(byId('s2')), false, 'nothing synchronized yet');
  });
});

describe('cycleSyncPointScope', () => {
  const anchor: VideoSyncPoint = { id: 'p', touchId: 't', eventClockSeconds: 100, videoSeconds: 50, scope: 'anchor', createdAt: 1 };

  it('goes from here on -> this action -> this rally -> from here on', () => {
    const single = cycleSyncPointScope(anchor, 130);
    assert.strictEqual(single.scope, 'single');
    const rally = cycleSyncPointScope(single, 130);
    assert.deepStrictEqual([rally.scope, rally.untilEventClockSeconds], ['anchor', 130]);
    const back = cycleSyncPointScope(rally, 130);
    assert.deepStrictEqual([back.scope, back.untilEventClockSeconds], ['anchor', undefined]);
  });

  it('skips the rally scope where it is not available', () => {
    const back = cycleSyncPointScope(cycleSyncPointScope(anchor, null), null);
    assert.deepStrictEqual([back.scope, 'untilEventClockSeconds' in back], ['anchor', false]);
  });
});

describe('shiftVideoSync with rally-scoped taps', () => {
  it('keeps every tap, shifted, when it adds the anchor for the untapped actions', () => {
    const tap: VideoSyncPoint = {
      id: 'tap', touchId: 'serve-1', eventClockSeconds: 100, untilEventClockSeconds: 130, videoSeconds: 60, scope: 'anchor', createdAt: 5,
    };
    const shifted = shiftVideoSync([tap], 4, 'video', { touchId: 'serve-1', eventClockSeconds: 100 }, 9) ?? [];
    assert.strictEqual(shifted.length, 2);
    // Inside the tapped rally: the tap, moved by 4 s. Outside: DVW time + 4 s.
    assert.strictEqual(computeVideoSeconds(100, shifted, 'video'), 64);
    assert.strictEqual(computeVideoSeconds(110, shifted, 'video'), 74);
    assert.strictEqual(computeVideoSeconds(130, shifted, 'video'), 134);
  });
});
