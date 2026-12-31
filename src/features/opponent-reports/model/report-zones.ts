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
import { ROLE_GROUPS, ROLE_GROUP_NAME_KEYS, ROLE_GROUP_SHORT_KEYS, lineupRoles, resolveRoleGroup, type RoleGroup } from '@src/components/player-role/player-role';
import type { RotationNumber } from '@src/features/scouting/model/match-stats';
import { athleteRoles } from './athlete-roles';
import { toReportPlayer, type ReportMatchInput } from './report-metrics';
import { SETTER_ROTATION_ORDER, pooledRotationsLabel, pooledRotationsTitle, type ViewT } from './report-view';
import { SETTER_POOLED_COURT_KEY, chosenSetterRotations, countedSetterRotations, setterRotationPresetOf } from './setter-rotations';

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
  /** A view of the coach: it stays on the board even with no attack in it, so she sees it and can change it. */
  custom?: boolean;
  /** A view of the coach, the two halves of its legend: its choices, and what the four values and the frames are. */
  choices?: string;
  valuesLegend?: string;
}

export interface ReportZoneView {
  pages: ReportZonePage[];
  /** Legend of the default pages. */
  legend: string;
}

/**
 * The two default pages written as views: what the editor lists before the coach changes anything.
 * Their ids are the default pieces' (`zones:reception`, `zones:transition`), so what was edited on
 * those pages stays when the views are saved.
 */
export function defaultReportZoneViews(): ReportZoneViewConfig[] {
  return REPORT_ZONE_PHASES.map((phase) => ({ id: phase, label: '', phase, mode: 'served', grid: 6 }));
}

const MAX_ZONE_VIEWS = 24;
/** Longest name of a view: about what three lines of a band title hold. The editor's field stops there. */
export const REPORT_ZONE_VIEW_LABEL_MAX = 120;
const MAX_LABEL_LENGTH = REPORT_ZONE_VIEW_LABEL_MAX;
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
      // Kept as typed (the editor shows it while the coach writes); trimmed where it is printed.
      label: (item.label ?? '').slice(0, MAX_LABEL_LENGTH),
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
  const listed = athleteRoles(inputs.map((input) => input.roster), inputs[0]?.teamRoles);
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
      const role = resolveRoleGroup({ role: listed.get(reportPlayer.key), lineupRole: fromLineups.get(player.id), isLibero: player.isLibero });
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

/** What the editor of the views offers, from the matches of the report. */
export interface ReportZoneOptions {
  /** The opponent's attackers, by jersey number. */
  attackers: Array<{ key: string; label: string; role: RoleGroup | null }>;
  /** The roles those attackers have, in the usual order. */
  roles: RoleGroup[];
  /** The set numbers played: "set 1" is the first set of every match. */
  setNumbers: number[];
}

