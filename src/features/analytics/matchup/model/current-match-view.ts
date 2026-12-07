// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Everything the screens of the current match show that does not depend on a choice of the coach,
// built in one go: the dataset of the completed sets, the look back set by set and rotation by
// rotation, the matchup played in the last set with its variations, and the "avoid" requests
// proposed from the serving runs. The Matchup tab of the match statistics and the memory card of
// the team data study read the same view.
//
// It reads every event of the match: the screens ask for it only when they are opened, and
// cachedCurrentMatchView keeps the last views so that coming back to a tab costs nothing.
//
// Pure module: no React, no browser APIs.
import type { TeamSide } from '@src/domain/common/enums';
import { getMatchTeamSnapshot } from '@src/domain/match/helpers';
import type { MatchProject } from '@src/domain/match/types';
import { isUnscoutedTeam } from '@src/features/scouting/model/unscouted-team';
import { buildCurrentMatchDataset, currentMatchCacheKey, type CurrentMatchDataset, type CurrentMatchInput } from './match-history';
import { referenceIncastro, type ReferenceIncastro } from './reference-incastro';
import { perSetRetrospective, type MatchRetrospective } from './retrospective';
import { proposeAvoidFromStreaks, type StreakAvoidProposal } from './serving-streaks';
import type { TeamId } from './types';

export interface CurrentMatchView {
  /** The memo key the view was built for (currentMatchCacheKey). */
  key: string;
  current: CurrentMatchDataset;
  /** Set by set and rotation by rotation, with the serving runs. */
  retrospective: MatchRetrospective;
  /** The matchup of the last completed set and what each other start would change. */
  reference: ReferenceIncastro;
  /** Requests proposed from the serving runs suffered, merged with those of the profiles. */
  proposals: StreakAvoidProposal[];
  /** The teams with no rally in the completed sets (a team entered by name only): no matchup can be computed with one of them. */
  teamsWithoutData: TeamId[];
}

/**
 * The side of the user's team when nothing else says it: the team that is scouted athlete by
 * athlete when the other one is entered by name only, else the home team.
 */
export function defaultOwnSide(project: MatchProject): TeamSide {
  const unscouted = (side: TeamSide): boolean => isUnscoutedTeam(getMatchTeamSnapshot(project, side));
  return unscouted('home') && !unscouted('away') ? 'away' : 'home';
}

export function buildCurrentMatchView(input: CurrentMatchInput): CurrentMatchView {
  const current = buildCurrentMatchDataset(input);
  const { dataset, history } = current;
  const retrospective = perSetRetrospective(history, dataset);
  const reference = referenceIncastro(history, dataset);
  const proposals = proposeAvoidFromStreaks(retrospective.streaksAgainst, { A: dataset.profiles.A, B: dataset.profiles.B, params: dataset.params });
  const teamsWithoutData = (['A', 'B'] as const).filter((team) => dataset.sample[team].rallies === 0);
  return { key: currentMatchCacheKey(input), current, retrospective, reference, proposals, teamsWithoutData };
}

/** Views kept: the two sides of a match, and a second match. */
const MAX_CACHED_VIEWS = 4;
const cache = new Map<string, CurrentMatchView>();

/** The view already built for this input, if it is still kept. Cheap: it only compares the memo key. */
export function peekCurrentMatchView(input: CurrentMatchInput): CurrentMatchView | null {
  return cache.get(currentMatchCacheKey(input)) ?? null;
}

/**
 * buildCurrentMatchView, memoized on currentMatchCacheKey: the same match, side, names and systems
 * give the same view without reading the match again. Inputs with their own formulas are not
 * kept (the key cannot tell two formulas apart).
 */
export function cachedCurrentMatchView(input: CurrentMatchInput): CurrentMatchView {
  if (input.efficiency) return buildCurrentMatchView(input);
  const key = currentMatchCacheKey(input);
  const known = cache.get(key);
  if (known) {
    // The view just read becomes the newest one.
    cache.delete(key);
    cache.set(key, known);
    return known;
  }
  const view = buildCurrentMatchView(input);
  cache.set(key, view);
  while (cache.size > MAX_CACHED_VIEWS) cache.delete(cache.keys().next().value as string);
  return view;
}

/** Forgets the views kept (tests). */
export function clearCurrentMatchViewCache(): void {
  cache.clear();
}
