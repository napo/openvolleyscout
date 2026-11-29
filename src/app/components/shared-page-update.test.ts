// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';
import { SHARED_PLAYLIST_ROUTE } from '@src/features/analysis/video/youtube-share-link';
import { SHARED_REPORT_ROUTE } from '@src/features/opponent-reports/model/report-share-link';
import { SHARED_STATS_ROUTE } from '@src/features/analytics/export/stats-share-link';
import { answerSharedPages, isSharedPageHash, isTheAppOpenElsewhere } from './shared-page-update';

/** Two ends of one channel, as two tabs of a browser see it: a message never comes back to its sender. */
function twoTabs() {
  const make = () => {
    const listeners = new Set<(event: Event) => void>();
    const tab = {
      other: null as null | { deliver: (data: unknown) => void },
      deliver: (data: unknown) => [...listeners].forEach((listener) => listener({ data } as MessageEvent)),
      postMessage: (data: unknown) => { queueMicrotask(() => tab.other?.deliver(data)); },
      addEventListener: (_type: string, listener: (event: Event) => void) => { listeners.add(listener); },
      removeEventListener: (_type: string, listener: (event: Event) => void) => { listeners.delete(listener); },
    };
    return tab;
  };
  const first = make(), second = make();
  first.other = second; second.other = first;
  return [first, second] as const;
}

describe('pages opened from a shared link', () => {
  it('knows the shared pages by the address, with or without what follows', () => {
    for (const route of [SHARED_PLAYLIST_ROUTE, SHARED_REPORT_ROUTE, SHARED_STATS_ROUTE]) {
      expect(isSharedPageHash(`#${route}`)).toBe(true);
      expect(isSharedPageHash(`#${route}/1.abc-DEF_123`)).toBe(true);
    }
    expect(isSharedPageHash('#/s/gdrive/abc')).toBe(true);
    for (const hash of ['', '#/', '#/scouting', '#/analysis', '#/opponent-reports/12', '#/settings', '#/players', '#/stats-viewerx', '#/video-popout']) {
      expect(isSharedPageHash(hash)).toBe(false);
    }
  });

  it('hears a tab that is in the app itself', async () => {
    const [shared, app] = twoTabs();
    answerSharedPages(app as never, () => true);
    await expect(isTheAppOpenElsewhere(shared as never, 50)).resolves.toBe(true);
  });

  it('hears nothing from another shared page, or when no other tab is open', async () => {
    const [shared, other] = twoTabs();
    answerSharedPages(other as never, () => false);
    await expect(isTheAppOpenElsewhere(shared as never, 30)).resolves.toBe(false);
    await expect(isTheAppOpenElsewhere(null)).resolves.toBe(false);
  });

  it('stops listening once it has its answer', async () => {
    const [shared, app] = twoTabs();
    const remove = vi.spyOn(shared, 'removeEventListener');
    answerSharedPages(app as never, () => true);
    await isTheAppOpenElsewhere(shared as never, 50);
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
