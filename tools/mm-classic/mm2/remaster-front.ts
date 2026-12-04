/**
 * MM2 remaster mode, the front end and the control room (browser audit 2026-12-05, `mm2-remaster-front-clicks`): these screens are the game's own frame at 2 x
 * in the picture pane, with buttons for what the adapter lists there, so a mouse-only player can play them.
 *
 * - The keys a front-end screen offers are read off its own cells (the routine's picture, `frontScreen` through the presenter; the game's text, read from the
 *   user's executable at run time, shown and never stored) in the game's notation (`frontTokens`): a quoted key `'Z'` or word (`'ESC'`, `'Space'`, `'Return'`),
 *   a range `'A' - 'X'`, a `(Ctrl)` prefix, a bracketed range or pair `(1-8)` / `(Y/N)` / `(ENT)`, and list markers `A-` / `A - ` / `1)` at a field start. A
 *   marker only names a key a range on the same screen offers (so the viewer's item rows `A)` / `1)` are not buttons: the routine reads no such key there).
 * - The roster lists (the roster screen, the viewer's list) are rows in the party pane: the name = the letter (view), and, where the screen offers `(Ctrl)` keys,
 *   an add / remove button (the adapter's `front.ctrl.*`).
 * - Typing (a name at creation or the viewer's rename, the control room's lines) has an on-screen keyboard of the listed keys; it opens by itself where the
 *   screen asks for 'Return' and in the control room, and a button shows or hides it anywhere in the front end. The remaster types nothing itself.
 * - The title: its six menu items as buttons (labels: the overlay's own strings, `Mm2Presenter.menus`), and the menu strip in the frame still takes clicks
 *   (forwarded to the original surface, `ui:frame`).
 * Every region is `action:<id>` of the list legal now, or presentation state (`ui:`), as everywhere in the remaster.
 */
import type { Mm2View } from '../../mm2/remake/engine';
import { Scene, THEME } from '../remaster/scene';
import { actionById, actionForKey } from '../dispatch';
import { drawPanel, drawButton, drawGrid, keyName, cap, type Rect } from '../remaster/widgets';
import type { IconId } from '../remaster/icons';
import type { MmAction } from '../model';

export interface FeToken {
  /** the key's character as the game names it ('A', '1') or a named key ('ESC', 'SPACE', 'ENTER') */
  key: string;
  /** DOM key code (`KeyA`, `Digit1`, `Escape`, `Space`, `Enter`) */
  code: string;
  /** a (Ctrl) key: the control code of the letter */
  ctrl: boolean;
  /** the game's words for it on the screen (shown, never stored) */
  label: string;
  /** where it is drawn (cells); `pic` = a region over it makes sense (a single key or a list marker, not one key of a range) */
  row: number; col: number; len: number; pic: boolean;
  /** a key of a list (a marker inside a range of more than 8 keys: the roster lists) */
  entry: boolean;
  /** the word the screen used for a named key ('RETURN', 'ENT', 'ESC'; '' for a character) */
  word?: string;
}

