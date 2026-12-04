// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Reads a local match video and finds its candidate rally starts (see `scene-motion.ts`).
 *
 * The frames are decoded by the browser's own decoder (WebCodecs, through Mediabunny), shrunk to
 * 64x36 grey pictures four times per second and compared with the one before, so only two small
 * pictures are ever kept. The same code runs in a browser and in the desktop app; only the way the file
 * is opened differs (`openLocalVideoSource`).
 */
import type { Source } from 'mediabunny';
import { meanDifference, type CourtCorners } from './court';
import { PEOPLE_FRAME_BYTES, PEOPLE_FRAME_HEIGHT, PEOPLE_FRAME_WIDTH, createPeopleMeter } from './court-people';
import {
  MOTION_FRAME_BYTES,
  MOTION_FRAME_HEIGHT,
  MOTION_FRAME_WIDTH,
  MOTION_SAMPLE_RATE,
  createSceneAccumulator,
  type SceneCandidate,
} from './scene-motion';

export interface SceneAnalysis {
  /** In seconds of the video (also when the pass started late). */
  candidates: SceneCandidate[];
  durationSeconds: number;
  /** Up to where the candidates can be trusted: the whole video for a finished pass. */
  reliableUntil: number;
}

/** What a pass can tell while it goes on. */
export interface SceneAnalysisOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** The video is looked at from this second (a pass that continues an earlier one). */
  startSeconds?: number;
  /** The trusted candidates found so far, every few minutes of video, so they can be used before the end. */
  onPartial?: (partial: { candidates: SceneCandidate[]; reliableUntil: number }) => void;
  /** While this says true the pass waits (the person is busy); it goes on when it says false. */
  yieldWhile?: () => boolean;
  /** Only the pixels marked 1 count in the movement (the court, see `court.ts`); absent = the whole picture. */
  courtMask?: Uint8Array;
  /** The court the mask was made from: with it the people on the court are counted too, to find the time-outs and the breaks between sets. */
  court?: CourtCorners;
}

/** Resolves when `busy` turns false (checked every few hundred milliseconds) or the signal aborts. */
async function waitWhile(busy: () => boolean, signal?: AbortSignal): Promise<void> {
  while (busy() && !signal?.aborted) await new Promise((resolve) => setTimeout(resolve, 300));
}

/** Minutes of video between two partial results. */
const PARTIAL_EVERY_SECONDS = 240;

export class SceneAnalysisAbort extends Error {
  /** What was found before the stop: kept, so the pass can be continued later. */
  partial: { candidates: SceneCandidate[]; reliableUntil: number } | null;
  constructor(partial: { candidates: SceneCandidate[]; reliableUntil: number } | null = null) {
    super('Scene analysis aborted');
    this.name = 'SceneAnalysisAbort';
    this.partial = partial;
  }
}

export class SceneAnalysisUnsupportedError extends Error {}

/** Whether this browser can decode video frames by itself (WebCodecs). */
export function canAnalyseVideoScenes(): boolean {
  return typeof VideoDecoder !== 'undefined' && (typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined');
}

/** Whether a hidden video element can be played fast and read frame by frame (the way for a desktop window without WebCodecs). */
export function canAnalyseVideoScenesByPlayback(): boolean {
  return typeof document !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
}

/** How this device can look for the actions of a video, or null when it cannot. */
export function sceneAnalysisMethod(): 'webcodecs' | 'playback' | null {
  if (canAnalyseVideoScenes()) return 'webcodecs';
  return canAnalyseVideoScenesByPlayback() ? 'playback' : null;
}

function grey(canvas: HTMLCanvasElement | OffscreenCanvas, into: Uint8Array): void {
  const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) throw new SceneAnalysisUnsupportedError('No 2D canvas');
  const { data } = context.getImageData(0, 0, PEOPLE_FRAME_WIDTH, PEOPLE_FRAME_HEIGHT);
  for (let pixel = 0; pixel < PEOPLE_FRAME_BYTES; pixel += 1) {
    const at = pixel * 4;
    into[pixel] = (data[at] * 77 + data[at + 1] * 150 + data[at + 2] * 29) >> 8;
  }
}

