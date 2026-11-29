// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createOpponentReport, type OpponentReport } from '@src/domain/opponent-report/types';
import { DEFAULT_RECEPTION_SYSTEM_BLOCK } from '@src/config/systems/reception-defaults';
import { en } from '@src/i18n/locales/en';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { computeOpponentReportMetrics } from './report-metrics';
import { collectSetterCallCodes, computeAttackingReportMetrics, computeSetterDistributionViews } from './attacking-metrics';
import { DEFAULT_THRESHOLDS } from './traffic-light';
import { buildReportView, buildSetterPooledCourtSvg, type ViewT } from './report-view';
import { bookletTextWidth, buildReportBooklet, placeBandCards } from './report-booklet';
import { buildBoardPieceCatalog, setterPieceId } from './board-pieces';
import { SETTER_POOLED_COURT_KEY, chosenSetterRotations, countedSetterRotations, setterRotationPresetOf } from './setter-rotations';
import type { SetterDistributionViewConfig } from '@src/domain/opponent-report/types';
import type { SetterReceptionBandMetrics } from './attacking-metrics';
import { buildReportMatchInputs } from './report-inputs';
import { expandSetterViews } from './split-views';
import type { AttackerVideoLink } from './attacker-video-links';

const t: ViewT = (key, params) => ((en as Record<string, string>)[key] ?? key).replace(/{{(\w+)}}/g, (_, name) => String(params?.[name] ?? name));
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

/** The demo match as the tactical report reads it, with Melodic Spikers as the studied team. */
function demo() {
  const bytes = readFileSync('public/samples/demo-melodic-spikers-hollywood-blockers.dvw');
  const parsed = parseDataVolleyFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { sourceName: 'demo.dvw' });
  const project = mapDataVolleyMatchToOvsProject(parsed, { sourceName: 'demo.dvw' }).project;
  const inputs = buildReportMatchInputs([{ project, side: 'home', faced: { name: project.awayTeam.name } }]);
  const metrics = computeOpponentReportMetrics(inputs, { minReceptions: DEFAULT_THRESHOLDS.minSample });
  const attacking = computeAttackingReportMetrics(inputs);
  const setterCallCodes = collectSetterCallCodes(inputs);
  const build = (setterViews?: OpponentReport['setterViews']) => {
    const report = createOpponentReport({ id: 'demo', title: 'Demo', opponent: { name: project.homeTeam.name }, matchIds: [project.metadata.id], now: 0 });
    report.setterViews = setterViews;
    const groups = setterViews?.length
      ? computeSetterDistributionViews(inputs, expandSetterViews(setterViews, (_field, value) => String(value), setterCallCodes), attacking.setters)
      : [];
    const viewOf = (setterLinks?: ReadonlyMap<string, AttackerVideoLink>, customGroups = groups) => (
      buildReportView(report, metrics, [], DEFAULT_THRESHOLDS, t, DEFAULT_RECEPTION_SYSTEM_BLOCK, attacking, new Map(), undefined, new Map(), { setter: setterLinks }, customGroups)
    );
    return { report, view: viewOf(), groups, viewOf };
  };
  return { inputs, attacking, setterCallCodes, build };
}

const setterPages = (report: OpponentReport, view: ReturnType<typeof buildReportView>, a4: boolean) => (
  buildReportBooklet(report, view, t, '', { a4, logo: null }).pages.filter((page) => page.includes(`>${t('opponentReportSheet_setter')} · `))
);

const { inputs, attacking, setterCallCodes, build } = demo();
const BACK_ROW: SetterDistributionViewConfig = { id: 'back', label: 'Back row', receptionBand: 'all', rotations: [1, 6, 5], rotationsTogether: true };
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const zoneTotals = (bands: readonly SetterReceptionBandMetrics[], field: 'attempts' | 'kills') => {
  const totals = new Map<number, number>();
  bands.forEach((band) => band.zones.forEach((zone) => totals.set(zone.zone, (totals.get(zone.zone) ?? 0) + zone[field])));
  return [...totals.entries()].sort((left, right) => left[0] - right[0]);
};