const NAMED: Record<string, [string, string]> = { ESC: ['ESC', 'Escape'], SPACE: ['SPACE', 'Space'], RETURN: ['ENTER', 'Enter'], ENTER: ['ENTER', 'Enter'], ENT: ['ENTER', 'Enter'] };
function keyOf(k: string): [string, string] | null {
  const u = k.toUpperCase();
  if (NAMED[u]) return NAMED[u];
  if (/^[A-Z]$/.test(u)) return [u, `Key${u}`];
  if (/^[0-9]$/.test(u)) return [u, `Digit${u}`];
  return null;
}
const clean = (s: string) => s.replace(/\.{2,}.*$/, '').replace(/^[\s.\-:=]+/, '').replace(/^(to|for)\s+/i, '').replace(/[\s?)\]]+$/, '').trim();
/** the words after column `from` up to a double blank, a quote, a bracket or the row's end */
function after(line: string, from: number): string {
  const rest = line.slice(from), stop = rest.search(/ {2,}|'|\(|\[/);
  return clean(stop < 0 ? rest : rest.slice(0, stop));
}
/** the words before column `to` back to a double blank, a bracket or the row's start */
function before(line: string, to: number): string {
  const head = line.slice(0, to).replace(/\s+$/, ''), i = Math.max(head.lastIndexOf('  '), head.lastIndexOf('['), head.lastIndexOf(')'));
  return clean(head.slice(i + 1));
}
const span = (a: string, b: string): string[] | null => {
  const lo = a.toUpperCase().charCodeAt(0), hi = b.toUpperCase().charCodeAt(0);
  if (a.length !== 1 || b.length !== 1 || hi < lo || hi - lo > 25) return null;
  return Array.from({ length: hi - lo + 1 }, (_, i) => String.fromCharCode(lo + i));
};

interface Offer { keys: string[]; ctrl: boolean; label: string; row: number; col: number; len: number }
interface Marker { label: string; row: number; col: number; len: number }

/** the keys a front-end screen offers, in screen order (each key and Ctrl key once; the first occurrence wins) */
export function frontTokens(rows: readonly string[]): FeToken[] {
  const offers: Offer[] = [], markers = new Map<string, Marker>();
  rows.forEach((line, row) => {
    // quoted keys, words and ranges, with an optional (Ctrl) prefix: 'Z', 'Space', 'A' - 'X', (Ctrl)-'N', (Ctrl) 'A' - 'X'
    const q = /(\(Ctrl\)[-\s]?)?'([A-Za-z0-9]{1,6})'(?:\s*-\s*'([A-Za-z0-9])')?/g;
    for (let m = q.exec(line); m; m = q.exec(line)) {
      const end = m.index + m[0].length, label = after(line, end) || before(line, m.index);
      const keys = m[3] ? span(m[2], m[3]) : keyOf(m[2]) ? [m[2].toUpperCase()] : null;
      if (keys) offers.push({ keys, ctrl: !!m[1], label, row, col: m.index, len: m[0].length + (m[3] ? 0 : label && after(line, end) ? label.length + 1 : 0) });
    }
    // bracketed: (1-8), (A-G), (Y/N), (ENT), (ESC)
    const b = /\(([A-Za-z0-9])-([A-Za-z0-9])\)|\(([A-Z])\/([A-Z])\)|\((ENT|ESC|RETURN)\)/g;
    for (let m = b.exec(line); m; m = b.exec(line)) {
      const end = m.index + m[0].length, label = after(line, end) || before(line, m.index);
      if (m[1]) { const keys = span(m[1], m[2]); if (keys) offers.push({ keys, ctrl: false, label, row, col: m.index, len: m[0].length }); }
      else if (m[3]) for (const k of [m[3], m[4]]) offers.push({ keys: [k], ctrl: false, label: k === 'Y' ? 'Yes' : k === 'N' ? 'No' : label, row, col: m.index, len: m[0].length });
      else offers.push({ keys: [m[5]], ctrl: false, label, row, col: m.index, len: m[0].length + (after(line, end) ? after(line, end).length + 1 : 0) });
    }
    // list markers at a field start: 'A- name', 'A - name', '1) name' (the character, then a dash or a bracket, then a blank or the row's end)
    const l = /(^|\s)([A-Z0-9])(-| -|\))(?=\s|$)/g;
    for (let m = l.exec(line); m; m = l.exec(line)) {
      const col = m.index + m[1].length, label = after(line, col + 1 + m[3].length);
      if (!markers.has(m[2])) markers.set(m[2], { label, row, col, len: 1 + m[3].length + (label ? label.length + 1 : 0) });
    }
  });
  const out: FeToken[] = [], seen = new Set<string>();
  const push = (t: FeToken) => { const id = `${t.ctrl ? '^' : ''}${t.code}`; if (!seen.has(id)) { seen.add(id); out.push(t); } };
  for (const o of offers) {
    if (o.keys.length === 1) {
      const k = keyOf(o.keys[0])!;
      push({ key: k[0], code: k[1], ctrl: o.ctrl, label: o.label, row: o.row, col: o.col, len: o.len, pic: true, entry: false, word: o.keys[0].length > 1 ? o.keys[0].toUpperCase() : '' });
      continue;
    }
    const marked = o.keys.filter(k => markers.has(k));
    for (const k of o.keys) {
      const mk = markers.get(k), [key, code] = keyOf(k)!;
      if (marked.length) {
        // a range whose keys the screen lists: only the listed keys with something beside them (an empty roster slot or an unoffered class is no button)
        if (!mk?.label) continue;
        const entry = o.keys.length > 8;
        if (o.ctrl) push({ key, code, ctrl: true, label: `${o.label}: ${mk.label}`, row: mk.row, col: mk.col, len: mk.len, pic: false, entry });
        else push({ key, code, ctrl: false, label: mk.label, row: mk.row, col: mk.col, len: mk.len, pic: true, entry });
      } else push({ key, code, ctrl: o.ctrl, label: o.label ? `${o.label} ${key}` : key, row: o.row, col: o.col, len: o.len, pic: false, entry: false });
    }
  }
  return out;
}

