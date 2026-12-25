/**
 * Wizardry 6 (Amiga): the NPC meeting's TRADE and STEAL options (game-rules section 25, pass 20), with the screen helpers SPELL and USE share
 * (npc-magic.ts). Original TypeScript derived from the disassembly only, diffed against the game under Unicorn (oracle/npc_trade.py ->
 * oracle/npc-trade-*.json, __tests__/npc-trade.test.ts): the picture and the click regions at every input wait, the party and NPC records,
 * the stock words, the globals the options write, the generator, the logged calls.
 *
 *  - `trade`: LAB_19C9 (CODE+0x46c2c) with its menu (buy / sell / give / leave, LAB_17BB on its own window), the buy loop LAB_19A6 with the
 *    stock picker LAB_198A (page LAB_1978: name, count of a stacking kind, the item's mark, the class check -> message 0x60e + kind or 0x61f,
 *    the price), the buy LAB_19A1, the sell loop LAB_19B4 / LAB_19A9 (price, refusals, the yes / no menu), the gift LAB_19B9 (a typed amount
 *    of gold, then an item);
 *  - `steal`: LAB_19D5 (CODE+0x46e14): the chance, the roll, gold or an item, the NPC turning on the party (attitude, event 10);
 *  - `refuse`: LAB_19A0 (CODE+0x463d0), the timed row-18 line; `box` / `boxMsg`: LAB_17B7 / LAB_17B9, the timed box;
 *  - `itemPick`: LAB_1957 (CODE+0x45b74) with LAB_1956 / LAB_194F; `memberLine`: LAB_1749 (the member box with the gold in trade mode).
 *
 * The NPC's triggers LAB_18A5 (events 1 item given, 2 gold given, 3 sold, 4 bought, 10 caught stealing) go through `TradeIO.event`
 * (npc-script.ts `eventTriggerGen` in the engine). LAB_1796's pause is a 'delay' wait.
 */
import type { Effect } from './combat';
import type { W6Bytes } from './combat-screen';
import type { W6Win } from './screen';
import { printMessage, memberBox, statusTablesFrom } from './screen';
import { centred } from './msgwin';
import { substitute } from './combat-menu';
import { ND, NPC_LINE, npcInput, npcMenu, row18Line, stockList, type NpcCtx, type NpcInput, type NpcUi, type NpcWait } from './npc';
import { giveItem, removeRow, type ScriptIO } from './npc-script';
import { lineInput, type TalkIO } from './npc-talk';

export type Gen<T> = Generator<NpcWait, T, NpcInput>;
const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const trunc = Math.trunc;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');

/** A4 displacements of the trade state */
export const TR = {
  stock: -8796, stockIdx: -8736, stockN: -8676, names: -9758, kind: -8494, count: -8674, price: -8614, mark: -8464, cls: -8434,
  race: -8374, sex: -8314, sell: -8842, keep1: -8840, keep2: -8838, purse: -8836, level: -8821, flags: -8817, line: -8802, steal: -8804,
  bonus: -8808, npc: -8816, rec: -17922, pos: -15318, conds: -30602, stack: -31716, delay: -18604, box: -7876, missing: -22718,
  listN: -7888, list: -7932, listNames: -8284, regions: -18592,
} as const;

export interface TradeIO {
  ui: NpcUi;
  /** ReadSection: section 1 item records (74 bytes) */
  read(sec: number, idx: number): Uint8Array;
  /** LAB_18A5(member, event, w, b1, b2): the NPC's triggers (npc-script.ts `eventTriggerGen`); absent: only logged */
  event?(member: number, event: number, w: number, b1: number, b2: number): number | Gen<number>;
}
export interface T { c: NpcCtx; io: TradeIO; fx: Effect[] }

