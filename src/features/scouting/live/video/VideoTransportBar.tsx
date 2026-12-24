import { useEffect, useState } from 'react';
import { useTranslation } from '@src/i18n';
import { PlayIcon, PauseIcon } from './video-panel-icons';
import { useVideoShortcutStore } from './video-shortcut-store';
import { formatVideoShortcut } from './video-shortcut';

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.5, 2] as const;

/** The next faster (+1) or slower (-1) speed, staying at the end of the list. */
export function stepPlaybackRate(current: number, direction: 1 | -1): number {
  const index = PLAYBACK_RATES.findIndex((rate) => rate >= current - 1e-9);
  const here = index === -1 ? PLAYBACK_RATES.length - 1 : index;
  const exact = PLAYBACK_RATES[here] === current;
  const next = direction === 1 ? (exact ? here + 1 : here) : here - 1;
  return PLAYBACK_RATES[Math.min(PLAYBACK_RATES.length - 1, Math.max(0, next))];
}

/** Jumps offered around Play, in seconds. */
export const SKIP_BACK_SECONDS = [10, 5] as const;
export const SKIP_FORWARD_SECONDS = [5, 10] as const;

interface VideoTransportBarProps {
  isPlaying: boolean;
  playbackRate: number;
  /** Jumps by the given seconds (negative = back). */
  onSkip: (seconds: number) => void;
  onTogglePlay: () => void;
  onSetPlaybackRate: (rate: number) => void;
  /** Position and length readers for the seek bar; without them no seek bar is shown. */
  getCurrentTime?: () => number | null | undefined;
  getDuration?: () => number | null | undefined;
  onSeek?: (seconds: number) => void;
  /** Jump to the previous / next detected action; a button is shown only when its handler is given. */
  onPreviousAction?: () => void;
  onNextAction?: () => void;
  /** Opens the list of detected actions. */
  onOpenActionList?: () => void;
  /** Sound on/off; the button is shown only when a handler is given. */
  isMuted?: boolean;
  onToggleMute?: () => void;
  /** Narrow floating window: the speeds in one menu, so every control fits one row. */
  compact?: boolean;
}

const TIME_POLL_MS = 250;

export function formatVideoTime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/**
 * Seek bar with elapsed / total time. It polls the player itself, so only
 * this bar re-renders at poll rate, not the whole video panel.
 */
function VideoSeekBar({
  getCurrentTime,
  getDuration,
  onSeek,
}: Required<Pick<VideoTransportBarProps, 'getCurrentTime' | 'getDuration' | 'onSeek'>>) {
  const { t } = useTranslation();
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState<number | null>(null);
  const [dragValue, setDragValue] = useState<number | null>(null);

  useEffect(() => {
    const read = () => {
      const current = getCurrentTime();
      const length = getDuration();
      if (typeof current === 'number') setTime(current);
      setDuration(typeof length === 'number' && length > 0 ? length : null);
    };
    read();
    const intervalId = window.setInterval(read, TIME_POLL_MS);
    return () => window.clearInterval(intervalId);
  }, [getCurrentTime, getDuration]);

  if (duration === null) return null;
  const shown = dragValue ?? Math.min(time, duration);

  return (
    <div className="live-video-panel__seek">
      <input
        type="range"
        className="live-video-panel__seek-range"
        min={0}
        max={duration}
        step={0.1}
        value={shown}
        aria-label={t('liveVideoPanelSeek')}
        onChange={(event) => setDragValue(Number(event.target.value))}
        onPointerUp={() => {
          if (dragValue !== null) onSeek(dragValue);
          setDragValue(null);
        }}
        onKeyUp={() => {
          if (dragValue !== null) onSeek(dragValue);
          setDragValue(null);
        }}
      />
      <span className="live-video-panel__seek-time">
        {formatVideoTime(shown)} / {formatVideoTime(duration)}
      </span>
    </div>
  );
}

