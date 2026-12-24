// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { OpponentReport } from '@src/domain/opponent-report/types';
import { opponentReportFileName } from './opponent-report-pdf';

const named = (title: string) => ({ title, opponent: { name: 'Hollywood Blockers' } }) as unknown as OpponentReport;

describe('opponentReportFileName', () => {
  it('does not repeat a date the title has already', () => {
    const name = opponentReportFileName(named('24/12/2026 Hollywood Blockers'), '2026-12-24');
    expect(name).toBe('24-12-2026-hollywood-blockers.pdf');
  });
  it('adds the date when the title has none', () => {
    expect(opponentReportFileName(named('Hollywood Blockers'), '2026-12-24')).toBe('hollywood-blockers-2026-12-24.pdf');
  });
});