const G = (t: T, d: number) => t.c.a4 + d;
const W = (t: T, d: number) => s16(t.c.m.u16(G(t, d)));
const P = (t: T, i: number) => G(t, TR.rec) + s16(i) * 0x1b0;
const row = (t: T, i: number, slot: number) => P(t, i) + 64 + 8 * s16(slot);
const u32 = (m: W6Bytes, a: number) => m.u32(a) | 0;
const w32 = (m: W6Bytes, a: number, v: number) => { m.w16(a, v >>> 16); m.w16(a + 2, v & 0xffff); };
const stackable = (t: T, kind: number) => t.c.m.u8(G(t, TR.stack) + (kind & 0xff)) === 1;
export function cstr(m: W6Bytes, a: number, max = 256): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < max; i++) { const v = m.u8(a + i); if (!v) break; out.push(v); }
  return Uint8Array.from(out);
}
const bytes = (s: string) => Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 0xff);
/** LAB_18B0: a copy with A..Z lowered */
export const lower = (b: Uint8Array): Uint8Array => b.map((x) => (x >= 0x41 && x <= 0x5a ? x + 0x20 : x));
/** LoadMessage (CODE+0x872): the text (79 characters at most); a missing id sets A4-22718 and gives an empty text */
export function load(t: T, id: number): Uint8Array {
  const s = t.io.ui.msg(id & 0xffff);
  if (s === undefined) { t.c.m.w16(G(t, TR.missing), 1); return new Uint8Array(0); }
  t.c.m.w16(G(t, TR.missing), 0);
  const b = bytes(s), z = b.indexOf(0);
  return (z < 0 ? b : b.subarray(0, z)).subarray(0, 79);
}
export const sound = (t: T, n: number) => t.fx.push(['jt-32634', hex16(n)]);
/** LAB_1796(n): the pause (n x 10 frames; a key or click ends it) */
export function* delay(t: T, n: number): Gen<void> {
  t.fx.push(['LAB_1796', hex16(n)]);
  t.c.scene?.pause?.(s16(n));
  yield { kind: 'delay', regions: [] };
}
/** LAB_18A5 through the caller */
export function* event(t: T, who: number, ev: number, w: number, b1: number, b2: number): Gen<number> {
  t.fx.push(['LAB_18A5', [who, ev, w, b1, b2].map(hex16).join('')]);
  const r = t.io.event?.(who, ev, w, b1, b2) ?? 0;
  return s16(typeof r === 'number' ? r : yield* r);
}

// ---- number printers -----------------------------------------------------------------------------------------------------------------------
/** LAB_002C (CODE+0x5ce): a long as decimal text (the remainder's sign kept, as DIVS leaves it) */
export function ltoa(v: number): Uint8Array {
  let x = v | 0;
  const neg = x < 0;
  if (neg) x = -x | 0;
  const out: number[] = [];
  do { out.push((0x30 + (x % 10)) & 0xff); x = trunc(x / 10); } while (x > 0);
  if (neg) out.push(0x2d);
  return Uint8Array.from(out.reverse());
}
/** LAB_0031 / LAB_0038: a number right-aligned in `width` cells (its last `width` characters when longer); pen >= 16 = tiles of font pen - 15 */
export function putNum(t: T, win: W6Win, str: Uint8Array, width: number, pen: number): void {
  const s = t.io.ui.s, p = s16(pen);
  let w = s16(width);
  while (str.length - w < 0) { if (p >= 16) s.putTile(win, 0x20, p - 15); else s.putText(win, 0x20, p); w--; }
  const tail = str.subarray(str.length - w);
  if (p >= 16) s.putsTile(win, tail, p - 15); else s.putsText(win, tail, p);
}
const putWord = (t: T, win: W6Win, n: number, width: number, pen: number) => putNum(t, win, ltoa(s16(n)), width, pen);
const putLong = (t: T, win: W6Win, n: number, width: number, pen: number) => putNum(t, win, ltoa(n), width, pen);
/** LAB_0023 (CODE+0x3e2): blanks up to column `col` (text in colour 1, or tiles of font pen - 15) */
function padTo(t: T, win: W6Win, col: number, pen: number): void {
  const s = t.io.ui.s;
  if (s16(pen) >= 16) while (win.cx < col) s.putTile(win, 0x20, pen - 15);
  else while (win.cx < col) s.putText(win, 0x20, 1);
}
/** LAB_18E8 / LAB_18EC: a list window's frame (blank, the scroll column of font 2); redrawn when asked */
export function listFrame(t: T, win: W6Win, show: number): void {
  const s = t.io.ui.s;
  s.fill(win, 0x20, 3, 0); s.begin(win);
  const tile = (y: number, ch: number) => { s.gotoxy(win, 1, y); s.putTile(win, ch, 2); };
  tile(0, 0x45);
  for (let y = 1; y < 4; y++) tile(y, 0x47);
  tile(4, 0x46);
  s.end(win);
  if (show) s.redraw(win);
}
/** LAB_0089: region k */
export function region(t: T, k: number, x0: number, y0: number, x1: number, y1: number): void {
  const a = G(t, TR.regions) + 4 * k, m = t.c.m;
  m.w8(a, x0); m.w8(a + 1, y0); m.w8(a + 2, x1); m.w8(a + 3, y1);
}

