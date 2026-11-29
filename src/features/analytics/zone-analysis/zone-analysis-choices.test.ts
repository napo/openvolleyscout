// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { createDefaultZoneAnalysisFilters, DEFAULT_ZONE_ANALYSIS_VALUES } from './zone-analysis';
import { sanitizeZoneAnalysisChoices, type ZoneAnalysisChoices } from './zone-analysis-choices';

const chosen: ZoneAnalysisChoices = {
  filters: {
    team: 'away', mode: 'served', grid: 6, phase: 'reception', setNumbers: [1, 3], rotations: [1, 6, 5], splitRotations: false,
    playerId: ['p1', 'p2'], roles: ['outside', 'opposite'], evaluations: ['#', '='],
  },
  values: ['blocked', 'killPct', 'efficiency', 'total'],
};

describe('zone analysis choices read from a shared link', () => {
  it('keeps every known choice as it was written', () => {
    expect(sanitizeZoneAnalysisChoices(chosen)).toEqual(chosen);
    expect(sanitizeZoneAnalysisChoices(JSON.parse(JSON.stringify(chosen)))).toEqual(chosen);
    const defaults = { filters: createDefaultZoneAnalysisFilters('home'), values: [...DEFAULT_ZONE_ANALYSIS_VALUES] };
    expect(sanitizeZoneAnalysisChoices(defaults)).toEqual(defaults);
    expect(sanitizeZoneAnalysisChoices({ ...chosen, filters: { ...chosen.filters, playerId: 'p9' } })?.filters.playerId).toBe('p9');
  });

  it('writes "draw together" only, and returns a copy with nothing but the known fields', () => {
    const separate = sanitizeZoneAnalysisChoices({ ...chosen, filters: { ...chosen.filters, splitRotations: true } });
    expect(separate?.filters).not.toHaveProperty('splitRotations');
    const extra = sanitizeZoneAnalysisChoices({ ...chosen, filters: { ...chosen.filters, onClick: 'x' }, html: '<b>' });
    expect(extra).toEqual(chosen);
    expect(extra?.filters.setNumbers).not.toBe(chosen.filters.setNumbers);
  });

  it('leaves the whole of it out when anything is unknown or malformed', () => {
    const withFilter = (patch: Record<string, unknown>) => sanitizeZoneAnalysisChoices({ ...chosen, filters: { ...chosen.filters, ...patch } });
    for (const raw of [undefined, null, 'x', 7, [], {}, { filters: chosen.filters }, { values: chosen.values }, { filters: [], values: chosen.values }]) {
      expect(sanitizeZoneAnalysisChoices(raw), JSON.stringify(raw)).toBeUndefined();
    }
    expect(sanitizeZoneAnalysisChoices({ ...chosen, values: ['total', 'totalPct', 'kills'] })).toBeUndefined();
    expect(sanitizeZoneAnalysisChoices({ ...chosen, values: ['total', 'totalPct', 'kills', 'aces'] })).toBeUndefined();
    expect(sanitizeZoneAnalysisChoices({ ...chosen, values: 'total' })).toBeUndefined();
    for (const patch of [
      { team: 'both' }, { mode: 'new' }, { grid: 12 }, { grid: '9' }, { phase: 'break' },
      { setNumbers: [0] }, { setNumbers: [1.5] }, { setNumbers: '1' }, { setNumbers: [1, 1] },
      { rotations: [7] }, { rotations: ['1'] }, { rotations: [1, 2, 3, 4, 5, 6, 1] },
      { roles: ['coach'] }, { evaluations: ['#', 'x'] }, { evaluations: null },
      { playerId: 5 }, { playerId: '' }, { playerId: ['ok', 3] }, { playerId: 'x'.repeat(500) }, { playerId: Array.from({ length: 200 }, (_, i) => `p${i}`) },
      { splitRotations: 'no' }, { splitRotations: 0 },
    ]) {
      expect(withFilter(patch), JSON.stringify(patch).slice(0, 60)).toBeUndefined();
    }
  });
});