export function VideoTransportBar({
  isPlaying,
  playbackRate,
  onSkip,
  onTogglePlay,
  onSetPlaybackRate,
  getCurrentTime,
  getDuration,
  onSeek,
  onPreviousAction,
  onNextAction,
  onOpenActionList,
  isMuted = false,
  onToggleMute,
  compact = false,
}: VideoTransportBarProps) {
  const { t } = useTranslation();
  const shortcut = useVideoShortcutStore((state) => state.shortcut);
  const shortcutLabel = formatVideoShortcut(shortcut);

  return (
    <div className="live-video-panel__transport-wrap">
    {getCurrentTime && getDuration && onSeek ? (
      <VideoSeekBar getCurrentTime={getCurrentTime} getDuration={getDuration} onSeek={onSeek} />
    ) : null}
    <div className="live-video-panel__transport">
      {onPreviousAction ? (
        <button
          type="button"
          className="live-video-panel__speed-btn live-video-panel__skip-btn"
          title={t('liveVideoPanelPreviousAction')}
          aria-label={t('liveVideoPanelPreviousAction')}
          onClick={onPreviousAction}
        >
          |&lt;
        </button>
      ) : null}
      {SKIP_BACK_SECONDS.map((seconds) => (
        <button
          key={`back-${seconds}`}
          type="button"
          className="live-video-panel__speed-btn live-video-panel__skip-btn"
          title={t('liveVideoPanelSkipBack', { seconds })}
          aria-label={t('liveVideoPanelSkipBack', { seconds })}
          onClick={() => onSkip(-seconds)}
        >
          −{seconds}
        </button>
      ))}
      <button
        type="button"
        className="live-video-panel__source-menu-btn"
        title={`${t(isPlaying ? 'liveVideoPanelPause' : 'liveVideoPanelPlay')} (Space, ${shortcutLabel})`}
        aria-keyshortcuts={`Space ${formatVideoShortcut(shortcut, true)}`}
        aria-label={t(isPlaying ? 'liveVideoPanelPause' : 'liveVideoPanelPlay')}
        onClick={onTogglePlay}
      >
        {isPlaying ? <PauseIcon className="live-video-panel__icon" /> : <PlayIcon className="live-video-panel__icon" />}
      </button>
      {SKIP_FORWARD_SECONDS.map((seconds) => (
        <button
          key={`forward-${seconds}`}
          type="button"
          className="live-video-panel__speed-btn live-video-panel__skip-btn"
          title={t('liveVideoPanelSkipForward', { seconds })}
          aria-label={t('liveVideoPanelSkipForward', { seconds })}
          onClick={() => onSkip(seconds)}
        >
          +{seconds}
        </button>
      ))}
      {onNextAction ? (
        <button
          type="button"
          className="live-video-panel__speed-btn live-video-panel__skip-btn"
          title={t('liveVideoPanelNextAction')}
          aria-label={t('liveVideoPanelNextAction')}
          onClick={onNextAction}
        >
          &gt;|
        </button>
      ) : null}
      {onOpenActionList ? (
        <button
          type="button"
          className="live-video-panel__speed-btn live-video-panel__skip-btn"
          title={t('liveVideoActionsTitle')}
          aria-label={t('liveVideoActionsTitle')}
          onClick={onOpenActionList}
        >
          ≡
        </button>
      ) : null}
      {onToggleMute ? (
        <button
          type="button"
          className={`live-video-panel__speed-btn live-video-panel__skip-btn${isMuted ? ' is-active' : ''}`}
          title={t(isMuted ? 'liveVideoPanelUnmute' : 'liveVideoPanelMute')}
          aria-label={t(isMuted ? 'liveVideoPanelUnmute' : 'liveVideoPanelMute')}
          aria-pressed={isMuted}
          onClick={onToggleMute}
        >
          {isMuted ? '🔇' : '🔊'}
        </button>
      ) : null}
      {compact ? (
        <select
          className="live-video-panel__speed-select"
          value={playbackRate}
          aria-label={t('liveVideoPanelSpeed')}
          onChange={(event) => {
            onSetPlaybackRate(Number(event.target.value));
            // The keys (Space, arrows) go back to the video.
            event.target.blur();
          }}
        >
          {[...new Set<number>([...PLAYBACK_RATES, playbackRate])].sort((a, b) => a - b).map((rate) => <option key={rate} value={rate}>{rate}x</option>)}
        </select>
      ) : (
        <div className="live-video-panel__speed-group">
          {PLAYBACK_RATES.map((rate) => (
            <button
              key={rate}
              type="button"
              className={`live-video-panel__speed-btn${playbackRate === rate ? ' is-active' : ''}`}
              onClick={() => onSetPlaybackRate(rate)}
            >
              {rate}x
            </button>
          ))}
        </div>
      )}
    </div>
    </div>
  );
}
