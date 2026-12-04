// SPDX-License-Identifier: AGPL-3.0-or-later
import type { RefertoMatch } from '@src/vendor/referto/parser-api';
import type { RosterImportPayload, RosterImportPlayer } from './types';

const LIBERO_SUFFIX = /\s*-\s*L[12]?\s*$/i;

function toPlayers(roster: RefertoMatch['roster']): RosterImportPlayer[] {
  return roster.map((entry) => {
    const isLibero = LIBERO_SUFFIX.test(entry.name);
    const lastName = entry.name.replace(LIBERO_SUFFIX, '').trim();
    return { jerseyNumber: entry.number, firstName: '', lastName, isLibero, ...(isLibero ? { role: 'libero' } : {}) };
  });
}

/** The two teams of a FIPAV scoresheet as rosters (numbers, names, liberos). The captain is not read. */
export function refertoToRosterPayload(data: RefertoMatch): RosterImportPayload {
  return {
    teams: [
      { teamName: String(data.team), players: toPlayers(data.roster) },
      { teamName: String(data.opponent), players: toPlayers(data.opponentRoster) },
    ].filter((team) => team.teamName && team.players.length > 0),
    diagnostics: [],
  };
}