describe('rotation choices of a setter view', () => {
  it('reads the rotations in the order P1, P6, P5, P4, P3, P2 and takes none or all six as "all"', () => {
    expect(chosenSetterRotations({})).toEqual([]);
    expect(chosenSetterRotations({ rotations: [5, 1, 6, 6, 9] })).toEqual([1, 6, 5]);
    expect(chosenSetterRotations({ rotations: [1, 2, 3, 4, 5, 6] })).toEqual([]);
    expect(countedSetterRotations({})).toEqual([1, 6, 5, 4, 3, 2]);
    expect(countedSetterRotations({ rotations: [2, 4] })).toEqual([4, 2]);
    expect(setterRotationPresetOf([5, 6, 1])).toBe('backRow');
    expect(setterRotationPresetOf([2, 3, 4])).toBe('frontRow');
    expect(setterRotationPresetOf([1, 6])).toBeNull();
    expect(setterRotationPresetOf(undefined)).toBeNull();
  });
});

describe('setter distribution counted by rotation', () => {
  // The same match twice under two ids: every count doubles, the distinct matches are two.
  const twoMatches = [inputs[0], { ...inputs[0], matchId: 'second-match' }];
  const twice = computeAttackingReportMetrics(twoMatches);
  const compute = (views: SetterDistributionViewConfig[], matches = twoMatches, base = twice.setters) => computeSetterDistributionViews(matches, views, base)[0].views;

  it('gives the same result as before when a view has no rotation fields', () => {
    const [view] = compute([{ id: 'positive', label: 'Positive', receptionBand: 'positive' }]);
    expect('pooled' in view).toBe(false);
    expect(view.rotations.map((entry) => entry.rotation)).toEqual(twice.setters[0].rotations.map((entry) => entry.rotation));
    expect(view.rotations).toHaveLength(6);
    // A positive-reception view counts what the default positive band counts, rotation by rotation.
    view.rotations.forEach((entry, index) => {
      const base = twice.setters[0].rotations[index].positive;
      expect(entry.band.attempts).toBe(base.attempts);
      expect(entry.band.zones).toEqual(base.zones);
      expect(entry.band.topZone).toBe(base.topZone);
    });
  });

  it('keeps only the chosen rotations when they are drawn separately', () => {
    const [all, some] = compute([
      { id: 'all', label: 'All', receptionBand: 'all' },
      { id: 'some', label: 'Some', receptionBand: 'all', rotations: [5, 1, 6] },
    ]);
    expect(some.pooled).toBeUndefined();
    expect(some.rotations.map((entry) => entry.rotation)).toEqual([1, 5, 6]);
    expect(some.rotations).toEqual(all.rotations.filter((entry) => [1, 5, 6].includes(entry.rotation)));
  });

  it('sums the chosen rotations in one band: sets, zones, side-out and distinct matches', () => {
    const [separate, together] = compute([{ ...BACK_ROW, id: 'separate', rotationsTogether: false }, BACK_ROW]);
    const pooled = together.pooled!;
    const parts = separate.rotations.map((entry) => entry.band);
    expect(pooled.rotations).toEqual([1, 6, 5]);
    expect(parts).toHaveLength(3);
    expect(pooled.band.attempts).toBeGreaterThan(0);
    expect(pooled.band.attempts).toBe(sum(parts.map((band) => band.attempts)));
    expect(pooled.band.zones.map((zone) => [zone.zone, zone.attempts])).toEqual(zoneTotals(parts, 'attempts'));
    expect(pooled.band.zones.map((zone) => [zone.zone, zone.kills])).toEqual(zoneTotals(parts, 'kills'));
    expect(pooled.band.sideOut?.total).toBe(sum(parts.map((band) => band.sideOut?.total ?? 0)));
    expect(pooled.band.sideOut?.count).toBe(sum(parts.map((band) => band.sideOut?.count ?? 0)));
    // Two matches, not the six a sum of the three rotations would say.
    expect(parts.map((band) => band.matches)).toEqual([2, 2, 2]);
    expect(pooled.band.matches).toBe(2);
    // The most used zone and its share are read on the summed band.
    const top = [...pooled.band.zones].sort((left, right) => right.attempts - left.attempts || left.zone - right.zone)[0];
    expect(pooled.band.topZone).toBe(top.zone);
    expect(pooled.band.predictability).toMatchObject({ count: top.attempts, total: pooled.band.attempts });
    // The view still lists its rotations one by one.
    expect(together.rotations).toEqual(separate.rotations);
  });

  it('colours the summed court on the positive receptions of the same rotations', () => {
    const [together] = compute([{ ...BACK_ROW, receptionBand: 'negative' }]);
    const pooled = together.pooled!;
    const positives = twice.setters[0].rotations.filter((entry) => [1, 6, 5].includes(entry.rotation)).map((entry) => entry.positive);
    expect(pooled.positive.attempts).toBe(sum(positives.map((band) => band.attempts)));
    expect(pooled.positive.zones.map((zone) => [zone.zone, zone.attempts])).toEqual(zoneTotals(positives, 'attempts'));
    const top = [...zoneTotals(positives, 'attempts')].sort((left, right) => right[1] - left[1] || left[0] - right[0])[0];
    expect(pooled.preferredPositiveZone).toBe(top[0]);
    // The view itself counts the negative receptions only.
    expect(pooled.band.attempts).toBeLessThan(pooled.positive.attempts + pooled.band.attempts);
    expect(pooled.band.attempts).toBe(sum(together.rotations.map((entry) => entry.band.attempts)));
  });

  it('sums all six rotations when none is chosen', () => {
    const [together] = compute([{ id: 'all', label: 'All', receptionBand: 'all', rotationsTogether: true }]);
    expect(together.pooled!.rotations).toEqual([1, 6, 5, 4, 3, 2]);
    expect(together.rotations).toHaveLength(6);
    expect(together.pooled!.band.attempts).toBe(sum(together.rotations.map((entry) => entry.band.attempts)));
  });

  it('gives one summed band per base when the view is also split by base', () => {
    expect(setterCallCodes.length).toBeGreaterThan(1);
    const split = expandSetterViews([{ ...BACK_ROW, splitBy: 'setterCalls' }], (_field, value) => String(value), setterCallCodes);
    expect(split.map((view) => view.id)).toEqual(setterCallCodes.map((code) => `back~${code}`));
    const views = compute(split, inputs, attacking.setters);
    expect(views).toHaveLength(setterCallCodes.length);
    views.forEach((view, index) => {
      expect(view.config.setterCalls).toEqual([setterCallCodes[index]]);
      expect(view.pooled!.rotations).toEqual([1, 6, 5]);
      expect(view.pooled!.band.attempts).toBe(sum(view.rotations.map((entry) => entry.band.attempts)));
    });
    // Every set called with a base lands in exactly one of the bands.
    const [called] = compute([{ ...BACK_ROW, setterCalls: [...setterCallCodes] }], inputs, attacking.setters);
    expect(sum(views.map((view) => view.pooled!.band.attempts))).toBe(called.pooled!.band.attempts);
    expect(called.pooled!.band.attempts).toBeGreaterThan(0);
  });
});

