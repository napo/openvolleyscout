// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState, type RefObject } from 'react';
import type { VideoPlayerHandle } from './VideoPlayerView';

/**
 * The line of the action being watched, over the picture, bottom-left, while the video is inside the
 * time of that action (with its padding). Reads the player's own clock, so it follows every jump.
 */
export function ClipSubtitleOverlay({ playerRef, text, info, startSeconds, endSeconds }: {
  playerRef: RefObject<VideoPlayerHandle | null>;
  /** The action line, bottom-left; empty when not asked for. */
  text: string;
  /** The match line, top-right, smaller; empty when not asked for. */
  info?: string;
  startSeconds: number;
  endSeconds: number;
}) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const check = () => {
      const time = playerRef.current?.getCurrentTime();
      setVisible(time !== null && time !== undefined && time >= startSeconds && time <= endSeconds);
    };
    check();
    const timer = window.setInterval(check, 200);
    return () => window.clearInterval(timer);
  }, [playerRef, startSeconds, endSeconds]);
  if (!visible || (!text && !info)) return null;
  return (
    <>
      {text ? <div className="video-analysis__subtitle" aria-live="off">{text}</div> : null}
      {info ? <div className="video-analysis__subtitle video-analysis__subtitle--info" aria-live="off">{info}</div> : null}
    </>
  );
}
