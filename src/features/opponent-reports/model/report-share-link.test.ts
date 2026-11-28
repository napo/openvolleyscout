import { describe, expect, it } from 'vitest';
import { encodeSharedReport, decodeSharedReport, isSharedReportExpired, buildSharedReportUrl, type SharedTacticalReport } from './report-share-link';
import { buildQrSvg } from '@src/lib/utils/qr';
import { fitBookletCourt } from './report-booklet';
const report: SharedTacticalReport = { title: 'P1 <11> 日本語', pages: ['<svg xmlns="http://www.w3.org/2000/svg"><text>Serve</text></svg>'], links: [{ label: 'Reception', url: 'https://example.org/#/player/1.test', expiresAt: 5000 }], expiresAt: 10000 };
describe('shared tactical report snapshots', () => {
  it('round-trips standalone pages, optional video links, Unicode and expiry', () => {
    expect(decodeSharedReport(encodeSharedReport(report))).toEqual(report);
    expect(buildSharedReportUrl('https://example.org/ovs/#/old', report)).toContain('https://example.org/ovs/#/tactical-report/1.');
    expect(isSharedReportExpired(report, 9999)).toBe(false);
    expect(isSharedReportExpired(report, 10001)).toBe(true);
  });
  it('rejects malformed, future, empty and oversized links', () => {
    expect(decodeSharedReport('2.abcd')).toBeNull();
    expect(decodeSharedReport('1.abcd')).toBeNull();
    expect(decodeSharedReport(encodeSharedReport({ ...report, pages: [] }))).toBeNull();
    expect(() => encodeSharedReport({ ...report, pages: ['<svg>' + 'x'.repeat(2_000_000) + '</svg>'] })).toThrow();
  });
  it('rejects script links and non-SVG documents', () => {
    expect(decodeSharedReport(encodeSharedReport({ ...report, links: [{ label: 'bad', url: 'javascript:alert(1)', expiresAt: 1 }] }))).toBeNull();
    expect(decodeSharedReport(encodeSharedReport({ ...report, pages: ['<script>alert(1)</script>'] }))).toBeNull();
  });
  it('writes the club logo once even when every page shows it, and puts it back in each page', () => {
    // A logo of about 30 000 characters on 15 pages would outgrow the link if repeated.
    const logo = `data:image/png;base64,${Array.from({ length: 30_000 }, (_, i) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'[(i * 7919) % 64]).join('')}`;
    const page = (n: number) => `<svg xmlns="http://www.w3.org/2000/svg"><image href="${logo}" x="1" y="1" width="52" height="52"/><text>Page ${n}</text></svg>`;
    const withLogo = { ...report, pages: Array.from({ length: 15 }, (_, i) => page(i + 1)) };
    const payload = encodeSharedReport(withLogo);
    expect(payload.length).toBeLessThan(60_000);
    expect(decodeSharedReport(payload)).toEqual(withLogo);
  });
  it('drops a picture of the link that is not a PNG or JPEG', () => {
    const page = '<svg xmlns="http://www.w3.org/2000/svg"><image href="ovs-image:0"/></svg>';
    const decoded = decodeSharedReport(encodeSharedReport({ ...report, pages: [page] }));
    expect(decoded?.pages[0]).toBe(page);
  });
  it('writes a video QR code as a pointer to its link and draws it again for the reader', () => {
    // 28 video cards, as in a report on a match with video: each code is a drawing of about 100 000
    // characters, so written in full they outgrow the link.
    const links = Array.from({ length: 28 }, (_, i) => ({ label: `Attacker ${i + 1}`, url: `https://example.org/#/player/${i}.${'abcdefghij'.repeat(85)}${i}`, expiresAt: 5000 }));
    const page = (from: number) => `<svg xmlns="http://www.w3.org/2000/svg">${links.slice(from, from + 4).map((link, i) => fitBookletCourt(buildQrSvg(link.url)!, 300, 40 + i * 120, 26, 26, `p${from}c${i}qr`)).join('')}<text>Page</text></svg>`;
    const withCodes = { ...report, links, pages: Array.from({ length: 7 }, (_, i) => page(i * 4)) };
    expect(withCodes.pages.join('').length).toBeGreaterThan(2_000_000);
    const payload = encodeSharedReport(withCodes);
    expect(payload.length).toBeLessThan(30_000);
    // The reader gets the same pages, codes included.
    expect(decodeSharedReport(payload)).toEqual(withCodes);
  });
  it('keeps in full a code whose link is not among the video links', () => {
    const code = buildQrSvg('https://example.org/#/elsewhere')!;
    const withStray = { ...report, pages: [`<svg xmlns="http://www.w3.org/2000/svg">${code}</svg>`] };
    expect(decodeSharedReport(encodeSharedReport(withStray))).toEqual(withStray);
  });
  it('ignores a code pointer to a link that does not exist', () => {
    const forged = { ...report, pages: ['<svg xmlns="http://www.w3.org/2000/svg"><svg xmlns="http://www.w3.org/2000/svg" data-ovs-qr="7"/></svg>'] };
    expect(decodeSharedReport(encodeSharedReport(forged))?.pages[0]).not.toContain('<path');
  });
});