// ---- the member line, the timed line and box -------------------------------------------------------------------------------------------
/** LAB_1749(member, flag) (CODE+0x3fc4e): the member's box again; with `flag` the gold (7 cells, colour 5) in place of the name */
export function memberLine(t: T, who: number, flag: number): void {
  const { m } = t.c, { s, ws } = t.io.ui;
  const rec = new Uint8Array(0x1b0);
  for (let k = 0; k < rec.length; k++) rec[k] = m.u8(P(t, who) + k);
  const words = Array.from({ length: 300 }, (_, k) => m.u16(G(t, TR.conds) + 2 * k));
  const top = flag ? (win: W6Win) => putLong(t, win, u32(m, P(t, who) + 20), 7, 5) : undefined;
  memberBox(s, ws, who, rec, W(t, TR.pos + 2 * who), statusTablesFrom(words), top);
  t.fx.push(['LAB_1749', hex16(who) + hex16(flag)]);
}
/** LAB_19A0(msg) (CODE+0x463d0): message `msg` centred on row 18, sound 0, a pause, the divider back */
export function* refuse(t: T, msg: number): Gen<void> {
  const { s, ws } = t.io.ui;
  t.fx.push(['LAB_19A0', hex16(msg)]);
  s.fillDivider(ws.row18, ws.row18, 1);
  centred(s, ws.row18, load(t, msg), 0, 0x12);
  sound(t, 0);
  yield* delay(t, W(t, TR.delay));
  s.fillDivider(ws.row18, ws.row18, 1);
}
/** LAB_17B7(text, sound) (CODE+0x40ab2): rows 18 / 24 held, a box (0, 19, 40 x 5) with the text centred on its row 1 in colour 5, a pause */
export function* box(t: T, text: Uint8Array, snd: number): Gen<void> {
  const { s, ws } = t.io.ui;
  s.begin(ws.row18); s.begin(ws.row24);
  const w = s.create(0, 0x13, 0x28, 5, 0x1e, -1, 0, 1);
  centred(s, w, text, 1, 5);
  if (snd) sound(t, 0);
  yield* delay(t, W(t, TR.delay));
  s.destroy(w, 0);
  w32(t.c.m, G(t, TR.box), 0);
  s.end(ws.row18); s.end(ws.row24);
}
/** LAB_17B9(msg, sound): message `msg` with '^' as the NPC's name, in the box (the effect names the message for the engine's text stream) */
export function* boxMsg(t: T, msg: number, snd: number): Gen<void> {
  t.fx.push(['LAB_17B9', hex16(msg)]);
  yield* box(t, substitute(load(t, msg), cstr(t.c.m, G(t, -8958), 64), 0x5e), snd);
}
/** the steal messages: `msg` with '^' as the member's name, in the box */
function* boxName(t: T, msg: number, name: Uint8Array, snd: number): Gen<void> {
  t.fx.push(['LAB_17B9', hex16(msg)]);
  yield* box(t, substitute(load(t, msg), name, 0x5e), snd);
}

// ---- the item pick LAB_1957 --------------------------------------------------------------------------------------------------------------
/** LAB_194F: five rows of the carried items around `sel` (name, a stacking kind's count, the row's mark); `hi` = the middle one in text */
function itemRows(t: T, w2: W6Win, who: number, sel: number, hi: number): void {
  const { m } = t.c, s = t.io.ui.s;
  listFrame(t, w2, 0); s.begin(w2);
  for (let d = -2; d <= 2; d++) {
    const i = sel + d;
    if (i < 0 || i >= W(t, TR.listN)) continue;
    s.gotoxy(w2, 2, d + 2);
    const slot = W(t, TR.list + 2 * i), r = row(t, who, slot);
    const name = cstr(m, G(t, TR.listNames) + 16 * slot);
    const stack = stackable(t, m.u8(r + 4)), n = m.u8(r + 6);
    if (hi === 1 && d === 0) {
      s.putsText(w2, name, 3);
      if (stack) { padTo(t, w2, 0xf, 3); putWord(t, w2, n, 3, 1); } else padTo(t, w2, 0x12, 3);
    } else {
      s.putsTile(w2, name, 3);
      if (stack) { s.gotoxy(w2, 0xf, d + 2); putWord(t, w2, n, 3, 0x12); }
    }
    s.gotoxy(w2, 0x12, d + 2); s.putTile(w2, (m.u8(r + 5) + 1) & 0xff, 4);
  }
  s.end(w2); s.redraw(w2);
}
/** the list window's moves (LAB_1957 / LAB_198A): keys 1 cancel, 2 up, 3 back from cancel, 4 down, 5 choose; clicks: the row, the arrows,
 *  cancel. Returns the row (-1 for an empty list), or null for the cancel */
