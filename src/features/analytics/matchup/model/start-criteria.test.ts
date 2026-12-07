// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { evaluateStarts } from './constraints';
import type { Constraint } from './constraints';
import { buildTeamProfile } from './profile';
import {
  EMPTY_CHOICE,
  SUGGESTED_CHOICE,
  criteriaColumns,
  measureStartCriteria,
  parseStartCriteriaChoice,
  suggestFixedStart,
  suggestStart,
  type CriterionCell,
  type StartCriteriaRow,
} from './start-criteria';
import { ROTATION_INDEXES, createMatchupParams, type RotationIndex } from './types';

const cell = (value: number, isBest: boolean, gap = 0): CriterionCell => ({ resolved: true, value, rotation: null, playerKey: null, compared: true, isBest, minimize: false, gap });
const row = (ra0: RotationIndex, winProbA: number, bestFor: string[], cells: StartCriteriaRow['cells'] = {}): StartCriteriaRow => ({ ra0, winProbA, cells, bestFor });

describe('suggestStart', () => {
  it('takes the start that is best for the most criteria', () => {
    const rows = [
      row(0, 0.6, ['server'], { server: cell(5, true), receive: cell(50, false, -10) }),
      row(1, 0.5, ['receive', 'weakRotation'], { server: cell(3, false, -2), receive: cell(60, true) }),
    ];
    const suggestion = suggestStart(rows, 'fixed');
    expect(suggestion?.ra0).toBe(1);
    expect(suggestion?.bestFor).toEqual(['receive', 'weakRotation']);
    expect(suggestion?.compromises).toEqual([{ id: 'server', gap: -2 }]);
  });

  it('statistical puts the win probability first', () => {
    const rows = [row(0, 0.6, ['server']), row(1, 0.5, ['receive', 'weakRotation'])];
    expect(suggestStart(rows, 'statistical')?.ra0).toBe(0);
  });

  it('breaks ties on the win probability, then on the rotation order', () => {
    expect(suggestStart([row(0, 0.5, ['server']), row(1, 0.6, ['receive'])], 'adaptive')?.ra0).toBe(1);
    expect(suggestStart([row(2, 0.5, []), row(1, 0.5, [])], 'adaptive')?.ra0).toBe(1);
  });

  it('gives null with no rows', () => {
    expect(suggestStart([])).toBeNull();
  });
});

describe('suggestFixedStart', () => {
  it('adds the wins of both serve cases', () => {
    const serving = [row(0, 0.6, ['server']), row(1, 0.5, ['receive'])];
    const receiving = [row(0, 0.4, []), row(1, 0.6, ['receive'])];
    expect(suggestFixedStart(serving, receiving)?.ra0).toBe(1);
  });
});

describe('parseStartCriteriaChoice', () => {
  it('keeps what is valid and drops the rest', () => {
    expect(parseStartCriteriaChoice({ criteria: ['server', 'nope', 'receive'], strategy: 'adaptive' })).toEqual({ criteria: ['server', 'receive'], strategy: 'adaptive' });
    expect(parseStartCriteriaChoice(null)).toEqual(EMPTY_CHOICE);
    expect(parseStartCriteriaChoice({ criteria: 'x', strategy: 'zzz' })).toEqual(EMPTY_CHOICE);
  });
  it('the suggested choice is valid', () => {
    expect(parseStartCriteriaChoice(SUGGESTED_CHOICE)).toEqual(SUGGESTED_CHOICE);
  });
});

describe('measureStartCriteria', () => {
  const params = createMatchupParams({ referenceCp: 0.6, shrinkageK: 0, efficiency: { serve: () => 0, receive: () => 0, attack: () => 0, block: () => 0 } });
  const A = buildTeamProfile([], {}, params);
  const B = buildTeamProfile([], {}, params);
  const evaluations = evaluateStarts({ A, B, rb0: 0, aServesFirst: false, constraints: [], params });

  it('measures the receive criterion in all six starts and leaves unknown criteria uncompared', () => {
    const rows = measureStartCriteria({ evaluations, A, B, params, aServesFirst: false, criteria: ['receive', 'attack', 'weakRotation'] });
    expect(rows.map((entry) => entry.ra0)).toEqual([...ROTATION_INDEXES]);
    for (const entry of rows) {
      expect(entry.cells.receive?.resolved).toBe(true);
      expect(entry.cells.attack?.compared).toBe(false);
      expect(entry.cells.weakRotation?.compared).toBe(false);
    }
  });
});

describe('parseStartCriteriaChoice (old choices)', () => {
  it('reads the old block criterion as the pairings', () => {
    expect(parseStartCriteriaChoice({ criteria: ['attack', 'block'], strategy: 'fixed' })).toEqual({ criteria: ['attack', 'pairings'], strategy: 'fixed' });
  });
});

describe('criteriaColumns', () => {
  const pair = (id: string, priority: 1 | 2 | 3): Constraint => ({ id, priority, kind: 'attack', role: 'attacker', myPlayerKey: 'a', theirPlayerKey: 'b' });
  const seek: Constraint = { id: 's', priority: 2, kind: 'seekServer', against: { weakestN: 2 }, myServerKey: 'x' };
  it('gives one column to each request of a ticked criterion, by priority, and one to the others', () => {
    const columns = criteriaColumns(['pairings', 'receive', 'server'], [pair('p2', 2), seek, pair('p1', 1)]);
    expect(columns.map((column) => column.id)).toEqual(['server'].map(() => 'request:s').concat(['receive', 'request:p1', 'request:p2']));
  });
  it('gives no column to a ticked criterion without request, nor to a request of a criterion not ticked', () => {
    expect(criteriaColumns(['pairings'], [seek])).toEqual([]);
  });
});

describe('measureStartCriteria with requests', () => {
  const params = createMatchupParams({ referenceCp: 0.6, shrinkageK: 0, efficiency: { serve: () => 0, receive: () => 0, attack: () => 0, block: () => 0 } });
  const A = buildTeamProfile([], {}, params);
  const B = buildTeamProfile([], {}, params);
  const constraints: Constraint[] = [{ id: 'q', priority: 1, kind: 'seekServer', against: { weakestN: 2 }, myServerKey: 'nobody' }];
  const evaluations = evaluateStarts({ A, B, rb0: 0, aServesFirst: true, constraints, params });
  it('puts a request in a column of its own, not compared when it cannot be measured', () => {
    const rows = measureStartCriteria({ evaluations, A, B, params, aServesFirst: true, criteria: ['server'], constraints });
    for (const entry of rows) {
      expect(entry.cells['request:q']?.resolved).toBe(false);
      expect(entry.cells['request:q']?.compared).toBe(false);
    }
  });
  it('keeps the lowest value as the best for a request to minimize', () => {
    const rows = [row(0, 0.5, ['request:a'], { 'request:a': { ...cell(1, true), minimize: true } }), row(1, 0.5, [], { 'request:a': { ...cell(4, false, -3), minimize: true } })];
    expect(suggestStart(rows, 'fixed')?.ra0).toBe(0);
  });
});
