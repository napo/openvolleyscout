// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useState } from 'react';
import type { ArchivedPlayer } from '@src/domain/team/types';
import type { OpponentReportTeamRef } from '@src/domain/opponent-report/types';
import { teamRepository } from '@src/infrastructure/repositories';
import { subscribeDataChanges } from '@src/features/sync/cloud/local-change-bus';
import { teamListRoles, type TeamListRoles } from '../model/athlete-roles';

/** The athletes of a team as the team list has them now: by archived team, else by the team's name. */
export function useTeamList(team: OpponentReportTeamRef | undefined): ArchivedPlayer[] | null {
  const [roster, setRoster] = useState<ArchivedPlayer[] | null>(null);
  const teamId = team?.archivedTeamId ?? '';
  const teamName = team?.name ?? '';
  useEffect(() => {
    if (!teamId && !teamName) {
      setRoster(null);
      return undefined;
    }
    let active = true;
    const load = () => {
      void (teamId ? teamRepository.getById(teamId) : teamRepository.getByName(teamName))
        .then((record) => { if (active) setRoster(record?.roster.players ?? null); })
        .catch((error) => { console.warn('Could not read the roster of the report team', error); });
    };
    load();
    // A roster edited, received by cloud sync or restored from a backup.
    const stop = subscribeDataChanges(load);
    return () => {
      active = false;
      stop();
    };
  }, [teamId, teamName]);
  return roster;
}

/** The roles of the team list, by report player key; the same map until the list changes. */
export function useTeamListRoles(team: OpponentReportTeamRef | undefined): TeamListRoles {
  const players = useTeamList(team);
  return useMemo(() => teamListRoles(players), [players]);
}