describe('courts of a setter view on the board', () => {
  const pieceOf = (views: SetterDistributionViewConfig[], pieceEdits?: OpponentReport['pieceEdits']) => {
    const { report, view } = build(views);
    report.pieceEdits = pieceEdits;
    const band = view.setter.groups[0].bands[0];
    return { band, piece: buildBoardPieceCatalog(report, view, t).get(setterPieceId(view.setter.groups[0].player.key, band.key))! };
  };

  it('keeps one court per rotation with the keys P1 to P6 when the rotations are drawn separately', () => {
    const everyRotation = pieceOf([{ id: 'all', label: 'All', receptionBand: 'all' }]).piece;
    expect(everyRotation.courts!.map((court) => court.key)).toEqual(['P4', 'P3', 'P2', 'P5', 'P6', 'P1']);
    expect(everyRotation.courts!.map((court) => court.label)).toEqual(['P4', 'P3', 'P2', 'P5', 'P6', 'P1']);
    const backRow = pieceOf([{ ...BACK_ROW, rotationsTogether: undefined }]);
    expect(backRow.piece.courts!.map((court) => court.key)).toEqual(['P5', 'P6', 'P1']);
    expect(backRow.band.rotations).toEqual([1, 6, 5]);
    // The court of a rotation is the same drawing with or without the choice of rotations.
    expect(backRow.piece.courts!.find((court) => court.key === 'P6')!.svg).toBe(everyRotation.courts!.find((court) => court.key === 'P6')!.svg);
  });

  it('draws the chosen rotations together in one court, labelled "P1 + P6 + P5"', () => {
    const { band, piece } = pieceOf([BACK_ROW]);
    expect(band.courts).toHaveLength(1);
    expect(band.courts[0]).toMatchObject({ rotation: null, pooledRotations: [1, 6, 5] });
    expect(piece.courts).toHaveLength(1);
    expect(piece.courts![0].key).toBe(SETTER_POOLED_COURT_KEY);
    expect(piece.courts![0].key).toBe('pool');
    // The preset's name on the card, the rotations inside the court.
    expect(piece.courts![0].label).toBe('Setter back row (3 attackers)');
    expect(piece.courts![0].svg).toContain('>P1 + P6 + P5</text>');
    expect(piece.courts![0].svg).not.toContain('>P1</text>');
    expect(pieceOf([{ ...BACK_ROW, rotations: [6, 3] }]).piece.courts![0].label).toBe('P6 + P3');
    const allSix = pieceOf([{ ...BACK_ROW, rotations: undefined }]).piece.courts![0];
    expect(allSix.label).toBe('All rotations');
    expect(allSix.svg).toContain('>All rotations</text>');
  });

  it('keeps what the coach wrote on the summed court when the rotations change, and leaves it out of the edits of one rotation', () => {
    const edits = { 'setter:PLAYER:back': { courtSamples: { pool: 'COACH ON THE SUM', P1: 'COACH ON P1' } } };
    const key = build([BACK_ROW]).view.setter.groups[0].player.key;
    const pieceEdits = { [`setter:${key}:back`]: edits['setter:PLAYER:back'] };
    expect(pieceOf([BACK_ROW], pieceEdits).piece.courts![0].sample).toBe('COACH ON THE SUM');
    expect(pieceOf([{ ...BACK_ROW, rotations: [4, 3, 2] }], pieceEdits).piece.courts![0].sample).toBe('COACH ON THE SUM');
    const separate = pieceOf([{ ...BACK_ROW, rotationsTogether: false }], pieceEdits).piece.courts!;
    expect(separate.find((court) => court.key === 'P1')!.sample).toBe('COACH ON P1');
    expect(separate.map((court) => court.sample)).not.toContain('COACH ON THE SUM');
  });

  it('names at most three attackers in a bubble of the summed court and counts the others', () => {
    const player = (jersey: string, attempts: number) => ({ player: { key: jersey, jersey, name: `Player ${jersey}` }, attempts, kills: 0, matches: 1 });
    const crowded: SetterReceptionBandMetrics = {
      attempts: 20,
      matches: 1,
      zones: [
        { zone: 4, attempts: 15, kills: 3, matches: 1, players: [player('2', 1), player('7', 6), player('9', 4), player('12', 3), player('15', 1)] },
        { zone: 2, attempts: 5, kills: 1, matches: 1, players: [player('3', 2), player('8', 3)] },
      ],
    };
    const svg = buildSetterPooledCourtSvg([1, 6, 5], crowded, crowded, 4, t);
    const zone4 = svg.match(/<g data-attack-zone="4">.*?<\/g>/)![0];
    // Most sets first: 7, 9, 12; then the two left out.
    expect([...zone4.matchAll(/font-weight="bold"[^>]*>([^<]*)<\/text>/g)].map((match) => match[1])).toEqual(['7 | 9', '12 +2']);
    expect(zone4).toContain('<title>Zone 4: 7 | 9 | 12 | 2 | 15,');
    const zone2 = svg.match(/<g data-attack-zone="2">.*?<\/g>/)![0];
    expect([...zone2.matchAll(/font-weight="bold"[^>]*>([^<]*)<\/text>/g)].map((match) => match[1])).toEqual(['8 | 3']);

    // In the report the ones left out are named in the text under the court.
    const { groups, viewOf } = build([BACK_ROW]);
    groups[0].views[0].pooled!.band = crowded;
    expect(viewOf(undefined, groups).setter.groups[0].bands[0].courts[0].sample).toContain('Zone 4 +2: 2, 15');
  });

  it('gives no video link to a view that keeps only some rotations', () => {
    const link: AttackerVideoLink = { url: 'https://example.org/#/player/x', expiresAt: 1, clips: 2, skill: 'set' };
    const bandOf = (view: SetterDistributionViewConfig) => {
      const built = build([view]);
      const links = new Map([[`${built.view.setter.groups[0].player.key}:positive`, link]]);
      return built.viewOf(links).setter.groups[0].bands[0];
    };
    const positive: SetterDistributionViewConfig = { id: 'positive', label: 'Positive', receptionBand: 'positive' };
    expect(bandOf(positive).videoLink).toEqual(link);
    // All six rotations in one court: the clips of every rotation are still the right ones.
    expect(bandOf({ ...positive, rotationsTogether: true }).videoLink).toEqual(link);
    expect(bandOf({ ...positive, rotations: [1, 6, 5] }).videoLink).toBeUndefined();
    expect(bandOf({ ...positive, rotations: [1, 6, 5], rotationsTogether: true }).videoLink).toBeUndefined();
  });
});

