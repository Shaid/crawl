/**
 * Might & Magic II (Amiga): the front end, ported from the retail `mm2` (game-rules section 19, harness units `feroster` / `feinn` / `fecreate` / `feview` /
 * `femenu` / `fetext` / `feintro` / `feglobe` in `rules_oracle/rules11.py`). Every routine below was run WHOLE in the oracle with a scripted key stream and the
 * text screen recorded as a cell picture on the game's two drawing pages; a port must read only what the game read, write the same bytes, consume the same keys,
 * log the same host calls and show the same picture at every key wait (`__tests__/rules9.test.ts`).
 *
 * - CODE+0x826 the roster screen (party picking: A-X view a character, Ctrl-A..X add / remove, Space the other 24, 1-5 another town's roster, Z go, Esc the
 *   quit prompt) with the character page CODE+0x398C; CODE+0x1A1F8 the inn's hand-over to it.
 * - OVL+0x277E the character creation screen (OVL+0x26C0 loop: A-G exchange two stats, 1-8 make a character of that class, Space / Enter reroll, Esc).
 * - OVL+0x37FE the menu's roster viewer (A-X a character; Ctrl-D delete, Ctrl-N rename).
 * - OVL+0x2DDA the title's menu loop (three menus of two items, picked through Intuition's menu strip), OVL+0x3550 / 0x3AD2 / 0x3BDE its text pages,
 *   OVL+0x2AC0 the title animation (the tune, the clip scripts), OVL+0x7F4 the globe.32 text unpack.
 *
 * Drawing goes through `FeTty` (the text layer: `tools/mm-classic/mm2/textscreen.ts` implements it; `nullTty` draws nothing) and the strings through `FeText`
 * (the executable's own strings, read from the user's `mm2`). Retail text and tables are never in this file. The copy-protection screen OVL+0x1288 the
 * start-up runs before the roster screen is described in game-rules 19.6 and is not ported.
 */
import { type Mem, g, itemRecAt } from './rules-mem.ts';
import { randRange } from './rules.ts';
import { chargenSlot, chargenFlags, buildCharacter, rosterToggle } from './rules5.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const s8 = (v: number) => ((v & 0xff) << 24) >> 24;
const ESC = 0x1b;
const toupper = (c: number) => { c &= 0xffff; return c >= 0x61 && c <= 0x7a ? c - 32 : c; };

/** the text layer the routines draw with (CODE+0x22108 gotoxy, 0x22076 pen, 0x220BE inverse, 0x218EA putc, 0x22376 puts, 0x22480 / 0x2249C numbers, 0x42DC clear, 0x410A box,
 * 0x2215E backspace, 0x220E2 line mode, the graphics driver's page commands 1 / 8 / 9, 0x21704 fill pen, 0x217BA pixel fill) */
export interface FeTty {
  win: { cx: number };
  advance: number;
  gotoxy(c: number, r: number): void; pen(p: number): void; inverse(on: boolean): void; putc(ch: number): void; puts(s: ArrayLike<number>): void;
  number(v: number, width: number, pad: number): void; clear(c0: number, r0: number, c1: number, r1: number): void;
  box(tl: number, tr: number, bl: number, br: number, top: number, bottom: number, left: number, right: number): void;
  hline(c0: number, c1: number, row: number): void; vline(r0: number, r1: number, col: number): void;
  backspace(n: number): void; lineMode(v: number): void;
  setPage(p: number): void; copyPage(src: number, dst: number): void; copyRect(src: number, dst: number, x0: number, y0: number, x1: number, y1: number): void;
  fillPen(p: number): void; fillPx(x0: number, y0: number, x1: number, y1: number): void;
}
/** a text layer that draws nothing (the engine runs the routines for their state; the view replays them onto a TextScreen) */
export function nullTty(): FeTty {
  const f = () => {};
  return { win: { cx: 0 }, advance: 1, gotoxy: f, pen: f, inverse: f, putc: f, puts: f, number: f, clear: f, box: f, hline: f, vline: f, backspace: f, lineMode: f,
    setPage: f, copyPage: f, copyRect: f, fillPen: f, fillPx: f };
}
/** the executable's strings: a root `PEA d16(PC)` at CODE + site, an overlay one at OVL + site, the bytes at a CODE address (pointer tables in DATA point there) */
export interface FeText { pea(site: number): ArrayLike<number>; ovl(site: number): ArrayLike<number>; code(addr: number): ArrayLike<number> | null }
export const noText: FeText = { pea: () => [], ovl: () => [], code: () => [] };

/** host calls: the roster save CODE+0x339C, the spell book CODE+0x6732, quit CODE+0x5360 (throws `FeQuit` after), the map loader CODE+0x1B2A, the tune's notes CODE+0x77AA,
 * picture blits (driver command 0x13: clip, x, y), area saves 0x0B (x0, y0, x1, y1: returns the saved region) and puts back 0x0C (the region, which is freed), sound CODE+0x6FB8 */
export interface FeIo {
  /** CODE+0x22586: the next raw key */
  key(): number;
  call(name: string, args: number[]): number;
}
export class FeQuit extends Error { constructor() { super('quit'); } }

export interface Fe { m: Mem; t: FeTty; s: FeText; io: FeIo }
export interface FeOpts { /** null controls */ noTownCheck?: boolean; noHirelingFlag?: boolean; rollPasses?: number; noRaceMods?: boolean; noPad?: boolean }

const CODE_BASE = 0x100000;
const bytesAt = (F: Fe, p: number): ArrayLike<number> => {
  if (p === 0) return [];   // a table the start-up did not fill (no globe.32): nothing to print
  const c = p >= CODE_BASE && p < CODE_BASE + 0x2593c ? F.s.code(p) : null;
  if (c) return c;
  const out: number[] = [];
  for (let q = p; ; q++) { const b = F.m.r8(q); if (b === 0) break; out.push(b); }
  return out;
};
const ptrStr = (F: Fe, d: number) => bytesAt(F, F.m.r32(A(d)));
const tblStr = (F: Fe, d: number, i: number) => bytesAt(F, F.m.r32(A(d) + 4 * i));
const putsPea = (F: Fe, site: number) => F.t.puts(F.s.pea(site));
const putsOvl = (F: Fe, site: number) => F.t.puts(F.s.ovl(site));
const FRAME_PEN = -31313, TEXT_PEN = -31314;
const framePen = (F: Fe) => F.t.pen(F.m.r8(A(FRAME_PEN)));
const textPen = (F: Fe) => F.t.pen(F.m.r8(A(TEXT_PEN)));
const ROSTER = -10814, TOWN_BYTE = -10803, PARTY = -31082, PSIZE = -31066, TOWN = -31218, HIRE_FLAG = -31115;

