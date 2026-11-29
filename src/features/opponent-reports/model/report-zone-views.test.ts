// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createOpponentReport, type OpponentReport, type ReportZoneViewConfig } from '@src/domain/opponent-report/types';
import type { MatchEvent } from '@src/domain/events/types';
import type { MatchRosterPlayer } from '@src/domain/match/types';
import type { BallTouch } from '@src/domain/touch/types';
import type { RallyStats, RotationNumber } from '@src/features/scouting/model/match-stats';
import { buildProjectMatchStats } from '@src/features/scouting/model/project-match-stats';
import { getMatchCodeTables } from '@src/domain/match/code-tables';
import { resolveRoleGroup } from '@src/components/player-role/player-role';
import {
  ZONE_ANALYSIS_VALUES,
  computeZoneAnalysis,
  extractZoneAnalysisAttacks,
  filterZoneAnalysisAttacks,
  type ZoneAnalysisResult,
} from '@src/features/analytics/zone-analysis/zone-analysis';
import { DEFAULT_RECEPTION_SYSTEM_BLOCK } from '@src/config/systems/reception-defaults';
import { en } from '@src/i18n/locales/en';
import { mapDataVolleyMatchToOvsProject, parseDataVolleyFile } from '@src/features/import';
import { computeOpponentReportMetrics, toReportPlayer, type ReportMatchInput } from './report-metrics';
import { computeAttackingReportMetrics } from './attacking-metrics';
import { DEFAULT_THRESHOLDS } from './traffic-light';
import { buildReportView, type ViewT } from './report-view';
import { bookletTextWidth, buildReportBooklet } from './report-booklet';
import { applyReportZoneViews, buildBoardPieceCatalog, resolveBoardPieces } from './board-pieces';
import { buildReportMatchInputs } from './report-inputs';
import {
  REPORT_ZONE_VALUES,
  ZONES_POOLED_COURT_KEY,
  buildReportZoneView,
  collectReportZoneOptions,
  computeReportZoneCourts,
  defaultReportZoneViews,
  readReportZoneViews,
  reportZoneViewAutoLabel,
  reportZoneViewFilters,
  zonesPieceId,
} from './report-zones';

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
  const build = (patch: Partial<OpponentReport> = {}) => {
    const report: OpponentReport = { ...createOpponentReport({ id: 'demo', title: 'Demo', opponent: { name: project.homeTeam.name }, matchIds: [project.metadata.id], now: 0 }), ...patch };
    report.booklet = { ...report.booklet!, includeZones: true };
    const zones = buildReportZoneView(inputs, t, report.zoneViews);
    const view = buildReportView(report, metrics, [], DEFAULT_THRESHOLDS, t, DEFAULT_RECEPTION_SYSTEM_BLOCK, attacking, new Map(), undefined, new Map(), {}, [], [], zones);
    return { report, view };
  };
  return { project, inputs, build };
}

const zonePages = (report: OpponentReport, view: ReturnType<typeof buildReportView>, a4: boolean) => (
  buildReportBooklet(report, view, t, '', { a4, logo: null }).pages
    .filter((page) => page.includes(`>${t('opponentReportSheet_zones')} - `))
    // The page number depends on the other sheets of the report: left out of the comparison.
    .map((page) => page.replace(/>\d+ \/ \d+</g, '>n / n<'))
);

const { project, inputs, build } = demo();
const pinned = (report: OpponentReport, view: ReturnType<typeof buildReportView>) => {
  const pages = [false, true].map((a4) => { const found = zonePages(report, view, a4); return `${found.length}:${sha(found.join('\n'))}`; });
  const catalog = buildBoardPieceCatalog(report, view, t);
  const pieces = ['zones:reception', 'zones:transition'].map((id) => {
    const piece = catalog.get(id)!;
    return `${piece.title}|${piece.courts!.map((court) => `${court.key}=${court.label}`).join(',')}|${sha(JSON.stringify(piece))}`;
  });
  return [...pages, ...pieces];
};
// Pinned on the release before the zone views (0.55.0). If these pages change on purpose
// (a new legend, another footer), print the new values and check the pages by eye first.
const PINNED_DEFAULTS = [
  '2:c1fc6ace427ea9139233cebcaec019e47b0c0f01d9475f179cf952787128ea58',
  '3:a192452264efe819fcb5cdeabc56acc5e6b354ce14dd5ca7caf037193b36d5f3',
  'Zone analysis - After reception|P4=P4,P3=P3,P2=P2,P5=P5,P6=P6,P1=P1|171a5f2c769f6090e435b3e0f18b6a72e5f18047c3b7710f890799f222890975',
  'Zone analysis - Transition|P4=P4,P3=P3,P2=P2,P5=P5,P6=P6,P1=P1|09ae441d3e407aeb9e1c1017773bb4277b07c687d5a6d3d91c5526d2369efbc1',
];

const BACK_ROW: ReportZoneViewConfig = { id: 'back', label: 'Back row', phase: 'all', mode: 'classic', grid: 9, rotations: [1, 6, 5], rotationsTogether: true };
const pieceOf = (zoneViews: ReportZoneViewConfig[] | undefined, id: string, pieceEdits?: OpponentReport['pieceEdits']) => {
  const { report, view } = build({ zoneViews, pieceEdits });
  return { report, view, piece: buildBoardPieceCatalog(report, view, t).get(id) };
};

