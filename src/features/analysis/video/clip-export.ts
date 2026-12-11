/**
 * Clip interval math for exporting the filtered action sequence.
 * Pure module (ts-node safe): keep browser APIs and value imports out.
 */

/** A code overlay shown while its window is on screen, in video time. */
export interface ClipLabel {
  startSeconds: number;
  endSeconds: number;
  text: string;
  /** Plain-language description (skill, player, evaluation) for viewers who do not read codes. */
  description?: string;
  /** Where it is written: bottom-left (the default), or top-right for the match line (several lines). */
  corner?: 'top-right';
}

export interface ClipInterval {
  startSeconds: number;
  endSeconds: number;
  /** Codes of the actions covered by this (possibly merged) interval. */
  labels: ClipLabel[];
}

/** One filtered action: its video time and the code to overlay. */
export interface ClipSource {
  videoSeconds: number | null;
  label: string;
  /** The match line for the top-right corner (several lines); none when not asked for. */
  info?: string;
}

export interface ClipExportProgress {
  /** 1-based index of the clip being recorded. */
  clipIndex: number;
  clipCount: number;
  /** Overall progress across the whole export, 0..1. */
  fraction: number;
}

/**
 * Build the clip intervals from the filtered actions, in the order given (the order of the table, or
 * the sequence the user chose), applying the configured padding. A clip joins the one before it only
 * when it follows it in the video and overlaps it, so the export never records the same footage twice
 * and never moves a clip away from the place the user put it. Each action keeps its own padded window
 * as a label, so merged clips can show every code at the right moment. Mirrors playEntry's minimum
 * clip length of one second.
 */
export function buildClipIntervals(
  sources: ReadonlyArray<ClipSource>,
  paddingBeforeSeconds: number,
  paddingAfterSeconds: number,
): ClipInterval[] {
  const intervals: ClipInterval[] = [];
  sources
    .filter((source): source is ClipSource & { videoSeconds: number } => (
      source.videoSeconds !== null && Number.isFinite(source.videoSeconds)
    ))
    .forEach((source) => {
      const startSeconds = Math.max(0, source.videoSeconds - paddingBeforeSeconds);
      const endSeconds = Math.max(source.videoSeconds + paddingAfterSeconds, startSeconds + 1);
      // An action without a line (no subtitles asked for) adds no label.
      const labels: ClipLabel[] = [];
      if (source.label) labels.push({ startSeconds, endSeconds, text: source.label });
      if (source.info) labels.push({ startSeconds, endSeconds, text: source.info, corner: 'top-right' });
      const previous = intervals[intervals.length - 1];
      if (previous && startSeconds >= previous.startSeconds && startSeconds <= previous.endSeconds) {
        previous.endSeconds = Math.max(previous.endSeconds, endSeconds);
        previous.labels.push(...labels);
      } else {
        intervals.push({ startSeconds, endSeconds, labels });
      }
    });
  return intervals;
}

export function totalClipDurationSeconds(intervals: readonly ClipInterval[]): number {
  return intervals.reduce((sum, interval) => sum + (interval.endSeconds - interval.startSeconds), 0);
}