// ---- the text layer's page and key routines --------------------------------------------------------------------------------------------------------------------
/** CODE+0x21EAE: the page the text layer draws on (A4-24974) */
export function selectPage(F: Fe, p: number) { if (p >= 0 && p <= 1) { F.t.setPage(p); F.m.w16(A(-24974), p); } }
/** CODE+0x21F5E (driver command 9, CODE+0x22F88): a whole page onto the other; from page 1 the two redraw flags A4-30046 / A4-30155 are read and cleared on the way */
export function copyPage(F: Fe, src: number, dst: number) {
  if (src < 0 || src > 1 || dst < 0 || dst > 1 || src === dst) return;
  if (src === 1) { if (F.m.r8(A(-30046))) F.m.w8(A(-30046), 0); if (F.m.r8(A(-30155))) F.m.w8(A(-30155), 0); }
  F.t.copyPage(src, dst);
}
/** CODE+0x21ED8 (command 8): a pixel rectangle of one page onto the other (clamped to the pixel window) */
export function copyRect(F: Fe, src: number, dst: number, x0: number, y0: number, x1: number, y1: number) {
  if (src < 0 || src > 1 || dst < 0 || dst > 1 || src === dst) return;
  const cx = (v: number) => Math.max(0, Math.min(319, s16(v))), cy = (v: number) => Math.max(0, Math.min(191, s16(v)));
  F.t.copyRect(src, dst, cx(x0), cy(y0), cx(x1), cy(y1));
}
/** CODE+0x42AA: raw keys until Esc or one in lo..hi (unsigned byte compares); the byte */
export function keyRange(F: Fe, lo: number, hi: number): number {
  for (;;) { const k = F.io.key() & 0xff; if (k === ESC || (k >= lo && k <= hi)) return k; }
}
/** CODE+0x428A: raw keys until `k` */
export function keyWait(F: Fe, k: number) { while ((F.io.key() & 0xffff) !== k) { /* again */ } }
/** CODE+0x3D8C: a key with the blinking cursor (the blink glyphs are drawn only while no key is waiting); the cell under the cursor is blanked without advancing */
export function keyCursor(F: Fe): number {
  const a = F.t.advance; F.t.advance = 0;
  const k = F.io.key() & 0xffff;
  F.t.putc(0x20);
  F.t.advance = a;
  return k;
}
/** CODE+0x3E32: a typed line of at most `max` characters into `buf` (Backspace / 0xF0 rub out, Esc clears, Enter ends); its length */
export function lineInput(F: Fe, buf: number[], max: number): number {
  let n = 0, k = 0;
  do {
    k = keyCursor(F) & 0xff;
    if ((k === 8 || k === 0xf0) && n) { F.t.backspace(1); n--; }
    else if (k >= 0x20 && k <= 0x7f && n < s16(max)) { buf[n++] = k; F.t.putc(k); }
  } while (k !== ESC && k !== 0x0d);
  if (k === ESC) { F.t.backspace(n); n = 0; }
  buf[n] = 0;
  return n;
}

// ---- small draw routines of the root hunk ----------------------------------------------------------------------------------------------------------------------
/** CODE+0x422A: the screen box (glyphs 1-4 corners, 5 top / bottom, 11 sides) */
const box422A = (F: Fe) => F.t.box(1, 2, 3, 4, 5, 5, 0x0b, 0x0b);
/** CODE+0x5312(n): clear the n-th of the rectangles at A4-0x745C / -0x7453 / -0x744A / -0x7441 */
export function clearArea(F: Fe, n: number) {
  const b = (d: number) => F.m.r8(A(d) + n);
  F.t.clear(b(-0x745c), b(-0x7453), b(-0x744a), b(-0x7441));
}
/** CODE+0x412: the bottom-row prompt of the roster screen */
const prompt412 = (F: Fe) => { F.t.gotoxy(0x0a, 0x17); putsPea(F, 0x424); };
/** CODE+0x6DA6: the bottom-row 'Esc to go back' line (the string pointer A4-0x7874) */
export const back6DA6 = (F: Fe) => { F.t.gotoxy(0x0b, 0x17); F.t.puts(ptrStr(F, -0x7874)); };
/** CODE+0x44E0: a rule over the bottom row */
export function rule44E0(F: Fe) { framePen(F); F.t.gotoxy(2, 0x17); for (let i = 0; i < 0x24; i++) F.t.putc(5); textPen(F); }
/** CODE+0x35AA: is roster index `idx` one of the eight party words */
export function inParty(m: Mem, idx: number): boolean { for (let k = 0; k < 8; k++) if (s16(m.r16(A(PARTY) + 2 * k)) === s16(idx)) return true; return false; }

/** CODE+0x448: the roster list, 24 records from `page`, two columns of 12; `town` != 0 lists only that town's characters (town + 1) and ticks the party */
export function rosterList(F: Fe, page: number, town: number) {
  const { m, t } = F;
  t.lineMode(2); t.gotoxy(0, 2);
  if (page === 0) { putsPea(F, 0x468); putsPea(F, 0x472); } else { putsPea(F, 0x47e); putsPea(F, 0x488); }
  t.lineMode(0);
  for (let i = 0; i < 24; i++) {
    const idx = i + page, rec = A(ROSTER) + idx * 130;
    const tb = m.r8(A(TOWN_BYTE) + idx * 130) & 0x7f;
    t.gotoxy((i > 11 ? 1 : 0) * 20 + 1, (i % 12) + 5);
    let mark = 0x20;
    if (town && inParty(m, idx) && tb === town) mark = 0x17;
    t.putc(mark); t.putc(0x41 + i); t.putc(0x2d); t.putc(0x20);
    let show = town ? tb === town : tb !== 0;
    if (page === 24 && show && m.r8(A(HIRE_FLAG) + i) === 0) show = false;
    if (show) {
      t.puts(bytesAt(F, rec)); t.putc(0x20);
      const cls = tblStr(F, -0x7928, m.r8(rec + 0x0f));
      t.putc(s8(cls[0] ?? 0) & 0xffff);
      if (!town) { t.putc(0x2f); t.number(tb, 1, 0x20); }
      else { t.putc(s8(cls[1] ?? 0) & 0xffff); t.putc(s8(cls[2] ?? 0) & 0xffff); }
    } else putsPea(F, 0x686);
  }
}

