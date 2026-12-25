/**
 * Wizardry 6 (Amiga): the NPC talk unit (game-rules section 24, pass 19). Original TypeScript derived from the disassembly only, diffed
 * against the game under Unicorn (oracle/npc.py talk -> oracle/npc-talk-vectors.json, __tests__/npc-talk.test.ts).
 *
 *  - `talkInit`: JT -32178 = LAB_1B2C (CODE+0x496d6), run by LAB_1A1F before the meeting: the topic table (LAB_1B1E: the NPC's topics from
 *    the message at record +104, then the common ones from message 0x1f40, five messages apart, until one is missing; 20-byte entries at
 *    A4-7790: a link word = the message's first byte - 0x20, then the word with its plural marker), the word lists of the parser (messages
 *    0x1b58.., ten lists of 10- or 20-byte slots), the 38 synonym lines (A4-5166, 50 bytes each) and three record words (+104, +108, +110).
 *  - `talk`: JT -32166 = LAB_1B35 (CODE+0x49918), the meeting's TALK option: a window over rows 19-23, then per typed line the prompt
 *    (message 0x5e9, `^` = the member's name), the line reader (`lineInput`, LAB_1781), the punctuation pass LAB_1A28, the synonym pass
 *    LAB_1A61, the word classes LAB_1A67 (question words, verbs, topic words, ...) and the answer (LAB_1AA3, LAB_1B1A: LAB_1AB4 for a verb,
 *    LAB_1ACF for a question about a topic). It ends when a word or a script sets the end flag A4-7810.
 *  - `talkReply`: JT -32172 = LAB_1B2D (CODE+0x497a8), the script case 6 reply: the message `op` is a list of {code byte, word, '/'}; a typed
 *    line (after the synonym pass) containing a word at any place gives the word's code byte; with `arg` 1 no match gives 1, else the
 *    question is asked again.
 *  - the printers JT -32184 = LAB_1AA0 (messages until one is missing), JT -32190 = LAB_1A8E (a word-wrapping printer with the prefix
 *    controls `!` new line, `%` delay, `@` key wait), LAB_1A9F (a message with `^` replaced) and the message window LAB_182F / LAB_1830.
 *
 * Per this project's rule no word of the user's files is written anywhere: the harness uses made-up words and synthetic tables only.
 * The routines read and write the game's globals in `c.m` at their A4 addresses; the routines' own stack buffers are JS arrays.
 */
import type { Effect } from './combat';
import type { W6Bytes } from './combat-screen';
import type { W6Screen, W6Win, W6PlayWindows } from './screen';
import { regionsOf } from './combat-menu';
import type { NpcCtx, NpcInput, NpcWait } from './npc';
import { NPC_LINE, type NpcNote } from './npc';

type Msg = (id: number) => string | undefined;
type Gen<T> = Generator<NpcWait, T, NpcInput>;
const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');

/** A4 displacements of the talk unit */
export const TD = {
  win: -7876, col: -7872, who: -7870, verbA: -7868, verbB: -7866, quest: -7864, prev: -7862, gbase: -7860, nbase: -7858,
  S: -7856, Spl: -7854, Q: -7852, V: -7850, lS: -7848, lSpl: -7846, lQ: -7844, lF: -7842,
  F0: -7840, d7826: -7826, M: -7824, d7822: -7822, d7820: -7820, END: -7810, d7802: -7802, d7800: -7800, d7798: -7798,
  S2: -7796, S2pl: -7794, d7792: -7792, link: -7790, word: -7788, nNpc: -5788, nAll: -5790,
  qw: -5786, l5686: -5686, w3266: -3266, w3256: -3256, l5616: -5616, pairs: -5546, l5446: -5446, verbs: -5336, l5236: -5236, syn: -5166,
  missing: -22718, row18: -18482, row24: -18478, delay: -18604, rumour: -8846, npc: -8816, rec: -17922,
} as const;
/** the end of the talk unit's tables (A4-7790 .. here), for comparisons */
export const TALK_TABLES_END = -3246;
/** F0..F6: the question kinds a question word sets (LAB_1A23) */
const F = (k: number) => TD.F0 + 2 * k;
/** class-3 words (verbs, list A4-5336): index -> the flag LAB_1A67 sets (LAB_1A6A); index 1 is the end flag A4-7810 */
const VERB_FLAG = [-7812, -7810, -7818, -7816, -7814, -7806, -7804];

/** the screen side: the play screen and the window the unit prints in (A4-7876 holds a handle, the object is here) */
export interface TalkUi { s: W6Screen; ws: W6PlayWindows; msg: Msg; win: W6Win | null }
export interface TalkIO {
  ui: TalkUi;
  /** LAB_1848(member, script) for a reply starting with `$` (npc-script.ts); 1 ends the talk */
  script(member: number, idx: number): number | Gen<number>;
  /** the value written to A4-7876 while the window is open (the game's window pointer) */
  handle?: number;
}
interface T { c: NpcCtx; io: TalkIO; fx: Effect[] }

const G = (t: T, d: number) => t.c.a4 + d;
const rw = (t: T, d: number) => s16(t.c.m.u16(G(t, d)));
const ww = (t: T, d: number, v: number) => t.c.m.w16(G(t, d), v & 0xffff);

