/**
 * The shared map (docs/remake-game-view-plan.md phase 1d): one renderer for square tiles (`geometry: 'cells'`, each square a tile of the title's own art or a plain kind) and
 * for walls between squares (`'edges'`). It draws the squares the model holds and nothing else: which squares those are, and whether the map may be looked at, is the title's
 * rule (`MapKnowledge`), and an empty map says why. A known square is a `ui:map.<x>.<y>` region with its description; an unknown one has no region.
 */
import type { ArtRef, EdgeKind, MapCell, MapView } from '../model';
import { Scene, THEME, wrapText } from '../kit/scene';
import { artSrc, cap, drawTooltip, plate, STONE, stoneButton, type Rect } from '../kit/widgets';

const ARROW = ['up', 'right', 'down', 'left'] as const;
const EDGE_WORD: Record<EdgeKind, string> = { open: 'open', wall: 'wall', door: 'door', torch: 'torch wall', unknown: 'unknown' };
const KIND_FILL: Record<MapCell['kind'], string> = { floor: '#8f8a7c', wall: '#5b5d63', door: THEME.accent, stairs: '#5f79c4', feature: '#a368b8', dark: '#23242a', unknown: '#3a3b40' };

/** the squares shown: `x`, `y` = the area's square in the window's lower left corner (upper left when y grows south), `cols` x `rows` squares of `c` pixels */
export interface MapWindow { x: number; y: number; cols: number; rows: number; c: number }
export interface MapInk { outdoor?: boolean; drag?: string }

/** draw the window's squares with its top left at (x0, y0) */
export function drawMap(s: Scene, m: MapView, x0: number, y0: number, w: MapWindow, ink: MapInk = {}) {
  const { c, cols, rows } = w, at = (x: number, y: number) => ({ px: x0 + (x - w.x) * c, py: y0 + (m.yUp ? rows - 1 - (y - w.y) : y - w.y) * c }), inWindow = (x: number, y: number) => x >= w.x && y >= w.y && x < w.x + cols && y < w.y + rows;
  if (m.geometry === 'edges') {
    s.rect(x0 - 2, y0 - 2, cols * c + 4, rows * c + 4, '#0b0d12', THEME.border);
    for (let i = 1; i < Math.max(cols, rows); i++) { if (i < cols) s.rect(x0 + i * c, y0, 1, rows * c, '#161a22'); if (i < rows) s.rect(x0, y0 + i * c, cols * c, 1, '#161a22'); }
  }
  const wallC = '#d8cfbf', t = Math.max(2, Math.round(c / 8));
  for (const q of m.cells) {
    if (!inWindow(q.x, q.y)) continue;
    const { px, py } = at(q.x, q.y);
    let tip = `square (${q.x}, ${q.y})`;
    if (m.geometry === 'cells') {
      if (q.art) s.image(artSrc(q.art), q.art.x ?? 0, q.art.y ?? 0, q.art.w, q.art.h, px, py, c, c); else s.rect(px, py, c, c, KIND_FILL[q.kind]);
      tip = q.tip ? cap(q.tip) : tip;
    } else {
      s.rect(px + 1, py + 1, c - 1, c - 1, ink.outdoor ? '#2c4a33' : '#39414f');
      if (q.edges) {
        const edge = (kind: EdgeKind, ex: number, ey: number, ew: number, eh: number) => {
          if (kind === 'open' || kind === 'unknown') return;
          s.rect(ex, ey, ew, eh, kind === 'door' ? THEME.accent : wallC);
          if (kind === 'torch') s.rect(ex + ew / 2 - t, ey + eh / 2 - t, 2 * t, 2 * t, THEME.warn);
        };
        const [n, e, so, we] = q.edges;
        edge(n, px, py, c + 1, t); edge(so, px, py + c + 1 - t, c + 1, t); edge(we, px, py, t, c + 1); edge(e, px + c + 1 - t, py, t, c + 1);
        tip += `: north ${EDGE_WORD[n]}, east ${EDGE_WORD[e]}, south ${EDGE_WORD[so]}, west ${EDGE_WORD[we]}`;
      }
    }
    s.region(`ui:map.${q.x}.${q.y}`, px, py, c, c, tip, ink.drag);
  }
  if (m.party && inWindow(m.party.x, m.party.y)) {
    const { px, py } = at(m.party.x, m.party.y);
    s.rect(px + 1, py + 1, c - 1, c - 1, '#00000088', THEME.accent, 2);
    s.icon(ARROW[m.party.facing], px + 2, py + 2, c - 3, THEME.accent);
  }
}

