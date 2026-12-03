// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Where the floating list of detected actions first appears: beside the video, never on it, as long as
 * the window has room for it. When it has not, the list goes to a corner and the person moves it.
 */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** Keeps a box inside the window (as far as it fits). */
export function clampToViewport(box: Box, viewport: { width: number; height: number }): Box {
  return {
    ...box,
    x: Math.max(0, Math.min(box.x, viewport.width - box.width)),
    y: Math.max(0, Math.min(box.y, viewport.height - box.height)),
  };
}

export function placePanel(viewport: { width: number; height: number }, size: { width: number; height: number }, avoid: Box | null, margin = 8): Box {
  const fits = (box: Box) => box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height && (!avoid || !overlaps(box, avoid));
  const corner = clampToViewport({ ...size, x: viewport.width - size.width - margin, y: margin }, viewport);
  if (!avoid) return corner;
  const top = Math.max(margin, Math.min(avoid.y, viewport.height - size.height - margin));
  const left = Math.max(margin, Math.min(avoid.x, viewport.width - size.width - margin));
  const candidates: Box[] = [
    { ...size, x: avoid.x + avoid.width + margin, y: top },
    { ...size, x: avoid.x - size.width - margin, y: top },
    { ...size, x: left, y: avoid.y + avoid.height + margin },
    { ...size, x: left, y: avoid.y - size.height - margin },
  ];
  return candidates.find(fits) ?? corner;
}
