/**
 * Wizardry 6 (Amiga): the exploration options menu (game-rules section 30, pass 25). Original TypeScript derived from the disassembly only, diffed
 * against the game under Unicorn (oracle/options.py -> oracle/options-vectors.json, __tests__/options.test.ts): the picture and the click regions at
 * every input wait, the final picture, the generator, the log, the party records, the party effects, the globals, the clock, the configuration
 * block, the encounter word.
 *
 *  - `optionsMenu`: LAB_0898 (CODE+0x138ce), opened by the exploration command window's region 4 (or its key): the command window deferred, a
 *    window (0, 19, 19, 5; priority 20; border -4), the row-18 title 0x7d2, the nine items 0x7d5..0x7dd (ORDER, item 5, only with two members or
 *    more) through the list menu LAB_07D2, then the item's routine:
 *      0 LAB_06D1 (CODE+0xee54) + the timer tick LAB_07A0(1)       1 the member pick 0x7ea; state 0x11 (LAB_1294, CODE+0x30b50, via the main loop)
 *      2 the member pick 0x7ed, the gate LAB_081A; state 0x13       3 the same with 0x7ef and record +428 > 0; state 0x14
 *      4 LAB_071B (CODE+0xfee4) + LAB_07A0(1)                       5 LAB_07EF (CODE+0x11eea)
 *      6 LAB_0808 (rest-screen.ts over itemuse.ts); interrupted: the encounter pick (randenc.ts) into the word at A4-18306, state 10
 *      7 `diskMenu` (LAB_0890)                                       8 nothing
 *    States 0x11 / 0x13 / 0x14 also set A4-18608 = 5 and tick the timers once.
 *  - `listMenu`: LAB_07D2(win, base, flags, x0, y0, colStep, rows, colour, cancel) (CODE+0x1188a): the enabled items of `flags` (1 = shown,
 *    -1 = end) column by column (`rows` to a column, `colStep` apart), each a click region; cursor keys move a highlight (keyboard mode), Return
 *    or a click chooses. Returns the item's index in `flags`, or -1 (cancel row; not used by these callers).
 *  - `memberPick`: LAB_0768(msg, flag) (CODE+0x10afc): 0 at once for a party of one; else a window (0, 19, 19, 5; 25; -4) of names, the prompt on
 *    row 18 and (flag 1) a cancel cell; -1 = cancelled.
 *  - `canAct`: LAB_081A (CODE+0x12676): condition +417, timers +292 / +293 all 0; else sound 0.
 *  - `diskMenu`: LAB_0890 (CODE+0x13782): a window (0, 19, 40, 5; 20; -1), the row-18 line 0x898, six items 0x899..0x89e (item 3 never shown):
 *    0 save (LAB_0870, savegame.ts: a `save` wait), 1 save then state 7 when it did not return -1, 2 state 7, 4 `configMenu` and
 *    the DISK menu again, 5 back.
 *  - `configMenu`: LAB_082B (CODE+0x12860): rows 0..4 (labels 0x8fc..0x900; values by LAB_0820): the sound setting A4-29902 (0..5, text
 *    0x92e + v), the delay A4-29901 (0..255, a refusal sound past the ends; copied to A4-18602), A4-29899 (0..2, text 0x935 + v), the input
 *    mode A4-29898 (0..1, 0x938 + v), A4-29897 (fixed, 0x93b + v); rows 5..7 = the strings A4-29922 (edited with the line editor JT -32352: not
 *    ported, logged), A4-29982, A4-29962 (fixed). Left / right change the value, up / down move (row -1 = the exit cell on row 18). On leaving
 *    after a change the 0x19e bytes at A4-30310 are written back to the scenario header file (`write`), A4-18602 = the delay, and the input mode
 *    is applied when the machine has a mouse (A4-18600 bit 12): A4-18598 = 1 with the pointer on, else 0 with it off.
 *  - the input wait LAB_0798 (CODE+0x1120c): keys through A4-10874 (message 0x7d1's six characters), clicks in mouse mode through the regions; a
 *    click that misses (or any click in keyboard mode) runs the idle step (torch frame and view redraw every tenth pass, else LAB_072B's ambient
 *    sound with chance 1 in 40).
 *
 * Routines not ported here are left as logged calls (`fx`): 'LAB_06D1' (SEARCH), 'LAB_071B' (OPEN), 'LAB_07EF' (ORDER), 'LAB_0808' (REST: a
 * `rest` wait the caller answers with the rest screen's result, rest-screen.ts), 'LAB_0870' (save: a `save` wait, savegame.ts), 'jt-32352' (the line editor), 'write'.
 */
import type { Effect } from './combat';
import type { W6Bytes } from './combat-screen';
import { blankLine } from './combat-screen';
import type { W6Screen, W6Win, W6PlayWindows } from './screen';
import { printMessage } from './screen';
import { stripMessage } from './msgwin';
import { MD, regionsOf, hitRegion, type MenuInput } from './combat-menu';
import { tickTimers } from './itemuse';
import { encounterGroup, encounterMonster } from './randenc';
import type { Ctx } from './planner';
import { findEntity, markFired } from './entities';
import { gateBars, resolveRegion } from './entities2';
import { clearPair } from './thief';
import { setBit, setField } from './scripted';
import { getField } from './randenc';

