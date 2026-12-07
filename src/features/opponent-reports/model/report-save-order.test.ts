// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { hasPendingReportSave, trackReportSave, whenReportSavesSettle } from './report-save-order';

const later = (ms: number, run: () => void): Promise<void> => new Promise((resolve) => { setTimeout(() => { run(); resolve(); }, ms); });

describe('report save order', () => {
  it('a read that waits comes after a save started in the same tick', async () => {
    const log: string[] = [];
    // The save is only queued, as the pages do: its write starts some microtasks later.
    trackReportSave('a', Promise.resolve().then(() => later(5, () => log.push('saved'))));
    const read = whenReportSavesSettle('a').then(() => log.push('read'));
    expect(hasPendingReportSave('a')).toBe(true);
    await read;
    expect(log).toEqual(['saved', 'read']);
    expect(hasPendingReportSave('a')).toBe(false);
  });

  it('waits for every save of the report, also one started while waiting, and not for other reports', async () => {
    const log: string[] = [];
    trackReportSave('a', later(5, () => log.push('first')));
    trackReportSave('b', later(60, () => log.push('other report')));
    const read = whenReportSavesSettle('a').then(() => log.push('read'));
    trackReportSave('a', later(15, () => log.push('second')));
    await read;
    expect(log).toEqual(['first', 'second', 'read']);
    await whenReportSavesSettle('b');
  });

  it('a failed save releases the readers, and nothing pending resolves at once', async () => {
    trackReportSave('c', Promise.reject(new Error('disk full')));
    await expect(whenReportSavesSettle('c')).resolves.toBeUndefined();
    await expect(whenReportSavesSettle('never-saved')).resolves.toBeUndefined();
  });
});
