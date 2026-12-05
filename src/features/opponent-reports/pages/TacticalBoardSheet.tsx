import { Modal } from '@src/components/Modal';
import { nextChartRotation } from '@src/lib/utils/chart-rotation';
import { expandAttackerViews, expandSetterViews } from '../model/split-views';
import { BookletSettings } from './BookletSettings';
import { chartedServerKeys, chartedSetterKeys, DEFAULT_BOOKLET, rankSetterGroups, TEAM_CHART_BAR, TEAM_CHART_HIGHLIGHT, teamStartsElements, type ReportBookletPlan, type ReportStaffNote } from '../model/report-booklet';
import { applyReportZoneViews, attackerBoardViews, PIECE_TEAM_LINEUP, PIECE_TEAM_STARTS, selectedAttackers, setSelectedAttackers } from '../model/board-pieces';
import { AthleteChecks, AttackerPicker } from './AttackerPicker';
import { TeamLineupEditor } from './TeamLineupEditor';
import { playerLabel } from '../model/report-keys';
import { moveReportComponent, reportComponentOrder } from '../model/report-components';
import { ReportPriorities } from './ReportPriorities';
import { reportPriorities } from '../model/report-priorities';
import type { KeySuggestion } from '../model/report-keys';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { NoteStyleToolbar } from './NoteStyleToolbar';
import { normalizeNoteStyle } from '../model/note-style';
import { paragraphAlignOf, setParagraphsAlign, shiftParagraphAlign } from '../model/note-style';
import { applyNoteRunPatch, noteRunsFor, normalizeNoteRuns, selectionNoteLook, shiftNoteRuns } from '../model/note-runs';
import { NotePrintPreview, readNotePreviewLayout, saveNotePreviewLayout, type NotePreviewLayout } from './NotePrintPreview';
import { ActionIcon } from '@src/components/ActionIcon';
import { DraftTextField, flushDraftFields, useDraftValue } from '@src/components/DraftTextField';
import { useTranslation } from '@src/i18n';
import type { AttackCodeOptions } from '@src/features/analytics/attack-context/attack-codes';
import type {
  OpponentReport,
  OpponentReportDrawing,
  OpponentReportComponentId,
  OpponentReportPieceEdit,
} from '@src/domain/opponent-report/types';
import {
  buildBoardPieceCatalog,
  duplicateBoardPiece,
  extraPieceId,
  isPieceOnBoard,
  moveBoardPiece,
  openPieceCourtForEditing,
  resetBoardPieceEdit,
  resolveBoardPieces,
  toggleBoardPiece,
  updateBoardPieceEdit,
  type ResolvedBoardCourt,
  type ResolvedBoardPiece,
} from '../model/board-pieces';
import { InteractiveCourtSvgEditor } from './InteractiveCourtSvgEditor';
import { defenseSchemeGroupForCourt, hasDefenseScheme, withDefaultDefenseScheme } from '../model/defense-scheme';
import { loadDefenseSchemeDefault } from '../defense-scheme-storage';
import { DefenseSystemAdder } from './DefenseSystemAdder';
import { StyledNoteField } from './StyledNoteField';
import { MANUAL_NOTE_ID, storedNoteLook } from '../model/note-look';
import { AttackerViewsEditor } from './AttackerViewsEditor';
import { SetterViewsEditor } from './SetterViewsEditor';
import { ZoneViewsEditor } from './ZoneViewsEditor';
import type { ReportZoneOptions } from '../model/report-zones';
import type { ReportPlayer } from '../model/report-metrics';
import { formatViewCell, type ReportView, type ViewT, type ViewTable } from '../model/report-view';
import { ViewTableView } from './OpponentReportSheets';
import { addTacticalDrawing, collectCustomLegendEntries, createTacticalDrawing, drawingHasMoveArrows, duplicateTacticalDrawing, findMoveArrowColor, removeTacticalDrawing, updateTacticalDrawing } from '../model/tactical-board';
import { buildAttackDefenseLegendSvg, buildCustomLegendSvg, buildServeHowLegendSvg, buildServeTargetsLegendSvg } from '../model/reception-formation';
import { videoLinkWatchKey } from '../model/attacker-video-links';

type Update = (change: (current: OpponentReport) => OpponentReport) => void;
const newDrawingId = () => `sheet-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

function EditableViewTable({
  table,
  onChange,
}: {
  table: ViewTable;
  onChange: (nextTable: NonNullable<OpponentReportPieceEdit['table']>) => void;
}) {
  const { t } = useTranslation();
  // The whole table is one draft: typing in several cells hands over one consistent table.
  const shown = { columns: [...table.columns], rows: table.rows.map((row) => row.map((cell) => cell.text)) };
  const field = useDraftValue(shown, (next) => {
    if (JSON.stringify(next) !== JSON.stringify(shown)) onChange(next);
  }, { valueKey: JSON.stringify(shown) });
  const updateColumn = (colIndex: number, value: string) => {
    field.change({ ...field.draft, columns: field.draft.columns.map((col, index) => (index === colIndex ? value : col)) });
  };

  const updateCell = (rowIndex: number, cellIndex: number, value: string) => {
    field.change({
      ...field.draft,
      rows: field.draft.rows.map((row, rIdx) => row.map((cell, cIdx) => (rIdx === rowIndex && cIdx === cellIndex ? value : cell))),
    });
  };

  return (
    <div className="opponent-report__table-wrap" onFocus={field.onFocus} onBlur={field.onBlur}>
      <table className="opponent-report__table opponent-report__table--editable">
        <thead>
          <tr>
            {table.columns.map((column, colIndex) => (
              // eslint-disable-next-line react/no-array-index-key
              <th key={colIndex}>
                <input
                  type="text"
                  className="opponent-report__cell-input opponent-report__cell-input--th"
                  value={field.draft.columns[colIndex] ?? column}
                  onChange={(event) => updateColumn(colIndex, event.target.value)}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, rowIndex) => (
            // eslint-disable-next-line react/no-array-index-key
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) => (
                // eslint-disable-next-line react/no-array-index-key
                <td
                  key={cellIndex}
                  className={[
                    cell.band ? `opponent-report__cell--${cell.band}` : '',
                    cell.few ? 'opponent-report__cell--few' : '',
                  ].filter(Boolean).join(' ')}
                >
                  {cell.band && cell.band !== 'none' ? <small>{formatViewCell({ text: '', band: cell.band })}</small> : null}
                  <input
                    type="text"
                    className="opponent-report__cell-input"
                    value={field.draft.rows[rowIndex]?.[cellIndex] ?? cell.text}
                    onChange={(event) => updateCell(rowIndex, cellIndex, event.target.value)}
                  />
                  {cell.few ? <small>{t('tacticalFewData')}</small> : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


const SERVE_HEATMAP_GRID_ROWS: readonly (readonly string[])[] = [
  ['2', '9', '1'],
  ['3', '8', '6'],
  ['4', '7', '5'],
];

function parseServeHeatmapStrips(rawSvg: string): Array<{ index: number; heading: string; pcts: Record<string, number> }> {
  const headings = new Map<number, string>();
  for (const match of rawSvg.matchAll(/data-serve-strip-heading="(\d+)"[^>]*>([^<]*)</g)) {
    headings.set(Number(match[1]), match[2].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
  }
  const pctsByStrip = new Map<number, Record<string, number>>();
  for (const match of rawSvg.matchAll(/data-serve-target-zone="(\d+)"\s+data-heat="[^"]*"\s+data-serve-strip="(\d+)"\s+data-serve-pct="(\d+)"/g)) {
    const zone = match[1];
    const stripIndex = Number(match[2]);
    const pct = Number(match[3]);
    const entry = pctsByStrip.get(stripIndex) ?? {};
    entry[zone] = pct;
    pctsByStrip.set(stripIndex, entry);
  }
  return [...pctsByStrip.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, pcts]) => ({ index, heading: headings.get(index) ?? `#${index + 1}`, pcts }));
}