const s16 = (v: number) => (v << 16) >> 16;
const trunc = Math.trunc;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');

/** A4 displacements */
export const OD = {
  keys: -10874, state: -18610, state2: -18608, member: -15304, flag10890: -10890, torch: -11736, tick: -11722, delay: -18602,
  sound: -29902, delayByte: -29901, level: -29899, input: -29898, gmode: -29897, drive1: -29922, drive2: -29982, drive3: -29962,
  hdr: -30310, mousePresent: -18600, region: -18330, encPtr: -18306, k15100: -15100, k15128: -15128,
  maze: -18462, ents: -18458, cursor: -18148, px: -18334, py: -18332, facing: -18328, lvl: -18340, delayWord: -18604, moved: -10896,
  treasure: -15296, party: -15306, orderA: -15330, orderB: -15318, picks: -10916, trans: -18290,
} as const;
/** message ids */
export const OPT_MSG = {
  keys: 0x7d1, title: 0x7d2, items: 0x7d5, review: 0x7ea, tile: 0x7eb, text: 0x7ec, spell: 0x7ed, use: 0x7ef,
  disk: 0x898, diskItems: 0x899, confLabels: 0x8fc, conf5: 0x901, conf6: 0x902, confTitle: 0x903, exitTile: 0x904, exitText: 0x905,
} as const;
/** the main menu's items as LAB_0898's jump table runs them */
export const OPT = { search: 0, review: 1, spell: 2, use: 3, open: 4, order: 5, rest: 6, disk: 7, exit: 8 } as const;
/** the configuration block's size (LAB_082B's write) */
export const HDR_SIZE = 0x19e;

export interface OptWait {
  kind: 'input' | 'rest' | 'save' | 'lock' | 'force';
  /** which routine waits: the main menu (LAB_0898's LAB_07D2), the DISK menu (LAB_0890's), the member pick LAB_0768, the configuration LAB_082B, a puzzle's list (puzzles.ts) */
  prompt: 'menu' | 'disk' | 'pick' | 'config' | 'rest' | 'save' | 'lock' | 'force' | 'puzzle';
  regions: [number, number, number, number][];
  /** `lock` / `force`: the member and the door's entity slot */
  who?: number; idx?: number;
  /** for a screen that offers the answers itself (view only, nothing of the game reads it): what each region stands for (an item of the list, a row, a member; -1 = none),
   *  the message the question is, and the entry the keyboard's cursor is on (absent while the pointer is used) */
  items?: readonly number[]; ask?: number; at?: number;
}
/** inputs: keys and clicks; a `rest` / `save` wait takes `{ pick: value }` (LAB_0808's / LAB_0870's return value) */
export type OptInput = MenuInput;
export type OptGen<T> = Generator<OptWait, T, OptInput>;

export interface OptCtx {
  s: W6Screen; ws: W6PlayWindows; m: W6Bytes; a4: number;
  msg(id: number): string | undefined;
  random(n: number): number;
  fx: Effect[];
  /** LAB_0632's start region for the resolver: the game hands LAB_045D an uninitialised local (the oracle records it); default the party's region */
  junk?: () => number;
  /** items still reported as logged calls (the pass-25 vectors, recorded with these routines stubbed) */
  stub?: ReadonlySet<'search' | 'open' | 'order'>;
}

const G = (c: Pick<OptCtx, 'a4'>, d: number) => c.a4 + d;
const W = (c: OptCtx, d: number) => s16(c.m.u16(G(c, d)));
const P = (c: OptCtx, i: number) => c.a4 - 17922 + s16(i) * 0x1b0;
const bytes = (s: string | undefined) => { const b = Uint8Array.from(s ?? '', (ch) => ch.charCodeAt(0) & 0xff); const z = b.indexOf(0); return z < 0 ? b : b.subarray(0, z); };
function cstr(m: W6Bytes, a: number, max = 256): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < max; i++) { const v = m.u8(a + i); if (!v) break; out.push(v); }
  return Uint8Array.from(out);
}
/** LoadMessage (CODE+0x872): 79 characters at most; a missing id sets A4-22718 */
export function load(c: Pick<OptCtx, 'm' | 'a4' | 'msg'>, id: number): Uint8Array {
  const t = c.msg(id & 0xffff);
  if (t === undefined) { c.m.w16(G(c, -22718), 1); return new Uint8Array(0); }
  c.m.w16(G(c, -22718), 0);
  return bytes(t).subarray(0, 79);
}
const sound = (c: OptCtx, n: number) => c.fx.push(['jt-32634', hex16(n)]);
function region(c: OptCtx, k: number, x0: number, y0: number, x1: number, y1: number): void {
  const a = G(c, MD.regions) + 4 * s16(k);
  c.m.w8(a, x0); c.m.w8(a + 1, y0); c.m.w8(a + 2, x1); c.m.w8(a + 3, y1);
}
const ctxOf = (c: OptCtx): Ctx => ({ m: c.m, a4: c.a4, rng: { random: (n: number) => c.random(n) } }) as unknown as Ctx;

