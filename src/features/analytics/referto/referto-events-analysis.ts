// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BallTouch } from '@src/domain/touch/types';
import { POINT_ENDINGS, type PointEnding } from './referto-point-endings';
import { opponentOf, type SetTimeline, type Team, type TimelineEvent, type TimelineRally } from './referto-timeline';

/**
 * What the events of the scoresheet (time-outs, substitutions), the runs and the end of the sets did,
 * measured with the scoresheet's points and, where the scouting of the set lines up with the
 * scoresheet, with what the scouting says ended each rally. Everything is seen from `own`.
 */
export const EFFECT_WINDOW = 5;
export const MIN_RUN = 3;

export type EndingCounts = Record<PointEnding, number>;
export const emptyEndings = (): EndingCounts => Object.fromEntries(POINT_ENDINGS.map((ending) => [ending, 0])) as EndingCounts;

/** The rallies of one team in a stretch: how many, how many it won, and how many it lost by its own error (scouted sets). */
export interface Stretch {
  rallies: number;
  won: number;
  ownErrors: number;
}

function stretchOf(rallies: readonly TimelineRally[], team: Team): Stretch {
  return {
    rallies: rallies.length,
    won: rallies.filter((rally) => rally.winner === team).length,
    ownErrors: rallies.filter((rally) => rally.errorBy === team).length,
  };
}

const around = (timeline: SetTimeline, after: number) => ({
  before: timeline.rallies.slice(Math.max(0, after - EFFECT_WINDOW), after),
  next: timeline.rallies.slice(after, after + EFFECT_WINDOW),
});

/** Points in a row won by `team` just before the rally number `after + 1`. */
function runBefore(timeline: SetTimeline, after: number, team: Team): number {
  let length = 0;
  for (let index = after - 1; index >= 0 && timeline.rallies[index].winner === team; index -= 1) length += 1;
  return length;
}

// ---- Time-outs -------------------------------------------------------------------------------------

export interface TimeoutEffect {
  setNumber: number;
  team: Team;
  after: number;
  score: { own: number; other: number };
  /** Points the calling team was behind by (negative: ahead). */
  behindBy: number;
  /** Points in a row the other team had just won. */
  opponentRun: number;
  before: Stretch;
  next: Stretch;
  /** Did the calling team win the first rally after the time-out; null when the set ended. */
  wonNext: boolean | null;
  scouted: boolean;
}

export function timeoutEffects(timelines: readonly SetTimeline[]): TimeoutEffect[] {
  const result: TimeoutEffect[] = [];
  for (const timeline of timelines) {
    for (const event of timeline.events) {
      if (event.type !== 'timeout') continue;
      const { before, next } = around(timeline, event.after);
      const mine = event.team === 'own' ? event.score.own : event.score.other;
      const theirs = event.team === 'own' ? event.score.other : event.score.own;
      result.push({
        setNumber: timeline.setNumber,
        team: event.team,
        after: event.after,
        score: event.score,
        behindBy: theirs - mine,
        opponentRun: runBefore(timeline, event.after, opponentOf(event.team)),
        before: stretchOf(before, event.team),
        next: stretchOf(next, event.team),
        wonNext: next.length ? next[0].winner === event.team : null,
        scouted: timeline.scouted,
      });
    }
  }
  return result;
}

export interface TimeoutSummary {
  calls: number;
  /** Called after the other team won 3 or more in a row. */
  stoppingARun: number;
  /** Of those, how many the calling team won the next rally. */
  runStopped: number;
  before: Stretch;
  next: Stretch;
  /** Same two stretches limited to the sets where the scouting lines up (their errors are known). */
  scoutedBefore: Stretch;
  scoutedNext: Stretch;
}

const addStretch = (a: Stretch, b: Stretch): Stretch => ({ rallies: a.rallies + b.rallies, won: a.won + b.won, ownErrors: a.ownErrors + b.ownErrors });
const noStretch = (): Stretch => ({ rallies: 0, won: 0, ownErrors: 0 });

export function summarizeTimeouts(effects: readonly TimeoutEffect[]): Record<Team, TimeoutSummary> {
  const summary = (team: Team): TimeoutSummary => {
    const own = effects.filter((effect) => effect.team === team);
    const stopping = own.filter((effect) => effect.opponentRun >= MIN_RUN);
    const sum = (pick: (effect: TimeoutEffect) => Stretch, list: readonly TimeoutEffect[]) => list.reduce((total, effect) => addStretch(total, pick(effect)), noStretch());
    const scouted = own.filter((effect) => effect.scouted);
    return {
      calls: own.length,
      stoppingARun: stopping.length,
      runStopped: stopping.filter((effect) => effect.wonNext).length,
      before: sum((effect) => effect.before, own),
      next: sum((effect) => effect.next, own),
      scoutedBefore: sum((effect) => effect.before, scouted),
      scoutedNext: sum((effect) => effect.next, scouted),
    };
  };
  return { own: summary('own'), other: summary('other') };
}