function* pickLoop(t: T, count: () => number, draw: (sel: number, cancel: number) => void, sel0: number, note: { who: number; ask: number; list: () => number[] }): Gen<number | null> {
  let sel = sel0, cancel = 0, k = 0;
  do {
    draw(sel, cancel);
    const r = yield* npcInput(t.c, G(t, ND.keys), 'menu', undefined, { pick: { list: note.list(), sel, off: cancel === 1, ask: note.ask }, member: note.who });
    k = r.v;
    if (r.click) { if (k === 0) k = 5; else if (k === 1) k = 2; else if (k === 2) k = 4; else if (k === 3) { cancel = 1; k = 5; } }
    if (k === 1) { if (cancel !== 1) cancel = 1; }
    else if (k === 2) { if (cancel === 1) cancel = 0; else if (sel > 0) sel--; }
    else if (k === 3) { if (cancel === 1) cancel = 0; }
    else if (k === 4) { if (cancel === 1) cancel = 0; else if (sel + 1 < count()) sel++; }
  } while (k !== 5);
  return cancel === 1 ? null : sel;
}
/**
 * LAB_1957(win, member, msg, slot) (CODE+0x45b74): the member's carried items (rows 0.., then 10..) in a list window (20, 19, 20 x 5) beside
 * the prompt `msg` and a cancel entry (message 0x7f3) in `win`; the title (message 0x5e4, '$' = the member's name lowered) on row 18. Starts
 * on `slot`'s row. Returns the slot, or -1. An empty list still answers its slot -1 entry (the word before the list), as the game does.
 */
export function* itemPick(t: T, win: W6Win, who: number, msg: number, slot0: number): Gen<number> {
  const { m } = t.c, { s, ws } = t.io.ui;
  s.fill(win, 0x20, 3, 0);
  const w2 = s.create(0x14, 0x13, 0x14, 5, 0x14, -5, 0, 0);
  s.fill(w2, 0x20, 3, 0);
  row18Line(t.io.ui, substitute(load(t, 0x5e4), lower(cstr(m, P(t, who), 32)), 0x24), 0);
  s.dividerMark(ws.row24, ws.row18, 0);
  s.begin(win); s.gotoxy(win, 2, 1); printMessage(s, msg, win, 0x12, t.io.ui.msg);
  const cancel = load(t, 0x7f3);
  s.gotoxy(win, 7, 3); s.putsTile(win, cancel, 3); s.end(win);
  listFrame(t, w2, 0);
  let want = 0;
  m.w16(G(t, TR.listN), 0);
  const add = (slot: number) => {   // LAB_1956
    const rec = readSec(t, m.u16(row(t, who, slot)));
    for (let j = 0; ; j++) { const b = rec[j] ?? 0; m.w8(G(t, TR.listNames) + 16 * slot + j, b); if (!b) break; }
    const n = W(t, TR.listN);
    m.w16(G(t, TR.list) + 2 * n, slot); m.w16(G(t, TR.listN), n + 1);
    if (slot === s16(slot0)) want = n;
  };
  for (let k = 0; k < m.u8(P(t, who) + 428); k++) add(k);
  for (let k = 0; k < m.u8(P(t, who) + 429); k++) add(k + 10);
  let sel = want;
  if (sel >= W(t, TR.listN)) sel = W(t, TR.listN) - 1;
  s.flush();
  region(t, 0, w2.x + 2, w2.y + 2, w2.x + 0x10, w2.y + 2);
  region(t, 1, w2.x + 1, w2.y, w2.x + 1, w2.y);
  region(t, 2, w2.x + 1, w2.y + 4, w2.x + 1, w2.y + 4);
  region(t, 3, win.x + 7, win.y + 3, cancel.length + win.x + 6, win.y + 3);
  region(t, 4, 0xff, 0, 0, 0);
  const r = yield* pickLoop(t, () => W(t, TR.listN), (sl, cn) => {
    s.gotoxy(win, 7, 3);
    if (cn === 1) { s.putsText(win, cancel, -3); itemRows(t, w2, who, sl, 0); } else { s.putsTile(win, cancel, 3); itemRows(t, w2, who, sl, 1); }
  }, sel, { who, ask: msg, list: () => Array.from({ length: Math.max(0, W(t, TR.listN)) }, (_, i) => W(t, TR.list + 2 * i)) });
  s.destroy(w2, 0);
  return r === null ? -1 : W(t, TR.list + 2 * r);
}
function readSec(t: T, idx: number): Uint8Array {
  t.fx.push(['read', hex16(1) + hex16(idx)]);
  const r = t.io.read(1, idx & 0xffff);
  const out = new Uint8Array(74); out.set(r.subarray(0, 74));
  return out;
}
const sio = (t: T): ScriptIO => ({ read: (sec: number, idx: number) => t.io.read(sec, idx) } as unknown as ScriptIO);