function EditableStringList({
  items,
  ordered = false,
  onChange,
}: {
  items: string[];
  ordered?: boolean;
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation();
  const Tag = ordered ? 'ol' : 'ul';
  // One draft for the whole list: deleting a row can never leave its text on the next row.
  const field = useDraftValue(items, onChange, { valueKey: JSON.stringify(items) });
  return (
    <div className="opponent-report__editable-list-wrap" onFocus={field.onFocus} onBlur={field.onBlur}>
      <Tag className="opponent-report__editable-list">
        {field.draft.map((item, index) => (
          // eslint-disable-next-line react/no-array-index-key
          <li key={index} className="opponent-report__editable-list-item">
            <input
              type="text"
              value={item}
              onChange={(event) => field.change(field.draft.map((entry, idx) => (idx === index ? event.target.value : entry)))}
            />
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={() => field.changeNow(field.draft.filter((_, idx) => idx !== index))}
              aria-label={t('opponentReportDelete')}
            >
              <ActionIcon name="delete" />
            </button>
          </li>
        ))}
      </Tag>
      <button
        type="button"
        className="btn-secondary btn-small"
        onClick={() => field.changeNow([...field.draft, ''])}
      >
        <ActionIcon name="add" />{t('opponentReportBoardAddItem')}
      </button>
    </div>
  );
}

const NO_ATTACK_CODE_OPTIONS: AttackCodeOptions = { setterCalls: [], combinationCodes: [] };

export function TacticalBoardSheet({
  report,
  plan,
  getStaffNotes,
  buildNotePlan,
  view,
  viewT,
  rosterPlayers,
  attackCodeOptions = NO_ATTACK_CODE_OPTIONS,
  setterCallCodes = [],
  zoneOptions,
  suggestions,
  update,
  athletePhotos,
}: {
  report: OpponentReport;
  plan: ReportBookletPlan;
  /** The notes of the full report, asked for only while the notes are open (they need the whole plan). */
  getStaffNotes: () => readonly ReportStaffNote[];
  /** The plan the export makes for a layout, for the "as printed" preview of the sheet notes. */
  buildNotePlan?: (report: OpponentReport, view: ReportView, a4: boolean) => ReportBookletPlan;
  view: ReportView;
  viewT: ViewT;
  rosterPlayers: readonly ReportPlayer[];
  /** Base and Combination codes of the opponent's attacks, for the attacker view filters. */
  attackCodeOptions?: AttackCodeOptions;
  setterCallCodes?: readonly string[];
  /** Attackers, roles and sets of the opponent, for the zone analysis view filters. */
  zoneOptions?: ReportZoneOptions;
  suggestions: readonly KeySuggestion[];
  update: Update;
  /** Athlete photos by report player key, shown in the line-up editor. */
  athletePhotos?: ReadonlyMap<string, string>;
}) {
  const { t } = useTranslation();
  const [editingCourtTarget, setEditingCourtTarget] = useState<
    | { kind: 'piece-court'; pieceId: string; courtKey: string; title: string }
    | { kind: 'extra-drawing'; pieceId: string; drawingId: string; title: string }
    | null
  >(null);
  const [editingHeatmapPieceId, setEditingHeatmapPieceId] = useState<string | null>(null);

  const catalog = useMemo(() => buildBoardPieceCatalog(report, view, viewT), [report, view, viewT]);
  const catalogGroups = useMemo(() => {
    const groups = new Map<ResolvedBoardPiece['sheetId'], { sheetId: ResolvedBoardPiece['sheetId']; pieces: ResolvedBoardPiece[]; onBoard: number }>();
    for (const piece of catalog.values()) {
      // Block and defence athletes are chosen in the section itself.
      if (piece.sheetId === 'attackers' || piece.kind === 'player-card' && (piece.sheetId === 'serve' || piece.id.startsWith('receiver:'))) continue;
      const group = groups.get(piece.sheetId) ?? { sheetId: piece.sheetId, pieces: [], onBoard: 0 };
      group.pieces.push(piece);
      if (isPieceOnBoard(report, view, piece.id)) group.onBoard += 1;
      groups.set(piece.sheetId, group);
    }
    return [...groups.values()];
  }, [catalog, report, view]);
  const activePieces = useMemo(() => resolveBoardPieces(report, view, viewT), [report, view, viewT]);
  const [selectedComponent, setSelectedComponent] = useState<OpponentReportComponentId | 'format'>('keys');
  const [draggedComponent, setDraggedComponent] = useState<OpponentReportComponentId | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const navigatorRef = useRef<HTMLDetailsElement>(null);
  // Defence drawing on: every attack sheet with one start zone shows the default defence dots at once.
  const defenseSeedWanted = report.booklet?.includeDefenseDrawing === true && report.booklet?.includeAttackers !== false;
  useEffect(() => {
    if (!defenseSeedWanted) return;
    const targets = activePieces.flatMap((piece) => {
      if (piece.table || !piece.court) return [];
      const group = defenseSchemeGroupForCourt(piece.id, piece.court.key, report.attackerViews);
      return group && !(piece.court.drawing && hasDefenseScheme(piece.court.drawing)) ? [{ piece, court: piece.court, group }] : [];
    });
    if (targets.length === 0) return;
    let cancelled = false;
    void (async () => {
      const defaults = new Map<string, Awaited<ReturnType<typeof loadDefenseSchemeDefault>>>();
      for (const { group } of targets) {
        if (!defaults.has(group)) defaults.set(group, await loadDefenseSchemeDefault(group).catch(() => ({ slots: [], objects: [] })));
      }
      if (cancelled) return;
      update((current) => targets.reduce((acc, { piece, court, group }) => {
        const base = openPieceCourtForEditing(piece, court.key);
        if (!base) return acc;
        const next = withDefaultDefenseScheme(base, group, defaults.get(group)!, newDrawingId());
        return updateBoardPieceEdit(acc, piece.id, (prev) => ({ ...prev, courtDrawings: { ...(prev.courtDrawings ?? {}), [court.key]: next } }));
      }, current));
    })();
    return () => { cancelled = true; };
  }, [defenseSeedWanted, activePieces, report.attackerViews]);

  const components = reportComponentOrder(report).filter(id => id === 'notes' || activePieces.some(piece => piece.sheetId === id));
  const selected = selectedComponent === 'format' || components.includes(selectedComponent) ? selectedComponent : components[0] ?? 'format';
  // "As printed" preview of the sheet notes printed in a box beside the court (Block and defence).
  const [notePreviewLayout, setNotePreviewLayout] = useState<NotePreviewLayout>(readNotePreviewLayout);
  const [focusedNote, setFocusedNote] = useState<string | null>(null);
  // Text selected in a note field (and the text it was selected in): the style buttons then change only that text.
  // Where the cursor was last in a note field (kept when the field loses focus to the style buttons).
  const [noteCaret, setNoteCaret] = useState<{ pieceId: string; start: number; end: number; text: string } | null>(null);
  const [noteSelection, setNoteSelection] = useState<{ pieceId: string; start: number; end: number; text: string } | null>(null);
  const deferredReport = useDeferredValue(report);
  const deferredView = useDeferredValue(view);
  const buildNotePlanRef = useRef(buildNotePlan);
  buildNotePlanRef.current = buildNotePlan;
  // The note of an attacker's chart or of a chart of an extra sheet (defence systems) is printed in a box beside it.
  const noteBoxCandidate = (piece: ResolvedBoardPiece) => Boolean(piece.court)
    && ((piece.sheetId === 'attackers' && piece.kind === 'player-card') || piece.kind === 'extra-sheet');
  const notePreviewWanted = (selected === 'attackers' || selected === 'board') && activePieces.some((piece) => noteBoxCandidate(piece)
    && (piece.note.trim() || focusedNote === piece.id || report.staffNoteEdits?.[`${piece.id}:note`] !== undefined));
  // Built after the change is painted (deferred), only while a preview is on screen; never per key.
  const notePlan = useMemo(
    () => notePreviewWanted && buildNotePlanRef.current ? buildNotePlanRef.current(deferredReport, deferredView, notePreviewLayout === 'a4') : null,
    [notePreviewWanted, deferredReport, deferredView, notePreviewLayout],
  );
  const chooseNotePreviewLayout = (layout: NotePreviewLayout) => { setNotePreviewLayout(layout); saveNotePreviewLayout(layout); };
  const getStaffNotesRef = useRef(getStaffNotes);
  getStaffNotesRef.current = getStaffNotes;
  const staffNotes = useMemo(() => selected === 'notes' ? getStaffNotesRef.current() : [], [selected, report, view]);
  const selectComponent = (id: OpponentReportComponentId | 'format') => {
    flushDraftFields();
    setSelectedComponent(id); setEditingCourtTarget(null);
    if (window.matchMedia('(max-width: 800px)').matches && navigatorRef.current) navigatorRef.current.open = false;
    editorRef.current?.focus();
  };
  const componentLabel = (id: OpponentReportComponentId) => id === 'notes' ? t('bookletNotes') : t(`opponentReportSheet_${id}`);
  const componentStatus = (id: OpponentReportComponentId) => {
    if (id === 'attackers') {
      const descriptions = view.attackers.filter(a => report.booklet?.textOnlyAttackerKeys?.includes(a.player.key)).length;
      return t('reportComponentAttackCount', {charts: view.attackers.length - descriptions, descriptions});
    }
    if (id === 'setter') {
      const charts = chartedSetterKeys(report.booklet, view.setter.groups).length;
      return t('reportComponentSetterCount', {charts, text: view.setter.groups.length - charts});
    }
    if (id === 'notes') return '';
    // Count what the coach sees: priorities and rotations, not internal pieces.
    if (id === 'keys') return t('reportComponentCount', {count: reportPriorities(report, suggestions).length});
    if (id === 'serveTargets') return t('reportComponentCount', {count: view.serveTargets.formations.length});
    return t('reportComponentCount', {count: activePieces.filter(piece => piece.sheetId === id).length});
  };


  const handleAddExtraSheet = () => {
    setSelectedComponent('board');
    const id = newDrawingId();
    const nextNumber = (report.drawings?.length ?? 0) + 1;
    const sheet = createTacticalDrawing({
      id,
      title: t('opponentReportBoardDefaultTitle', { number: nextNumber }),
      court: 'half',
      orientation: 'vertical',
    });
    update((current) => {
      const nextDrawings = addTacticalDrawing(current.drawings ?? [], sheet);
      const nextWithPiece = isPieceOnBoard(current, view, extraPieceId(id))
        ? current
        : toggleBoardPiece(current, view, extraPieceId(id));
      return {
        ...nextWithPiece,
        drawings: nextDrawings,
      };
    });
  };

  /** A page with a saved defence scheme: an extra sheet of the board holding a copy of it. */
  const handleAddDefenseSystem = (sheet: OpponentReportDrawing) => {
    setSelectedComponent('board');
    update((current) => {
      const nextWithPiece = isPieceOnBoard(current, view, extraPieceId(sheet.id))
        ? current
        : toggleBoardPiece(current, view, extraPieceId(sheet.id));
      return { ...nextWithPiece, drawings: addTacticalDrawing(current.drawings ?? [], sheet) };
    });
  };

  const openCourtEditor = (piece: ResolvedBoardPiece, court: ResolvedBoardCourt) =>
    setEditingCourtTarget({ kind: 'piece-court', pieceId: piece.id, courtKey: court.key, title: piece.title === court.label ? piece.title : `${piece.title} · ${court.label}` });

  /**
   * "Draw our defence positions": only on a court whose view keeps one attack start zone. The first
   * click adds the six dots from the saved (or factory) layout of the group and opens the editor;
   * once they are there it just opens the editor.
   */
  const renderDefenseButton = (piece: ResolvedBoardPiece, court: ResolvedBoardCourt) => {
    const group = defenseSchemeGroupForCourt(piece.id, court.key, report.attackerViews);
    if (!group) return null;
    const exists = Boolean(court.drawing && hasDefenseScheme(court.drawing));
    if (report.booklet?.includeAttackers === false || (!exists && report.booklet?.includeDefenseDrawing !== true)) return null;
    const label = t(exists ? 'opponentReportBoardDefenseEdit' : 'opponentReportBoardDefenseDraw');
    const draw = async () => {
      if (!exists) {
        const base = openPieceCourtForEditing(piece, court.key);
        if (!base) return;
        const saved = await loadDefenseSchemeDefault(group).catch(() => ({ slots: [], objects: [] }));
        // Adding the dots is a real change: the court becomes an editable drawing. The group's
        // default is only read here; it changes only when the coach asks for it in the editor.
        const next = withDefaultDefenseScheme(base, group, saved, newDrawingId());
        update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
          ...prev,
          courtDrawings: { ...(prev.courtDrawings ?? {}), [court.key]: next },
        })));
      }
      openCourtEditor(piece, court);
    };
    return (
      <button
        type="button"
        className="btn-primary opponent-report__defense-button"
        data-defense-group={group}
        onClick={() => { void draw(); }}
      >
        {label}
      </button>
    );
  };

  const renderCourtBlock = (piece: ResolvedBoardPiece, court: ResolvedBoardCourt) => {
    const edit = report.pieceEdits?.[piece.id];
    const hasCustomDrawing = Boolean(edit?.courtDrawings?.[court.key]);
    const openEditor = () => openCourtEditor(piece, court);

    return (
      <div className="opponent-report__board-court-card" key={court.key}>
        {/* Produced by pure SVG builders or user-edited vector shapes (buildTacticalBoardSvg). */}
        {/* eslint-disable-next-line react/no-danger */}
        <div className="opponent-report__court" dangerouslySetInnerHTML={{ __html: court.svg }} />
        {court.sample !== undefined ? (
          <DraftTextField
            type="text"
            className="opponent-report__board-inline-sample"
            value={court.sample}
            onCommit={(value) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
              ...prev,
              courtSamples: {
                ...(prev.courtSamples ?? {}),
                [court.key]: value,
              },
            })))}
          />
        ) : null}
        {court.defenseCaption ? <p className="opponent-report__defense-caption">{court.defenseCaption}</p> : null}
        <div className="opponent-report__board-court-actions">
          <button
            type="button"
            className="btn-secondary btn-small opponent-report__court-icon-button"
            aria-label={t('opponentReportBoardEditSvg')}
            title={t('opponentReportBoardEditSvg')}
            onClick={() => {
              // Opening the editor changes nothing: the court is turned into an editable drawing
              // only when the coach really changes something. Saving it on opening would replace
              // the calculated picture by its approximate redrawing even if he just closes it.
              openEditor();
            }}
          >
            <ActionIcon name="edit" />
          </button>
          {/* With a table beside the court, the defence button sits under the table (see the player card). */}
          {!piece.table ? renderDefenseButton(piece, court) : null}
          <button
            type="button"
            className="btn-secondary btn-small"
            title={t('chartRotateHint')}
            onClick={() => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
              const next = nextChartRotation(prev.courtRotations?.[court.key]);
              const rotations = { ...(prev.courtRotations ?? {}) };
              if (next) rotations[court.key] = next;
              else delete rotations[court.key];
              return { ...prev, courtRotations: rotations };
            }))}
          >
            ⟳ {t('chartRotate')}{edit?.courtRotations?.[court.key] ? ` (${edit.courtRotations[court.key]}°)` : ''}
          </button>
          {edit?.courtRotations?.[court.key] ? (
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={() => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
                const rotations = { ...(prev.courtRotations ?? {}) };
                delete rotations[court.key];
                return { ...prev, courtRotations: rotations };
              }))}
            >
              <ActionIcon name="undo" />{t('chartRotateReset')}
            </button>
          ) : null}
          {hasCustomDrawing ? (
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={() => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
                const nextDrawings = { ...(prev.courtDrawings ?? {}) };
                delete nextDrawings[court.key];
                return { ...prev, courtDrawings: nextDrawings };
              }))}
            >
              <ActionIcon name="undo" />{t('opponentReportBoardResetSvg')}
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <section className="opponent-report__sheet opponent-report__board">
      <div className="report-composer">
      <details ref={navigatorRef} open className="report-composer__navigator">
        <summary>{t('reportComponents')}</summary>
        <nav aria-label={t('reportComponents')}>
          <button type="button" className="report-composer__select" aria-current={selected === 'format' ? 'true' : undefined} onClick={() => selectComponent('format')}>{t('bookletFormat')}</button>
          <ol className="report-composer__list">
            {components.map((id, index) => <li key={id} className={selected === id ? 'is-selected' : ''}
              onDragOver={event => {if (draggedComponent) event.preventDefault();}}
              onDrop={event => {event.preventDefault(); if (draggedComponent) update(current => moveReportComponent(current, draggedComponent, id)); setDraggedComponent(null);}}>
              <button type="button" draggable className="report-composer__drag" aria-label={t('reportDragComponent', {name: componentLabel(id)})}
                onDragStart={event => {setDraggedComponent(id); event.dataTransfer.effectAllowed='move'; event.dataTransfer.setData('text/plain', id);}}
                onDragEnd={() => setDraggedComponent(null)}>⠿</button>
              <button type="button" className="report-composer__select" aria-current={selected === id ? 'true' : undefined} onClick={() => selectComponent(id)}>
                <span>{componentLabel(id)}</span><small>{componentStatus(id)}</small>
              </button>
              <div className="report-composer__move">
                <button type="button" disabled={index === 0} aria-label={`${t('opponentReportMoveUp')}: ${componentLabel(id)}`} onClick={() => update(current => moveReportComponent(current, id, components[index-1]))}><ActionIcon name="up" /></button>
                <button type="button" disabled={index === components.length-1} aria-label={`${t('opponentReportMoveDown')}: ${componentLabel(id)}`} onClick={() => update(current => moveReportComponent(current, id, components[index+1]))}><ActionIcon name="down" /></button>
              </div>
            </li>)}
          </ol>
        </nav>
      <details className="opponent-report__sheets-config">
        <summary><ActionIcon name="manage" />{t('tacticalManageSheets')}</summary>
        <p className="opponent-report__hint">{t('tacticalManageSheetsHelp')}</p>
        <button type="button" className="btn-secondary" onClick={handleAddExtraSheet}><ActionIcon name="add" />{t('opponentReportBoardAddExtraSheet')}</button>
        <DefenseSystemAdder newId={newDrawingId} onAdd={handleAddDefenseSystem} />
        <p className="opponent-report__hint">{t('tacticalManageAttackersHint')}</p>
        <div className="opponent-report__board-catalog-groups">
          {catalogGroups.map((group) => (
            <details key={group.sheetId} className="opponent-report__board-catalog-group">
              <summary>
                <span>{t(`opponentReportSheet_${group.sheetId}`)}</span>
                <small>{t('opponentReportCatalogGroupCount', { on: group.onBoard, total: group.pieces.length })}</small>
              </summary>
              <div className="opponent-report__board-catalog-list">
                {group.pieces.map((piece) => (
                  <label key={piece.id} className="opponent-report__board-catalog-item">
                    <input
                      type="checkbox"
                      checked={isPieceOnBoard(report, view, piece.id)}
                      onChange={() => update((current) => toggleBoardPiece(current, view, piece.id))}
                    />
                    <span>{piece.title}</span>
                  </label>
                ))}
              </div>
            </details>
          ))}
        </div>
      </details>

      </details>
      <div ref={editorRef} className="report-composer__editor" tabIndex={-1} aria-label={selected === 'format' ? t('bookletFormat') : componentLabel(selected)}>
      {selected === 'format' ? <BookletSettings report={report} plan={plan} attackers={view.attackers} update={update} /> : selected === 'notes' ? <section className="report-composer__staff-notes" aria-label={t('bookletNotes')}>
        {staffNotes.map(note => <div key={note.id}>
          <StyledNoteField
            label={note.title}
            text={note.body}
            rows={Math.min(12, Math.max(3, note.body.split('\n').length + 1))}
            look={storedNoteLook(report, note.id)}
            onChange={({ text, look }) => update(current => {
              const looks = { ...current.staffNoteLooks };
              if (look) looks[note.id] = look; else delete looks[note.id];
              return { ...current, staffNoteEdits: { ...current.staffNoteEdits, [note.id]: text }, staffNoteLooks: Object.keys(looks).length ? looks : undefined };
            })}
          />
          {report.staffNoteEdits?.[note.id] !== undefined ? <button type="button" className="btn-secondary" onClick={() => update(current => {const edits={...current.staffNoteEdits};delete edits[note.id];const looks={...current.staffNoteLooks};delete looks[note.id];return {...current,staffNoteEdits:edits,staffNoteLooks:Object.keys(looks).length?looks:undefined};})}>{t('opponentReportBoardResetPiece')}</button> : null}
        </div>)}
        <StyledNoteField
          label={t('opponentReportNotes')}
          text={report.notes}
          rows={6}
          placeholder={t('opponentReportNotesPlaceholder')}
          look={storedNoteLook(report, MANUAL_NOTE_ID)}
          onChange={({ text, look }) => update(current => ({ ...current, notes: text, notesStyle: look?.style, notesRuns: look?.runs }))}
        />
      </section> : (
        <>
          {selected === 'serve' && view.serve.servers.some((server) => server.hasDirections) ? (
            <section className="attacker-picker" aria-label={t('servePickerTitle')}>
              <h4>{t('servePickerTitle')}</h4>
              <p className="opponent-report__hint">{t('servePickerHint')}</p>
              <AthleteChecks
                athletes={view.serve.servers.filter((server) => server.hasDirections).map((server) => ({ key: server.player.key, label: playerLabel(server.player), attacks: server.serves ?? 0 }))}
                chosen={new Set(chartedServerKeys(report.booklet, view.serve.servers))}
                countLabel={(n) => t('athletePickerServes', { n })}
                onToggle={(key) => update((current) => {
                  const chosen = new Set(chartedServerKeys(current.booklet, view.serve.servers));
                  if (chosen.has(key)) chosen.delete(key); else chosen.add(key);
                  const serveChartKeys = view.serve.servers.map((server) => server.player.key).filter((entry) => chosen.has(entry));
                  return { ...current, booklet: { ...DEFAULT_BOOKLET, ...current.booklet, serveChartKeys } };
                })}
              />
            </section>
          ) : null}
          {selected === 'reception' && view.reception.individual?.length ? (
            <section className="attacker-picker" aria-label={t('receiverPickerTitle')}>
              <h4>{t('receiverPickerTitle')}</h4>
              <p className="opponent-report__hint">{t('receiverPickerHint')}</p>
              <AthleteChecks
                athletes={view.reception.individual.map((receiver) => ({ key: receiver.player.key, label: playerLabel(receiver.player), attacks: receiver.receptions ?? 0 }))}
                chosen={new Set(view.reception.individual.filter((receiver) => isPieceOnBoard(report, view, `receiver:${receiver.player.key}`)).map((receiver) => receiver.player.key))}
                countLabel={(n) => t('athletePickerReceptions', { n })}
                onToggle={(key) => update((current) => toggleBoardPiece(current, view, `receiver:${key}`))}
              />
            </section>
          ) : null}
          {selected === 'setter' && view.setter.groups.length > 1 ? (
            <fieldset className="opponent-report__setter-charts">
              <legend>{t('setterChartsTitle')}</legend>
              <p className="opponent-report__hint">{t('setterChartsHelp')}</p>
              {rankSetterGroups(view.setter.groups).map((group) => (
                <label key={group.player.key}>
                  <input
                    type="checkbox"
                    checked={chartedSetterKeys(report.booklet, view.setter.groups).includes(group.player.key)}
                    onChange={(event) => update((current) => {
                      const chosen = new Set(chartedSetterKeys(current.booklet, view.setter.groups));
                      if (event.target.checked) chosen.add(group.player.key); else chosen.delete(group.player.key);
                      const setterChartKeys = rankSetterGroups(view.setter.groups).map((entry) => entry.player.key).filter((key) => chosen.has(key));
                      return { ...current, booklet: { ...DEFAULT_BOOKLET, ...current.booklet, setterChartKeys } };
                    })}
                  />
                  {playerLabel(group.player)} <small>{t('setterChartsTouches', { n: group.touches ?? group.attempts ?? 0 })}</small>
                </label>
              ))}
            </fieldset>
          ) : null}
          {selected === 'setter' ? (
            <SetterViewsEditor
              views={report.setterViews}
              receivers={view.reception.individual?.map((entry) => entry.player) ?? []}
              setterCallCodes={setterCallCodes}
              onChange={(nextViews) => update((current) => {
                const targetKeys = nextViews && nextViews.length > 0
                  ? expandSetterViews(nextViews, () => '', setterCallCodes).map((v) => v.id)
                  : ['positive', 'negative'];
                const setterPlayerKeys = view.setter.groups.map((g) => g.player.key);
                const nextSetterPieceIds = setterPlayerKeys.flatMap((playerKey) =>
                  targetKeys.map((bandKey) => `setter:${playerKey}:${bandKey}`),
                );
                let nextBoardPieceIds = current.boardPieceIds;
                if (nextBoardPieceIds) {
                  const nonSetter = nextBoardPieceIds.filter((id) => !id.startsWith('setter:'));
                  nextBoardPieceIds = [...nonSetter, ...nextSetterPieceIds];
                }
                return {
                  ...current,
                  setterViews: nextViews,
                  ...(nextBoardPieceIds ? { boardPieceIds: nextBoardPieceIds } : {}),
                };
              })}
            />
          ) : null}
          {selected === 'zones' ? (
            <ZoneViewsEditor
              views={report.zoneViews}
              options={zoneOptions}
              onChange={(nextViews) => update((current) => applyReportZoneViews(current, nextViews))}
            />
          ) : null}
          {selected === 'attackers' && attackerBoardViews(view).some((entry) => entry.attackers.length) ? (
            <AttackerPicker
              key={attackerBoardViews(view).map((entry) => entry.id ?? '').join('|')}
              views={attackerBoardViews(view)}
              selected={(viewId) => selectedAttackers(report, view, viewId)}
              onChangeView={(viewId, keys) => update((current) => setSelectedAttackers(current, view, [viewId], keys))}
              onApplyAll={(keys) => update((current) => setSelectedAttackers(current, view, attackerBoardViews(view).map((entry) => entry.id), keys))}
            />
          ) : null}
          {selected === 'attackers' ? (
            <label className="opponent-report__direction-filter">
              {t('opponentReportDirectionsMinLabel')}
              <select
                value={report.attackDirectionMinPercent ?? 0}
                onChange={(event) => update((current) => ({ ...current, attackDirectionMinPercent: Number(event.target.value) || undefined }))}
              >
                {[0, 5, 10, 15, 20].map((value) => (
                  <option key={value} value={value}>{value === 0 ? t('opponentReportDirectionsAll') : `${value}%`}</option>
                ))}
              </select>
            </label>
          ) : null}
          {selected === 'attackers' ? (
            <AttackerViewsEditor
              views={report.attackerViews}
              setterCallCodes={attackCodeOptions.setterCalls}
              combinationCodes={attackCodeOptions.combinationCodes}
              onChange={(nextViews) => update((current) => {
                const attackerPlayerKeys = view.attackers.map((a) => a.player.key);
                const nextAttackerPieceIds = nextViews && nextViews.length > 0
                  ? expandAttackerViews(nextViews, () => '').flatMap((v) => attackerPlayerKeys.map((playerKey) => `attacker:${playerKey}:${v.id}`))
                  : attackerPlayerKeys.map((playerKey) => `attacker:${playerKey}`);
                let nextBoardPieceIds = current.boardPieceIds;
                if (nextBoardPieceIds) {
                  const nonAttacker = nextBoardPieceIds.filter((id) => !id.startsWith('attacker:'));
                  nextBoardPieceIds = [...nonAttacker, ...nextAttackerPieceIds];
                }
                return {
                  ...current,
                  attackerViews: nextViews,
                  ...(nextBoardPieceIds ? { boardPieceIds: nextBoardPieceIds } : {}),
                };
              })}
            />
          ) : null}
          {activePieces.length === 0 ? (
            <div className="opponent-report__board-empty">
              <p className="opponent-report__hint">{t('opponentReportBoardEmpty')}</p>
            </div>
          ) : (
            <div className="opponent-report__board-pieces">
          {(() => {
            // One turn for every court of every piece on this sheet, taken from the first court.
            const sheetCourts = activePieces
              .filter((piece) => piece.sheetId === selected)
              .flatMap((piece) => (piece.courts ?? (piece.court ? [piece.court] : [])).map((court) => ({ pieceId: piece.id, key: court.key })));
            if (sheetCourts.length < 2) return null;
            const first = sheetCourts[0];
            return (
              <div className="opponent-report__board-court-actions">
                <button
                  type="button"
                  className="btn-secondary btn-small"
                  title={t('chartRotateAllHint')}
                  onClick={() => update((current) => {
                    const next = nextChartRotation(current.pieceEdits?.[first.pieceId]?.courtRotations?.[first.key]);
                    return [...new Set(sheetCourts.map((court) => court.pieceId))].reduce((report, pieceId) => updateBoardPieceEdit(report, pieceId, (prev) => {
                      const rotations: Record<string, 90 | 180 | 270> = {};
                      if (next) sheetCourts.filter((court) => court.pieceId === pieceId).forEach((court) => { rotations[court.key] = next; });
                      return { ...prev, courtRotations: rotations };
                    }), current);
                  })}
                >
                  ⟳ {t('chartRotateAll')}
                </button>
                {sheetCourts.some((court) => report.pieceEdits?.[court.pieceId]?.courtRotations?.[court.key]) ? (
                  <button
                    type="button"
                    className="btn-secondary btn-small"
                    onClick={() => update((current) => [...new Set(sheetCourts.map((court) => court.pieceId))].reduce(
                      (next, pieceId) => updateBoardPieceEdit(next, pieceId, (prev) => ({ ...prev, courtRotations: {} })),
                      current,
                    ))}
                  >
                    <ActionIcon name="undo" />{t('chartRotateResetAll')}
                  </button>
                ) : null}
              </div>
            );
          })()}
          {activePieces.filter(piece => piece.sheetId === selected).map((piece) => {
            const index = activePieces.findIndex(entry => entry.id === piece.id);
            const edit = report.pieceEdits?.[piece.id];
            return (
              <article key={piece.id} className="opponent-report__board-piece">
                <header className="opponent-report__board-piece-header">
                  <span className="opponent-report__board-piece-badge">
                    {t(`opponentReportSheet_${piece.sheetId}`)}
                  </span>
                  <DraftTextField
                    type="text"
                    className="opponent-report__board-piece-title"
                    value={piece.title}
                    onCommit={(value) => {
                      if (piece.kind === 'extra-sheet' && piece.drawingId) {
                        update((current) => ({
                          ...current,
                          drawings: updateTacticalDrawing(current.drawings ?? [], piece.drawingId!, (d) => ({
                            ...d,
                            title: value,
                          })),
                        }));
                      } else {
                        update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                          ...prev,
                          title: value,
                        })));
                      }
                    }}
                  />
                  <details className="opponent-report__piece-menu">
                    <summary><ActionIcon name="manage" />{t('tacticalSheetActions')}</summary>
                    <div className="opponent-report__key-actions">
                    <button type="button" className="btn-secondary btn-small" onClick={() => {
                      const id = newDrawingId();
                      update((current) => {
                        if (!piece.drawingId) return duplicateBoardPiece(current, view, piece.id, id, viewT);
                        const drawings = duplicateTacticalDrawing(current.drawings, piece.drawingId, id, piece.title);
                        const next = { ...current, drawings };
                        const ids = resolveBoardPieces(current, view, viewT).map((entry) => entry.id);
                        ids.splice(index + 1, 0, extraPieceId(id));
                        return { ...next, boardPieceIds: ids };
                      });
                    }}><ActionIcon name="copy" />{t('opponentReportDuplicate')}</button>
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={index === 0}
                      onClick={() => update((current) => moveBoardPiece(current, view, piece.id, -1))}
                      aria-label={t('opponentReportMoveUp')}
                    >
                      <ActionIcon name="up" />
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={index === activePieces.length - 1}
                      onClick={() => update((current) => moveBoardPiece(current, view, piece.id, 1))}
                      aria-label={t('opponentReportMoveDown')}
                    >
                      <ActionIcon name="down" />
                    </button>
                    {piece.isModified ? (
                      <button
                        type="button"
                        className="btn-secondary btn-small"
                        onClick={() => update((current) => resetBoardPieceEdit(current, piece.id))}
                      >
                        <ActionIcon name="undo" />{t('opponentReportBoardResetPiece')}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      aria-label={t('opponentReportDelete')}
                      title={t('opponentReportDelete')}
                      onClick={() => {
                        if (piece.kind === 'extra-sheet' && piece.drawingId) {
                          update((current) => ({
                            ...toggleBoardPiece(current, view, piece.id),
                            drawings: removeTacticalDrawing(current.drawings ?? [], piece.drawingId!),
                          }));
                        } else {
                          update((current) => toggleBoardPiece(current, view, piece.id));
                        }
                      }}
                    >
                      <ActionIcon name="delete" />
                    </button>
                    </div>
                  </details>
                </header>
                {/* A zone view with no attack in it stays here, where it can be changed, and is left out of the files. */}
                {piece.unprinted ? <p className="opponent-report__hint" role="note">{t('opponentReportZonesViewNotPrinted')}</p> : null}

                {piece.id === PIECE_TEAM_STARTS ? (
                  <div className="opponent-report__team-chart-editor">
                    <svg
                      viewBox="0 0 380 180"
                      role="img"
                      aria-label={piece.title}
                      // Built from escaped text only, the same drawing as the printed page.
                      dangerouslySetInnerHTML={{ __html: teamStartsElements(0, 0, 380, 180, piece, view.team, edit?.chartColors, viewT) }}
                    />
                    <div className="opponent-report__team-chart-colors">
                      {(['bar', 'highlight'] as const).map((key) => (
                        <label key={key}>
                          <span>{t(key === 'bar' ? 'teamChartColorBar' : 'teamChartColorHighlight')}</span>
                          <input
                            type="color"
                            value={edit?.chartColors?.[key] ?? (key === 'bar' ? TEAM_CHART_BAR : TEAM_CHART_HIGHLIGHT)}
                            onChange={(event) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                              ...prev,
                              chartColors: { ...prev.chartColors, [key]: event.target.value },
                            })))}
                          />
                        </label>
                      ))}
                      {edit?.chartColors ? (
                        <button type="button" className="btn-secondary btn-small" onClick={() => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
                          const next = { ...prev };
                          delete next.chartColors;
                          return next;
                        }))}>
                          <ActionIcon name="undo" />{t('opponentReportBoardResetPiece')}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {piece.subtitle !== undefined && piece.id === PIECE_TEAM_STARTS ? (
                  <DraftTextField
                    multiline
                    className="opponent-report__board-piece-subtitle"
                    rows={2}
                    value={piece.subtitle}
                    onCommit={(value) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                      ...prev,
                      subtitle: value,
                    })))}
                  />
                ) : piece.subtitle !== undefined ? (
                  <DraftTextField
                    type="text"
                    className="opponent-report__board-piece-subtitle"
                    value={piece.subtitle}
                    onCommit={(value) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                      ...prev,
                      subtitle: value,
                    })))}
                  />
                ) : null}

                {piece.id === 'reception:serve-targets' ? (
                  <label className="opponent-report__board-toggle">
                    <input
                      type="checkbox"
                      checked={report.showServeTargetNames !== false}
                      onChange={(event) => update((current) => ({ ...current, showServeTargetNames: event.target.checked }))}
                    />
                    <span>{t('serveTargetShowNames')}</span>
                  </label>
                ) : null}

                {piece.kind === 'ordered-list' && piece.id === 'keys:main' ? <ReportPriorities report={report} suggestions={suggestions} viewT={viewT} update={update} /> : null}
                {piece.id === 'keys:main' && view.overview.teamIndicators.rows.length > 0 ? (
                  <section className="opponent-report__team-indicators">
                    <h4>{viewT('opponentReportTeamIndicators')}</h4>
                    <ViewTableView table={view.overview.teamIndicators} />
                  </section>
                ) : null}
                {piece.kind === 'ordered-list' && piece.id !== 'keys:main' ? (
                  <EditableStringList
                    ordered
                    items={piece.items ?? []}
                    onChange={(items) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                      ...prev,
                      items,
                    })))}
                  />
                ) : null}

                {piece.kind === 'dual-bullets' ? (
                  <div className="opponent-report__columns">
                    <div className="opponent-report__bullets opponent-report__bullets--good">
                      <DraftTextField
                        type="text"
                        className="opponent-report__board-piece-subtitle"
                        value={piece.itemsTitle ?? ''}
                        onCommit={(value) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                          ...prev,
                          itemsTitle: value,
                        })))}
                      />
                      <EditableStringList
                        items={piece.items ?? []}
                        onChange={(items) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                          ...prev,
                          items,
                        })))}
                      />
                    </div>
                    <div className="opponent-report__bullets opponent-report__bullets--bad">
                      <DraftTextField
                        type="text"
                        className="opponent-report__board-piece-subtitle"
                        value={piece.secondaryItemsTitle ?? ''}
                        onCommit={(value) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                          ...prev,
                          secondaryItemsTitle: value,
                        })))}
                      />
                      <EditableStringList
                        items={piece.secondaryItems ?? []}
                        onChange={(secondaryItems) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                          ...prev,
                          secondaryItems,
                        })))}
                      />
                    </div>
                  </div>
                ) : null}

                {piece.id === PIECE_TEAM_LINEUP && piece.lineupCells ? (
                  <TeamLineupEditor
                    cells={piece.lineupCells}
                    labels={piece.lineupLabels ?? []}
                    players={view.team?.players ?? []}
                    photos={athletePhotos}
                    edited={Boolean(edit?.lineupCells)}
                    onChange={(cells) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
                      const next = { ...prev };
                      if (cells) next.lineupCells = cells; else delete next.lineupCells;
                      return next;
                    }))}
                  />
                ) : piece.kind === 'table' && piece.table ? (
                  <EditableViewTable
                    table={piece.table}
                    onChange={(table) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                      ...prev,
                      table,
                    })))}
                  />
                ) : null}

                {piece.kind === 'court-grid' && piece.courts ? (
                  <>
                    <div className="opponent-report__setter-courts">
                      {piece.courts.map((court) => renderCourtBlock(piece, court))}
                    </div>
                    {piece.id === 'reception:serve-targets' ? (() => {
                      const drawings = piece.courts.map((court) => court.drawing);
                      return (
                        <div
                          className="opponent-report__serve-targets-legend"
                          // Safe SVG built from escaped translation strings.
                          // eslint-disable-next-line react/no-danger
                          dangerouslySetInnerHTML={{
                            __html: buildServeTargetsLegendSvg(
                              {
                                good: t('serveTargetLegendGood'),
                                mid: t('serveTargetLegendMid'),
                                weak: t('serveTargetLegendWeak'),
                                none: t('serveTargetLegendNone'),
                                setter: t('serveTargetLegendSetter'),
                                target: t('serveTargetLegendTarget'),
                                zone: t('serveTargetLegendZone'),
                                move: t('serveTargetLegendMove'),
                                courtNote: t('serveTargetLegendCourt'),
                              },
                              piece.courts.some((court) => drawingHasMoveArrows(court.drawing)),
                              {
                                moveColor: findMoveArrowColor(drawings),
                                customEntries: collectCustomLegendEntries(drawings),
                              },
                            ),
                          }}
                        />
                      );
                    })() : null}
                  </>
                ) : null}

                {piece.kind === 'court-with-bullets' ? (
                  <div className="opponent-report__serve-targets">
                    {piece.court ? renderCourtBlock(piece, piece.court) : null}
                    <div>
                      <EditableStringList
                        items={piece.items ?? []}
                        onChange={(items) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                          ...prev,
                          items,
                        })))}
                      />
                    </div>
                  </div>
                ) : null}

                {piece.kind === 'player-card' ? (
                  <div className="opponent-report__attacker-summary">
                    {piece.court ? renderCourtBlock(piece, piece.court) : null}
                    {piece.table ? (
                      <div>
                        <DraftTextField
                          type="text"
                          className="opponent-report__board-piece-subtitle"
                          value={piece.tableTitle ?? ''}
                          onCommit={(value) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                            ...prev,
                            itemsTitle: value,
                          })))}
                        />
                        <EditableViewTable
                          table={piece.table}
                          onChange={(table) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                            ...prev,
                            table,
                          })))}
                        />
                        {piece.court && defenseSchemeGroupForCourt(piece.id, piece.court.key, report.attackerViews) ? (
                          <div className="opponent-report__defense-action">{renderDefenseButton(piece, piece.court)}</div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {piece.kind === 'player-card' && !piece.videoLink ? <p className="opponent-report__hint">{t('tacticalNoVideo')}</p> : null}
                {piece.videoLink ? (
                  <p className="opponent-report__video-link">
                    <a href={piece.videoLink.url} target="_blank" rel="noopener noreferrer">
                      {t(videoLinkWatchKey(piece.videoLink) as Parameters<typeof t>[0])}
                    </a>
                    <span> · {t('tacticalVideoCoverage', { available: piece.videoLink.actions ?? piece.videoLink.clips, total: piece.videoLink.totalActions ?? piece.videoLink.clips })}</span>
                    <small>{t('opponentReportVideoLink', { date: new Date(piece.videoLink.expiresAt).toLocaleDateString() })}</small>
                  </p>
                ) : null}
                {piece.kind === 'extra-sheet' && piece.drawing && piece.drawingId ? (
                  <div>
                    <div className="opponent-report__court" dangerouslySetInnerHTML={{ __html: piece.court?.svg ?? '' }} />
                    <div className="opponent-report__board-court-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-small"
                        onClick={() => setEditingCourtTarget({
                          kind: 'extra-drawing',
                          pieceId: piece.id,
                          drawingId: piece.drawingId!,
                          title: piece.title,
                        })}
                      >
                        <ActionIcon name="edit" />{t('opponentReportBoardEditSvg')}
                      </button>
                    </div>
                  </div>
                ) : null}

                {piece.id !== 'reception:serve-targets'
                  && !(piece.kind === 'player-card' && (piece.sheetId === 'attackers' || piece.sheetId === 'serve'))
                  ? (() => {
                    const pieceCustomLegend = collectCustomLegendEntries([
                      piece.drawing,
                      piece.court?.drawing,
                      ...(piece.courts ?? []).map((c) => c.drawing),
                    ]);
                    return pieceCustomLegend.length > 0 ? (
                      <div
                        className="opponent-report__serve-targets-legend"
                        // Safe SVG built from escaped legend strings.
                        // eslint-disable-next-line react/no-danger
                        dangerouslySetInnerHTML={{ __html: buildCustomLegendSvg(pieceCustomLegend) }}
                      />
                    ) : null;
                  })()
                  : null}

                {(() => {
                const noteId = `${piece.id}:note`;
                const override = report.staffNoteEdits?.[noteId];
                const noteCard = notePlan?.noteCards?.find((card) => card.id === noteId);
                const notePage = noteCard ? notePlan?.pages[noteCard.page] : undefined;
                const showPreview = Boolean(noteCard && notePage && noteBoxCandidate(piece) && (piece.note.trim() || focusedNote === piece.id || override !== undefined));
                // Not printed beside the court: the note goes to the staff notes at the end.
                const inStaffNotes = !noteBoxCandidate(piece) || Boolean(notePlan && !noteCard && (piece.note.trim() || override));
                return (
                <div className={`opponent-report__note-row${showPreview ? ' has-preview' : ''}`}>
                <div>
                <label className="opponent-report__notes">
                  <span>{t('opponentReportBoardSheetNote')}</span>
                  <DraftTextField
                    multiline
                    rows={2}
                    onFocus={() => setFocusedNote(piece.id)}
                    onBlur={() => setFocusedNote((current) => (current === piece.id ? null : current))}
                    // The selected text stays known when the field loses focus to the style buttons.
                    onSelect={(event) => {
                      const field = event.currentTarget;
                      setNoteSelection(field.selectionEnd > field.selectionStart ? { pieceId: piece.id, start: field.selectionStart, end: field.selectionEnd, text: field.value } : null);
                      // Where the cursor is (also with nothing selected): the alignment buttons act on its paragraph.
                      setNoteCaret({ pieceId: piece.id, start: field.selectionStart, end: field.selectionEnd, text: field.value });
                    }}
                    value={piece.note}
                    onCommit={(value) => {
                      // Alignments of single paragraphs follow their paragraphs when lines are added or removed.
                      const withShiftedAlign = (current: typeof report) => {
                        const whole = normalizeNoteStyle(current.pieceEdits?.[piece.id]?.noteStyle);
                        if (!whole?.paragraphAlign) return current;
                        return updateBoardPieceEdit(current, piece.id, (prev) => {
                          const style = normalizeNoteStyle(prev?.noteStyle);
                          const next = normalizeNoteStyle({ ...style, paragraphAlign: shiftParagraphAlign(style?.paragraphAlign, piece.note, value) });
                          const { noteStyle: _old, ...rest } = prev ?? {};
                          return next ? { ...rest, noteStyle: next } : rest;
                        });
                      };
                      if (piece.kind === 'extra-sheet' && piece.drawingId) {
                        update((current) => withShiftedAlign({
                          ...current,
                          drawings: updateTacticalDrawing(current.drawings ?? [], piece.drawingId!, (d) => ({
                            ...d,
                            note: value,
                          })),
                        }));
                      } else {
                        update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
                          // Styled parts follow their words when the text changes.
                          const { noteRuns: previousRuns, ...rest } = prev ?? {};
                          const runs = shiftNoteRuns(normalizeNoteRuns(previousRuns), value);
                          const style = normalizeNoteStyle(prev?.noteStyle);
                          const shifted = style?.paragraphAlign ? normalizeNoteStyle({ ...style, paragraphAlign: shiftParagraphAlign(style.paragraphAlign, piece.note, value) }) : style;
                          const { noteStyle: _style, ...withoutStyle } = rest as typeof rest & { noteStyle?: unknown };
                          return { ...withoutStyle, note: value, ...(runs ? { noteRuns: runs } : {}), ...(shifted ? { noteStyle: shifted } : {}) };
                        }));
                      }
                    }}
                  />
                </label>
                {/* Every note has the toolbar: one that is not printed beside its chart is printed in the pages of notes with the same look. */}
                {(
                  (() => {
                    const edit = report.pieceEdits?.[piece.id];
                    const whole = normalizeNoteStyle(edit?.noteStyle);
                    const selection = noteSelection && noteSelection.pieceId === piece.id ? noteSelection : null;
                    const parts = noteRunsFor(edit?.noteRuns, piece.note);
                    // The paragraphs the cursor (or the selection) touches: the alignment buttons act on them.
                    const caret = noteCaret && noteCaret.pieceId === piece.id && noteCaret.text === piece.note ? noteCaret : null;
                    const paragraphCount = piece.note.split('\n').length;
                    const firstParagraph = caret ? caret.text.slice(0, caret.start).split('\n').length - 1 : 0;
                    const lastParagraph = caret ? caret.text.slice(0, caret.end > caret.start && caret.text[caret.end - 1] === '\n' ? caret.end - 1 : caret.end).split('\n').length - 1 : 0;
                    const paragraphs = paragraphCount > 1 && caret ? {
                      current: (paragraphAlignOf(whole, firstParagraph) ?? 'left') as 'left' | 'center' | 'right' | 'justify',
                      onPick: (align: 'left' | 'center' | 'right' | 'justify') => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
                        const next = setParagraphsAlign(normalizeNoteStyle(prev?.noteStyle), firstParagraph, Math.max(firstParagraph, lastParagraph), align, paragraphCount);
                        const { noteStyle: _style, ...rest } = prev ?? {};
                        return next ? { ...rest, noteStyle: next } : rest;
                      })),
                    } : undefined;
                    return (
                      <NoteStyleToolbar
                        paragraphs={paragraphs}
                        style={selection ? selectionNoteLook(parts, selection.text, selection.start, selection.end, whole) : whole}
                        hasParts={Boolean(parts)}
                        onClearParts={() => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
                          const { noteRuns: _runs, ...rest } = prev ?? {};
                          return rest;
                        }))}
                        onSelectionPatch={selection ? (patch) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
                          const { noteRuns: previousRuns, ...rest } = prev ?? {};
                          const aligned = shiftNoteRuns(normalizeNoteRuns(previousRuns), selection.text);
                          const runs = applyNoteRunPatch(aligned, selection.text, selection.start, selection.end, normalizeNoteStyle(prev?.noteStyle), patch);
                          return runs ? { ...rest, noteRuns: runs } : rest;
                        })) : undefined}
                        onChange={(next) => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
                          const { noteStyle: _previous, ...rest } = prev ?? {};
                          return next ? { ...rest, noteStyle: next } : rest;
                        }))}
                      />
                    );
                  })()
                )}
                {override !== undefined ? (
                  <div className="opponent-report__note-override" role="note">
                    <p className="opponent-report__warning">{t('tacticalNoteOverride')}</p>
                    <button type="button" className="btn-secondary btn-small" onClick={() => update((current) => {
                      const edits = { ...current.staffNoteEdits };
                      delete edits[noteId];
                      return { ...current, staffNoteEdits: edits };
                    })}>{t('tacticalNoteUseHere')}</button>
                  </div>
                ) : null}
                {inStaffNotes ? <p className="opponent-report__hint">{t('tacticalNoteInStaffNotes')}</p> : null}
                </div>
                {showPreview ? <NotePrintPreview card={noteCard!} pageSvg={notePage!} layout={notePreviewLayout} onLayout={chooseNotePreviewLayout} /> : null}
                </div>
                );
                })()}
              </article>
            );
          })}
          {selected === 'attackers' ? (() => {
            const attackerPieces = activePieces.filter((piece) => piece.sheetId === 'attackers' && piece.court);
            if (!attackerPieces.length) return null;
            const attackerDrawings = attackerPieces.map((piece) => piece.court?.drawing);
            return (
              <div
                className="opponent-report__serve-targets-legend"
                // Safe SVG built from escaped translation strings.
                // eslint-disable-next-line react/no-danger
                dangerouslySetInnerHTML={{
                  __html: buildAttackDefenseLegendSvg(
                    {
                      primary: t('attackDefenseLegendPrimary'),
                      other: t('attackDefenseLegendOther'),
                      scoring: t('attackDefenseLegendScoring'),
                      move: t('serveTargetLegendMove'),
                      courtNote: t('attackDefenseLegendCourt'),
                    },
                    {
                      drawings: attackerDrawings,
                      customEntries: collectCustomLegendEntries(attackerDrawings),
                    },
                  ),
                }}
              />
            );
          })() : null}
          {selected === 'serve' ? (() => {
            const servePieces = activePieces.filter((piece) => piece.sheetId === 'serve' && piece.court);
            if (!servePieces.length) return null;
            const serveDrawings = servePieces.map((piece) => piece.court?.drawing);
            return (
              <div
                className="opponent-report__serve-targets-legend"
                // Safe SVG built from escaped translation strings.
                // eslint-disable-next-line react/no-danger
                dangerouslySetInnerHTML={{
                  __html: buildServeHowLegendSvg(
                    {
                      heat: t('serveHowLegendHeat'),
                      routes: t('serveHowLegendRoutes'),
                      ace: t('serveHowLegendAce'),
                      move: t('serveTargetLegendMove'),
                    },
                    {
                      drawings: serveDrawings,
                      customEntries: collectCustomLegendEntries(serveDrawings),
                    },
                  ),
                }}
              />
            );
          })() : null}
        </div>
          )}
        </>
      )}
      </div>
      </div>
      {editingCourtTarget ? (() => {
        const piece = activePieces.find((item) => item.id === editingCourtTarget.pieceId) ?? catalog.get(editingCourtTarget.pieceId);
        if (!piece) return null;
        const drawing = editingCourtTarget.kind === 'piece-court'
          ? openPieceCourtForEditing(piece, editingCourtTarget.courtKey)
          : piece.drawing ?? null;
        if (!drawing) return null;
        const hasCustomDrawing = editingCourtTarget.kind === 'piece-court' && Boolean(report.pieceEdits?.[piece.id]?.courtDrawings?.[editingCourtTarget.courtKey]);
        return (
          <Modal className="opponent-report__editor-modal-backdrop" ariaLabel={editingCourtTarget.title} onClose={() => setEditingCourtTarget(null)}>
            <div className="opponent-report__editor-modal">
              <div className="opponent-report__editor-modal-header">
                <h3>{editingCourtTarget.title}</h3>
                <button type="button" className="btn-secondary btn-small" onClick={() => setEditingCourtTarget(null)}>
                  {t('opponentReportBoardCloseSvg')}
                </button>
              </div>
              <div className="opponent-report__editor-modal-body">
                <InteractiveCourtSvgEditor
                  drawing={drawing}
                  rosterPlayers={rosterPlayers}
                  opponentTeamName={report.opponent.name}
                  ownTeamName={report.ownTeam?.name}
                  allowLayoutChange={editingCourtTarget.kind === 'extra-drawing'}
                  defenseSchemeGroup={editingCourtTarget.kind === 'piece-court'
                    ? defenseSchemeGroupForCourt(piece.id, editingCourtTarget.courtKey, report.attackerViews)
                    : null}
                  rotation={editingCourtTarget.kind === 'piece-court'
                    ? report.pieceEdits?.[piece.id]?.courtRotations?.[editingCourtTarget.courtKey]
                    : undefined}
                  onOpenHeatmapGrid={editingCourtTarget.kind === 'piece-court' && editingCourtTarget.pieceId.startsWith('serve:')
                    ? () => setEditingHeatmapPieceId(editingCourtTarget.pieceId)
                    : undefined}
                  onChange={(nextDrawing) => {
                    if (editingCourtTarget.kind === 'piece-court') {
                      update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
                        ...prev,
                        courtDrawings: {
                          ...(prev.courtDrawings ?? {}),
                          [editingCourtTarget.courtKey]: nextDrawing,
                        },
                      })));
                    } else {
                      update((current) => ({
                        ...current,
                        drawings: updateTacticalDrawing(current.drawings ?? [], editingCourtTarget.drawingId, () => nextDrawing),
                      }));
                    }
                  }}
                  onReset={hasCustomDrawing ? () => {
                    update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
                      const nextDrawings = { ...(prev.courtDrawings ?? {}) };
                      delete nextDrawings[editingCourtTarget.courtKey];
                      return { ...prev, courtDrawings: nextDrawings };
                    }));
                    setEditingCourtTarget(null);
                  } : undefined}
                  onClose={() => setEditingCourtTarget(null)}
                />
              </div>
            </div>
          </Modal>
        );
      })() : null}
      {editingHeatmapPieceId ? (() => {
        const piece = activePieces.find((item) => item.id === editingHeatmapPieceId) ?? catalog.get(editingHeatmapPieceId);
        const rawSvg = piece?.court?.rawSvg;
        if (!piece || !rawSvg) return null;
        const strips = parseServeHeatmapStrips(rawSvg);
        const heatmapEdits = report.pieceEdits?.[piece.id]?.serveHeatmapEdits ?? {};
        const hasEdits = Object.keys(heatmapEdits).length > 0;
        const updateCell = (key: string, next: { visible: boolean; percent?: number | null }) => {
          update((current) => updateBoardPieceEdit(current, piece.id, (prev) => ({
            ...prev,
            serveHeatmapEdits: { ...(prev.serveHeatmapEdits ?? {}), [key]: next },
          })));
        };
        return (
          <Modal className="opponent-report__editor-modal-backdrop" ariaLabel={`${piece.title} · ${t('serveHeatmapEdit')}`} onClose={() => setEditingHeatmapPieceId(null)}>
            <div className="opponent-report__heatmap-modal">
              <div className="opponent-report__editor-modal-header">
                <h3>{piece.title} · {t('serveHeatmapEdit')}</h3>
                <div className="opponent-report__heatmap-modal-actions">
                  {hasEdits ? (
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      onClick={() => update((current) => updateBoardPieceEdit(current, piece.id, (prev) => {
                        const next = { ...prev };
                        delete next.serveHeatmapEdits;
                        return next;
                      }))}
                    >
                      {t('opponentReportBoardResetSvg')}
                    </button>
                  ) : null}
                  <button type="button" className="btn-secondary btn-small" onClick={() => setEditingHeatmapPieceId(null)}>
                    {t('opponentReportBoardCloseSvg')}
                  </button>
                </div>
              </div>
              <div className="opponent-report__heatmap-modal-body">
                {strips.map((strip) => (
                  <div key={strip.index} className="opponent-report__heatmap-strip">
                    <h4>{strip.heading}</h4>
                    <table className="opponent-report__heatmap-grid">
                      <tbody>
                        {SERVE_HEATMAP_GRID_ROWS.map((row, rowIndex) => (
                          <tr key={rowIndex}>
                            {row.map((zone) => {
                              const key = `${strip.index}:${zone}`;
                              const cellEdit = heatmapEdits[key];
                              const visible = cellEdit?.visible ?? true;
                              const pct = cellEdit?.percent ?? strip.pcts[zone] ?? 0;
                              return (
                                <td key={zone} className={visible ? '' : 'is-hidden'}>
                                  <label className="opponent-report__heatmap-cell-toggle">
                                    <input
                                      type="checkbox"
                                      checked={visible}
                                      onChange={(event) => updateCell(key, { visible: event.target.checked, percent: cellEdit?.percent ?? strip.pcts[zone] ?? 0 })}
                                    />
                                    <span>Z{zone}</span>
                                  </label>
                                  <div className="opponent-report__heatmap-cell-value">
                                    <DraftTextField
                                      type="number"
                                      min={0}
                                      max={100}
                                      step={1}
                                      disabled={!visible}
                                      aria-label={`Z${zone} %`}
                                      value={String(pct)}
                                      onCommit={(value) => updateCell(key, { visible, percent: Number(value) })}
                                    />
                                    <span>%</span>
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            </div>
          </Modal>
        );
      })() : null}
    </section>
  );
}
