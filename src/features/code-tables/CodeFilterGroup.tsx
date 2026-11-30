// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BaseCodeTable, FilterGroup } from '@src/components/filter-chips/FilterChips';
import { useTranslation } from '@src/i18n';
import { useStatsCapture } from '@src/features/analytics/export/stats-capture-context';
import { getCodeFilterSettings, subscribeCodeFilterSettings } from './code-filter-settings';
import { buildCodeFilterView, type CodeFilterSection, type CodeFilterView } from './code-filter-view';
import { useCodeTableOptions } from './code-table-scope';
import './code-tables.css';

export const CODE_FILTER_SETTINGS_PATH = '/settings?tab=analysis';
export const CODE_TABLE_SETTINGS_PATH = '/settings?tab=codeTables';

/** The Base or Combination filter view for the enclosing code table scope and the Settings option. */
export function useCodeFilterView(section: CodeFilterSection, dataCodes: readonly string[], selected: readonly string[]): CodeFilterView {
  const options = useCodeTableOptions();
  const settings = useSyncExternalStore(subscribeCodeFilterSettings, getCodeFilterSettings, getCodeFilterSettings);
  return useMemo(
    () => buildCodeFilterView(section, options, dataCodes, selected, settings.onlyCodesInData),
    [section, options, dataCodes, selected, settings.onlyCodesInData],
  );
}

/** The small lines under a code filter: codes hidden for lack of data, tables that disagree. */
export function CodeFilterNotices({ view }: { view: CodeFilterView }) {
  const { t } = useTranslation();
  const capturing = useStatsCapture();
  if (capturing || (view.hiddenCount === 0 && !view.disagreement)) return null;
  return (
    <>
      {view.hiddenCount > 0 ? (
        <p className="code-filter__notice">
          {t('codeFilterHiddenNotice', { count: view.hiddenCount })}{' '}
          <Link to={CODE_FILTER_SETTINGS_PATH}>{t('codeFilterHiddenSettingsLink')}</Link>
        </p>
      ) : null}
      {view.disagreement ? (
        <p className="code-filter__notice">
          {t('codeFilterDisagreementNotice')}{' '}
          <Link to={CODE_TABLE_SETTINGS_PATH}>{t('codeTableConflictsLink')}</Link>
        </p>
      ) : null}
    </>
  );
}

/**
 * A Base or Combination filter: the codes of the data (and, when the Settings ask for it, every
 * code of the team tables), named by the tables on hover. Nothing is drawn when there is no code
 * to offer and nothing chosen. With `title` it is a filter group of its own; with `label` a row
 * inside another group.
 */
export function CodeFilterGroup({ section, dataCodes, selected, onChange, allLabel, title, label, wide, before, after }: {
  section: CodeFilterSection;
  dataCodes: readonly string[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
  allLabel: string;
  title?: string;
  label?: string;
  wide?: boolean;
  before?: ReactNode;
  after?: ReactNode;
}) {
  const view = useCodeFilterView(section, dataCodes, selected);
  if (view.codes.length === 0) return null;
  const body = (
    <>
      {before}
      <BaseCodeTable allLabel={allLabel} label={label} codes={view.codes} definitions={view.definitions} selected={selected} onChange={onChange} />
      <CodeFilterNotices view={view} />
      {after}
    </>
  );
  if (title === undefined) return body;
  return <FilterGroup title={title} active={selected.length > 0} wide={wide}>{body}</FilterGroup>;
}