/** CODE+0x36AE: the condition word for condition byte `c` (the table A4-0x78A0) */
export function condition(F: Fe, c: number) {
  let i = 0;
  if (c === 0) i = 0;
  else if (c > 0x7f) i = c === 0x81 ? 8 : c === 0x82 ? 9 : 10;
  else { let prev; do { i++; prev = c; c >>= 1; } while (prev !== 1); }
  F.t.puts(tblStr(F, -0x78a0, i));
}
/** CODE+0x38C2: field `i` of the character page: its label (A4-0x74F0) at (A4-0x7520[i], A4-0x7508[i]), then the number, the two thievery words or the condition */
function field(F: Fe, i: number, v: number) {
  const { m, t } = F;
  t.gotoxy(m.r8(A(-0x7520) + i), m.r8(A(-0x7508) + i));
  t.puts(tblStr(F, -0x74f0, i));
  if (i < 20) t.number(v >>> 0, 1, 0x20);
  else if (i === 20) t.puts(tblStr(F, -0x78e0, v & 0x0f));
  else if (i === 21) t.puts(tblStr(F, -0x78e0, (v & 0xff) >> 4));
  else if (i === 22) condition(F, v & 0xff);
}
/** CODE+0x3730: the six equipped (column 4) or pack (column 0x17) items with their plus counts */
function items(F: Fe, rec: number, col: number) {
  const { m, t } = F;
  const ids = rec + (col === 0x17 ? 0x3a : 0x28), fl = rec + (col === 0x17 ? 0x46 : 0x34);
  for (let k = 0; k < 6; k++) {
    t.gotoxy(col, k + 13);
    const id = m.r8(ids + k);
    if (!id) continue;
    t.puts(bytesAt(F, itemRecAt(m, id, fl + k)));   // MM2: A4-16126 + 20 * id (item page: rules-mem)
    const plus = m.r8(fl + k) & 0x3f;
    if (plus) { t.putc(0x2b); t.number(plus, 1, 0x20); }
  }
}
/** CODE+0x398C: the character page of roster record `idx` (shown under the key `key`) */
export function characterPage(F: Fe, key: number, idx: number) {
  const { m, t } = F;
  const rec = A(ROSTER) + s16(idx) * 130;
  framePen(F); box422A(F); textPen(F);
  clearArea(F, 3);
  t.lineMode(0);
  t.gotoxy(1, 1); t.putc(s8(key) & 0xffff); putsPea(F, 0x39f0); t.puts(bytesAt(F, rec));
  putsPea(F, m.r8(rec + 0x0c) === 0 ? 0x3a0e : 0x3a1a);
  t.puts(tblStr(F, -0x78f4, m.r8(rec + 0x6a)));
  t.gotoxy(0x16, 1); t.putc(0x20); t.puts(tblStr(F, -0x7908, m.r8(rec + 0x0e))); t.putc(0x20); t.puts(tblStr(F, -0x7928, m.r8(rec + 0x0f)));
  if (m.r8(rec + 0x79) >= 0x80) t.putc(0x2b);
  field(F, 0, m.r8(rec + 0x71)); field(F, 1, m.r16(rec + 0x5e)); field(F, 2, m.r16(rec + 0x74)); field(F, 3, m.r8(rec + 0x21));
  field(F, 4, m.r8(rec + 0x6b)); field(F, 5, m.r16(rec + 0x58)); field(F, 6, m.r16(rec + 0x5a)); field(F, 7, m.r32(rec + 0x62));
  field(F, 8, m.r8(rec + 0x6c)); field(F, 9, m.r8(rec + 0x6d)); field(F, 10, m.r8(rec + 0x24)); field(F, 11, m.r8(rec + 0x72)); field(F, 12, m.r32(rec + 0x66));
  if (s16(idx) > 23) { t.gotoxy(0x18, 6); putsPea(F, 0x3bd8); t.gotoxy(0x22, 6); putsPea(F, 0x3bf0); }
  field(F, 13, m.r8(rec + 0x73)); field(F, 14, m.r16(rec + 0x5c)); field(F, 15, m.r8(rec + 0x6e)); field(F, 16, m.r8(rec + 0x1e));
  t.putc(0x25);
  field(F, 17, m.r8(rec + 0x25)); field(F, 18, m.r8(rec + 0x6f)); field(F, 19, m.r8(rec + 0x70));
  field(F, 20, m.r8(rec + 0x50)); field(F, 21, m.r8(rec + 0x50)); field(F, 22, m.r8(rec + 0x26)); field(F, 23, 0);
  for (let k = 0; k < 6; k++) { t.gotoxy(1, k + 13); t.putc(0x31 + k); t.putc(0x29); t.gotoxy(0x14, k + 13); t.putc(0x41 + k); t.putc(0x29); }
  back6DA6(F);
  items(F, rec, 4); items(F, rec, 0x17);
}

/** CODE+0x6E0: add or remove roster entry `idx` (0..47; 24.. hirelings) and tick or untick it in the list (the memory part is rules5 `rosterToggle`, harness 14.2) */
export function toggleMember(F: Fe, idx: number, o: FeOpts = {}) {
  const was = inParty(F.m, idx);
  const added = rosterToggle(F.m, idx, o.noHirelingFlag ? { noHireFlag: true } : {});
  let i = s16(idx); if (i >= 24) i -= 24;
  const at = () => F.t.gotoxy((i > 11 ? 1 : 0) * 20 + 1, (i % 12) + 5);
  if (was) { at(); F.t.putc(0x20); } else if (added) { at(); F.t.putc(0x17); }
}

/**
 * CODE+0x826: the roster screen. Returns the number of times Z left it with a party (the start-up loops until it is not 0). On the way out it sets the inn's town
 * (A4-31148), the party's position and facing from the town tables A4-0x7670 / -0x766B / -0x7666 and the facing mask (CODE+0x5636). Esc (outside mode 2 of
 * A4-31202) asks to quit: Y is the game's exit (host call `quit`, `FeQuit`).
 */