describe('zone analysis pages of a report without zone views', () => {
  it('prints the same pages and the same board pieces as before the zone views existed', () => {
    const { report, view } = build();
    expect(pinned(report, view)).toEqual(PINNED_DEFAULTS);
  });

  it('prints the same again when the stored views are empty or none of them can be read', () => {
    for (const zoneViews of [[], [{ id: 'x' }], 'nonsense', [null, 7, { id: 'bad id!', label: 'x', phase: 'all', mode: 'classic', grid: 9 }]]) {
      const { report, view } = build({ zoneViews: zoneViews as never });
      expect(pinned(report, view), JSON.stringify(zoneViews)).toEqual(PINNED_DEFAULTS);
    }
  });

  it('keeps applying what the coach edited on the default pieces', () => {
    const pieceEdits: OpponentReport['pieceEdits'] = {
      'zones:reception': { title: 'COACH TITLE', subtitle: 'COACH LEGEND', note: 'COACH NOTE', courtSamples: { P4: 'COACH CAPTION P4' }, courtRotations: { P1: 180 } },
    };
    const { report, view, piece } = pieceOf(undefined, 'zones:reception', pieceEdits);
    expect(piece).toMatchObject({ title: 'COACH TITLE', subtitle: 'COACH LEGEND', note: 'COACH NOTE', isModified: true });
    expect(piece!.courts!.find((court) => court.key === 'P4')!.sample).toBe('COACH CAPTION P4');
    expect(piece!.courts!.find((court) => court.key === 'P1')!.svg).toContain('rotate(180)');
    expect(piece!.courts!.find((court) => court.key === 'P3')!.svg).not.toContain('rotate(180)');
    for (const a4 of [false, true]) {
      // The page takes the coach's title, and carries the caption she wrote under P4.
      const printed = buildReportBooklet(report, view, t, '', { a4, logo: null }).pages.filter((page) => page.includes('>COACH TITLE<'));
      expect(printed.length, `a4=${a4}`).toBeGreaterThan(0);
      expect(printed.join(''), `a4=${a4}`).toContain('COACH CAPTION P4');
    }
    // A board selection and a copy of the piece keep working.
    const selected = build({ boardPieceIds: ['zones:transition', 'zones:reception-copy'], pieceCopies: { 'zones:reception-copy': 'zones:reception' }, pieceEdits: { 'zones:reception-copy': { title: 'THE COPY' } } });
    const pages = buildReportBooklet(selected.report, selected.view, t, '', { logo: null }).pages;
    expect(pages.some((page) => page.includes('>Zone analysis - Transition<'))).toBe(true);
    const copy = pages.find((page) => page.includes('>THE COPY<'))!;
    // The copy is the reception page under another title: its six courts, the sheet's legend.
    expect(copy.match(/<g data-zone="4">/g)).toHaveLength(6);
    expect(copy).toContain(t('opponentReportZonesLegend').slice(0, 30));
  });
});

describe('zone views read from a stored report', () => {
  const full: ReportZoneViewConfig = {
    id: 'view-1', label: 'Outsides after reception', phase: 'reception', mode: 'served', grid: 9, setNumbers: [1, 3], rotations: [1, 6, 5], rotationsTogether: true,
    roles: ['outside', 'opposite'], playerKeys: ['#7|rossi', 'archived-id'], evaluations: ['#', '='], values: ['blocked', 'killPct', 'efficiency', 'total'],
  };

  it('keeps a view whose every choice is known, as it was written', () => {
    expect(readReportZoneViews([full])).toEqual([full]);
    expect(readReportZoneViews(JSON.parse(JSON.stringify([full])))).toEqual([full]);
    const plain = { id: 'reception', label: '', phase: 'reception', mode: 'served', grid: 6 };
    expect(readReportZoneViews([plain])).toEqual([plain]);
  });

  it('tidies what means the same: rotations in reading order, all six as none, empty lists left out, unknown fields dropped', () => {
    const [view] = readReportZoneViews([{ ...full, rotations: [5, 1, 6], setNumbers: [3, 1], roles: [], playerKeys: null, rotationsTogether: false, label: '  Spaces  ', onClick: 'x', team: 'away' }]);
    // The label stays as typed (the editor shows it while the coach writes) and is trimmed where it is printed.
    expect(view).toEqual({ id: 'view-1', label: '  Spaces  ', phase: 'reception', mode: 'served', grid: 9, setNumbers: [1, 3], rotations: [1, 6, 5], evaluations: ['#', '='], values: ['blocked', 'killPct', 'efficiency', 'total'] });
    expect(readReportZoneViews([{ ...full, rotations: [1, 2, 3, 4, 5, 6] }])[0]).not.toHaveProperty('rotations');
    expect(readReportZoneViews([{ ...full, label: 'x'.repeat(500) }])[0].label).toHaveLength(120);
  });

  it('leaves out a view with anything it cannot read, and keeps the others', () => {
    expect(readReportZoneViews(undefined)).toEqual([]);
    expect(readReportZoneViews({ 0: full })).toEqual([]);
    const broken: unknown[] = [
      null, 'view', 5, [],
      { ...full, id: undefined }, { ...full, id: '' }, { ...full, id: 'a b' }, { ...full, id: 'zones:x' }, { ...full, id: 'x'.repeat(100) }, { ...full, id: 7 },
      { ...full, label: 5 },
      { ...full, phase: 'break' }, { ...full, phase: undefined }, { ...full, mode: 'new' }, { ...full, grid: 12 }, { ...full, grid: '9' },
      { ...full, setNumbers: [0] }, { ...full, setNumbers: '1' }, { ...full, rotations: [7] }, { ...full, rotations: 'P1' }, { ...full, rotationsTogether: 'yes' },
      { ...full, roles: ['coach'] }, { ...full, playerKeys: [5] }, { ...full, playerKeys: 'all' }, { ...full, evaluations: ['x'] },
      { ...full, values: ['total'] }, { ...full, values: ['total', 'totalPct', 'kills', '<script>'] },
    ];
    for (const view of broken) expect(readReportZoneViews([view]), JSON.stringify(view)?.slice(0, 80)).toEqual([]);
    expect(readReportZoneViews([...broken, full, { ...full, label: 'Same id again' }, { ...full, id: 'view-2' }]).map((view) => view.id)).toEqual(['view-1', 'view-2']);
    expect(readReportZoneViews(Array.from({ length: 60 }, (_, index) => ({ ...full, id: `v${index}` })))).toHaveLength(24);
  });

  it('prints only the views it can read', () => {
    const { view } = build({ zoneViews: [{ id: 'broken', label: 'Broken', phase: 'nope' }, BACK_ROW] as never });
    expect(view.zones!.pages.map((page) => page.key)).toEqual(['back']);
  });
});

