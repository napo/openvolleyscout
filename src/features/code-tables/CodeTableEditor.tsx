// SPDX-License-Identifier: AGPL-3.0-or-later
import { Fragment, useState, type ReactNode } from 'react';
import { ATTACK_BALL_TYPES, type DataVolleyCodeTables } from '@src/domain/match/code-tables';
import {
  SERVED_ATTACKERS,
  addCodeTableEntry,
  deleteCodeTableEntry,
  editCodeTableEntry,
  findDuplicateNames,
  listCodeTableEntries,
  restoreCodeTableEntry,
  sameCodeDefinition,
  type CodeTableEditError,
  type CodeTableEditResult,
  type CodeTableEntry,
  type CodeTableEntryEdit,
  type CodeTableSection,
} from '@src/domain/code-tables';
import { useTranslation, type TranslationKey } from '@src/i18n';
import { confirmAction } from '@src/components/confirm-dialog';

type Translate = ReturnType<typeof useTranslation>['t'];

const SECTION_TITLE: Record<CodeTableSection, TranslationKey> = {
  setterCalls: 'codeTableSetterCalls',
  attackCombinations: 'codeTableCombinations',
};

interface Draft {
  code: string;
  description: string;
  startZone: string;
  ballType: string;
  targetAttacker: string;
}

const draftOf = (entry?: CodeTableEntry): Draft => ({
  code: entry?.code ?? '',
  description: entry?.description ?? '',
  startZone: entry?.startZone !== undefined ? String(entry.startZone) : '',
  ballType: entry?.ballType ?? '',
  targetAttacker: entry?.targetAttacker ?? '',
});

/** The edit a filled form asks for: only the fields that changed (all of them for a new entry). */
export function editFromDraft(section: CodeTableSection, draft: Draft, entry?: CodeTableEntry): CodeTableEntryEdit {
  const edit: CodeTableEntryEdit = {};
  const code = draft.code.trim().toUpperCase();
  if (!entry || code !== entry.code) edit.code = code;
  if (!entry || draft.description.trim() !== (entry.description ?? '')) edit.description = draft.description;
  if (section === 'attackCombinations') {
    const zone = draft.startZone ? Number(draft.startZone) : null;
    if (!entry || zone !== (entry.startZone ?? null)) edit.startZone = zone;
    const ballType = draft.ballType || null;
    if (!entry || ballType !== (entry.ballType ?? null)) edit.ballType = ballType;
    const attacker = draft.targetAttacker || null;
    if (!entry || attacker !== (entry.targetAttacker ?? null)) edit.targetAttacker = attacker;
  }
  return edit;
}

const errorText = (errors: CodeTableEditError[], t: Translate) => (
  [...new Set(errors.map((error) => (
    error.field === 'startZone' || error.field === 'ballType' || error.field === 'targetAttacker'
      ? t(`codeTableEditError_${error.field}` as TranslationKey)
      : t(`codeTableError_${error.reason}` as TranslationKey)
  )))].join(' ')
);

function EntryForm({ section, entry, onSubmit, onCancel, submitLabel, extra }: {
  section: CodeTableSection;
  entry?: CodeTableEntry;
  onSubmit: (draft: Draft) => Promise<CodeTableEditError[] | null>;
  onCancel: () => void;
  submitLabel: string;
  /** More buttons (delete, restore) beside save and cancel. */
  extra?: ReactNode;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft>(draftOf(entry));
  const [errors, setErrors] = useState<CodeTableEditError[]>([]);
  const combination = section === 'attackCombinations';
  const set = (field: keyof Draft) => (event: { target: { value: string } }) => setDraft({ ...draft, [field]: event.target.value });
  return (
    <form
      className="code-table-editor__form"
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit(draft).then((refused) => setErrors(refused ?? []));
      }}
    >
      <label>
        <span>{t('codeTableColumnCode')}</span>
        <input className="form-input code-table-editor__code" value={draft.code} maxLength={2} onChange={set('code')} required autoFocus={!entry} />
      </label>
      <label className="code-table-editor__name">
        <span>{t('codeTableColumnDescription')}</span>
        <input className="form-input" value={draft.description} maxLength={60} onChange={set('description')} required autoFocus={Boolean(entry)} />
      </label>
      {combination ? (
        <>
          <label>
            <span>{t('codeTableColumnZone')}</span>
            <select className="form-select" value={draft.startZone} onChange={set('startZone')}>
              <option value="">-</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((zone) => <option key={zone} value={zone}>{zone}</option>)}
            </select>
          </label>
          <label>
            <span>{t('codeTableColumnBallType')}</span>
            <select className="form-select" value={draft.ballType} onChange={set('ballType')}>
              <option value="">-</option>
              {ATTACK_BALL_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
          </label>
          <label>
            <span>{t('codeTableColumnAttacker')}</span>
            <select className="form-select" value={draft.targetAttacker} onChange={set('targetAttacker')}>
              <option value="">-</option>
              {SERVED_ATTACKERS.filter((letter) => letter !== '-').map((letter) => <option key={letter} value={letter}>{letter}</option>)}
              <option value="-">{t('codeTableAttackerNone')}</option>
            </select>
          </label>
        </>
      ) : null}
      <div className="code-table-conflict__actions">
        <button type="submit" className="btn-primary btn-small">{submitLabel}</button>
        <button type="button" className="btn-secondary btn-small" onClick={onCancel}>{t('cancel')}</button>
        {extra}
      </div>
      {errors.length > 0 ? <p className="code-table-conflict__error" role="alert">{errorText(errors, t)}</p> : null}
    </form>
  );
}