/** the listed action a token stands for (null when the adapter does not list it now) */
export function tokenAction(acts: readonly MmAction[], t: FeToken): MmAction | null {
  return t.ctrl ? (/^[A-Z]$/.test(t.key) ? actionById(acts, `front.ctrl.${t.key}`) : null) : actionForKey(acts, t.code);
}

/** the keyboard's keys (DOM codes), in its rows */
export const KEYBOARD: string[][] = [
  [...'QWERTYUIOP'].map(c => `Key${c}`), [...'ASDFGHJKL'].map(c => `Key${c}`).concat(['Backspace']), [...'ZXCVBNM'].map(c => `Key${c}`).concat(['Space', 'Enter', 'Escape']),
  [...'1234567890'].map(c => `Digit${c}`),
];

export interface FrontHost {
  /** the keyboard's state: null = by the screen (open where it asks for typing) */
  keyboard: boolean | null;
  menuLabel(item: string): string;
}
export const PANES_FRONT = { pic: { x: 8, y: 8, w: 640, h: 400 }, party: { x: 656, y: 8, w: 296, h: 392 }, cmd: { x: 8, y: 416, w: 640, h: 176 } } as const;

/** is the keyboard up now */
export function keyboardOpen(h: FrontHost, v: Mm2View, toks: readonly FeToken[]): boolean {
  if (h.keyboard !== null) return h.keyboard;
  return v.mode === 'control' || toks.some(t => t.word === 'RETURN');
}

/**
 * The front end or the control room on the remaster screen. `rows` = the frame's text rows (the presenter's composed text screen).
 */
