// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Whether the person is working with the app right now (a tap, a click or a key press a moment ago).
 * The automatic detection that runs while scouting stops while this is true, so it never competes
 * with the entering of codes and starts again in the pauses.
 */
const QUIET_AFTER_MS = 3000;
let lastInputAt = 0;
let installed = false;

function install(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const mark = () => { lastInputAt = Date.now(); };
  for (const name of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(name, mark, { capture: true, passive: true });
}

export function isUserBusy(now = Date.now(), quietAfterMs = QUIET_AFTER_MS): boolean {
  install();
  return now - lastInputAt < quietAfterMs;
}
