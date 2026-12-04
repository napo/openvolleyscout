import type { MatchMetadata, MatchRosterPlayer, MatchTeamSelection } from '@src/domain/match/types';
import type { MatchVideoAnalysis, PointNote, VideoPlaylistArchiveEntry, VideoSyncPoint } from '@src/domain/video/types';
import type { OvsMetaJson } from '../ovs-bundle/types';
import { deepEqual } from './deep-equal';
import { mergeIdKeyedArray } from './id-keyed-array-merge';
import { recordIdKeyedConflicts, type PathConflict } from './path-conflict';

/** @deprecated use `PathConflict` - kept as an alias so existing imports don't need to change. */
export type MetaConflict = PathConflict;

export interface MetaMergeResult {
  merged: OvsMetaJson;
  conflicts: MetaConflict[];
}

function mergeScalar<T>(path: string, base: T, local: T, remote: T, conflicts: MetaConflict[]): T {
  if (deepEqual(local, remote) || deepEqual(remote, base)) {
    return local;
  }
  if (deepEqual(local, base)) {
    return remote;
  }
  conflicts.push({ path, base, local, remote });
  return local;
}

/** Merges every field of `MatchMetadata` independently, so e.g. a local venue
 * edit and an unrelated remote competition edit don't collide into a single
 * whole-object conflict that discards one side's non-overlapping change. */
function mergeMetadata(
  base: MatchMetadata,
  local: MatchMetadata,
  remote: MatchMetadata,
  conflicts: MetaConflict[],
): MatchMetadata {
  const keys = new Set([
    ...Object.keys(base),
    ...Object.keys(local),
    ...Object.keys(remote),
  ]) as Set<keyof MatchMetadata>;

  const merged = {} as MatchMetadata;
  for (const key of keys) {
    merged[key] = mergeScalar(`metadata.${key}`, base[key], local[key], remote[key], conflicts) as never;
  }
  return merged;
}

function mergeRoster(
  path: string,
  base: MatchRosterPlayer[],
  local: MatchRosterPlayer[],
  remote: MatchRosterPlayer[],
  conflicts: MetaConflict[],
): MatchRosterPlayer[] {
  const { merged, conflicts: rosterConflicts } = mergeIdKeyedArray(base, local, remote, (player) => player.id);
  recordIdKeyedConflicts(path, rosterConflicts, conflicts);
  return merged;
}

function mergeTeamSelection(
  path: string,
  base: MatchTeamSelection,
  local: MatchTeamSelection,
  remote: MatchTeamSelection,
  conflicts: MetaConflict[],
): MatchTeamSelection {
  const { roster: baseRoster, ...baseRest } = base;
  const { roster: localRoster, ...localRest } = local;
  const { roster: remoteRoster, ...remoteRest } = remote;

  return {
    ...mergeScalar(path, baseRest, localRest, remoteRest, conflicts),
    roster: mergeRoster(`${path}.roster`, baseRoster, localRoster, remoteRoster, conflicts),
  };
}

function mergeStringArray(
  path: string,
  base: string[] | undefined,
  local: string[] | undefined,
  remote: string[] | undefined,
  conflicts: MetaConflict[],
): string[] | undefined {
  const { merged, conflicts: idConflicts } = mergeIdKeyedArray(base ?? [], local ?? [], remote ?? [], (id) => id);
  recordIdKeyedConflicts(path, idConflicts, conflicts);
  return merged.length > 0 ? merged : undefined;
}

