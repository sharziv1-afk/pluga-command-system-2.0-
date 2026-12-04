/**
 * The "genie" a window opens and closes with (מ״פ, 04.12.2026): it pours out
 * of the point that was tapped and is sucked back into it on close, like a
 * window minimising into the Mac dock.
 *
 * Pure geometry, no DOM: given the window's final rectangle and the tapped
 * point (both in viewport pixels), it returns Web Animations keyframes that
 * morph a clip-path polygon from that point to the full window. The edge
 * nearest the point stays pinched longer than the far edge, which is what
 * makes the funnel shape. Closing plays the same frames in reverse
 * (reverseGenieKeyframes).
 */

export type GeniePoint = { x: number; y: number };
export type GenieRect = { left: number; top: number; width: number; height: number };
export type GenieKeyframe = { clipPath: string; transform: string; opacity: number; offset: number };

/** Room past each edge on the last frame, so the window's shadow is not cut. */
const SHADOW_ROOM = 48;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const round = (n: number) => Math.round(n * 10) / 10;

export function genieKeyframes(rect: GenieRect, point: GeniePoint): GenieKeyframe[] {
  const width = rect.width;
  const height = rect.height;
  const px = point.x - rect.left;
  const py = point.y - rect.top;
  const nearIsBottom = py > height / 2;
  const nearY = nearIsBottom ? height + SHADOW_ROOM : -SHADOW_ROOM;
  const farY = nearIsBottom ? -SHADOW_ROOM : height + SHADOW_ROOM;
  const left = -SHADOW_ROOM;
  const right = width + SHADOW_ROOM;

  // Corners in order: far-left, far-right, near-right, near-left.
  const polygon = (farT: number, nearT: number, farYT: number, nearYT: number) => {
    const corners: Array<[number, number]> = [
      [lerp(px, left, farT), lerp(py, farY, farYT)],
      [lerp(px, right, farT), lerp(py, farY, farYT)],
      [lerp(px, right, nearT), lerp(py, nearY, nearYT)],
      [lerp(px, left, nearT), lerp(py, nearY, nearYT)],
    ];
    return `polygon(${corners.map(([x, y]) => `${round(x)}px ${round(y)}px`).join(', ')})`;
  };

  const dx = px - width / 2;
  const dy = py - height / 2;
  return [
    { clipPath: polygon(0, 0, 0, 0), transform: `translate(${round(dx * 0.5)}px, ${round(dy * 0.5)}px) scale(0.35)`, opacity: 0.4, offset: 0 },
    { clipPath: polygon(0.55, 0.12, 0.9, 0.55), transform: `translate(${round(dx * 0.12)}px, ${round(dy * 0.12)}px) scale(0.85)`, opacity: 1, offset: 0.55 },
    { clipPath: polygon(1, 1, 1, 1), transform: 'none', opacity: 1, offset: 1 },
  ];
}

/** The same path backwards: from the full window into the point. */
export function reverseGenieKeyframes(rect: GenieRect, point: GeniePoint): GenieKeyframe[] {
  return genieKeyframes(rect, point)
    .reverse()
    .map(frame => ({ ...frame, offset: Math.round((1 - frame.offset) * 100) / 100 }));
}

export const GENIE_OPEN_MS = 560;
export const GENIE_CLOSE_MS = 420;
// A gentler start than a plain ease-out, so the funnel stays on screen long
// enough to be seen before the window fills (checked frame by frame on the
// live site, 04.12.2026).
export const GENIE_OPEN_EASING = 'cubic-bezier(.32,.72,.24,1)';
export const GENIE_CLOSE_EASING = 'cubic-bezier(.55,0,.75,.35)';
/** A tap older than this did not open the window (a keyboard or a timer did). */
export const GENIE_POINTER_WINDOW_MS = 1500;