describe('a zone view counts as the Zone analysis tab does', () => {
  // The tab's own numbers for the same match and the same choices.
  const stats = buildProjectMatchStats(project);
  const tabAttacks = extractZoneAnalysisAttacks(stats.rallyStats, getMatchCodeTables(project));
  const tabRoles = new Map(stats.playerStats.map((player) => [player.playerId, resolveRoleGroup(player)]));
  const keyOf = new Map(inputs[0].roster.map((player) => [player.id, toReportPlayer(player).key]));
  const idOf = new Map([...keyOf].map(([id, key]) => [key, id]));
  const tabCourts = (view: ReportZoneViewConfig): Array<{ rotation: number | null; result: ZoneAnalysisResult }> => {
    const filters = { ...reportZoneViewFilters(view), playerId: (view.playerKeys ?? []).map((key) => idOf.get(key)!) };
    const filtered = filterZoneAnalysisAttacks(tabAttacks, filters, (id) => (id ? tabRoles.get(id) ?? null : null));
    if (view.rotationsTogether) return [{ rotation: null, result: computeZoneAnalysis(filtered, view.mode, view.grid) }];
    const rotations = view.rotations?.length ? view.rotations : [1, 2, 3, 4, 5, 6];
    return [4, 3, 2, 5, 6, 1].filter((rotation) => rotations.includes(rotation))
      .map((rotation) => ({ rotation, result: computeZoneAnalysis(filtered.filter((attack) => attack.rotation === rotation), view.mode, view.grid) }));
  };
  const numbers = (result: ZoneAnalysisResult, key: (id: string) => string) => ({
    total: result.total,
    noZone: result.noZone.attacks.length,
    boxes: Object.fromEntries(Object.entries(result.boxes).map(([zone, box]) => [zone, {
      attacks: box.attacks.length,
      values: Object.fromEntries(ZONE_ANALYSIS_VALUES.map((value) => [value, box.values[value]])),
      players: box.players.map((player) => `${key(player.playerId)}:${player.count}`).sort(),
    }])),
  });
  const base: ReportZoneViewConfig = { id: 'v', label: 'View', phase: 'all', mode: 'classic', grid: 9 };
  const pausini = toReportPlayer(inputs[0].roster.find((player) => player.lastName === 'Pausini')!).key;
  const toffoli = toReportPlayer(inputs[0].roster.find((player) => player.lastName === 'Toffoli')!).key;
  const all = computeReportZoneCourts(inputs, { ...base, rotationsTogether: true })[0].result.total;

  const cases: Array<[string, Partial<ReportZoneViewConfig>]> = [
    ['every attack, one court per rotation', {}],
    ['the default choices of the sheet', { phase: 'reception', mode: 'served', grid: 6 }],
    ['the served attacker on 9 zones in transition', { phase: 'transition', mode: 'served', grid: 9 }],
    ['one set', { setNumbers: [2] }],
    ['two sets, 6 zones', { setNumbers: [1, 3], grid: 6 }],
    ['three rotations, one court each', { rotations: [1, 6, 5] }],
    ['three rotations summed', { rotations: [1, 6, 5], rotationsTogether: true }],
    ['all six rotations summed', { rotationsTogether: true }],
    ['one role', { roles: ['outside'] }],
    ['two roles summed on the front-row rotations', { roles: ['middle', 'opposite'], rotations: [4, 3, 2], rotationsTogether: true }],
    ['one attacker', { playerKeys: [pausini] }],
    ['two attackers after reception', { playerKeys: [pausini, toffoli], phase: 'reception' }],
    ['kills and errors only', { evaluations: ['#', '='] }],
    ['many choices at once', { phase: 'reception', mode: 'served', grid: 6, setNumbers: [1, 2], rotations: [1, 6, 5], rotationsTogether: true, roles: ['outside', 'opposite'], evaluations: ['#', '+', '-'] }],
  ];

  it.each(cases)('%s', (_name, patch) => {
    const view = { ...base, ...patch };
    const report = computeReportZoneCourts(inputs, view);
    const tab = tabCourts(view);
    expect(report.map((court) => court.rotation)).toEqual(tab.map((court) => court.rotation));
    expect(report.map((court) => numbers(court.result, (key) => key))).toEqual(tab.map((court) => numbers(court.result, (id) => keyOf.get(id) ?? id)));
    // The choice really selects something, and (when it filters) not everything.
    const counted = report.reduce((sum, court) => sum + court.result.total, 0);
    expect(counted).toBeGreaterThan(0);
    const filters = Object.keys(patch).filter((key) => !['mode', 'grid', 'rotationsTogether'].includes(key));
    if (filters.length > 0) expect(counted).toBeLessThan(all);
  });

  it('sums all six rotations in one court when none is chosen and they are drawn together', () => {
    const [pooled, ...rest] = computeReportZoneCourts(inputs, { ...base, rotationsTogether: true });
    expect(rest).toEqual([]);
    expect(pooled).toMatchObject({ key: ZONES_POOLED_COURT_KEY, rotation: null, rotations: [1, 6, 5, 4, 3, 2] });
    const separate = computeReportZoneCourts(inputs, base);
    expect(separate.map((court) => court.key)).toEqual(['P4', 'P3', 'P2', 'P5', 'P6', 'P1']);
    expect(pooled.result.total).toBe(separate.reduce((sum, court) => sum + court.result.total, 0));
    for (const zone of ['4', '3', '2', '9', '8', '7', '5', '6', '1'] as const) {
      expect(pooled.result.boxes[zone].attacks.length, zone).toBe(separate.reduce((sum, court) => sum + court.result.boxes[zone].attacks.length, 0));
    }
    expect(pooled.result.total).toBe(113);
  });

  it('draws the page of a view from those numbers', () => {
    const view = { ...base, id: 'back', label: 'Back row', rotations: [5, 1, 6], rotationsTogether: true, values: ['total', 'kills', 'errors', 'blocked'] as ReportZoneViewConfig['values'] };
    const [court] = computeReportZoneCourts(inputs, view);
    const page = buildReportZoneView(inputs, t, [view]).pages[0];
    expect(page).toMatchObject({ key: 'back', title: 'Back row', total: court.result.total });
    expect(page.courts).toHaveLength(1);
    expect(page.courts[0]).toMatchObject({ key: 'pool', label: 'P1 + P6 + P5', rotation: null, sample: `${court.result.total} attacks` });
    // Nine zones, each with the four chosen values in their order.
    for (const zone of ['4', '3', '2', '7', '8', '9', '5', '6', '1'] as const) expect(page.courts[0].svg).toContain(`data-zone="${zone}"`);
    const zone4 = court.result.boxes['4'];
    const drawn = page.courts[0].svg.match(/<g data-zone="4">.*?<\/g>/)![0];
    expect([...drawn.matchAll(/font-weight="bold"[^>]*>([^<]*)</g)].map((match) => match[1])).toEqual([zone4.values.total, zone4.values.kills, zone4.values.errors, zone4.values.blocked].map(String));
    expect(page.courts[0].svg).toContain('>P1 + P6 + P5</text>');
    // The legend says the choices and the four values, in the words of the tab.
    expect(page.legend).toBe('Classic zones · 9 zones. In each zone: Total attacks (black, the first value), Kills (blue), Errors (red), Blocked (green), then the main attackers. Red frame = lowest first value, black frame = highest.');
    const filtered = buildReportZoneView(inputs, t, [{ ...view, phase: 'reception', mode: 'served', grid: 6, setNumbers: [1, 2], roles: ['outside'], playerKeys: [toffoli], evaluations: ['#', '+'], values: undefined }]).pages[0];
    expect(filtered.legend).toBe('Served attacker · 6 zones · After reception · Set 1, 2 · Role: OH · Attacker: 1 Toffoli · Attack result: # +. In each zone: Total attacks (black, the first value), % of attacks (blue), Errors (red), Kill % (green), then the main attackers. Red frame = lowest first value, black frame = highest.');
    // The default pages keep their own legend, word for word.
    expect(buildReportZoneView(inputs, t).pages.map((entry) => entry.legend)).toEqual([en.opponentReportZonesLegend, en.opponentReportZonesLegend]);
    expect(REPORT_ZONE_VALUES).toEqual(['total', 'totalPct', 'errors', 'killPct']);
  });

  it('draws the same courts as a default page when a view repeats the default choices', () => {
    const defaults = buildReportZoneView(inputs, t).pages;
    const custom = buildReportZoneView(inputs, t, [
      { id: 'reception', label: '', phase: 'reception', mode: 'served', grid: 6 },
      { id: 'transition', label: '', phase: 'transition', mode: 'served', grid: 6 },
    ]).pages;
    // Same ids (so the coach's edits stay), same titles, same drawings and captions.
    expect(custom.map(({ key, title, total, courts }) => ({ key, title, total, courts }))).toEqual(defaults.map(({ key, title, total, courts }) => ({ key, title, total, courts })));
    expect(custom.map((page) => zonesPieceId(page.key))).toEqual(['zones:reception', 'zones:transition']);
  });
});

