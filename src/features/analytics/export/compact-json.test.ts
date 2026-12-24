// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { deflateSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { bytesToBase64Url } from '@src/features/analysis/video/youtube-share-link';
import { createDefaultAdvancedFilters } from '../filters/advanced-filters';
import { COMPACT_DICTIONARY_V4 } from './compact-dictionary';
import { packJson, unpackJson } from './compact-json';
import { decodeSharedStats } from './stats-share-link';

const roundTrip = (value: unknown) => unpackJson(JSON.parse(JSON.stringify(packJson(value as Parameters<typeof packJson>[0]))));

describe('compact writing of the shared data', () => {
  it('gives back exactly what it was given', () => {
    const value = {
      text: 'à "quoted"', none: null, yes: true, empty: [], emptyObject: {}, zero: 0, negative: -7, tiny: 1e-9,
      rate: 8 / 21, minus: -5 / 13, pi: 3.141592653589793, tenth: 0.1, big: 123456.789,
      same: [2, 2, 2], one: [5], mixed: [1, 'a', null, [1, 2], { a: 1 }], lists: [[], []], blanks: [{}, {}],
      rows: [{ id: 1, serve: { total: 4, rate: 1 / 4 } }, { id: 2, serve: { total: 0, rate: null } }],
      uneven: [{ id: 1 }, { id: 2, extra: true }], order: [{ a: 1, b: 2 }, { b: 2, a: 1 }],
    };
    expect(roundTrip(value)).toEqual(value);
    expect(JSON.stringify(roundTrip(value))).toBe(JSON.stringify(value));
  });

  it('refuses malformed and oversized data', () => {
    for (const bad of [null, [], [[], [9, 1]], [[], [1, 0]], [[['a']], [1, 0]], [[['__proto__']], [1, 0, 1]], [[], [3, 1, 0]], [[], { a: 1 }], [[['a', 'b']], [2, 0, [0, 1], [0]]], [[], [4, 1e9, 0]], [[], [4, 2, [0]]]]) {
      expect(() => unpackJson(bad), JSON.stringify(bad)).toThrow();
    }
  });

  it('the starting text of version 4 never changes: links already sent need it', () => {
    expect(createHash('sha256').update(COMPACT_DICTIONARY_V4).digest('hex')).toBe('5e25428c2d558ff0686ef31db4e9b23211a61cd848bd97b7ca71ad3bcb01e138');
  });

  it('links written as version 3 keep opening', () => {
    const wire = { report: { homeTabellino: {}, awayTabellino: {}, setSummaries: [], bottomSummaryBlocks: [] }, filters: createDefaultAdvancedFilters(), selectedPlayerIds: [] };
    const payload = `3.${bytesToBase64Url(deflateSync(strToU8(JSON.stringify(['r', 'Report', 'A - B', 4070908800, 0, wire])), { level: 9 }))}`;
    expect(decodeSharedStats(payload)).toMatchObject({ version: 3, tabId: 'report', title: 'Report' });
  });
});
