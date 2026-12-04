import type { RefertoMatch } from './parser-api';

export interface RefertoRotationRow {
  rotation: number;
  /** Service turns observed in this rotation (break point phase) and points won in them. */
  turns: number;
  points: number;
  /** Points per turn. */
  mean: number;
  /** Share of the team's break points scored in this rotation, in percent. */
  share: number;
  /** Receiving turns (side-out phase) and points conceded in them. */
  concededTurns: number;
  conceded: number;
  concededMean: number;
}

export interface RefertoAnalysis {
  rows: RefertoRotationRow[];
  athletesInvolved: number;
  breakPoints: number;
  opponentBreakPoints: number;
  /** Rallies left out because the setter (so the rotation) is not known for them. */
  excludedRallies: number;
  excludedBreakPoints: number;
  excludedConceded: number;
  scored: number;
  conceded: number;
  wins: number;
  [key: string]: unknown;
}

/** Analyzes the team called "own" of each scoresheet; setters are the roster entries marked isSetter. */
export function analyze(matches: RefertoMatch[]): RefertoAnalysis;