export function rosterScreen(F: Fe, o: FeOpts = {}): number {
  const { m, t } = F;
  let page = 0, redraw = 1, result = 0;
  selectPage(F, 0);
  framePen(F); box422A(F); textPen(F);
  clearArea(F, 3);
  t.gotoxy(0x0c, 0x12); putsPea(F, 0x878);
  t.gotoxy(5, 0x13); putsPea(F, 0x890);
  t.gotoxy(2, 1); putsPea(F, 0x8a8);
  t.gotoxy(2, 2); putsPea(F, 0x8c0);
  t.gotoxy(0x1f, 1); putsPea(F, 0x8d8);
  t.gotoxy(0x1d, 2); putsPea(F, 0x8f0);
  let k: number;
  do {
    let chars = 0, hire = 0;
    m.w8(A(-24161), 0); m.w8(A(-24162), 0);
    for (let n = 0; n < s16(m.r16(A(PSIZE))); n++) {
      const sl = s16(m.r16(A(PARTY) + 2 * n));
      if (sl === -1) continue;
      if (sl >= 0 && sl <= 23) { chars = (chars + 1) & 0xff; m.w8(A(-24162), chars); } else { hire = (hire + 1) & 0xff; m.w8(A(-24161), hire); }
    }
    t.gotoxy(0x1f, 2); t.putc(0x30 + chars);
    t.gotoxy(0x25, 2); t.putc(0x30 + hire);
    if (chars) { t.gotoxy(0x1b, 0x15); putsPea(F, 0x9ae); } else t.clear(0x1b, 0x15, 0x26, 0x15);
    t.gotoxy(0x0a, 4);
    if (chars + hire === 8) { t.inverse(true); putsPea(F, 0x9fc); t.inverse(false); } else t.clear(0x0a, 4, 0x1e, 4);
    if (redraw) {
      const town = m.r8(A(TOWN)), name = tblStr(F, -0x793c, town);
      t.gotoxy(0x12 - Math.trunc(name.length / 2), 0);
      t.putc(0x28); t.putc(0x31 + town); t.putc(0x2d); t.puts(name); t.putc(0x29);
      rosterList(F, page, town + 1);
      if (m.r8(A(-31202)) === 2) back6DA6(F); else prompt412(F);
      t.gotoxy(2, 0x15); putsPea(F, 0xad2);
      t.puts(tblStr(F, -0x77aa, page > 0 ? 1 : 0));
      redraw = 0;
    }
    k = toupper(keyRange(F, 1, 0x7a));
    const town1 = m.r8(A(TOWN)) + 1;
    const pageOk = (i: number) => page === 24 ? m.r8(A(HIRE_FLAG) + i) !== 0 : page === 0;
    if (k >= 0x41 && k <= 0x58) {
      const idx = k + page - 0x41;
      if ((o.noTownCheck || m.r8(A(TOWN_BYTE) + idx * 130) === town1) && pageOk(k - 0x41)) {
        copyPage(F, 0, 1);
        characterPage(F, k, idx);
        let k2: number;
        do {
          t.gotoxy(0x0a, 0x15); putsPea(F, 0xbb2);
          k2 = toupper(keyRange(F, 0x56, 0x76));
          if (k2 === 0x56) { t.clear(0x0a, 0x15, 0x1d, 0x15); F.io.call('spellbook', [idx]); }
        } while (k2 !== ESC);
        copyPage(F, 1, 0);
      }
    }
    if (k === 0x20) { page += 24; if (page > 24) page = 0; redraw = 1; }
    if (k >= 0x31 && k <= 0x35) {
      redraw = 1;
      m.w8(A(TOWN), k - 0x31);
      for (let n = 0; n < 8; n++) m.w16(A(PARTY) + 2 * n, 0xffff);
      framePen(F); t.gotoxy(0x0a, 0); for (let n = 0; n < 0x14; n++) t.putc(5); textPen(F);
      m.w16(A(PSIZE), 0); page = 0;
    }
    if (k >= 1 && k <= 0x18) {
      const idx = k + page - 1;
      if ((o.noTownCheck || m.r8(A(TOWN_BYTE) + idx * 130) === town1) && pageOk(k - 1)) { toggleMember(F, idx, o); redraw = 0; }
    }
    if (k === ESC && m.r8(A(-31202)) !== 2) {
      rule44E0(F);
      t.gotoxy(0x0a, 0x17); framePen(F); t.putc(0x5b); textPen(F); putsPea(F, 0xd8e); framePen(F); t.putc(0x5d); textPen(F);
      t.gotoxy(0x1d, 0x17);
      do k = toupper(keyCursor(F)); while (k !== 0x59 && k !== 0x4e);
      if (k === 0x4e) { rule44E0(F); prompt412(F); k = 0; }
      else { F.io.call('quit', []); throw new FeQuit(); }
    }
    if (k === 0x5a && (m.r8(A(-24162)) | m.r8(A(-24161)))) { result++; k = ESC; }
  } while (k !== ESC);
  const town = m.r8(A(TOWN));
  m.w8(A(-31148), town);
  m.w8(A(-31217), m.r8(A(-0x7670) + town));
  m.w8(A(-31216), m.r8(A(-0x766b) + town));
  m.w8(A(-31153), m.r8(A(-0x7666) + town));
  facingMask(m);
  return result;
}
/** CODE+0x5636: the facing mask / shift bytes A4-21976 / -21975 from the facing letter A4-31153 */
export function facingMask(m: Mem) {
  const f = s8(m.r8(A(-31153)));
  const t: Record<number, [number, number]> = { 0x4e: [0xc0, 6], 0x45: [0x30, 4], 0x53: [0x0c, 2], 0x57: [0x03, 0] };
  const v = t[f]; if (v) { m.w8(A(-21976), v[0]); m.w8(A(-21975), v[1]); }
}

