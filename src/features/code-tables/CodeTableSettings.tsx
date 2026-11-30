// SPDX-License-Identifier: AGPL-3.0-or-later
import { Fragment, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  BUILTIN_CODE_TABLES,
  DEFAULT_BUILTIN_CODE_TABLE_ID,
  createTeamCodeTableFromBuiltin,
  copyCodeTable,
  customiseBuiltinCodeTable,
  renameCodeTable,
  getBuiltinCodeTable,
  readTeamCodeTable,
  teamCodeTableBase,
  withEditedCodeTableEntries,
  type BuiltinCodeTableId,
  type CodeDefinitionField,
  type CodeTableConflict,
  type CodeTableDecision,
  type CodeTableDecisionError,
  type CodeTableEntry,
  type TeamCodeTable,
  type TeamCodeTableBase,
} from '@src/domain/code-tables';
import type { DataVolleyCodeTables } from '@src/domain/match/code-tables';
import type { MatchProject } from '@src/domain/match/types';
import { useTranslation, type TranslationKey } from '@src/i18n';
import { matchRepository, teamRepository } from '@src/infrastructure/repositories';
import { confirmAction } from '@src/components/confirm-dialog';
import { describeCode } from '@src/components/filter-chips/code-labels';
import { subscribeDataChanges } from '@src/features/sync/cloud/local-change-bus';
import { formatDisplayDate } from '@src/lib/utils/local-date';
import { useArchivedTeams } from './code-table-scope';
import {
  getCodeFilterSettings,
  setCodeFilterSettings,
  subscribeCodeFilterSettings,
} from './code-filter-settings';
import {
  decideCodeTableConflict,
  listPendingCodeTableConflicts,
  readSettledConflicts,
  rememberSettledConflict,
  rememberSettledConflicts,
  writeSettledConflicts,
  type TeamCodeTableConflicts,
} from './code-table-conflict-list';
import {
  conflictDifferences,
  conflictSides,
  groupConflicts,
  incomingNameTaken,
  makeBulkUndo,
  mergeDecision,
  mergeNameFor,
  nameDiffParts,
  planBulkAction,
  withoutSettled,
  type BulkMode,
  type BulkUndo,
  type ConflictGroupKind,
} from './code-table-conflict-bulk';
import { baseCodeTables, diffCodeTables } from './code-table-view';
import { CodeListEditor } from './CodeTableEditor';
import {
  deleteCodeTableList,
  loadSavedCodeTableLists,
  newCodeTableListId,
  saveCodeTableList,
  type SavedCodeTableList,
} from './code-table-list-storage';
import './code-tables.css';

type Translate = ReturnType<typeof useTranslation>['t'];

/** Settings > Analysis: show only the codes present in the chosen data (default) or every code of the tables. */
export function CodeFilterSetting() {
  const { t } = useTranslation();
  const settings = useSyncExternalStore(subscribeCodeFilterSettings, getCodeFilterSettings, getCodeFilterSettings);
  return (
    <section className="settings-page__section" id="settings-code-filters">
      <h2 className="settings-page__section-title">{t('codeFilterSettingsTitle')}</h2>
      <label className="settings-page__checkbox-label">
        <input
          type="checkbox"
          checked={settings.onlyCodesInData}
          onChange={(event) => setCodeFilterSettings({ onlyCodesInData: event.target.checked })}
        />
        <span>{t('codeFilterOnlyInData')}</span>
      </label>
      <p className="settings-page__text">{t('codeFilterOnlyInDataHelp')}</p>
    </section>
  );
}

function useAllMatches(): MatchProject[] | null {
  const [matches, setMatches] = useState<MatchProject[] | null>(null);
  useEffect(() => {
    let active = true;
    const load = () => {
      void matchRepository.list()
        .then((list) => { if (active) setMatches(list); })
        .catch((error) => { console.warn('Could not read the matches for the code tables', error); });
    };
    load();
    const stop = subscribeDataChanges(load);
    return () => {
      active = false;
      stop();
    };
  }, []);
  return matches;
}

/** A plain-words line about each built-in list (what it is used for); its name stays as written. */
const BUILTIN_ABOUT: Record<BuiltinCodeTableId, TranslationKey> = {
  'lega-volley-femminile': 'codeTableAboutLega',
  'vnl-2021-male': 'codeTableAboutVnl',
};