describe('roles of a zone view', () => {
  let n = 0;
  const touch = (p: Partial<BallTouch>): BallTouch => ({ id: `t${++n}`, setNumber: 1, rallyNumber: 1, createdAt: n, sequenceNumber: n, ...p } as BallTouch);
  const sideOut = (playerId: string, rotation: RotationNumber): RallyStats => ({
    setNumber: 1, rallyNumber: ++n, dataVolleyCode: '', servingTeam: 'home', pointWinner: 'away', terminalReason: null, rotations: { home: 1, away: rotation },
    touches: [touch({ teamSide: 'home', skill: 'serve' }), touch({ teamSide: 'away', skill: 'receive' }), touch({ teamSide: 'away', skill: 'attack', playerId, startZoneCode: '4', evaluation: '#' })],
  });
  const player = (id: string, jersey: number, lastName: string, extra: Partial<MatchRosterPlayer> = {}) => ({ id, jerseyNumber: jersey, firstName: 'A', lastName, source: 'archive', ...extra } as unknown as MatchRosterPlayer);
  const lineups = (tacticalRole: string | undefined): MatchEvent[] => [{
    id: 'set-1', type: 'set_started', setNumber: 1, createdAt: 0, servingTeam: 'home',
    homeLineup: { teamSide: 'home', setterPlayerId: 'h1', liberoPlayerIds: [], displaySide: 'left', slots: [{ courtPosition: 4, playerId: 'norole', tacticalRole: 'MIDDLE_BLOCKER_1' }] },
    awayLineup: { teamSide: 'away', setterPlayerId: 's', liberoPlayerIds: ['lib'], displaySide: 'right', slots: [{ courtPosition: 4, playerId: 'norole', ...(tacticalRole ? { tacticalRole } : {}) }, { courtPosition: 2, playerId: 'listed', tacticalRole: 'MIDDLE_BLOCKER_1' }] },
  } as unknown as MatchEvent];
  const input = (events: MatchEvent[]): ReportMatchInput => ({
    matchId: 'm1', side: 'away', events, rotationStats: [],
    rallies: [sideOut('norole', 1), sideOut('norole', 2), sideOut('listed', 1), sideOut('lib', 3)],
    roster: [player('norole', 7, 'Rossi'), player('listed', 9, 'Verdi', { role: 'opposite' }), player('lib', 3, 'Neri', { isLibero: true })],
  });
  const total = (events: MatchEvent[], roles: ReportZoneViewConfig['roles']) => computeReportZoneCourts([input(events)], { id: 'v', label: '', phase: 'all', mode: 'classic', grid: 6, roles, rotationsTogether: true })[0].result.total;

  it('gives an athlete without a role in the team list the one she played in the starting line-ups', () => {
    expect(total(lineups('OUTSIDE_HITTER_1'), ['outside'])).toBe(2);
    // Without it she would vanish as soon as a role is chosen.
    expect(total(lineups(undefined), ['outside'])).toBe(0);
    expect(total(lineups(undefined), undefined)).toBe(4);
  });

  it('counts an attack without a start zone in the total and says so under the court, as the tab does', () => {
    const noZone: RallyStats = { ...sideOut('listed', 1), touches: [touch({ teamSide: 'home', skill: 'serve' }), touch({ teamSide: 'away', skill: 'receive' }), touch({ teamSide: 'away', skill: 'attack', playerId: 'listed', evaluation: '#' })] };
    const withNoZone = { ...input(lineups(undefined)), rallies: [sideOut('listed', 1), noZone] };
    const page = buildReportZoneView([withNoZone], t, [{ id: 'v', label: '', phase: 'all', mode: 'classic', grid: 6, rotations: [1] }]).pages[0];
    expect(page.courts.map((court) => court.sample)).toEqual(['2 attacks · No start zone: 1']);
    // The default pages leave such an attack out, as they always did.
    const defaults = buildReportZoneView([withNoZone], t).pages[0];
    expect(defaults.courts.find((court) => court.key === 'P1')!.sample).toBe('1 attacks');
  });

  it('prefers the role of the team list, reads the line-up of her own side, and knows the libero', () => {
    // Listed as opposite, lined up as middle: the team list wins.
    expect(total(lineups('OUTSIDE_HITTER_1'), ['opposite'])).toBe(1);
    // The other team's line-up (a middle with the same id) is not hers.
    expect(total(lineups('OUTSIDE_HITTER_1'), ['middle'])).toBe(0);
    expect(total(lineups('OUTSIDE_HITTER_1'), ['libero'])).toBe(1);
    expect(total(lineups('OUTSIDE_HITTER_1'), ['outside', 'opposite', 'libero'])).toBe(4);
  });
});