/** CODE+0x60F4 (explore frame) and CODE+0x54F2 (a message on the status row): as tools/mm-classic/mm2/screen.ts, on the front end's text layer */
export function frame60F4(F: Fe) {
  const t = F.t;
  framePen(F); box422A(F);
  t.hline(0, 0x27, 0x10); t.hline(0, 0x27, 0x12); t.vline(0, 0x10, 0x1b);
  for (const c of [0x0c, 0x15, 0x1f]) t.vline(0x10, 0x12, c);
  textPen(F);
}
export function message54F2(F: Fe, msg: ArrayLike<number>) {
  const t = F.t;
  framePen(F); t.hline(0, 0x27, 0x12);
  if (!F.m.r8(A(-31205))) { framePen(F); for (const [c, r] of [[0x0c, 0x10], [0x15, 0x10], [0x1f, 0x10], [0x0c, 0x12], [0x15, 0x12], [0x1f, 0x12]]) { t.gotoxy(c, r); t.putc(5); } }
  textPen(F); t.clear(1, 0x11, 0x26, 0x11);
  t.lineMode(2); t.gotoxy(0, 0x11); t.puts(msg); t.lineMode(0);
}
/**
 * CODE+0x1A1F8: the inn hands over to the roster screen (opcode 0x0E selector 1 after the sign-in), then redraws the explore frame with its message, puts the
 * mode byte back, sets the 'reload' bytes (A4-31206 / -31218 = 0xFF, A4-31203 = 7) and calls the map loader for the chosen town (host call `goto`: screen
 * A4-31148, x, y); the party size is recounted and the events re-armed.
 */
export function innRoster(F: Fe, o: FeOpts = {}) {
  const { m } = F;
  const mode = m.r8(A(-31154));
  rosterScreen(F, o);
  m.w8(A(TOWN), 0xff);
  selectPage(F, 1); clearArea(F, 4); frame60F4(F); message54F2(F, F.s.pea(0x1a22e));
  copyPage(F, 1, 0); selectPage(F, 0);
  m.w8(A(-31154), mode); m.w8(A(-31206), 0xff); m.w8(A(TOWN), 0xff); m.w8(A(-31203), 7);
  F.io.call('goto', [m.r8(A(-31148)), m.r8(A(-31217)), m.r8(A(-31216))]);
  m.w16(A(PSIZE), 0);
  for (let n = 0; n < 8 && m.r16(A(PARTY) + 2 * s16(m.r16(A(PSIZE)))) !== 0xffff; n++) m.w16(A(PSIZE), m.r16(A(PSIZE)) + 1);
  m.w8(A(-31058), 1); m.w8(A(-31204), 0); m.w8(A(-31056), 0);
}

// ---- character creation (overlay) ------------------------------------------------------------------------------------------------------------------------------
/** the creation screen's working arrays (stack locals in the game): 7 stats and 8 class flags, reachable as memory for the rules5 routines */
class Scratch implements Mem {
  static BASE = 0x3f0000;
  b = new Uint8Array(16);
  private m: Mem;
  constructor(m: Mem) { this.m = m; }
  private in(a: number) { return a >= Scratch.BASE && a < Scratch.BASE + 16; }
  r8(a: number) { return this.in(a) ? this.b[a - Scratch.BASE] : this.m.r8(a); }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  r32(a: number) { return ((this.r16(a) << 16) | this.r16(a + 2)) >>> 0; }
  w8(a: number, v: number) { if (this.in(a)) this.b[a - Scratch.BASE] = v & 0xff; else this.m.w8(a, v); }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
  w32(a: number, v: number) { this.w16(a, v >>> 16); this.w16(a + 2, v); }
}
const ST = Scratch.BASE, FL = Scratch.BASE + 8;
interface Cg { F: Fe; x: Scratch; o: FeOpts }

/** OVL+0x1C0E: the creation screen's labels (the roster-full line when OVL+0x181E finds no free slot, the seven stat names, the eight classes, two help lines) */
function cgLabels(c: Cg) {
  const { F } = c, t = F.t;
  if (chargenSlot(F.m) === 0xffff) { t.gotoxy(9, 0x0b); putsOvl(F, 0x1c2a); }
  for (let i = 0; i < 7; i++) { t.gotoxy(2, i + 0x0c); t.puts(tblStr(F, -0x76b4, i)); }
  for (let i = 0; i <= 7; i++) { t.gotoxy(0x1b, i + 0x0c); putsOvl(F, 0x1c8e); t.puts(tblStr(F, -0x7928, i)); }
  t.gotoxy(2, 0x14); putsOvl(F, 0x1cc8); t.gotoxy(2, 0x15); putsOvl(F, 0x1ce0);
}
/** OVL+0x1D42: the seven stats (as unsigned words of the sign-extended bytes) and, with flags, the class numbers the stats allow */
function cgStats(c: Cg, flags: boolean) {
  const t = c.F.t;
  for (let i = 0; i < 7; i++) { t.gotoxy(0x14, i + 0x0c); t.number(s8(c.x.b[i]) & 0xffff, 2, 0x20); }
  if (flags) for (let i = 0; i <= 7; i++) { t.gotoxy(0x19, i + 0x0c); if (c.x.b[8 + i]) t.number(i + 1, 1, 0x20); else t.putc(0x20); }
}
/** OVL+0x175A: the eleven-step picture animation above the stats (throw.32 clips blitted on page 1, the band copied to page 0) */
function cgAnim(c: Cg) {
  const { F } = c, m = F.m;
  selectPage(F, 1);
  for (let i = 0; i < 11; i++) {
    if (i === 0) { F.t.fillPen(0); F.t.fillPx(8, 8, 0x137, 0x4f); }
    blit(F, i, s16(m.r16(A(-0x6344) + 2 * i)) - 1, s16(m.r16(A(-0x632e) + 2 * i)) + 8);
    copyRect(F, 1, 0, 8, 8, 0x137, 0x4f);
  }
  selectPage(F, 0);
}
/** CODE+0x2203C: a picture's clip at (x, y), clamped to the pixel window (driver command 0x13, a host call) */
function blit(F: Fe, clip: number, x: number, y: number) {
  const cx = Math.max(0, Math.min(319, s16(x))), cy = Math.max(0, Math.min(191, s16(y)));
  F.io.call('blit', [clip & 0xffff, cx, cy]);
}
/** OVL+0x1F84: roll the seven stats (three passes of rand(10, 79) / 10 each), the class flags (OVL+0x1DF4) and the display */
function cgRoll(c: Cg) {
  const x = c.x;
  for (let i = 0; i < 7; i++) x.b[i] = 0;
  for (let p = 0; p < (c.o.rollPasses ?? 3); p++) for (let i = 0; i < 7; i++) x.b[i] = (x.b[i] + Math.trunc((randRange(x, 10, 0x4f) & 0xff) / 10)) & 0xff;
  chargenFlags(x, ST, FL);
  cgStats(c, true);
}
/** OVL+0x201A: exchange stat `index` with the one a letter A-G picks (Esc or the same letter: no change) */
function cgExchange(c: Cg, index: number) {
  const { F } = c, t = F.t;
  t.clear(2, 0x14, 0x1d, 0x14); t.gotoxy(2, 0x15); putsOvl(F, 0x204e); t.gotoxy(0x11, 0x15); t.putc(s8(0x41 + index) & 0xffff); t.gotoxy(0x25, 0x15);
  let k: number;
  do k = toupper(keyRange(F, 0x41, 0x67)); while (k !== ESC && s16(k) > 0x47);
  if (k !== ESC) {
    k -= 0x41;
    if (s8(index) !== k) {
      const tmp = c.x.b[k]; c.x.b[k] = c.x.b[s8(index)]; c.x.b[s8(index)] = tmp;
      chargenFlags(c.x, ST, FL); cgStats(c, true);
    }
  }
  cgLabels(c);
}
/** OVL+0x214E: make a character of class `cls`: race (adds the race's stat modifiers), alignment, sex and a name; any Esc puts the rolled stats back.
 * A made character is built (OVL+0x185A, rules5 `buildCharacter`), the roster saved (host call), the animation plays, the stats are rerolled and A4-31054
 * goes down by 23 x the name loop's count. */
