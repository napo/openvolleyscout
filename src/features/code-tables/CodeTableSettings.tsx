// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  BUILTIN_CODE_TABLES,
  createTeamCodeTableFromBuiltin,
  getBuiltinCodeTable,
  listCodeTableEntries,
  readTeamCodeTable,
  resolveTeamCodeTables,
  type BuiltinCodeTableId,
  type CodeTableConflict,
  type CodeTableDecision,
  type CodeTableDecisionError,
  type CodeTableEntry,
  type CodeTableSection,
} from '@src/domain/code-tables';
import type { MatchProject } from '@src/domain/match/types';
import type { ArchivedTeam } from '@src/domain/team/types';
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
  type TeamCodeTableConflicts,
} from './code-table-conflict-list';
import './code-tables.css';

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

const SECTION_TITLE: Record<CodeTableSection, TranslationKey> = {
  setterCalls: 'codeTableSetterCalls',
  attackCombinations: 'codeTableCombinations',
};

function EntriesTable({ section, entries }: { section: CodeTableSection; entries: CodeTableEntry[] }) {
  const { t } = useTranslation();
  const combination = section === 'attackCombinations';
  return (
    <div className="code-table-settings__table-wrap">
      <table className="code-table-settings__table">
        <caption>{t(SECTION_TITLE[section])} ({entries.length})</caption>
        <thead>
          <tr>
            <th scope="col">{t('codeTableColumnCode')}</th>
            <th scope="col">{t('codeTableColumnDescription')}</th>
            {combination ? <th scope="col">{t('codeTableColumnZone')}</th> : null}
            {combination ? <th scope="col">{t('codeTableColumnBallType')}</th> : null}
            {combination ? <th scope="col">{t('codeTableColumnAttacker')}</th> : null}
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.code}>
              <th scope="row">{entry.code}</th>
              <td>{entry.description ?? ''}</td>
              {combination ? <td>{entry.startZone ?? ''}</td> : null}
              {combination ? <td>{entry.ballType ?? ''}</td> : null}
              {combination ? <td>{entry.targetAttacker ?? ''}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function sourceText(team: ArchivedTeam, t: ReturnType<typeof useTranslation>['t']): string {
  const own = readTeamCodeTable(team.codeTable);
  if (!own) return t('codeTableSourceNone', { name: getBuiltinCodeTable().name });
  if (own.source.kind === 'builtin') return t('codeTableSourceBuiltin', { name: getBuiltinCodeTable(own.source.builtinId).name });
  if (own.source.kind === 'dvw') return t('codeTableSourceFile');
  return t('codeTableSourceUnknown');
}

type Step = { conflictId: string; mode: 'choose' | 'rename' | 'move'; value: string };

function conflictSides(conflict: CodeTableConflict): { current: CodeTableEntry; incoming: CodeTableEntry } {
  return conflict.kind === 'definition'
    ? { current: conflict.current, incoming: conflict.incoming }
    : { current: conflict.existing[0], incoming: conflict.incoming };
}

/** Whether taking the incoming entry puts its name on a second code: then the user must say how. */
function incomingNameTaken(conflict: CodeTableConflict): boolean {
  return conflict.kind === 'duplicateName' || conflict.incomingNameUsedBy.length > 0;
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
      <div className="code-table-conflict__choices">
        <button type="button" className="code-table-conflict__choice" onClick={() => void decide({ conflictId: conflict.id, action: 'keepCurrent' })}>
          <small>{t(conflict.kind === 'definition' ? 'codeTableKeepTeam' : 'codeTableLeaveOutNew')}</small>
          <span>{describeCode(current.code, current, t)}</span>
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
          <span>{describeCode(incoming.code, incoming, t)}</span>
        </button>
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

/**
 * Settings > Code tables: the table of each team (setter calls and combinations), where it comes
 * from, a switch to a built-in table, and the conflicts waiting for a decision. Entries are changed
 * only through a conflict, never freely.
 */
export function CodeTableSettings() {
  const { t } = useTranslation();
  const teams = useArchivedTeams();
  const matches = useAllMatches();
  const [teamId, setTeamId] = useState('');
  const [builtinId, setBuiltinId] = useState<BuiltinCodeTableId>(BUILTIN_CODE_TABLES[0].id);
  const [settledVersion, setSettledVersion] = useState(0);
  const sortedTeams = useMemo(() => [...(teams ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [teams]);
  const team = sortedTeams.find((item) => item.id === teamId) ?? null;
  const resolved = team ? resolveTeamCodeTables(team) : null;
  const entries = resolved ? listCodeTableEntries(resolved.tables) : [];
  const pending = useMemo(
    // settledVersion: read the settled list again after each decision.
    () => (teams && matches && settledVersion >= 0 ? listPendingCodeTableConflicts(matches, teams, readSettledConflicts()) : []),
    [teams, matches, settledVersion],
  );
  const teamName = useCallback((id: string) => teams?.find((item) => item.id === id)?.name ?? id, [teams]);

  const onDecide = async (item: TeamCodeTableConflicts, decision: CodeTableDecision) => {
    const result = decideCodeTableConflict(item, decision);
    if (!result.ok) return result.errors;
    await teamRepository.update(item.teamId, { codeTable: result.table });
    rememberSettledConflict(result.settledKey);
    setSettledVersion((value) => value + 1);
    return null;
  };

  const switchToBuiltin = async () => {
    if (!team) return;
    const name = getBuiltinCodeTable(builtinId).name;
    if (!(await confirmAction(t('codeTableReplaceConfirm', { team: team.name, name })))) return;
    await teamRepository.update(team.id, { codeTable: createTeamCodeTableFromBuiltin(builtinId, new Date(), readTeamCodeTable(team.codeTable)) });
  };

  const matchLabels = (ids: readonly string[]) => ids.map((id) => {
    const match = matches?.find((item) => item.metadata.id === id);
    if (!match) return id;
    return [`${match.homeTeam?.name ?? ''} - ${match.awayTeam?.name ?? ''}`, formatDisplayDate(match.metadata.playedAt)].filter(Boolean).join(' ');
  }).join(', ');

  const conflictCount = pending.reduce((sum, item) => sum + item.conflicts.length, 0);

  return (
    <div className="code-table-settings">
      <section className="settings-page__section" id="settings-code-tables">
        <h2 className="settings-page__section-title">{t('codeTableSettingsTitle')}</h2>
        <p className="settings-page__text">{t('codeTableSettingsDescription')}</p>
        <label className="code-table-settings__field">
          <span>{t('codeTableTeam')}</span>
          <select className="form-select" value={teamId} onChange={(event) => setTeamId(event.target.value)}>
            <option value="">{t('codeTableChooseTeam')}</option>
            {sortedTeams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {team && resolved ? (
          <>
            <p className="settings-page__text"><strong>{t('codeTableSource')}</strong> {sourceText(team, t)}</p>
            <div className="code-table-settings__builtin">
              <label className="code-table-settings__field">
                <span>{t('codeTableUseBuiltin')}</span>
                <select className="form-select" value={builtinId} onChange={(event) => setBuiltinId(event.target.value as BuiltinCodeTableId)}>
                  {BUILTIN_CODE_TABLES.map((table) => <option key={table.id} value={table.id}>{table.name}</option>)}
                </select>
              </label>
              <button type="button" className="btn-secondary btn-small" onClick={() => void switchToBuiltin()}>{t('codeTableUseBuiltinButton')}</button>
            </div>
            <EntriesTable section="setterCalls" entries={entries.filter((entry) => entry.section === 'setterCalls')} />
            <EntriesTable section="attackCombinations" entries={entries.filter((entry) => entry.section === 'attackCombinations')} />
          </>
        ) : null}
      </section>
      <section className="settings-page__section" id="settings-code-table-conflicts">
        <h2 className="settings-page__section-title">{t('codeTableConflictsTitle')} ({conflictCount})</h2>
        <p className="settings-page__text">{t('codeTableConflictsDescription')}</p>
        {!matches || !teams ? <p className="settings-page__text">{t('loading')}</p> : null}
        {matches && teams && conflictCount === 0 ? <p className="settings-page__text">{t('codeTableNoConflicts')}</p> : null}
        <ul className="code-table-conflicts">
          {pending.flatMap((item) => item.conflicts.map((conflict) => (
            <ConflictRow
              key={`${item.teamId}-${item.matchIds[0]}-${conflict.id}`}
              item={item}
              conflict={conflict}
              teamName={teamName(item.teamId)}
              source={matchLabels(item.matchIds)}
              onDecide={onDecide}
            />
          )))}
        </ul>
      </section>
    </div>
  );
}
