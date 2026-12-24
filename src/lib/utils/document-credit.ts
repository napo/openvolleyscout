// SPDX-License-Identifier: AGPL-3.0-or-later
import { APP_METADATA } from '@src/lib/constants/app';
import type { TranslationKey } from '@src/i18n';

/** The line at the foot of every exported document, in the language of the app: tool, date, author, site and licence. */
export function documentCreditLine(
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
  now: Date = new Date(),
): string {
  return [
    t('tacticalCreatedFooter', { date: now.toLocaleDateString(), author: APP_METADATA.author.displayName }),
    APP_METADATA.urls.webApp,
    t('bookletFreeSoftware'),
    `GNU AGPL v3 or later (${APP_METADATA.license})`,
  ].join(' · ');
}