describe('board pieces and pages of zone views', () => {
  it('gives a view a piece named after its id, and the summed court one key whatever its rotations', () => {
    const edits: OpponentReport['pieceEdits'] = { 'zones:back': { title: 'COACH TITLE', courtSamples: { pool: 'COACH ON THE SUM', P1: 'COACH ON P1' }, courtRotations: { pool: 90 } } };
    const pooled = pieceOf([BACK_ROW], 'zones:back', edits).piece!;
    expect(pooled.courts!.map((court) => [court.key, court.label, court.sample])).toEqual([['pool', 'P1 + P6 + P5', 'COACH ON THE SUM']]);
    expect(pooled.title).toBe('COACH TITLE');
    expect(pooled.courts![0].svg).toContain('rotate(90)');
    // Other rotations, other filters: same piece, same court key, the edits stay.
    const changed = pieceOf([{ ...BACK_ROW, rotations: [4, 3, 2], phase: 'reception', roles: ['outside'] }], 'zones:back', edits).piece!;
    expect(changed.courts!.map((court) => [court.key, court.label, court.sample])).toEqual([['pool', 'P4 + P3 + P2', 'COACH ON THE SUM']]);
    expect(pieceOf([{ ...BACK_ROW, rotations: undefined }], 'zones:back', edits).piece!.courts!.map((court) => [court.key, court.label])).toEqual([['pool', 'All rotations']]);
    // One court per rotation: the keys of the rotations, and the edits made on them.
    const separate = pieceOf([{ ...BACK_ROW, rotationsTogether: false }], 'zones:back', edits).piece!;
    expect(separate.courts!.map((court) => [court.key, court.label])).toEqual([['P5', 'P5'], ['P6', 'P6'], ['P1', 'P1']]);
    expect(separate.courts!.map((court) => court.sample)).not.toContain('COACH ON THE SUM');
    expect(separate.courts!.find((court) => court.key === 'P1')!.sample).toBe('COACH ON P1');
    expect(pieceOf([BACK_ROW], 'zones:back').piece!.title).toBe('Zone analysis - Back row');
    expect(pieceOf([BACK_ROW], 'zones:back').piece!.subtitle).toContain('Classic zones · 9 zones');
  });

  it('replaces the two default pieces with the views, and a view that takes a default id keeps its edits', () => {
    const { view } = build({ zoneViews: [BACK_ROW] });
    expect(view.zones!.pages.map((page) => zonesPieceId(page.key))).toEqual(['zones:back']);
    const edits: OpponentReport['pieceEdits'] = { 'zones:reception': { note: 'COACH NOTE', courtSamples: { P4: 'COACH CAPTION P4' } } };
    const kept = pieceOf([{ id: 'reception', label: '', phase: 'reception', mode: 'classic', grid: 9, roles: ['outside'] }], 'zones:reception', edits).piece!;
    expect(kept.note).toBe('COACH NOTE');
    expect(kept.courts!.find((court) => court.key === 'P4')!.sample).toBe('COACH CAPTION P4');
  });

  it('gives a summed court more attacker lines, and keeps the lines of a nine-zone court clear of the zone number', () => {
    const pooled = pieceOf([{ ...BACK_ROW, rotations: undefined, grid: 6, mode: 'classic' }], 'zones:back').piece!.courts![0];
    const byRotation = pieceOf([{ ...BACK_ROW, rotations: undefined, rotationsTogether: false, grid: 6, mode: 'classic' }], 'zones:back').piece!.courts!;
    const lines = (svg: string, zone: string) => [...svg.match(new RegExp(`<g data-zone="${zone}">.*?</g>`))![0].matchAll(/text-anchor="middle"[^>]*>([^<]*)</g)].map((match) => match[1]);
    // All six rotations summed: zone 3 has four attackers, all named; a rotation court names three at most.
    expect(lines(pooled.rawSvg, '3').length).toBeGreaterThan(3);
    expect(Math.max(...byRotation.map((court) => lines(court.rawSvg, '3').length))).toBeLessThanOrEqual(3);
  });
});

