// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * "Zone analysis" sheet of the tactical report: the opponent's attacks per start zone,
 * one court per rotation, for attacks after reception and in transition. It counts the
 * served attacker (DataVolley "attaccante servito"), which reads the setter's choices.
 */
import { rotationLabel } from '@src/i18n/rotation-label';
import { DEFAULT_DATAVOLLEY_CODE_TABLES } from '@src/domain/match/code-tables';
import type {
  ReportZoneViewConfig,
  ReportZoneViewMode,
  ReportZoneViewPhase,
  ReportZoneViewRole,
  ReportZoneViewValue,
} from '@src/domain/opponent-report/types';
import {
  computeZoneAnalysis,
  extractZoneAnalysisAttacks,
  filterZoneAnalysisAttacks,
  type ZoneAnalysisAttack,
  type ZoneAnalysisFilters,
  type ZoneAnalysisMode,
  type ZoneAnalysisPhase,
  type ZoneAnalysisResult,
  type ZoneAnalysisValue,
} from '@src/features/analytics/zone-analysis/zone-analysis';
import { sanitizeZoneAnalysisChoices } from '@src/features/analytics/zone-analysis/zone-analysis-choices';
import { buildZoneAnalysisCourtSvg } from '@src/features/analytics/zone-analysis/zone-analysis-svg';
import { ROLE_GROUP_SHORT_KEYS, lineupRoles, resolveRoleGroup, type RoleGroup } from '@src/components/player-role/player-role';
import type { RotationNumber } from '@src/features/scouting/model/match-stats';
import { toReportPlayer, type ReportMatchInput } from './report-metrics';
import { SETTER_ROTATION_ORDER, pooledRotationsLabel, type ViewT } from './report-view';
import { SETTER_POOLED_COURT_KEY, chosenSetterRotations, countedSetterRotations } from './setter-rotations';

export const REPORT_ZONE_PHASES = ['reception', 'transition'] as const;
export type ReportZonePhase = (typeof REPORT_ZONE_PHASES)[number];

/** What each zone shows in the report: attacks, share, errors and kill rate. */
export const REPORT_ZONE_VALUES: readonly ZoneAnalysisValue[] = ['total', 'totalPct', 'errors', 'killPct'];

/**
 * Key of the one court that sums several rotations: the same whatever the rotations chosen (and
 * the same as on the setter pages), so what the coach edits on it stays when the choice changes.
 */
export const ZONES_POOLED_COURT_KEY = SETTER_POOLED_COURT_KEY;

// The stored view speaks the words of the Zone analysis tab: a word added on one side only does not compile.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const SAME_WORDS: [
  Same<ReportZoneViewValue, ZoneAnalysisValue>,
  Same<ReportZoneViewMode, ZoneAnalysisMode>,
  Same<ReportZoneViewPhase, ZoneAnalysisPhase>,
  Same<ReportZoneViewRole, RoleGroup>,
] = [true, true, true, true];
void SAME_WORDS;

/** One court of the sheet: a rotation, or several rotations summed (`rotation` null). */
export interface ReportZoneCourt {
  /** Court key for the coach's edits: `P1`..`P6`, or `ZONES_POOLED_COURT_KEY` for the summed court. */
  key: string;
  /** "P4", or "P1 + P6 + P5", or the "all rotations" wording. */
  label: string;
  rotation: number | null;
  svg: string;
  sample: string;
}

/** One page of the sheet: a default phase (after reception, transition) or a custom view. */
export interface ReportZonePage {
  /** The phase, or the id of the custom view: the board piece is `zones:<key>`. */
  key: string;
  title: string;
  total: number;
  courts: ReportZoneCourt[];
  /** What the page shows, in words. The default pages share the sheet's legend. */
  legend: string;
}

export interface ReportZoneView {
  pages: ReportZonePage[];
  /** Legend of the default pages. */
  legend: string;
}

const MAX_ZONE_VIEWS = 24;
const MAX_LABEL_LENGTH = 120;
const ZONE_VIEW_ID = /^[\w.~-]{1,80}$/;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isListOrAbsent = (value: unknown) => value === undefined || value === null || Array.isArray(value);

/**
 * The custom views stored in a report, read safely: a report comes from the local database, from
 * a backup or from the cloud, and may hold anything. A view is kept only when every choice in it
 * is one the Zone analysis tab knows (the tab's own check); the others are left out, and with none
 * left the sheet prints its two default pages. Returns clean copies with nothing but known fields.
 */
