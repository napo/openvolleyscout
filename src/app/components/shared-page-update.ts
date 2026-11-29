// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Pages opened from a shared link (video playlist, tactical report, statistics, short links)
 * are outside the app shell, so they never show the "new version" banner: without help a phone
 * that only opens such links would keep the version it first saved, bug fixes included. Nobody
 * is scouting on these pages, so they take a new version by themselves, unless another tab of
 * the same browser is in the app itself, where a reload could interrupt a rally.
 */

/** Routes of the pages opened from a shared link (see AppRouter). */
const SHARED_PAGE_ROUTES = ['/player', '/tactical-report', '/stats-viewer', '/s'];

/** True when the hash of the address (`#/player/...`) is one of the shared pages. */
export function isSharedPageHash(hash: string): boolean {
  const path = hash.replace(/^#/, '').split('?')[0];
  return SHARED_PAGE_ROUTES.some((route) => path === route || path.startsWith(`${route}/`));
}

const ASK = 'ovs:is-the-app-open';
const ANSWER = 'ovs:the-app-is-open';
export const APP_TABS_CHANNEL = 'ovs-app-tabs';

type TabChannel = Pick<BroadcastChannel, 'postMessage' | 'addEventListener' | 'removeEventListener'>;

/** In every tab: a tab that is in the app itself answers the question of a shared page. */
export function answerSharedPages(channel: TabChannel | null, isInTheApp: () => boolean): void {
  channel?.addEventListener('message', (event) => {
    if ((event as MessageEvent).data === ASK && isInTheApp()) channel.postMessage(ANSWER);
  });
}

/** From a shared page: is another tab of this browser in the app itself? Waits a moment for an answer. */
export function isTheAppOpenElsewhere(channel: TabChannel | null, waitMs = 400): Promise<boolean> {
  if (!channel) return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (answer: boolean) => {
      channel.removeEventListener('message', listen);
      window.clearTimeout(timer);
      resolve(answer);
    };
    const listen = (event: Event) => {
      if ((event as MessageEvent).data === ANSWER) finish(true);
    };
    const timer = window.setTimeout(() => finish(false), waitMs);
    channel.addEventListener('message', listen);
    channel.postMessage(ASK);
  });
}