/** LAB_0798(keys, regions) (CODE+0x1120c): the index of a key in A4-10874, or (mouse mode) of the region clicked (A4-18596 = 1) */
function* input(c: OptCtx, prompt: OptWait['prompt'], note?: Pick<OptWait, 'items' | 'ask' | 'at'>): OptGen<number> {
  const { m } = c;
  m.w16(G(c, MD.clicked), 0);
  for (;;) {
    const inp = yield { kind: 'input', prompt, regions: regionsOf(m, c.a4), ...note, ...(note && W(c, MD.mouse) !== 0 ? { at: undefined } : {}) };
    if ('key' in inp) {
      let k = inp.key & 0xff;
      if (k >= 0x61 && k < 0x80) k &= 0xdf;
      for (let j = 0; j < 256; j++) {
        const b = m.u8(G(c, OD.keys) + j);
        if (!b) break;
        if (b === k) return j;
      }
      continue;
    }
    if ('click' in inp) {
      m.w16(G(c, MD.click), 0);
      if (W(c, MD.mouse) === 1) {
        const k = hitRegion(m, c.a4, inp.click[0], inp.click[1]);
        if (k >= 0) { m.w16(G(c, MD.click), 1); m.w16(G(c, MD.clicked), 1); return k; }
      }
    } else if (!('tick' in inp)) continue;
    // the idle step (CODE+0x11248..0x1127c)
    if (W(c, OD.tick) === 0) { m.w16(G(c, OD.torch), (W(c, OD.torch) + 1) % 2); c.fx.push(['jt-32358', '']); }
    else if (s16(c.random(40)) <= 0) sound(c, s16(c.random(3)) + 10);
    m.w16(G(c, OD.tick), (W(c, OD.tick) + 1) % 10);
  }
}

/** LAB_07D2(win, base, flags, x0, y0, colStep, rows, colour, cancel) (CODE+0x1188a) */
export function* listMenu(c: OptCtx, win: W6Win, base: number, flags: readonly number[], x0: number, y0: number, colStep: number, rows: number,
  colour: number, cancel: number, prompt: OptWait['prompt']): OptGen<number> {
  const { s, ws } = c, r18 = ws.row18;
  let cx = 0, cy = 0;
  let tile: Uint8Array = new Uint8Array(0), text: Uint8Array = new Uint8Array(0);
  if (cancel === 1) {
    cx = r18.cx; cy = r18.cy;
    tile = load(c, OPT_MSG.tile); text = load(c, OPT_MSG.text);
    if (W(c, MD.mouse) === 1) s.putsTile(r18, tile, 3); else s.putsText(r18, text, -colour);
  }
  const bufs: Uint8Array[] = [], map: number[] = [];
  const pos = (n: number) => ({ x: trunc(n / rows) * colStep + x0, y: (n % rows) + y0 });
  let n = 0;
  for (let i = 0; flags[i] !== -1 && i < flags.length; i++) {
    if (flags[i] !== 1) continue;
    const { x, y } = pos(n);
    s.gotoxy(win, x, y);
    bufs[n] = load(c, base + i);
    if (W(c, MD.mouse) === 0 && cancel === 0 && n === 0) s.putsText(win, bufs[n]!, -colour);
    else s.putsTile(win, bufs[n]!, 3);
    map[n] = i;
    region(c, n, win.x + x, win.y + y, bufs[n]!.length + win.x + x - 1, win.y + y);
    n++;
  }
  region(c, n, 0xff, 0, 0, 0);
  if (cancel === 1) {
    region(c, n, r18.x + cx, r18.y + cy, text.length + r18.x + cx - 1, r18.y + cy);
    region(c, n + 1, 0xff, 0, 0, 0);
  }
  const normal = (k: number) => { const { x, y } = pos(k); s.gotoxy(win, x, y); s.putsTile(win, bufs[k]!, 3); };
  let sel = cancel === 1 ? -1 : 0, k = 0;
  do {
    if (W(c, MD.mouse) === 0) {
      if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsText(r18, text, -colour); }
      else { const { x, y } = pos(sel); s.gotoxy(win, x, y); s.putsText(win, bufs[sel]!, -colour); }
    }
    k = yield* input(c, prompt, { items: cancel === 1 ? [...map, -1] : map, ask: base, at: sel === -1 ? -1 : map[sel] });
    if (W(c, MD.clicked) === 1) { sel = k < n ? k : -1; k = 5; continue; }
    if (k === 1) { if (sel !== -1 && sel - rows >= 0) { normal(sel); sel -= rows; } }
    else if (k === 2) {
      if (sel !== -1) {
        if (sel % rows > 0) { normal(sel); sel--; }
        else if (cancel === 1) { normal(sel); sel = -1; }
      }
    } else if (k === 3) { if (sel !== -1 && sel + rows < n) { normal(sel); sel += rows; } }
    else if (k === 4) {
      if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsTile(r18, tile, 3); sel = 0; }
      else if (sel % rows < rows - 1 && sel + 1 < n) { normal(sel); sel++; }
    }
  } while (k !== 5);
  return sel === -1 ? -1 : map[sel]!;
}