// ---- Substitutions ---------------------------------------------------------------------------------

/** What the player who came on did during the stretch he stayed on court (studied team, scouted sets). */
export interface Stint {
  rallies: number;
  attacks: number;
  kills: number;
  attackErrors: number;
  receptions: number;
  goodReceptions: number;
}

export interface SubstitutionEffect {
  setNumber: number;
  team: Team;
  after: number;
  score: { own: number; other: number };
  playerIn: number;
  playerOut: number;
  returning: boolean;
  before: Stretch;
  next: Stretch;
  stint: Stint | null;
  scouted: boolean;
}

function stintOf(timeline: SetTimeline, event: TimelineEvent, jerseyOf: (touch: BallTouch) => number | undefined): Stint | null {
  if (!timeline.scouted || event.team !== 'own' || event.playerIn === undefined) return null;
  const leaves = timeline.events.find((other) => other.type === 'substitution' && other.team === 'own' && other.after >= event.after
    && other !== event && other.playerOut === event.playerIn);
  const rallies = timeline.rallies.slice(event.after, leaves ? leaves.after : timeline.rallies.length);
  const stint: Stint = { rallies: rallies.length, attacks: 0, kills: 0, attackErrors: 0, receptions: 0, goodReceptions: 0 };
  for (const rally of rallies) {
    for (const touch of rally.touches) {
      if (jerseyOf(touch) !== event.playerIn) continue;
      if (touch.skill === 'attack') {
        stint.attacks += 1;
        if (touch.evaluation === '#') stint.kills += 1;
        if (touch.evaluation === '=' || touch.evaluation === '/') stint.attackErrors += 1;
      } else if (touch.skill === 'receive') {
        stint.receptions += 1;
        if (touch.evaluation === '#' || touch.evaluation === '+') stint.goodReceptions += 1;
      }
    }
  }
  return stint;
}

/** `jerseyOf` gives the jersey number of a scouted touch's player on the studied team. */
export function substitutionEffects(timelines: readonly SetTimeline[], jerseyOf: (touch: BallTouch) => number | undefined): SubstitutionEffect[] {
  const result: SubstitutionEffect[] = [];
  for (const timeline of timelines) {
    for (const event of timeline.events) {
      if (event.type !== 'substitution' || event.playerIn === undefined || event.playerOut === undefined) continue;
      const { before, next } = around(timeline, event.after);
      result.push({
        setNumber: timeline.setNumber,
        team: event.team,
        after: event.after,
        score: event.score,
        playerIn: event.playerIn,
        playerOut: event.playerOut,
        returning: Boolean(event.returning),
        before: stretchOf(before, event.team),
        next: stretchOf(next, event.team),
        stint: event.returning ? null : stintOf(timeline, event, jerseyOf),
        scouted: timeline.scouted,
      });
    }
  }
  return result;
}

// ---- Runs ------------------------------------------------------------------------------------------

export interface Run {
  setNumber: number;
  /** The team that scored the run. */
  team: Team;
  length: number;
  /** First and last rally of the run (1-based). */
  start: number;
  end: number;
  from: { own: number; other: number };
  to: { own: number; other: number };
  phases: { BP: number; CP: number };
  /** Rallies by rotation of the studied team (scoresheet). */
  rotations: Record<number, number>;
  /** Who served, and for how many rallies of the run (the team that scored the run, serving). */
  servers: Array<{ number: number; rallies: number }>;
  /** What ended the rallies of the run (scouted sets only; all zero otherwise). */
  endings: EndingCounts;
  scouted: boolean;
  /** A time-out of the team that was losing the run, called while it lasted or right after it. */
  timeoutDuring: boolean;
  timeoutAfter: boolean;
}