// ---- buy ---------------------------------------------------------------------------------------------------------------------------------
/** LAB_1978(win, member, sel, hi) (CODE+0x45dae): five stock rows around `sel`: name, count of a stacking kind, mark, kind or 0x61f, price */
function stockRows(t: T, win: W6Win, who: number, sel: number, hi: number): void {
  const { m } = t.c, s = t.io.ui.s, p = P(t, who);
  listFrame(t, win, 0); s.begin(win);
  const bit = (a: number, n: number) => (m.u8(a + (n >> 3)) >> (n & 7)) & 1;
  for (let d = -2; d <= 2; d++) {
    const i = sel + d;
    if (i < 0 || i >= W(t, TR.stockN)) continue;
    s.gotoxy(win, 2, d + 2);
    const e = W(t, TR.stockIdx + 2 * i);
    const name = cstr(m, G(t, TR.names) + 16 * e), kind = m.u8(G(t, TR.kind) + e), stack = stackable(t, kind);
    if (hi === 1 && d === 0) {
      s.putsText(win, name, 3);
      if (stack) { padTo(t, win, 0xf, 3); putWord(t, win, m.u16(G(t, TR.count) + 2 * e), 3, 1); } else padTo(t, win, 0x12, 3);
    } else {
      s.putsTile(win, name, 3);
      if (stack) { s.gotoxy(win, 0xf, d + 2); putWord(t, win, m.u16(G(t, TR.count) + 2 * e), 3, 0x12); }
    }
    s.gotoxy(win, 0x13, d + 2); s.putTile(win, (m.u8(G(t, TR.mark) + e) + 1) & 0xff, 4);
    win.cx = (win.cx + 1) & 0xff;
    const ok = bit(G(t, TR.cls) + 2 * e, m.u8(p + 415)) && bit(G(t, TR.race) + 2 * e, m.u8(p + 413)) && bit(G(t, TR.sex) + e, m.u8(p + 414));
    printMessage(s, ok ? 0x60e + kind : 0x61f, win, 0x12, t.io.ui.msg);
    win.cx = 0x20;
    putLong(t, win, u32(m, G(t, TR.price) + 4 * e), 7, 0x12);
  }
  s.end(win); s.redraw(win);
}
/** LAB_198A(win, member, sel) (CODE+0x45f12): the stock picker; row 18 holds message 0x5e5 and the cancel entry (0x5e2, 0x5e3 chosen) */
function* stockPick(t: T, win: W6Win, who: number, sel0: number): Gen<number> {
  const { s, ws } = t.io.ui, r18 = ws.row18;
  const cx = 0xc, cy = 0;
  s.begin(r18); s.fillDivider(r18, r18, 0);
  const head = load(t, 0x5e5);
  s.gotoxy(r18, 2, 0); s.putsTile(r18, head, 3); s.end(r18); s.redraw(r18); s.redraw(ws.row24);
  // the frame's two 10-byte buffers (-24 and -14): the second message is loaded over the first's tail when it is longer
  const F = new Uint8Array(96);
  const put = (o: number, b: Uint8Array) => { F.set(b.subarray(0, F.length - o - 1), o); F[o + Math.min(b.length, F.length - o - 1)] = 0; };
  put(10, load(t, 0x5e2)); put(0, load(t, 0x5e3));
  const str = (o: number) => { let e = o; while (F[e]) e++; return F.slice(o, e); };
  const tile = str(10), text = str(0);
  stockList(t.c);
  if (W(t, TR.stockN) <= 0) return -1;
  let sel = s16(sel0);
  if (sel >= W(t, TR.stockN)) sel = W(t, TR.stockN) - 1;
  region(t, 0, win.x + 2, win.y + 2, win.x + 0x10, win.y + 2);
  region(t, 1, win.x + 1, win.y, win.x + 1, win.y);
  region(t, 2, win.x + 1, win.y + 4, win.x + 1, win.y + 4);
  region(t, 3, r18.x + cx, r18.y + cy, tile.length + r18.x + cx - 1, r18.y + cy);
  region(t, 4, 0xff, 0, 0, 0);
  return (yield* pickLoop(t, () => W(t, TR.stockN), (sl, cn) => {
    s.gotoxy(r18, cx, cy);
    if (cn === 1) { s.putsText(r18, text, -3); stockRows(t, win, who, sl, 0); } else { s.putsTile(r18, tile, 3); stockRows(t, win, who, sl, 1); }
  }, sel, { who, ask: 0x5e5, list: () => Array.from({ length: Math.max(0, W(t, TR.stockN)) }, (_, i) => W(t, TR.stockIdx + 2 * i)) })) ?? -1;
}
/** LAB_19A1(member, sel) (CODE+0x4643a): the price paid, the item given (LAB_1812), the stock entry cleared, event 4 */
function* buyOne(t: T, who: number, sel: number): Gen<void> {
  const { m } = t.c;
  const e = W(t, TR.stockIdx + 2 * sel), id = W(t, TR.stock + 2 * e);
  const price = u32(m, G(t, TR.price) + 4 * e), gold = P(t, who) + 20;
  if (u32(m, gold) < price) { yield* refuse(t, 0x5df); return; }
  if (giveItem(t.c, sio(t), t.fx, who, id, W(t, TR.count + 2 * e)) === -1) { yield* refuse(t, 0x5e1); return; }
  w32(m, gold, (u32(m, gold) - price) | 0);
  m.w16(G(t, TR.stock + 2 * e), 0);
  memberLine(t, who, W(t, TR.line));
  yield* event(t, who, 4, id, 0, 0);
}
/** LAB_19A6(member) (CODE+0x46518): the stock window (0, 19, 40 x 5); pick and buy until the cancel */
function* buy(t: T, who: number): Gen<void> {
  const { s, ws } = t.io.ui;
  const w = s.create(0, 0x13, 0x28, 5, 0x19, -1, 0, 0);
  s.fill(w, 0x20, 3, 0);
  s.fillDivider(ws.row24, ws.row18, 0);
  let sel = 0;
  for (;;) {
    sel = yield* stockPick(t, w, who, sel);
    if (sel === -1) break;
    yield* buyOne(t, who, sel);
  }
  s.dividerMark(ws.row24, ws.row18, 0);
  s.destroy(w, 0);
}