/** LAB_0768(msg, flag) (CODE+0x10afc): a party member, or -1 */
export function* memberPick(c: OptCtx, msgId: number, flag: number): OptGen<number> {
  const { m, s, ws } = c, r18 = ws.row18;
  const np = W(c, MD.party);
  if (np < 2) return 0;
  const win = s.create(0, 0x13, 0x13, 5, 0x19, -4, 0, 0);
  s.fill(win, 0x20, 3, 0);
  s.fillDivider(r18, r18, 0); s.dividerMark(r18, r18, 0);
  s.flush();
  const prompt = load(c, msgId);
  s.gotoxy(r18, 10 - trunc((prompt.length + (flag === 1 ? 5 : 0) + 1) / 2), 0);
  s.putsTile(r18, prompt, 3);
  let cx = 0, cy = 0, tile: Uint8Array = new Uint8Array(0), text: Uint8Array = new Uint8Array(0);
  if (flag === 1) {
    r18.cx = (r18.cx + 1) & 0xff;
    cx = r18.cx; cy = r18.cy;
    tile = load(c, OPT_MSG.tile); text = load(c, OPT_MSG.text);
    if (W(c, MD.mouse) === 1) s.putsTile(r18, tile, 3); else s.putsText(r18, text, -5);
  }
  const name = (i: number) => cstr(m, P(c, i), 432);
  const pos = (i: number) => ({ x: (i % 2) * 9 + 2, y: trunc(i / 2) + 1 });
  const normal = (i: number) => { const { x, y } = pos(i); s.gotoxy(win, x, y); s.putsTile(win, name(i), 3); };
  for (let i = 0; i < np; i++) {
    const { x, y } = pos(i);
    s.gotoxy(win, x, y); s.putsTile(win, name(i), 3);
    region(c, i, win.x + x, win.y + y, name(i).length + win.x + x - 1, win.y + y);
  }
  region(c, np, 0xff, 0, 0, 0);
  if (flag === 1) {
    region(c, np, r18.x + cx, r18.y + cy, text.length + r18.x + cx - 1, r18.y + cy);
    region(c, np + 1, 0xff, 0, 0, 0);
  }
  let sel = flag === 1 ? -1 : 0, k = 0;
  do {
    if (W(c, MD.mouse) === 0) {
      if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsText(r18, text, -5); }
      else { const { x, y } = pos(sel); s.gotoxy(win, x, y); s.putsText(win, name(sel), -5); }
    }
    k = yield* input(c, 'pick', { items: [...Array.from({ length: np }, (_, i) => i), ...(flag === 1 ? [-1] : [])], ask: msgId, at: sel });
    if (W(c, MD.clicked) === 1) { sel = k < np ? k : -1; k = 5; continue; }
    if (k === 1) { if (sel !== -1 && sel % 2 > 0) { normal(sel); sel--; } }
    else if (k === 2) {
      if (sel !== -1) {
        if (sel - 2 >= 0) { normal(sel); sel -= 2; }
        else if (flag === 1) { normal(sel); sel = -1; }
      }
    } else if (k === 3) { if (sel !== -1 && sel % 2 < 1 && sel + 1 < np) { normal(sel); sel++; } }
    else if (k === 4) {
      if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsTile(r18, tile, 3); sel = 0; }
      else if (sel + 2 < np) { normal(sel); sel += 2; }
    }
  } while (k !== 5);
  s.fillDivider(r18, r18, 0);
  s.destroy(win, 0);
  return sel;
}

/** LAB_081A(member) (CODE+0x12676): 1 when the member may act (condition +417 and the timers +292 / +293 all 0), else sound 0 and 0 */
export function canAct(c: OptCtx, who: number): number {
  const p = P(c, who), m = c.m;
  const ok = m.u8(p + 417) === 0 && m.u8(p + 292) === 0 && m.u8(p + 293) === 0;
  if (!ok) sound(c, 0);
  return ok ? 1 : 0;
}

/** LAB_0820(win, item, row, pen) (CODE+0x126f8): the configuration value of `item`, its field blanked first */
function confValue(c: OptCtx, win: W6Win, item: number, row: number, pen: number): void {
  const { s, m } = c;
  const c0 = item < 5 ? 7 : 19, w = item === 1 ? 3 : item < 5 ? 10 : 20;
  blankLine(s, win, c0, row, c0 + w - 1, row);
  const b = (d: number) => m.u8(G(c, d));
  let t: Uint8Array;
  switch (item) {
    case 0: t = load(c, 0x92e + b(OD.sound)); break;
    case 1: t = Uint8Array.from(String(b(OD.delayByte)), (ch) => ch.charCodeAt(0)); break;
    case 2: t = load(c, 0x935 + b(OD.level)); break;
    case 3: t = load(c, 0x938 + b(OD.input)); break;
    case 4: t = load(c, 0x93b + b(OD.gmode)); break;
    case 5: t = cstr(m, G(c, OD.drive1), 84); break;
    case 6: t = cstr(m, G(c, OD.drive2), 84); break;
    case 7: t = cstr(m, G(c, OD.drive3), 84); break;
    default: t = new Uint8Array(0);
  }
  if (!t.length) t = Uint8Array.of(0x20);
  s.gotoxy(win, c0, row);
  s.putsText(win, t, pen);
}
const confRow = (i: number) => (i < 5 ? i : i === 5 ? 1 : i - 3);
const confPen = (i: number) => (i < 2 ? 5 : i < 5 ? 6 : i === 5 ? 7 : 4);