describe('zone views in the booklet', () => {
  const backRow: ReportZoneViewConfig = { id: 'back', label: '', phase: 'reception', mode: 'served', grid: 6, rotations: [1, 6, 5], rotationsTogether: true };
  const frontRow: ReportZoneViewConfig = { ...backRow, id: 'front', rotations: [4, 3, 2] };
  const byRotation: ReportZoneViewConfig = { id: 'three', label: 'Three rotations', phase: 'reception', mode: 'served', grid: 6, rotations: [4, 3, 2] };
  const nineZones: ReportZoneViewConfig = { id: 'nine', label: 'Nine zones by rotation', phase: 'all', mode: 'classic', grid: 9 };
  const empty: ReportZoneViewConfig = { id: 'nothing', label: 'Nothing here', phase: 'all', mode: 'served', grid: 6, playerKeys: ['nobody'] };
  const plan = (zoneViews: ReportZoneViewConfig[], a4: boolean, patch: Partial<OpponentReport> = {}) => {
    const { report, view } = build({ zoneViews, ...patch });
    return { report, view, plan: buildReportBooklet(report, view, t, '', { a4, logo: null }) };
  };
  const zonePagesOf = (pages: readonly string[]) => pages.filter((page) => page.includes('data-zone='));
  type Box = { x: number; y: number; width: number; height: number; what: string };
  /** Everything drawn on a zone page between the title band and the footer: courts, and each line of text. */
  const boxes = (page: string): { courts: Box[]; texts: Array<Box & { size: number; bold: boolean }>; pageHeight: number; pageWidth: number } => {
    const [, pageWidth, pageHeight] = page.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)!.map(Number);
    const courts = [...page.matchAll(/<g transform="translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)"><svg[^>]*viewBox="0 0 ([\d.]+) ([\d.]+)"/g)]
      .map((match) => ({ x: Number(match[1]), y: Number(match[2]), width: Number(match[4]) * Number(match[3]), height: Number(match[5]) * Number(match[3]), what: 'court' }));
    const flat = page.replace(/<g transform="translate\([^"]*"><svg.*?<\/svg><\/g>/gs, '');
    const texts = [...flat.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="([\d.]+)"( font-weight="bold")?[^>]*>([^<]*)<\/text>/g)]
      .map((match) => ({ x: Number(match[1]), y: Number(match[2]) - Number(match[3]) * 0.8, width: bookletTextWidth(match[5], Number(match[3])), height: Number(match[3]), size: Number(match[3]), bold: Boolean(match[4]), what: match[5] }))
      .filter((box) => box.y > 80 && box.y < pageHeight - 37);
    return { courts, texts, pageHeight, pageWidth };
  };
  const apart = (a: Box, b: Box) => a.x + a.width <= b.x + 0.01 || b.x + b.width <= a.x + 0.01 || a.y + a.height <= b.y + 0.01 || b.y + b.height <= a.y + 0.01;

  it('lets several views share a page, each under its own title, with nothing over anything else', () => {
    for (const a4 of [false, true]) {
      const { plan: booklet } = plan([backRow, frontRow, byRotation], a4);
      const pages = zonePagesOf(booklet.pages);
      // Two summed courts side by side and a row of three rotation courts: one page.
      expect(pages, `a4=${a4}`).toHaveLength(1);
      expect(pages[0]).toContain('>Zone analysis<');
      const { courts, texts, pageHeight, pageWidth } = boxes(pages[0]);
      expect(courts).toHaveLength(5);
      const headings = texts.filter((box) => box.bold && box.size === 8);
      const titles = headings.map((box) => box.what).join(' ');
      for (const title of ['Setter back row', 'Setter front row', 'Three rotations']) expect(titles.split(title), title).toHaveLength(2);
      const all: Box[] = [...courts, ...texts];
      all.forEach((box) => {
        expect(box.x, box.what).toBeGreaterThanOrEqual(19.9);
        expect(box.x + box.width, box.what).toBeLessThanOrEqual(pageWidth - 19.9);
        expect(box.y + box.height, box.what).toBeLessThanOrEqual(pageHeight - 37);
      });
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(apart(a, b), `a4=${a4}: "${a.what}" over "${b.what}"`).toBe(true)));
      // The two summed courts sit side by side; the rotation courts in one row below them.
      const [first, second, ...rotationCourts] = courts;
      expect(first.y).toBeCloseTo(second.y, 5);
      expect(second.x).toBeGreaterThan(first.x + first.width);
      expect(new Set(rotationCourts.map((court) => court.y.toFixed(3))).size).toBe(1);
      expect(rotationCourts[0].y).toBeGreaterThan(Math.max(first.y + first.height, second.y + second.height));
      // What the four values are is said once, at the top of the page; each band says its own choices.
      const words = texts.map((box) => box.what).join(' ');
      expect(words.split('In each zone:')).toHaveLength(2);
      expect(words.split('Served attacker · 6 zones · After reception')).toHaveLength(4);
    }
  });

  it('draws a summed court larger than the court of a rotation', () => {
    for (const a4 of [false, true]) {
      const { courts } = boxes(zonePagesOf(plan([backRow, byRotation], a4).plan.pages)[0]);
      const [summed, ...rotationCourts] = courts;
      expect(rotationCourts).toHaveLength(3);
      expect(summed.width, `a4=${a4}`).toBeGreaterThan(rotationCourts[0].width * 1.3);
      expect(summed.height, `a4=${a4}`).toBeGreaterThan(rotationCourts[0].height);
      // Four summed views: two rows of two on one page.
      const four = zonePagesOf(plan([backRow, frontRow, { ...backRow, id: 'a', phase: 'transition' }, { ...frontRow, id: 'b', phase: 'transition' }], a4).plan.pages);
      expect(four, `a4=${a4}`).toHaveLength(1);
      expect(boxes(four[0]).courts).toHaveLength(4);
      expect(new Set(boxes(four[0]).courts.map((court) => Math.round(court.y))).size).toBe(2);
    }
  });

  it('lets a summed court with a page to itself grow to two thirds of the page, inside the page', () => {
    for (const a4 of [false, true]) {
      const shared = boxes(zonePagesOf(plan([backRow, frontRow], a4).plan.pages)[0]).courts[0];
      const pages = zonePagesOf(plan([backRow], a4).plan.pages);
      expect(pages).toHaveLength(1);
      const { courts, texts, pageHeight, pageWidth } = boxes(pages[0]);
      expect(courts).toHaveLength(1);
      const [alone] = courts;
      expect(alone.width, `a4=${a4}`).toBeGreaterThan(shared.width * 1.25);
      expect(alone.width, `a4=${a4}`).toBeLessThanOrEqual((pageWidth - 40) * 2 / 3 + 0.01);
      expect(alone.y + alone.height).toBeLessThanOrEqual(pageHeight - 37);
      const all: Box[] = [...courts, ...texts];
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(apart(a, b), `a4=${a4}: "${a.what}" over "${b.what}"`).toBe(true)));
    }
  });

  it('puts the two rows of a six-court view right under each other, captions included', () => {
    for (const a4 of [false, true]) {
      const pages = zonePagesOf(plan([nineZones], a4).plan.pages);
      expect(pages).toHaveLength(1);
      const { courts, texts } = boxes(pages[0]);
      expect(courts).toHaveLength(6);
      const rows = [courts.slice(0, 3), courts.slice(3)];
      rows.forEach((row) => expect(new Set(row.map((court) => court.y.toFixed(3))).size).toBe(1));
      const captions = texts.filter((box) => /attacks$/.test(box.what));
      expect(captions).toHaveLength(6);
      // Each caption starts within 12 points of its court; the second row within 30 points of the first row's captions.
      captions.forEach((caption, index) => {
        const court = courts[index];
        expect(caption.y - (court.y + court.height), `a4=${a4} caption ${index}`).toBeGreaterThanOrEqual(0);
        expect(caption.y - (court.y + court.height), `a4=${a4} caption ${index}`).toBeLessThan(12);
      });
      expect(rows[1][0].y - (captions[0].y + captions[0].height), `a4=${a4}`).toBeLessThan(30);
    }
  });

  it('never splits a view across pages, and starts a new page when the next view does not fit', () => {
    const { plan: booklet } = plan([nineZones, { ...nineZones, id: 'nine-2', label: 'Second nine' }, { ...nineZones, id: 'nine-3', label: 'Third nine' }], false);
    const pages = zonePagesOf(booklet.pages);
    expect(pages.length).toBeGreaterThan(1);
    // Every page holds whole views: a multiple of six courts, and as many titles as views.
    let views = 0;
    for (const page of pages) {
      const { courts, texts } = boxes(page);
      expect(courts.length % 6).toBe(0);
      views += texts.filter((box) => box.bold && box.size === 8).length;
      expect(texts.filter((box) => box.bold && box.size === 8)).toHaveLength(courts.length / 6);
    }
    expect(views).toBe(3);
  });

  it('wraps a long title on three lines at most, keeps the legend to its lines, and sends the whole title to the notes', () => {
    const long = 'Distribution with the setter in the back row after a good or perfect reception, first and second set, outside hitters and opposite only, kills and errors, to be read together with the page of the front row rotations and with the notes of the last match against them';
    for (const a4 of [false, true]) {
      // A name typed in the view stops at 120 characters; a title typed on the board piece has no limit.
      const { plan: booklet } = plan([{ ...backRow, setNumbers: [1, 2], roles: ['outside', 'opposite'], values: ['total', 'kills', 'blocked', 'efficiency'] }, frontRow], a4, { pieceEdits: { 'zones:back': { title: long } } });
      const [page] = zonePagesOf(booklet.pages);
      const { courts, texts } = boxes(page);
      const titleLines = texts.filter((box) => box.bold && box.size === 8 && (long.includes(box.what.replace('…', '').trim()) || box.what.endsWith('…')));
      expect(titleLines.length, `a4=${a4}`).toBeLessThanOrEqual(3);
      expect(titleLines.length).toBeGreaterThan(1);
      const all: Box[] = [...courts, ...texts];
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(apart(a, b), `a4=${a4}: "${a.what}" over "${b.what}"`).toBe(true)));
      // The two views show different values: each band explains its own.
      const words = texts.map((box) => box.what).join(' ');
      expect(words.split('In each zone:')).toHaveLength(3);
      expect(titleLines[titleLines.length - 1].what.endsWith('…'), `a4=${a4}`).toBe(true);
      expect(booklet.staffNotes?.some((note) => note.body.includes(long)), `a4=${a4}`).toBe(true);
    }
  });

  it('writes a long caption (attacks without a start zone, or the coach\'s words) under the court and its setter box', () => {
    const caption = '31 attacks · No start zone: 3 · and a few more words written by the coach under this court';
    for (const a4 of [false, true]) {
      const { plan: booklet } = plan([backRow, frontRow], a4, { pieceEdits: { 'zones:front': { courtSamples: { pool: caption } } } });
      const [page] = zonePagesOf(booklet.pages);
      expect(page).toContain('data-zone="setter"');
      const { courts, texts } = boxes(page);
      const { pageWidth } = boxes(page);
      const lines = texts.filter((box) => caption.includes(box.what) && box.size === 6 && box.x > pageWidth / 2 - 10);
      expect(lines.length, `a4=${a4}`).toBeGreaterThan(1);
      expect(lines.map((line) => line.what).join(' ')).toBe(caption);
      lines.forEach((line) => {
        expect(line.y).toBeGreaterThanOrEqual(courts[1].y + courts[1].height);
        expect(line.x + line.width).toBeLessThanOrEqual(pageWidth - 19.9);
      });
      const all: Box[] = [...courts, ...texts];
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(apart(a, b), `a4=${a4}: "${a.what}" over "${b.what}"`).toBe(true)));
    }
  });

  it('leaves a view with no attack out of every page, and keeps it on the board', () => {
    for (const a4 of [false, true]) {
      const { report, view, plan: booklet } = plan([backRow, empty], a4);
      const pieces = resolveBoardPieces(report, view, t).filter((piece) => piece.sheetId === 'zones');
      expect(pieces.map((piece) => [piece.id, piece.unprinted === true])).toEqual([['zones:back', false], ['zones:nothing', true]]);
      expect(pieces[1].courts).toHaveLength(6);
      const printed = booklet.pages.join('\n');
      expect(printed, `a4=${a4}`).not.toContain('Nothing here');
      expect(printed).toContain('Setter back row (3 attackers)');
      expect(zonePagesOf(booklet.pages)).toHaveLength(1);
      expect(boxes(zonePagesOf(booklet.pages)[0]).courts).toHaveLength(1);
      expect(booklet.staffNotes?.some((note) => `${note.title} ${note.body}`.includes('Nothing here'))).toBe(false);
      // Only the empty view: the sheet prints nothing at all.
      const only = plan([empty], a4);
      expect(zonePagesOf(only.plan.pages)).toHaveLength(0);
      expect(only.plan.pages.join('\n')).not.toContain('Nothing here');
      expect(resolveBoardPieces(only.report, only.view, t).some((piece) => piece.id === 'zones:nothing')).toBe(true);
    }
  });

  it('keeps the page count of the booklet consistent when views are added or removed', () => {
    const counts = (zoneViews: ReportZoneViewConfig[] | undefined, a4: boolean) => {
      const { report, view } = build({ zoneViews });
      const booklet = buildReportBooklet(report, view, t, '', { a4, logo: null });
      expect(booklet.pages).toHaveLength(booklet.contentPages + booklet.paddingPages);
      if (!a4) {
        expect(booklet.pages.length % 4).toBe(0);
        expect(booklet.sheets).toBe(booklet.pages.length / 4);
      }
      return { content: booklet.contentPages, zones: zonePagesOf(booklet.pages).length };
    };
    for (const a4 of [false, true]) {
      const defaults = counts(undefined, a4);
      expect(defaults.zones).toBe(2);
      const one = counts([backRow], a4);
      const two = counts([backRow, frontRow], a4);
      const withEmpty = counts([backRow, frontRow, empty], a4);
      const three = counts([backRow, frontRow, nineZones], a4);
      expect(one.zones).toBe(1);
      // A second summed view sits beside the first; an empty view adds nothing; a six-court view needs its own page.
      expect(two).toEqual(one);
      expect(withEmpty).toEqual(two);
      expect(three.zones).toBe(2);
      expect(three.content - two.content).toBeGreaterThanOrEqual(0);
      expect(three.content - two.content).toBeLessThanOrEqual(1);

    }
  });
});

