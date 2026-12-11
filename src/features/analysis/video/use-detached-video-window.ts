// SPDX-License-Identifier: AGPL-3.0-or-later
import { isTauri } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';

/** The window starts empty: give it the app's styles. */
function copyStyleSheets(target: Document) {
  document.querySelectorAll('style, link[rel="stylesheet"]').forEach((node) => {
    target.head.appendChild(node.cloneNode(true));
  });
}

export interface DetachedVideoWindow {
  /** The window holding the video, or null while the video is in the page. */
  win: Window | null;
  /** A browser window can be opened (not in the desktop app, which has its own). */
  supported: boolean;
  /** Opens the window. Call it straight from a click, or the browser blocks it as a popup. */
  open: () => void;
  close: () => void;
}

/**
 * The video of the analysis in a window of its own, to put it on another screen. The player stays
 * part of this page (drawn into that window), so the actions, the filters and the keys keep driving it.
 * `onBeforeMove` runs just before the video changes place: the player starts again there, and
 * the caller keeps the position to go back to it.
 */
export function useDetachedVideoWindow(options: {
  title: string;
  onBeforeMove: () => void;
  onBlocked: () => void;
}): DetachedVideoWindow {
  const [win, setWin] = useState<Window | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const winRef = useRef<Window | null>(null);
  winRef.current = win;

  const open = useCallback(() => {
    if (winRef.current) return;
    const opened = window.open('', 'ovs-analysis-video', 'popup=yes,width=860,height=560');
    if (!opened) {
      optionsRef.current.onBlocked();
      return;
    }
    copyStyleSheets(opened.document);
    opened.document.title = optionsRef.current.title;
    opened.document.body.className = 'video-analysis-pip-body';
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      window.clearInterval(watch);
      optionsRef.current.onBeforeMove();
      setWin(null);
    };
    // A closed window is seen by looking at it (some browsers send no event for a popup).
    const watch = window.setInterval(() => { if (opened.closed) finish(); }, 500);
    opened.addEventListener('pagehide', finish, { once: true });
    optionsRef.current.onBeforeMove();
    setWin(opened);
  }, []);

  const close = useCallback(() => { winRef.current?.close(); }, []);

  useEffect(() => {
    const closeWithPage = () => winRef.current?.close();
    window.addEventListener('pagehide', closeWithPage);
    return () => {
      window.removeEventListener('pagehide', closeWithPage);
      winRef.current?.close();
    };
  }, []);

  return { win, supported: typeof window !== 'undefined' && !isTauri(), open, close };
}