/** LAB_082B (CODE+0x12860): the configuration screen */
export function* configMenu(c: OptCtx): OptGen<void> {
  const { s, m, ws } = c, r18 = ws.row18;
  let changed = 0;
  const win = s.create(0, 0x13, 0x28, 5, 0x16, -1, 0, 0);
  s.fill(win, 0x20, 3, 0);
  s.fillDivider(r18, r18, 0); s.fillDivider(ws.row24, r18, 0);
  const tile = load(c, OPT_MSG.exitTile), text = load(c, OPT_MSG.exitText);
  s.begin(r18); stripMessage(s, ws, OPT_MSG.confTitle, c.msg); s.end(r18);
  const cx = r18.cx, cy = r18.cy;
  s.begin(win);
  for (let row = 0; row < 5; row++) {
    s.gotoxy(win, 1, row); printMessage(s, OPT_MSG.confLabels + row, win, 0x12, c.msg);
    confValue(c, win, row, row, row < 2 ? 5 : 6);
    const c0 = row === 1 ? 9 : 7, w = row === 1 ? 1 : 10;
    region(c, row, win.x + c0, win.y + row, win.x + c0 + w - 1, win.y + row);
  }
  s.gotoxy(win, 0x16, 0); printMessage(s, OPT_MSG.conf5, win, 0x12, c.msg);
  blankLine(s, win, 0x13, 1, 0x26, 1);
  confValue(c, win, 5, 1, 7);
  region(c, 5, win.x + 0x13, win.y + 1, win.x + 0x26, win.y + 1);
  s.gotoxy(win, 0x16, 2); printMessage(s, OPT_MSG.conf6, win, 0x12, c.msg);
  blankLine(s, win, 0x13, 3, 0x26, 3);
  confValue(c, win, 6, 3, 4);
  region(c, 6, win.x + 0x13, win.y + 3, win.x + 0x26, win.y + 3);
  blankLine(s, win, 0x13, 4, 0x26, 4);
  confValue(c, win, 7, 4, 4);
  region(c, 7, win.x + 0x13, win.y + 4, win.x + 0x26, win.y + 4);
  region(c, 8, win.x + 7, win.y + 1, win.x + 8, win.y + 1);
  region(c, 9, r18.x + cx, r18.y + cy, text.length + r18.x + cx - 1, r18.y + cy);
  region(c, 10, 0xff, 0, 0, 0);
  s.end(win);
  s.flush();
  s.gotoxy(r18, cx, cy);
  if (W(c, MD.mouse) === 0) s.putsText(r18, text, -5); else s.putsTile(r18, tile, 3);
  m.w16(G(c, OD.flag10890), 1);
  let sel = -1, k = 0;
  const show = (i: number, hi: boolean) => {
    if (i === -1) { s.gotoxy(r18, cx, cy); if (hi) s.putsText(r18, text, -5); else s.putsTile(r18, tile, 3); }
    else confValue(c, win, i, confRow(i), hi ? -5 : confPen(i));
  };
  do {
    show(sel, W(c, MD.mouse) === 0);
    const prev = sel;
    k = yield* input(c, 'config');
    if (W(c, MD.clicked) === 1) {
      if (k === 8) { sel = 1; k = 1; }
      else { sel = k < 8 ? k : -1; k = sel === -1 ? 5 : 3; }
    }
    if (k === 2) sel = sel === -1 ? 7 : sel - 1;
    else if (k === 4) sel = sel === -1 ? 0 : sel < 7 ? sel + 1 : -1;
    else if (k === 1 || k === 3) {
      changed = 1;
      const dir = k === 1 ? -1 : 1;
      const a = (d: number) => G(c, d);
      switch (sel) {
        case 0: m.w8(a(OD.sound), ((m.u8(a(OD.sound)) + dir + 6) & 0xffff) % 6); break;
        case 1: {
          const v = s16(m.u8(a(OD.delayByte)) + dir);
          if (v >= 0 && v <= 255) m.w8(a(OD.delayByte), v); else sound(c, 0);
          m.w16(a(OD.delay), m.u8(a(OD.delayByte)));
          break;
        }
        case 2: m.w8(a(OD.level), ((m.u8(a(OD.level)) + dir + 3) & 0xffff) % 3); break;
        case 3: m.w8(a(OD.input), (m.u8(a(OD.input)) + dir + 2) & 1); break;
        case 5:
          blankLine(s, win, 0x13, 1, 0x26, 1); s.gotoxy(win, 0x13, 1);
          c.fx.push(['jt-32352', '']);   // the line editor on A4-29922 (19 columns): not ported
          break;
        case 4: case 6: case 7: sound(c, 0); break;
        default: break;
      }
    }
    if (W(c, MD.mouse) === 0 && prev !== sel) show(prev, false);
  } while (!(k === 5 && sel === -1));
  if (changed === 1) c.fx.push(['write', '']);
  m.w16(G(c, OD.delay), m.u8(G(c, OD.delayByte)));
  if ((m.u8(G(c, OD.mousePresent)) & 0x10) && m.u8(G(c, OD.input)) === 1) {
    if (W(c, MD.mouse) === 0) c.fx.push(['ptr', '0001']);
    m.w16(G(c, MD.mouse), 1);
  } else {
    if (W(c, MD.mouse) === 1) c.fx.push(['ptr', '0000']);
    m.w16(G(c, MD.mouse), 0);
  }
  m.w16(G(c, MD.click), 0);   // JT -32622 (CODE+0xe04)
  s.destroy(win, 0);
  s.dividerMark(ws.row24, r18, 0);
}