export function readReportZoneViews(raw: unknown): ReportZoneViewConfig[] {
  if (!Array.isArray(raw)) return [];
  const views: ReportZoneViewConfig[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    if (views.length >= MAX_ZONE_VIEWS) break;
    if (!isRecord(item) || typeof item.id !== 'string' || !ZONE_VIEW_ID.test(item.id) || ids.has(item.id)) continue;
    if (item.label !== undefined && typeof item.label !== 'string') continue;
    if (item.rotationsTogether !== undefined && typeof item.rotationsTogether !== 'boolean') continue;
    if (![item.setNumbers, item.rotations, item.roles, item.playerKeys, item.evaluations].every(isListOrAbsent)) continue;
    const choices = sanitizeZoneAnalysisChoices({
      filters: {
        team: 'home',
        mode: item.mode,
        grid: item.grid,
        phase: item.phase,
        setNumbers: item.setNumbers ?? [],
        rotations: item.rotations ?? [],
        playerId: item.playerKeys ?? [],
        roles: item.roles ?? [],
        evaluations: item.evaluations ?? [],
      },
      values: item.values ?? REPORT_ZONE_VALUES,
    });
    if (!choices) continue;
    const { filters } = choices;
    const rotations = chosenSetterRotations({ rotations: filters.rotations });
    const playerKeys = Array.isArray(filters.playerId) ? [...new Set(filters.playerId)] : [];
    ids.add(item.id);
    views.push({
      id: item.id,
      label: (item.label ?? '').trim().slice(0, MAX_LABEL_LENGTH),
      phase: filters.phase,
      mode: filters.mode,
      grid: filters.grid,
      ...(filters.setNumbers.length > 0 ? { setNumbers: [...filters.setNumbers].sort((a, b) => a - b) } : {}),
      ...(rotations.length > 0 ? { rotations } : {}),
      ...(item.rotationsTogether === true ? { rotationsTogether: true } : {}),
      ...(filters.roles.length > 0 ? { roles: filters.roles } : {}),
      ...(playerKeys.length > 0 ? { playerKeys } : {}),
      ...(filters.evaluations.length > 0 ? { evaluations: filters.evaluations as ReportZoneViewConfig['evaluations'] } : {}),
      ...(item.values !== undefined ? { values: choices.values } : {}),
    });
  }
  return views;
}

/** The choices of a view as the Zone analysis tab filters them; the opponent is always the team studied. */
export function reportZoneViewFilters(view: ReportZoneViewConfig): ZoneAnalysisFilters {
  return {
    team: 'home',
    mode: view.mode,
    grid: view.grid,
    phase: view.phase,
    setNumbers: view.setNumbers ?? [],
    rotations: chosenSetterRotations(view) as RotationNumber[],
    ...(view.rotationsTogether ? { splitRotations: false } : {}),
    playerId: view.playerKeys ?? [],
    roles: view.roles ?? [],
    evaluations: view.evaluations ?? [],
  };
}

/** The four values of the boxes of a view. */
export function reportZoneViewValues(view: ReportZoneViewConfig): readonly ZoneAnalysisValue[] {
  return view.values && view.values.length === 4 ? view.values : REPORT_ZONE_VALUES;
}

interface ReportZoneAttacks {
  /** The opponent's attacks in every match, each athlete under her report key, the opponent as "home". */
  attacks: ZoneAnalysisAttack[];
  /** Short label of an athlete in a box: jersey and surname. */
  labels: Map<string, string>;
  /** Role of each athlete: from the team list, else the one she played in the starting line-ups, else the libero flag. */
  roleOf: (playerKey: string | undefined) => RoleGroup | null;
}

