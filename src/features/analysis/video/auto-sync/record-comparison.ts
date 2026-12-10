// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MatchProject } from '@src/domain/match/types';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';

/**
 * What the search for the actions of a video can be checked against: the points of the match, taken from
 * the scoresheet when the match has one, otherwise from the rallies already recorded (a DataVolley file or
 * a scouted match). Every point ends one rally, so the video holds at least that many actions.
 */
export interface RecordedPlay {
  points: number;
  source: 'referto' | 'record';
  /** Length of the match written on the scoresheet (sum of the sets), when it is there. */
  matchMinutes: number | null;
}

export function recordedPlayOf(project: Pick<MatchProject, 'referto' | 'events'> | null | undefined): RecordedPlay | null {
  if (!project) return null;
  const data = project.referto?.data as RefertoMatch | undefined;
  return recordedPlayFromReferto(data) ?? recordedPlayFromEvents(project.events);
}

export function recordedPlayFromReferto(data: RefertoMatch | null | undefined): RecordedPlay | null {
  if (!data || !Array.isArray(data.sets) || data.sets.length === 0) return null;
  const points = data.sets.reduce((total, set) => total + (Number(set.scoreOwn) || 0) + (Number(set.scoreOther) || 0), 0);
  if (points <= 0) return null;
  const minutes = data.sets.map((set) => Number(set.durationMinutes)).filter((value) => Number.isFinite(value) && value > 0);
  return { points, source: 'referto', matchMinutes: minutes.length === data.sets.length ? minutes.reduce((a, b) => a + b, 0) : null };
}

function recordedPlayFromEvents(events: MatchProject['events'] | undefined): RecordedPlay | null {
  const points = (events ?? []).filter((event) => event.type === 'point_awarded').length;
  return points > 0 ? { points, source: 'record', matchMinutes: null } : null;
}

export type ActionsVerdict = 'enough' | 'fewer-short-video' | 'fewer';

/**
 * The count found must be the same or higher; lower is only explained by a video shorter than the match
 * (checked when both lengths are known).
 */
export function compareActionsWithRecord(found: number, play: RecordedPlay, videoSeconds?: number | null): ActionsVerdict {
  if (found >= play.points) return 'enough';
  const short = play.matchMinutes !== null && typeof videoSeconds === 'number' && videoSeconds > 0
    && videoSeconds / 60 < play.matchMinutes;
  return short ? 'fewer-short-video' : 'fewer';
}