/** LAB_0890 (CODE+0x13782): the DISK menu */
export function* diskMenu(c: OptCtx): OptGen<void> {
  const { s, m, ws } = c, r18 = ws.row18;
  let again = 0;
  do {
    const win = s.create(0, 0x13, 0x28, 5, 0x14, -1, 0, 0);
    s.fill(win, 0x20, 3, 0);
    s.fillDivider(r18, r18, 0); s.fillDivider(ws.row24, r18, 0);
    s.flush();
    m.w16(G(c, OD.flag10890), 1);
    stripMessage(s, ws, OPT_MSG.disk, c.msg);
    const sel = yield* listMenu(c, win, OPT_MSG.diskItems, [1, 1, 1, 0, 1, 1, -1], 1, 1, 0x14, 3, 5, 0, 'disk');
    s.destroy(win, 0);
    again = 0;
    if (sel === 0 || sel === 1) {
      c.fx.push(['LAB_0870', '']);
      const r = yield { kind: 'save', prompt: 'save', regions: [] };
      const v = 'pick' in r ? s16(r.pick) : 0;
      if (sel === 1 && v !== -1) m.w16(G(c, OD.state), 7);
    } else if (sel === 2) m.w16(G(c, OD.state), 7);
    else if (sel === 3) again = 1;
    else if (sel === 4) { yield* configMenu(c); again = 1; }
  } while (again === 1);
  s.dividerMark(ws.row24, r18, 0);
}

// ---- SEARCH, OPEN and ORDER (pass 26, game-rules section 31) --------------------------------------------------------------------------------------------------

/** JT -32472 (LAB_0191): the `width`-bit field of a word at bit `pos` */
const fld = (v: number, pos: number, width: number): number => ((v & 0xffff) >> pos) & ((1 << width) - 1);
const wall = (c: OptCtx, text: number) => stripMessage(c.s, c.ws, text, c.msg);
const delayFx = (c: OptCtx, n: number) => c.fx.push(['LAB_0784', hex16(n)]);
const cellOf = (r: number, y: number, x: number) => ((r << 6) + (y << 3) + x) & 0xffff;
const slotAt = (c: OptCtx, off: number, idx: number): number => c.m.u32(G(c, OD.ents)) + off + 2 * s16(idx);

/** LAB_06CE(idx) (CODE+0xed82): a hidden trigger (entity kind 8) found by the search: its flag (E bits 0-7) set or cleared (bit 10) in this level's transient table, then marked fired. 1 = found. */
function foundTrigger(c: OptCtx, idx: number): number {
  const { m } = c, X = ctxOf(c);
  const E = m.u16(slotAt(c, 576, idx));
  if (fld(E, 14, 1) === 1 && fld(E, 12, 2) !== m.u16(G(c, OD.facing))) return 0;
  const bit = fld(E, 0, 8), val = fld(E, 10, 1);
  setBit(X, G(c, OD.trans) + s16(m.u16(G(c, OD.lvl))) * 10, bit, val);
  m.w16(G(c, OD.cursor), idx);
  markFired(X, fld(E, 8, 2));
  m.w16(G(c, OD.cursor), idx + 1);
  m.w16(G(c, OD.moved), 1);
  return 1;
}

/** LAB_06C7(idx) (CODE+0xebae): a hidden door (entity kind 7 with its search field 2) found: the wall of the party's side becomes a doorway, the secret-door feature is taken away, the field is cleared. */
function foundDoor(c: OptCtx, idx: number): void {
  const { m } = c, X = ctxOf(c), a4 = c.a4;
  const L2 = m.u32(G(c, OD.maze));
  const x = W(c, OD.px), y = W(c, OD.py), r = W(c, OD.region);
  const absX = (m.u8(L2 + 480 + r) + x) & 0xffff, absY = (m.u8(L2 + 492 + r) + y) & 0xffff;
  const cell = cellOf(r, y, x);
  const face = W(c, OD.facing);
  const edge = (plane: number, X0: number, Y0: number) => {
    const f = resolveRegion(X, r, X0 & 0xffff, Y0 & 0xffff);
    if (f) setField(X, L2 + plane, cellOf(f.r, f.y, f.x), 2, 1);
  };
  switch (face) {
    case 0: setField(X, L2 + 96, cell, 2, 1); break;
    case 1: setField(X, L2 + 288, cell, 2, 1); break;
    case 2: edge(96, absX, absY - 1); break;
    case 3: edge(288, absX - 1, absY); break;
    default: break;
  }
  gateBars(X, absX, absY, 0, 0, 1, { junk: c.junk ?? (() => W(c, OD.region)) });
  c.fx.push(['jt-32358', '']);
  sound(c, 4);
  clearPair(X, slotAt(c, 576, idx), (face * 2 + 8) & 0xffff);
  void a4;
}