function collectReportZoneAttacks(inputs: readonly ReportMatchInput[]): ReportZoneAttacks {
  const labels = new Map<string, string>();
  const roles = new Map<string, RoleGroup>();
  const attacks: ZoneAnalysisAttack[] = [];
  for (const input of inputs) {
    const keyById = new Map<string, string>();
    // As in the Zone analysis tab: an athlete without a role in the team list takes the one of the line-ups.
    const fromLineups = lineupRoles(input.events.flatMap((event) => (event.type === 'set_started'
      ? [event.homeLineup.teamSide === input.side ? event.homeLineup : event.awayLineup]
      : [])));
    for (const player of input.roster) {
      const reportPlayer = toReportPlayer(player);
      keyById.set(player.id, reportPlayer.key);
      const surname = player.lastName || player.firstName || '';
      labels.set(reportPlayer.key, `${reportPlayer.jersey} ${surname}`.trim().slice(0, 14));
      const role = resolveRoleGroup({ role: player.role, lineupRole: fromLineups.get(player.id), isLibero: player.isLibero });
      if (role && !roles.has(reportPlayer.key)) roles.set(reportPlayer.key, role);
    }
    for (const attack of extractZoneAnalysisAttacks(input.rallies, input.codeTables ?? DEFAULT_DATAVOLLEY_CODE_TABLES)) {
      if (attack.teamSide !== input.side) continue;
      // The same athlete across matches: count her under her report key.
      const key = attack.touch.playerId ? keyById.get(attack.touch.playerId) ?? attack.touch.playerId : undefined;
      attacks.push({ ...attack, touch: { ...attack.touch, playerId: key } });
    }
  }
  return { attacks, labels, roleOf: (playerKey) => (playerKey ? roles.get(playerKey) ?? null : null) };
}

/** The numbers of one court of a custom view, before they are drawn. */
export interface ReportZoneCourtResult {
  key: string;
  /** The rotation of the court, or null when it sums `rotations`. */
  rotation: number | null;
  /** Summed court only: its rotations in reading order (P1, P6, P5, P4, P3, P2). */
  rotations?: number[];
  result: ZoneAnalysisResult;
}

/**
 * The courts of a custom view, counted by the functions of the Zone analysis tab (same filter,
 * same sums), so the report and the tab give the same numbers for the same choices.
 */
export function computeReportZoneCourts(inputs: readonly ReportMatchInput[], view: ReportZoneViewConfig): ReportZoneCourtResult[] {
  return zoneCourtResults(collectReportZoneAttacks(inputs), view);
}

function zoneCourtResults({ attacks, roleOf }: ReportZoneAttacks, view: ReportZoneViewConfig): ReportZoneCourtResult[] {
  // The opponent plays on either side from match to match: for the filter it is always "home".
  const ofTeam = attacks.map((attack) => (attack.teamSide === 'home' ? attack : { ...attack, teamSide: 'home' as const }));
  const filtered = filterZoneAnalysisAttacks(ofTeam, reportZoneViewFilters(view), roleOf);
  if (view.rotationsTogether) {
    return [{ key: ZONES_POOLED_COURT_KEY, rotation: null, rotations: countedSetterRotations(view), result: computeZoneAnalysis(filtered, view.mode, view.grid) }];
  }
  const counted = countedSetterRotations(view);
  // Court order as on the default pages: front row P4 P3 P2, back row P5 P6 P1.
  return SETTER_ROTATION_ORDER.filter((rotation) => counted.includes(rotation)).map((rotation) => ({
    key: `P${rotation}`,
    rotation,
    result: computeZoneAnalysis(filtered.filter((attack) => attack.rotation === rotation), view.mode, view.grid),
  }));
}

const ZONE_VALUE_KEYS: Record<ZoneAnalysisValue, string> = {
  total: 'zoneAnalysisValueTotal',
  totalPct: 'zoneAnalysisValueTotalPct',
  kills: 'zoneAnalysisValueKills',
  killPct: 'zoneAnalysisValueKillPct',
  errors: 'zoneAnalysisValueErrors',
  blocked: 'zoneAnalysisValueBlocked',
  efficiency: 'zoneAnalysisValueEfficiency',
  pointsWon: 'zoneAnalysisValuePointsWon',
  pointsLost: 'zoneAnalysisValuePointsLost',
};

const phaseTitle = (phase: ReportZonePhase, t: ViewT) => t(phase === 'reception' ? 'zoneAnalysisPhaseReception' : 'zoneAnalysisPhaseTransition');

/**
 * What a custom view shows, in the words of the Zone analysis tab: its choices (as the tab writes
 * them under a court) and the four values of a box in their order (top left, top right, bottom
 * left, bottom right). The rotations are in the court titles.
 */