describe('setter pages of a report without rotation choices', () => {
  // Pinned on the release before the rotation filter (0.54.0). If these pages change on purpose
  // (a new legend, another footer), print the new values and check the pages by eye first.
  it('prints the same pages as before the rotation filter existed', () => {
    const plain = build();
    const custom = build([
      { id: 'positive', label: 'Positive', receptionBand: 'positive' },
      { id: 'negative', label: 'Negative', receptionBand: 'negative' },
      { id: 'view-3', label: 'Jump float', receptionBand: 'all', serveTypes: ['jump_float'] },
    ]);
    const hashes = [plain, custom].flatMap(({ report, view }) => [false, true].map((a4) => {
      // The page number depends on the other sheets of the report: left out of the comparison.
      const pages = setterPages(report, view, a4).map((page) => page.replace(/>\d+ \/ \d+</g, '>n / n<'));
      return `${pages.length}:${sha(pages.join('\n'))}`;
    }));
    expect(hashes).toEqual([
      '1:87423dd13fa69b834529697c497910a5c79757e67ce7caf8bb4a40841cf60905',
      '1:fc29fe9c013de747fdb46c30aad515a7ef35709b8c27102cc9bf798e5996210a',
      '2:9fd516ed15fdc0e37a84eb5238563123b49d5aa1eaf20e23be3da9a79c61a2d4',
      '2:7a28475ad7c744db1fb0a07a954da46cd22f792458b5f5f1faf9ec340c1f1093',
    ]);
  });
});

