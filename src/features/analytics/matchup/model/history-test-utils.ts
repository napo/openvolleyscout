// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Helpers of the tests of the current-match files (match-history, next-set, reference-incastro,
// serving-streaks, retrospective): the real match file of the other matchup tests, changed copies
// of it, and hand-made histories and rallies.
import { readFileSync } from 'node:fs';
import type { MatchProject } from '@src/domain/match/types';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import type { CompletedSetRecord, MatchHistory } from './match-history';
import type { MatchupMessage, RotationIndex, TeamId, TeamRally } from './types';

export const loadProject = (file: string): MatchProject => {
  const bytes = readFileSync(file);
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'd.dvw' });
  return mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'd.dvw' }).project;
};

/** Stuttgart (home) - Schwerin (away): 25-21, 22-25, 22-25, 25-21, 12-15. */
export const STUTTGART_FILE = 'stuttgart-schwrein.dvw';

let variantCounter = 0;
/** A changed copy of a match, under its own id (the match stats are cached by match id). */
export function variantOf(source: MatchProject, change: (clone: MatchProject) => void): MatchProject {
  const clone = structuredClone(source);
  variantCounter += 1;
  clone.metadata = { ...clone.metadata, id: `${source.metadata.id}-history-variant-${variantCounter}` };
  change(clone);
  return clone;
}

/** The same match with only its first `completed` sets finished: the later ones lose their end, as a set still being played. */
export function withCompletedSets(source: MatchProject, completed: number): MatchProject {
  return variantOf(source, (clone) => {
    clone.events = clone.events.filter((event) => event.type !== 'set_ended' || event.setNumber <= completed);
    if (clone.scoutingSession) {
      clone.scoutingSession = {
        ...clone.scoutingSession,
        completedSets: clone.scoutingSession.completedSets.filter((set) => set.setNumber <= completed),
      };
    }
  });
}

/** One completed set, written as "start of A, start of B, who served first, score". */
export function setRecord(
  setNumber: number,
  startA: number | null,
  startB: number | null,
  firstServe: TeamId | null,
  score: [number, number] = [25, 20],
  target = 25,
): CompletedSetRecord {
  return {
    setNumber,
    score: { A: score[0], B: score[1] },
    winner: score[0] === score[1] ? null : score[0] > score[1] ? 'A' : 'B',
    firstServe,
    start: { A: startA as RotationIndex | null, B: startB as RotationIndex | null },
    target,
    tieBreak: target !== 25,
    rallies: score[0] + score[1],
  };
}

/** A best-of-five history from its completed sets. */
export function historyOf(...sets: CompletedSetRecord[]): MatchHistory {
  const setsWon = { A: 0, B: 0 };
  for (const set of sets) if (set.winner) setsWon[set.winner] += 1;
  return {
    matchId: 'm',
    sideA: 'home',
    sideB: 'away',
    sets,
    setNumbers: sets.map((set) => set.setNumber),
    setsWon,
    setsToWin: 3,
    decidingSetNumber: 5,
    setTarget: 25,
    tieBreakTarget: 15,
    unfinishedSetNumbers: [],
    matchOver: setsWon.A >= 3 || setsWon.B >= 3,
  };
}

export interface RallySpec {
  set?: number;
  rally: number;
  /** Rotation of the team of the record. */
  rotation: number;
  serving: boolean;
  won: boolean;
  opponentRotation?: number;
  score?: [number, number];
  /** The player of the serve of the team (only when it serves). */
  server?: string;
  lineup?: Array<string | null>;
  matchId?: string;
}

export function rallyOf(spec: RallySpec): TeamRally {
  const rally: TeamRally = {
    matchId: spec.matchId ?? 'm',
    setNumber: spec.set ?? 1,
    rallyNumber: spec.rally,
    rotation: spec.rotation as RotationIndex,
    serving: spec.serving,
    won: spec.won,
    actions: spec.server ? [{ skill: 'serve', playerKey: spec.server }] : [],
  };
  if (spec.opponentRotation !== undefined) rally.opponentRotation = spec.opponentRotation as RotationIndex;
  if (spec.score) rally.scoreBefore = { own: spec.score[0], opponent: spec.score[1] };
  if (spec.lineup) rally.lineup = spec.lineup;
  return rally;
}

/**
 * A scripted set seen from both teams. Each letter is one rally: "b" = B serves and wins,
 * "a" = B serves and A wins (side-out), "A" = A serves and wins, "B" = A serves and B wins.
 * Rotations and score follow the rules: the receiver that wins rotates.
 */
export function playSet(script: string, options: { set?: number; serversB?: string[]; ra?: number; rb?: number; matchId?: string } = {}): { A: TeamRally[]; B: TeamRally[] } {
  const serversB = options.serversB ?? ['b1', 'b6', 'b5', 'b4', 'b3', 'b2'];
  let ra = options.ra ?? 0;
  let rb = options.rb ?? 0;
  let a = 0;
  let b = 0;
  const A: TeamRally[] = [];
  const B: TeamRally[] = [];
  [...script].forEach((letter, index) => {
    const bServes = letter === 'a' || letter === 'b';
    const bWins = letter === 'b' || letter === 'B';
    const base: Pick<RallySpec, 'set' | 'rally' | 'matchId'> = { set: options.set ?? 1, rally: index + 1, matchId: options.matchId };
    A.push(rallyOf({ ...base, rotation: ra, opponentRotation: rb, serving: !bServes, won: !bWins, score: [a, b] }));
    B.push(rallyOf({ ...base, rotation: rb, opponentRotation: ra, serving: bServes, won: bWins, score: [b, a], server: bServes ? serversB[rb] : undefined }));
    if (bWins) b += 1; else a += 1;
    if (bServes && !bWins) ra = (ra + 1) % 6;
    if (!bServes && bWins) rb = (rb + 1) % 6;
  });
  return { A, B };
}

/** Every message found anywhere inside a value (objects with key, params and tone). */
export function messagesIn(value: unknown, seen = new Set<unknown>()): MatchupMessage[] {
  if (value === null || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);
  if (Array.isArray(value)) return value.flatMap((entry) => messagesIn(entry, seen));
  const record = value as Record<string, unknown>;
  if (typeof record.key === 'string' && typeof record.tone === 'string' && record.params !== null && typeof record.params === 'object') {
    return [record as unknown as MatchupMessage];
  }
  return Object.values(record).flatMap((entry) => (typeof entry === 'function' ? [] : messagesIn(entry, seen)));
}
