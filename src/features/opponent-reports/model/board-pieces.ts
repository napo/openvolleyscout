/**
 * Pure model for the interactive Board / PDF Composer:
 * selects analysis pieces ("pezzi") across sheets, applies user text/table/SVG
 * overrides, manages ordering and extra free-drawing sheets, and produces the
 * resolved sequence rendered both on the Board tab and in the exported A4 PDF.
 */
import { hasDefenseScheme } from './defense-scheme';
import { rotationLabel } from '@src/i18n/rotation-label';
import { rotateSvgMarkup } from '@src/lib/utils/chart-rotation';
import {
  normalizeOpponentReportSheets,
  type OpponentReport,
  type OpponentReportBooklet,
  type OpponentReportDrawing,
  type OpponentReportPieceEdit,
  type OpponentReportSheetId,
  type ReportZoneViewConfig,
} from '@src/domain/opponent-report/types';
import type { AttackerVideoLink } from './attacker-video-links';
import { buildReceptionFormationSvg } from './reception-formation';
import { playerLabel } from './report-keys';
import {
  SETTER_ROTATION_ORDER,
  attackerNotesKey,
  
  SERVE_NOTES_KEY,
  SERVE_TARGETS_NOTES_KEY,
  SETTER_NOTES_KEY,
  type ReportView,
  type TeamPlayerInfo,
  type ViewCell,
  type ViewT,
  type ViewTable } from './report-view';
import { buildTacticalBoardSvg, extractEditableDrawingFromSvg } from './tactical-board';
import { SETTER_POOLED_COURT_KEY } from './setter-rotations';
import { defaultReportZoneViews, readReportZoneViews, zonesPieceId } from './report-zones';

export const PIECE_KEYS_MAIN = 'keys:main';
export const PIECE_TEAM_ROSTER = 'team:roster';
export const PIECE_TEAM_STARTS = 'team:starts';
export const PIECE_TEAM_LINEUP = 'team:lineup';
export const PIECE_TEAM_STARTERS = 'team:starters';
export const PIECE_OVERVIEW_ROTATIONS = 'overview:rotations';
export const PIECE_OVERVIEW_STRENGTHS = 'overview:strengths-weaknesses';
export const PIECE_OVERVIEW_ERRORS = 'overview:errors';
export const PIECE_OVERVIEW_BREAK_REACTION = 'overview:break-reaction';
export const PIECE_RECEPTION_SUMMARY = 'reception:summary';
export const PIECE_RECEPTION_FORMATIONS = 'reception:formations';
export const PIECE_RECEPTION_RECEIVERS = 'reception:receivers';
export const PIECE_RECEPTION_FIRST_BALL = 'reception:first-ball';
export const PIECE_RECEPTION_POSITIVE = 'reception:positive-reception';
export const PIECE_RECEPTION_SERVE_TARGETS = 'reception:serve-targets';

/** "Back to the same attacker?" table of one setter. */
export const setterRepeatPieceId = (playerKey: string) => `setter-repeat:${playerKey}`;
export const setterPieceId = (playerKey: string, bandKey: string) =>
  `setter:${playerKey}:${bandKey}`;
export const attackerPieceId = (playerKey: string, viewId?: string) =>
  viewId ? `attacker:${playerKey}:${viewId}` : `attacker:${playerKey}`;
export const attackerPlayerKeyFromPieceId = (pieceId: string): string =>
  pieceId.startsWith('attacker:') ? pieceId.slice('attacker:'.length).split(':')[0] : '';
export const attackerViewIdFromPieceId = (pieceId: string): string | undefined => {
  if (!pieceId.startsWith('attacker:')) return undefined;
  const rest = pieceId.slice('attacker:'.length);
  const sep = rest.indexOf(':');
  return sep >= 0 ? rest.slice(sep + 1) : undefined;
};
export const servePieceId = (playerKey: string) => `serve:${playerKey}`;
export const extraPieceId = (drawingId: string) => `extra:${drawingId}`;

export interface ResolvedBoardCourt {
  key: string;
  label: string;
  /** Original generated SVG before user edits. */
  rawSvg: string;
  /** Final SVG to display/print (edited drawing SVG if customized, else `rawSvg`). */
  svg: string;
  /** Present when the user has customized this court diagram on the board. */
  drawing?: OpponentReportDrawing;
  sample?: string;
  badge?: ViewCell;
  /** "The dots show how we line up in defence": only on a court whose drawing has defence dots. */
  defenseCaption?: string;
}

export interface ResolvedBoardPiece {
  id: string;
  sheetId: OpponentReportSheetId;
  kind:
    | 'ordered-list'
    | 'table'
    | 'dual-bullets'
    | 'court-grid'
    | 'court-with-bullets'
    | 'player-card'
    | 'extra-sheet';
  title: string;
  subtitle?: string;
  itemsTitle?: string;
  items?: string[];
  secondaryItemsTitle?: string;
  secondaryItems?: string[];
  tableTitle?: string;
  table?: ViewTable;
  court?: ResolvedBoardCourt;
  courts?: ResolvedBoardCourt[];
  videoLink?: AttackerVideoLink;
  /** Team line-up: 8 cells (zones 1 to 6, two libero cells) of up to two athletes, with their labels. */
  lineupCells?: TeamPlayerInfo[][];
  lineupLabels?: string[];
  drawingId?: string;
  drawing?: OpponentReportDrawing;
  note: string;
  isModified: boolean;
  /** Heading of this piece when it shares a page with others of its kind ("Back to the same attacker?" of two setters). */
  sectionTitle?: string;
  /** On the board only (a zone view with no attack in it): no page in the booklet, the files or the share link. */
  unprinted?: boolean;
}

