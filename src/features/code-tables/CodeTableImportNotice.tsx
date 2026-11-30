// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from '@src/i18n';
import {
  clearCodeTableConflictReports,
  getCodeTableConflictReports,
  subscribeCodeTableConflictReports,
} from './apply-imported-code-tables';
import { CODE_TABLE_SETTINGS_PATH } from './CodeFilterGroup';

/** Non-blocking line after an import whose code tables conflict with a team's: the decision waits in Settings. */
export function CodeTableImportNotice() {
  const { t } = useTranslation();
  const teams = useSyncExternalStore(subscribeCodeTableConflictReports, getCodeTableConflictReports, getCodeTableConflictReports);
  if (teams.length === 0) return null;
  return (
    <div className="app-page-message code-table-import-notice" role="status">
      {t('codeTableImportConflictNotice', { teams: teams.map((team) => team.teamName).join(', ') })}{' '}
      <Link to={CODE_TABLE_SETTINGS_PATH}>{t('codeTableConflictsLink')}</Link>{' '}
      <button type="button" className="btn-secondary btn-small" onClick={clearCodeTableConflictReports}>{t('codeTableImportNoticeClose')}</button>
    </div>
  );
}