function cgMake(c: Cg, cls: number) {
  const { F } = c, t = F.t, m = F.m, x = c.x;
  let made = 0;
  const backup = Array.from(x.b.subarray(0, 7));
  const name = new Array<number>(11).fill(0);
  let race = 0, align = 0, sex = 0, n = 0;
  const cc = cls & 0xff;
  run: {
    if (x.b[8 + s16(cls)] === 0) break run;
    t.clear(0x18, 0x0c, 0x26, 0x14); t.clear(2, 0x15, 0x26, 0x15);
    t.gotoxy(0x17, 0x0c); putsOvl(F, 0x21d2); t.puts(tblStr(F, -0x7928, cc));
    for (let i = 0; i <= 4; i++) { t.gotoxy(0x19, i + 0x0e); t.number(i + 1, 1, 0x20); putsOvl(F, 0x2226); t.puts(tblStr(F, -0x7908, i)); }
    t.gotoxy(9, 0x14); putsOvl(F, 0x2260);
    let k = keyRange(F, 0x31, 0x35); if (k === ESC) break run;
    race = (k - 0x31) & 0xff;
    t.gotoxy(0x17, 0x0d); putsOvl(F, 0x229a); t.puts(tblStr(F, -0x7908, race));
    if (!c.o.noRaceMods) for (let i = 0; i < 7; i++) x.b[i] = (x.b[i] + m.r8(A(-0x7698) + race * 7 + i)) & 0xff;
    cgStats(c, false);
    t.clear(0x19, 0x0e, 0x26, 0x13);
    for (let i = 0; i <= 2; i++) { t.gotoxy(0x19, i + 0x0f); t.number(i + 1, 1, 0x20); putsOvl(F, 0x234c); t.puts(tblStr(F, -0x78f4, i)); }
    t.gotoxy(9, 0x14); putsOvl(F, 0x2386);
    k = keyRange(F, 0x31, 0x33); if (k === ESC) break run;
    align = (k - 0x31) & 0xff;
    t.gotoxy(0x17, 0x0e); putsOvl(F, 0x23c0); t.puts(tblStr(F, -0x78f4, align));
    t.clear(0x19, 0x0f, 0x26, 0x11);
    for (let i = 0; i <= 1; i++) { t.gotoxy(0x19, i + 0x10); t.number(i + 1, 1, 0x20); putsOvl(F, 0x242a); t.puts(tblStr(F, -0x78e8, i)); }
    t.gotoxy(9, 0x14); putsOvl(F, 0x2464);
    k = keyRange(F, 0x31, 0x32); if (k === ESC) break run;
    sex = (k - 0x31) & 0xff;
    t.gotoxy(0x17, 0x0f); putsOvl(F, 0x249e); t.puts(tblStr(F, -0x78e8, sex));
    t.clear(0x19, 0x10, 0x26, 0x11); t.clear(2, 0x14, 0x15, 0x14);
    t.lineMode(2); t.gotoxy(1, 0x14); putsOvl(F, 0x2502); putsOvl(F, 0x250c); t.lineMode(0);
    t.gotoxy(0x17, 0x11); putsOvl(F, 0x252c);
    n = lineInput(F, name, 10) & 0xff;
    if (n === 0) break run;
    made++;
    if (!c.o.noPad) while (n < 10) name[n++] = 0x20;
    name[10] = 0;
  }
  if (made) { buildCharacter(x, cc, race, align, sex, k2 => name[k2], ST); F.io.call('save', []); }
  else for (let i = 0; i < 7; i++) x.b[i] = backup[i];
  t.clear(2, 0x0c, 0x26, 0x15);
  cgLabels(c);
  if (made) { cgAnim(c); cgRoll(c); m.w16(A(-31054), m.r16(A(-31054)) - n * 23); }
  cgStats(c, true);
}
/** OVL+0x26C0: the creation loop (A-G exchange, 1-8 make one when a slot is free, Space animate and reroll, Enter reroll, Esc leave) */
function cgLoop(c: Cg) {
  cgRoll(c);
  let k: number;
  do {
    do k = toupper(c.F.io.key()) & 0xff; while (k === 0);
    if (s8(k) >= 0x41 && s8(k) <= 0x47) cgExchange(c, k - 0x41);
    if (s8(k) >= 0x31 && s8(k) <= 0x38 && chargenSlot(c.F.m) !== 0xffff) cgMake(c, k - 0x31);
    if (k === 0x20) { cgAnim(c); k = 0x0d; }
    if (k === 0x0d) cgRoll(c);
  } while (k !== ESC);
}
/** OVL+0x277E: the creation screen (drawn on page 1, shown, then the labels, the animation and the loop) */
export function createScreen(F: Fe, o: FeOpts = {}) {
  const c: Cg = { F, x: new Scratch(F.m), o };
  selectPage(F, 1); clearArea(F, 4); framePen(F); box422A(F); textPen(F); back6DA6(F);
  copyPage(F, 1, 0); selectPage(F, 0);
  F.t.gotoxy(0x0a, 0); putsOvl(F, 0x27da);
  cgLabels(c); cgAnim(c); cgLoop(c);
  selectPage(F, 0);
}

