// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { evaluateStarts } from './constraints';
import { phaseSequence } from './incastro';
import { buildPhaseBar, phaseBarColumnOf } from './phase-bar';
import { buildTeamProfile } from './profile';
import { fixtureParams, fixturePlayers, fixtureRallies } from './svg/svg-fixtures';
import { ROTATION_INDEXES, type RotationIndex } from './types';

const SERVES = [true, false] as const;

describe('buildPhaseBar: the 12 phases by rotation of team A', () => {
  it('the first column is the start of A, the others follow the rotation order cyclically', () => {
    for (const aStart of ROTATION_INDEXES) {
      for (const aServesFirst of SERVES) {
        const rotations = buildPhaseBar(aStart, 2, aServesFirst).map((column) => column.rotation);
        expect(rotations).toEqual(ROTATION_INDEXES.map((offset) => (aStart + offset) % 6));
      }
    }
    // Start P5 (index 2): P5, P4, P3, P2, P1, P6.
    expect(buildPhaseBar(2, 0, true).map((column) => column.rotation)).toEqual([2, 3, 4, 5, 0, 1]);
  });

  it('"S R" in every column when A starts serving, "R S" when it starts receiving', () => {
    for (const aStart of ROTATION_INDEXES) {
      for (const bStart of ROTATION_INDEXES) {
        for (const column of buildPhaseBar(aStart, bStart, true)) expect(column.buttons.map((button) => button.aServes)).toEqual([true, false]);
        for (const column of buildPhaseBar(aStart, bStart, false)) expect(column.buttons.map((button) => button.aServes)).toEqual([false, true]);
      }
    }
  });

  it('every button is the phase of its rotation and action, for all 36 start pairs and both first serves', () => {
    for (const aStart of ROTATION_INDEXES) {
      for (const bStart of ROTATION_INDEXES) {
        for (const aServesFirst of SERVES) {
          const steps = phaseSequence(aStart, bStart, aServesFirst);
          const columns = buildPhaseBar(aStart, bStart, aServesFirst);
          expect(columns).toHaveLength(6);
          const seen: number[] = [];
          for (const column of columns) {
            for (const button of column.buttons) {
              const step = steps[button.phaseIndex];
              expect(step.index).toBe(button.phaseIndex);
              expect(step.ra).toBe(column.rotation);
              expect(button.ra).toBe(column.rotation);
              expect(step.rb).toBe(button.rb);
              expect(step.aServes).toBe(button.aServes);
              seen.push(button.phaseIndex);
            }
          }
          // The 12 buttons are the 12 phases, each once; the very first button is the first phase of the set.
          expect([...seen].sort((a, b) => a - b)).toEqual(steps.map((step) => step.index));
          expect(columns[0].buttons[0].phaseIndex).toBe(0);
        }
      }
    }
  });

  it('A serving first: the buttons are in play order; A receiving first: the serve of the start comes last', () => {
    const flat = (aServesFirst: boolean) => buildPhaseBar(0, 1, aServesFirst).flatMap((column) => column.buttons.map((button) => button.phaseIndex));
    expect(flat(true)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    // A receives in P1 (phase 1 of the set), then rotates: it serves in P1 again only at the end of the cycle.
    expect(flat(false)).toEqual([0, 11, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9]);
  });

  it('the example of the owner: A serves in P1 against P2, then receives in P1 from P1, then serves in P6 against P1', () => {
    // Rotation indexes: P1 = 0, P6 = 1, P2 = 5.
    const columns = buildPhaseBar(0, 5, true);
    expect(columns[0].buttons).toEqual([
      { phaseIndex: 0, aServes: true, ra: 0, rb: 5 },
      { phaseIndex: 1, aServes: false, ra: 0, rb: 0 },
    ]);
    expect(columns[1].buttons).toEqual([
      { phaseIndex: 2, aServes: true, ra: 1, rb: 0 },
      { phaseIndex: 3, aServes: false, ra: 1, rb: 1 },
    ]);
  });

  it('agrees with the phases of the analysis the panel draws', () => {
    const params = fixtureParams();
    const A = buildTeamProfile(fixtureRallies({ prefix: 'a' }), fixturePlayers({ prefix: 'a' }), params);
    const B = buildTeamProfile(fixtureRallies({ prefix: 'b' }), fixturePlayers({ prefix: 'b' }), params);
    for (const aServesFirst of SERVES) {
      for (const bStart of [0, 3] as RotationIndex[]) {
        for (const evaluation of evaluateStarts({ A, B, rb0: bStart, aServesFirst, constraints: [], params, target: 25 })) {
          const phases = evaluation.analysis.phases;
          for (const column of buildPhaseBar(evaluation.ra0, bStart, aServesFirst)) {
            for (const button of column.buttons) {
              expect(phases[button.phaseIndex]).toMatchObject({ index: button.phaseIndex, ra: column.rotation, rb: button.rb, aServes: button.aServes });
            }
          }
        }
      }
    }
  });

  it('phaseBarColumnOf finds the column of a phase', () => {
    const columns = buildPhaseBar(3, 0, false);
    expect(phaseBarColumnOf(columns, 0)).toBe(0);
    expect(phaseBarColumnOf(columns, 11)).toBe(0);
    expect(phaseBarColumnOf(columns, 1)).toBe(1);
    expect(phaseBarColumnOf(columns, 2)).toBe(1);
    expect(phaseBarColumnOf(columns, 12)).toBe(-1);
  });
});
