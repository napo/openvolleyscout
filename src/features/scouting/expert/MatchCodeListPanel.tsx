import { Modal } from '@src/components/Modal';
import type { DataVolleyCodeTables } from '@src/domain/match/code-tables';
import { parseAttackSubtypeCode, parseNumBlockersCode, type BallTouch } from '@src/domain/touch/types';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '@src/i18n';
import type { MatchEvent } from '@src/domain/events/types';
import type { Player } from '@src/domain/roster/types';
import type { PointNote } from '@src/domain/video/types';
import { getPointNoteTagLabelKey } from '../components/PointNoteModal';
import { buildDataVolleyTouchCode } from '../model/datavolley-code';
import { useAppStore } from '@src/app/store/app-store';
import { parseDataVolleyInput, parseSingleCode } from './code-parser';
import { propagateCompoundEdit } from './compound-edit';
import { DirectionTraceDialog } from './DirectionTraceDialog';
import { GuidedCodeDialog } from './GuidedCodeDialog';
import { applyTracedDirection, tracedDirectionOfTouch, type TracedDirection } from './direction-edit';
import { verifyCodeList, type CodeListIssue } from './verify-code-list';
import {
  checkInsertedCodeRallyFit,
  deleteBreakEventFromEventLog,
  planMidPointDeletion,
  deletePointFromEventLog,
  deleteTouchFromEventLog,
  insertAutomaticCodeInEventLog,
  insertCodeInEventLog,
  resolveCodeListInsertionContext,
  type AutomaticCodeInsertError,
  type AutomaticCodeInsertWarning,
} from './code-list-mutations';
import { shouldAllowAutoFocusForInput } from './mobile-input-focus';
import { resolveRallyNoteAnchors } from './code-list-note-placement';
import './match-code-list-panel.css';
import { confirmAction } from '@src/components/confirm-dialog';

type DvwRow = {
  id: string;
  code: string;
  kind: 'touch' | 'auto' | 'note';
  /** What an automatic row is, to know what can be deleted or edited. */
  autoKind?: 'point' | 'substitution' | 'timeout';
  /** Substitution: who comes in and who goes out, as `#in <=> #out`. */
  detail?: string;
  touchId?: string;
  note?: PointNote;
  eventIndex?: number;
  videoTimeSeconds?: number;
  isRallyEnd: boolean;
  setNumber: number;
  rallyNumber: number;
};

interface MatchCodeListPanelProps {
  eventLog: readonly MatchEvent[];
  homePlayers: Player[];
  awayPlayers: Player[];
  notes?: readonly PointNote[];
  onEditNote?: (note: PointNote) => void;
  onDeleteNote?: (noteId: string) => void;
  onJumpToVideo?: (seconds: number) => void;
  isCollapsed?: boolean;
  onToggleCollapsed?: () => void;
  onReplaceEvents?: (events: MatchEvent[]) => boolean;
  /** The attack combinations of the match: a changed combination gives the set before it its ball type. */
  codeTables?: Pick<DataVolleyCodeTables, 'attackCombinations'>;
}

function padTwo(n: number | undefined): string {
  if (n === undefined) return '00';
  return String(n).padStart(2, '0');
}

function getJerseyFor(players: Player[], playerId: string | undefined): number | undefined {
  if (!playerId) return undefined;
  return players.find((p) => p.id === playerId)?.jerseyNumber;
}

