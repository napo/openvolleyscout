import type { TeamSide } from '@src/domain/common/enums';
import type { MatchReferto } from '@src/domain/match/referto';
import type { RefertoMatch, RefertoRally, RefertoSubstitution } from '@src/vendor/referto/parser-api';
import { setRallies } from '@src/vendor/referto/rallies.js';
import type { ParsedImportWarning } from '../diagnostics';
import type {
  DataVolleyTeamMarker,
  ParsedDataVolleyLineupSnapshot,
  ParsedDataVolleyMatch,
  ParsedDataVolleyPlayer,
  ParsedDataVolleyScoutRow,
  ParsedDataVolleySet,
} from './types';

/**
 * Scoresheet (referto) of an Italian FIPAV match as a match without touches: points, lineups,
 * substitutions and time-outs. The scoresheet does not say which skill won a point, so no touch is
 * created. The reading itself (PDF, OCR) is the parser of https://github.com/napo/analisirefertogara,
 * copied into src/vendor/referto by `npm run sync:referto`.
 */
export interface RefertoImportOptions {
  sourceName?: string;
  /** Setter (jersey number) of each team, chosen by the user: the scoresheet does not tell. */
  setters?: Partial<Record<TeamSide, number>>;
  /** The record to keep on the match, so its scoresheet analysis works. */
  referto?: MatchReferto;
}

type Marked = { side: TeamSide; marker: DataVolleyTeamMarker };
const HOME: Marked = { side: 'home', marker: '*' };
const AWAY: Marked = { side: 'away', marker: 'a' };