/** a fixed panel showing the whole area, for a title that embeds the map in a screen of its own: heading, map, one line under it */
export function mapPanel(s: Scene, m: MapView, r: Rect, ink: MapInk = {}) {
  const c = Math.floor(Math.min(r.w - 8, r.h - 40) / Math.max(m.area.w, m.area.h)), x0 = r.x + 4, y0 = r.y + 22, w = c * m.area.w;
  s.text(r.x + 4, r.y + 3, m.area.label ?? 'Map', 13, THEME.dim, { bold: true, w });
  drawMap(s, m, x0, y0, { x: 0, y: 0, cols: m.area.w, rows: m.area.h, c }, ink);
  const n = m.cells.length;
  if (n) { s.text(r.x + 4, y0 + m.area.h * c + 6, `${n} squares mapped; north is up`, 11, THEME.faint, { w: Math.max(w, r.w - 8) }); return; }
  // nothing known: the reason, on the empty map, in the half the party is not in
  const lines = wrapText(m.knowledge.empty ?? '', w - 4 * c, 13), low = m.party ? (m.yUp ? m.party.y >= m.area.h / 2 : m.party.y < m.area.h / 2) : false;
  lines.forEach((l, i) => s.text(x0 + w / 2, y0 + (low ? Math.floor(m.area.h * 0.65) : 2) * c + i * 18, l, 13, THEME.dim, { align: 'center' }));
}

// ---- the full screen

export const MAP_W = 960, MAP_H = 630;
/** squares are drawn at whole multiples of an 8-pixel tile */
export const ZOOMS = [8, 16, 24, 32, 40, 48];
export interface MapUi {
  hover: { x: number; y: number } | null;
  /** index into `ZOOMS`; null = fitted to what is known */
  zoom: number | null;
  /** squares moved from the centred position */
  pan: { x: number; y: number };
  textScale?: number; assist?: boolean;
  /** shown outside the game's own map screen (assist): closing sends nothing */
  local?: boolean;
  /** the title has a walked map beside the game's: the two buttons that change between them (assist) */
  both?: boolean;
  /** the screen's height; 600 = without the message line */
  h?: number;
  message?: { src: string; x: number; y: number; w: number; h: number } | null;
}
export const MAP_AREA: Rect = { x: 16, y: 16, w: 688, h: 568 };
const isWalked = (m: MapView) => m.knowledge.source === 'assist-walked', BAND = 44;
/** where the squares go: a walked map has a band over it that says what it is */
export const mapArea = (m: MapView): Rect => (isWalked(m) ? { ...MAP_AREA, y: MAP_AREA.y + BAND, h: MAP_AREA.h - BAND } : MAP_AREA);