// ---- the roster viewer (overlay) --------------------------------------------------------------------------------------------------------------------------------
/** OVL+0x371C: delete roster record `idx` after a Y (the party is emptied and the roster saved); N puts the bottom rows back from page 1 */
function viewDelete(F: Fe, idx: number) {
  const { m, t } = F;
  t.clear(5, 0x14, 0x24, 0x15); framePen(F); box422A(F); textPen(F);
  t.gotoxy(0x0b, 0x14); t.puts(ptrStr(F, -0x103c));
  let k: number;
  do k = toupper(F.io.key()); while (k !== 0x4e && k !== 0x59);
  if (k === 0x59) {
    m.w8(A(TOWN_BYTE) + s16(idx) * 130, 0);
    m.w16(A(PSIZE), 0);
    for (let n = 0; n < 8; n++) m.w16(A(PARTY) + 2 * n, 0xffff);
    m.w16(A(-31054), 0x152); F.io.call('save', []); m.w16(A(-31054), 0x8b);
  } else copyRect(F, 1, 0, 0, 0xb7, 0x13f, 0xbf);
}
/** OVL+0x3650: rename roster record `idx` (a typed name of up to ten, padded with blanks; an empty one changes nothing) and save the roster */
function viewRename(F: Fe, idx: number, o: FeOpts) {
  const { m, t } = F;
  t.clear(5, 0x14, 0x24, 0x15); t.gotoxy(0x0a, 0x14); t.puts(ptrStr(F, -0x1040));
  const buf = new Array<number>(11).fill(0);
  let n = lineInput(F, buf, 10) & 0xffff;
  if (!n) return;
  if (!o.noPad) while (n < 10) buf[n++] = 0x20;
  buf[10] = 0;
  for (let i = 0; i < 11; i++) m.w8(A(ROSTER) + s16(idx) * 130 + i, buf[i]);
  m.w16(A(-31054), 0x152); F.io.call('save', []); m.w16(A(-31054), 0x8b);
  t.gotoxy(4, 1); t.puts(buf.slice(0, buf.indexOf(0) < 0 ? 11 : buf.indexOf(0)));
}
/** OVL+0x37FE: the roster viewer of the title menu: every record in use, A-X opens one (Ctrl-D delete, Ctrl-N rename; hirelings are view only), Space the other 24 */
export function viewRoster(F: Fe, o: FeOpts = {}) {
  const { m, t } = F;
  let page = 0;
  selectPage(F, 1); clearArea(F, 4); framePen(F); box422A(F); textPen(F);
  t.gotoxy(0x0f, 0); t.puts(ptrStr(F, -0x1038)); back6DA6(F);
  copyPage(F, 1, 0); selectPage(F, 0);
  rosterList(F, 0, 0);
  t.gotoxy(0x0c, 0x13); t.puts(ptrStr(F, -0x1034));
  t.gotoxy(9, 0x15); t.puts(ptrStr(F, -0x1030));
  t.gotoxy(0x15, 0x15); t.puts(tblStr(F, -0x77aa, 0));
  let k: number;
  do {
    k = toupper(keyRange(F, 0x20, 0x78));
    let changed = 0;
    if (k === 0x20) {
      page += 24; if (page > 24) page = 0;
      rosterList(F, page, 0);
      t.gotoxy(0x15, 0x15); t.puts(tblStr(F, -0x77aa, page > 0 ? 1 : 0));
    }
    if (k >= 0x41 && k <= 0x58) {
      const idx = k + page - 0x41;
      if (m.r8(A(TOWN_BYTE) + idx * 130) !== 0 && (page === 0 || (page === 24 && (o.noHirelingFlag || m.r8(A(HIRE_FLAG) + k - 0x41) !== 0)))) {
        copyPage(F, 0, 1);
        characterPage(F, k, idx);
        selectPage(F, 0);
        let k2: number;
        do {
          if (page !== 0) { keyWait(F, ESC); k2 = ESC; }
          else {
            t.gotoxy(5, 0x14); t.puts(ptrStr(F, -0x102c)); t.gotoxy(5, 0x15); t.puts(ptrStr(F, -0x1028));
            k2 = keyRange(F, 4, 0x0e);
            if (k2 === 4) { viewDelete(F, idx); changed++; if (m.r8(A(TOWN_BYTE) + idx * 130) === 0) k2 = ESC; }
            if (k2 === 0x0e) { viewRename(F, idx, o); changed++; }
          }
        } while (k2 !== ESC);
        if (changed) { selectPage(F, 1); rosterList(F, page, 0); selectPage(F, 0); changed = 0; }
        copyPage(F, 1, 0);
      }
    }
  } while (k !== ESC);
  selectPage(F, 0);
}