function baseText(base: TeamCodeTableBase, t: Translate): string {
  if (base.kind === 'builtin') return getBuiltinCodeTable(base.builtinId).name;
  if (base.kind === 'dvw') return t('codeTableBaseFile');
  return t('codeTableSourceUnknown');
}

/** The name of a saved table: the one the user gave, or where it came from. */
function tableName(table: TeamCodeTable, t: Translate): string {
  if (table.name) return table.name;
  if (table.source.kind === 'custom') return t('codeTableModifiedName', { name: baseText(table.source.basedOn, t) });
  return baseText(table.source, t);
}

function CompareTables({ tables, teamName }: { tables: DataVolleyCodeTables; teamName: string }) {
  const { t } = useTranslation();
  const [builtinId, setBuiltinId] = useState<BuiltinCodeTableId | ''>('');
  const rows = builtinId ? diffCodeTables(tables, getBuiltinCodeTable(builtinId).tables) : [];
  const name = builtinId ? getBuiltinCodeTable(builtinId).name : '';
  const cell = (entry: CodeTableEntry | undefined) => (entry ? describeCode(entry.code, entry, t) : t('codeTableCompareMissing'));
  return (
    <div className="code-table-compare">
      <label className="code-table-settings__field">
        <span>{t('codeTableCompareWith')}</span>
        <select className="form-select" value={builtinId} onChange={(event) => setBuiltinId(event.target.value as BuiltinCodeTableId | '')}>
          <option value="">-</option>
          {BUILTIN_CODE_TABLES.map((table) => <option key={table.id} value={table.id}>{table.name}</option>)}
        </select>
      </label>
      {builtinId && rows.length === 0 ? <p className="settings-page__text">{t('codeTableCompareSame', { name })}</p> : null}
      {rows.length > 0 ? (
        <div className="code-table-settings__table-wrap">
          <table className="code-table-settings__table code-table-compare__table">
            <caption>{t('codeTableCompareCount', { count: rows.length })}</caption>
            <thead>
              <tr>
                <th scope="col">{t('codeTableColumnCode')}</th>
                <th scope="col">{teamName}</th>
                <th scope="col">{name}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.section}:${row.code}`}>
                  <th scope="row">{row.code}</th>
                  <td>{cell(row.left)}</td>
                  <td>{cell(row.right)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

type Step = { conflictId: string; mode: 'choose' | 'rename' | 'move'; value: string; merge?: boolean };

const FIELD_LABEL: Record<Exclude<CodeDefinitionField, 'description'>, TranslationKey> = {
  startZone: 'codeTableColumnZone',
  ballType: 'codeTableColumnBallType',
  targetAttacker: 'codeTableColumnAttacker',
};

/** One card of a conflict: the code, the name with the words the other card lacks in bold, then zone, ball type and attacker. */
function ConflictCard({ entry, other, differences }: { entry: CodeTableEntry; other: CodeTableEntry; differences: CodeDefinitionField[] }) {
  const { t } = useTranslation();
  const nameDiffers = differences.includes('description');
  const parts: Array<{ key: string; text: string; differs: boolean }> = [];
  if (entry.startZone !== undefined) parts.push({ key: 'zone', text: t('codeTipZone', { zone: entry.startZone }), differs: differences.includes('startZone') });
  if (entry.ballType) parts.push({ key: 'type', text: t('codeTipBallType', { type: entry.ballType }), differs: differences.includes('ballType') });
  if (entry.targetAttacker && entry.targetAttacker !== '-') {
    parts.push({ key: 'attacker', text: t('codeTipAttacker', { attacker: entry.targetAttacker }), differs: differences.includes('targetAttacker') });
  }
  return (
    <span>
      {entry.code}
      {entry.description ? ' - ' : null}
      {nameDiffers
        ? nameDiffParts(entry.description, other.description).map((part, index) => (
          part.differs ? <mark key={index} className="code-table-conflict__diff">{part.text}</mark> : <Fragment key={index}>{part.text}</Fragment>
        ))
        : entry.description}
      {parts.map((part) => (
        <Fragment key={part.key}>
          {' · '}
          {part.differs ? <mark className="code-table-conflict__diff">{part.text}</mark> : part.text}
        </Fragment>
      ))}
    </span>
  );
}

function differenceSummary(conflict: CodeTableConflict, t: Translate): string {
  if (conflict.kind === 'duplicateName') return t('codeTableDiffUsedName');
  const fields = conflict.differences.filter((field): field is Exclude<CodeDefinitionField, 'description'> => field !== 'description');
  if (fields.length === 0) return t('codeTableDiffNameOnly');
  const list = fields.map((field) => t(FIELD_LABEL[field])).join(', ');
  return conflict.differences.includes('description') ? t('codeTableDiffNameAnd', { fields: list }) : t('codeTableDiffFields', { fields: list });
}

function ConflictRow({ item, conflict, teamName, source, onDecide }: {
  item: TeamCodeTableConflicts;
  conflict: CodeTableConflict;
  teamName: string;
  /** The matches whose file brings the other meaning. */
  source: string;
  onDecide: (item: TeamCodeTableConflicts, decision: CodeTableDecision) => Promise<CodeTableDecisionError[] | null>;
}) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step | null>(null);
  const [errors, setErrors] = useState<CodeTableDecisionError[]>([]);
  const { current, incoming } = conflictSides(conflict);
  const differences = conflictDifferences(conflict);
  const mergeName = mergeNameFor(conflict);
  const decide = async (decision: CodeTableDecision) => {
    const refused = await onDecide(item, decision);
    setErrors(refused ?? []);
    if (!refused) setStep(null);
  };
  const takeIncoming = (extra: Partial<CodeTableDecision> = {}): CodeTableDecision => (
    conflict.kind === 'definition'
      ? { conflictId: conflict.id, action: 'takeIncoming', ...extra }
      : { conflictId: conflict.id, action: 'keepBoth', ...extra }
  );
  const usedBy = conflict.kind === 'definition' ? conflict.incomingNameUsedBy : conflict.existing.map((entry) => entry.code);
  return (
    <li className="code-table-conflict">
      <p className="code-table-conflict__title">
        {conflict.kind === 'definition'
          ? t('codeTableConflictDefinition', { team: teamName, code: conflict.code })
          : t('codeTableConflictDuplicateName', { team: teamName, name: conflict.name, code: conflict.incoming.code })}
      </p>
      <p className="code-table-conflict__source">{t('codeTableConflictFrom', { matches: source })}</p>
      <p className="code-table-conflict__summary">{differenceSummary(conflict, t)}</p>
      <div className="code-table-conflict__choices">
        <button type="button" className="code-table-conflict__choice" onClick={() => void decide({ conflictId: conflict.id, action: 'keepCurrent' })}>
          <small>{t(conflict.kind === 'definition' ? 'codeTableKeepTeam' : 'codeTableLeaveOutNew')}</small>
          <ConflictCard entry={current} other={incoming} differences={differences} />
        </button>
        <button
          type="button"
          className="code-table-conflict__choice"
          onClick={() => {
            if (incomingNameTaken(conflict)) setStep({ conflictId: conflict.id, mode: 'choose', value: '' });
            else void decide(takeIncoming());
          }}
        >
          <small>{t(conflict.kind === 'definition' ? 'codeTableTakeFile' : 'codeTableAddNew')}</small>
          <ConflictCard entry={incoming} other={current} differences={differences} />
        </button>
        {mergeName ? (
          <button
            type="button"
            className="code-table-conflict__choice"
            onClick={() => {
              const decision = mergeDecision(conflict);
              if (decision) void decide(decision);
              else setStep({ conflictId: conflict.id, mode: 'choose', value: '', merge: true });
            }}
          >
            <small>{t('codeTableMergeChoice')}</small>
            <span>{t('codeTableMergeName', { name: mergeName })}</span>
          </button>
        ) : null}
      </div>
      {step ? (
        <div className="code-table-conflict__step" role="group" aria-label={t('codeTableNameUsedTitle')}>
          <p>{t('codeTableNameUsed', { name: incoming.description ?? '', codes: usedBy.join(', ') })}</p>
          <div className="code-table-conflict__actions">
            <button type="button" className="btn-secondary btn-small" onClick={() => void decide(takeIncoming({ allowDuplicateName: true }))}>
              {t('codeTableKeepBothNames')}
            </button>
            <button type="button" className="btn-secondary btn-small" onClick={() => setStep({ ...step, mode: 'rename', value: incoming.description ?? '' })}>
              {t('codeTableRename')}
            </button>
            <button type="button" className="btn-secondary btn-small" onClick={() => setStep({ ...step, mode: 'move', value: '' })}>
              {t('codeTableMove')}
            </button>
            <button type="button" className="btn-secondary btn-small" onClick={() => { setStep(null); setErrors([]); }}>
              {t('cancel')}
            </button>
          </div>
          {step.mode !== 'choose' ? (
            <form
              className="code-table-conflict__form"
              onSubmit={(event) => {
                event.preventDefault();
                if (step.mode === 'rename') void decide(takeIncoming({ editIncoming: { description: step.value } }));
                else void decide({ conflictId: conflict.id, action: 'keepBoth', editIncoming: { code: step.value.trim().toUpperCase() }, allowDuplicateName: true });
              }}
            >
              <label>
                <span>{t(step.mode === 'rename' ? 'codeTableNewName' : 'codeTableNewCode')}</span>
                <input
                  className="form-input"
                  value={step.value}
                  maxLength={step.mode === 'move' ? 2 : 60}
                  onChange={(event) => setStep({ ...step, value: event.target.value })}
                />
              </label>
              <button type="submit" className="btn-primary btn-small">{t('codeTableApply')}</button>
            </form>
          ) : null}
        </div>
      ) : null}
      {errors.length > 0 ? (
        <p className="code-table-conflict__error" role="alert">
          {errors.map((error) => t(`codeTableError_${error.reason}` as TranslationKey)).join(' ')}
        </p>
      ) : null}
    </li>
  );
}

const GROUP_TITLE: Record<ConflictGroupKind, TranslationKey> = {
  nameOnly: 'codeTableGroupNameOnly',
  meaning: 'codeTableGroupMeaning',
  usedName: 'codeTableGroupUsedName',
};

const BULK_BUTTON: Record<BulkMode, TranslationKey> = {
  keepTeam: 'codeTableBulkKeepTeam',
  takeFile: 'codeTableBulkTakeFile',
  merge: 'codeTableBulkMerge',
};

function useSavedLists(): SavedCodeTableList[] {
  const [lists, setLists] = useState<SavedCodeTableList[]>([]);
  useEffect(() => {
    let active = true;
    const load = () => {
      void loadSavedCodeTableLists()
        .then((items) => { if (active) setLists(items); })
        .catch((error) => { console.warn('Could not read the saved code lists', error); });
    };
    load();
    const stop = subscribeDataChanges(load);
    return () => {
      active = false;
      stop();
    };
  }, []);
  return lists;
}

const BUILTIN_PREFIX = 'builtin:';
const TEAM_VALUE = 'team';

/**
 * Settings > Code tables: the list in use (the default one, the list of the
 * chosen team, or a saved list) shown at once and editable in place, then the
 * conflicts waiting for a decision. A built-in list is never changed: the first
 * change saves a new list. Nothing changes without a click of the user.
 */
export function CodeTableSettings() {
  const { t } = useTranslation();
  const teams = useArchivedTeams();
  const matches = useAllMatches();
  const savedLists = useSavedLists();
  const [teamId, setTeamId] = useState('');
  const [viewId, setViewId] = useState(`${BUILTIN_PREFIX}${DEFAULT_BUILTIN_CODE_TABLE_ID}`);
  const [notice, setNotice] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [settledVersion, setSettledVersion] = useState(0);
  const [undo, setUndo] = useState<BulkUndo | null>(null);
  const [bulkNote, setBulkNote] = useState('');
  const sortedTeams = useMemo(() => [...(teams ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [teams]);
  const team = sortedTeams.find((item) => item.id === teamId) ?? null;
  const own = team ? readTeamCodeTable(team.codeTable) : null;
  const pending = useMemo(
    // settledVersion: read the settled list again after each decision.
    () => (teams && matches && settledVersion >= 0 ? listPendingCodeTableConflicts(matches, teams, readSettledConflicts()) : []),
    [teams, matches, settledVersion],
  );
  const groups = useMemo(() => groupConflicts(pending), [pending]);
  const plans = useMemo(() => ({
    keepTeam: planBulkAction(pending, 'keepTeam'),
    takeFile: planBulkAction(pending, 'takeFile'),
    merge: planBulkAction(pending, 'merge'),
  }), [pending]);
  const teamName = useCallback((id: string) => teams?.find((item) => item.id === id)?.name ?? id, [teams]);
  const defaultTable = getBuiltinCodeTable();

  // What is shown: the team's list (its own, or the default), or the list picked at the top.
  const savedList = !team ? savedLists.find((list) => list.id === viewId) ?? null : null;
  const viewedBuiltin = !team && !savedList
    ? getBuiltinCodeTable(viewId.startsWith(BUILTIN_PREFIX) ? viewId.slice(BUILTIN_PREFIX.length) : undefined)
    : null;
  const shownTable: TeamCodeTable | null = team ? own : savedList?.table ?? null;
  const builtinShown = shownTable ? null : (viewedBuiltin ?? defaultTable);
  const tables: DataVolleyCodeTables = shownTable ?? builtinShown!.tables;
  const shownName = shownTable ? tableName(shownTable, t) : builtinShown!.name;
  const isDefaultShown = builtinShown?.id === DEFAULT_BUILTIN_CODE_TABLE_ID;
  const base: TeamCodeTableBase = shownTable ? teamCodeTableBase(shownTable.source) : { kind: 'builtin', builtinId: builtinShown!.id };
  const findMatchTables = (id: string) => matches?.find((match) => match.metadata.id === id)?.dataVolleyCodeTables;
  const baseTables = baseCodeTables(base, findMatchTables);
  const baseName = baseText(base, t);
  const selectValue = team ? (own ? TEAM_VALUE : `${BUILTIN_PREFIX}${DEFAULT_BUILTIN_CODE_TABLE_ID}`) : (savedList?.id ?? `${BUILTIN_PREFIX}${builtinShown!.id}`);

  const onDecide = async (item: TeamCodeTableConflicts, decision: CodeTableDecision) => {
    const result = decideCodeTableConflict(item, decision);
    if (!result.ok) return result.errors;
    await teamRepository.update(item.teamId, { codeTable: result.table });
    rememberSettledConflict(result.settledKey);
    // A single decision after a bulk action: undoing the bulk action would undo it too.
    setUndo(null);
    setBulkNote('');
    setSettledVersion((value) => value + 1);
    return null;
  };

  const runBulk = async (mode: BulkMode) => {
    const plan = planBulkAction(pending, mode);
    if (plan.applied === 0) return;
    if (!(await confirmAction(t('codeTableBulkConfirm', { action: t(BULK_BUTTON[mode]), count: plan.applied, pending: plan.pending.length })))) return;
    const before = makeBulkUndo(mode, plan, (id) => teams?.find((item) => item.id === id)?.codeTable);
    for (const update of plan.updates) await teamRepository.update(update.teamId, { codeTable: update.table });
    rememberSettledConflicts(before.settledKeys);
    setUndo(before);
    setBulkNote(t('codeTableBulkDone', { count: plan.applied, pending: plan.pending.length }));
    setSettledVersion((value) => value + 1);
  };

  const undoBulk = async () => {
    if (!undo) return;
    for (const entry of undo.tables) {
      await teamRepository.update(entry.teamId, { codeTable: (readTeamCodeTable(entry.previous) ? entry.previous as TeamCodeTable : null) });
    }
    writeSettledConflicts(withoutSettled(readSettledConflicts(), undo.settledKeys));
    setUndo(null);
    setBulkNote(t('codeTableBulkUndone'));
    setSettledVersion((value) => value + 1);
  };

  /** The list picker at the top: for a team it gives the team that list (after a confirmation); otherwise it only shows it. */
  const pickList = async (value: string) => {
    setNotice('');
    setRenaming(null);
    if (!team) {
      setViewId(value);
      return;
    }
    if (value === selectValue) return;
    const list = savedLists.find((item) => item.id === value);
    const name = list ? tableName(list.table, t) : getBuiltinCodeTable(value.slice(BUILTIN_PREFIX.length)).name;
    if (!(await confirmAction(t('codeTableReplaceConfirm', { team: team.name, name })))) return;
    const next = list
      ? copyCodeTable(list.table, new Date(), own)
      : createTeamCodeTableFromBuiltin(getBuiltinCodeTable(value.slice(BUILTIN_PREFIX.length)).id, new Date(), own);
    await teamRepository.update(team.id, { codeTable: next });
  };

  /** Saves a change: on the shown list, or as a new list when a built-in one is shown. */
  const saveEdit = async (changed: DataVolleyCodeTables) => {
    if (shownTable) {
      const next = withEditedCodeTableEntries(shownTable, changed);
      if (team) await teamRepository.update(team.id, { codeTable: next });
      else if (savedList) await saveCodeTableList({ id: savedList.id, table: next });
      return;
    }
    const from = builtinShown!;
    const copy = customiseBuiltinCodeTable(from.id);
    const next = withEditedCodeTableEntries({ ...copy, name: t('codeTableModifiedName', { name: from.name }) }, changed);
    if (team) {
      await teamRepository.update(team.id, { codeTable: next });
      setNotice(t('codeTableNewListTeamNotice', { name: next.name ?? '', team: team.name, base: from.name }));
    } else {
      const id = newCodeTableListId();
      await saveCodeTableList({ id, table: next });
      setViewId(id);
      setNotice(t('codeTableNewListNotice', { name: next.name ?? '', base: from.name }));
    }
  };

  const restoreAll = async () => {
    if (!shownTable || !baseTables) return;
    if (!(await confirmAction(t('codeTableEditRestoreAllConfirm', { name: baseName })))) return;
    await saveEdit(baseTables);
  };

  const rename = async (name: string) => {
    if (!shownTable || !name.trim()) return;
    const next = renameCodeTable(shownTable, name);
    if (team) await teamRepository.update(team.id, { codeTable: next });
    else if (savedList) await saveCodeTableList({ id: savedList.id, table: next });
    setRenaming(null);
  };

  const removeList = async () => {
    if (!savedList) return;
    if (!(await confirmAction(t('codeTableDeleteListConfirm', { name: tableName(savedList.table, t) })))) return;
    await deleteCodeTableList(savedList.id);
    setViewId(`${BUILTIN_PREFIX}${DEFAULT_BUILTIN_CODE_TABLE_ID}`);
  };

  const matchLabels = (ids: readonly string[]) => ids.map((id) => {
    const match = matches?.find((item) => item.metadata.id === id);
    if (!match) return id;
    return [`${match.homeTeam?.name ?? ''} - ${match.awayTeam?.name ?? ''}`, formatDisplayDate(match.metadata.playedAt)].filter(Boolean).join(' ');
  }).join(', ');

  const conflictCount = pending.reduce((sum, item) => sum + item.conflicts.length, 0);
  // The name of a saved list usually says where it comes from ("... (modified)"): the origin is added only when the name does not.
  const listOption = (list: SavedCodeTableList) => {
    const name = tableName(list.table, t);
    const base = baseText(teamCodeTableBase(list.table.source), t);
    return name.toLowerCase().includes(base.toLowerCase()) ? name : `${name} (${t('codeTableBasedOn', { base })})`;
  };

  return (
    <div className="code-table-settings">
      <section className="settings-page__section" id="settings-code-tables">
        <h2 className="visually-hidden">{t('codeTableSettingsTitle')}</h2>
        <div className="code-table-team-box">
          <label className="code-table-team-box__field">
            <span className="code-table-team-box__label">{t('codeTableTeam')}</span>
            <select
              className="form-select"
              value={teamId}
              onChange={(event) => { setTeamId(event.target.value); setNotice(''); setRenaming(null); }}
            >
              <option value="">{t('codeTableNoTeam')}</option>
              {sortedTeams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <p className="code-table-team-box__current">
            {team ? t('codeTableTeamUses', { team: team.name, name: shownName }) : t('codeTableNoTeamShows', { name: shownName })}
          </p>
        </div>
        <div className="code-table-list-bar">
          <label className="code-table-settings__field">
            <span>{t(team ? 'codeTableListForTeam' : 'codeTableListShown')}</span>
            <select className="form-select" value={selectValue} onChange={(event) => void pickList(event.target.value)}>
              {team && own ? <option value={TEAM_VALUE}>{tableName(own, t)} ({t('codeTableTeamOwnList')})</option> : null}
              {BUILTIN_CODE_TABLES.map((table) => (
                <option key={table.id} value={`${BUILTIN_PREFIX}${table.id}`}>
                  {table.name}{table.id === DEFAULT_BUILTIN_CODE_TABLE_ID ? ` (${t('codeTableDefaultBadge')})` : ''}
                </option>
              ))}
              {savedLists.map((list) => <option key={list.id} value={list.id}>{listOption(list)}</option>)}
            </select>
          </label>
          {shownTable ? (
            renaming !== null ? (
              <form className="code-table-conflict__form" onSubmit={(event) => { event.preventDefault(); void rename(renaming); }}>
                <label>
                  <span>{t('codeTableListName')}</span>
                  <input className="form-input" value={renaming} maxLength={80} onChange={(event) => setRenaming(event.target.value)} autoFocus />
                </label>
                <button type="submit" className="btn-primary btn-small">{t('codeTableApply')}</button>
                <button type="button" className="btn-secondary btn-small" onClick={() => setRenaming(null)}>{t('cancel')}</button>
              </form>
            ) : (
              <div className="code-table-conflict__actions">
                <button type="button" className="btn-secondary btn-small" onClick={() => setRenaming(tableName(shownTable, t))}>{t('codeTableRenameList')}</button>
                {baseTables ? (
                  <button type="button" className="btn-secondary btn-small" onClick={() => void restoreAll()}>{t('codeTableEditRestoreAll', { name: baseName })}</button>
                ) : null}
                {savedList ? <button type="button" className="btn-secondary btn-small" onClick={() => void removeList()}>{t('codeTableDeleteList')}</button> : null}
              </div>
            )
          ) : null}
        </div>
        <p className="code-table-list-about">
          {builtinShown
            ? <>{t(BUILTIN_ABOUT[builtinShown.id])}{isDefaultShown ? ` ${t('codeTableDefaultUsedWhen')}` : ''} {t('codeTableBuiltinEditHint')}</>
            : t('codeTableBasedOn', { base: shownTable && shownTable.source.kind !== 'custom' ? baseText(shownTable.source, t) : baseName })}
        </p>
        {notice ? <p className="code-table-list-notice" role="status">{notice}</p> : null}
        <p className="code-table-editor__hint">{t('codeTableEditHint')}</p>
        <CodeListEditor tables={tables} base={shownTable ? baseTables : null} baseName={baseName} onSave={saveEdit} />
        <CompareTables tables={tables} teamName={shownName} />
      </section>
      <section className="settings-page__section" id="settings-code-table-conflicts">
        <h2 className="settings-page__section-title">{t('codeTableConflictsTitle')} ({conflictCount})</h2>
        <p className="settings-page__text">{t('codeTableConflictsDescription')}</p>
        {!matches || !teams ? <p className="settings-page__text">{t('loading')}</p> : null}
        {matches && teams && conflictCount === 0 ? <p className="settings-page__text">{t('codeTableNoConflicts')}</p> : null}
        {conflictCount > 0 || undo ? (
          <div className="code-table-bulk" role="group" aria-label={t('codeTableBulkTitle')}>
            {conflictCount > 0 ? (['keepTeam', 'takeFile', 'merge'] as const).map((mode) => (
              <button key={mode} type="button" className="btn-secondary btn-small" disabled={plans[mode].applied === 0} onClick={() => void runBulk(mode)}>
                {t(BULK_BUTTON[mode])} ({plans[mode].applied})
              </button>
            )) : null}
            {undo ? (
              <button type="button" className="btn-secondary btn-small" onClick={() => void undoBulk()}>
                {t('codeTableBulkUndo', { action: t(BULK_BUTTON[undo.mode]) })}
              </button>
            ) : null}
          </div>
        ) : null}
        {bulkNote ? <p className="settings-page__text" role="status">{bulkNote}</p> : null}
        {groups.map((group) => (
          <div key={group.kind} className="code-table-conflict-group">
            <h3 className="code-table-conflict-group__title">{t(GROUP_TITLE[group.kind])} ({group.conflicts.length})</h3>
            <ul className="code-table-conflicts">
              {group.conflicts.map(({ item, conflict }) => (
                <ConflictRow
                  key={`${item.teamId}-${item.matchIds[0]}-${conflict.id}`}
                  item={item}
                  conflict={conflict}
                  teamName={teamName(item.teamId)}
                  source={matchLabels(item.matchIds)}
                  onDecide={onDecide}
                />
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}