// ---- sell --------------------------------------------------------------------------------------------------------------------------------
const recWord = (r: Uint8Array, o: number) => s16((r[o]! << 8) | r[o + 1]!);
const recLong = (r: Uint8Array, o: number) => ((r[o]! << 24) | (r[o + 1]! << 16) | (r[o + 2]! << 8) | r[o + 3]!) | 0;
/**
 * LAB_19A9(win, member, slot) (CODE+0x46596): the offer for a carried row: the item's price (section 1 +16) times the count for a stacking
 * kind, else scaled by the charges left (count / (+22 x +23 + +20)), then by the NPC's sell percentage (record +116). Refused (LAB_19A0):
 * an item with flag bit 1 (+59) unless it is one of the NPC's two items (+118 / +120): 0x5f9; no price unless it is the first: 0x5ee; a
 * cursed row: 0x5f8. Else message 0x5f5 ('$' = the price) and a yes / no menu (0x5f6); yes: the row dropped (LAB_17FE), the gold paid,
 * event 3. Returns the event's word (1 ends TRADE), else 0.
 */
function* sellOne(t: T, win: W6Win, who: number, slot: number): Gen<number> {
  const { m } = t.c, { s } = t.io.ui;
  let id = m.u16(row(t, who, slot));
  const rec = readSec(t, id);
  let charges = ((rec[22]! * rec[23]!) + recWord(rec, 20)) & 0xffff;
  if (s16(charges) < 1) charges = 1;
  let n = m.u8(row(t, who, slot) + 6);
  if (n < 1) n = 1;
  let price = recLong(rec, 16);
  if (stackable(t, rec[60]!)) price = Math.imul(n, price);
  else price = trunc(Math.imul(trunc(Math.imul(price, 100) / s16(charges)) | 0, n) / 100) | 0;
  price = trunc(Math.imul(W(t, TR.sell), price) / 100) | 0;
  const keep = (x: number) => x === m.u16(G(t, TR.keep1)) || x === m.u16(G(t, TR.keep2));
  if ((rec[59]! & 2) && !keep(id)) { yield* refuse(t, 0x5f9); return 0; }
  if (price <= 0 && id !== m.u16(G(t, TR.keep1))) { yield* refuse(t, 0x5ee); return 0; }
  if (m.u8(row(t, who, slot) + 7) & 1) { yield* refuse(t, 0x5f8); return 0; }
  const text = substitute(load(t, 0x5f5), ltoa(price), 0x24);
  s.fill(win, 0x20, 3, 0); s.redraw(win);
  s.gotoxy(win, 10 - trunc((text.length + 1) / 2), 1); s.putsTile(win, text, 3);
  const yes = yield* npcMenu(t.c, t.io.ui, win, 0x5f6, [1, 1, -1], 6, 3, 5, 1, 5, 0, 1, { member: who, amount: price, slot });
  if (yes !== 0) return 0;
  id = m.u16(row(t, who, slot));
  removeRow(t.c, t.fx, who, slot);
  const gold = P(t, who) + 20;
  w32(m, gold, (u32(m, gold) + price) | 0);
  memberLine(t, who, W(t, TR.line));
  return yield* event(t, who, 3, id, 0, 0);
}
/** LAB_19B4(win, member) (CODE+0x469b4): pick and sell until the cancel; 1 when a sale's event ended TRADE */
function* sell(t: T, win: W6Win, who: number): Gen<number> {
  let slot = 0;
  for (;;) {
    slot = yield* itemPick(t, win, who, 0x5ed, slot);
    if (slot === -1) return 0;
    if ((yield* sellOne(t, win, who, slot)) === 1) return 1;
  }
}

