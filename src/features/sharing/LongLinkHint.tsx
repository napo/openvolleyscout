// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from '@src/i18n';
import { SHORT_LINK_THRESHOLD } from './short-link';

/** Under a shared link too long for chat apps: how to get a short one. Nothing under a short link. */
export function LongLinkHint({ url }: { url: string }) {
  const { t } = useTranslation();
  if (url.length <= SHORT_LINK_THRESHOLD) return null;
  return <p className="shared-link__hint" role="note">{t('shareLongLinkHint', { data: t('loadData'), tab: t('loadDataTabBackup') })}</p>;
}