export function collectReportZoneOptions(inputs: readonly ReportMatchInput[]): ReportZoneOptions {
  const { attacks, labels, roleOf } = collectReportZoneAttacks(inputs);
  const keys = [...new Set(attacks.flatMap((attack) => (attack.touch.playerId ? [attack.touch.playerId] : [])))];
  const attackers = keys
    .map((key) => ({ key, label: labels.get(key) ?? '?', role: roleOf(key) }))
    .sort((a, b) => (parseInt(a.label, 10) || 0) - (parseInt(b.label, 10) || 0) || a.label.localeCompare(b.label));
  return {
    attackers,
    roles: ROLE_GROUPS.filter((role) => attackers.some((attacker) => attacker.role === role)),
    setNumbers: [...new Set(attacks.map((attack) => attack.setNumber))].sort((a, b) => a - b),
  };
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

export const ZONE_VALUE_KEYS: Record<ZoneAnalysisValue, string> = {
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

/** The rotations of a view in words: the preset's name, "P1 + P6" when summed, "P1 · P6" one court each; null when it keeps all six, one court each. */
function rotationWords(view: ReportZoneViewConfig, t: ViewT): string | null {
  const chosen = chosenSetterRotations(view);
  if (view.rotationsTogether) return pooledRotationsTitle(countedSetterRotations(view), t);
  if (chosen.length === 0) return null;
  const preset = setterRotationPresetOf(chosen);
  return preset ? pooledRotationsTitle(chosen, t) : chosen.map((rotation) => rotationLabel(t, rotation)).join(' · ');
}

/**
 * The title of a view the coach has not named: its choices in a few words ("After reception",
 * "Setter back row (3 attackers) · Outside hitter"). The two default pages keep their titles.
 */
export function reportZoneViewAutoLabel(view: ReportZoneViewConfig, playerLabel: (key: string) => string, t: ViewT): string {
  const parts = [
    view.phase === 'all' ? null : phaseTitle(view.phase, t),
    rotationWords(view, t),
    view.roles?.length ? view.roles.map((role) => t(ROLE_GROUP_NAME_KEYS[role])).join(', ') : null,
    view.playerKeys?.length ? view.playerKeys.map(playerLabel).join(', ') : null,
    view.evaluations?.length ? view.evaluations.join(' ') : null,
    view.setNumbers?.length ? `${t('filterSet')} ${view.setNumbers.join(', ')}` : null,
    view.mode === 'classic' ? t('zoneAnalysisModeClassic') : null,
    view.grid === 9 ? t('zoneAnalysisGrid9') : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : t('opponentReportAttackAll');
}

/**
 * What a custom view shows: its choices in the words of the Zone analysis tab (as the tab writes
 * them under a court; the rotations are in the court titles), then what the four values of a box
 * and the two frames are.
 */
function customLegend(view: ReportZoneViewConfig, labels: ReadonlyMap<string, string>, t: ViewT): { legend: string; choices: string; valuesLegend: string } {
  const choices = [
    t(view.mode === 'served' ? 'zoneAnalysisModeServed' : 'zoneAnalysisModeClassic'),
    t(view.grid === 9 ? 'zoneAnalysisGrid9' : 'zoneAnalysisGrid6'),
    view.phase === 'all' ? null : phaseTitle(view.phase, t),
    view.setNumbers?.length ? `${t('filterSet')} ${view.setNumbers.join(', ')}` : null,
    view.roles?.length ? `${t('roleFilterLabel')}: ${view.roles.map((role) => t(ROLE_GROUP_SHORT_KEYS[role])).join(', ')}` : null,
    view.playerKeys?.length ? `${t('zoneAnalysisPlayer')}: ${view.playerKeys.map((key) => labels.get(key) ?? '?').join(', ')}` : null,
    view.evaluations?.length ? `${t('zoneAnalysisResult')}: ${view.evaluations.join(' ')}` : null,
  ].filter(Boolean).join(' · ');
  const [v1, v2, v3, v4] = reportZoneViewValues(view).map((value) => t(ZONE_VALUE_KEYS[value]));
  const valuesLegend = t('opponentReportZonesLegendCustom', { v1, v2, v3, v4 });
  return { legend: `${choices}. ${valuesLegend}`, choices, valuesLegend };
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
        // One court for several rotations is printed large: more attackers per zone, in boxes a little
        // taller when they are nine. Nine zones in a small court: the lines that fit. Either way the
        // lines stay clear of the zone number and "+N" counts the attackers left out.
        ...(rotation === null ? { maxPlayers: 5, overflowMark: true, ...(view.grid === 9 ? { boxHeight: 74 } : {}) } : view.grid === 9 ? { overflowMark: true } : {}),
      }),
    };
  });
  return {
    key: view.id,
    title: view.label.trim() || reportZoneViewAutoLabel(view, (key) => source.labels.get(key) ?? '?', t),
    total: results.reduce((sum, { result }) => sum + result.total, 0),
    courts,
    ...customLegend(view, source.labels, t),
    custom: true,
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
