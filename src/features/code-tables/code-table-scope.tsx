// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { TeamSide } from '@src/domain/common/enums';
import type { ArchivedTeam } from '@src/domain/team/types';
import {
  resolveCodeOptionsForMatches,
  type CodeOptions,
  type CodeTableMatch,
  type CodeTableScope,
} from '@src/domain/code-tables';
import { teamRepository } from '@src/infrastructure/repositories';
import { subscribeDataChanges } from '@src/features/sync/cloud/local-change-bus';

/**
 * Which matches (and which side of each) the code filters of a page look at, so the filters can
 * name the codes with the tables of those teams. A page without a provider still works: its
 * filters show the codes of the data, by their code only.
 */
interface CodeTableScopeValue {
  /** The codes the team tables of the scope offer (no data codes: each filter adds its own). */
  options: CodeOptions;
}

const CodeTableScopeContext = createContext<CodeTableScopeValue | null>(null);

/** The archived teams, read again when the data changes (an edited table, cloud sync, a backup). */
export function useArchivedTeams(): ArchivedTeam[] | null {
  const [teams, setTeams] = useState<ArchivedTeam[] | null>(null);
  useEffect(() => {
    let active = true;
    const load = () => {
      void teamRepository.list()
        .then((list) => { if (active) setTeams(list); })
        .catch((error) => { console.warn('Could not read the teams for the code tables', error); });
    };
    load();
    const stop = subscribeDataChanges(load);
    return () => {
      active = false;
      stop();
    };
  }, []);
  return teams;
}

export interface CodeTableScopeMatch {
  match: CodeTableMatch;
  /** The side the filters look at; both when not given. */
  side?: TeamSide | null;
}

export function CodeTableScopeProvider({ matches, children }: { matches: readonly CodeTableScopeMatch[]; children: ReactNode }) {
  const teams = useArchivedTeams();
  const value = useMemo<CodeTableScopeValue>(() => {
    const scopes: CodeTableScope[] = matches.flatMap(({ match, side }) => (
      side ? [{ match, side }] : (['home', 'away'] as const).map((each) => ({ match, side: each }))
    ));
    return { options: resolveCodeOptionsForMatches(scopes, teams ?? []) };
  }, [matches, teams]);
  return <CodeTableScopeContext.Provider value={value}>{children}</CodeTableScopeContext.Provider>;
}

/** The code options of the enclosing scope, or null outside a provider. */
export function useCodeTableOptions(): CodeOptions | null {
  return useContext(CodeTableScopeContext)?.options ?? null;
}
