// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState, type RefObject } from 'react';
import type { VideoPlayerHandle } from './VideoPlayerView';

/**
 * The line of the action being watched, over the picture, bottom-left, while the video is inside the
 * time of that action (with its padding). Reads the player's own clock, so it follows every jump.
 */
export function ClipSubtitleOverlay({ playerRef, text, info, startSeconds, endSeconds, inline, scale = 1 }: {
  playerRef: RefObject<VideoPlayerHandle | null>;
  /** The action line, bottom-left; empty when not asked for. */
  text: string;
  /** The match line, top-right, smaller; empty when not asked for. */
  info?: string;
  startSeconds: number;
  endSeconds: number;
  /** In the page, beside the buttons, instead of over the picture: for a video moved to another window. */
  inline?: boolean;
  /** Size of the type (1 is the usual one); the same as in the exported clips. */
  scale?: number;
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
  if (inline) {
    return (
      <div className="video-analysis__subtitle-inline" style={{ ['--subtitle-scale' as string]: scale }} aria-live="off">
        {text ? <div>{text}</div> : null}
        {info ? <div className="video-analysis__subtitle-inline-info">{info}</div> : null}
      </div>
    );
  }
  return (
    <div className="video-analysis__subtitle-layer" style={{ ['--subtitle-scale' as string]: scale }}>
      {text ? <div className="video-analysis__subtitle" aria-live="off">{text}</div> : null}
      {info ? <div className="video-analysis__subtitle video-analysis__subtitle--info" aria-live="off">{info}</div> : null}
    </div>
  );
}