/** the known squares' bounds with the party's, null = nothing to show */
export function knownBounds(m: MapView): { x0: number; y0: number; x1: number; y1: number } | null {
  if (!m.cells.length) return null;
  const xs = m.cells.map(c => c.x), ys = m.cells.map(c => c.y); if (m.party) { xs.push(m.party.x); ys.push(m.party.y); }
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
/** the window of squares for this zoom and pan, and the zoom used: centred on what is known when that fits, else on the party */
export function mapWindow(m: MapView, ui: Pick<MapUi, 'zoom' | 'pan'>, area = mapArea(m)): MapWindow & { zoom: number } {
  const b = knownBounds(m) ?? { x0: 0, y0: 0, x1: 0, y1: 0 }, bw = b.x1 - b.x0 + 3, bh = b.y1 - b.y0 + 3;
  let zoom = ui.zoom ?? ZOOMS.length - 1; if (ui.zoom === null) while (zoom > 0 && (bw * ZOOMS[zoom] > area.w || bh * ZOOMS[zoom] > area.h)) zoom--;
  zoom = Math.max(0, Math.min(ZOOMS.length - 1, zoom));
  const c = ZOOMS[zoom], cols = Math.floor(area.w / c), rows = Math.floor(area.h / c), fits = bw <= cols && bh <= rows;
  const cx = fits || !m.party ? (b.x0 + b.x1) / 2 : m.party.x, cy = fits || !m.party ? (b.y0 + b.y1) / 2 : m.party.y;
  return { zoom, c, cols, rows, x: Math.round(cx - (cols - 1) / 2) + ui.pan.x, y: Math.round(cy - (rows - 1) / 2) + ui.pan.y };
}

/** what stands for what, from the squares on the map now: one row per description */
function legend(m: MapView): { label: string; art?: ArtRef; kind: MapCell['kind'] }[] {
  const seen = new Map<string, { label: string; art?: ArtRef; kind: MapCell['kind'] }>();
  for (const q of m.cells) if (q.tip && !seen.has(q.tip)) seen.set(q.tip, { label: cap(q.tip), art: q.art, kind: q.kind });
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export function composeMap(m: MapView, actions: readonly { id: string }[], ui: MapUi): Scene {
  const H = ui.h ?? MAP_H, scale = ui.textScale ?? 1, walked = isWalked(m), s = new Scene(MAP_W, H), hover = ui.hover, inside = (r: Rect) => !!hover && hover.x >= r.x && hover.y >= r.y && hover.x < r.x + r.w && hover.y < r.y + r.h;
  const close = ui.local ? 'ui:map-close' : m.close && actions.some(a => a.id === m.close) ? `action:${m.close}` : null;
  s.rect(0, 0, MAP_W, H, STONE.back);
  if (close?.startsWith('action:')) s.region(close, 0, 0, MAP_W, 600);   // the game's own way out: a press anywhere
  const A = mapArea(m); plate(s, { x: MAP_AREA.x - 8, y: MAP_AREA.y - 8, w: MAP_AREA.w + 16, h: MAP_AREA.h + 16 }, '#17181b', true, 4);
  if (walked) {
    plate(s, { x: MAP_AREA.x, y: MAP_AREA.y, w: MAP_AREA.w, h: BAND - 6 }, STONE.slot, true);
    s.text(MAP_AREA.x + 10, MAP_AREA.y + 10, 'Assist', 16, STONE.gold, { bold: true });
    const lines = wrapText(m.knowledge.rule.text, MAP_AREA.w - 110, Math.round(12 * scale)), lh = Math.round(14 * scale);
    lines.slice(0, 2).forEach((l, i) => s.text(MAP_AREA.x + 100, MAP_AREA.y + (BAND - 6 - lines.length * lh) / 2 + 1 + i * lh, l, 12, STONE.text));
  }
  const w = mapWindow(m, ui), side = { x: 720, y: 8, w: 232, h: 584 };
  if (m.cells.length) drawMap(s, m, A.x + Math.floor((A.w - w.cols * w.c) / 2), A.y + Math.floor((A.h - w.rows * w.c) / 2), w, { drag: 'pan' });
  else {
    const lines = wrapText(m.knowledge.empty ?? 'There is nothing on this map.', 480, 18), y = A.y + A.h / 2 - lines.length * 13;
    s.icon('map', A.x + A.w / 2 - 28, y - 80, 56, STONE.faint);
    lines.forEach((l, i) => s.text(A.x + A.w / 2, y + i * 26, l, 18, STONE.text, { align: 'center' }));
  }
  plate(s, side);
  s.text(side.x + 14, 22, m.area.label ?? 'Map', 20, STONE.gold, { bold: true, w: side.w - 28 });
  s.text(side.x + 14, 50, m.cells.length ? `${m.cells.length} square${m.cells.length === 1 ? '' : 's'}. North is up.` : 'Nothing to show', 13, STONE.dim);
  s.text(side.x + 14, 70, m.knowledge.recording ? 'Recording as you walk' : 'Not recording', 13, m.knowledge.recording ? '#a9d98e' : STONE.dim);
  if (m.cells.length && !walked && !m.knowledge.viewable) { plate(s, { x: side.x + 14, y: 90, w: 60, h: 22 }, STONE.slot, true); s.text(side.x + 44, 94, 'Assist', 13, STONE.gold, { align: 'center' }); s.text(side.x + 82, 94, 'recorded earlier', 13, STONE.dim, { w: 140 }); }
  if (ui.both && ui.assist) {
    const t = (i: number): Rect => ({ x: side.x + 12 + i * 105, y: 118, w: 99, h: 30 });
    stoneButton(s, t(0), 'ui:map-game', 'Game', 'The map the game itself keeps', { hover: inside(t(0)), on: !walked });
    stoneButton(s, t(1), 'ui:map-walked', 'Walked', 'Assist: the squares you walked, kept by the remake', { hover: inside(t(1)), on: walked });
  }
  const top = ui.both && ui.assist ? 162 : 124;
  legend(m).slice(0, Math.floor((436 - top) / 26)).forEach((q, i) => {
    const y = top + i * 26;
    if (q.art) s.image(artSrc(q.art), 0, 0, q.art.w, q.art.h, side.x + 14, y, q.art.w * 2, q.art.h * 2); else s.rect(side.x + 14, y, 16, 16, KIND_FILL[q.kind]);
    s.text(side.x + 40, y + 1, q.label, 14, STONE.text, { w: side.w - 54 });
  });
  const b = (i: number, n = 1, y = 448): Rect => ({ x: side.x + 12 + i * 70, y, w: 70 * n - 6, h: 38 }), known = m.cells.length > 0;
  stoneButton(s, b(0), known && w.zoom > 0 ? 'ui:zoom-out' : null, '-', 'Smaller', { hover: inside(b(0)) });
  stoneButton(s, b(1), known ? 'ui:zoom-fit' : null, 'Fit', 'Show all that is known', { hover: inside(b(1)) });
  stoneButton(s, b(2), known && w.zoom < ZOOMS.length - 1 ? 'ui:zoom-in' : null, '+', 'Larger; drag the map to move it', { hover: inside(b(2)) });
  const half = (i: number): Rect => ({ x: side.x + 12 + i * 105, y: 494, w: 99, h: 38 });
  stoneButton(s, half(0), 'ui:original', 'Original', 'Show the original screen (F9)', { hover: inside(half(0)) });
  stoneButton(s, half(1), 'ui:assist', ui.assist ? 'Assist on' : 'Assist off', ui.assist ? 'Assist shows what the original game hides. Press to hide it.' : 'The map shows what the original game shows. Press to also show what it hides.', { hover: inside(half(1)), on: ui.assist });
  const cb = b(0, 3, 540); stoneButton(s, cb, close, 'Close', undefined, { hover: inside(cb) });
  if (H > 600) s.rect(0, 600, MAP_W, H - 600, '#000000');
  const msg = ui.message; if (msg && H > 600) s.image(msg.src, msg.x, msg.y, msg.w, msg.h, 0, 603, MAP_W, Math.round((msg.h * MAP_W) / msg.w));
  s.scaleText(scale);
  drawTooltip(s, hover, scale, 13);
  return s;
}
