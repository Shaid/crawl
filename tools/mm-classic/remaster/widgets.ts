/**
 * The remaster's title-blind widgets (docs/mm-classic-ui-design.md section 4), shared by the MM2 (phase A2) and MM1 (phase C2) composers: panels, buttons for
 * listed actions, button grids, the tooltip, key names for hints, and the pointer core (press / release / drag over the scene's regions). A button for an
 * action that is not listed now is drawn greyed with no region, so a click can never send what a key could not. Nothing here knows a title.
 */
import type { MmAction } from '../model';
import { actionById } from '../dispatch';
import type { IconId } from './icons';
import { Scene, THEME, SW, SH, textW, wrapText, type Region } from './scene';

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
export function drawButton(s: Scene, a: MmAction | null, x: number, y: number, w: number, h: number, icon: IconId | undefined, label: string, o: { hint?: string; big?: boolean } = {}) {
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
export function drawGrid(s: Scene, list: MmAction[], r: Rect, cols: number, bh: number, gap: number, label: (a: MmAction) => string, icon: (id: string) => IconId | undefined) {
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

/** the tooltip of the region under the pointer, at the text size `scale` */
export function drawTooltip(s: Scene, h: { x: number; y: number } | null, scale = 1) {
  const r = h ? s.at(h.x, h.y) : null;
  if (!h || !r?.tip) return;
  const size = Math.round(12 * scale), lh = Math.round(15 * scale);
  const lines = wrapText(r.tip, Math.round(280 * scale), size).slice(0, 6), w = Math.max(...lines.map(l => textW(l, size))) + 14, ht = lines.length * lh + 10;
  const x = Math.min(SW - w - 4, h.x + 14), y = h.y + 18 + ht > SH ? h.y - ht - 6 : h.y + 18;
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

export interface PointerIn { type: 'down' | 'up' | 'move'; x: number; y: number; button: 'left' | 'middle' | 'right' }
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
export function regionActions(id: string | null, acts: readonly MmAction[]): string[] {
  if (!id) return [];
  const ids = id.startsWith('action:') ? [id.slice(7)] : id.startsWith('seq:') ? id.slice(4).split('|') : [];
  return ids.every(i => actionById(acts, i)) ? ids : [];
}