/** The movement picture (64x36) from the people picture (320x180): the mean of each block of 5x5 pixels. */
const SHRINK = PEOPLE_FRAME_WIDTH / MOTION_FRAME_WIDTH;
function shrink(big: Uint8Array, small: Uint8Array): void {
  for (let y = 0; y < MOTION_FRAME_HEIGHT; y += 1) {
    for (let x = 0; x < MOTION_FRAME_WIDTH; x += 1) {
      let sum = 0;
      for (let dy = 0; dy < SHRINK; dy += 1) {
        const row = (y * SHRINK + dy) * PEOPLE_FRAME_WIDTH + x * SHRINK;
        for (let dx = 0; dx < SHRINK; dx += 1) sum += big[row + dx];
      }
      small[y * MOTION_FRAME_WIDTH + x] = Math.round(sum / (SHRINK * SHRINK));
    }
  }
}

/**
 * Candidate rally starts of the video behind `source`. `onProgress` gets 0..1; `signal` stops it
 * (the work done so far is dropped, nothing is kept half-way).
 */
export async function analyseVideoScenes(source: Source, options: SceneAnalysisOptions = {}): Promise<SceneAnalysis> {
  const { signal, onProgress, onPartial } = options;
  if (!canAnalyseVideoScenes()) throw new SceneAnalysisUnsupportedError('Video decoding is not available here');
  const { Input, CanvasSink, MP4, QTFF, WEBM, MATROSKA, MPEG_TS } = await import('mediabunny');
  const input = new Input({ formats: [MP4, QTFF, WEBM, MATROSKA, MPEG_TS], source });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new SceneAnalysisUnsupportedError('The file has no video track');
    if (!(await track.canDecode())) throw new SceneAnalysisUnsupportedError('This browser cannot decode the video');
    const durationSeconds = await track.computeDuration();
    const startSeconds = Math.min(Math.max(0, options.startSeconds ?? 0), Math.max(0, durationSeconds - 1));
    const sink = new CanvasSink(track, { width: PEOPLE_FRAME_WIDTH, height: PEOPLE_FRAME_HEIGHT, fit: 'fill', poolSize: 2 });
    const timestamps = (function* () {
      for (let step = 0; startSeconds + step / MOTION_SAMPLE_RATE < durationSeconds; step += 1) yield startSeconds + step / MOTION_SAMPLE_RATE;
    })();

    const found = createSceneAccumulator(startSeconds);
    let lastPartial = startSeconds;
    const big = new Uint8Array(PEOPLE_FRAME_BYTES);
    const buffers = [new Uint8Array(MOTION_FRAME_BYTES), new Uint8Array(MOTION_FRAME_BYTES)];
    const meter = options.court ? createPeopleMeter(options.court) : null;
    let turn = 0;
    let hasPrevious = false;
    let lastReport = 0;
    for await (const wrapped of sink.canvasesAtTimestamps(timestamps)) {
      if (options.yieldWhile) await waitWhile(options.yieldWhile, signal);
      if (signal?.aborted) throw new SceneAnalysisAbort(found.length > 0 ? { candidates: found.partialCandidates(), reliableUntil: found.reliableUntil() } : null);
      if (!wrapped) { hasPrevious = false; continue; }
      const current = buffers[turn];
      const previous = buffers[1 - turn];
      grey(wrapped.canvas, big);
      shrink(big, current);
      const people = meter ? meter.measure(big, wrapped.timestamp) : undefined;
      if (hasPrevious) {
        found.push(meanDifference(current, previous, options.courtMask), people);
      } else {
        found.repeatLast();
      }
      hasPrevious = true;
      turn = 1 - turn;
      const fraction = Math.min(1, (wrapped.timestamp - startSeconds) / Math.max(durationSeconds - startSeconds, 1));
      if (fraction - lastReport >= 0.005) {
        lastReport = fraction;
        onProgress?.(fraction);
      }
      if (onPartial && wrapped.timestamp - lastPartial >= PARTIAL_EVERY_SECONDS) {
        lastPartial = wrapped.timestamp;
        onPartial({ candidates: found.partialCandidates(), reliableUntil: found.reliableUntil() });
      }
    }
    onProgress?.(1);
    return { candidates: found.candidates(), durationSeconds, reliableUntil: durationSeconds };
  } finally {
    input.dispose();
  }
}

/** Playback speed of the fast pass: a match of 99 minutes takes about 12 minutes, in the background. */
const PLAYBACK_RATE = 8;

/**
 * The same analysis for a window with no WebCodecs: a hidden muted video plays fast and a picture
 * is taken every quarter of a second of the video. The window must stay visible (a hidden page
 * stops showing frames), so this takes longer than the decoder way and is only the second choice.
 */