function applyTableEdit(base: ViewTable, edit?: OpponentReportPieceEdit['table']): ViewTable {
  if (!edit) return base;
  const columns = base.columns.map((col, colIndex) => edit.columns?.[colIndex] ?? col);
  const rows = base.rows.map((row, rowIndex) =>
    row.map((cell, cellIndex) => {
      const overrideText = edit.rows?.[rowIndex]?.[cellIndex];
      return overrideText !== undefined ? { ...cell, text: overrideText } : cell;
    }),
  );
  return { columns, rows };
}

function resolveCourt(
  _pieceId: string,
  courtKey: string,
  label: string,
  rawSvg: string,
  edit: OpponentReportPieceEdit | undefined,
  netLabel: string,
  defaultSample?: string,
  defaultBadge?: ViewCell,
  showNames = true,
): ResolvedBoardCourt {
  const customDrawing = edit?.courtDrawings?.[courtKey];
  const svg = rotateSvgMarkup(
    customDrawing ? buildTacticalBoardSvg(customDrawing, { netLabel, showNames }) : rawSvg,
    edit?.courtRotations?.[courtKey],
  );
  const sample = edit?.courtSamples?.[courtKey] ?? defaultSample;
  const badgeOverride = edit?.courtBadges?.[courtKey];
  const badge = defaultBadge
    ? { ...defaultBadge, text: badgeOverride !== undefined ? badgeOverride : defaultBadge.text }
    : undefined;
  return {
    key: courtKey,
    label,
    rawSvg,
    svg,
    ...(customDrawing ? { drawing: customDrawing } : {}),
    ...(sample !== undefined ? { sample } : {}),
    ...(badge ? { badge } : {}),
  };
}

function hasPieceEdit(edit: OpponentReportPieceEdit | undefined): boolean {
  if (!edit) return false;
  return (
    edit.title !== undefined
    || edit.subtitle !== undefined
    || edit.itemsTitle !== undefined
    || edit.items !== undefined
    || edit.secondaryItemsTitle !== undefined
    || edit.secondaryItems !== undefined
    || edit.table !== undefined
    || (edit.courtSamples !== undefined && Object.keys(edit.courtSamples).length > 0)
    || (edit.courtBadges !== undefined && Object.keys(edit.courtBadges).length > 0)
    || (edit.courtDrawings !== undefined && Object.keys(edit.courtDrawings).length > 0)
    || (edit.courtRotations !== undefined && Object.keys(edit.courtRotations).length > 0)
    || (edit.serveHeatmapEdits !== undefined && Object.keys(edit.serveHeatmapEdits).length > 0)
    || edit.note !== undefined
    || edit.noteStyle !== undefined
    || edit.noteRuns !== undefined
  );
}

/**
 * Builds the complete catalog of pieces from the current report and calculated view.
 */
