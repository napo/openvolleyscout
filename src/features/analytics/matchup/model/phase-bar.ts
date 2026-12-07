// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The phase bar above the court: the 12 phases of the set laid out by the rotation of team A. Six
// columns, one for each rotation of A, the first one being its start and the others following the
// rotation order (P1, P6, P5, P4, P3, P2, cyclically). Each column holds the two phases A plays in
// that rotation: the one where it serves (S) and the one where it receives (R).
//
// The order of the two buttons is the same in every column and follows the first serve: "S R" when
// A starts the set serving, "R S" when it starts receiving. With A receiving first the two phases
// of a column are not next to each other in play order (A receives in its start, then rotates and
// serves in the next rotation): the bar is a map by rotation, the arrows of the court walk the
// phases in the order they are played.
//
// Pure module.

import { phaseSequence } from './incastro';
import { ROTATION_INDEXES, type RotationIndex } from './types';

export interface PhaseBarButton {
  /** Index of the phase in the play order of the set (0..11): what a click selects. */
  phaseIndex: number;
  /** True on the "S" button (A serves in this phase), false on the "R" one. */
  aServes: boolean;
  /** Rotation of A in the phase: the one of the column. */
  ra: RotationIndex;
  /** Rotation of B in the phase. */
  rb: RotationIndex;
}

export interface PhaseBarColumn {
  /** Rotation of A: the header of the column. */
  rotation: RotationIndex;
  /** The two phases of A in this rotation, in the order they are drawn. */
  buttons: [PhaseBarButton, PhaseBarButton];
}

/**
 * The six columns of the phase bar for a pair of starts and a first serve. The first column is the
 * start of A; the first button of every column is the action A opens the set with.
 */
export function buildPhaseBar(aStart: RotationIndex, bStart: RotationIndex, aServesFirst: boolean): PhaseBarColumn[] {
  const steps = phaseSequence(aStart, bStart, aServesFirst);
  const buttonOf = (rotation: RotationIndex, aServes: boolean): PhaseBarButton => {
    // Every rotation of A is played once serving and once receiving in the 12 phases of a cycle.
    const step = steps.find((entry) => entry.ra === rotation && entry.aServes === aServes)!;
    return { phaseIndex: step.index, aServes, ra: step.ra, rb: step.rb };
  };
  return ROTATION_INDEXES.map((offset) => {
    const rotation = ((aStart + offset) % ROTATION_INDEXES.length) as RotationIndex;
    return { rotation, buttons: [buttonOf(rotation, aServesFirst), buttonOf(rotation, !aServesFirst)] };
  });
}

/** The position (0..5) of the column that holds a phase; -1 when the phase is not one of the bar. */
export function phaseBarColumnOf(columns: readonly PhaseBarColumn[], phaseIndex: number): number {
  return columns.findIndex((column) => column.buttons.some((button) => button.phaseIndex === phaseIndex));
}
