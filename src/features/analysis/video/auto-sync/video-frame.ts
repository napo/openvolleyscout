// SPDX-License-Identifier: AGPL-3.0-or-later
import { openLocalVideoSource } from '../clip-export-runner';
import { resolveLocalVideoUrl } from '../VideoPlayerView';

export interface GrabbedFrame {
  /** The picture, as an address a picture element can show. */
  dataUrl: string;
  width: number;
  height: number;
  /** Length of the video, to choose another moment. */
  durationSeconds: number;
}

function canvasToDataUrl(canvas: HTMLCanvasElement | OffscreenCanvas, width: number, height: number): string {
  if ('toDataURL' in canvas) return canvas.toDataURL('image/jpeg', 0.85);
  const target = document.createElement('canvas');
  target.width = width;
  target.height = height;
  target.getContext('2d')?.drawImage(canvas as unknown as CanvasImageSource, 0, 0, width, height);
  return target.toDataURL('image/jpeg', 0.85);
}

/** One picture of the video at `seconds`, through the decoder of the browser. */
async function grabByDecoder(path: string, fileObjectUrl: string | null, seconds: number, maxWidth: number): Promise<GrabbedFrame | null> {
  const source = await openLocalVideoSource(path, fileObjectUrl);
  if (!source) return null;
  const { Input, CanvasSink, MP4, QTFF, WEBM, MATROSKA, MPEG_TS } = await import('mediabunny');
  const input = new Input({ formats: [MP4, QTFF, WEBM, MATROSKA, MPEG_TS], source });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return null;
    const durationSeconds = await track.computeDuration();
    const width = Math.min(maxWidth, track.displayWidth);
    const height = Math.round((width * track.displayHeight) / track.displayWidth);
    const sink = new CanvasSink(track, { width, height, fit: 'fill' });
    const wrapped = await sink.getCanvas(Math.min(Math.max(0, seconds), Math.max(0, durationSeconds - 0.2)));
    if (!wrapped) return null;
    return { dataUrl: canvasToDataUrl(wrapped.canvas, width, height), width, height, durationSeconds };
  } finally {
    input.dispose();
  }
}

/** The same through a hidden player, for a window that cannot decode by itself. */
async function grabByPlayer(url: string, seconds: number, maxWidth: number): Promise<GrabbedFrame | null> {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('The video cannot be played here'));
    });
    const durationSeconds = Number.isFinite(video.duration) ? video.duration : 0;
    await new Promise<void>((resolve) => {
      video.onseeked = () => resolve();
      video.currentTime = Math.min(Math.max(0, seconds), Math.max(0, durationSeconds - 0.2));
    });
    const width = Math.min(maxWidth, video.videoWidth);
    const height = Math.round((width * video.videoHeight) / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(video, 0, 0, width, height);
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.85), width, height, durationSeconds };
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

/** A picture of a local match video at `seconds` (null when the video cannot be read here). */
export async function grabVideoFrame(path: string, fileObjectUrl: string | null, seconds: number, maxWidth = 960): Promise<GrabbedFrame | null> {
  try {
    const decoded = typeof VideoDecoder !== 'undefined' ? await grabByDecoder(path, fileObjectUrl, seconds, maxWidth).catch(() => null) : null;
    if (decoded) return decoded;
    const url = resolveLocalVideoUrl(path, fileObjectUrl);
    return url ? await grabByPlayer(url, seconds, maxWidth) : null;
  } catch {
    return null;
  }
}

/** The pixels of a picture at `width` (RGBA, row after row, as a canvas gives them), to look for the lines of the court; null when it cannot be read here. */
export async function frameToPixels(dataUrl: string, width: number): Promise<{ rgba: Uint8ClampedArray; width: number; height: number } | null> {
  try {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) return null;
    const height = Math.max(1, Math.round((width * image.naturalHeight) / image.naturalWidth));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, width, height);
    return { rgba: context.getImageData(0, 0, width, height).data, width, height };
  } catch {
    return null;
  }
}

/** The pixels of the picture a video element shows now, at `width`; null when it cannot be read (a video from another origin). */
export function videoToPixels(video: HTMLVideoElement, width: number): { rgba: Uint8ClampedArray; width: number; height: number } | null {
  try {
    if (!video.videoWidth || !video.videoHeight) return null;
    const height = Math.max(1, Math.round((width * video.videoHeight) / video.videoWidth));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(video, 0, 0, width, height);
    return { rgba: context.getImageData(0, 0, width, height).data, width, height };
  } catch {
    return null;
  }
}