describe('setter pages with rotations summed or chosen', () => {
  it('places bands of six courts as always: two rows each, two bands a page', () => {
    const slots = placeBandCards([...Array(6).fill('a'), ...Array(6).fill('b'), ...Array(6).fill('c')], 3, 4);
    expect(slots.map((slot) => slot.page)).toEqual([...Array(12).fill(0), ...Array(6).fill(1)]);
    expect(slots.map((slot) => slot.row)).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 0, 0, 0, 1, 1, 1]);
    expect(slots.map((slot) => slot.headings)).toEqual([...Array(6).fill(1), ...Array(6).fill(2), ...Array(6).fill(1)]);
    expect(slots.flatMap((slot, index) => (slot.bandStart ? [index] : []))).toEqual([0, 6, 12]);
  });

  it('puts bands of one court side by side, a band of several courts on rows of its own, and keeps a band on one page', () => {
    // Four summed courts, a band of three rotations, two summed courts, then a band of six that no longer fits.
    const slots = placeBandCards(['a', 'b', 'c', 'd', 'e', 'e', 'e', 'f', 'g', ...Array(6).fill('h')], 3, 4);
    expect(slots.slice(0, 9).map((slot) => `${slot.row}:${slot.col}`)).toEqual(['0:0', '0:1', '0:2', '1:0', '2:0', '2:1', '2:2', '3:0', '3:1']);
    expect(slots.slice(0, 9).map((slot) => slot.headings)).toEqual([1, 1, 1, 2, 3, 3, 3, 4, 4]);
    expect(slots.slice(0, 9).every((slot) => slot.page === 0)).toBe(true);
    expect(slots.slice(9).map((slot) => `${slot.page}:${slot.row}:${slot.col}`)).toEqual(['1:0:0', '1:0:1', '1:0:2', '1:1:0', '1:1:1', '1:1:2']);
    expect(slots.filter((slot) => slot.bandStart)).toHaveLength(8);
    // The parts of a view drawn separately (one court per base) start on a row of their own.
    const perBase = placeBandCards(['back~K1', 'back~K2', 'front~K1', 'front~K2', 'front~K7', 'front~KC', 'other', 'another'], 3, 4);
    expect(perBase.map((slot) => `${slot.row}:${slot.col}`)).toEqual(['0:0', '0:1', '1:0', '1:1', '1:2', '2:0', '3:0', '3:1']);
    // Up to twelve summed courts on a page.
    const twelve = placeBandCards(Array.from({ length: 13 }, (_, index) => `band-${index}`), 3, 4);
    expect(twelve.filter((slot) => slot.page === 0)).toHaveLength(12);
    expect(twelve[12]).toMatchObject({ page: 1, row: 0, col: 0, headings: 1, bandStart: true });
  });

  it('prints one summed court per base in rows, each under its own heading, with nothing on top of anything else', () => {
    const { report, view } = build([{ ...BACK_ROW, splitBy: 'setterCalls' }]);
    // Seven bands of one court: three rows on one page.
    const [first] = view.setter.groups[0].bands;
    view.setter.groups[0].bands = Array.from({ length: 7 }, (_, index) => ({ ...first, key: `back~B${index}`, title: `Back row · Base number ${index}` }));
    report.setterViews = [{ ...BACK_ROW, splitBy: 'setterCalls' }];
    for (const a4 of [false, true]) {
      const pages = setterPages(report, view, a4);
      expect(pages, `a4=${a4}`).toHaveLength(1);
      const page = pages[0];
      const courts = [...page.matchAll(/<g transform="translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)"><svg[^>]*viewBox="0 0 240 270"/g)]
        .map((match) => ({ x: Number(match[1]), y: Number(match[2]), width: 240 * Number(match[3]), height: 270 * Number(match[3]) }));
      expect(courts).toHaveLength(7);
      const headings = [...page.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="8" font-weight="bold"[^>]*>(Back row · Base number \d)<\/text>/g)]
        .map((match) => ({ x: Number(match[1]), y: Number(match[2]), text: match[3] }));
      // One heading per band, in order, each above its own court and in its own column.
      expect(headings.map((heading) => heading.text)).toEqual(Array.from({ length: 7 }, (_, index) => `Back row · Base number ${index}`));
      const step = headings[1].x - headings[0].x, columnWidth = step - 10;
      courts.forEach((court, index) => {
        const row = Math.floor(index / 3), column = index % 3;
        const heading = headings[index];
        expect(heading.x, `a4=${a4} heading ${index} column`).toBeCloseTo(headings[0].x + column * step, 5);
        expect(heading.y, `a4=${a4} heading ${index} row`).toBe(headings[row * 3].y);
        // The court sits in the column of its heading, below it, level with the courts of its row.
        expect(court.x).toBeGreaterThanOrEqual(heading.x - 1e-6);
        expect(court.x + court.width).toBeLessThanOrEqual(heading.x + columnWidth + 1e-6);
        expect(court.y, `a4=${a4} court ${index} row`).toBe(courts[row * 3].y);
        expect(heading.y).toBeLessThan(court.y);
        // A row starts below the courts of the row above, heading included.
        if (row > 0) expect(heading.y - 8).toBeGreaterThan(courts[(row - 1) * 3].y + courts[0].height);
        // The heading stays within its column.
        expect(bookletTextWidth(heading.text, 8)).toBeLessThan(columnWidth);
      });
      // Three rows on the page: the courts need the room, and each says its rotations itself.
      expect(page).not.toContain('Setter back row');
      expect(page.match(/>P1 \+ P6 \+ P5<\/text>/g)).toHaveLength(7);
      // The cards stay above the footer.
      const pageHeight = Number(page.match(/viewBox="0 0 [\d.]+ ([\d.]+)"/)![1]);
      expect(Math.max(...courts.map((court) => court.y + court.height))).toBeLessThan(pageHeight - 37);
    }
  });

  it('titles a summed court with the name of its rotations while the page has room', () => {
    const { report, view } = build([BACK_ROW, { ...BACK_ROW, id: 'front', label: 'Front row', rotations: [4, 3, 2] }, { ...BACK_ROW, id: 'two', label: 'Two', rotations: [1, 4] }]);
    for (const a4 of [false, true]) {
      const [page] = setterPages(report, view, a4);
      const words = [...page.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]).join(' ');
      expect(words).toContain(a4 ? 'Setter back row (3 attackers)' : 'Setter back row (3');
      expect(words).toContain(a4 ? 'Setter front row (2 attackers)' : 'Setter front row (2');
      expect(page.match(/>P1 \+ P4<\/text>/g)).toHaveLength(2); // The card title and the label in the court.
    }
  });

  it('writes a long heading of a summed court on two lines within its column, keeping the base at its end', () => {
    const { report, view } = build([BACK_ROW]);
    const [first] = view.setter.groups[0].bands;
    const title = (code: string) => `Distribution after a good reception · ${code}`;
    view.setter.groups[0].bands = ['K1', 'K2', 'K7'].map((code) => ({ ...first, key: `back~${code}`, title: title(code) }));
    report.setterViews = [{ ...BACK_ROW, splitBy: 'setterCalls' }];
    const [page] = setterPages(report, view, false);
    const drawn = [...page.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="8" font-weight="bold"[^>]*>([^<]*)<\/text>/g)]
      .map((match) => ({ x: Number(match[1]), y: Number(match[2]), text: match[3] }))
      .filter((line) => /Distribution|reception|· K/.test(line.text));
    // Two lines per heading, nothing cut: the three bases are all there.
    expect(drawn).toHaveLength(6);
    expect(drawn.map((line) => line.text).join(' ')).not.toContain('…');
    expect(drawn.filter((line) => /· K[127]$/.test(line.text)).map((line) => line.text.slice(-2))).toEqual(['K1', 'K2', 'K7']);
    const columns = [...new Set(drawn.map((line) => line.x))];
    expect(columns).toHaveLength(3);
    const columnWidth = columns[1] - columns[0] - 10;
    drawn.forEach((line) => expect(bookletTextWidth(line.text, 8)).toBeLessThanOrEqual(columnWidth));
    // The second line sits right above the card, the first one 9 points higher, and the courts start below both.
    const courtTop = Math.min(...[...page.matchAll(/<g transform="translate\([\d.]+ ([\d.]+)\) scale\([\d.]+\)"><svg[^>]*viewBox="0 0 240 270"/g)].map((match) => Number(match[1])));
    expect(new Set(drawn.map((line) => line.y)).size).toBe(2);
    expect(Math.max(...drawn.map((line) => line.y)) - Math.min(...drawn.map((line) => line.y))).toBe(9);
    expect(Math.max(...drawn.map((line) => line.y))).toBeLessThan(courtTop);

    // Longer than two lines: the second one ends with an ellipsis.
    const endless = 'A view with a name so long that it would need three or four lines above a card that is only one column wide';
    view.setter.groups[0].bands = [{ ...first, key: 'one', title: endless }, { ...first, key: 'two', title: endless }, { ...first, key: 'three', title: endless }];
    report.setterViews = [BACK_ROW];
    const cut = [...setterPages(report, view, false)[0].matchAll(/font-size="8" font-weight="bold"[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]).filter((line) => /view|name|lines|card|column|…/.test(line));
    expect(cut).toHaveLength(6);
    expect(cut.filter((line) => line.endsWith('…'))).toHaveLength(3);
  });
});