// ---- give --------------------------------------------------------------------------------------------------------------------------------
/** the attitude byte after a gift worth `v`: v (unsigned) / the NPC's level + the byte, at most 100 */
function liked(t: T, who: number, v: number): void {
  const { m } = t.c, a = P(t, who) + 360 + W(t, TR.npc);
  const lvl = m.u8(G(t, TR.level));
  const q = lvl ? Math.floor((v >>> 0) / lvl) : 0xffffffff;   // DIVU by 0 traps in the game (no NPC record has level 0)
  let x = s16(q + s8(m.u8(a)));
  if (x > 100) x = 100;
  m.w8(a, x & 0xff);
}
/**
 * LAB_19B9(win, member) (CODE+0x469fe): gold first: messages 0x62d / 0x62e and a typed amount (LAB_1781: 8 digits); an amount (atoi, its low
 * word) below 0 or above the member's gold sounds and asks again; else it goes to the NPC's purse (+122) and the attitude byte rises by
 * amount / 10 / level (at most 100); event 2 (amount / 256, amount % 256). Then an item (LAB_1957, prompt 0x62c): cursed 0x5f8; flag bit 1
 * unless one of the NPC's two items 0x5f9; else the attitude rises by price / 20 / level, the row is dropped, message 0x5e0, event 1.
 */
function* give(t: T, win: W6Win, who: number): Gen<number> {
  const { m } = t.c, { s, msg } = t.io.ui;
  const gold = P(t, who) + 20;
  let amt = 0;
  do {
    s.fill(win, 0x20, 3, 0); s.begin(win);
    s.gotoxy(win, 5, 1); printMessage(s, 0x62d, win, 0x12, msg);
    s.gotoxy(win, 2, 3); printMessage(s, 0x62e, win, 0x12, msg);
    const x = win.cx, y = win.cy;
    s.putsText(win, new Uint8Array(9).fill(0x20), 1);
    s.end(win); s.flush();
    s.gotoxy(win, x, y);
    const out = new Uint8Array(24);
    yield* lineInput({ c: t.c, io: { ui: { s, msg } } as unknown as TalkIO, fx: t.fx } as Parameters<typeof lineInput>[0], win, out, 8, 5, 1, { pick: { ask: NPC_LINE.gold }, member: who });
    amt = 0;
    if (out[0]) {
      let v = 0;
      for (let k = 0; out[k] && out[k]! >= 0x30 && out[k]! <= 0x39; k++) v = (Math.imul(v, 10) + out[k]! - 0x30) | 0;
      amt = s16(v);
      if (amt < 0 || amt > u32(m, gold)) { amt = -1; sound(t, 0); }
      else {
        w32(m, gold, (u32(m, gold) - amt) | 0);
        w32(m, G(t, TR.purse), (u32(m, G(t, TR.purse)) + amt) | 0);
        liked(t, who, trunc(amt / 10));
      }
    }
  } while (amt === -1);
  memberLine(t, who, W(t, TR.line));
  yield* event(t, who, 2, trunc(amt / 256), (amt % 256) & 0xff, 0);
  let ret = 0;
  const slot = yield* itemPick(t, win, who, 0x62c, 0);
  if (slot === -1) return 0;
  if (m.u8(row(t, who, slot) + 7) & 1) { yield* refuse(t, 0x5f8); return 0; }
  const id = m.u16(row(t, who, slot));
  const rec = readSec(t, id);
  if ((rec[59]! & 2) && id !== m.u16(G(t, TR.keep1)) && id !== m.u16(G(t, TR.keep2))) { yield* refuse(t, 0x5f9); return 0; }
  liked(t, who, trunc(recLong(rec, 16) / 20));
  removeRow(t.c, t.fx, who, slot);
  memberLine(t, who, W(t, TR.line));
  yield* refuse(t, 0x5e0);
  ret = yield* event(t, who, 1, id, 0, 0);
  return ret;
}

// ---- TRADE -------------------------------------------------------------------------------------------------------------------------------
/** LAB_19C3(opts, n): the offered entries before index n (0 when the list ends first) */
function offeredBefore(opts: number[], n: number): number {
  let cnt = 0;
  for (let i = 0; i !== n; i++) { if (opts[i] === -1) return 0; if (opts[i] === 1) cnt++; }
  return cnt;
}
/**
 * LAB_19C9(member) (CODE+0x46c2c): the trade window (0, 19, 19 x 5) and its menu (messages 0x5f0 + option: buy, sell, give, leave; buy and
 * sell are not offered with the NPC's flag bit 1 (+141), buy not with an empty stock) until leave or an event's 1; row 18 holds message
 * 0x5e4 with the member's name; the member's box shows the gold meanwhile (A4-8802 = 1).
 */
