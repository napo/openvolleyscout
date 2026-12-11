// SPDX-License-Identifier: AGPL-3.0-or-later
import { isTauri } from '@tauri-apps/api/core';
import { useCallback, useEffect, useState } from 'react';
import { pickRecompressFormat } from './clip-recompress';
import { readSystemFfmpegStatus, type SystemFfmpegStatus } from './system-ffmpeg';

export interface ClipRecodeSupport {
  /** Null while it is being checked. */
  recode: boolean | null;
  /** The lines can be written onto the picture. */
  burn: boolean | null;
  /** WebM instead of MP4 (a browser without an H.264 encoder). */
  webm: boolean;
  /** The desktop app, where the ffmpeg of the computer may help: what it can do. */
  system: SystemFfmpegStatus | null;
  checking: boolean;
  check: () => Promise<void>;
}

/**
 * Whether this device can make the video again (a smaller size, or the lines on the picture): with the
 * encoder of the web view, else with the ffmpeg of the computer in the desktop app.
 */
export function useClipRecodeSupport(): ClipRecodeSupport {
  const [state, setState] = useState<Omit<ClipRecodeSupport, 'check' | 'checking'>>({ recode: null, burn: null, webm: false, system: null });
  const [checking, setChecking] = useState(false);
  const check = useCallback(async () => {
    setChecking(true);
    const format = await pickRecompressFormat();
    if (format) {
      setState({ recode: true, burn: true, webm: format.kind === 'webm', system: null });
    } else if (isTauri() && !/android|iphone|ipad/i.test(navigator.userAgent)) {
      const system = await readSystemFfmpegStatus();
      setState({ recode: system.canEncode, burn: system.canEncode && system.canBurn, webm: false, system });
    } else {
      setState({ recode: false, burn: false, webm: false, system: null });
    }
    setChecking(false);
  }, []);
  useEffect(() => { void check(); }, [check]);
  return { ...state, checking, check };
}