export function findRuns(timelines: readonly SetTimeline[], minLength = MIN_RUN): Run[] {
  const runs: Run[] = [];
  for (const timeline of timelines) {
    const { rallies } = timeline;
    let start = 0;
    for (let index = 1; index <= rallies.length; index += 1) {
      if (index < rallies.length && rallies[index].winner === rallies[start].winner) continue;
      const length = index - start;
      if (rallies.length && length >= minLength) {
        const slice = rallies.slice(start, index);
        const team = rallies[start].winner;
        const loser = opponentOf(team);
        const before = start ? rallies[start - 1] : { own: 0, other: 0 };
        const endings = emptyEndings();
        for (const rally of slice) if (rally.ending) endings[rally.ending] += 1;
        const servers = new Map<number, number>();
        for (const rally of slice) if (rally.servingTeam === team && rally.serverNumber) servers.set(rally.serverNumber, (servers.get(rally.serverNumber) ?? 0) + 1);
        const rotations: Record<number, number> = {};
        for (const rally of slice) if (rally.rotation) rotations[rally.rotation] = (rotations[rally.rotation] ?? 0) + 1;
        const timeouts = timeline.events.filter((event) => event.type === 'timeout' && event.team === loser);
        runs.push({
          setNumber: timeline.setNumber,
          team,
          length,
          start: start + 1,
          end: index,
          from: { own: before.own, other: before.other },
          to: { own: slice[slice.length - 1].own, other: slice[slice.length - 1].other },
          phases: { BP: slice.filter((rally) => rally.phase === 'BP').length, CP: slice.filter((rally) => rally.phase === 'CP').length },
          rotations,
          servers: [...servers.entries()].map(([number, count]) => ({ number, rallies: count })).sort((a, b) => b.rallies - a.rallies),
          endings,
          scouted: slice.every((rally) => rally.ending !== null),
          timeoutDuring: timeouts.some((event) => event.after >= start + 1 && event.after < index),
          timeoutAfter: timeouts.some((event) => event.after === index),
        });
      }
      start = index;
    }
  }
  return runs;
}

export interface RunsSummary {
  count: number;
  longest: number;
  points: number;
  /** Endings of the rallies of the runs, over the runs whose set is scouted. */
  endings: EndingCounts;
  scoutedRuns: number;
  stoppedByTimeout: number;
}

export function summarizeRuns(runs: readonly Run[]): Record<Team, RunsSummary> {
  const summary = (team: Team): RunsSummary => {
    const mine = runs.filter((run) => run.team === team);
    const endings = emptyEndings();
    for (const run of mine.filter((candidate) => candidate.scouted)) for (const ending of POINT_ENDINGS) endings[ending] += run.endings[ending];
    return {
      count: mine.length,
      longest: mine.reduce((best, run) => Math.max(best, run.length), 0),
      points: mine.reduce((sum, run) => sum + run.length, 0),
      endings,
      scoutedRuns: mine.filter((run) => run.scouted).length,
      stoppedByTimeout: mine.filter((run) => run.timeoutDuring || run.timeoutAfter).length,
    };
  };
  return { own: summary('own'), other: summary('other') };
}

// ---- End of the sets -------------------------------------------------------------------------------

/** Closing: the rallies played once a team has 20 points (10 in the fifth set), counted on the score before the rally. */
export const closingFrom = (setNumber: number): number => (setNumber === 5 ? 10 : 20);

export interface ClosingSet {
  setNumber: number;
  from: number;
  rallies: number;
  ownWon: number;
  otherWon: number;
  bp: { rallies: number; won: number };
  cp: { rallies: number; won: number };
  /** What ended the closing rallies won / lost by the studied team (scouted sets). */
  won: EndingCounts;
  lost: EndingCounts;
  ownErrors: number;
  /** The same rate outside the closing, to compare. */
  earlier: { rallies: number; ownErrors: number };
  lastPoint: { winner: Team; ending: PointEnding | null } | null;
  scouted: boolean;
}

export function setClosings(timelines: readonly SetTimeline[]): ClosingSet[] {
  return timelines.map((timeline): ClosingSet => {
    const from = closingFrom(timeline.setNumber);
    const closing: TimelineRally[] = [];
    const earlier: TimelineRally[] = [];
    for (const rally of timeline.rallies) {
      const beforeOwn = rally.own - (rally.winner === 'own' ? 1 : 0);
      const beforeOther = rally.other - (rally.winner === 'other' ? 1 : 0);
      (Math.max(beforeOwn, beforeOther) >= from ? closing : earlier).push(rally);
    }
    const won = emptyEndings();
    const lost = emptyEndings();
    for (const rally of closing) if (rally.ending) (rally.winner === 'own' ? won : lost)[rally.ending] += 1;
    const phase = (name: 'BP' | 'CP') => {
      const list = closing.filter((rally) => rally.phase === name);
      return { rallies: list.length, won: list.filter((rally) => rally.winner === 'own').length };
    };
    const last = timeline.rallies[timeline.rallies.length - 1];
    return {
      setNumber: timeline.setNumber,
      from,
      rallies: closing.length,
      ownWon: closing.filter((rally) => rally.winner === 'own').length,
      otherWon: closing.filter((rally) => rally.winner === 'other').length,
      bp: phase('BP'),
      cp: phase('CP'),
      won,
      lost,
      ownErrors: closing.filter((rally) => rally.errorBy === 'own').length,
      earlier: { rallies: earlier.length, ownErrors: earlier.filter((rally) => rally.errorBy === 'own').length },
      lastPoint: last ? { winner: last.winner, ending: last.ending } : null,
      scouted: timeline.scouted,
    };
  });
}