export async function analyseVideoScenesByPlayback(videoUrl: string, options: SceneAnalysisOptions = {}): Promise<SceneAnalysis> {
  const { signal, onProgress, onPartial } = options;
  if (!canAnalyseVideoScenesByPlayback()) throw new SceneAnalysisUnsupportedError('Frame-by-frame playback is not available here');
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = videoUrl;
  const canvas = document.createElement('canvas');
  canvas.width = PEOPLE_FRAME_WIDTH;
  canvas.height = PEOPLE_FRAME_HEIGHT;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new SceneAnalysisUnsupportedError('No 2D canvas');
  const cleanup = () => { video.pause(); video.removeAttribute('src'); video.load(); };
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new SceneAnalysisUnsupportedError('The video cannot be played here'));
    });
    const durationSeconds = video.duration;
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new SceneAnalysisUnsupportedError('Unknown video length');
    const startSeconds = Math.min(Math.max(0, options.startSeconds ?? 0), Math.max(0, durationSeconds - 1));
    if (startSeconds > 0) {
      await new Promise<void>((resolve) => { video.onseeked = () => resolve(); video.currentTime = startSeconds; });
    }
    const found = createSceneAccumulator(startSeconds);
    const big = new Uint8Array(PEOPLE_FRAME_BYTES);
    const buffers = [new Uint8Array(MOTION_FRAME_BYTES), new Uint8Array(MOTION_FRAME_BYTES)];
    const meter = options.court ? createPeopleMeter(options.court) : null;
    let turn = 0;
    let lastSlot = -1;
    let lastReport = 0;
    let lastPartial = startSeconds;
    const sample = (mediaTime: number) => {
      const slot = Math.floor(mediaTime * MOTION_SAMPLE_RATE);
      if (slot <= lastSlot) return;
      context.drawImage(video, 0, 0, PEOPLE_FRAME_WIDTH, PEOPLE_FRAME_HEIGHT);
      grey(canvas, big);
      shrink(big, buffers[turn]);
      const people = meter ? meter.measure(big, mediaTime) : undefined;
      if (lastSlot >= 0) {
        const change = meanDifference(buffers[turn], buffers[1 - turn], options.courtMask);
        // Frames the player skipped: the change is spread over the slots in between.
        const covered = slot - lastSlot;
        for (let k = 0; k < covered; k += 1) found.push(change / covered, people);
      }
      lastSlot = slot;
      turn = 1 - turn;
      const fraction = Math.min(1, (mediaTime - startSeconds) / Math.max(durationSeconds - startSeconds, 1));
      if (fraction - lastReport >= 0.005) { lastReport = fraction; onProgress?.(fraction); }
      if (onPartial && mediaTime - lastPartial >= PARTIAL_EVERY_SECONDS) {
        lastPartial = mediaTime;
        onPartial({ candidates: found.partialCandidates(), reliableUntil: found.reliableUntil() });
      }
    };
    const abortWithPartial = () => new SceneAnalysisAbort(found.length > 0 ? { candidates: found.partialCandidates(), reliableUntil: found.reliableUntil() } : null);
    await new Promise<void>((resolve, reject) => {
      const onFrame = (_now: number, metadata: VideoFrameCallbackMetadata) => {
        if (signal?.aborted) { reject(abortWithPartial()); return; }
        if (options.yieldWhile?.()) {
          // The person is busy: stop playing, and go on from here in the next pause.
          video.pause();
          void waitWhile(options.yieldWhile, signal).then(() => {
            if (signal?.aborted) { reject(abortWithPartial()); return; }
            video.requestVideoFrameCallback(onFrame);
            video.play().catch(() => reject(new SceneAnalysisUnsupportedError('The video cannot be played here')));
          });
          return;
        }
        sample(metadata.mediaTime);
        if (!video.ended) video.requestVideoFrameCallback(onFrame);
      };
      video.onended = () => resolve();
      video.onerror = () => reject(new SceneAnalysisUnsupportedError('The video stopped playing'));
      signal?.addEventListener('abort', () => reject(abortWithPartial()), { once: true });
      video.playbackRate = PLAYBACK_RATE;
      video.requestVideoFrameCallback(onFrame);
      video.play().catch(() => reject(new SceneAnalysisUnsupportedError('The video cannot be played here')));
    });
    onProgress?.(1);
    return { candidates: found.candidates(), durationSeconds, reliableUntil: durationSeconds };
  } finally {
    cleanup();
  }
}