/** LAB_06D1 (CODE+0xee54): SEARCH. The party's cell and facing are tested for a secret-door feature (5); the entities on the cell are scanned for hidden doors (kind 7) and triggers (kind 8). */
export function searchItem(c: OptCtx): void {
  const { m } = c, X = ctxOf(c);
  const L2 = m.u32(G(c, OD.maze));
  const x = W(c, OD.px), y = W(c, OD.py), r = W(c, OD.region);
  const cell = cellOf(r, y, x);
  let nothing = 1;
  if (getField(X, L2 + 504, cell, 4) === 5 && getField(X, L2 + 888, cell, 2) === m.u16(G(c, OD.facing))) {
    wall(c, 0x7fc); sound(c, 4); delayFx(c, 2);
    nothing = 0;
  } else {
    wall(c, 0x7fb); delayFx(c, m.u16(G(c, OD.delayWord)));
  }
  let idx = m.u8(m.u32(G(c, OD.ents)) + r + 1728);
  for (;;) {
    idx = findEntity(X, x, y, r, idx);
    if (idx === -1) break;
    const kind = m.u8(m.u32(G(c, OD.ents)) + 864 + idx);
    if (kind === 7 && fld(m.u16(slotAt(c, 576, idx)), (W(c, OD.facing) * 2 + 8) & 0xffff, 2) === 2) { foundDoor(c, idx); return; }
    if (kind === 8 && foundTrigger(c, idx) === 1) return;
    idx = (idx + 1) & 0xffff;
    idx = s16(idx);
  }
  if (nothing === 1) {
    wall(c, 0x7fd); sound(c, 0);
    delayFx(c, trunc(W(c, OD.delayWord) / 2));
  }
  c.s.fillDivider(c.ws.row18, c.ws.row18, 1);
}

/** LAB_0717(idx) (CODE+0xfe56): a kind 3 entity (a treasure spot / chest) taken from the party's side: state 0x15 with the treasure record. 1 = taken. */
function takeSpot(c: OptCtx, idx: number): number {
  const { m } = c;
  const E = m.u16(slotAt(c, 576, idx));
  if (fld(E, 14, 1) === 1 && fld(E, 12, 2) !== m.u16(G(c, OD.facing))) return 0;
  if (fld(E, 8, 1) === 0) return 0;
  m.w16(G(c, OD.cursor), idx);
  m.w16(G(c, OD.treasure), m.u8(m.u32(G(c, OD.ents)) + 1584 + idx));
  m.w16(G(c, OD.state), 0x15);
  return 1;
}

/**
 * LAB_070D(idx) (CODE+0xfc32): the locked door's screen. The six tumbler thresholds A4-10916 are rolled (Random(5 x the door's difficulty)), a window
 * (0, 19, 19, 5; 10; -4) shows three items in a row (FORCE, PICK, LEAVE). FORCE and PICK pick a member (cancel allowed) who can act, then run the
 * force game LAB_06DD or the tumbler game LAB_06F9 (waits `force` / `lock`: the caller answers with the game's return value, 0 = open); the
 * screen ends on LEAVE or when the door opened.
 */
function* doorScreen(c: OptCtx, idx: number): OptGen<void> {
  const { m, s, ws } = c, r18 = ws.row18;
  const diff = fld(m.u8(m.u32(G(c, OD.ents)) + 1584 + s16(idx)), 0, 5);
  for (let i = 0; i < 6; i++) m.w16(G(c, OD.picks) + 2 * i, c.random((diff * 5) & 0xffff));
  const flags = [1, 1, 1, -1];
  if (ws.cmd) s.begin(ws.cmd);
  const win = s.create(0, 0x13, 0x13, 5, 0x0a, -4, 0, 0);
  let sel = 0;
  do {
    s.fill(win, 0x20, 3, 0);
    s.fillDivider(r18, r18, 0); s.dividerMark(r18, r18, 0);
    s.gotoxy(r18, 3, 0);
    s.begin(r18); printMessage(s, OPT_MSG.title, r18, 0x12, c.msg); s.end(r18);
    s.flush();
    sel = yield* listMenu(c, win, 0x834, flags, 1, 1, 7, 1, 5, 0, 'menu');
    if (sel === 0 || sel === 1) {
      const who = yield* memberPick(c, 0x83e, 1);
      if (who !== -1 && canAct(c, who)) {
        const kind = sel === 0 ? 'force' : 'lock';
        const r = yield { kind, prompt: kind, regions: [], who, idx };
        if ((('pick' in r) ? s16(r.pick) : 1) === 0) sel = 2;
      }
    }
  } while (sel !== 2);
  s.destroy(win, 0);
  if (ws.cmd) s.end(ws.cmd);
  s.fillDivider(r18, r18, 0);
}

/** LAB_071B (CODE+0xfee4): OPEN. The entities on the party's cell in order: a treasure spot facing the party (LAB_0717), or a door whose lock field on the facing side is 1 or 2 (LAB_070D). */
export function* openItem(c: OptCtx): OptGen<void> {
  const { m } = c, X = ctxOf(c);
  const x = W(c, OD.px), y = W(c, OD.py), r = W(c, OD.region);
  let idx = m.u8(m.u32(G(c, OD.ents)) + r + 1728);
  for (;;) {
    idx = findEntity(X, x, y, r, idx);
    if (idx === -1) return;
    const kind = m.u8(m.u32(G(c, OD.ents)) + 864 + idx);
    if (kind === 3 && takeSpot(c, idx) === 1) return;
    if (kind === 7) {
      const f = fld(m.u16(slotAt(c, 576, idx)), (W(c, OD.facing) * 2) & 0xffff, 2);
      if (f === 1 || f === 2) { yield* doorScreen(c, idx); return; }
    }
    idx = s16((idx + 1) & 0xffff);
  }
}

