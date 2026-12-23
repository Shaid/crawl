/**
 * MM2 remaster mode, the automap panel (docs/mm-classic-ui-design.md 3.4 / section 4, phase A2 round 2). Presentation only: it draws what the game's own auto-map
 * screen M (CODE+0x223A, game-rules 25.5) would show from the same memory, through the additive `view().automap` (the marks A4-20300 the view redraw sets when
 * a member has skill 3, and the screen's visual page A4-21946). Only marked squares are drawn, with their walls and doors indoors (the routine draws walls
 * only indoors); the party arrow on its square. Row 0 is the south edge (the routine's y runs up from 0xAC), so north is up. A marked square is a `ui:` region
 * with its position as a tooltip; an unmarked one has no region (a click there does nothing).
 * A wall with a torch is drawn as a wall unless assist is on: the game's M screen draws both with the same tile (the tile table A4-30254 and the west wall's
 * A4-30158 give code 3 the tile of code 1, checked on the user's file in `assist.test.ts`). The screen number is assist too.
 */
import type { Mm2View } from '../../mm2/remake/engine';
import { Scene, THEME } from '../remaster/scene';

const WALL = ['open', 'wall', 'door', 'torch wall'];
const ARROW = ['up', 'right', 'down', 'left'] as const;

/** the marked squares of the current screen */
export function seenCount(v: Mm2View): number {
  return (v.automap?.seen ?? []).reduce((n, row) => { let c = 0; for (let x = 0; x < 16; x++) if (row & (1 << x)) c++; return n + c; }, 0);
}
export const isSeen = (v: Mm2View, x: number, y: number) => !!((v.automap?.seen[y] ?? 0) & (1 << x));

/** draw the 16 x 16 map with its top-left at (x0, y0), `c` pixels a square */
export function drawAutomap(s: Scene, v: Mm2View, x0: number, y0: number, c: number, assist = false) {
  const am = v.automap;
  s.rect(x0 - 2, y0 - 2, 16 * c + 4, 16 * c + 4, '#0b0d12', THEME.border);
  for (let i = 1; i < 16; i++) { s.rect(x0 + i * c, y0, 1, 16 * c, '#161a22'); s.rect(x0, y0 + i * c, 16 * c, 1, '#161a22'); }
  if (!am) return;
  const wallC = '#d8cfbf', doorC = THEME.accent, t = Math.max(2, Math.round(c / 8));
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    if (!isSeen(v, x, y)) continue;
    const px = x0 + x * c, py = y0 + (15 - y) * c, b = am.cells[y * 16 + x] ?? 0;
    s.rect(px + 1, py + 1, c - 1, c - 1, v.outdoor ? '#2c4a33' : '#39414f');
    let tip = `square (${x}, ${y})`;
    if (!v.outdoor) {
      // the visual byte: W bits 0-1, S 2-3, E 4-5, N 6-7 (0 open, 1 wall, 2 door, 3 wall with a torch)
      const seen = (code: number) => (code === 3 && !assist ? 1 : code);
      const f = { n: seen((b >> 6) & 3), e: seen((b >> 4) & 3), s: seen((b >> 2) & 3), w: seen(b & 3) };
      const edge = (code: number, ex: number, ey: number, ew: number, eh: number) => {
        if (!code) return;
        s.rect(ex, ey, ew, eh, code === 2 ? doorC : wallC);
        if (code === 3) s.rect(ex + ew / 2 - t, ey + eh / 2 - t, 2 * t, 2 * t, THEME.warn);
      };
      edge(f.n, px, py, c + 1, t); edge(f.s, px, py + c + 1 - t, c + 1, t); edge(f.w, px, py, t, c + 1); edge(f.e, px + c + 1 - t, py, t, c + 1);
      tip += `: north ${WALL[f.n]}, east ${WALL[f.e]}, south ${WALL[f.s]}, west ${WALL[f.w]}`;
    }
    s.region(`ui:map.${x}.${y}`, px, py, c, c, tip);
  }
  // the party: an arrow by facing on its square (the routine draws it with its tiles 0x20..0x23 whether the square is marked or not)
  const px = x0 + v.pose.x * c, py = y0 + (15 - v.pose.y) * c;
  s.rect(px + 1, py + 1, c - 1, c - 1, '#00000088', THEME.accent, 2);
  s.icon(ARROW[v.pose.facing & 3], px + 2, py + 2, c - 3, THEME.accent);
}

/** the map panel with its legend in `r` (the picture pane in the M routine's wait, or the left of it in explore) */
export function automapPanel(s: Scene, v: Mm2View, r: { x: number; y: number; w: number; h: number }, assist = false) {
  const c = Math.floor(Math.min(r.w - 8, r.h - 40) / 16);
  const x0 = r.x + 4, y0 = r.y + 22;
  s.text(r.x + 4, r.y + 3, assist ? `Map of screen ${v.pose.screen}` : 'Map', 13, THEME.dim, { bold: true, w: 16 * c });
  drawAutomap(s, v, x0, y0, c, assist);
  const n = seenCount(v);
  s.text(r.x + 4, y0 + 16 * c + 6, n ? `${n} squares mapped; north is up` : 'nothing marked here: the game marks squares only while a member has its skill 3', 11, THEME.faint, { w: Math.max(16 * c, r.w - 8) });
}
