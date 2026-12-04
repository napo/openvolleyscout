import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TeamSide } from '@src/domain/common/enums';
import type { MatchProject } from '@src/domain/match/types';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { buildMatchStats } from '@src/features/scouting/model/match-stats';
import type { RefertoMatch, RefertoSet } from '@src/vendor/referto/parser-api';

// There is no scoresheet of the same match as a DVW file: the scoresheet is BUILT from the DVW (service
// turns from its rallies), which is exactly the case "scouting and scoresheet agree". The differences
// of the other cases are put in on purpose.
const text = readFileSync(resolve(__dirname, '../../../../public/samples/demo-melodic-spikers-hollywood-blockers.dvw'), 'latin1');
export const { project: scouted } = mapDataVolleyMatchToOvsProject(parseDataVolleyFile(text, { sourceName: 'm.dvw' } as never), { sourceName: 'm.dvw' });

type Winners = { first: TeamSide; winners: TeamSide[] };
const stats = buildMatchStats({ homeTeam: scouted.homeTeam, awayTeam: scouted.awayTeam, eventLog: scouted.events, completedSets: scouted.scoutingSession?.completedSets });
export const setNumbers = [...new Set(stats.rallyStats.map((rally) => rally.setNumber))].sort((a, b) => a - b);
const actual = new Map<number, Winners>(setNumbers.map((number) => {
  const rallies = stats.rallyStats.filter((rally) => rally.setNumber === number).sort((a, b) => a.rallyNumber - b.rallyNumber);
  return [number, { first: rallies[0].servingTeam as TeamSide, winners: rallies.map((rally) => rally.pointWinner as TeamSide) }];
}));

/** Service-turn grids of a set as the scoresheet writes them: the team serving first starts at box I, the other at box II. */
function grids(first: TeamSide, winners: TeamSide[], own: TeamSide): Pick<RefertoSet, 'own' | 'other' | 'scoreOwn' | 'scoreOther'> {
  const teamOf = (side: TeamSide): 'own' | 'other' => (side === own ? 'own' : 'other');
  const cells: Record<'own' | 'other', Array<number | string>> = { own: Array(48).fill(''), other: Array(48).fill('') };
  const second: TeamSide = first === 'home' ? 'away' : 'home';
  cells[teamOf(second)][0] = 'X';
  const nextBox: Record<'own' | 'other', number> = { own: 0, other: 0 };
  nextBox[teamOf(first)] = 0;
  nextBox[teamOf(second)] = 1;
  const score: Record<TeamSide, number> = { home: 0, away: 0 };
  let server = first;
  let box = nextBox[teamOf(server)]++;
  cells[teamOf(server)][box] = 0; // a first server who scores nothing has a 0 in box I
  for (const winner of winners) {
    score[winner] += 1;
    if (winner !== server) {
      server = winner;
      box = nextBox[teamOf(server)]++;
    }
    cells[teamOf(winner)][box] = score[winner];
  }
  return { own: cells.own, other: cells.other, scoreOwn: score[own], scoreOther: score[own === 'home' ? 'away' : 'home'] };
}

export function buildReferto(own: TeamSide, change: (setNumber: number, winners: TeamSide[]) => TeamSide[] = (_, winners) => winners): RefertoMatch {
  const other: TeamSide = own === 'home' ? 'away' : 'home';
  const selection = (side: TeamSide) => (side === 'home' ? scouted.homeSelection : scouted.awaySelection);
  const startOf = (side: TeamSide, setNumber: number): string[] => {
    const event = scouted.events.find((candidate) => candidate.type === 'set_started' && candidate.setNumber === setNumber);
    if (event?.type !== 'set_started') return Array(6).fill('');
    const lineup = side === 'home' ? event.homeLineup : event.awayLineup;
    return lineup.slots.map((slot) => String(selection(side).roster.find((player) => player.id === slot.playerId)?.jerseyNumber ?? ''));
  };
  const sets = setNumbers.map((number): RefertoSet => {
    const { first, winners } = actual.get(number) as Winners;
    return {
      number, ...grids(first, change(number, winners), own),
      lineup: startOf(own, number), opponentLineup: startOf(other, number),
      substitutions: [], opponentSubstitutions: [], timeouts: ['', ''], opponentTimeouts: ['', ''], durationMinutes: '',
    } as unknown as RefertoSet;
  });
  return {
    championship: '', gender: '', team: selection(own).teamName, opponent: selection(other).teamName,
    date: '2026-01-01', location: '', venue: '', number: '1', notes: '', sets,
    roster: selection(own).roster.map((player) => ({ number: player.jerseyNumber, name: player.displayName ?? String(player.jerseyNumber) })),
    opponentRoster: selection(other).roster.map((player) => ({ number: player.jerseyNumber, name: player.displayName ?? String(player.jerseyNumber) })),
    importWarnings: [],
  } as unknown as RefertoMatch;
}

export const withReferto = (data: RefertoMatch): MatchProject => ({ ...scouted, referto: { version: 1, importedAt: '2026-12-03T00:00:00.000Z', data } });