/** LAB_07EF (CODE+0x11eea): ORDER. Each pick (member pick 0x7f5, no cancel) takes a member out of the line and puts it in the next place; the last one left goes last. */
export function* orderItem(c: OptCtx): OptGen<void> {
  const { m } = c;
  const n = W(c, OD.party);
  const rec = (i: number) => G(c, -17922) + i * 0x1b0;
  const tmp: number[][] = [], ta: number[] = [], tb: number[] = [];
  const grab = (i: number) => Array.from({ length: 0x1b0 }, (_, k) => m.u8(rec(i) + k));
  const wordA = (i: number) => G(c, OD.orderA) + 2 * i, wordB = (i: number) => G(c, OD.orderB) + 2 * i;
  for (let i = 0; i < n - 1; i++) {
    const who = yield* memberPick(c, 0x7f5, 0);
    m.w16(G(c, OD.member), who);
    tmp[i] = grab(who); ta[i] = m.u16(wordA(who)); tb[i] = m.u16(wordB(who));
    m.w16(G(c, OD.party), W(c, OD.party) - 1);
    for (let j = who; j < W(c, OD.party); j++) {
      const from = grab(j + 1);
      from.forEach((b, k) => m.w8(rec(j) + k, b));
      m.w16(wordA(j), m.u16(wordA(j + 1)));
      m.w16(wordB(j), m.u16(wordB(j + 1)));
    }
  }
  tmp[n - 1] = grab(0); ta[n - 1] = m.u16(wordA(0)); tb[n - 1] = m.u16(wordB(0));
  m.w16(G(c, OD.party), n);
  for (let i = 0; i < n; i++) {
    tmp[i]!.forEach((b, k) => m.w8(rec(i) + k, b));
    m.w16(wordA(i), ta[i]!); m.w16(wordB(i), tb[i]!);
    c.fx.push(['LAB_0751', hex16(i)]);
  }
}

/** LAB_0898 (CODE+0x138ce): the options menu; returns the item chosen (OPT) */
export function* optionsMenu(c: OptCtx): OptGen<number> {
  const { s, m, ws } = c, r18 = ws.row18;
  if (ws.cmd) s.begin(ws.cmd);
  const win = s.create(0, 0x13, 0x13, 5, 0x14, -4, 0, 0);
  s.fill(win, 0x20, 3, 0);
  s.fillDivider(r18, r18, 0); s.dividerMark(r18, r18, 0);
  s.flush();
  m.w16(G(c, OD.flag10890), 1);
  s.gotoxy(r18, 3, 0); printMessage(s, OPT_MSG.title, r18, 0x12, c.msg);
  r18.cx = (r18.cx + 1) & 0xff;
  const flags = [1, 1, 1, 1, 1, 1, 1, 1, 1, -1];
  if (W(c, MD.party) < 2) flags[OPT.order] = 0;
  const item = yield* listMenu(c, win, OPT_MSG.items, flags, 1, 1, 7, 3, 5, 0, 'menu');
  s.destroy(win, 0);
  const pick = function* (id: number): OptGen<number> { const v = yield* memberPick(c, id, 1); m.w16(G(c, OD.member), v); return v; };
  const enter = (state: number) => { tickTimers(ctxOf(c), 1); m.w16(G(c, OD.state), state); m.w16(G(c, OD.state2), 5); };
  switch (item) {
    case OPT.search: if (c.stub?.has('search')) c.fx.push(['LAB_06D1', '']); else searchItem(c); tickTimers(ctxOf(c), 1); break;
    case OPT.review: if ((yield* pick(OPT_MSG.review)) !== -1) enter(0x11); break;
    case OPT.spell: { const who = yield* pick(OPT_MSG.spell); if (who !== -1 && canAct(c, who)) enter(0x13); break; }
    case OPT.use: {
      const who = yield* pick(OPT_MSG.use);
      if (who !== -1 && canAct(c, who) && m.u8(P(c, who) + 428) > 0) enter(0x14);
      break;
    }
    case OPT.open: if (c.stub?.has('open')) c.fx.push(['LAB_071B', '']); else yield* openItem(c); tickTimers(ctxOf(c), 1); break;
    case OPT.order: if (c.stub?.has('order')) c.fx.push(['LAB_07EF', '']); else yield* orderItem(c); break;
    case OPT.rest: {
      c.fx.push(['LAB_0808', '']);
      const r = yield { kind: 'rest', prompt: 'rest', regions: [] };
      if ('pick' in r && s16(r.pick) === 1) {
        const X = ctxOf(c);
        const id = encounterMonster(X, encounterGroup(X, W(c, OD.region)));
        m.w16(m.u32(G(c, OD.encPtr)), id);
        m.w16(G(c, OD.k15100), 0); m.w16(G(c, OD.k15128), 0); m.w16(G(c, OD.state), 10);
      }
      break;
    }
    case OPT.disk: yield* diskMenu(c); break;
    default: break;
  }
  if (ws.cmd) s.end(ws.cmd);
  s.fillDivider(r18, r18, 0);
  return item;
}
