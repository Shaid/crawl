/**
 * The shared kit's title-blind widgets (docs/remake-game-view-plan.md; first written for the MM remasters, docs/mm-classic-ui-design.md section 4): panels, buttons for
 * listed actions, button grids, the tooltip, key names for hints, and the pointer core (press / release / drag over the scene's regions). A button for an
 * action that is not listed now is drawn greyed with no region, so a click can never send what a key could not. Nothing here knows a title.
 */
import type { ArtRef, UiAction } from '../model';
import { actionById } from '../actions';
import type { IconId } from './icons';
import { Scene, THEME, textW, wrapText, type Region } from './scene';

export type Rect = { x: number; y: number; w: number; h: number };

/** the game's keys as short names for button hints */
export function keyName(code: string | undefined): string {
  if (!code) return '';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return code.slice(6);
  return ({ ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc', Enter: 'Enter', Space: 'Space', Backspace: 'Bksp', NumpadEnter: 'Enter' } as Record<string, string>)[code] ?? code;
}
export const cap = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);

export function drawPanel(s: Scene, p: Rect, title?: string) {
  s.rect(p.x, p.y, p.w, p.h, THEME.panel, THEME.border);
  if (title) s.text(p.x + 8, p.y + 5, title, 12, THEME.dim, { bold: true });
}

/** a button for a listed action (greyed with no region when it is not legal now) */
export function drawButton(s: Scene, a: UiAction | null, x: number, y: number, w: number, h: number, icon: IconId | undefined, label: string, o: { hint?: string; big?: boolean } = {}) {
  const on = !!a;
  s.rect(x, y, w, h, on ? THEME.button : THEME.panel, on ? THEME.border : '#2a2e38');
  const col = on ? THEME.text : THEME.disabled, hint = o.hint ?? keyName(a?.keys[0]);
  if (o.big && icon) {
    s.icon(icon, x + (w - 30) / 2, y + 7, 30, on ? THEME.accent : THEME.disabled);
    s.text(x + w / 2, y + h - 30, label, 11, col, { align: 'center', w: w - 4 });
    if (hint) s.text(x + w / 2, y + h - 16, hint, 10, on ? THEME.dim : THEME.disabled, { align: 'center' });
  } else {
    let tx = x + 8;
    if (icon) { s.icon(icon, x + 6, y + (h - 18) / 2, 18, on ? THEME.accent : THEME.disabled); tx = x + 30; }
    const hw = hint ? Math.min(textW(hint, 10) + 6, 48) : 0;
    s.text(tx, y + (h - 12) / 2, label, 12, col, { w: x + w - tx - hw - 4 });
    if (hint) s.text(x + w - 5, y + (h - 10) / 2, hint, 10, on ? THEME.dim : THEME.disabled, { align: 'right' });
  }
  if (a) s.region(`action:${a.id}`, x, y, w, h, hint ? `${label} (${hint})` : label);
}

/** buttons for `list` in a grid inside `r`; returns the count drawn */
export function drawGrid(s: Scene, list: UiAction[], r: Rect, cols: number, bh: number, gap: number, label: (a: UiAction) => string, icon: (id: string) => IconId | undefined) {
  const bw = Math.floor((r.w - (cols - 1) * gap) / cols), rows = Math.max(1, Math.floor((r.h + gap) / (bh + gap)));
  const shown = list.slice(0, cols * rows);
  shown.forEach((a, i) => drawButton(s, a, r.x + (i % cols) * (bw + gap), r.y + Math.floor(i / cols) * (bh + gap), bw, bh, icon(a.id), label(a)));
  return shown.length;
}

/** the assist switch drawn as a small button with its `ui:assist` region (presentation only: what the screen shows, never what a key sends) */
export function drawAssistSwitch(s: Scene, on: boolean, x: number, y: number) {
  s.rect(x, y, 68, 18, on ? THEME.buttonHi : THEME.button, on ? THEME.accent : THEME.border);
  s.text(x + 34, y + 4, on ? 'assist on' : 'assist off', 10, on ? THEME.accent : THEME.dim, { align: 'center' });
  s.region('ui:assist', x, y, 68, 18, on ? 'assist is on: the screen shows information the original game hides (view only); click to hide it'
    : 'assist is off: the screen shows what the original game shows; click to also show what it hides, such as monster hit points (view only)');
}

/** the message pane's lines at the text size `scale`, wrapped for that size (so they stay inside the pane) */
export function drawLog(s: Scene, p: Rect, texts: string[], scale: number) {
  const size = Math.round(11 * scale), lh = Math.round(13 * scale);
  const lines: string[] = [];
  for (const t of texts) lines.push(...wrapText(t, p.w - 16, size));
  lines.slice(-Math.floor((p.h - 30) / lh)).forEach((l, i) => s.text(p.x + 8, p.y + 26 + i * lh, l, size, THEME.text, { fixed: true }));
}

/** the tooltip of the region under the pointer, at the text size `scale`; `px` = the size at scale 1 (13 fits `charW`'s whole-pixel width best) */
export function drawTooltip(s: Scene, h: { x: number; y: number } | null, scale = 1, px = 12) {
  const r = h ? s.at(h.x, h.y) : null;
  if (!h || !r?.tip) return;
  const size = Math.round(px * scale), lh = Math.round((px + 3) * scale);
  const lines = wrapText(r.tip, Math.round(280 * scale), size).slice(0, 6), w = Math.max(...lines.map(l => textW(l, size))) + 14, ht = lines.length * lh + 10;
  const x = Math.min(s.w - w - 4, h.x + 14), y = h.y + 18 + ht > s.h ? h.y - ht - 6 : h.y + 18;
  s.rect(x, y, w, ht, THEME.tipBg, THEME.accent);
  lines.forEach((l, i) => s.text(x + 7, y + 6 + i * lh, l, size, THEME.text, { fixed: true }));
}

/** condition pills ('good' when none) */
export function drawPills(s: Scene, names: string[], x: number, y: number, w: number) {
  const list = names.length ? names : ['good'];
  let cx = x;
  for (const n of list) {
    const tw = textW(n, 11) + 10;
    if (cx + tw > x + w) break;
    const bad = n !== 'good';
    s.rect(cx, y, tw, 15, bad ? '#3a1d1d' : '#1d3a24', bad ? THEME.bad : THEME.good);
    s.text(cx + 5, y + 2, n, 11, bad ? '#f2b8b5' : '#b5f2c0');
    cx += tw + 4;
  }
}

export interface PointerIn { type: 'down' | 'up' | 'move'; x: number; y: number; button: 'left' | 'middle' | 'right'; touch?: boolean; shift?: boolean }
/** what a released pointer did: nothing, a click on a region (the same region pressed and released), or a drag's payload dropped on a `drop:` target (or none) */
export type Release = { kind: 'none' } | { kind: 'click'; region: Region } | { kind: 'drop'; payload: string; target: string | null };

/**
 * The pointer core over the last composed scene: hover for tooltips, a click = press and release on the same region, a drag starts on a region carrying a
 * `drag` payload and moves more than 6 px; drop targets (`drop:`) are only hit by a drag. The composer maps the result to actions.
 */
export class PointerCore {
  scene = new Scene();
  hover: { x: number; y: number } | null = null;
  drag: { payload: string; x0: number; y0: number; x: number; y: number; active: boolean } | null = null;
  private down: Region | null = null;

  topRegion(x: number, y: number): Region | null {
    for (let i = this.scene.regions.length - 1; i >= 0; i--) {
      const r = this.scene.regions[i];
      if (!r.id.startsWith('drop:') && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h) return r;
    }
    return null;
  }
  reset() { this.drag = null; this.down = null; this.hover = null; }

  /** feed one pointer event; a release returns what happened (press / move return 'none') */
  feed(e: PointerIn): Release {
    if (e.type === 'move') {
      this.hover = { x: e.x, y: e.y };
      if (this.drag) { this.drag.x = e.x; this.drag.y = e.y; if (Math.hypot(e.x - this.drag.x0, e.y - this.drag.y0) > 6) this.drag.active = true; }
      return { kind: 'none' };
    }
    if (e.button !== 'left') return { kind: 'none' };
    if (e.type === 'down') {
      this.down = this.topRegion(e.x, e.y);
      this.drag = this.down?.drag ? { payload: this.down.drag, x0: e.x, y0: e.y, x: e.x, y: e.y, active: false } : null;
      return { kind: 'none' };
    }
    const d = this.drag, down = this.down;
    this.drag = null; this.down = null;
    if (d?.active) return { kind: 'drop', payload: d.payload, target: this.scene.at(e.x, e.y, 'drop:')?.id ?? null };
    const up = this.topRegion(e.x, e.y);
    if (!down || !up || up.id !== down.id) return { kind: 'none' };
    return { kind: 'click', region: up };
  }
}

/** a region id's actions, each checked against the list legal now (`action:<id>` one, `seq:<a>|<b>` in order; anything else none) */
export function regionActions(id: string | null, acts: readonly UiAction[]): string[] {
  if (!id) return [];
  const ids = id.startsWith('action:') ? [id.slice(7)] : id.startsWith('seq:') ? id.slice(4).split('|') : [];
  return ids.every(i => actionById(acts, i)) ? ids : [];
}

/** the picture name a back end resolves an `ArtRef` by: one frame of a title's atlas, as its own picture */
export const artSrc = (a: ArtRef) => `art:${a.atlas}/${a.frame}`;
export function parseArt(src: string): { atlas: string; frame: string } | null {
  const m = /^art:([^/]+)\/(.+)$/.exec(src);
  return m ? { atlas: m[1], frame: m[2] } : null;
}
/** art centred in a rectangle at the largest whole scale up to `max` (pixel art stays square) */
export function drawArt(s: Scene, a: ArtRef, r: Rect, max = 4) {
  const k = Math.max(1, Math.min(max, Math.floor(r.w / a.w), Math.floor(r.h / a.h)));
  s.image(artSrc(a), a.x ?? 0, a.y ?? 0, a.w, a.h, r.x + Math.floor((r.w - a.w * k) / 2), r.y + Math.floor((r.h - a.h * k) / 2), a.w * k, a.h * k);
}

/** the stone look of the shared in-game screens (after the bevelled grey panels of the early nineties' dungeon crawlers); slot interiors are the dark grey most item art is drawn for */
export const STONE = {
  back: '#2b2c30', face: '#4e5056', light: '#84878f', dark: '#1b1c1f', slot: '#222222', slotOff: '#303136',
  text: '#f0ede4', dim: '#c3c1b8', faint: '#9b9a94', gold: '#e8b84a', hp: '#c8433a', energy: '#d08a35', food: '#6fae4a', bad: '#f0928a', good: '#a9d98e',
};
/** a screen composed in the older dark theme (`THEME`) shown in the stone screens' colours: only colours change, so a title's screens match while it moves to the shared ones */
const TO_STONE: Record<string, string> = {
  [THEME.bg]: STONE.back, [THEME.panel]: STONE.face, [THEME.panel2]: '#3a3c42', [THEME.border]: '#84878f', [THEME.text]: STONE.text, [THEME.dim]: STONE.dim, [THEME.faint]: STONE.faint, [THEME.accent]: STONE.gold,
  [THEME.good]: STONE.good, [THEME.bad]: STONE.bad, [THEME.hp]: STONE.hp, [THEME.button]: '#62656d', [THEME.buttonHi]: STONE.slot, [THEME.disabled]: '#8a8c92', '#2a2e38': '#3a3c42', '#15181f': STONE.slot,
};
export function stoneColours(s: Scene) {
  const c = (q: string) => TO_STONE[q] ?? q;
  for (const o of s.ops) { if (o.op === 'rect') { if (o.fill) o.fill = c(o.fill); if (o.stroke) o.stroke = c(o.stroke); } else if (o.op === 'text' || o.op === 'icon') o.color = c(o.color); }
}
/** a raised (or, `sunk`, let-in) stone plate */
export function plate(s: Scene, r: Rect, fill = STONE.face, sunk = false, lw = 2) {
  const [a, b] = sunk ? [STONE.dark, STONE.light] : [STONE.light, STONE.dark];
  s.rect(r.x, r.y, r.w, r.h, fill);
  s.rect(r.x, r.y, r.w, lw, a); s.rect(r.x, r.y, lw, r.h, a);
  s.rect(r.x, r.y + r.h - lw, r.w, lw, b); s.rect(r.x + r.w - lw, r.y, lw, r.h, b);
}
/** a stone button for a region the caller names (`action:` / `ui:`) */
export function stoneButton(s: Scene, r: Rect, region: string | null, label: string, tip?: string, o: { hover?: boolean; on?: boolean } = {}) {
  plate(s, r, o.hover && region ? '#62656d' : STONE.face, !!o.on);
  s.text(r.x + r.w / 2, r.y + (r.h - 14) / 2, label, 14, region ? (o.on ? STONE.gold : STONE.text) : STONE.faint, { bold: true, align: 'center' });
  if (region) s.region(region, r.x, r.y, r.w, r.h, tip);
}

/** a bar let into the stone, filled to `cur / max` */
export function stoneGauge(s: Scene, r: Rect, cur: number, max: number, color: string) {
  s.rect(r.x, r.y, r.w, r.h, '#141416', STONE.dark);
  const f = Math.max(0, Math.min(1, cur / max)); if (f <= 0) return;
  const w = Math.max(1, Math.round((r.w - 2) * f)); s.rect(r.x + 1, r.y + 1, w, r.h - 2, color); s.rect(r.x + 1, r.y + 1, w, 2, '#ffffff40');
}
