import type { RefertoMatch } from './parser-api';

/** The same scoresheet seen from the other team: "own" becomes the opponent and the other way round. */
export function swapTeams(match: RefertoMatch): RefertoMatch;