export function* trade(t: T, who: number): Gen<void> {
  const { m } = t.c, { s } = t.io.ui;
  const opts = [1, 1, 1, 1, -1];
  if (m.u8(G(t, TR.flags)) & 2) { opts[0] = 0; opts[1] = 0; }
  let choice = 0;
  const win = s.create(0, 0x13, 0x13, 5, 0x14, -4, 0, 0);
  const title = substitute(load(t, 0x5e4), lower(cstr(m, P(t, who), 32)), 0x24);
  m.w16(G(t, TR.line), 1);
  do {
    stockList(t.c);
    if (W(t, TR.stockN) <= 0) opts[0] = 0;
    memberLine(t, who, W(t, TR.line));
    s.fill(win, 0x20, 3, 0);
    row18Line(t.io.ui, title, 0);
    s.flush();
    choice = yield* npcMenu(t.c, t.io.ui, win, 0x5f0, opts, 4, 1, 7, 2, 5, 0, offeredBefore(opts, choice), { member: who });
    if (choice === 0) yield* buy(t, who);
    else if (choice === 1) { if ((yield* sell(t, win, who)) === 1) choice = 3; }
    else if (choice === 2) { if ((yield* give(t, win, who)) === 1) choice = 3; }
  } while (choice !== 3);
  s.destroy(win, 0);
  m.w16(G(t, TR.line), 0);
  memberLine(t, who, 0);
}

// ---- STEAL -------------------------------------------------------------------------------------------------------------------------------
/**
 * LAB_19D5(member) (CODE+0x46e14): chance = (level - NPC level) x 5 + record +322 / 2, + 2 x +304 for class 3 or + +304 for classes 4, 6,
 * 13, + (attitude byte + A4-8808) / 4 + +306 - 10, in 0..95; the roll Random(100) + A4-8804 (which then grows by Random(10) + 5). Message
 * 0x622 + record +414 first. Below the chance: gold (Random(100) x NPC level, at most the purse) when the stock is empty or on Random(100)
 * < 20, else a random stock item (LAB_1812; 0x627 when it does not fit). Above twice the chance or 95 and over: caught (0x628, the attitude
 * byte down by Random(25) + 25, at least -100, event 10). Else 0x624.
 */
export function* steal(t: T, who: number): Gen<void> {
  const { m } = t.c, c = t.c, p = P(t, who);
  const name = cstr(m, p, 32);
  const nl = m.u8(G(t, TR.level));
  let ch = (Math.imul((m.u16(p + 36) - nl) & 0xffff, 5) + (m.u8(p + 322) >> 1)) & 0xffff;
  const cls = m.u8(p + 415);
  if (cls === 3) ch += m.u8(p + 304) * 2;
  else if (cls === 4 || cls === 6 || cls === 13) ch += m.u8(p + 304);
  const att = P(t, who) + 360 + W(t, TR.npc);
  ch += s16(trunc(s16(s8(m.u8(att)) + W(t, TR.bonus)) / 4) + m.u8(p + 306) - 10);
  ch = s16(ch);
  if (ch < 0) ch = 0;
  if (ch > 95) ch = 95;
  const roll = s16(c.random(100) + W(t, TR.steal));
  m.w16(G(t, TR.steal), W(t, TR.steal) + c.random(10) + 5);
  yield* boxName(t, 0x622 + m.u8(p + 414), name, 0);
  let msg: number;
  if (roll < ch) {
    stockList(c);
    if (W(t, TR.stockN) > 0 && c.random(100) >= 20) {
      const k = c.random(W(t, TR.stockN)), e = W(t, TR.stockIdx + 2 * k), id = W(t, TR.stock + 2 * e);
      if (giveItem(c, sio(t), t.fx, who, id, W(t, TR.count + 2 * e)) === -1) msg = 0x627;
      else { msg = 0x625; m.w16(G(t, TR.stock + 2 * e), 0); }
    } else {
      let g = s16(Math.imul(c.random(100), nl));
      if (g > u32(m, G(t, TR.purse))) g = W(t, TR.purse + 2);
      w32(m, G(t, TR.purse), (u32(m, G(t, TR.purse)) - g) | 0);
      w32(m, p + 20, (u32(m, p + 20) + g) | 0);
      msg = 0x626;
    }
  } else if (roll > s16(ch * 2) || roll >= 95) {
    yield* boxName(t, 0x628, name, 1);
    const b = s8(m.u8(att));
    let v = s16(b - (c.random(25) + 25));
    if (v < -100) v = -100;
    m.w8(att, v & 0xff);
    yield* event(t, who, 10, 0, 0, 0);
    return;
  } else msg = 0x624;
  yield* boxName(t, msg, name, 1);
}
export { hex16 };