const toNumber = (value: unknown): number => {
  const parsed = Number(String(value ?? '').trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
};

/** "3:11" written with the team's own points first, as on the scoresheet. */
function parsePair(text: string | undefined): [number, number] | null {
  const match = String(text ?? '').match(/^\s*(\d+)\s*:\s*(\d+)\s*$/);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

/** Number of rallies already played when the score was reached: 0 before the first, -1 if it never occurs. */
function stateIndex(rallies: readonly RefertoRally[], team: 'own' | 'other', pair: [number, number]): number {
  const own = team === 'own' ? pair[0] : pair[1];
  const other = team === 'own' ? pair[1] : pair[0];
  if (own === 0 && other === 0) return 0;
  const found = rallies.findIndex((rally) => rally.own === own && rally.other === other);
  return found < 0 ? -1 : found + 1;
}

const LIBERO_SUFFIX = /\s*-\s*L[12]?\s*$/i;

function toPlayers(
  roster: RefertoMatch['roster'],
  side: TeamSide,
  teamId: string,
  startingNumbers: Map<number, Partial<Record<1 | 2 | 3 | 4 | 5, 1 | 2 | 3 | 4 | 5 | 6>>>,
): ParsedDataVolleyPlayer[] {
  return roster.map((entry) => {
    const isLibero = LIBERO_SUFFIX.test(entry.name);
    const displayName = entry.name.replace(LIBERO_SUFFIX, '').trim() || `#${entry.number}`;
    return {
      side,
      teamId,
      jerseyNumber: entry.number,
      firstName: '',
      lastName: displayName,
      displayName,
      role: isLibero ? 'libero' : 'unknown',
      isCaptain: false,
      isLibero,
      startingPositions: startingNumbers.get(entry.number) ?? {},
      rawFields: [],
      line: 0,
    };
  });
}

export function parseRefertoMatch(referto: RefertoMatch, options: RefertoImportOptions = {}): ParsedDataVolleyMatch {
  const warnings: ParsedImportWarning[] = [];
  for (const warning of referto.importWarnings ?? []) {
    if (warning.message) warnings.push({ severity: 'warning', message: String(warning.message) });
  }

  const startingBySide: Record<TeamSide, Map<number, Partial<Record<1 | 2 | 3 | 4 | 5, 1 | 2 | 3 | 4 | 5 | 6>>>> = {
    home: new Map(),
    away: new Map(),
  };
  referto.sets.forEach((set, setIndex) => {
    const setNumber = (setIndex + 1) as 1 | 2 | 3 | 4 | 5;
    if (setNumber > 5) return;
    (['home', 'away'] as const).forEach((side) => {
      (side === 'home' ? set.lineup : set.opponentLineup).forEach((value, column) => {
        const number = toNumber(value);
        if (!number) return;
        const entry = startingBySide[side].get(number) ?? {};
        entry[setNumber] = (column + 1) as 1 | 2 | 3 | 4 | 5 | 6;
        startingBySide[side].set(number, entry);
      });
    });
  });

  const sets: ParsedDataVolleySet[] = [];
  const scoutRows: ParsedDataVolleyScoutRow[] = [];
  let sequence = 0;

  referto.sets.forEach((set, setIndex) => {
    const setNumber = setIndex + 1;
    const { rallies, servesFirst, complete } = setRallies(set);
    if (!complete) {
      warnings.push({
        severity: 'warning',
        message: `Set ${setNumber}: the service turns of the scoresheet do not add up to the final score ${set.scoreOwn}-${set.scoreOther}; check the set.`,
      });
    }
    sets.push({
      setNumber,
      played: true,
      score: { home: set.scoreOwn, away: set.scoreOther },
      duration: typeof set.durationMinutes === 'number' ? set.durationMinutes : undefined,
      firstServingSide: servesFirst === 'own' ? 'home' : 'away',
      checkpoints: [null, null, null],
      rawFields: [],
      line: 0,
    });

    const lineup: ParsedDataVolleyLineupSnapshot = {
      home: set.lineup.map(toNumber),
      away: set.opponentLineup.map(toNumber),
      homeSetterNumber: options.setters?.home,
      awaySetterNumber: options.setters?.away,
    };
    const context = {
      setNumber,
      lineup,
      pointPhase: undefined,
      attackPhase: undefined,
      startCoordinate: undefined,
      midCoordinate: undefined,
      endCoordinate: undefined,
      time: undefined,
      videoFileNumber: undefined,
      videoTime: undefined,
    };
    const push = (code: string, row: object) => {
      scoutRows.push({ ...context, line: 0, scoutSequence: ++sequence, rawLine: code, rawCode: code, ...row } as ParsedDataVolleyScoutRow);
    };

    push('>LUp', { type: 'lineup' });

    // What happens before the rally that follows `state` rallies already played.
    const between = new Map<number, Array<() => void>>();
    const at = (state: number, action: () => void) => between.set(state, [...(between.get(state) ?? []), action]);
    const teams = [
      { team: 'own' as const, who: HOME, starters: set.lineup, subs: set.substitutions, timeouts: set.timeouts },
      { team: 'other' as const, who: AWAY, starters: set.opponentLineup, subs: set.opponentSubstitutions, timeouts: set.opponentTimeouts },
    ];
    for (const { team, who, starters, subs, timeouts } of teams) {
      timeouts.forEach((text) => {
        if (!text) return;
        const pair = parsePair(text);
        const state = pair ? stateIndex(rallies, team, pair) : -1;
        if (state < 0) {
          warnings.push({ severity: 'warning', message: `Set ${setNumber}: time-out at ${text} does not match any score of the set; ignored.` });
          return;
        }
        at(state, () => push(`${who.marker}T`, { type: 'timeout', teamSide: who.side, teamMarker: who.marker }));
      });
      subs.forEach((cell: RefertoSubstitution, column: number) => {
        const starter = toNumber(starters[column]);
        const substitute = toNumber(cell.in);
        if (!substitute || !starter) return;
        const enterPair = parsePair(cell.scoreIn);
        const enter = enterPair ? stateIndex(rallies, team, enterPair) : -1;
        if (enter < 0) {
          warnings.push({ severity: 'warning', message: `Set ${setNumber}: substitution ${starter} for ${substitute} has no valid score; ignored.` });
          return;
        }
        const swap = (out: number, into: number) => () => push(`${who.marker}c${out}:${into}`, {
          type: 'substitution', teamSide: who.side, teamMarker: who.marker, playerOutNumber: out, playerInNumber: into,
        });
        at(enter, swap(starter, substitute));
        const exitPair = parsePair(cell.scoreOut);
        const exit = exitPair ? stateIndex(rallies, team, exitPair) : -1;
        if (exitPair && exit >= enter) at(exit, swap(substitute, starter));
        else if (exitPair) warnings.push({ severity: 'warning', message: `Set ${setNumber}: return of ${starter} at ${cell.scoreOut} does not match the set; ignored.` });
      });
    }

    rallies.forEach((rally, index) => {
      for (const action of between.get(index) ?? []) action();
      const winner = rally.winner === 'own' ? HOME : AWAY;
      push(`${winner.marker}p${rally.own}:${rally.other}`, {
        type: 'point', pointWinnerSide: winner.side, score: { home: rally.own, away: rally.other },
      });
    });
    for (const action of between.get(rallies.length) ?? []) action();

    push(`**${setNumber}set`, { type: 'end_set', endSetNumber: setNumber });
  });

  warnings.push({
    severity: 'info',
    message: 'Imported from a scoresheet: the match has points, lineups, substitutions and time-outs only, no skills or ball directions.',
  });

  const homeId = 'referto-home';
  const awayId = 'referto-away';
  return {
    metadata: {
      fileType: 'Referto FIPAV',
      sourceName: options.sourceName,
      date: referto.date,
      playedAt: referto.date,
      league: referto.championship || undefined,
      matchNumber: referto.number || undefined,
      venue: [referto.venue, referto.location].filter(Boolean).join(', ') || undefined,
    },
    teams: [
      { side: 'home', marker: '*', teamId: homeId, name: referto.team, rawFields: [], line: 0 },
      { side: 'away', marker: 'a', teamId: awayId, name: referto.opponent, rawFields: [], line: 0 },
    ],
    players: [
      ...toPlayers(referto.roster, 'home', homeId, startingBySide.home),
      ...toPlayers(referto.opponentRoster, 'away', awayId, startingBySide.away),
    ],
    sets,
    attackCombinations: [],
    setterCalls: [],
    scoutRows,
    actions: [],
    warnings,
    ...(options.referto ? { referto: options.referto } : {}),
  };
}