export function composeFront(h: FrontHost, s: Scene, v: Mm2View, acts: MmAction[], rows: string[]) {
  const P = PANES_FRONT.pic, Q = PANES_FRONT.party, C = PANES_FRONT.cmd;
  s.rect(P.x, P.y, P.w, P.h, '#000000');
  s.image('original', 0, 0, 320, 200, P.x, P.y, 640, 400);
  drawPanel(s, C);
  const inner: Rect = { x: C.x + 10, y: C.y + 28, w: C.w - 20, h: C.h - 36 };
  if (v.mode === 'front' && v.front?.screen === 'title') {
    // the menu strip in the frame still takes clicks (the original surface's own menu: forwarded); the six items as buttons
    s.region('ui:frame', P.x, P.y, P.w, 3 * 22, 'the title\'s menu strip');
    const menu = acts.filter(a => a.id.startsWith('menu.'));
    s.text(C.x + 10, C.y + 8, 'the title\'s menu', 12, THEME.dim, { bold: true });
    drawGrid(s, menu, inner, 3, 40, 8, a => h.menuLabel(a.id.slice(5)) || cap(a.label), () => undefined);
    drawPanel(s, Q);
    s.text(Q.x + 10, Q.y + 30, 'pick a menu item below', 12, THEME.faint, { w: Q.w - 20 });
    return;
  }
  const toks = v.mode === 'front' ? frontTokens(rows) : [];
  const kb = keyboardOpen(h, v, toks);
  // the keys offered in the frame, clickable where the game drew them (2 x: a cell is 16 x 16, row 0 is screen line 8)
  const bound = toks.map(t => ({ t, a: tokenAction(acts, t) })).filter((q): q is { t: FeToken; a: MmAction } => !!q.a);
  for (const { t, a } of bound) if (t.pic) s.region(`action:${a.id}`, P.x + t.col * 16, P.y + 16 + t.row * 16, Math.min(t.len, 40 - t.col) * 16, 16, `${t.label || t.key} (${keyName(a.keys[0]) || (t.ctrl ? `Ctrl-${t.key}` : t.key)})`);
  // the lists: one row per entry, the name = the view key, and the screen's (Ctrl) key beside it
  drawPanel(s, Q, v.mode === 'control' ? 'Control room' : bound.some(q => q.t.entry) ? 'Roster' : undefined);
  const entries = bound.filter(q => q.t.entry && !q.t.ctrl), ctrls = new Map(bound.filter(q => q.t.entry && q.t.ctrl).map(q => [q.t.key, q]));
  const rh = Math.max(16, Math.min(30, Math.floor((Q.h - 30) / Math.max(1, entries.length))));
  entries.forEach(({ t, a }, i) => {
    const y = Q.y + 24 + i * rh, c = ctrls.get(t.key);
    drawButton(s, a, Q.x + 6, y, c ? Q.w - 112 : Q.w - 12, rh - 2, undefined, `${t.key}  ${t.label}`, { hint: '' });
    if (c) drawButton(s, c.a, Q.x + Q.w - 102, y, 96, rh - 2, undefined, 'add / remove', { hint: '' });
  });
  if (!entries.length) s.text(Q.x + 10, Q.y + 30, v.mode === 'control' ? 'type with the keyboard below' : 'the keys this screen offers are below', 12, THEME.faint, { w: Q.w - 20 });
  // the keyboard switch
  const kx = C.x + C.w - 128, ky = C.y + 4;
  s.rect(kx, ky, 120, 20, kb ? THEME.buttonHi : THEME.button, kb ? THEME.accent : THEME.border);
  s.text(kx + 60, ky + 4, kb ? 'hide keyboard' : 'keyboard', 11, THEME.text, { align: 'center' });
  s.region('ui:keyboard', kx, ky, 120, 20, kb ? 'hide the on-screen keyboard' : 'show an on-screen keyboard (the keys the screen reads)');
  if (kb) {
    s.text(C.x + 10, C.y + 8, v.mode === 'control' ? 'the room reads typed lines' : 'type', 12, THEME.dim, { bold: true });
    const bw = 56, bh = 30, gap = 4;
    KEYBOARD.forEach((row, r) => row.forEach((code, i) => {
      const a = actionForKey(acts, code);
      const label = code === 'Backspace' ? 'Delete' : code === 'Space' ? 'Space' : code === 'Enter' ? 'Enter' : code === 'Escape' ? 'Esc' : keyName(code);
      drawButton(s, a, inner.x + i * (bw + gap) + (r === 1 ? 14 : r === 2 ? 28 : 0), inner.y + r * (bh + gap), bw, bh, undefined, label, { hint: '' });
    }));
    return;
  }
  // the offered keys that are not list rows, then the common ones (every key still works on the keyboard)
  const list: { a: MmAction; label: string }[] = [], seen = new Set<string>();
  for (const { t, a } of bound) if (!t.entry && !seen.has(a.id)) { seen.add(a.id); list.push({ a, label: cap(t.ctrl ? t.label : (t.label || t.key).toLowerCase()) }); }
  for (const code of ['Escape', 'Enter', 'Space']) {
    const a = actionForKey(acts, code);
    if (a && !seen.has(a.id)) { seen.add(a.id); list.push({ a, label: code === 'Escape' ? 'Back' : code === 'Space' ? 'Continue' : 'Enter' }); }
  }
  s.text(C.x + 10, C.y + 8, 'the keys this screen offers', 12, THEME.dim, { bold: true });
  const labels = new Map(list.map(q => [q.a.id, q.label]));
  const icon = (id: string): IconId | undefined => (/Escape$/.test(id) ? 'x' : /Enter$/.test(id) ? 'check' : undefined);
  drawGrid(s, list.map(q => q.a), inner, 4, 26, 5, a => labels.get(a.id) ?? a.label, icon);
}