export function buildBoardPieceCatalog(
  report: OpponentReport,
  view: ReportView,
  t: ViewT,
): Map<string, ResolvedBoardPiece> {
  const catalog = new Map<string, ResolvedBoardPiece>();
  const edits = report.pieceEdits ?? {};
  const netLabel = t('opponentReportNet');

  // ── 1. Keys ────────────────────────────────────────────────────────────────
  {
    const id = PIECE_KEYS_MAIN;
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'keys',
      kind: 'ordered-list',
      title: edit?.title ?? t('opponentReportSheet_keys'),
      items: edit?.items ?? (report.booklet || report.keys ? view.keys.filter((entry, index) => index < 5 && (index < 3 || entry.includeInPrint !== false)) : view.keys).map((entry) => entry.text),
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
    });
  }

  // ── 1b. Team: roster and starting rotations ───────────────────────────────
  if (view.team?.roster.rows.length) {
    const id = PIECE_TEAM_ROSTER;
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'team',
      kind: 'table',
      title: edit?.title ?? t('teamRosterTitle'),
      table: applyTableEdit(view.team.roster, edit?.table),
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
    });
  }
  if (view.team?.hasStarts) {
    const id = PIECE_TEAM_STARTS;
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'team',
      kind: 'table',
      title: edit?.title ?? t('teamStartsTitle'),
      subtitle: edit?.subtitle ?? t('teamStartsCaption'),
      table: applyTableEdit(view.team.starts, edit?.table),
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
    });
  }

  if (view.team?.lineupCells) {
    const team = view.team;
    const byKey = new Map((team.players ?? []).map((player) => [player.key, player]));
    const cells = resolveLineupCells(edits[PIECE_TEAM_LINEUP]?.lineupCells ?? team.lineupCells!, byKey);
    const labels = ['1', '2', '3', '4', '5', '6', ...(team.liberoLabels ?? ['L', 'L'])];
    const lineupEdit = edits[PIECE_TEAM_LINEUP];
    catalog.set(PIECE_TEAM_LINEUP, {
      id: PIECE_TEAM_LINEUP,
      sheetId: 'team',
      kind: 'table',
      title: lineupEdit?.title ?? t('teamLineupTitle'),
      subtitle: lineupEdit?.subtitle ?? team.lineupCaption,
      table: {
        columns: [t('teamColZone'), t('teamColName')],
        rows: cells.map((cell, index) => [{ text: labels[index] }, { text: cell.map((key) => playerLabel(byKey.get(key)!)).join(' / ') }]),
      },
      lineupCells: cells.map((cell) => cell.map((key) => byKey.get(key)!)),
      lineupLabels: labels,
      note: lineupEdit?.note ?? '',
      isModified: hasPieceEdit(lineupEdit),
    });
    // The starters' statistics follow the athletes in the cells.
    const starters = [...new Set(cells.flat())].map((key) => byKey.get(key)!);
    const startersEdit = edits[PIECE_TEAM_STARTERS];
    if (starters.length) {
      catalog.set(PIECE_TEAM_STARTERS, {
        id: PIECE_TEAM_STARTERS,
        sheetId: 'team',
        kind: 'table',
        title: startersEdit?.title ?? t('teamStartersTitle'),
        table: applyTableEdit({ columns: team.startersColumns ?? [], rows: starters.map((player) => player.stats) }, startersEdit?.table),
        note: startersEdit?.note ?? '',
        isModified: hasPieceEdit(startersEdit),
      });
    }
  }

  // ── 2. Overview ────────────────────────────────────────────────────────────
  {
    const id = PIECE_OVERVIEW_ROTATIONS;
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'overview',
      kind: 'table',
      title: edit?.title ?? t('opponentReportRotations'),
      table: applyTableEdit(view.overview.rotations, edit?.table),
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
    });
  }
  {
    const id = PIECE_OVERVIEW_STRENGTHS;
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'overview',
      kind: 'dual-bullets',
      title: edit?.title ?? `${t('opponentReportStrengths')} / ${t('opponentReportWeaknesses')}`,
      itemsTitle: edit?.itemsTitle ?? t('opponentReportStrengths'),
      items: edit?.items ?? view.overview.strengths,
      secondaryItemsTitle: edit?.secondaryItemsTitle ?? t('opponentReportWeaknesses'),
      secondaryItems: edit?.secondaryItems ?? view.overview.weaknesses,
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
    });
  }
  {
    const id = PIECE_OVERVIEW_ERRORS;
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'overview',
      kind: 'table',
      title: edit?.title ?? t('opponentReportErrors'),
      table: applyTableEdit(view.overview.errors, edit?.table),
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
    });
  }
  {
    const id = PIECE_OVERVIEW_BREAK_REACTION;
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'overview',
      kind: 'table',
      title: edit?.title ?? t('opponentReportBreakReaction'),
      subtitle: edit?.subtitle ?? t('opponentReportBreakReactionHelp'),
      table: applyTableEdit(view.overview.breakReaction, edit?.table),
      note: edit?.note ?? view.overview.notes,
      isModified: hasPieceEdit(edit),
    });
  }

  // ── 3. Reception ───────────────────────────────────────────────────────────
  {
    const id = PIECE_RECEPTION_SUMMARY;
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'reception',
      kind: 'dual-bullets',
      title: edit?.title ?? t('opponentReportSheet_reception'),
      subtitle: edit?.subtitle ?? view.reception.summary,
      itemsTitle: edit?.itemsTitle ?? t('opponentReportDoesWell'),
      items: edit?.items ?? view.reception.good,
      secondaryItemsTitle: edit?.secondaryItemsTitle ?? t('opponentReportDoesBadly'),
      secondaryItems: edit?.secondaryItems ?? view.reception.bad,
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
    });
  }
  {
    const id = PIECE_RECEPTION_FORMATIONS;
    const edit = edits[id];
    const showNames = report.showServeTargetNames !== false;
    const courts = view.reception.formations.map(({ title, formation }) => {
      const courtKey = `P${formation.rotation}`;
      const rawSvg = buildReceptionFormationSvg(formation, { title, net: netLabel }, { showNames });
      return resolveCourt(id, courtKey, title, rawSvg, edit, netLabel, undefined, undefined, showNames);
    });
    catalog.set(id, {
      id,
      sheetId: 'reception',
      kind: 'court-grid',
      title: edit?.title ?? t('opponentReportFormations'),
      subtitle: edit?.subtitle ?? view.reception.formationSystem,
      courts,
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
    });
  }
  {
    const id = PIECE_RECEPTION_RECEIVERS;
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'reception',
      kind: 'table',
      title: edit?.title ?? t('opponentReportReceivers'),
      table: applyTableEdit(view.reception.receivers, edit?.table),
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
    });
  }
  {
    const id = PIECE_RECEPTION_FIRST_BALL;
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'reception',
      kind: 'table',
      title: edit?.title ?? t('opponentReportFirstBall'),
      table: applyTableEdit(view.reception.firstBall, edit?.table),
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
    });
  }
  {
    const id = PIECE_RECEPTION_POSITIVE;
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'reception',
      kind: 'table',
      title: edit?.title ?? t('opponentReportPositiveReception'),
      subtitle: edit?.subtitle ?? t('opponentReportPositiveReceptionHelp'),
      table: applyTableEdit(view.reception.positiveReception, edit?.table),
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
    });
  }
  {
    const id = PIECE_RECEPTION_SERVE_TARGETS;
    const edit = edits[id];
    const recommendations = new Map(view.serveTargets.recommendations.map((entry) => [entry.rotation, entry.text]));
    const courts = [...view.serveTargets.formations].sort((a, b) => SETTER_ROTATION_ORDER.findIndex(rotation => rotation === a.formation.rotation) - SETTER_ROTATION_ORDER.findIndex(rotation => rotation === b.formation.rotation)).map(({ title, formation }) => {
      const courtKey = `P${formation.rotation}`;
      return resolveCourt(
        id,
        courtKey,
        rotationLabel(t, formation.rotation),
        buildReceptionFormationSvg(formation, { title, net: netLabel }, { showNames: report.showServeTargetNames !== false }),
        edit,
        netLabel,
        recommendations.get(formation.rotation) ?? t('opponentReportServeTargetNone'),
        undefined,
        report.showServeTargetNames !== false,
      );
    });
    catalog.set(id, {
      id,
      sheetId: 'serveTargets',
      kind: 'court-grid',
      title: edit?.title ?? t('opponentReportServeTargets'),
      ...(edit?.subtitle !== undefined ? { subtitle: edit.subtitle } : {}),
      courts,
      note: edit?.note ?? report.freeTexts[SERVE_TARGETS_NOTES_KEY] ?? '',
      isModified: hasPieceEdit(edit),
    });
  }

  // ── 4. Setter ──────────────────────────────────────────────────────────────
  for (const group of view.setter.groups) {
    const setterLabel = playerLabel(group.player);
    for (const band of group.bands) {
      const id = setterPieceId(group.player.key, band.key);
      const edit = edits[id];
      const athletesLine = band.players.length > 0
        ? `${t('opponentReportSetterPlayersInBand')}: ${band.players
          .map((player) => playerLabel(player))
          .join(' · ')}`
        : '';
      const courts = [...band.courts].sort((a, b) => SETTER_ROTATION_ORDER.findIndex(rotation => rotation === a.rotation) - SETTER_ROTATION_ORDER.findIndex(rotation => rotation === b.rotation)).map((court) => {
        // One rotation: its own key. Several rotations summed: one key whatever the rotations,
        // so the coach's edits on that court stay when the choice of rotations changes.
        const courtKey = court.rotation === null ? SETTER_POOLED_COURT_KEY : `P${court.rotation}`;
        return resolveCourt(
          id,
          courtKey,
          court.rotation === null ? court.label ?? t('allRotations') : rotationLabel(t, court.rotation),
          court.svg,
          edit,
          netLabel,
          court.sample,
          court.predictability,
        );
      });
      catalog.set(id, {
        id,
        sheetId: 'setter',
        kind: 'court-grid',
        title: edit?.title ?? `${setterLabel} - ${band.title}`,
        subtitle: edit?.subtitle ?? [view.advice?.[`setter:${group.player.key}`], athletesLine, view.setter.legend].filter(Boolean).join(' · '),
        courts,
        videoLink: band.videoLink,
        note: edit?.note ?? report.freeTexts[SETTER_NOTES_KEY] ?? '',
        isModified: hasPieceEdit(edit),
      });
    }
    if (group.repeat) {
      const id = setterRepeatPieceId(group.player.key);
      const edit = edits[id];
      catalog.set(id, {
        id,
        sheetId: 'setter',
        kind: 'table',
        title: edit?.title ?? `${t('setterRepeatTitle')} · ${setterLabel}`,
        sectionTitle: edit?.title ?? setterLabel,
        subtitle: edit?.subtitle ?? t('setterRepeatHelp'),
        table: applyTableEdit(group.repeat, edit?.table),
        note: edit?.note ?? '',
        isModified: hasPieceEdit(edit),
      });
    }
  }

  // ── 5. Attackers ───────────────────────────────────────────────────────────
  for (const attacker of view.attackers) {
    const id = attackerPieceId(attacker.player.key);
    const edit = edits[id];
    const label = playerLabel(attacker.player);
    catalog.set(id, {
      id,
      sheetId: 'attackers',
      kind: 'player-card',
      title: edit?.title ?? label,
      subtitle: edit?.subtitle ?? view.advice?.[`attack:${attacker.player.key}`],
      court: resolveCourt(id, 'main', label, attacker.courtSvg, edit, netLabel, attacker.courtSample),
      tableTitle: edit?.itemsTitle ?? t('opponentReportAttackPerformance'),
      table: applyTableEdit(attacker.highlights, edit?.table),
      videoLink: attacker.videoLink,
      note: edit?.note ?? report.freeTexts[attackerNotesKey(attacker.player.key)] ?? attacker.notes,
      isModified: hasPieceEdit(edit),
    });
  }
  for (const customView of view.attackerViews ?? []) {
    for (const attacker of customView.attackers) {
      const id = attackerPieceId(attacker.player.key, customView.id);
      const edit = edits[id];
      const label = `${playerLabel(attacker.player)} - ${customView.label}`;
      catalog.set(id, {
        id,
        sheetId: 'attackers',
        kind: 'player-card',
        title: edit?.title ?? label,
        subtitle: edit?.subtitle ?? view.advice?.[`attack:${attacker.player.key}`],
        court: resolveCourt(id, 'main', label, attacker.courtSvg, edit, netLabel, attacker.courtSample),
        tableTitle: edit?.itemsTitle ?? t('opponentReportAttackPerformance'),
        table: applyTableEdit(attacker.highlights, edit?.table),
        videoLink: attacker.videoLink,
        note: edit?.note ?? report.freeTexts[attackerNotesKey(attacker.player.key)] ?? attacker.notes,
        isModified: hasPieceEdit(edit),
      });
    }
  }

  // ── 5b. Zone analysis ──────────────────────────────────────────────────────
  // One piece per page of the sheet: the two default phases, or the coach's custom views.
  for (const page of view.zones?.pages ?? []) {
    const id = zonesPieceId(page.key);
    const edit = edits[id];
    catalog.set(id, {
      id,
      sheetId: 'zones',
      kind: 'court-grid',
      title: edit?.title ?? `${t('opponentReportSheet_zones')} - ${page.title}`,
      subtitle: edit?.subtitle ?? page.legend,
      courts: page.courts.map((court) => resolveCourt(id, court.key, court.label, court.svg, edit, netLabel, court.sample)),
      note: edit?.note ?? '',
      isModified: hasPieceEdit(edit),
      // A view with no attack stays on the board, where the coach can change it, and is not printed.
      ...(page.custom && page.total === 0 ? { unprinted: true } : {}),
    });
  }

  // ── 6. Serve ───────────────────────────────────────────────────────────────
  for (const server of view.serve.servers) {
    const id = servePieceId(server.player.key);
    const edit = edits[id];
    const label = playerLabel(server.player);
    catalog.set(id, {
      id,
      sheetId: 'serve',
      kind: 'player-card',
      title: edit?.title ?? label,
      subtitle: edit?.subtitle ?? view.advice?.[`serve:${server.player.key}`],
      court: resolveCourt(id, 'main', label, server.courtSvg, edit, netLabel, server.courtSample),
      tableTitle: edit?.itemsTitle ?? t('opponentReportSheet_serve'),
      table: applyTableEdit(server.highlights, edit?.table),
      videoLink: server.videoLink,
      note: edit?.note ?? report.freeTexts[SERVE_NOTES_KEY] ?? '',
      isModified: hasPieceEdit(edit),
    });
  }

  // ── 7. Extra free drawing sheets ───────────────────────────────────────────
  (report.drawings ?? []).forEach((drawing, index) => {
    const id = extraPieceId(drawing.id);
    const title = drawing.title || t('opponentReportBoardDefaultTitle', { number: index + 1 });
    catalog.set(id, {
      id,
      sheetId: 'board',
      kind: 'extra-sheet',
      title,
      drawingId: drawing.id,
      drawing,
      court: {
        key: 'main',
        label: title,
        rawSvg: buildTacticalBoardSvg(drawing, { netLabel }),
        svg: buildTacticalBoardSvg(drawing, { netLabel }),
        drawing,
      },
      note: drawing.note,
      isModified: false,
    });
  });

  // Individual reception cards reuse the same metrics and video playlist builder.
  for (const receiver of view.reception.individual ?? []) {
    const id = `receiver:${receiver.player.key}`;
    const edit = edits[id];
    catalog.set(id, {
      id, sheetId: 'reception', kind: 'player-card',
      title: edit?.title ?? playerLabel(receiver.player),
      subtitle: edit?.subtitle ?? view.advice?.[`receive:${receiver.player.key}`],
      table: applyTableEdit(receiver.table, edit?.table),
      tableTitle: edit?.itemsTitle ?? t('opponentReportSheet_reception'),
      videoLink: receiver.videoLink,
      note: edit?.note ?? '', isModified: hasPieceEdit(edit),
    });
  }
  for (const [id, sourceId] of Object.entries(report.pieceCopies ?? {})) {
    const source = catalog.get(sourceId);
    if (!source) continue;
    const edit = edits[id];
    const copyCourt = (court: ResolvedBoardCourt) => resolveCourt(id, court.key, court.label, court.rawSvg, edit, netLabel, court.sample, court.badge);
    catalog.set(id, {
      ...source, id,
      title: edit?.title ?? source.title,
      subtitle: edit?.subtitle ?? source.subtitle,
      itemsTitle: edit?.itemsTitle ?? source.itemsTitle,
      items: edit?.items ?? source.items,
      secondaryItemsTitle: edit?.secondaryItemsTitle ?? source.secondaryItemsTitle,
      secondaryItems: edit?.secondaryItems ?? source.secondaryItems,
      table: source.table ? applyTableEdit(source.table, edit?.table) : undefined,
      court: source.court ? copyCourt(source.court) : undefined,
      courts: source.courts?.map(copyCourt),
      note: edit?.note ?? source.note,
      isModified: hasPieceEdit(edit),
    });
  }
  // A court with our defence dots says what they mean, under the court in every output.
  const defenseCaption = t('opponentReportDefenseCaption');
  for (const piece of catalog.values()) {
    for (const court of [piece.court, ...(piece.courts ?? [])]) {
      if (court?.drawing && hasDefenseScheme(court.drawing)) court.defenseCaption = defenseCaption;
    }
  }
  return catalog;
}