// ---- Flow of a set ---------------------------------------------------------------------------------

export interface SetIndicators {
  rallies: number;
  /** Largest lead and deficit of the studied team, with the rally (1-based) where they were reached; null when never ahead / behind. */
  maxLead: { diff: number; rally: number } | null;
  maxDeficit: { diff: number; rally: number } | null;
  ties: number;
  leadChanges: number;
  longestOwnRun: number;
  longestOtherRun: number;
}

export function setIndicators(timeline: SetTimeline): SetIndicators {
  let maxLead: SetIndicators['maxLead'] = null;
  let maxDeficit: SetIndicators['maxDeficit'] = null;
  let ties = 0;
  let leadChanges = 0;
  let lastSign = 0;
  for (const rally of timeline.rallies) {
    const diff = rally.own - rally.other;
    if (diff > 0 && (!maxLead || diff > maxLead.diff)) maxLead = { diff, rally: rally.index };
    if (diff < 0 && (!maxDeficit || diff < maxDeficit.diff)) maxDeficit = { diff, rally: rally.index };
    if (diff === 0) ties += 1;
    const sign = Math.sign(diff);
    if (sign && lastSign && sign !== lastSign) leadChanges += 1;
    if (sign) lastSign = sign;
  }
  const runs = findRuns([timeline], 2);
  const longest = (team: Team) => runs.filter((run) => run.team === team).reduce((best, run) => Math.max(best, run.length), 0);
  return { rallies: timeline.rallies.length, maxLead, maxDeficit, ties, leadChanges, longestOwnRun: longest('own'), longestOtherRun: longest('other') };
}

// ---- Rotations against each other ------------------------------------------------------------------

/** Fewest rallies for a rotation or a crossing to be named best or worst. */
export const MIN_CROSSING = 4;

export interface MatrixCell {
  rallies: number;
  won: number;
}

export interface RotationMatrix {
  /** [our P - 1][their P - 1]: all rallies, those we served (break point), those we received (side-out). */
  all: MatrixCell[][];
  serve: MatrixCell[][];
  receive: MatrixCell[][];
  /** Rallies used, and left out because a rotation is not known. */
  used: number;
  excluded: number;
}

const grid = (): MatrixCell[][] => Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => ({ rallies: 0, won: 0 })));

export function rotationMatrix(timelines: readonly SetTimeline[]): RotationMatrix {
  const matrix: RotationMatrix = { all: grid(), serve: grid(), receive: grid(), used: 0, excluded: 0 };
  for (const timeline of timelines) {
    for (const rally of timeline.rallies) {
      if (!rally.rotation || !rally.opponentRotation) { matrix.excluded += 1; continue; }
      matrix.used += 1;
      const won = rally.winner === 'own' ? 1 : 0;
      const targets = [matrix.all, rally.phase === 'BP' ? matrix.serve : matrix.receive];
      for (const target of targets) {
        const cell = target[rally.rotation - 1][rally.opponentRotation - 1];
        cell.rallies += 1;
        cell.won += won;
      }
    }
  }
  return matrix;
}

export interface RotationBalance {
  rotation: number;
  rallies: number;
  won: number;
  /** Rallies won minus rallies lost while the team was in this rotation. */
  balance: number;
}

/** Balance of each rotation of a team over every rally (both phases). */
export function rotationBalances(timelines: readonly SetTimeline[], team: Team): RotationBalance[] {
  return [1, 2, 3, 4, 5, 6].map((rotation) => {
    let rallies = 0;
    let won = 0;
    for (const timeline of timelines) {
      for (const rally of timeline.rallies) {
        if ((team === 'own' ? rally.rotation : rally.opponentRotation) !== rotation) continue;
        rallies += 1;
        if (rally.winner === team) won += 1;
      }
    }
    return { rotation, rallies, won, balance: 2 * won - rallies };
  });
}

/** Best and worst rotation among those with enough rallies; null when fewer than two (nothing to compare). */
export function bestAndWorst(balances: readonly RotationBalance[]): { best: RotationBalance | null; worst: RotationBalance | null } {
  const eligible = balances.filter((entry) => entry.rallies >= MIN_CROSSING);
  if (eligible.length === 0) return { best: null, worst: null };
  const best = eligible.reduce((a, b) => (b.balance > a.balance ? b : a));
  const worst = eligible.reduce((a, b) => (b.balance < a.balance ? b : a));
  return { best, worst: worst.rotation === best.rotation ? null : worst };
}
