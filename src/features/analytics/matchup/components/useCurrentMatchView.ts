// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useState } from 'react';
import { yieldToUi } from '@src/components/LoadingProgressBanner';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchProject } from '@src/domain/match/types';
import { useDefenseSystemStore, useReceptionSystemStore } from '@src/features/systems/model';
import { useTranslation } from '@src/i18n';
import { cachedCurrentMatchView, peekCurrentMatchView, type CurrentMatchView } from '../model/current-match-view';
import { currentMatchCacheKey, type CurrentMatchInput } from '../model/match-history';
import { matchupSchemesForTeam } from '../model/scheme-provider';

export interface CurrentMatchViewState {
  /** The view of the completed sets of the match; null until it is built, or when it failed. */
  view: CurrentMatchView | null;
  computing: boolean;
  failed: boolean;
}

interface Built {
  key: string;
  view: CurrentMatchView | null;
  failed: boolean;
}

/**
 * The view of the current match (completed sets only) for the team on `side`, built by the module
 * only when `enabled` is true and after the screen is painted. A view already built for the same
 * match, side and systems is read from the module's cache at once.
 */
export function useCurrentMatchView(project: MatchProject, side: TeamSide, enabled = true): CurrentMatchViewState {
  const { locale } = useTranslation();
  const receptionBlocks = useReceptionSystemStore((state) => state.receptionSystemBlocks);
  const defenseBlocks = useDefenseSystemStore((state) => state.defenseSystemBlocks);

  const input = useMemo<CurrentMatchInput>(() => {
    const schemesOf = (teamSide: TeamSide) => matchupSchemesForTeam({
      receptionBlocks,
      defenseBlocks,
      archivedTeamId: (teamSide === 'home' ? project.homeSelection : project.awaySelection)?.archivedTeamId,
    });
    return { project, side, schemes: { A: schemesOf(side), B: schemesOf(side === 'home' ? 'away' : 'home') }, locale };
  }, [project, side, receptionBlocks, defenseBlocks, locale]);

  const key = useMemo(() => (enabled ? currentMatchCacheKey(input) : ''), [enabled, input]);
  const known = useMemo(() => (enabled ? peekCurrentMatchView(input) : null), [enabled, input]);
  const [built, setBuilt] = useState<Built | null>(null);

  useEffect(() => {
    if (!enabled || known) return;
    let cancelled = false;
    void yieldToUi().then(() => {
      if (cancelled) return;
      try {
        setBuilt({ key, view: cachedCurrentMatchView(input), failed: false });
      } catch (error) {
        console.error('Matchup of the current match failed', error);
        setBuilt({ key, view: null, failed: true });
      }
    });
    return () => { cancelled = true; };
    // The key says everything that matters of the input.
  }, [enabled, key, known]);

  if (!enabled) return { view: null, computing: false, failed: false };
  if (known) return { view: known, computing: false, failed: false };
  const ready = built && built.key === key ? built : null;
  return { view: ready?.view ?? null, computing: !ready, failed: Boolean(ready?.failed) };
}
