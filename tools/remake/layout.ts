/**
 * The picture's size on the page (DOM-free, so it is tested): the shell canvas keeps its backing store at the title's native size (320 x 200, or `hints.viewHeight` rows) and
 * is drawn with `image-rendering: pixelated` at a CSS size chosen here. `integer` = the largest whole multiple that fits (every source pixel the same number of screen pixels;
 * below 1x it falls back to `fit`), `fit` = the largest aspect-correct size that fits (crisp, but at a fractional scale some pixel rows are one screen pixel taller).
 */
export type PictureScale = 'fit' | 'integer';

export function pictureScale(availW: number, availH: number, w: number, h: number, mode: PictureScale): number {
  const s = Math.max(0, Math.min(availW / w, availH / h));
  if (!Number.isFinite(s) || s <= 0) return 1;
  return mode === 'integer' && s >= 1 ? Math.floor(s) : s;
}

/** the CSS size in whole CSS pixels for a scale (width, height) */
export const pictureSize = (w: number, h: number, scale: number) => ({ width: Math.max(1, Math.floor(w * scale)), height: Math.max(1, Math.floor(h * scale)) });
