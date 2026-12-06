import type { CSSProperties } from 'react';

/** Matches `max-h-72`: the tallest a photo is drawn in the thread. */
export const MAX_IMAGE_HEIGHT = 288;

/**
 * The box a photo will occupy, before it has loaded — the same size it ends
 * up, so neither lazy loading nor a slow network moves the thread under you.
 * Unknown dimensions fall back to the image's natural size, as before.
 */
export function reservedImageBox(
  width: number | null | undefined,
  height: number | null | undefined,
): CSSProperties | undefined {
  if (!width || !height || width <= 0 || height <= 0) return undefined;
  const drawnWidth = Math.min(width, (MAX_IMAGE_HEIGHT * width) / height);
  return {
    width: `${Math.round(drawnWidth)}px`,
    aspectRatio: `${width} / ${height}`,
    height: 'auto',
  };
}
