// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { OpponentReportArrowShape } from '@src/domain/opponent-report/types';
import { arrowStrokeAttrs } from './tactical-board';

const arrow = (extra: Partial<OpponentReportArrowShape> = {}): OpponentReportArrowShape => ({
  id: 'a', kind: 'arrow', team: 'opponent', x1: 10, y1: 10, x2: 50, y2: 50, ...extra,
} as OpponentReportArrowShape);

describe('arrow dashes', () => {
  it('a plain arrow is solid, a chosen dash is drawn, a movement arrow is dashed by itself', () => {
    expect(arrowStrokeAttrs(arrow())).toBe('');
    expect(arrowStrokeAttrs(arrow({ dash: '4 3' }))).toContain('stroke-dasharray="4 3"');
    expect(arrowStrokeAttrs(arrow({ variant: 'move' }))).toContain('stroke-dasharray="4 3"');
  });

  it('"none" makes even a movement arrow solid and keeps its other style', () => {
    const attrs = arrowStrokeAttrs(arrow({ variant: 'move', dash: 'none' }));
    expect(attrs).not.toContain('stroke-dasharray');
    expect(attrs).toContain('stroke-opacity="0.85"');
  });
});