describe('titles of zone views the coach has not named', () => {
  const label = (patch: Partial<ReportZoneViewConfig>) => reportZoneViewAutoLabel({ id: 'v', label: '', phase: 'all', mode: 'served', grid: 6, ...patch }, (key) => ({ a: '1 Toffoli', b: '11 Pausini' }[key] ?? '?'), t);

  it('are made from the choices, in a few words', () => {
    expect(label({})).toBe('All attacks');
    expect(label({ phase: 'reception' })).toBe('After reception');
    expect(label({ phase: 'transition' })).toBe('Transition');
    expect(label({ rotations: [1, 6, 5], rotationsTogether: true })).toBe('Setter back row (3 attackers)');
    expect(label({ rotations: [5, 6, 1] })).toBe('Setter back row (3 attackers)');
    expect(label({ rotations: [4, 3, 2], rotationsTogether: true })).toBe('Setter front row (2 attackers)');
    expect(label({ rotations: [1, 4], rotationsTogether: true })).toBe('P1 + P4');
    expect(label({ rotations: [4, 1] })).toBe('P1 · P4');
    expect(label({ rotationsTogether: true })).toBe('All rotations');
    expect(label({ roles: ['outside', 'opposite'] })).toBe('Outside hitter, Opposite');
    expect(label({ playerKeys: ['a', 'b'] })).toBe('1 Toffoli, 11 Pausini');
    expect(label({ evaluations: ['#', '='] })).toBe('# =');
    expect(label({ setNumbers: [1, 2] })).toBe('Set 1, 2');
    expect(label({ mode: 'classic', grid: 9 })).toBe('Classic zones · 9 zones');
    expect(label({ phase: 'reception', rotations: [1, 6, 5], rotationsTogether: true, roles: ['outside'], evaluations: ['#'], setNumbers: [1], mode: 'classic', grid: 9 }))
      .toBe('After reception · Setter back row (3 attackers) · Outside hitter · # · Set 1 · Classic zones · 9 zones');
  });

  it('follow the choices on the page and on the board until the coach types a name', () => {
    const titled = (view: ReportZoneViewConfig) => pieceOf([view], zonesPieceId(view.id)).piece!.title;
    const view: ReportZoneViewConfig = { id: 'v', label: '', phase: 'reception', mode: 'served', grid: 6 };
    expect(titled(view)).toBe('Zone analysis - After reception');
    expect(titled({ ...view, roles: ['outside'] })).toBe('Zone analysis - After reception · Outside hitter');
    expect(titled({ ...view, label: '   ' })).toBe('Zone analysis - After reception');
    expect(titled({ ...view, roles: ['outside'], label: ' My outsides ' })).toBe('Zone analysis - My outsides');
  });
});