function customLegend(view: ReportZoneViewConfig, labels: ReadonlyMap<string, string>, t: ViewT): string {
  const choices = [
    t(view.mode === 'served' ? 'zoneAnalysisModeServed' : 'zoneAnalysisModeClassic'),
    t(view.grid === 9 ? 'zoneAnalysisGrid9' : 'zoneAnalysisGrid6'),
    view.phase === 'all' ? null : phaseTitle(view.phase, t),
    view.setNumbers?.length ? `${t('filterSet')} ${view.setNumbers.join(', ')}` : null,
    view.roles?.length ? `${t('roleFilterLabel')}: ${view.roles.map((role) => t(ROLE_GROUP_SHORT_KEYS[role])).join(', ')}` : null,
    view.playerKeys?.length ? `${t('zoneAnalysisPlayer')}: ${view.playerKeys.map((key) => labels.get(key) ?? '?').join(', ')}` : null,
    view.evaluations?.length ? `${t('zoneAnalysisResult')}: ${view.evaluations.join(' ')}` : null,
  ].filter(Boolean).join(' · ');
  return `${choices} · ${t('zoneAnalysisValues')}: ${reportZoneViewValues(view).map((value) => t(ZONE_VALUE_KEYS[value])).join(', ')}`;
}

function customPage(source: ReportZoneAttacks, view: ReportZoneViewConfig, t: ViewT): ReportZonePage {
  const results = zoneCourtResults(source, view);
  const values = reportZoneViewValues(view);
  // Every court of a view keeps the same height, so the nets line up on the page.
  const reserveSetterBox = view.mode === 'served' && results.some(({ result }) => result.boxes.setter.attacks.length > 0);
  const courts = results.map(({ key, rotation, rotations, result }) => {
    const label = rotation === null ? pooledRotationsLabel(rotations ?? [], t) : rotationLabel(t, rotation);
    const withoutZone = result.noZone.attacks.length;
    return {
      key,
      label,
      rotation,
      // The attacks without a start zone count in the total, as in the tab, and are in no box.
      sample: [t('opponentReportZonesSample', { n: result.total }), ...(withoutZone > 0 ? [`${t('zoneAnalysisNoZone')}: ${withoutZone}`] : [])].join(' · '),
      svg: buildZoneAnalysisCourtSvg(result, {
        title: label,
        values,
        grid: view.grid,
        showSetterBox: view.mode === 'served' && result.boxes.setter.attacks.length > 0,
        reserveSetterBox,
        setterLabel: t('zoneAnalysisSetterBox'),
        playerLabel: (id) => source.labels.get(id) ?? '?',
      }),
    };
  });
  return {
    key: view.id,
    title: view.label || (view.phase === 'all' ? t('opponentReportSheet_zones') : phaseTitle(view.phase, t)),
    total: results.reduce((sum, { result }) => sum + result.total, 0),
    courts,
    legend: customLegend(view, source.labels, t),
  };
}

/**
 * The sheet's pages. Without custom views (none stored, or none that can be read): the two
 * default pages, exactly as before the views existed. With custom views: one page per view.
 */
export function buildReportZoneView(
  inputs: readonly ReportMatchInput[],
  t: ViewT,
  zoneViews?: unknown,
): ReportZoneView {
  const source = collectReportZoneAttacks(inputs);
  const { attacks, labels } = source;
  const legend = t('opponentReportZonesLegend');
  const views = readReportZoneViews(zoneViews);
  if (views.length > 0) return { pages: views.map((view) => customPage(source, view, t)), legend };

  const pages = REPORT_ZONE_PHASES.map((phase) => {
    const inPhase = attacks.filter((a) => a.phase === phase && (a.servedZone ?? a.realZone) !== null);
    // Every court of a phase keeps the same height, so the nets line up on the page.
    const results = SETTER_ROTATION_ORDER.map((rotation) => ({
      rotation,
      result: computeZoneAnalysis(inPhase.filter((a) => a.rotation === rotation), 'served', 6),
    }));
    const reserveSetterBox = results.some(({ result }) => result.boxes.setter.attacks.length > 0);
    const courts = results.map(({ rotation, result }) => {
      return {
        key: `P${rotation}`,
        label: rotationLabel(t, rotation),
        rotation,
        sample: t('opponentReportZonesSample', { n: result.total }),
        svg: buildZoneAnalysisCourtSvg(result, {
          title: rotationLabel(t, rotation),
          values: REPORT_ZONE_VALUES,
          showSetterBox: result.boxes.setter.attacks.length > 0,
          reserveSetterBox,
          setterLabel: t('zoneAnalysisSetterBox'),
          playerLabel: (id) => labels.get(id) ?? '?',
        }),
      };
    });
    return {
      key: phase,
      title: phaseTitle(phase, t),
      total: inPhase.length,
      courts,
      legend,
    };
  });

  return { pages, legend };
}

/** Board piece of a page of the sheet: `zones:reception`, `zones:transition`, or `zones:<view id>`. */
export const zonesPieceId = (key: string) => `zones:${key}`;