/** Eight cells of at most two known athletes each; an athlete appears in one cell only (the first). */
export function resolveLineupCells(cells: readonly (readonly string[])[], known: ReadonlyMap<string, unknown>): string[][] {
  const seen = new Set<string>();
  return Array.from({ length: 8 }, (_, index) => (cells[index] ?? []).filter((key) => {
    if (!known.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 2));
}

/** Puts these athletes (left to right, at most two) in one cell and takes them out of any other cell. */
export function assignLineupCell(cells: readonly (readonly string[])[], index: number, keys: readonly string[]): string[][] {
  const chosen = keys.slice(0, 2);
  return Array.from({ length: 8 }, (_, cell) => (cell === index ? [...chosen] : (cells[cell] ?? []).filter((key) => !chosen.includes(key))));
}

export function getPieceIdsForSheet(
  sheetId: OpponentReportSheetId,
  report: OpponentReport,
  view: ReportView,
): string[] {
  switch (sheetId) {
    case 'team':
      return [
        ...(view.team?.roster.rows.length ? [PIECE_TEAM_ROSTER] : []),
        ...(view.team?.hasStarts ? [PIECE_TEAM_STARTS] : []),
        ...(view.team?.lineupCells ? [PIECE_TEAM_LINEUP, PIECE_TEAM_STARTERS] : []),
      ];
    case 'keys':
      return [PIECE_KEYS_MAIN];
    case 'overview':
      return [
        PIECE_OVERVIEW_ROTATIONS,
        PIECE_OVERVIEW_STRENGTHS,
        PIECE_OVERVIEW_ERRORS,
        PIECE_OVERVIEW_BREAK_REACTION,
      ];
    case 'reception':
      return [
        PIECE_RECEPTION_SUMMARY,
        PIECE_RECEPTION_FORMATIONS,
        PIECE_RECEPTION_RECEIVERS,
        PIECE_RECEPTION_FIRST_BALL,
        PIECE_RECEPTION_POSITIVE,
      ];
    case 'serveTargets':
      return [PIECE_RECEPTION_SERVE_TARGETS];
    case 'setter':
      return view.setter.groups.flatMap((group) => [
        ...group.bands.map((band) => setterPieceId(group.player.key, band.key)),
        ...(group.repeat ? [setterRepeatPieceId(group.player.key)] : []),
      ]);
    case 'attackers':
      return view.attackerViews?.length
        ? view.attackerViews.flatMap((customView) =>
          customView.attackers.map((attacker) => attackerPieceId(attacker.player.key, customView.id)),
        )
        : view.attackers.map((attacker) => attackerPieceId(attacker.player.key));
    case 'zones':
      return (view.zones?.pages ?? []).filter((page) => page.total > 0 || page.custom).map((page) => zonesPieceId(page.key));
    case 'serve':
      return view.serve.servers.map((server) => servePieceId(server.player.key));
    case 'board':
      return (report.drawings ?? []).map((drawing) => extraPieceId(drawing.id));
  }
}

export function resolveDefaultBoardPieceIds(
  report: OpponentReport,
  view: ReportView,
): string[] {
  const sheets = normalizeOpponentReportSheets(report.sheets);
  const result: string[] = [];
  for (const sheet of sheets) {
    if (!sheet.enabled && sheet.id !== 'board') continue;
    for (const id of getPieceIdsForSheet(sheet.id, report, view)) {
      if (!result.includes(id)) result.push(id);
    }
  }
  return result;
}

export function resolveActiveBoardPieceIds(
  report: OpponentReport,
  view: ReportView,
): string[] {
  const base = report.boardPieceIds
    ? [...report.boardPieceIds]
    : resolveDefaultBoardPieceIds(report, view);
  // Ensure every extra drawing in report.drawings is represented
  for (const drawing of report.drawings ?? []) {
    const id = extraPieceId(drawing.id);
    if (!base.includes(id)) {
      base.push(id);
    }
  }
  // The booklet's "Team" option adds its page (roster and starting rotations).
  if (report.booklet?.includeTeam) {
    for (const id of getPieceIdsForSheet('team', report, view)) if (!base.includes(id)) base.push(id);
  }
  // The booklet's "Zone analysis" option adds its pages (phases with attacks).
  if (report.booklet?.includeZones) {
    for (const page of view.zones?.pages ?? []) {
      const id = zonesPieceId(page.key);
      if ((page.total > 0 || page.custom) && !base.includes(id)) base.push(id);
    }
  }
  // The booklet's "How they serve" option drives the serve cards too (when directions exist).
  if (report.booklet?.includeServe !== false) {
    for (const server of view.serve.servers) {
      const id = servePieceId(server.player.key);
      if (server.hasDirections && !base.includes(id)) base.push(id);
    }
  }
  return base;
}

/** The attacker views on the board: the custom ones, or the default view (id undefined) with every attacker. */
export function attackerBoardViews(view: ReportView): Array<{ id?: string; label?: string; attackers: Array<{ key: string; label: string; attacks: number }> }> {
  const athletes = (list: ReadonlyArray<{ player: { key: string; jersey: string; name: string }; attempts?: number }>) =>
    list.map((attacker) => ({ key: attacker.player.key, label: playerLabel(attacker.player), attacks: attacker.attempts ?? 0 })).filter((attacker) => attacker.attacks > 0);
  return view.attackerViews?.length
    ? view.attackerViews.map((entry) => ({ id: entry.id, label: entry.label, attackers: athletes(entry.attackers) }))
    : [{ attackers: athletes(view.attackers) }];
}

/** Before the coach makes a choice the preview prints every attacker, so the lists show them all as chosen. */
function withDefaultAttackers(report: OpponentReport, view: ReportView, ids: string[]): string[] {
  if (report.boardPieceIds) return ids;
  return [...ids, ...getPieceIdsForSheet('attackers', report, view).filter((id) => !ids.includes(id))];
}

/** Athletes whose card of this attacker view is in the report. */
export function selectedAttackers(report: OpponentReport, view: ReportView, viewId?: string): Set<string> {
  const active = new Set(withDefaultAttackers(report, view, resolveActiveBoardPieceIds(report, view)));
  const entry = attackerBoardViews(view).find((candidate) => candidate.id === viewId);
  return new Set((entry?.attackers ?? []).filter((attacker) => active.has(attackerPieceId(attacker.key, viewId))).map((attacker) => attacker.key));
}

/** Prints exactly these athletes in the given attacker views; the other attackers of those views leave the report. */
export function setSelectedAttackers(report: OpponentReport, view: ReportView, viewIds: ReadonlyArray<string | undefined>, keys: ReadonlyArray<string>): OpponentReport {
  const views = attackerBoardViews(view).filter((entry) => viewIds.includes(entry.id));
  // Every card of these views leaves first, also the ones the picker does not list (no attacks), so none stays by default.
  const everyone = (list: ReadonlyArray<{ player: { key: string } }>, id: string | undefined) => list.map((attacker) => attackerPieceId(attacker.player.key, id));
  const remove = new Set([
    ...views.flatMap((entry) => entry.attackers.map((attacker) => attackerPieceId(attacker.key, entry.id))),
    ...(viewIds.includes(undefined) ? everyone(view.attackers, undefined) : []),
    ...(view.attackerViews ?? []).filter((entry) => viewIds.includes(entry.id)).flatMap((entry) => everyone(entry.attackers, entry.id)),
  ]);
  const add = views.flatMap((entry) => entry.attackers.filter((attacker) => keys.includes(attacker.key)).map((attacker) => attackerPieceId(attacker.key, entry.id)));
  const kept = withDefaultAttackers(report, view, resolveActiveBoardPieceIds(report, view)).filter((id) => !remove.has(id));
  return { ...report, boardPieceIds: [...kept, ...add.filter((id) => !kept.includes(id))] };
}

/**
 * The attacker views of the coach changed: the athletes she picked stay picked in the new views (the cards of an
 * athlete she took out do not come back); with no explicit choice yet the board is left to its default.
 */
export function boardPieceIdsForAttackerViews(report: OpponentReport, view: ReportView, nextViewIds: ReadonlyArray<string>): string[] | undefined {
  const current = report.boardPieceIds;
  if (!current) return undefined;
  const picked = new Set(current.filter((id) => id.startsWith('attacker:')).map(attackerPlayerKeyFromPieceId));
  const keys = view.attackers.map((attacker) => attacker.player.key).filter((key) => picked.has(key));
  const ids = nextViewIds.length ? nextViewIds : [undefined];
  return [
    ...current.filter((id) => !id.startsWith('attacker:')),
    ...ids.flatMap((viewId) => keys.map((key) => attackerPieceId(key, viewId))),
  ];
}

/** Servers drawn on the "How they serve" page: the coach's choice, else the six main ones (or all, old switch). */
function chartedServers(report: OpponentReport, view: ReportView): string[] {
  const drawable = view.serve.servers.filter((server) => server.hasDirections).map((server) => server.player.key);
  const chosen = report.booklet?.serveChartKeys;
  if (chosen) return drawable.filter((key) => chosen.includes(key));
  return report.booklet?.includeServeReserves ? drawable : drawable.slice(0, 6);
}
const isChartedServePiece = (view: ReportView, pieceId: string) =>
  pieceId.startsWith('serve:') && view.serve.servers.some((server) => server.hasDirections && servePieceId(server.player.key) === pieceId);

export function isPieceOnBoard(
  report: OpponentReport,
  view: ReportView,
  pieceId: string,
): boolean {
  // A serve card is printed by the serve choice (serveChartKeys), which the board always keeps in the list.
  if (isChartedServePiece(view, pieceId)) return chartedServers(report, view).includes(pieceId.slice('serve:'.length));
  return resolveActiveBoardPieceIds(report, view).includes(pieceId);
}

export function toggleBoardPiece(
  report: OpponentReport,
  view: ReportView,
  pieceId: string,
): OpponentReport {
  // Ticking a server in the list of sheets is the same choice as in the serve picker: the page prints what that choice says.
  if (isChartedServePiece(view, pieceId)) {
    const key = pieceId.slice('serve:'.length);
    const chosen = new Set(chartedServers(report, view));
    if (chosen.has(key)) chosen.delete(key); else chosen.add(key);
    const serveChartKeys = view.serve.servers.map((server) => server.player.key).filter((entry) => chosen.has(entry));
    return { ...report, booklet: { ...report.booklet, serveChartKeys } as OpponentReportBooklet };
  }
  const current = resolveActiveBoardPieceIds(report, view);
  const exists = current.includes(pieceId);
  const next = exists
    ? current.filter((entry) => entry !== pieceId)
    : [...current, pieceId];
  return {
    ...report,
    boardPieceIds: next,
  };
}

export function moveBoardPiece(
  report: OpponentReport,
  view: ReportView,
  pieceId: string,
  delta: number,
): OpponentReport {
  const current = resolveActiveBoardPieceIds(report, view);
  const index = current.indexOf(pieceId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= current.length) return report;
  const next = [...current];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return {
    ...report,
    boardPieceIds: next,
  };
}

export function updateBoardPieceEdit(
  report: OpponentReport,
  pieceId: string,
  updater: (edit: OpponentReportPieceEdit) => OpponentReportPieceEdit,
): OpponentReport {
  const currentEdit = report.pieceEdits?.[pieceId] ?? {};
  const nextEdit = updater(currentEdit);
  return {
    ...report,
    pieceEdits: {
      ...(report.pieceEdits ?? {}),
      [pieceId]: nextEdit,
    },
  };
}

export function resetBoardPieceEdit(
  report: OpponentReport,
  pieceId: string,
): OpponentReport {
  if (!report.pieceEdits || !(pieceId in report.pieceEdits)) return report;
  const nextEdits = { ...report.pieceEdits };
  delete nextEdits[pieceId];
  return {
    ...report,
    pieceEdits: nextEdits,
  };
}

export function openPieceCourtForEditing(
  piece: ResolvedBoardPiece,
  courtKey: string,
): OpponentReportDrawing | null {
  const targetCourt = piece.court?.key === courtKey
    ? piece.court
    : piece.courts?.find((entry) => entry.key === courtKey);
  if (!targetCourt) return null;
  if (targetCourt.drawing) return targetCourt.drawing;
  return extractEditableDrawingFromSvg(
    targetCourt.rawSvg,
    `${piece.id}-${courtKey}`,
    targetCourt.label,
  );
}

export function resolveBoardPieces(
  report: OpponentReport,
  view: ReportView,
  t: ViewT,
): ResolvedBoardPiece[] {
  const catalog = buildBoardPieceCatalog(report, view, t);
  const activeIds = resolveActiveBoardPieceIds(report, view);
  return activeIds
    .map((id) => catalog.get(id))
    .filter((entry): entry is ResolvedBoardPiece => entry !== undefined);
}

/**
 * Saves the zone analysis views of the coach (none = back to the two default pages) and keeps her
 * board selection in step. A change of choices inside a view leaves the board as she arranged it;
 * views moved up or down swap the places of their pieces; the piece of a removed view leaves the
 * board, a new view enters it after the view before it, and a page she took off the board stays off.
 */
export function applyReportZoneViews(report: OpponentReport, nextViews: readonly ReportZoneViewConfig[] | undefined): OpponentReport {
  const keysOf = (views: readonly ReportZoneViewConfig[] | undefined) => (views && views.length > 0 ? views : defaultReportZoneViews()).map((view) => view.id);
  const previous = keysOf(readReportZoneViews(report.zoneViews)).map(zonesPieceId);
  const next = keysOf(nextViews).map(zonesPieceId);
  const { zoneViews: _replaced, ...rest } = report;
  const result: OpponentReport = { ...rest, ...(nextViews && nextViews.length > 0 ? { zoneViews: [...nextViews] } : {}) };
  const selection = report.boardPieceIds;
  if (!selection) return result;
  // The same views in the same order: only their choices changed.
  if (previous.length === next.length && previous.every((id, index) => id === next[index])) return result;
  const zoneIds = new Set([...previous, ...next]);
  const at = selection.findIndex((id) => zoneIds.has(id));
  // No zone page in the selection: the sheet is added by its booklet option, which follows the views by itself.
  if (at < 0) return result;
  if (previous.length === next.length && previous.every((id) => next.includes(id))) {
    // Views moved up or down: their pieces take the order of the views, in the places they hold.
    const order = next.filter((id) => selection.includes(id));
    let slot = 0;
    return { ...result, boardPieceIds: selection.map((id) => (zoneIds.has(id) ? order[slot++] : id)) };
  }
  // Views added or removed: the other pieces keep the order the coach gave them.
  const ids = selection.filter((id) => !zoneIds.has(id) || next.includes(id));
  next.forEach((id, index) => {
    if (previous.includes(id) || ids.includes(id)) return;
    let anchor = -1;
    for (let before = index - 1; before >= 0 && anchor < 0; before -= 1) anchor = ids.indexOf(next[before]);
    const firstZone = ids.findIndex((entry) => zoneIds.has(entry));
    ids.splice(anchor >= 0 ? anchor + 1 : firstZone >= 0 ? firstZone : at, 0, id);
  });
  return { ...result, boardPieceIds: ids };
}

/** Duplicate an analysis instance, preserving its current manual edits independently. */
export function duplicateBoardPiece(report: OpponentReport, view: ReportView, pieceId: string, newId: string, t: ViewT = (key) => key): OpponentReport {
  const ids = resolveActiveBoardPieceIds(report, view);
  const index = ids.indexOf(pieceId);
  if (index < 0 || ids.includes(newId) || pieceId.startsWith('extra:')) return report;
  const piece = buildBoardPieceCatalog(report, view, t).get(pieceId);
  if (!piece) return report;
  const courts = piece.courts ?? (piece.court ? [piece.court] : []);
  const snapshot: OpponentReportPieceEdit = {
    title: piece.title, subtitle: piece.subtitle ?? '',
    itemsTitle: piece.tableTitle ?? piece.itemsTitle ?? '', items: [...(piece.items ?? [])],
    secondaryItemsTitle: piece.secondaryItemsTitle ?? '', secondaryItems: [...(piece.secondaryItems ?? [])],
    note: piece.note,
    ...(piece.table ? { table: { columns: [...piece.table.columns], rows: piece.table.rows.map((row) => row.map((cell) => cell.text)) } } : {}),
    courtSamples: Object.fromEntries(courts.filter((court) => court.sample !== undefined).map((court) => [court.key, court.sample!])),
    courtBadges: Object.fromEntries(courts.filter((court) => court.badge).map((court) => [court.key, court.badge!.text])),
    courtDrawings: Object.fromEntries(courts.filter((court) => court.drawing).map((court) => [court.key, structuredClone(court.drawing!)])),
  };
  ids.splice(index + 1, 0, newId);
  return {
    ...report,
    boardPieceIds: ids,
    pieceCopies: { ...report.pieceCopies, [newId]: report.pieceCopies?.[pieceId] ?? pieceId },
    pieceEdits: { ...report.pieceEdits, [newId]: snapshot },
  };
}
