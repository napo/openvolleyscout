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
import { buildReportBooklet } from './report-booklet';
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

  it('prints one page per view with its own legend, every court inside the page and none over another', () => {
    const zoneViews: ReportZoneViewConfig[] = [
      BACK_ROW,
      { id: 'nine', label: 'Nine zones by rotation', phase: 'reception', mode: 'served', grid: 9, values: ['total', 'kills', 'blocked', 'efficiency'] },
      { id: 'outsides', label: 'Outside hitters', phase: 'all', mode: 'classic', grid: 6, roles: ['outside'], rotations: [4, 3, 2] },
    ];
    const { report, view } = build({ zoneViews });
    expect(view.zones!.pages.map((page) => page.courts.length)).toEqual([1, 6, 3]);
    for (const a4 of [false, true]) {
      const pages = zonePages(report, view, a4).filter((page) => !page.includes(`>${t('bookletNotes')}<`));
      expect(pages.slice(0, 3).map((page) => ['Back row', 'Nine zones by rotation', 'Outside hitters'].find((label) => page.includes(`Zone analysis - ${label}`))), `a4=${a4}`).toEqual(['Back row', 'Nine zones by rotation', 'Outside hitters']);
      const height = Number(pages[0].match(/viewBox="0 0 [\d.]+ ([\d.]+)"/)![1]);
      const width = Number(pages[0].match(/viewBox="0 0 ([\d.]+) [\d.]+"/)![1]);
      pages.slice(0, 3).forEach((page, index) => {
        const courts = [...page.matchAll(/<g transform="translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)"><svg[^>]*viewBox="0 0 240 ([\d.]+)"/g)]
          .map((match) => ({ x: Number(match[1]), y: Number(match[2]), width: 240 * Number(match[3]), height: Number(match[4]) * Number(match[3]) }));
        expect(courts, `a4=${a4} page ${index}`).toHaveLength([1, 6, 3][index]);
        for (const court of courts) {
          expect(court.x).toBeGreaterThanOrEqual(0);
          expect(court.x + court.width).toBeLessThanOrEqual(width);
          expect(court.y + court.height).toBeLessThan(height - 37);
        }
        courts.forEach((a, i) => courts.slice(i + 1).forEach((b) => {
          const apart = a.x + a.width <= b.x + 1e-6 || b.x + b.width <= a.x + 1e-6 || a.y + a.height <= b.y + 1e-6 || b.y + b.height <= a.y + 1e-6;
          expect(apart, `a4=${a4} page ${index}`).toBe(true);
        }));
        // The legend of the page is the one of its view.
        const words = [...page.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]).join(' ');
        expect(words).toContain(index === 1 ? 'Served attacker' : 'Classic zones');
        expect(words).toContain(index === 1 ? 'Kills' : '% of attacks');
        expect(words).not.toContain('one court per setter rotation');
      });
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

  it('puts new views where the zone pages are, drops the removed ones and follows the order of the views', () => {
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

