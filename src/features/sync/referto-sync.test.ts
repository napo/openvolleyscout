import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MatchReferto } from '@src/domain/match/referto';
import { parseItems } from '@src/vendor/referto/pdf-parser.js';
import { mapDataVolleyMatchToOvsProject } from '../import/mapping';
import { parseRefertoMatch } from '../import/parser/referto-parser';
import { mergeMetaJson } from './merge/meta-merge';
import { applyMetaJson, buildMetaJson } from './ovs-bundle/serializer/meta-json';

const fixture = JSON.parse(readFileSync(new URL('../import/parser/fixtures/referto-snug-items.json', import.meta.url), 'utf8'));
const data = parseItems(fixture.items, fixture.width, fixture.height);
const referto: MatchReferto = { version: 1, importedAt: '2026-12-03T10:00:00.000Z', parserTag: 'local', data };
const { project } = mapDataVolleyMatchToOvsProject(parseRefertoMatch(data), {});

describe('scoresheet attached to a match', () => {
  it('travels in the .ovs file', () => {
    const meta = JSON.parse(JSON.stringify(buildMetaJson({ ...project, referto })));
    expect(applyMetaJson(meta).referto).toEqual(referto);
  });

  it('a match without scoresheet stays without', () => {
    expect('referto' in buildMetaJson(project)).toBe(false);
  });

  it('is kept when only one device added it, and flagged when two added different ones', () => {
    const base = buildMetaJson(project);
    const withReferto = buildMetaJson({ ...project, referto });
    expect(mergeMetaJson(base, withReferto, base).merged.referto).toEqual(referto);
    expect(mergeMetaJson(base, base, withReferto).merged.referto).toEqual(referto);
    const other = buildMetaJson({ ...project, referto: { ...referto, importedAt: '2026-12-04T10:00:00.000Z' } });
    expect(mergeMetaJson(base, withReferto, other).conflicts.map((conflict) => conflict.path)).toContain('referto');
  });
});
