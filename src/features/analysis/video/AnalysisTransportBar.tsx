// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ShuttleController, ShuttleTarget } from '@src/features/scouting/live/video/video-shuttle';
import { useCallback, useEffect, useState } from 'react';
import type { RefObject } from 'react';
import type { VideoControlKeys } from '@src/features/scouting/live/video/use-video-playback-shortcut';
import { VideoTransportBar, stepPlaybackRate } from '@src/features/scouting/live/video/VideoTransportBar';
import { getSkipTarget } from '@src/features/scouting/live/video/use-transport-controls';
import type { VideoPlayerHandle } from './VideoPlayerView';

const POLL_MS = 250;

interface AnalysisTransportBarProps {
  player: RefObject<VideoPlayerHandle | null>;
  /** Jumps to the previous / next action of the filtered list; absent = no button. */
  onPreviousAction?: () => void;
  onNextAction?: () => void;
  isMuted?: boolean;
  onToggleMute?: () => void;
}

/**
 * The player bar of the live scouting video (play, jumps, speed, seek bar, previous / next
 * action) over the analysis player. Play state and speed are read from the player itself,
 * because the video is also started by the list, the sequence and the keyboard.
 */
export function AnalysisTransportBar({ player, onPreviousAction, onNextAction, isMuted, onToggleMute }: AnalysisTransportBarProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRateState] = useState(1);

  useEffect(() => {
    const read = () => {
      const handle = player.current;
      if (!handle) return;
      setIsPlaying(!handle.isPaused());
      setPlaybackRateState(handle.getPlaybackRate?.() ?? 1);
    };
    read();
    const id = window.setInterval(read, POLL_MS);
    return () => window.clearInterval(id);
  }, [player]);

  const onSkip = (seconds: number) => {
    const handle = player.current;
    const current = handle?.getCurrentTime();
    if (!handle || current === null || current === undefined) return;
    handle.seekTo(getSkipTarget(current, seconds, handle.getDuration?.() ?? null), !handle.isPaused());
  };
  const readTime = useCallback(() => player.current?.getCurrentTime(), [player]);
  const readDuration = useCallback(() => player.current?.getDuration?.(), [player]);

  return (
    <VideoTransportBar
      isPlaying={isPlaying}
      playbackRate={playbackRate}
      onSkip={onSkip}
      onTogglePlay={() => {
        const handle = player.current;
        if (!handle) return;
        if (handle.isPaused()) handle.play(); else handle.pause();
        setIsPlaying(!handle.isPaused());
      }}
      onSetPlaybackRate={(rate) => {
        player.current?.setPlaybackRate(rate);
        setPlaybackRateState(rate);
      }}
      getCurrentTime={readTime}
      getDuration={readDuration}
      onSeek={(seconds) => player.current?.seekTo(seconds, !(player.current?.isPaused() ?? true))}
      onPreviousAction={onPreviousAction}
      onNextAction={onNextAction}
      isMuted={isMuted}
      onToggleMute={onToggleMute}
    />
  );
}

/** What the shuttle keys drive in an analysis player. */
export function playerShuttleTarget(player: RefObject<VideoPlayerHandle | null>): ShuttleTarget | null {
  const handle = player.current;
  if (!handle) return null;
  return {
    getTime: () => handle.getCurrentTime(),
    seek: (seconds, play) => handle.seekTo(seconds, play),
    play: () => handle.play(),
    pause: () => handle.pause(),
    getRate: () => handle.getPlaybackRate?.() ?? 1,
    setRate: (rate) => handle.setPlaybackRate(rate),
  };
}

/**
 * Arrow keys over the analysis player, as in the scouting video: Left / Right jump 5 s (back /
 * forward), Up / Down change the speed. Shift + arrows step frames here (fine tuning), so they stay free.
 */
export function playerControlKeys(player: RefObject<VideoPlayerHandle | null>, shuttle?: ShuttleController): VideoControlKeys {
  return {
    shuttle: shuttle?.press,
    cancelShuttle: shuttle?.cancel,
    ignoreShiftSideArrows: true,
    skip: (seconds) => {
      const handle = player.current;
      const current = handle?.getCurrentTime();
      if (!handle || current === null || current === undefined) return;
      handle.seekTo(getSkipTarget(current, seconds, handle.getDuration?.() ?? null), !handle.isPaused());
    },
    stepRate: (direction) => {
      const handle = player.current;
      if (handle) handle.setPlaybackRate(stepPlaybackRate(handle.getPlaybackRate?.() ?? 1, direction));
    },
  };
}