/** Double tap on touch screens: two taps on the same row within this time open it. */
const DOUBLE_TAP_MS = 350;

/**
 * One list (setter calls or attack combinations) as a table. A double click,
 * a double tap, Enter on the focused row or its Edit button opens the row for
 * editing, below it. Without `onSave` the list is only shown.
 */
function SectionTable({ section, tables, base, baseName, onSave }: {
  section: CodeTableSection;
  tables: DataVolleyCodeTables;
  base: DataVolleyCodeTables | null;
  baseName: string;
  onSave: (tables: DataVolleyCodeTables) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  const [lastTap, setLastTap] = useState<{ code: string; time: number } | null>(null);
  const combination = section === 'attackCombinations';
  const entries = listCodeTableEntries(tables).filter((entry) => entry.section === section);
  const baseEntries = base ? listCodeTableEntries(base).filter((entry) => entry.section === section) : [];
  const duplicates = findDuplicateNames(tables).filter((group) => group.section === section);
  const columns = combination ? 6 : 3;

  const saveResult = async (result: CodeTableEditResult): Promise<CodeTableEditError[] | null> => {
    if (!result.ok) return result.errors;
    const group = result.duplicateNames[0];
    if (group) {
      const others = group.codes.filter((code) => code !== result.entry.code).join(', ');
      if (!(await confirmAction(t('codeTableEditDuplicateConfirm', { name: group.name, codes: others })))) return [];
    }
    await onSave(result.tables);
    setOpen(null);
    return null;
  };

  const remove = async (entry: CodeTableEntry) => {
    if (!(await confirmAction(t('codeTableEditDeleteConfirm', { code: entry.code, name: entry.description ?? '' })))) return;
    const result = deleteCodeTableEntry(tables, section, entry.code);
    if (result.ok) {
      await onSave(result.tables);
      setOpen(null);
    }
  };

  const tap = (code: string) => {
    const now = Date.now();
    if (lastTap && lastTap.code === code && now - lastTap.time < DOUBLE_TAP_MS) {
      setOpen(code);
      setLastTap(null);
    } else {
      setLastTap({ code, time: now });
    }
  };

  const missing = baseEntries.filter((item) => !entries.some((entry) => entry.code === item.code));

  return (
    <div className="code-table-settings__table-wrap">
      <table className="code-table-settings__table code-table-list">
        <caption>{t(SECTION_TITLE[section])} ({entries.length})</caption>
        <thead>
          <tr>
            <th scope="col">{t('codeTableColumnCode')}</th>
            <th scope="col">{t('codeTableColumnDescription')}</th>
            {combination ? <th scope="col" title={t('codeTableColumnZone')}>{t('codeTableColumnZoneShort')}</th> : null}
            {combination ? <th scope="col" title={t('codeTableColumnBallType')}>{t('codeTableColumnBallTypeShort')}</th> : null}
            {combination ? <th scope="col" title={t('codeTableColumnAttacker')}>{t('codeTableColumnAttackerShort')}</th> : null}
            <th scope="col"><span className="visually-hidden">{t('codeTableEditEntry')}</span></th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => {
            const original = baseEntries.find((item) => item.code === entry.code);
            const changed = base ? !original || !sameCodeDefinition(original, entry) : false;
            const shared = duplicates.find((group) => group.codes.includes(entry.code));
            return (
              <Fragment key={entry.code}>
                <tr
                  className={`code-table-list__row${open === entry.code ? ' code-table-list__row--open' : ''}${changed ? ' code-table-list__row--changed' : ''}`}
                  tabIndex={0}
                  onDoubleClick={() => setOpen(entry.code)}
                  onTouchEnd={() => tap(entry.code)}
                  onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) setOpen(entry.code); }}
                  title={t('codeTableEditRowHint')}
                >
                  <th scope="row">{entry.code}</th>
                  <td>
                    {entry.description ?? ''}
                    {changed ? <span className="code-table-list__mark" title={t('codeTableEditChangedTitle', { name: baseName })}> *</span> : null}
                    {shared ? (
                      <span className="code-table-editor__warning"> {t('codeTableEditSameName', { codes: shared.codes.filter((code) => code !== entry.code).join(', ') })}</span>
                    ) : null}
                  </td>
                  {combination ? <td>{entry.startZone ?? ''}</td> : null}
                  {combination ? <td>{entry.ballType ?? ''}</td> : null}
                  {combination ? <td>{entry.targetAttacker ?? ''}</td> : null}
                  <td>
                    <button type="button" className="code-table-list__edit" onClick={() => setOpen(open === entry.code ? null : entry.code)}
                      aria-label={t('codeTableEditEntryLabel', { code: entry.code })} aria-expanded={open === entry.code}>
                      {t('codeTableEditEntry')}
                    </button>
                  </td>
                </tr>
                {open === entry.code ? (
                  <tr className="code-table-list__form-row">
                    <td colSpan={columns}>
                      <EntryForm
                        section={section}
                        entry={entry}
                        submitLabel={t('codeTableApply')}
                        onCancel={() => setOpen(null)}
                        onSubmit={(draft) => saveResult(editCodeTableEntry(tables, section, entry.code, editFromDraft(section, draft, entry)))}
                        extra={(
                          <>
                            {changed && original && base ? (
                              <button type="button" className="btn-secondary btn-small"
                                onClick={() => void saveResult(restoreCodeTableEntry(tables, base, section, entry.code))}>
                                {t('codeTableEditRestoreEntry', { name: baseName })}
                              </button>
                            ) : null}
                            <button type="button" className="btn-secondary btn-small" onClick={() => void remove(entry)}>
                              {t('codeTableEditDelete')}
                            </button>
                          </>
                        )}
                      />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
          {missing.map((item) => (
            <tr key={`missing:${item.code}`} className="code-table-list__row code-table-list__row--missing">
              <th scope="row">{item.code}</th>
              <td>{item.description ?? ''} <em>({t('codeTableEditDeleted', { name: baseName })})</em></td>
              {combination ? <td>{item.startZone ?? ''}</td> : null}
              {combination ? <td>{item.ballType ?? ''}</td> : null}
              {combination ? <td>{item.targetAttacker ?? ''}</td> : null}
              <td>
                <button type="button" className="code-table-list__edit"
                  onClick={() => void saveResult(restoreCodeTableEntry(tables, base!, section, item.code))}>
                  {t('codeTableEditRestoreShort')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {open === '+' ? (
        <EntryForm
          section={section}
          submitLabel={t('codeTableEditAdd')}
          onCancel={() => setOpen(null)}
          onSubmit={(draft) => saveResult(addCodeTableEntry(tables, section, editFromDraft(section, draft)))}
        />
      ) : (
        <button type="button" className="btn-secondary btn-small" onClick={() => setOpen('+')}>
          {t(section === 'setterCalls' ? 'codeTableEditAddSetterCall' : 'codeTableEditAddCombination')}
        </button>
      )}
    </div>
  );
}

/**
 * The list shown in Settings > Code tables, editable in place: double click
 * (double tap) a row to change it, add or delete entries, restore an entry or
 * the whole list from the list it started from. `onSave` decides where a
 * change goes (a built-in list is never changed: the caller saves a new list).
 */
export function CodeListEditor({ tables, base, baseName, onSave }: {
  tables: DataVolleyCodeTables;
  base: DataVolleyCodeTables | null;
  baseName: string;
  onSave: (tables: DataVolleyCodeTables) => Promise<void>;
}) {
  return (
    <div className="code-table-editor">
      <SectionTable section="setterCalls" tables={tables} base={base} baseName={baseName} onSave={onSave} />
      <SectionTable section="attackCombinations" tables={tables} base={base} baseName={baseName} onSave={onSave} />
    </div>
  );
}