function buildLiveDvwRows(
  eventLog: readonly MatchEvent[],
  homePlayers: Player[],
  awayPlayers: Player[],
  notes: readonly PointNote[],
  formatTag: (note: PointNote) => string,
): DvwRow[] {
  const rows: DvwRow[] = [];
  let homeScore = 0;
  let awayScore = 0;
  let lastPointRowIndex = -1;
  let rowCounter = 0;

  const nextId = (eventIndex: number) => `r${rowCounter++}-e${eventIndex}`;
  const notesByTouchId = new Map<string, PointNote[]>();
  const placedNoteIds = new Set<string>();

  for (const note of notes) {
    if (note.touchId) {
      const list = notesByTouchId.get(note.touchId) ?? [];
      list.push(note);
      notesByTouchId.set(note.touchId, list);
    }
  }
  const rallyNoteAnchors = resolveRallyNoteAnchors(eventLog, notes);
  const rallyNotesByEventIndex = new Map<number, PointNote[]>();
  for (const note of notes) {
    const anchor = note.touchId ? undefined : rallyNoteAnchors.get(note.id);
    if (anchor === undefined) continue;
    const list = rallyNotesByEventIndex.get(anchor) ?? [];
    list.push(note);
    rallyNotesByEventIndex.set(anchor, list);
  }

  const pushNoteRow = (note: PointNote) => {
    placedNoteIds.add(note.id);
    rows.push({
      id: `note-${note.id}`,
      code: formatTag(note),
      kind: 'note',
      note,
      videoTimeSeconds: note.videoTimeSeconds,
      isRallyEnd: false,
      setNumber: note.setNumber,
      rallyNumber: note.rallyNumber,
    });
  };

  const handleEvent = (event: MatchEvent, eventIndex: number) => {
    if (event.type === 'set_started') {
      homeScore = 0;
      awayScore = 0;
      const { setNumber } = event;

      const homeSetterPos = event.homeLineup.slots.find(
        (s) => s.playerId === event.homeLineup.setterPlayerId,
      )?.courtPosition ?? 5;
      const awaySetterPos = event.awayLineup.slots.find(
        (s) => s.playerId === event.awayLineup.setterPlayerId,
      )?.courtPosition ?? 5;

      const homeCaptainJersey = homePlayers.find((p) => p.isCaptain)?.jerseyNumber
        ?? getJerseyFor(homePlayers, event.homeLineup.slots[0]?.playerId) ?? 0;
      const awayCaptainJersey = awayPlayers.find((p) => p.isCaptain)?.jerseyNumber
        ?? getJerseyFor(awayPlayers, event.awayLineup.slots[0]?.playerId) ?? 0;

      rows.push({ id: nextId(eventIndex), code: `*P${padTwo(homeCaptainJersey)}>LUp`, kind: 'auto', eventIndex, isRallyEnd: false, setNumber, rallyNumber: 0 });
      rows.push({ id: nextId(eventIndex), code: `*z${homeSetterPos}>LUp`, kind: 'auto', eventIndex, isRallyEnd: false, setNumber, rallyNumber: 0 });
      rows.push({ id: nextId(eventIndex), code: `aP${padTwo(awayCaptainJersey)}>LUp`, kind: 'auto', eventIndex, isRallyEnd: false, setNumber, rallyNumber: 0 });
      rows.push({ id: nextId(eventIndex), code: `az${awaySetterPos}>LUp`, kind: 'auto', eventIndex, isRallyEnd: false, setNumber, rallyNumber: 0 });
      return;
    }

    if (event.type === 'touch_recorded') {
      const { touch } = event;
      const players = touch.teamSide === 'home' ? homePlayers : awayPlayers;
      const jerseyNumber = getJerseyFor(players, touch.playerId);
      const code = buildDataVolleyTouchCode({ touch, jerseyNumber });
      rows.push({
        id: nextId(eventIndex),
        code,
        kind: 'touch',
        touchId: touch.id,
        eventIndex,
        videoTimeSeconds: typeof touch.videoTimeSeconds === 'number' && Number.isFinite(touch.videoTimeSeconds)
          ? touch.videoTimeSeconds
          : undefined,
        isRallyEnd: false,
        setNumber: touch.setNumber,
        rallyNumber: touch.rallyNumber ?? 0,
      });
      const touchNotes = notesByTouchId.get(touch.id);
      if (touchNotes) touchNotes.forEach(pushNoteRow);
      return;
    }

    if (event.type === 'point_awarded') {
      if (event.teamSide === 'home') homeScore += 1;
      else awayScore += 1;
      const marker = event.teamSide === 'home' ? '*' : 'a';
      const code = `${marker}p${padTwo(homeScore)}:${padTwo(awayScore)}`;
      lastPointRowIndex = rows.length;
      rows.push({ id: nextId(eventIndex), code, kind: 'auto', autoKind: 'point', eventIndex, isRallyEnd: false, setNumber: event.setNumber, rallyNumber: event.rallyNumber });
      return;
    }

    if (event.type === 'manual_correction'
      && (event.correction === 'point_added' || event.correction === 'point_removed')) {
      const delta = event.correction === 'point_added' ? 1 : -1;
      if (event.teamSide === 'home') homeScore = Math.max(0, homeScore + delta);
      else awayScore = Math.max(0, awayScore + delta);
      const marker = event.teamSide === 'home' ? '*' : 'a';
      rows.push({ id: nextId(eventIndex), code: `${marker}p${padTwo(homeScore)}:${padTwo(awayScore)}`, kind: 'auto', isRallyEnd: false, setNumber: event.setNumber, rallyNumber: event.rallyNumber });
      return;
    }

    if (event.type === 'rally_ended') {
      if (lastPointRowIndex >= 0 && lastPointRowIndex < rows.length) {
        rows[lastPointRowIndex] = { ...rows[lastPointRowIndex], isRallyEnd: true };
      }
      lastPointRowIndex = -1;
      return;
    }

    if (event.type === 'substitution_made') {
      const players = event.teamSide === 'home' ? homePlayers : awayPlayers;
      const outJersey = getJerseyFor(players, event.playerOutId);
      const inJersey = getJerseyFor(players, event.playerInId);
      if (outJersey && inJersey) {
        const marker = event.teamSide === 'home' ? '*' : 'a';
        rows.push({
          id: nextId(eventIndex),
          code: `${marker}c${padTwo(outJersey)}:${padTwo(inJersey)}`,
          kind: 'auto',
          autoKind: 'substitution',
          detail: `#${inJersey} <=> #${outJersey}`,
          eventIndex,
          isRallyEnd: false,
          setNumber: event.setNumber,
          rallyNumber: event.rallyNumber ?? 0,
        });
      }
      return;
    }

    if (event.type === 'timeout_called') {
      const marker = event.teamSide === 'home' ? '*' : 'a';
      rows.push({ id: nextId(eventIndex), code: `${marker}T`, kind: 'auto', autoKind: 'timeout', eventIndex, isRallyEnd: false, setNumber: event.setNumber, rallyNumber: event.rallyNumber ?? 0 });
      return;
    }

    if (event.type === 'set_ended') {
      rows.push({ id: nextId(eventIndex), code: `**${event.setNumber}set`, kind: 'auto', isRallyEnd: true, setNumber: event.setNumber, rallyNumber: 0 });
    }
  };

  eventLog.forEach((event, eventIndex) => {
    handleEvent(event, eventIndex);
    rallyNotesByEventIndex.get(eventIndex)?.forEach(pushNoteRow);
  });

  // Notes for an in-progress rally (or whose touch is not yet in eventLog) sit at the end.
  for (const note of notes) {
    if (!placedNoteIds.has(note.id)) {
      pushNoteRow(note);
    }
  }

  return rows;
}