// ---- the title menu, its text pages, the title animation, the globe text --------------------------------------------------------------------------------------
/** OVL+0x351A + the common start of the text pages: page 1 cleared and boxed, the bottom line, shown */
function textPagePrelude(F: Fe) {
  selectPage(F, 1); clearArea(F, 4); framePen(F); box422A(F); textPen(F);
  F.t.gotoxy(0x0a, 0x17); putsOvl(F, 0x352c);
  copyPage(F, 1, 0); selectPage(F, 0);
}
export type TextPage = 'about' | 'backups' | 'ram';
export const TEXT_PAGE_ENTRY: Record<TextPage, number> = { about: 0x3550, backups: 0x3ad2, ram: 0x3bde };
/** OVL+0x3550 / 0x3AD2 / 0x3BDE: a page of the globe.32 text (14 centred lines; or a centred title and 14 / 9 lines from column 1), then a click or key (`wait`) */
export function textPage(F: Fe, which: TextPage, wait: () => void) {
  const t = F.t;
  textPagePrelude(F);
  t.lineMode(2);
  if (which === 'about') { t.gotoxy(0, 1); for (let i = 0; i < 14; i++) t.puts(tblStr(F, -0x10c0, i)); t.lineMode(0); }
  else {
    const [tb, n] = which === 'backups' ? [-0x1024, 15] : [-0xfa4, 10];
    t.gotoxy(0, 3); t.puts(tblStr(F, tb, 0)); t.lineMode(0);
    for (let i = 1; i < n; i++) { t.win.cx = 1; t.puts(tblStr(F, tb, i)); }
  }
  wait();
}
export type MenuItem = 'about' | 'town' | 'backups' | 'ram' | 'roster' | 'create';
/** the menu strip OVL+0x2DDA builds: menu 0 (about, town), menu 1 (backups, RAM page), menu 2 (roster viewer, new characters); a pick is MENUNUM | ITEMNUM << 5 */
export const MENU_PICK: Record<MenuItem, number> = { about: 0x00, town: 0x20, backups: 0x01, ram: 0x21, roster: 0x02, create: 0x22 };
export interface MenuHooks { pick(): number; anim(mode: number): void; strip(): void; unstrip(): void; run(item: Exclude<MenuItem, 'town'>): void }
/** OVL+0x2DDA: the title's menu loop; 0xFFFF (no pick) runs one animation step; 'town' ends it (and divides A4-31304 by 28) */
export function menuLoop(F: Fe, h: MenuHooks) {
  const m = F.m;
  let quit = 0;
  h.anim(0); h.strip();
  while (!quit) {
    const code = h.pick() & 0xffff;
    if (code === 0xffff) { h.anim(1); continue; }
    const menu = code & 0x1f, item = (code >> 5) & 0x3f;
    const go = (name: Exclude<MenuItem, 'town'>) => { h.unstrip(); h.run(name); h.strip(); };
    if (menu === 0) { if (item === 0) go('about'); else if (item === 1) { quit++; m.w16(A(-31304), Math.trunc(s16(m.r16(A(-31304))) / 28) & 0xffff); } }
    else if (menu === 1) { if (item === 0) go('backups'); else if (item === 1) go('ram'); }
    else if (menu === 2) { if (item === 0) go('roster'); else if (item === 1) go('create'); }
  }
  h.anim(2);
  m.w32(A(-4356), 1); h.unstrip(); m.w32(A(-4356), 0);
}
/** the title animation's clip scripts: rand(1, 100) picks one by these ranges (start, end exclusive, script A4 displacement); 60-61 and 68-100 pick none */
const SCRIPTS: [number, number, number][] = [[0, 50, -0x62c0], [50, 54, -0x62bb], [54, 56, -0x62b8], [56, 58, -0x62b2], [58, 60, -0x62a7], [62, 64, -0x629f], [64, 66, -0x6297], [66, 68, -0x628d]];
/**
 * OVL+0x2AC0: the title animation. Mode 0 plays the tune (pairs of note + 0x10 and a duration index at A4-0x6285, durations A4-0x61BC; `poll` stops it) and resets
 * the script state; mode 1 runs one step of the current clip script (picked by rand(1, 100) when none runs): codes 0-10 save the area under clip n (the first
 * two of a script) and blit it from introclips.32, 0x10 waits, 0x20 / 0x40 free the saved areas, 0x7F ends the script; mode 2 frees what is left.
 */
export function titleAnim(F: Fe, mode: number, poll: () => number) {
  const { m, io } = F;
  const CUR = -22058, C1 = -22054, C2 = -22050, CNT = -22060;
  if (mode === 0) {
    m.w32(A(CUR), 0); m.w32(A(C1), 0); m.w32(A(C2), 0); m.w16(A(CNT), 0);
    for (let i = 0; i < 0xc5;) {
      if (poll()) break;
      const note = s8(m.r8(A(-0x6285) + i++)) - 0x10;
      const di = s8(m.r8(A(-0x6285) + i++));
      let dur = m.r16(A(-0x61bc) + 2 * di);
      if (dur === 0) dur = 1;
      io.call('note', [note & 0xffff, dur]);
    }
    return;
  }
  if (mode === 2) {
    m.r32(A(C1)); m.r32(A(C2));   // the saved clip sets are freed (CODE+0x23EAA, not logged)
    m.w16(A(-31214), m.r16(A(-31212)));
    m.w32(A(C2), 0); m.w32(A(C1), 0);
    return;
  }
  const cur = m.r32(A(CUR));
  if (cur === 0) {
    const r = randRange(m, 1, 100) & 0xffff;
    const s = SCRIPTS.find(([lo, hi]) => r >= lo && r < hi);
    if (s) m.w32(A(CUR), A(s[2]));
    return;
  }
  const c = s8(m.r8(cur)) & 0xffff;
  m.w32(A(CUR), cur + 1);
  if (c === 0x7f) {
    m.w32(A(CUR), 0); m.w16(A(CNT), 0);
    m.r32(A(C2)); m.w32(A(C2), 0);
  } else if (c === 0x20) { const h = m.r32(A(C1)); io.call('unclip', [h >>> 16, h & 0xffff]); m.w32(A(C1), 0); }
  else if (c === 0x40) { const h = m.r32(A(C2)); io.call('unclip', [h >>> 16, h & 0xffff]); m.w32(A(C2), 0); }
  if (c <= 0x0a) {
    const x0 = m.r16(A(-0x6318) + 2 * c), y0 = (m.r16(A(-0x6302) + 2 * c) + 3) & 0xffff, x1 = m.r16(A(-0x62ec) + 2 * c), y1 = (m.r16(A(-0x62d6) + 2 * c) + 3) & 0xffff;
    const n = m.r16(A(CNT));
    if (n === 0) { m.w32(A(C1), io.call('clip', [x0, y0, x1, y1])); m.w16(A(CNT), n + 1); }
    else if (n === 1) { m.w32(A(C2), io.call('clip', [x0, y0, x1, y1])); m.w16(A(CNT), n + 1); }
    blit(F, c, x0, y0);
  }
}
/** OVL+0x7F4..0x9A2: unpack the globe.32 text in place (XOR with the 5-byte key at A4-0x7675) and fill the seven string pointer tables */
export const GLOBE_TABLES: [number, number][] = [[-4288, 14], [-4232, 18], [-4160, 7], [-4132, 15], [-4072, 17], [-4004, 10], [-3964, 23]];
export const GLOBE_LEN = 0xbe1;
export function unpackGlobe(m: Mem) {
  const buf = m.r32(A(-31290));
  let j = 0;
  for (let i = 0; i < GLOBE_LEN; i++) {
    const k = m.r8(A(-0x7675) + j++);
    if (j > 4) j = 0;
    m.w8(buf + i, m.r8(buf + i) ^ k);
  }
  let p = buf;
  for (const [d, n] of GLOBE_TABLES) for (let k = 0; k < n; k++) { m.w32(A(d) + 4 * k, p); while (m.r8(p++) !== 0) { /* to the NUL */ } }
}
