// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useRef } from 'react';
import type { OpponentReportTeamRef } from '@src/domain/opponent-report/types';
import { resolveAthletePhotoIds, type ReportPlayerIdentity } from '@src/features/branding/athlete-photos';
import { useAthletePhotos } from '@src/features/branding/use-athlete-photos';
import { useTeamList } from './use-team-list';

const EMPTY: ReadonlyMap<string, string> = new Map();

const sameMap = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>) =>
  a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

/**
 * The stored photos of the athletes of the report, by report player key, for the line-up of the Team page.
 * Players are matched to the roster of the report team (see resolveAthletePhotoIds); an athlete with no
 * photo is not in the map. The same map is returned while nothing changes, so plans built from it are kept.
 */
export function useReportAthletePhotos(players: readonly ReportPlayerIdentity[] | undefined, team: OpponentReportTeamRef | undefined): ReadonlyMap<string, string> {
  const roster = useTeamList(team);
  const ids = useMemo(() => resolveAthletePhotoIds(players ?? [], roster), [players, roster]);
  const archivedIds = useMemo(() => [...new Set(ids.values())], [ids]);
  const byArchivedId = useAthletePhotos(archivedIds);
  const previous = useRef<ReadonlyMap<string, string>>(EMPTY);
  return useMemo(() => {
    const next = new Map<string, string>();
    for (const [key, archivedId] of ids) {
      const photo = byArchivedId.get(archivedId);
      if (photo) next.set(key, photo);
    }
    if (sameMap(next, previous.current)) return previous.current;
    previous.current = next.size ? next : EMPTY;
    return previous.current;
  }, [ids, byArchivedId]);
}