export function mergeMetaJson(base: OvsMetaJson, local: OvsMetaJson, remote: OvsMetaJson): MetaMergeResult {
  const conflicts: MetaConflict[] = [];

  const homeSelection = mergeTeamSelection(
    'homeSelection',
    base.homeSelection,
    local.homeSelection,
    remote.homeSelection,
    conflicts,
  );
  const awaySelection = mergeTeamSelection(
    'awaySelection',
    base.awaySelection,
    local.awaySelection,
    remote.awaySelection,
    conflicts,
  );

  const videoSyncPoints = mergeIdKeyedArray<VideoSyncPoint>(
    base.videoAnalysis?.syncPoints ?? [],
    local.videoAnalysis?.syncPoints ?? [],
    remote.videoAnalysis?.syncPoints ?? [],
    (point) => point.id,
  );
  recordIdKeyedConflicts('videoAnalysis.syncPoints', videoSyncPoints.conflicts, conflicts);

  const starredTouchIds = mergeStringArray(
    'videoAnalysis.starredTouchIds',
    base.videoAnalysis?.starredTouchIds,
    local.videoAnalysis?.starredTouchIds,
    remote.videoAnalysis?.starredTouchIds,
    conflicts,
  ) ?? [];

  const sharedPlaylistArchive = mergeIdKeyedArray<VideoPlaylistArchiveEntry>(
    base.videoAnalysis?.sharedPlaylistArchive ?? [],
    local.videoAnalysis?.sharedPlaylistArchive ?? [],
    remote.videoAnalysis?.sharedPlaylistArchive ?? [],
    (entry) => entry.id,
  );
  recordIdKeyedConflicts('videoAnalysis.sharedPlaylistArchive', sharedPlaylistArchive.conflicts, conflicts);

  const notesMerge = mergeIdKeyedArray<PointNote>(
    base.videoAnalysis?.notes ?? [],
    local.videoAnalysis?.notes ?? [],
    remote.videoAnalysis?.notes ?? [],
    (note) => note.id,
  );
  recordIdKeyedConflicts('videoAnalysis.notes', notesMerge.conflicts, conflicts);

  // syncPoints, starredTouchIds, sharedPlaylistArchive and notes get their own id-keyed array merges above;
  // lastPlaybackPositionSeconds/lastPlaybackAtIso are pure "where was I watching"
  // bookkeeping that the live video panel rewrites every ~5s - none of these belong
  // in the scalar comparison below, since e.g. two devices with the panel open at
  // different times/positions would otherwise make local/remote/base disagree on
  // almost every sync and produce a spurious conflict over a resume-position hint,
  // not an actual data divergence.
  function omitVolatileFields(
    video: MatchVideoAnalysis | undefined,
  ): Omit<MatchVideoAnalysis, 'syncPoints' | 'starredTouchIds' | 'sharedPlaylistArchive' | 'notes' | 'lastPlaybackPositionSeconds' | 'lastPlaybackAtIso'> | undefined {
    if (!video) {
      return undefined;
    }
    const {
      syncPoints: _syncPoints,
      starredTouchIds: _starredTouchIds,
      sharedPlaylistArchive: _sharedPlaylistArchive,
      notes: _notes,
      lastPlaybackPositionSeconds: _lastPlaybackPositionSeconds,
      lastPlaybackAtIso: _lastPlaybackAtIso,
      ...rest
    } = video;
    return rest;
  }

  /** Last-write-wins on the ISO timestamp - not conflict-checked, since it's a
   * convenience hint, not domain data worth blocking a merge over. */
  function pickNewerPlaybackPosition(
    localVideo: MatchVideoAnalysis | undefined,
    remoteVideo: MatchVideoAnalysis | undefined,
  ): Pick<MatchVideoAnalysis, 'lastPlaybackPositionSeconds' | 'lastPlaybackAtIso'> {
    const localIso = localVideo?.lastPlaybackAtIso;
    const remoteIso = remoteVideo?.lastPlaybackAtIso;
    if (!localIso) {
      return { lastPlaybackPositionSeconds: remoteVideo?.lastPlaybackPositionSeconds, lastPlaybackAtIso: remoteIso };
    }
    if (!remoteIso || localIso >= remoteIso) {
      return { lastPlaybackPositionSeconds: localVideo?.lastPlaybackPositionSeconds, lastPlaybackAtIso: localIso };
    }
    return { lastPlaybackPositionSeconds: remoteVideo?.lastPlaybackPositionSeconds, lastPlaybackAtIso: remoteIso };
  }

  const videoAnalysisRest = mergeScalar(
    'videoAnalysis',
    omitVolatileFields(base.videoAnalysis),
    omitVolatileFields(local.videoAnalysis),
    omitVolatileFields(remote.videoAnalysis),
    conflicts,
  )
    // The scalar merge only looks at the non-syncPoints/non-playback-position
    // fields, so it can resolve to "no container" (e.g. one side deleted
    // videoAnalysis) even when the array-merges above legitimately kept sync
    // points or stars the other side added - recover the container's other
    // fields from whichever side still has them rather than silently
    // dropping those points/stars.
    ?? (videoSyncPoints.merged.length > 0 || starredTouchIds.length > 0
      || sharedPlaylistArchive.merged.length > 0
      || notesMerge.merged.length > 0
      ? omitVolatileFields(local.videoAnalysis) ?? omitVolatileFields(remote.videoAnalysis) ?? omitVolatileFields(base.videoAnalysis)
      : undefined);
  const newerPlaybackPosition = pickNewerPlaybackPosition(local.videoAnalysis, remote.videoAnalysis);

  const merged: OvsMetaJson = {
    metadata: mergeMetadata(base.metadata, local.metadata, remote.metadata, conflicts),
    homeSelection,
    awaySelection,
    phase: mergeScalar('phase', base.phase, local.phase, remote.phase, conflicts),
    scoutingConfig: mergeScalar('scoutingConfig', base.scoutingConfig, local.scoutingConfig, remote.scoutingConfig, conflicts),
    linkedSystemIds: mergeStringArray(
      'linkedSystemIds',
      base.linkedSystemIds,
      local.linkedSystemIds,
      remote.linkedSystemIds,
      conflicts,
    ),
    linkedAttackCombinationIds: mergeStringArray(
      'linkedAttackCombinationIds',
      base.linkedAttackCombinationIds,
      local.linkedAttackCombinationIds,
      remote.linkedAttackCombinationIds,
      conflicts,
    ),
    linkedSetterCallIds: mergeStringArray(
      'linkedSetterCallIds',
      base.linkedSetterCallIds,
      local.linkedSetterCallIds,
      remote.linkedSetterCallIds,
      conflicts,
    ),
    dataVolleyCodeTables: mergeScalar(
      'dataVolleyCodeTables',
      base.dataVolleyCodeTables,
      local.dataVolleyCodeTables,
      remote.dataVolleyCodeTables,
      conflicts,
    ),
    videoAnalysis: videoAnalysisRest
      ? {
          ...videoAnalysisRest,
          syncPoints: videoSyncPoints.merged,
          starredTouchIds,
          ...(notesMerge.merged.length > 0 ? { notes: notesMerge.merged } : {}),
          ...(sharedPlaylistArchive.merged.length > 0 ? { sharedPlaylistArchive: sharedPlaylistArchive.merged } : {}),
          ...newerPlaybackPosition,
        }
      : undefined,
    referto: mergeScalar('referto', base.referto, local.referto, remote.referto, conflicts),
    createdAt: base.createdAt,
    updatedAt: Date.now(),
  };

  return { merged, conflicts };
}