describe('the default pages listed as two views', () => {
  it('have the ids of the default pieces and print the same courts and titles', () => {
    expect(defaultReportZoneViews()).toEqual([
      { id: 'reception', label: '', phase: 'reception', mode: 'served', grid: 6 },
      { id: 'transition', label: '', phase: 'transition', mode: 'served', grid: 6 },
    ]);
    expect(readReportZoneViews(defaultReportZoneViews())).toEqual(defaultReportZoneViews());
    const plain = build();
    const asViews = build({ zoneViews: defaultReportZoneViews() });
    const pieces = (target: typeof plain) => ['zones:reception', 'zones:transition'].map((id) => {
      const { title, courts } = buildBoardPieceCatalog(target.report, target.view, t).get(id)!;
      return { title, courts };
    });
    expect(pieces(asViews)).toEqual(pieces(plain));
  });

  it('offers the attackers, their roles and the sets of the matches', () => {
    const options = collectReportZoneOptions(inputs);
    expect(options.attackers.map((attacker) => attacker.label)).toEqual(['1 Toffoli', '4 Grandi', '11 Pausini', '14 Scarrone', '18 Consoli', '19 Gozzi']);
    expect(options.attackers.every((attacker) => attacker.role !== null)).toBe(true);
    expect(options.roles).toEqual(['setter', 'outside', 'opposite', 'middle']);
    expect(options.setNumbers).toEqual([1, 2, 3]);
  });
});

describe('the board selection when the zone views change', () => {
  const report = (boardPieceIds?: string[], zoneViews?: ReportZoneViewConfig[]): OpponentReport => ({ ...build().report, ...(boardPieceIds ? { boardPieceIds } : {}), ...(zoneViews ? { zoneViews } : {}) });
  const view = (id: string): ReportZoneViewConfig => ({ id, label: '', phase: 'all', mode: 'served', grid: 6 });
  const [reception, transition] = defaultReportZoneViews();

  it('stores the views and leaves a report without a board selection alone', () => {
    const next = applyReportZoneViews(report(), [reception, view('a')]);
    expect(next.zoneViews).toEqual([reception, view('a')]);
    expect(next).not.toHaveProperty('boardPieceIds');
    // Back to the defaults: no views stored at all.
    expect(applyReportZoneViews(next, undefined)).not.toHaveProperty('zoneViews');
    expect(applyReportZoneViews(next, [])).not.toHaveProperty('zoneViews');
  });

  it('puts a new view after the view before it, drops the removed ones and follows views moved up or down', () => {
    const selection = ['keys:main', 'zones:reception', 'zones:transition', 'serve:x'];
    // The first edit of a default view: both pages stay where they were.
    expect(applyReportZoneViews(report(selection), [{ ...reception, roles: ['outside'] }, transition]).boardPieceIds).toEqual(selection);
    // A view added, then one removed, then two swapped.
    const added = applyReportZoneViews(report(selection), [reception, transition, view('a')]);
    expect(added.boardPieceIds).toEqual(['keys:main', 'zones:reception', 'zones:transition', 'zones:a', 'serve:x']);
    const removed = applyReportZoneViews(added, [transition, view('a')]);
    expect(removed.boardPieceIds).toEqual(['keys:main', 'zones:transition', 'zones:a', 'serve:x']);
    const swapped = applyReportZoneViews(removed, [view('a'), transition]);
    expect(swapped.boardPieceIds).toEqual(['keys:main', 'zones:a', 'zones:transition', 'serve:x']);
    // Back to the defaults: the view goes, and the two default pages are there again, in their order.
    expect(applyReportZoneViews(swapped, undefined).boardPieceIds).toEqual(['keys:main', 'zones:reception', 'zones:transition', 'serve:x']);
  });

  it('leaves the board as the coach arranged it when only the choices of a view change', () => {
    const arranged = ['zones:transition', 'keys:main', 'zones:a', 'serve:x', 'zones:reception'];
    const views = [reception, transition, view('a')];
    const edited = applyReportZoneViews(report(arranged, views), [{ ...reception, grid: 9 }, transition, { ...view('a'), label: 'Named' }]);
    expect(edited.boardPieceIds).toEqual(arranged);
    expect(edited.zoneViews?.[0].grid).toBe(9);
    // A view moved up in the editor: the zone pieces take the order of the views, in the places they hold.
    expect(applyReportZoneViews(report(arranged, views), [reception, view('a'), transition]).boardPieceIds)
      .toEqual(['zones:reception', 'keys:main', 'zones:a', 'serve:x', 'zones:transition']);
    // A view added (a copy goes last) enters after the view before it; a view removed only leaves.
    expect(applyReportZoneViews(report(arranged, views), [...views, view('b')]).boardPieceIds)
      .toEqual(['zones:transition', 'keys:main', 'zones:a', 'zones:b', 'serve:x', 'zones:reception']);
    expect(applyReportZoneViews(report(arranged, views), [reception, view('a')]).boardPieceIds)
      .toEqual(['keys:main', 'zones:a', 'serve:x', 'zones:reception']);
  });

  it('keeps a page the coach took off the board off, and a selection without zone pages as it is', () => {
    const onlyTransition = ['keys:main', 'zones:transition'];
    expect(applyReportZoneViews(report(onlyTransition), [{ ...reception, grid: 9 }, transition, view('a')]).boardPieceIds).toEqual(['keys:main', 'zones:transition', 'zones:a']);
    expect(applyReportZoneViews(report(['keys:main']), [reception, view('a')]).boardPieceIds).toEqual(['keys:main']);
  });

  it('shows on the board the pieces of the edited views, also one with no attack in it', () => {
    const edited = applyReportZoneViews(report(), [
      { ...BACK_ROW, label: '' },
      { id: 'nothing', label: 'Nothing here', phase: 'all', mode: 'served', grid: 6, playerKeys: ['nobody'] },
    ]);
    const built = build({ zoneViews: edited.zoneViews });
    const pieces = resolveBoardPieces(built.report, built.view, t).filter((piece) => piece.sheetId === 'zones');
    expect(pieces.map((piece) => [piece.id, piece.title])).toEqual([
      ['zones:back', 'Zone analysis - Setter back row (3 attackers) · Classic zones · 9 zones'],
      ['zones:nothing', 'Zone analysis - Nothing here'],
    ]);
    expect(pieces[1].courts!.map((court) => court.sample)).toEqual(Array(6).fill('0 attacks'));
  });
});

