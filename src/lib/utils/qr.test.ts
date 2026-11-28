// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';

const encodes = vi.hoisted(() => ({ count: 0 }));
vi.mock('qrcode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('qrcode')>();
  return {
    ...actual,
    create: (...args: Parameters<typeof actual.create>) => {
      encodes.count += 1;
      return actual.create(...args);
    },
  };
});

import { buildQrSvg, QR_SVG_CACHE_LIMIT, qrSvgCacheSize } from './qr';

describe('buildQrSvg cache', () => {
  it('returns the same code for the same link without encoding it again', () => {
    const before = encodes.count;
    const first = buildQrSvg('https://example.org/#/player/cache-test');
    const second = buildQrSvg('https://example.org/#/player/cache-test');
    expect(first).toMatch(/^<svg/);
    expect(second).toBe(first);
    expect(encodes.count - before).toBe(1);
    // A link too long for a code stays null, also from the cache.
    const long = `https://example.org/${'a'.repeat(3000)}`;
    expect(buildQrSvg(long)).toBeNull();
    expect(buildQrSvg(long)).toBeNull();
  });

  it('keeps a bounded number of codes, dropping the one unused for longest', () => {
    const link = (index: number) => `https://example.org/#/bounded/${index}`;
    for (let index = 0; index < QR_SVG_CACHE_LIMIT; index += 1) buildQrSvg(link(index));
    // The first one is used again, so the second is now the oldest.
    buildQrSvg(link(0));
    for (let index = QR_SVG_CACHE_LIMIT; index < QR_SVG_CACHE_LIMIT + 20; index += 1) buildQrSvg(link(index));
    expect(qrSvgCacheSize()).toBe(QR_SVG_CACHE_LIMIT);
    const before = encodes.count;
    buildQrSvg(link(QR_SVG_CACHE_LIMIT + 19));
    buildQrSvg(link(0));
    expect(encodes.count).toBe(before);
    buildQrSvg(link(1));
    expect(encodes.count).toBe(before + 1);
  });
});
