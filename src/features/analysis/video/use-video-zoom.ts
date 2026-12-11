// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

export interface VideoZoom {
  scale: number;
  /** Shift of the picture from the centre, in pixels. */
  x: number;
  y: number;
}

export const NO_ZOOM: VideoZoom = { scale: 1, x: 0, y: 0 };
export const MAX_VIDEO_ZOOM = 8;
/** Strip at the bottom of the picture left to the player's own control bar. */
const CONTROL_BAR_PX = 56;

/** The shift that keeps the picture covering the frame. */
export function clampZoom(zoom: VideoZoom, width: number, height: number): VideoZoom {
  const scale = Math.min(MAX_VIDEO_ZOOM, Math.max(1, zoom.scale));
  if (scale === 1) return NO_ZOOM;
  const maxX = ((scale - 1) * width) / 2;
  const maxY = ((scale - 1) * height) / 2;
  return { scale, x: Math.min(maxX, Math.max(-maxX, zoom.x)), y: Math.min(maxY, Math.max(-maxY, zoom.y)) };
}

/** New zoom after changing the scale around a point (pixels from the frame centre), which stays still. */
export function zoomAround(zoom: VideoZoom, nextScale: number, px: number, py: number, width: number, height: number): VideoZoom {
  const scale = Math.min(MAX_VIDEO_ZOOM, Math.max(1, nextScale));
  const ratio = scale / zoom.scale;
  return clampZoom({ scale, x: px - (px - zoom.x) * ratio, y: py - (py - zoom.y) * ratio }, width, height);
}

/**
 * Zoom and pan of a picture inside its frame (the parent of the element): the mouse wheel (or pinch) to
 * zoom around the pointer, drag to move once zoomed, double click to go back to 1x.
 * `resetKey` changes with the source: a new video starts unzoomed.
 */
export function useVideoZoom(elementRef: RefObject<HTMLElement | null>, resetKey: unknown) {
  const [zoom, setZoom] = useState<VideoZoom>(NO_ZOOM);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const frameSize = useCallback(() => {
    const frame = elementRef.current?.parentElement;
    return { width: frame?.clientWidth ?? 0, height: frame?.clientHeight ?? 0 };
  }, [elementRef]);

  const zoomBy = useCallback((factor: number) => {
    const { width, height } = frameSize();
    setZoom((current) => (width > 0 ? zoomAround(current, current.scale * factor, 0, 0, width, height) : current));
  }, [frameSize]);
  const reset = useCallback(() => setZoom(NO_ZOOM), []);

  useEffect(() => { setZoom(NO_ZOOM); }, [resetKey]);

  useEffect(() => {
    const frame = elementRef.current?.parentElement;
    if (!frame) return undefined;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinchDistance = 0;
    let dragged = false;

    const centre = () => {
      const box = frame.getBoundingClientRect();
      return { cx: box.left + box.width / 2, cy: box.top + box.height / 2, width: box.width, height: box.height };
    };
    const update = (next: (current: VideoZoom) => VideoZoom) => setZoom(next);

    const onWheel = (event: WheelEvent) => {
      const pinch = event.ctrlKey || event.metaKey;
      // The plain wheel zooms the picture; with nothing to zoom out of, it scrolls the page as usual.
      if (!pinch && event.deltaY > 0 && zoomRef.current.scale <= 1) return;
      event.preventDefault();
      const { cx, cy, width, height } = centre();
      // Firefox sends the wheel in lines, not pixels.
      const delta = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
      const factor = Math.exp(-delta * 0.0025);
      update((current) => zoomAround(current, current.scale * factor, event.clientX - cx, event.clientY - cy, width, height));
    };
    const onPointerDown = (event: PointerEvent) => {
      if ((event.target as HTMLElement | null)?.closest('.video-zoom-controls')) return;
      const box = frame.getBoundingClientRect();
      if (event.pointerType === 'mouse' && event.clientY > box.bottom - CONTROL_BAR_PX && zoomRef.current.scale === 1) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      dragged = false;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      const previous = pointers.get(event.pointerId);
      if (!previous) return;
      const { cx, cy, width, height } = centre();
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDistance > 0) {
          const mx = (a.x + b.x) / 2 - cx;
          const my = (a.y + b.y) / 2 - cy;
          const factor = distance / pinchDistance;
          update((current) => zoomAround(current, current.scale * factor, mx, my, width, height));
        }
        pinchDistance = distance;
        dragged = true;
        return;
      }
      if (zoomRef.current.scale <= 1) return;
      const dx = event.clientX - previous.x;
      const dy = event.clientY - previous.y;
      if (!dragged && Math.hypot(dx, dy) < 2) return;
      dragged = true;
      update((current) => clampZoom({ ...current, x: current.x + dx, y: current.y + dy }, width, height));
    };
    const onPointerEnd = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      pinchDistance = 0;
    };
    const onDoubleClick = (event: MouseEvent) => {
      if ((event.target as HTMLElement | null)?.closest('.video-zoom-controls')) return;
      update(() => NO_ZOOM);
    };

    frame.addEventListener('wheel', onWheel, { passive: false });
    frame.addEventListener('pointerdown', onPointerDown);
    frame.addEventListener('pointermove', onPointerMove);
    frame.addEventListener('pointerup', onPointerEnd);
    frame.addEventListener('pointercancel', onPointerEnd);
    frame.addEventListener('dblclick', onDoubleClick);
    return () => {
      frame.removeEventListener('wheel', onWheel);
      frame.removeEventListener('pointerdown', onPointerDown);
      frame.removeEventListener('pointermove', onPointerMove);
      frame.removeEventListener('pointerup', onPointerEnd);
      frame.removeEventListener('pointercancel', onPointerEnd);
      frame.removeEventListener('dblclick', onDoubleClick);
    };
  }, [elementRef]);

  return { zoom, zoomBy, reset, isZoomed: zoom.scale > 1 };
}
