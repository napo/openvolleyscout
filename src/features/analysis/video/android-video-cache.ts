// SPDX-License-Identifier: AGPL-3.0-or-later
import { appCacheVideoName } from './video-playback-errors';

/** Size of each piece read from the picked file and written to the copy. */
const COPY_CHUNK_BYTES = 4 * 1024 * 1024;

export interface CopyProgress {
  copied: number;
  /** Size of the picked file; null when the system does not tell it. */
  total: number | null;
}

/**
 * Android app only. A video picked in the system dialog is a content:// address: the player cannot
 * stream it and reading it whole into memory made the app crash with match-length videos. It is
 * copied once, piece by piece, into the app's own cache folder (`$APPCACHE/videos`, the only folder
 * the player may stream from besides the user's media folders) and played from there with range
 * requests like any local file. Only the copy of the last video opened is kept, to spare space;
 * the system may also clear the cache, the video is then copied again on next opening.
 *
 * Returns the absolute path of the copy.
 */
export async function ensureAppCacheVideoCopy(
  uri: string,
  onProgress: (progress: CopyProgress) => void,
  signal: AbortSignal,
): Promise<string> {
  const [{ appCacheDir, join }, fs] = await Promise.all([
    import('@tauri-apps/api/path'),
    import('@tauri-apps/plugin-fs'),
  ]);
  const directory = await join(await appCacheDir(), 'videos');
  const name = appCacheVideoName(uri);
  const target = await join(directory, name);
  const partial = `${target}.part`;

  const source = await fs.open(uri, { read: true });
  try {
    let total: number | null = null;
    try {
      const size = (await source.stat()).size;
      total = size > 0 ? size : null;
    } catch {
      total = null;
    }
    if (await fs.exists(target)) {
      const existing = await fs.stat(target);
      if (existing.size > 0 && (total === null || existing.size === total)) return target;
    }
    await fs.mkdir(directory, { recursive: true });
    for (const entry of await fs.readDir(directory)) {
      if (entry.name && entry.name !== name) {
        await fs.remove(await join(directory, entry.name)).catch(() => undefined);
      }
    }

    const output = await fs.open(partial, { write: true, create: true, truncate: true });
    let copied = 0;
    try {
      const buffer = new Uint8Array(COPY_CHUNK_BYTES);
      onProgress({ copied, total });
      for (;;) {
        if (signal.aborted) throw new DOMException('Copy cancelled', 'AbortError');
        const count = await source.read(buffer);
        if (!count) break;
        let written = 0;
        while (written < count) {
          written += await output.write(buffer.subarray(written, count));
        }
        copied += count;
        onProgress({ copied, total });
      }
    } catch (error) {
      await output.close().catch(() => undefined);
      await fs.remove(partial).catch(() => undefined);
      throw error;
    }
    await output.close();
    if (total !== null && copied !== total) {
      await fs.remove(partial).catch(() => undefined);
      throw new Error('incomplete copy');
    }
    await fs.rename(partial, target);
    return target;
  } finally {
    await source.close().catch(() => undefined);
  }
}
