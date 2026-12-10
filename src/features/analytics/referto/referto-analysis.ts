import type { TeamSide } from '@src/domain/common/enums';
import type { MatchProject } from '@src/domain/match/types';
import { analyze } from '@src/vendor/referto/analysis.js';
import type { RefertoAnalysis } from '@src/vendor/referto/analysis.js';
import { swapTeams } from '@src/vendor/referto/match-teams.js';
import type { RefertoMatch } from '@src/vendor/referto/parser-api';

/**
 * "Analisi referto gara": the scoresheet of a match analyzed with the engine of Referto Volley
 * (https://github.com/napo/analisirefertogara, copied into src/vendor/referto), with what OVS already
 * knows from the scouting: which team of the match is which team of the scoresheet, and who the
 * setters are. Nothing here asks the user anything.
 */
export type RefertoIssueCode = 'team-not-recognized' | 'jersey-not-in-roster' | 'setter-unknown';

export interface RefertoIssue {
  code: RefertoIssueCode;
  message: string;
}

export interface RefertoForTeam {
  /** The scoresheet seen from the requested team, setters marked from the scouting. */
  referto: RefertoMatch;
  issues: RefertoIssue[];
}

const squash = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

const jerseys = (entries: ReadonlyArray<{ number: number | string }>): Set<number> => new Set(
  entries.map((entry) => Number(entry.number)).filter((number) => Number.isInteger(number) && number > 0),
);

/** Which team of the match (home or away) is the "own" team of the scoresheet; null when it cannot be told. */
export function refertoOwnSide(project: MatchProject): TeamSide | null {
  const referto = project.referto?.data as RefertoMatch | undefined;
  if (!referto) return null;
  const ownNumbers = jerseys(referto.roster);
  const otherNumbers = jerseys(referto.opponentRoster ?? []);
  // How much a side looks like the own team rather than the other one. A team entered by name only
  // (empty roster, a team not scouted by player) scores 0, so it never looks like the team whose
  // numbers happen to appear in the other roster.
  const overlap = (side: TeamSide): number => {
    const roster = project[side === 'home' ? 'homeSelection' : 'awaySelection'].roster;
    return roster.filter((player) => ownNumbers.has(player.jerseyNumber)).length
      - roster.filter((player) => otherNumbers.has(player.jerseyNumber)).length;
  };
  const home = overlap('home');
  const away = overlap('away');
  if (home !== away) return home > away ? 'home' : 'away';
  const byName = (['home', 'away'] as const).filter((side) => {
    const name = squash(project[side === 'home' ? 'homeSelection' : 'awaySelection'].teamName);
    const own = squash(referto.team);
    return name.length >= 3 && (name.startsWith(own) || own.startsWith(name));
  });
  return byName.length === 1 ? byName[0] : null;
}

/** Jersey numbers of the players who were setter of `side` at any time of the match. */
export function setterJerseys(project: MatchProject, side: TeamSide): Set<number> {
  const selection = project[side === 'home' ? 'homeSelection' : 'awaySelection'];
  const jerseyOf = new Map(selection.roster.map((player) => [player.id, player.jerseyNumber]));
  const ids = new Set<string>();
  for (const event of project.events) {
    if (event.type === 'set_started') {
      const lineup = side === 'home' ? event.homeLineup : event.awayLineup;
      if (lineup.setterPlayerId) ids.add(lineup.setterPlayerId);
    } else if (event.type === 'setter_assigned' && event.teamSide === side) {
      ids.add(event.setterPlayerId);
    }
  }
  return new Set([...ids].map((id) => jerseyOf.get(id)).filter((number): number is number => number !== undefined));
}

/** The scoresheet of a match from the point of view of `side`, or null when the match has none. */
export function refertoForTeam(project: MatchProject, side: TeamSide): RefertoForTeam | null {
  const stored = project.referto?.data as RefertoMatch | undefined;
  if (!stored) return null;
  const issues: RefertoIssue[] = [];
  const ownSide = refertoOwnSide(project);
  if (!ownSide) {
    issues.push({ code: 'team-not-recognized', message: 'The teams of the scoresheet could not be matched to the teams of the match (jersey numbers and names do not agree).' });
    return { referto: stored, issues };
  }
  const oriented = ownSide === side ? stored : swapTeams(stored);

  const selection = project[side === 'home' ? 'homeSelection' : 'awaySelection'];
  const known = jerseys(selection.roster.map((player) => ({ number: player.jerseyNumber })));
  const missing = oriented.roster.map((entry) => Number(entry.number)).filter((number) => !known.has(number));
  if (missing.length > 0) {
    issues.push({ code: 'jersey-not-in-roster', message: `Jersey numbers of the scoresheet that are not in the roster of the match: ${missing.join(', ')}.` });
  }

  const setters = setterJerseys(project, side);
  const otherSetters = setterJerseys(project, side === 'home' ? 'away' : 'home');
  if (setters.size === 0) {
    issues.push({ code: 'setter-unknown', message: 'The scouting does not say who the setter is: rotations cannot be told apart.' });
  }
  const referto: RefertoMatch = {
    ...oriented,
    roster: oriented.roster.map((entry) => ({ ...entry, isSetter: setters.has(Number(entry.number)), setterRole: '' })),
    // The other team's setters too (the scouting of a match says them), for the rotations against each other.
    opponentRoster: oriented.opponentRoster.map((entry) => ({ ...entry, isSetter: otherSetters.has(Number(entry.number)), setterRole: '' })),
  };
  return { referto, issues };
}

export interface RefertoRotationSummary {
  analysis: RefertoAnalysis;
  /** Matches that were analyzed, and those left out (no scoresheet, or teams not recognized). */
  usedMatches: number;
  totalMatches: number;
  issues: Array<RefertoIssue & { matchId: string }>;
}

/** Per-rotation break point / side-out table of `teamOf(project)` over every match that has a scoresheet. */
export function analyzeRefertoRotations(
  projects: readonly MatchProject[],
  sideOf: (project: MatchProject) => TeamSide | null,
): RefertoRotationSummary | null {
  const used: RefertoMatch[] = [];
  const issues: RefertoRotationSummary['issues'] = [];
  for (const project of projects) {
    const side = sideOf(project);
    if (!side) continue;
    const found = refertoForTeam(project, side);
    if (!found) continue;
    issues.push(...found.issues.map((issue) => ({ ...issue, matchId: project.metadata.id })));
    if (!found.issues.some((issue) => issue.code === 'team-not-recognized')) used.push(found.referto);
  }
  if (used.length === 0) return null;
  return { analysis: analyze(used), usedMatches: used.length, totalMatches: projects.length, issues };
}
