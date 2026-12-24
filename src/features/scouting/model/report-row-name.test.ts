// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { getReportRowName } from './match-stats';

describe('getReportRowName', () => {
  it('translates the row of the touches without an athlete and leaves the names alone', () => {
    expect(getReportRowName('Home unassigned', 'Senza atleta')).toBe('Senza atleta');
    expect(getReportRowName('Away unassigned', 'Senza atleta')).toBe('Senza atleta');
    expect(getReportRowName('Mallory Grace McCage', 'Senza atleta')).toBe('Mallory Grace McCage');
  });
});