// ---- strings (the C library routines the unit calls, on byte arrays) ---------------------------------------------------------------------
type B = Uint8Array;
const buf = (n = 256): B => new Uint8Array(n);
function strlen(b: B, o = 0): number { let n = 0; while (o + n < b.length && b[o + n]) n++; return n; }
function cstrMem(m: W6Bytes, a: number, max = 256): B {
  const out = buf(max + 1);
  for (let i = 0; i < max; i++) { const v = m.u8(a + i); out[i] = v; if (!v) break; }
  return out;
}
function strcpy(d: B, dofs: number, s: B, sofs = 0): void {
  for (let i = 0; ; i++) { const v = s[sofs + i] ?? 0; if (dofs + i < d.length) d[dofs + i] = v; if (!v) break; }
}
/** LAB_1FD4 (CODE+0x553d6): strncpy with zero padding; the count is an unsigned word */
function strncpy(d: B, dofs: number, s: B, sofs: number, n: number): void {
  n &= 0xffff;
  let i = 0;
  for (; i < n; i++) { const v = s[sofs + i] ?? 0; if (dofs + i < d.length) d[dofs + i] = v; if (!v) { i++; break; } }
  for (; i < n && dofs + i < d.length; i++) d[dofs + i] = 0;
}
/** LAB_1F7F (CODE+0x54d86): strncmp, unsigned bytes; a count of 0 or a negative word compares equal */
function strncmp(a: B, ao: number, b: B, bo: number, n: number): number {
  let d0 = s16(n - 1);
  if (d0 < 0) return 0;
  for (let i = 0; ; i++) {
    const x = a[ao + i] ?? 0, y = b[bo + i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
    if (!x) return 0;
    if (--d0 < 0) return 0;
  }
}
/** LAB_028F (CODE+0x4276): the index of `ch` in the string, or -1 */
function index(b: B, o: number, ch: number): number {
  for (let i = 0; ; i++) { const v = b[o + i] ?? 0; if (!v) return -1; if (v === (ch & 0xff)) return i; }
}
const strOf = (t: string | undefined): B => { const s = t ?? ''; const b = buf(s.length + 1); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff; return b; };

/** LoadMessage (CODE+0x872) into a byte array: a missing id sets A4-22718 and leaves the buffer alone */
function load(t: T, id: number, d: B, dofs = 0): boolean {
  const s = t.io.ui.msg(id & 0xffff);
  if (s === undefined) { ww(t, TD.missing, 1); return false; }
  const b = strOf(s);
  const n = Math.min(strlen(b), 79);
  for (let i = 0; i < n; i++) if (dofs + i < d.length) d[dofs + i] = b[i]!;
  if (dofs + n < d.length) d[dofs + n] = 0;
  ww(t, TD.missing, 0);
  return true;
}
/** LoadMessage into the game's memory (talkInit's tables) */
function loadMem(c: NpcCtx, msg: Msg, id: number, a: number): boolean {
  const s = msg(id & 0xffff);
  if (s === undefined) { c.m.w16(c.a4 + TD.missing, 1); return false; }
  const b = strOf(s), n = Math.min(strlen(b), 79);
  for (let i = 0; i < n; i++) c.m.w8(a + i, b[i]!);
  c.m.w8(a + n, 0);
  c.m.w16(c.a4 + TD.missing, 0);
  return true;
}
/** LAB_0039 (CODE+0x6ac): the first `ch` of `d` replaced by the string `s` */
function subst(d: B, s: B, ch: number): void {
  const out: number[] = [];
  let c = ch & 0xff;
  for (let i = 0; d[i]; i++) {
    if (c && d[i] === c) { for (let j = 0; s[j]; j++) out.push(s[j]!); c = 0; } else out.push(d[i]!);
  }
  for (let i = 0; i < out.length && i < d.length; i++) d[i] = out[i]!;
  if (out.length < d.length) d[out.length] = 0;
}

// ---- talkInit: JT -32178 = LAB_1B2C ------------------------------------------------------------------------------------------------------
/** LAB_1B2C (CODE+0x496d6): the parser's tables from the messages (no picture, no input) */
export function talkInit(c: NpcCtx, msg: Msg): void {
  const { m, a4 } = c;
  const W = (d: number) => s16(m.u16(a4 + d));
  m.w16(a4 + TD.gbase, 0x1f40);
  m.w16(a4 + TD.nbase, m.u16(a4 - 8854));
  m.w16(a4 + TD.verbA, m.u16(a4 - 8850));
  m.w16(a4 + TD.verbB, m.u16(a4 - 8848));
  // LAB_1B1E(npc base, common base): the topic entries, the NPC's first (count A4-5788), then the common ones (total A4-5790)
  const tmp = buf(96);
  let n = 0;
  for (const [base, cnt] of [[W(TD.nbase), TD.nNpc], [W(TD.gbase), TD.nAll]] as const) {
    let id = base;
    for (;;) {
      const s = msg(id & 0xffff);
      if (s === undefined) { m.w16(a4 + TD.missing, 1); break; }
      m.w16(a4 + TD.missing, 0);
      const b = strOf(s); const L = Math.min(strlen(b), 79);
      for (let i = 0; i < L; i++) tmp[i] = b[i]!;
      tmp[L] = 0;
      m.w16(a4 + TD.link + 20 * n, (tmp[0]! - 0x20) & 0xffff);
      for (let i = 1; ; i++) { m.w8(a4 + TD.word + 20 * n + i - 1, tmp[i]!); if (!tmp[i]) break; }
      id = (id + 5) & 0xffff; n++;
    }
    m.w16(a4 + cnt, n);
  }
  const list = (first: number, count: number, at: number, stride: number) => { for (let k = 0; k < count; k++) loadMem(c, msg, first + k, a4 + at + stride * k); };
  list(0x1b58, 10, TD.qw, 10);
  list(0x1b76, 7, TD.l5686, 10);
  loadMem(c, msg, 0x1b80, a4 + TD.w3266);
  loadMem(c, msg, 0x1b81, a4 + TD.w3256);
  list(0x1b8a, 7, TD.l5616, 10);
  for (let k = 0; k < 5; k++) { loadMem(c, msg, 0x1b9e + 2 * k, a4 + TD.pairs + 20 * k); loadMem(c, msg, 0x1b9e + 2 * k + 1, a4 + TD.pairs + 10 + 20 * k); }
  list(0x1bb2, 11, TD.l5446, 10);
  list(0x1bd0, 10, TD.verbs, 10);
  list(0x1be4, 7, TD.l5236, 10);
  list(0x1bf8, 0x26, TD.syn, 50);
}

// ---- the window and the printers ---------------------------------------------------------------------------------------------------------
function win(t: T): W6Win {
  const w = t.io.ui.win;
  if (!w) throw new Error('the talk window is not open');
  return w;
}
/** LAB_173C (CODE+0x3f930): scroll the window up a row (deferred, rows copied, the last row blanked by LAB_0020, undeferred, redrawn) */
function scroll(t: T, w: W6Win): void {
  const { s } = t.io.ui;
  s.begin(w);
  const rowB = 2 * w.w;
  for (let r = 0; r < w.h - 1; r++) w.cells.copyWithin(rowB * r, rowB * (r + 1), rowB * (r + 2));
  // LAB_0020(win, 0, h - 1, w - 1, h - 1): a line of blanks in colour 0
  const sp = new Uint8Array(w.w).fill(0x20);
  s.gotoxy(w, 0, w.h - 1);
  s.putsText(w, sp, 0);
  s.end(w);
  s.redraw(w);
  s.gotoxy(w, rw(t, TD.col), w.h - 1);
}
/** LAB_173F (CODE+0x3fa16): a new line (scrolling on the last row) at column A4-7872 */
export function newline(t: T): void {
  const w = win(t);
  if (w.cy >= w.h - 1) scroll(t, w);
  else t.io.ui.s.gotoxy(w, rw(t, TD.col), w.cy + 1);
}
/** LAB_179C (CODE+0x4070a): wait for Return or a click (its blinking marker is a frame effect, not drawn) */
function* moreWait(t: T): Gen<void> {
  for (;;) {
    const inp = yield { kind: 'more', regions: regionsOf(t.c.m, t.c.a4) };
    if ('click' in inp) return;
    if ('key' in inp && (inp.key & 0xff) === 0x0d) return;
  }
}
/** LAB_1A8E(text, colour) = JT -32190: the prefix controls, then word by word with wrapping (a word moves to a new line when it would pass the window's width) */
export function* printText(t: T, text: B, colour: number): Gen<void> {
  const { s } = t.io.ui;
  let o = 0;
  for (;;) {
    const ch = text[o] ?? 0;
    if (ch === 0x21) { newline(t); o++; }
    else if (ch === 0x25) { t.fx.push(['LAB_1796', hex16(rw(t, TD.delay))]); t.c.scene?.pause?.(rw(t, TD.delay)); o++; }
    else if (ch === 0x40) {
      const w = win(t), cx = w.cx, cy = w.cy;
      t.fx.push(['LAB_179C', '']);
      yield* moreWait(t);
      s.gotoxy(w, 0x27, 4); s.putText(w, 0x20, 0); s.gotoxy(w, cx, cy);
      newline(t); newline(t);
      o++;
    } else break;
  }
  const p = buf(256);
  strcpy(p, 0, text, o);
  let q = 0;
  while (strlen(p, q) > 0) {
    const w = win(t);
    const sp = index(p, q, 0x20);
    const L = sp >= 0 ? sp : strlen(p, q);
    if (((w.cx + L + 1) & 0xffff) > w.w) newline(t);
    if (w.cx === 0) w.cx = (w.cx + 1) & 0xff;
    if (sp >= 0) {
      p[q + sp] = 0;
      s.putsText(w, p.subarray(q), colour);
      w.cx = (w.cx + 1) & 0xff;
      q += sp + 1;
    } else {
      s.putsText(w, p.subarray(q), colour);
      w.cx = (w.cx + 1) & 0xff;
      p[q] = 0;
    }
  }
}
/** LAB_1A9F(msg, s): message `msg` with its first `^` replaced by `s`, printed in colour 5, then a new line */
function* say(t: T, id: number, str: B): Gen<void> {
  const b = buf(256);
  load(t, id, b);
  subst(b, str, 0x5e);
  yield* printText(t, b, 5);
  newline(t);
}
const EMPTY = buf(1);
/** LAB_1AA0(msg) = JT -32184: messages msg, msg + 1, ... until one is missing, then a new line */
export function* printMessages(t: T, id: number): Gen<void> {
  const b = buf(256);
  for (;;) {
    if (!load(t, id, b)) break;
    yield* printText(t, b, 5);
    id = (id + 1) & 0xffff;
  }
  newline(t);
}
/** LAB_182F (CODE+0x41ee6): the message window (rows 19-23, priority 0x1e), rows 18 and 24 deferred */
export function openWindow(c: NpcCtx, io: TalkIO): void {
  const { s, ws } = io.ui;
  c.m.w16(c.a4 + TD.col, 0); c.m.w16(c.a4 - 10900, 0); c.m.w16(c.a4 - 10898, 0);
  s.begin(ws.row18); s.begin(ws.row24);
  io.ui.win = s.create(0, 0x13, 0x28, 5, 0x1e, -1, 0, 1);
  const h = io.handle ?? TALK_HANDLE;
  c.m.w16(c.a4 + TD.win, h >>> 16); c.m.w16(c.a4 + TD.win + 2, h);
}
/** LAB_1830 (CODE+0x41f36): the message window closed, rows 18 and 24 back */
export function closeWindow(c: NpcCtx, io: TalkIO): void {
  const { s, ws } = io.ui;
  if (io.ui.win) s.destroy(io.ui.win, 0);
  io.ui.win = null;
  c.m.w16(c.a4 + TD.win, 0); c.m.w16(c.a4 + TD.win + 2, 0);
  s.end(ws.row18); s.end(ws.row24);
}
/** the engine's stand-in for the game's window pointer in A4-7876 (any value but 0) */
export const TALK_HANDLE = 0x00057876;

// ---- the line reader LAB_1781 ------------------------------------------------------------------------------------------------------------
/**
 * LAB_1781(win, buf, max, colour, mode) (CODE+0x403cc): a line typed at the cursor, a cursor glyph 0x61 after it. Keys are getkey's bytes
 * (a..z upper-cased): Return ends it, Backspace (8) takes the last character back (sound 0 when empty), a character 0x20..0x7f (mode 0;
 * mode 1: a digit) is added when the line is shorter than `max` (else sound 0); every other key is ignored. Clicks are not read.
 * Remake addition (user's decision 2026-12-24; the game has no such exit): the input `{ leave }` empties the line and returns true.
 */
export function* lineInput(t: T, w: W6Win, out: B, max: number, colour: number, mode: number, note?: NpcNote): Gen<boolean> {
  const { s } = t.io.ui;
  let x = w.cx, len = 0;
  const y = w.cy;
  out[0] = 0;
  s.putText(w, 0x61, 1);
  for (;;) {
    let k = -1;
    while (k < 0) {
      const inp = yield { kind: 'line', regions: regionsOf(t.c.m, t.c.a4), ...note, ...(note?.pick && mode === 1 ? { pick: { ...note.pick, typed: String.fromCharCode(...out.subarray(0, len)) } } : {}) };
      if ('key' in inp) { k = inp.key & 0xff; if (k >= 0x61 && k < 0x80) k &= 0xdf; }
      if ('leave' in inp) { s.gotoxy(w, x, y); s.putText(w, 0x20, 1); out[0] = 0; return true; }
    }
    if (k === 0x0d) { s.gotoxy(w, x, y); s.putText(w, 0x20, 1); return false; }
    s.gotoxy(w, x, y); s.putText(w, 0x20, 1); s.gotoxy(w, x, y);
    if (k === 8) {
      if (len > 0) {
        len--; out[len] = 0; x = s16(x - 1);
        s.gotoxy(w, x, y); s.putText(w, 0x20, 1); s.gotoxy(w, x, y);
      } else t.fx.push(['jt-32634', hex16(0)]);
    } else if (len >= s16(max)) t.fx.push(['jt-32634', hex16(0)]);
    else if ((mode === 0 && k >= 0x20 && k <= 0x7f) || (mode === 1 && k >= 0x30 && k <= 0x39)) {
      out[len] = k; len++; out[len] = 0;
      s.putText(w, k, colour);
      x = s16(x + 1);
    }
    s.putText(w, 0x61, 1);
  }
}

// ---- the parser ----------------------------------------------------------------------------------------------------------------------------
/** LAB_1A20(p, n): the first n characters become 'x' (a word is used up) */
function xfill(b: B, o: number, n: number): void { for (let k = 0; k < s16(n); k++) b[o + k] = 0x78; }
/** the string at an A4 table slot */
const slot = (t: T, d: number) => cstrMem(t.c.m, G(t, d));

/** LAB_1A41(word, kind, count) (CODE+0x47fea): a word of list `kind` (followed by a blank) at the word, used up; its index or -1 */
function listMatch(t: T, b: B, o: number, kind: number, count: number): number {
  const at = ({ 1: [TD.qw, 10], 2: [TD.l5236, 10], 3: [TD.verbs, 10], 4: [TD.l5616, 10], 7: [TD.pairs, 20], 8: [TD.l5686, 10], 9: [TD.l5446, 10] } as Record<number, [number, number]>)[kind];
  for (let j = 0; j < count; j++) {
    const e = buf(128);
    if (at) strcpy(e, 0, slot(t, at[0] + at[1] * j));
    const L = strlen(e); e[L] = 0x20; e[L + 1] = 0;
    if (strncmp(b, o, e, 0, strlen(e)) === 0) { xfill(b, o, strlen(e) - 1); return j; }
  }
  return -1;
}
/** LAB_1A4A(word, s) (CODE+0x4815e): the word starts with `s` (no blank after it): used up, 0; else -1 */
function prefixMatch(t: T, b: B, o: number, d: number): number {
  const s = slot(t, d);
  if (strncmp(b, o, s, 0, strlen(s)) === 0) { xfill(b, o, strlen(s) - 1); return 0; }
  return -1;
}
/** LAB_1A2E(i, out): topic i's singular: the word before its marker ('%', else '@', else '^'); no marker leaves `out` as it was */
function singular(t: T, i: number, out: B): void {
  const e = slot(t, TD.word + 20 * i);
  for (const mk of [0x25, 0x40, 0x5e]) {
    const p = index(e, 0, mk);
    if (p >= 0) { strncpy(out, 0, e, 0, p); out[p] = 0; return; }
  }
}
/** LAB_1A32(i, out): topic i's plural: 'stem%' -> stem + 'S'; 'word@' -> word; 'stem^d tail' -> stem less d characters + tail */
function plural(t: T, i: number, out: B): void {
  const e = slot(t, TD.word + 20 * i);
  let p = index(e, 0, 0x25);
  if (p >= 0) { strncpy(out, 0, e, 0, p + 1); out[p] = 0x53; out[p + 1] = 0; return; }
  p = index(e, 0, 0x40);
  if (p >= 0) { strncpy(out, 0, e, 0, p); out[p] = 0; return; }
  p = index(e, 0, 0x5e);
  if (p < 0) return;
  const d = s16((e[p + 1] ?? 0) - 0x30);
  strncpy(out, 0, e, 0, p - d);
  out[s16(p - d)] = 0;
  for (let j = p + 2; j < strlen(e); j++) { const L = strlen(out); out[L] = e[j]!; out[L + 1] = 0; }
}
/** LAB_1A38(i, plural, out) */
function form(t: T, i: number, pl: number, out: B): void { if (pl === 0) singular(t, i, out); else plural(t, i, out); }
/** LAB_1A3B(word, &plural) (CODE+0x47ece): a topic word (singular or plural, followed by a blank) at the word: used up, its index; or -1 */
function topicMatch(t: T, b: B, o: number, pl: (v: number) => void): number {
  const one = buf(), two = buf();
  for (let i = 0; i < rw(t, TD.nAll); i++) {
    singular(t, i, one); plural(t, i, two);
    let L = strlen(one); one[L] = 0x20; one[L + 1] = 0;
    L = strlen(two); two[L] = 0x20; two[L + 1] = 0;
    if (strncmp(b, o, one, 0, strlen(one)) === 0) { xfill(b, o, strlen(one) - 1); pl(0); return i; }
    if (strncmp(b, o, two, 0, strlen(two)) === 0) { xfill(b, o, strlen(two) - 1); pl(1); return i; }
  }
  return -1;
}
/** LAB_1A4D(out) (CODE+0x481a4): a word equal to the first of one of the five pairs becomes the pair's second */
function pairSwap(t: T, out: B): void {
  for (let j = 0; j < 5; j++) {
    const a = slot(t, TD.pairs + 20 * j);
    if (strncmp(out, 0, a, 0, 0x7fff) === 0) { strcpy(out, 0, slot(t, TD.pairs + 10 + 20 * j)); return; }
  }
}
/** LAB_1A57(buf, pos): the end of the word at `pos` (the first blank or the end), or -1 for no word */
function wordEnd(b: B, pos: number): number {
  let n = 0;
  while (b[pos + n] && b[pos + n] !== 0x20) n++;
  return n === 0 ? -1 : pos + n;
}
/** LAB_1A5C(word) (CODE+0x483a4): the synonym lines 'canonical/alt/alt/.../': a word equal to an alternative becomes the canonical word */
function synonym(t: T, word: B): void {
  for (let i = 0; i < 0x26; i++) {
    const line = cstrMem(t.c.m, G(t, TD.syn + 50 * i));
    const canon = buf(), piece = buf();
    let p = index(line, 0, 0x2f);
    strncpy(canon, 0, line, 0, p); canon[p] = 0x20; canon[p + 1] = 0;
    let k = s16(p + 1);
    do {
      p = index(line, k, 0x2f);
      strncpy(piece, 0, line, k, p);
      piece[p] = 0x20; piece[p + 1] = 0;
      k = s16(k + p + 1);
      if (strncmp(word, 0, piece, 0, strlen(piece)) === 0) { strcpy(word, 0, canon); return; }
    } while (line[k]);
  }
}
/** LAB_1A61(buf) (CODE+0x48508): the line rebuilt word by word, each word through the synonym lines and followed by a blank */
export function normalise(t: T, b: B): void {
  const tmp = buf();
  strcpy(tmp, 0, b);
  let out = 0, pos = 0;
  for (;;) {
    while (tmp[pos] === 0x20) pos++;
    const e = wordEnd(tmp, pos);
    if (e !== -1) {
      const word = buf();
      strncpy(word, 0, tmp, pos, e - pos);
      word[e - pos] = 0x20; word[e - pos + 1] = 0;
      synonym(t, word);
      for (let j = 0; j < strlen(word); j++) b[out + j] = word[j]!;
      out += strlen(word);
    }
    pos = e;
    if (pos === -1) break;
  }
  b[out] = 0;
}
/** LAB_1A28(buf) (CODE+0x47b84): '?' sets A4-7864 and becomes a blank, '!' '.' ',' become blanks */
function punctuation(t: T, b: B): void {
  ww(t, TD.quest, 0);
  for (let k = 0; k < strlen(b); k++) {
    const ch = b[k]!;
    if (ch === 0x3f) { ww(t, TD.quest, 1); b[k] = 0x20; }
    else if (ch === 0x21 || ch === 0x2e || ch === 0x2c) b[k] = 0x20;
  }
}
/** LAB_1A23(k): a question word's kind: M = 1; -1 clears M, 0..6 set F0..F6 */
function questionKind(t: T, k: number): void {
  ww(t, TD.M, 1);
  if (k === -1) ww(t, TD.M, 0);
  else if (k >= 0 && k <= 6) ww(t, F(k), 1);
}
/** LAB_1A67(word) (CODE+0x485aa): the word's class (the previous word's class is A4-7862) and its effect on the sentence */
function classify(t: T, b: B, o: number): number {
  const prev = rw(t, TD.prev);
  let r = listMatch(t, b, o, 2, 7);
  if (r !== -1) return 2;
  r = listMatch(t, b, o, 3, 10);
  if (r !== -1) {
    ww(t, TD.V, r);
    if (r >= 0 && r < 7) t.c.m.w16(G(t, VERB_FLAG[r]!), 1);
    return 3;
  }
  r = listMatch(t, b, o, 8, 7);
  if (r !== -1) {
    ww(t, TD.M, 1); ww(t, TD.lF, r); questionKind(t, r); ww(t, TD.Q, -1); ww(t, TD.d7792, -1);
    return 8;
  }
  r = listMatch(t, b, o, 4, 7);
  if (r !== -1) {
    if (prev === 7 || prev === 0) { ww(t, TD.d7822, 1); ww(t, TD.d7802, rw(t, TD.d7798)); }
    if (r === 0) ww(t, TD.d7826, 1);
    return 4;
  }
  if (prefixMatch(t, b, o, TD.w3266) !== -1) { ww(t, TD.d7820, 1); return 5; }
  r = listMatch(t, b, o, 1, 10);
  if (r !== -1) {
    if (prev === 6) { ww(t, TD.Q, -1); const x = rw(t, TD.d7802); ww(t, TD.d7802, rw(t, TD.d7800)); ww(t, TD.d7800, x); }
    if (rw(t, TD.Q) !== -1) ww(t, TD.d7792, r); else ww(t, TD.Q, r);
    if (prev === 7) ww(t, TD.d7802, rw(t, TD.d7798));
    return 1;
  }
  if (prefixMatch(t, b, o, TD.w3256) !== -1) return 6;
  r = listMatch(t, b, o, 9, 11);
  if (r !== -1) {
    const S = rw(t, TD.S), lS = rw(t, TD.lS);
    if (S === -1 || S === 0) { ww(t, TD.S, lS); ww(t, TD.Spl, rw(t, TD.lSpl)); }
    else if (lS !== S && lS !== 0) { ww(t, TD.S2, lS); ww(t, TD.S2pl, rw(t, TD.lSpl)); }
    return 0;
  }
  let pl = 0;
  r = topicMatch(t, b, o, (v) => { pl = v; });
  if (r !== -1) {
    if (prev === 4) { ww(t, TD.M, 1); if (r === 0) ww(t, TD.d7802, 0); }
    else if (prev === 1) { if (r === 0) ww(t, TD.d7800, 0); }
    else if (prev === 6) { if (r === 0) ww(t, TD.d7800, 0); }
    if (r === 0) ww(t, TD.d7798, r);
    const S = rw(t, TD.S);
    if (S === -1 || S === 0) { ww(t, TD.S, r); ww(t, TD.Spl, pl); }
    else if (S !== r && r !== 0) { ww(t, TD.S2, r); ww(t, TD.S2pl, pl); }
    return 0;
  }
  r = listMatch(t, b, o, 7, 5);
  if (r !== -1) {
    if (prev === 4) { ww(t, TD.M, 1); ww(t, TD.d7802, r); }
    else if (prev === 1) ww(t, TD.d7800, r);
    else if (prev === 6) ww(t, TD.d7800, r);
    ww(t, TD.d7798, r);
    return 7;
  }
  if (prev === 6) ww(t, TD.Q, -1);
  return 10;
}

// ---- the answers ---------------------------------------------------------------------------------------------------------------------------
/** LAB_1A51(out, mode) (CODE+0x481f6): a random piece of the NPC's rumour list (message at record +112: two count bytes, then 'piece/...') becomes the subject */
function rumour(t: T, out: B, mode: number): void {
  const b = buf();
  load(t, rw(t, TD.rumour), b);
  const c0 = b[0]!, c1 = b[1]!;
  const pos: number[] = [];
  let n = 0, k = 2;
  for (;;) {
    const p = index(b, k, 0x2f);
    if (p === -1) break;
    pos[n] = k; k += p + 1; n++;
  }
  pos[n] = k;
  let pick: number;
  if (mode === 0) { if (n > c0) n = c0; pick = t.c.random(n); }
  else { n -= c1; pick = t.c.random(n) + c1; }
  pick = s16(pick);
  const L = s16((pos[pick + 1] ?? 0) - (pos[pick] ?? 0));
  strncpy(out, 0, b, pos[pick] ?? 0, L);
  out[(L - 1) & 0xff] = 0;
  strcpy(b, 0, out);
  b[(L - 1) & 0xff] = 0x20; b[L & 0xff] = 0;
  ww(t, TD.S, topicMatch(t, b, 0, (v) => ww(t, TD.Spl, v)));
}
/** LAB_1AC6(msg, fallback): a topic's reply: empty -> message 0x650 with the fallback's text; '$' + n -> script n (1 ends the talk); else the reply */
function* reply(t: T, id: number, fb: number): Gen<void> {
  const a = buf(), f = buf();
  load(t, id, a); load(t, fb, f);
  if (a[0] === 0) { yield* say(t, 0x650, f); return; }
  if (a[0] === 0x24) {
    t.fx.push(['LAB_1848', hex16(rw(t, TD.who)) + hex16(a[1]!)]);
    const r = t.io.script(rw(t, TD.who), a[1]!);
    const v = typeof r === 'number' ? r : yield* r;
    if (s16(v) === 1) ww(t, TD.END, 1);
    return;
  }
  yield* say(t, id, EMPTY);
}
/** LAB_1AA3 (CODE+0x48b86): sentences the unit answers at once (two topics, no subject, a second question word, a bare subject); 0 = go on */
function* check(t: T): Gen<number> {
  if (rw(t, TD.Q) === -1 && rw(t, TD.d7826) === 1) ww(t, TD.Q, 1);
  const out = buf();
  if (rw(t, TD.S2) !== -1) {
    form(t, rw(t, TD.S), rw(t, TD.Spl), out); pairSwap(t, out);
    const b = buf();
    load(t, 0x640, b); subst(b, out, 0x5e);
    yield* printText(t, b, 5);
    form(t, rw(t, TD.S2), rw(t, TD.S2pl), out); pairSwap(t, out);
    yield* say(t, 0x641, out);
    return -1;
  }
  if (rw(t, TD.V) === -1 && rw(t, TD.S) === -1) {
    const q = rw(t, TD.Q);
    if (q !== -1) yield* say(t, 0x642, slot(t, TD.qw + 10 * q));
    else if (t.c.random(2) === 0) yield* say(t, 0x643, EMPTY);
    else yield* say(t, 0x644, EMPTY);
    return -1;
  }
  if (rw(t, TD.d7792) !== -1) {
    const S = rw(t, TD.S);
    if (S !== -1) {
      form(t, S, 1, out); pairSwap(t, out);
      yield* say(t, 0x645, out);
      ww(t, TD.lQ, 1); ww(t, TD.lS, S); ww(t, TD.lSpl, rw(t, TD.Spl)); ww(t, TD.lF, 1);
    } else yield* say(t, 0x646, EMPTY);
    return -1;
  }
  if (rw(t, TD.V) === -1 && rw(t, TD.Q) === -1) {
    if (rw(t, TD.S) !== -1) { ww(t, TD.M, 1); ww(t, F(1), 1); ww(t, TD.Q, 1); return 0; }
    yield* say(t, 0x647, EMPTY);
    return -1;
  }
  return 0;
}
/** the party's attitude byte for this NPC in the talking member's record */
const attAddr = (t: T) => G(t, TD.rec + 360) + Math.imul(rw(t, TD.who), 0x1b0) + rw(t, TD.npc);
/** LAB_1AB4 (CODE+0x48d1e): a verb (class 3, A4-7850) */
function* verb(t: T): Gen<void> {
  ww(t, TD.Q, -1); ww(t, TD.S, -1); ww(t, TD.Spl, 0);
  const m = t.c.m;
  switch (rw(t, TD.V)) {
    case 0: yield* say(t, rw(t, TD.verbA), EMPTY); break;
    case 1:
      if (rw(t, TD.verbB) > 0) { yield* say(t, rw(t, TD.verbB), EMPTY); t.fx.push(['LAB_1796', hex16(rw(t, TD.delay))]); t.c.scene?.pause?.(rw(t, TD.delay)); }
      break;
    case 2:
      yield* say(t, 0x648, EMPTY);
      ww(t, TD.Q, rw(t, TD.lQ)); ww(t, TD.S, rw(t, TD.lS)); ww(t, TD.Spl, rw(t, TD.lSpl)); ww(t, TD.M, 1);
      questionKind(t, rw(t, TD.lF));
      break;
    case 3: yield* say(t, 0x649, EMPTY); ww(t, TD.lF, -1); break;
    case 4: yield* say(t, 0x64a, EMPTY); break;
    case 5: yield* say(t, 0x64b, EMPTY); break;
    case 6: {
      yield* say(t, 0x64c, EMPTY);
      const a = attAddr(t);
      m.w8(a, m.u8(a) - (t.c.random(5) + 1));
      if (t.c.random(2) === 1) ww(t, TD.END, 1);
      break;
    }
    case 7:
      yield* say(t, 0x64d, EMPTY);
      ww(t, TD.S, -1); ww(t, TD.Spl, 0); ww(t, TD.Q, -1); ww(t, TD.lS, -1); ww(t, TD.lSpl, 0); ww(t, TD.lQ, -1); ww(t, TD.lF, -1);
      break;
    case 8: yield* say(t, 0x64e, EMPTY); break;
    case 9: {
      yield* say(t, 0x64f, EMPTY);
      if (t.c.random(2) === 1) {
        const a = attAddr(t);
        if (s8(m.u8(a)) < 0x32) m.w8(a, m.u8(a) + t.c.random(3) + 1);
      }
      break;
    }
  }
}
/** LAB_1ACC(i): the reply base of topic i (the NPC's topics from record +104, the common ones from 0x1f40; five messages each) */
function replyBase(t: T, i: number): number {
  const n = rw(t, TD.nNpc);
  return s16(i < n ? i * 5 + rw(t, TD.nbase) : (i - n) * 5 + rw(t, TD.gbase));
}
/** LAB_1ACF (CODE+0x48fd8): a question (word Q, kinds F0..F6, mode M) about the subject topic (a negative link word points to its main entry) */
function* answer(t: T): Gen<void> {
  let tp = rw(t, TD.S);
  const lk = s16(t.c.m.u16(G(t, TD.link + 20 * tp)));
  if (lk < 0) tp = s16(tp + lk);
  const base = replyBase(t, tp);
  const f = (k: number) => rw(t, F(k)) === 1;
  const M = () => rw(t, TD.M);
  const q = rw(t, TD.Q);
  const out = buf();
  const qa = function* (): Gen<void> {                     // questions 0..3 after the special case of 0
    if (M() === 1) {
      if (![0, 1, 2, 3, 4, 5, 6].some((k) => rw(t, F(k)) !== 0)) ww(t, F(1), 1);
      if (f(0)) {
        if (s16(t.c.m.u16(G(t, TD.link + 20 * tp))) !== 0) { form(t, rw(t, TD.S), rw(t, TD.Spl), out); yield* say(t, 0x652, out); }
        else yield* reply(t, base + 1, 0x653);
      } else if (f(1)) yield* reply(t, base + 2, 0x654);
      else if (f(2)) yield* say(t, 0x655, EMPTY);
      else if (f(3)) yield* reply(t, base + 4, 0x656);
      else if (f(4)) yield* say(t, 0x657, EMPTY);
      else if (f(5)) yield* reply(t, base + 2, 0x658);
      else if (f(6)) yield* say(t, tp === 0 ? 0x65a : 0x65b, EMPTY);
    } else yield* say(t, tp === 0 ? 0x65c : 0x663, EMPTY);
  };
  switch (q) {
    case 0:
      if (M() === 1 && tp === 0 && (f(0) || f(1))) {
        if (rw(t, TD.rumour) > 0) { rumour(t, out, 0); yield* say(t, 0x651, out); } else yield* say(t, 0x666, EMPTY);
        return;
      }
      if (M() === 0 && rw(t, TD.d7822) === 0) { ww(t, TD.M, 1); ww(t, F(1), 1); }
      if (M() === 1 && (f(6) || f(1))) { yield* reply(t, base + 3, 0x659); return; }
      yield* qa();
      return;
    case 1: case 2: case 3: yield* qa(); return;
    case 4:
      if (M() === 1) {
        if (rw(t, TD.d7802) === 0) yield* say(t, f(1) ? 0x667 : 0x65f, EMPTY); else yield* say(t, 0x65b, EMPTY);
      } else yield* say(t, tp === 0 ? 0x660 : 0x65b, EMPTY);
      return;
    case 5:
      if (M() === 1) {
        if (rw(t, TD.d7802) === 0) yield* say(t, f(1) ? 0x668 : 0x65f, EMPTY); else yield* say(t, 0x65b, EMPTY);
      } else if (rw(t, TD.d7802) > 0) yield* reply(t, base + 3, 0x659);
      else yield* say(t, 0x664, EMPTY);
      return;
    case 6: case 7: yield* say(t, M() === 1 ? 0x65f : 0x665, EMPTY); return;
    case 8:
      if (M() !== 1) { yield* say(t, 0x661, EMPTY); return; }
      if (f(0)) yield* say(t, 0x65e, EMPTY);
      else if (f(1)) yield* reply(t, base + 2, 0x654);
      else if (f(3)) yield* reply(t, base + 4, 0x656);
      else if (f(4)) yield* say(t, 0x657, EMPTY);
      else if (f(2)) yield* say(t, 0x655, EMPTY);
      else yield* reply(t, base + 3, 0x659);
      return;
    case 9:
      if (M() !== 1) { yield* say(t, 0x663, EMPTY); return; }
      if (f(0) || f(4)) yield* say(t, 0x65e, EMPTY);
      else if (f(1)) yield* say(t, 0x662, EMPTY);
      else if (f(3)) yield* reply(t, base + 4, 0x656);
      else if (f(2)) yield* say(t, 0x655, EMPTY);
      else yield* reply(t, base + 3, 0x659);
      return;
  }
}
/** LAB_1B1A (CODE+0x494e8): a verb when there is no full question, then the question about the subject (remembered for "again") */
function* respond(t: T): Gen<void> {
  if (rw(t, TD.V) !== -1 && (rw(t, TD.Q) === -1 || rw(t, TD.S) === -1)) yield* verb(t);
  if (rw(t, TD.Q) !== -1 && rw(t, TD.S) !== -1) {
    yield* answer(t);
    ww(t, TD.lS, rw(t, TD.S)); ww(t, TD.lSpl, rw(t, TD.Spl)); ww(t, TD.lQ, rw(t, TD.Q)); ww(t, TD.lF, -1);
  }
}

/** the prompt (message 0x5e9 with `^` = the member's name) */
function prompt(t: T, who: number): B {
  const p = buf();
  load(t, 0x5e9, p);
  subst(p, cstrMem(t.c.m, G(t, TD.rec) + s16(who) * 0x1b0, 64), 0x5e);
  return p;
}

// ---- JT -32166 = LAB_1B35: the TALK option ---------------------------------------------------------------------------------------------------
export function* talk(c: NpcCtx, io: TalkIO, fx: Effect[], who: number): Gen<void> {
  const t: T = { c, io, fx };
  const { s, ws } = io.ui;
  ww(t, TD.who, who);
  for (let a = TD.S; a < TD.link; a += 2) ww(t, a, 0);
  ww(t, TD.lS, -1); ww(t, TD.lSpl, 0); ww(t, TD.lQ, -1); ww(t, TD.lF, -1);
  ww(t, TD.col, 0); ww(t, -10900, 0); ww(t, -10898, 0);
  s.begin(ws.row18); s.begin(ws.row24);
  io.ui.win = s.create(0, 0x13, 0x28, 5, 0x1e, -1, 0, 1);
  const h = io.handle ?? TALK_HANDLE;
  c.m.w16(G(t, TD.win), h >>> 16); c.m.w16(G(t, TD.win) + 2, h);
  // LAB_1B35's frame (LINK -102): the prompt at -99, a word at -82 (the line's length, then the word position), the line at -80. A prompt
  // of 17 characters or more runs into that word and the line, and the game prints it that way on every later turn.
  const fr = buf(102), PR = 3, POS = 20, LN = 22;
  const p = prompt(t, who);
  for (let k = 0; PR + k < fr.length; k++) { fr[PR + k] = p[k] ?? 0; if (!p[k]) break; }
  const max = s16(37 - strlen(fr, PR));
  const setPos = (v: number) => { fr[POS] = (v >>> 8) & 0xff; fr[POS + 1] = v & 0xff; };
  const w = io.ui.win;
  s.gotoxy(w, rw(t, TD.col), 0);
  do {
    s.putsText(w, fr.subarray(PR), 1);
    w.cx = (w.cx + 1) & 0xff;
    const b = fr.subarray(LN);
    if (yield* lineInput(t, w, b, max, 6, 0, { pick: { ask: NPC_LINE.talk }, member: who })) break;   // Esc (remake addition): the talk ends as by words of leave, back to the option menu
    newline(t);
    punctuation(t, b);
    const L = strlen(b);
    setPos(L);
    b[L] = 0x20; b[L + 1] = 0;
    normalise(t, b);
    setPos(0);
    ww(t, TD.S, -1); ww(t, TD.Spl, 0); ww(t, TD.Q, -1); ww(t, TD.V, -1);
    for (let k = 0; k < 8; k++) ww(t, F(k), 0);
    ww(t, TD.M, rw(t, TD.quest));
    for (let a = TD.d7822; a <= TD.d7802; a += 2) ww(t, a, 0);
    ww(t, TD.d7800, 1); ww(t, TD.d7798, -1); ww(t, TD.S2, -1); ww(t, TD.S2pl, 0); ww(t, TD.d7792, -1);
    let pos = 0;
    do {
      while (b[pos] === 0x20) { pos++; setPos(pos); }
      ww(t, TD.prev, classify(t, b, pos));
      pos = wordEnd(b, pos);
      setPos(pos);
    } while (pos !== -1);
    if (strlen(b) > 0) {
      if ((yield* check(t)) === 0) yield* respond(t);
    }
  } while (rw(t, TD.END) !== 1);
  s.destroy(w, 0);
  io.ui.win = null;
  c.m.w16(G(t, TD.win), 0); c.m.w16(G(t, TD.win) + 2, 0);
  s.end(ws.row18); s.end(ws.row24);
}

// ---- JT -32172 = LAB_1B2D: the script case 6 reply -------------------------------------------------------------------------------------------
/** what `talkReply` returns when the player turns away (Esc, remake addition) from a question the game asks until it is answered (arg != 1) */
export const TURNED_AWAY = -2;
export function* talkReply(c: NpcCtx, io: TalkIO, fx: Effect[], who: number, op: number, arg: number): Gen<number> {
  const t: T = { c, io, fx };
  const { s } = io.ui;
  const tab = buf();
  load(t, op, tab);
  const p = prompt(t, who);
  const max = s16(37 - strlen(p));
  for (;;) {
    yield* printMessages(t, s16(op + 2));
    const w = win(t);
    s.putsText(w, p, 1);
    w.cx = (w.cx + 1) & 0xff;
    const b = buf(256);
    if ((yield* lineInput(t, w, b, max, 6, 0, { pick: { ask: NPC_LINE.question }, member: who })) && arg !== 1) return TURNED_AWAY;   // with arg = 1 Esc is an empty line: the game's own miss
    newline(t);
    const L = strlen(b); b[L] = 0x20; b[L + 1] = 0;
    normalise(t, b);
    let k = 0;
    do {
      const n = index(tab, k + 1, 0x2f);
      for (let q = 0; b[q]; q++) if (strncmp(b, q, tab, k + 1, n) === 0) return tab[k]!;
      k = s16(k + n + 2);
    } while (tab[k]);
    if (arg === 1) return 1;
  }
}

/** the TalkIO of a meeting's screen (the window is shared with the script processor's message window) */
/** LAB_1A51(out, mode) for the spell effects (npc-magic.ts, spell 56): the piece into `out` (the talk tables as they stand) */
export function rumourPiece(c: NpcCtx, msg: Msg, fx: Effect[], out: Uint8Array, mode: number): void {
  rumour({ c, io: { ui: { msg } } as unknown as TalkIO, fx }, out, mode);
}
export function talkUi(s: W6Screen, ws: W6PlayWindows, msg: Msg): TalkUi { return { s, ws, msg, win: null }; }

/** JT -32184 = LAB_1AA0(msg) for the script processor (case 1) */
export function* talkPrint(c: NpcCtx, io: TalkIO, fx: Effect[], id: number): Gen<void> { yield* printMessages({ c, io, fx }, id); }
/** JT -32190 = LAB_1A8E(the string at `addr`, colour), then LAB_173F (script case 6's follow-up message) */
export function* talkPrintAt(c: NpcCtx, io: TalkIO, fx: Effect[], addr: number, colour: number): Gen<void> {
  const t: T = { c, io, fx };
  yield* printText(t, cstrMem(c.m, addr), colour);
  newline(t);
}

// ---- the closing text's screen (LAB_1835, script case 41: the endings of the game, and one person's long text) --------------------------------
/**
 * LAB_1835's picture (CODE+0x41fdc, harness: oracle/npc_scene.py closing): a window (1, 1, 38, 23) over the whole play screen, the messages line by line by LAB_1831
 * (CODE+0x41f62: `!` skips a line, then the text centred, or behind `^` at the last line's column), a mark blinking in the bottom right corner (`mark`: phases 0 and 1
 * a blank, 2 and 3 tile 0x7e; it starts at 3 and goes on every eleventh pass of 2 x 10 ms), and at the end the window gone with rows 18 and 24 given back. The wait
 * takes Return or a click; the engine shows the mark lit (its blinking is the shell's time, not drawn).
 */
export function closingScreen(c: NpcCtx, io: TalkIO): { open(): void; line(msg: number): void; mark(phase: number): void; wait(): Gen<void>; close(): void } {
  const { s, ws } = io.ui, G = (d: number) => c.a4 + d, s16 = (v: number) => (v << 16) >> 16;
  let w: W6Win | null = null;
  const mark = (phase: number): void => { s.gotoxy(w!, 0x25, c.m.u16(G(-8800))); if (phase < 2) s.putText(w!, 0x20, 1); else s.putTile(w!, 0x7e, 1); };
  return {
    open: () => { w = s.create(1, 1, 0x26, 0x17, 0x1e, 1, 0, 1); },
    line: (msg) => {
      const b = new Uint8Array(81);
      load({ c, io, fx: [] }, msg, b);
      let o = 0;
      while (b[o] === 0x21) { o++; c.m.w16(G(-10898), c.m.u16(G(-10898)) + 1); }
      let x = 19 - Math.trunc((strlen(b, o) + 1) / 2);
      if (b[o] === 0x5e) { o++; x = s16(c.m.u16(G(-10900))); }
      s.gotoxy(w!, x & 0xffff, c.m.u16(G(-10898)));
      c.m.w16(G(-10900), x); c.m.w16(G(-10898), c.m.u16(G(-10898)) + 1);
      s.putsText(w!, b.subarray(o), c.m.u16(G(-31918)));
    },
    mark,
    wait: function* () { mark(3); yield* moreWait({ c, io, fx: [] }); },
    close: () => { if (w) s.destroy(w, 0); w = null; s.end(ws.row18); s.end(ws.row24); },
  };
}