// Next step (out of scope here): DataVolley guided mask ("Maschera Guidata")
// and button-based Click&Scout editing.
export function MatchCodeListPanel({
  eventLog,
  homePlayers,
  awayPlayers,
  notes = [],
  onEditNote,
  onDeleteNote,
  onJumpToVideo,
  isCollapsed = false,
  onToggleCollapsed,
  onReplaceEvents,
  codeTables,
}: MatchCodeListPanelProps) {
  const { t } = useTranslation();
  const compoundCodeEdit = useAppStore((state) => state.compoundCodeEdit);
  const setCompoundCodeEdit = useAppStore((state) => state.setCompoundCodeEdit);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [directionRow, setDirectionRow] = useState<DvwRow | null>(null);
  const [guidedRow, setGuidedRow] = useState<DvwRow | null>(null);
  const [verifyIssues, setVerifyIssues] = useState<CodeListIssue[] | null>(null);
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  // The edits made from this list, so the last ones can be undone (Ctrl+Z) while nothing else was scouted.
  const [history, setHistory] = useState<Array<{ before: MatchEvent[]; after: MatchEvent[] }>>([]);
  const [editValue, setEditValue] = useState('');
  const [insertState, setInsertState] = useState<{
    targetEventIndex: number | null;
    targetCode: string | null;
    draft: string;
    error: string | null;
  } | null>(null);

  const rows = useMemo(
    () => buildLiveDvwRows(eventLog, homePlayers, awayPlayers, notes, (note) => {
      const tagLabels = [
        ...note.tags.map((tag) => t(getPointNoteTagLabelKey(tag))),
        ...(note.customKeywords ?? []),
      ].join(', ');
      const body = [tagLabels, note.text].filter(Boolean).join(' - ');
      return `# ${body || t('pointNoteButton')}`;
    }),
    [eventLog, homePlayers, awayPlayers, notes, t],
  );

  const selectedRow = useMemo(
    () => rows.find((row) => row.id === selectedRowId) ?? null,
    [rows, selectedRowId],
  );

  // Position at the bottom instantly on initial load, and only auto-scroll inside
  // the panel body when new rows are actually appended (never smooth-scrolling
  // the whole list on mount/re-import or when deselecting a row).
  const prevRowCountRef = useRef<number | null>(null);
  useEffect(() => {
    const body = bodyRef.current;
    const prevCount = prevRowCountRef.current;
    prevRowCountRef.current = rows.length;
    if (!body || isCollapsed) return;
    if (prevCount === null) {
      body.scrollTop = body.scrollHeight;
      // Also scroll the ancestors (the panel can sit in a scrolling pad), once the layout is done.
      requestAnimationFrame(() => {
        body.scrollTop = body.scrollHeight;
        body.lastElementChild?.scrollIntoView?.({ block: 'end' });
      });
      return;
    }
    if (rows.length > prevCount && !editingRowId && !insertState && !selectedRowId) {
      body.scrollTop = body.scrollHeight;
    }
  }, [rows.length, isCollapsed, editingRowId, insertState, selectedRowId]);

  const canDelete = (row: DvwRow) => row.eventIndex !== undefined
    && (row.kind === 'touch' || row.autoKind === 'point' || row.autoKind === 'substitution' || row.autoKind === 'timeout');
  const canEdit = (row: DvwRow) => row.eventIndex !== undefined
    && (row.kind === 'touch' || row.autoKind === 'substitution' || row.autoKind === 'timeout');

  const startEdit = (row: DvwRow) => {
    if (!canEdit(row) || !onReplaceEvents) return;
    setSelectedRowId(row.id);
    setEditingRowId(row.id);
    setEditValue(row.code);
  };

  const openInsertDialog = (row: DvwRow | null) => {
    if (!onReplaceEvents) return;
    setInsertState({
      targetEventIndex: row?.eventIndex ?? null,
      targetCode: row ? row.code : null,
      draft: '',
      error: null,
    });
  };

  const applyLog = (nextLog: MatchEvent[]): boolean => {
    const before = eventLog as MatchEvent[];
    if (!onReplaceEvents) return false;
    const ok = onReplaceEvents(nextLog);
    if (ok) setHistory((entries) => [...entries.slice(-19), { before, after: nextLog }]);
    return ok;
  };

  const sameLog = (a: readonly MatchEvent[], b: readonly MatchEvent[]) => (
    a.length === b.length && a.at(-1)?.id === b.at(-1)?.id && a[0]?.id === b[0]?.id
  );
  const lastHistory = history.at(-1);
  const canUndoEdit = !!lastHistory && !!onReplaceEvents && sameLog(lastHistory.after, eventLog);
  const undoEdit = () => {
    if (!lastHistory || !canUndoEdit || !onReplaceEvents) return;
    if (onReplaceEvents(lastHistory.before)) {
      setHistory((entries) => entries.slice(0, -1));
      setSelectedRowId(null);
      cancelEdit();
    }
  };

  const countSetPoints = (log: readonly MatchEvent[], setNumber: number) => {
    let home = 0;
    let away = 0;
    log.forEach((event) => {
      if (event.type !== 'point_awarded' || event.setNumber !== setNumber) return;
      if (event.teamSide === 'home') home += 1; else away += 1;
    });
    return `${home}-${away}`;
  };

  const playerNumber = (playerId: string) => (
    [...homePlayers, ...awayPlayers].find((player) => player.id === playerId)?.jerseyNumber ?? '?'
  );

  const handleDeleteRow = async (row: DvwRow) => {
    if (!canDelete(row) || row.eventIndex === undefined || !onReplaceEvents) return;
    // A point that is not the last one: the rally it ended stays open and the next codes continue it.
    const isPoint = row.kind !== 'touch' && row.autoKind === 'point';
    const lastPointLog = isPoint ? deletePointFromEventLog(eventLog, row.eventIndex) : null;
    const midPlan = isPoint && !lastPointLog ? planMidPointDeletion(eventLog, row.eventIndex) : null;
    const nextLog = row.kind === 'touch'
      ? deleteTouchFromEventLog(eventLog, row.eventIndex)
      : isPoint
        ? (lastPointLog ?? midPlan?.eventLog ?? null)
        : deleteBreakEventFromEventLog(eventLog, row.eventIndex);
    if (!nextLog) {
      setSelectedRowId(null);
      window.alert(t('codeListDeletePointBlocked'));
      return;
    }
    let message = t(midPlan ? 'codeListDeleteMidPointConfirm' : 'codeListDeleteConfirm', { code: row.code });
    if (isPoint) {
      const target = eventLog[row.eventIndex];
      if (target?.type === 'point_awarded') {
        message += `\n\n${t('codeListDeleteScorePreview', { before: countSetPoints(eventLog, target.setNumber), after: countSetPoints(nextLog, target.setNumber) })}`;
      }
    }
    (midPlan?.moved ?? []).forEach(({ event, placement }) => {
      const where = t(placement === 'before' ? 'codeListDeleteMovedBefore' : 'codeListDeleteMovedAfter');
      message += event.type === 'substitution_made'
        ? `\n${t('codeListDeleteMovedSubstitution', { in: playerNumber(event.playerInId), out: playerNumber(event.playerOutId), where })}`
        : `\n${t('codeListDeleteMovedTimeout', { where })}`;
    });
    if (!(await confirmAction(message))) return;
    if (applyLog(nextLog)) {
      setSelectedRowId(null);
      cancelEdit();
    } else {
      window.alert(t('codeListDeletePointBlocked'));
    }
  };

  const directionTouch = (() => {
    const event = directionRow?.eventIndex === undefined ? undefined : eventLog[directionRow.eventIndex];
    return event?.type === 'touch_recorded' ? event.touch : null;
  })();

  const saveDirection = (traced: TracedDirection) => {
    if (!directionRow || directionRow.eventIndex === undefined || !directionTouch) return;
    const index = directionRow.eventIndex;
    const newTouch = applyTracedDirection(directionTouch, traced);
    const newLog = eventLog.map((event, position) => (
      position === index && event.type === 'touch_recorded' ? { ...event, touch: newTouch } : event
    ));
    applyLog(compoundCodeEdit ? propagateCompoundEdit(newLog, index, directionTouch, newTouch, codeTables) : newLog);
    setDirectionRow(null);
  };

  const guidedTouch = (() => {
    const event = guidedRow?.eventIndex === undefined ? undefined : eventLog[guidedRow.eventIndex];
    return event?.type === 'touch_recorded' ? event.touch : null;
  })();

  const saveGuided = (newTouch: BallTouch) => {
    if (!guidedRow || guidedRow.eventIndex === undefined || !guidedTouch) return;
    const index = guidedRow.eventIndex;
    const newLog = eventLog.map((event, position) => (
      position === index && event.type === 'touch_recorded' ? { ...event, touch: newTouch } : event
    ));
    applyLog(compoundCodeEdit ? propagateCompoundEdit(newLog, index, guidedTouch, newTouch, codeTables) : newLog);
    setGuidedRow(null);
  };

  const parsedInsert = useMemo(
    () => (insertState && insertState.draft.trim() ? parseDataVolleyInput(insertState.draft.trim(), {})[0] ?? null : null),
    [insertState],
  );

  const insertFitWarning = useMemo(() => {
    if (!insertState || !parsedInsert?.valid) return null;
    const context = resolveCodeListInsertionContext(eventLog, insertState.targetEventIndex);
    return checkInsertedCodeRallyFit(eventLog, context, parsedInsert);
  }, [eventLog, insertState, parsedInsert]);

  // Substitutions and timeouts typed in the dialog: checked while typing, so
  // the warnings about later events are seen before the code is inserted.
  const automaticInsertResult = useMemo(() => {
    if (!insertState || !parsedInsert?.valid || !parsedInsert.isAutomatic) return null;
    return insertAutomaticCodeInEventLog({
      eventLog,
      targetEventIndex: insertState.targetEventIndex,
      parsed: parsedInsert,
      homePlayers,
      awayPlayers,
    });
  }, [eventLog, insertState, parsedInsert, homePlayers, awayPlayers]);

  const automaticInsertErrorText = (error: AutomaticCodeInsertError): string => {
    switch (error) {
      case 'unsupported_code': return t('codeListInsertUnsupportedCode');
      case 'unknown_player': return t('codeListInsertUnknownPlayer');
      case 'player_not_on_court': return t('codeListInsertPlayerNotOnCourt');
      case 'player_already_on_court': return t('codeListInsertPlayerAlreadyOnCourt');
      case 'cannot_place': return t('codeListInsertCannotPlace');
      default: return 'Invalid DataVolley code';
    }
  };

  const automaticInsertWarningText = (warning: AutomaticCodeInsertWarning): string => (
    warning.kind === 'later_substitution_conflict'
      ? t('codeListInsertLaterSubstitutionConflict', { code: warning.code })
      : t('codeListInsertLaterTouchesOffCourt', { n: warning.count, jersey: warning.jerseyNumber })
  );

  const commitInsert = () => {
    if (!insertState || !onReplaceEvents) return;
    const trimmed = insertState.draft.trim();
    if (!trimmed) {
      setInsertState({ ...insertState, error: t('expertModeCodePlaceholder', { defaultValue: 'Enter a DataVolley code' }) });
      return;
    }
    // One code, or several: compound codes (`5SQ1.3-5`, `*7S+.a3R!`) and codes separated by spaces,
    // inserted one after the other in the order typed.
    const codes = parseDataVolleyInput(trimmed, {});
    const wrong = codes.find((code) => !code.valid || (!code.isAutomatic && !code.skill));
    if (codes.length === 0 || wrong) {
      setInsertState({ ...insertState, error: wrong?.error ?? 'Invalid DataVolley code' });
      return;
    }
    let log: readonly MatchEvent[] = eventLog;
    const firstAt = resolveCodeListInsertionContext(eventLog, insertState.targetEventIndex).insertAt;
    let placed = 0;
    for (const parsed of codes) {
      const target = insertState.targetEventIndex === null ? null : (firstAt + placed < log.length ? firstAt + placed : null);
      if (parsed.isAutomatic) {
        const result = insertAutomaticCodeInEventLog({ eventLog: log, targetEventIndex: target, parsed, homePlayers, awayPlayers });
        if (!result.ok) {
          setInsertState({ ...insertState, error: codes.length > 1 ? `${parsed.rawCode}: ${automaticInsertErrorText(result.error)}` : automaticInsertErrorText(result.error) });
          return;
        }
        log = result.eventLog;
      } else {
        log = insertCodeInEventLog({ eventLog: log, targetEventIndex: target, parsed, homePlayers, awayPlayers });
      }
      placed += 1;
    }
    if (applyLog([...log])) {
      setInsertState(null);
    } else {
      setInsertState({ ...insertState, error: t('codeListInsertCannotPlace') });
    }
  };

  const cancelEdit = () => {
    setEditingRowId(null);
    setEditValue('');
  };

  const commitEdit = (row: DvwRow) => {
    if (!onReplaceEvents || row.eventIndex === undefined) {
      cancelEdit();
      return;
    }

    const targetEvent = eventLog[row.eventIndex];
    const trimmed = editValue.trim();
    if (!targetEvent || !trimmed) {
      cancelEdit();
      return;
    }

    // A substitution or a time-out: the old one goes, the typed one takes its place.
    if (targetEvent.type === 'substitution_made' || targetEvent.type === 'timeout_called') {
      if (trimmed !== row.code) {
        const typed = parseSingleCode(trimmed);
        const without = deleteBreakEventFromEventLog(eventLog, row.eventIndex);
        const result = typed.valid && typed.isAutomatic
          ? insertAutomaticCodeInEventLog({ eventLog: without, targetEventIndex: row.eventIndex, parsed: typed, homePlayers, awayPlayers })
          : null;
        if (result?.ok) applyLog(result.eventLog);
        else window.alert(result && !result.ok ? automaticInsertErrorText(result.error) : t('codeListInsertUnsupportedCode'));
      }
      cancelEdit();
      return;
    }
    if (targetEvent.type !== 'touch_recorded') {
      cancelEdit();
      return;
    }

    const parsed = parseDataVolleyInput(trimmed, {});
    const validCode = parsed.find((p) => p.valid && !p.isAutomatic && p.skill);
    if (!validCode) {
      cancelEdit();
      return;
    }

    const originalTouch = targetEvent.touch;
    const players = (validCode.teamSide === 'home' ? homePlayers : awayPlayers);
    const player = validCode.jerseyNumber
      ? players.find((p) => p.jerseyNumber === validCode.jerseyNumber)
      : undefined;

    const newTouch = {
      ...originalTouch,
      ...(validCode.teamSide ? { teamSide: validCode.teamSide } : {}),
      ...(player ? { playerId: player.id } : {}),
      ...(validCode.skill ? { skill: validCode.skill } : {}),
      ...(validCode.evaluation !== undefined ? { evaluation: validCode.evaluation } : {}),
      ...(validCode.skillType !== undefined ? { skillTypeCode: validCode.skillType } : {}),
      ...(validCode.startZone !== undefined ? { startZoneCode: validCode.startZone } : {}),
      ...(validCode.endZone !== undefined ? { endZoneCode: validCode.endZone } : {}),
      // The other fields of the code: combination or setter call, blockers, attack subtype.
      ...(validCode.actionCode && validCode.skill === 'attack' ? { combinationCode: validCode.actionCode } : {}),
      ...(validCode.actionCode && validCode.skill === 'set' ? { setterCallCode: validCode.actionCode } : {}),
      ...(parseNumBlockersCode(validCode.skill ?? '', validCode.playersCode) !== undefined
        ? { numBlockers: parseNumBlockersCode(validCode.skill ?? '', validCode.playersCode) }
        : {}),
      ...(parseAttackSubtypeCode(validCode.skill ?? '', validCode.skillSubtypeCode) !== undefined
        ? { attackSubtype: parseAttackSubtypeCode(validCode.skill ?? '', validCode.skillSubtypeCode) }
        : {}),
    };

    const newEventLog = eventLog.map((ev, idx) =>
      idx === row.eventIndex ? { ...(ev as Extract<MatchEvent, { type: 'touch_recorded' }>), touch: newTouch } : ev,
    );

    applyLog(compoundCodeEdit
      ? propagateCompoundEdit(newEventLog as MatchEvent[], row.eventIndex, originalTouch, newTouch, codeTables)
      : (newEventLog as MatchEvent[]));
    cancelEdit();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>, row: DvwRow) => {
    if (event.key === 'Enter') commitEdit(row);
    if (event.key === 'Escape') cancelEdit();
  };

  const handlePanelKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (editingRowId || insertState || !onReplaceEvents) return;
    const selectableRows = rows.filter((row) => row.kind !== 'note' && row.eventIndex !== undefined);
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      if (!canUndoEdit) return;
      event.preventDefault();
      undoEdit();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
      event.preventDefault();
      setVerifyIssues(verifyCodeList(eventLog));
      return;
    }
    if (event.key === 'Insert') {
      event.preventDefault();
      openInsertDialog(selectedRow && selectedRow.eventIndex !== undefined ? selectedRow : null);
      return;
    }
    if (!selectedRow) return;
    if (event.key === 'Enter' && canEdit(selectedRow)) {
      event.preventDefault();
      startEdit(selectedRow);
    } else if (event.key === 'Delete' && canDelete(selectedRow)) {
      event.preventDefault();
      handleDeleteRow(selectedRow);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (selectableRows.length === 0) return;
      event.preventDefault();
      const currentIdx = selectableRows.findIndex((r) => r.id === selectedRow.id);
      const nextIdx = event.key === 'ArrowDown'
        ? Math.min(selectableRows.length - 1, currentIdx + 1)
        : Math.max(0, currentIdx - 1);
      setSelectedRowId(selectableRows[nextIdx].id);
    }
  };

  return (
    <aside
      className={['match-code-list-panel', 'theme-light', isCollapsed ? 'match-code-list-panel--collapsed' : ''].filter(Boolean).join(' ')}
      aria-label={t('codeList', { defaultValue: 'Code list' })}
      onKeyDown={handlePanelKeyDown}
    >
      <div className="match-code-list-panel__header">
        {!isCollapsed && (
          <span className="match-code-list-panel__title">
            {t('codeList', { defaultValue: 'DVW' })}
          </span>
        )}
        {onToggleCollapsed && (
          <button
            type="button"
            className="match-code-list-panel__toggle-btn"
            onClick={onToggleCollapsed}
            aria-label={isCollapsed
              ? t('expertModeExpandPanel', { defaultValue: 'Expand code panel' })
              : t('expertModeCollapsePanel', { defaultValue: 'Collapse code panel' })}
          >
            {isCollapsed ? '▶' : '◀'}
          </button>
        )}
      </div>

      {!isCollapsed && onReplaceEvents && (
        <div className="match-code-list-panel__toolbar">
          {selectedRow && selectedRow.kind !== 'note' ? (
            <>
              <button
                type="button"
                className="btn-secondary btn-small match-code-list-panel__action-btn"
                onClick={() => openInsertDialog(selectedRow)}
                disabled={selectedRow.eventIndex === undefined}
                title="Ins"
              >
                {t('codeListInsert')}
              </button>
              {canEdit(selectedRow) || canDelete(selectedRow) ? (
                <>
                  {canEdit(selectedRow) ? <button
                    type="button"
                    className="btn-secondary btn-small match-code-list-panel__action-btn"
                    onClick={() => startEdit(selectedRow)}
                    title="Enter"
                  >
                    {t('codeListEdit')}
                  </button> : null}
                  {selectedRow.kind === 'touch' ? <button
                    type="button"
                    className="btn-secondary btn-small match-code-list-panel__action-btn"
                    onClick={() => setGuidedRow(selectedRow)}
                  >
                    {t('codeListGuided')}
                  </button> : null}
                  {selectedRow.kind === 'touch' ? <button
                    type="button"
                    className="btn-secondary btn-small match-code-list-panel__action-btn"
                    onClick={() => setDirectionRow(selectedRow)}
                  >
                    {t('codeListDirection')}
                  </button> : null}
                  {canDelete(selectedRow) ? <button
                    type="button"
                    className="btn-secondary btn-small match-code-list-panel__action-btn match-code-list-panel__action-btn--danger"
                    onClick={() => handleDeleteRow(selectedRow)}
                    title="Del"
                  >
                    {t('codeListDelete')}
                  </button> : null}
                </>
              ) : null}
            </>
          ) : null}
          <button
            type="button"
            className="btn-secondary btn-small match-code-list-panel__action-btn"
            onClick={undoEdit}
            disabled={!canUndoEdit}
            title="Ctrl+Z"
          >
            {t('codeListUndoEdit')}
          </button>
          <button
            type="button"
            className="btn-secondary btn-small match-code-list-panel__action-btn"
            onClick={() => setVerifyIssues(verifyCodeList(eventLog))}
            title="Ctrl+V"
          >
            {t('codeListVerify')}
          </button>
          <label className="match-code-list-panel__compound" title={t('codeListCompoundEditHint')}>
            <input type="checkbox" checked={compoundCodeEdit} onChange={(event) => setCompoundCodeEdit(event.target.checked)} />
            {t('codeListCompoundEdit')}
          </label>
          <button
            type="button"
            className="btn-secondary btn-small match-code-list-panel__action-btn match-code-list-panel__action-btn--end"
            onClick={() => openInsertDialog(null)}
          >
            {t('codeListAddEnd')}
          </button>
        </div>
      )}

      {!isCollapsed && (
        <div ref={bodyRef} className="match-code-list-panel__body">
          {rows.length === 0 ? (
            <div className="match-code-list-panel__empty">
              {t('expertModeNoRallyCodes', { defaultValue: 'No codes yet' })}
            </div>
          ) : (
            rows.map((row) => {
              const isEditing = editingRowId === row.id;
              const isSelected = selectedRowId === row.id;
              const rowClass = [
                'match-code-list-panel__row',
                row.kind === 'touch'
                  ? 'match-code-list-panel__row--touch'
                  : row.kind === 'note'
                    ? 'match-code-list-panel__row--note'
                    : 'match-code-list-panel__row--auto',
                row.isRallyEnd ? 'match-code-list-panel__row--rally-end' : '',
                isSelected ? 'match-code-list-panel__row--selected' : '',
                isEditing ? 'match-code-list-panel__row--editing' : '',
              ].filter(Boolean).join(' ');

              if (row.kind === 'note' && row.note) {
                const note = row.note;
                return (
                  <div key={row.id} className={rowClass}>
                    <button
                      type="button"
                      className="match-code-list-panel__code-btn match-code-list-panel__note-btn"
                      onClick={() => onEditNote?.(note)}
                      disabled={!onEditNote}
                      title={t('pointNoteEditTitle')}
                    >
                      {row.code}
                    </button>
                    {onJumpToVideo && row.videoTimeSeconds !== undefined ? (
                      <button
                        type="button"
                        className="match-code-list-panel__video-btn"
                        onClick={() => onJumpToVideo(row.videoTimeSeconds!)}
                        aria-label={t('pointNoteOpenVideo')}
                        title={t('pointNoteOpenVideo')}
                      >
                        ▶
                      </button>
                    ) : null}
                    {onDeleteNote ? (
                      <button
                        type="button"
                        className="match-code-list-panel__note-delete"
                        onClick={() => onDeleteNote(note.id)}
                        aria-label={t('pointNoteDelete')}
                        title={t('pointNoteDelete')}
                      >
                        ×
                      </button>
                    ) : null}
                  </div>
                );
              }

              return (
                <div key={row.id} className={rowClass}>
                  {isEditing ? (
                    <input
                      className="match-code-list-panel__edit-input"
                      value={editValue}
                      autoFocus={shouldAllowAutoFocusForInput()}
                      onChange={(e) => setEditValue(e.target.value)}
                      onKeyDown={(e) => handleKeyDown(e, row)}
                      onBlur={() => commitEdit(row)}
                      aria-label={t('expertModeCodeInput', { defaultValue: 'Edit code' })}
                    />
                  ) : (
                    <>
                      <button
                        type="button"
                        className="match-code-list-panel__code-btn"
                        onClick={() => {
                          if (row.eventIndex === undefined) return;
                          if (isSelected && canEdit(row)) {
                            startEdit(row);
                          } else {
                            setSelectedRowId(row.id);
                          }
                        }}
                        disabled={row.eventIndex === undefined || !onReplaceEvents}
                      >
                        {row.code}
                      </button>
                      {row.detail ? <span className="match-code-list-panel__detail">{row.detail}</span> : null}
                      {onJumpToVideo && row.videoTimeSeconds !== undefined ? (
                        <button
                          type="button"
                          className="match-code-list-panel__video-btn"
                          onClick={() => onJumpToVideo(row.videoTimeSeconds!)}
                          aria-label={t('pointNoteOpenVideo')}
                          title={t('pointNoteOpenVideo')}
                        >
                          ▶
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>
      )}

      {guidedRow && guidedTouch ? (
        <GuidedCodeDialog
          touch={guidedTouch}
          players={guidedTouch.teamSide === 'home' ? homePlayers : awayPlayers}
          codeTables={codeTables}
          onSave={saveGuided}
          onClose={() => setGuidedRow(null)}
        />
      ) : null}
      {directionRow && directionTouch ? (
        <DirectionTraceDialog
          code={directionRow.code}
          initial={tracedDirectionOfTouch(directionTouch)}
          onSave={saveDirection}
          onClose={() => setDirectionRow(null)}
        />
      ) : null}
      {verifyIssues ? (
        <Modal className="match-code-list-panel__insert-backdrop" ariaLabel={t('codeListVerifyTitle')} onClose={() => setVerifyIssues(null)}>
          <div className="match-code-list-panel__insert-dialog">
            <h4>{t('codeListVerifyTitle')}</h4>
            {verifyIssues.length === 0 ? (
              <p className="match-code-list-panel__insert-hint">{t('codeListVerifyOk')}</p>
            ) : (
              <>
                <p className="match-code-list-panel__insert-hint">{t('codeListVerifyCount', { count: verifyIssues.length })}</p>
                <ul className="match-code-list-panel__verify-list">
                  {verifyIssues.map((issue) => (
                    <li key={`${issue.kind}-${issue.eventIndex}`}>
                      <button
                        type="button"
                        className="btn-secondary btn-small"
                        onClick={() => {
                          const row = rows.find((candidate) => candidate.eventIndex === issue.eventIndex);
                          if (row) setSelectedRowId(row.id);
                          setVerifyIssues(null);
                        }}
                      >
                        {t(`codeListVerify_${issue.kind}`, { found: issue.found, expected: issue.expected, other: issue.other })}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="match-code-list-panel__insert-actions">
              <button type="button" className="btn-primary" onClick={() => setVerifyIssues(null)}>{t('refertoImportClose')}</button>
            </div>
          </div>
        </Modal>
      ) : null}

      {insertState ? (
        <Modal className="match-code-list-panel__insert-backdrop" ariaLabel={t('codeListInsertTitle')} onClose={() => setInsertState(null)}>
          <div className="match-code-list-panel__insert-dialog">
            <h4>{t('codeListInsertTitle')}</h4>
            <p className="match-code-list-panel__insert-hint">
              {insertState.targetCode
                ? t('codeListInsertBeforeHint', { code: insertState.targetCode })
                : t('codeListAddEndHint')}
            </p>
            <input
              type="text"
              className="match-code-list-panel__insert-input"
              value={insertState.draft}
              autoFocus={shouldAllowAutoFocusForInput()}
              placeholder={t('expertModeCodePlaceholder', { defaultValue: '*7SQ+' })}
              onChange={(e) => setInsertState({ ...insertState, draft: e.target.value, error: null })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitInsert();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setInsertState(null);
                }
              }}
            />
            {insertState.error ? (
              <p className="match-code-list-panel__insert-error" role="alert">{insertState.error}</p>
            ) : null}
            {!insertState.error && automaticInsertResult?.ok
              ? automaticInsertResult.warnings.map((warning, index) => (
                  <p key={index} className="match-code-list-panel__insert-warning" role="status">
                    {automaticInsertWarningText(warning)}
                  </p>
                ))
              : null}
            {insertFitWarning === 'second_serve' ? (
              <p className="match-code-list-panel__insert-warning" role="status">{t('codeListSecondServeWarning')}</p>
            ) : null}
            <div className="match-code-list-panel__insert-actions">
              <button type="button" className="btn-secondary" onClick={() => setInsertState(null)}>
                {t('cancel')}
              </button>
              <button type="button" className="btn-primary" onClick={commitInsert}>
                {insertState.targetCode ? t('codeListInsert') : t('codeListAddEnd')}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </aside>
  );
}
