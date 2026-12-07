// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The report editor and the Matchup page each keep their own copy of a report and save it on
// their own. When the coach moves from one page to the other, the page that leaves hands over its
// last save while the page that arrives reads the report: the read must come after the save, or
// the arriving page works on an old copy and later writes it back over the newer one.
//
// This file keeps the order: a page tells here every save it starts, and waits here before it
// reads. Only promises are kept, no report and no storage.

const pendingSaves = new Map<string, Promise<void>>();

/** Tells that a save of the report `id` has started. `save` may fail: readers are released anyway. */
export function trackReportSave(id: string, save: Promise<unknown>): void {
  const settled = save.then(() => undefined, () => undefined);
  const previous = pendingSaves.get(id);
  const chain = previous ? previous.then(() => settled) : settled;
  pendingSaves.set(id, chain);
  void chain.then(() => {
    if (pendingSaves.get(id) === chain) pendingSaves.delete(id);
  });
}

/** Resolves when every save of the report `id` started so far, or while waiting, has ended. */
export async function whenReportSavesSettle(id: string): Promise<void> {
  for (;;) {
    const pending = pendingSaves.get(id);
    if (!pending) return;
    await pending;
    if (pendingSaves.get(id) === pending) pendingSaves.delete(id);
  }
}

/** True while a save of the report `id` is still running. */
export const hasPendingReportSave = (id: string): boolean => pendingSaves.has(id);
