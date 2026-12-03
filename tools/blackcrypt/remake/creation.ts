/**
 * bcdfp's character creation screen (game-rules 32): a port of the overlay's own routines, run on the user's `bcdfp` (code and tables) and `bcdfo` (the art and fonts).
 *
 * What bcdfp does between its hardware take-over LAB_00B7 and LAB_00B8 (its main routine, code hunk +0x1248):
 *   LAB_0068   the current character = 0; the drawn screen cleared (LAB_0145); the portrait picker frame (descriptor 0 at 0,90), the four character panels (descriptor 1 at
 *              128, 5 + 49k), the title panel with the enter button (2 at 0,0), the Fighter's guild banner (8 at 0,65); the highlight rectangle (149,11, 33x26, colour 19) under the
 *              first portrait; per character: its name line (LAB_0083, the cursor on the first one), its portrait (LAB_010F at 150, 12 + 49k), its class sigil (descriptor
 *              4 + k at 150, 38 + 49k), its five stats and the pool (LAB_0080); the nine portraits of the current class (LAB_006F, at the region list's first nine places);
 *              the swap (LAB_0107) and the copy of the shown screen to the drawn one (LAB_011A); the library set-up (pointer at 123,70, SetMask(10): region presses and
 *              keys only, the region list).
 *   then       the fade in to the palette LAB_0148 (LAB_0131(1)), the copper effect on (LAB_00CD(1)) on band 0 (LAB_00CC(0)), a swap, the event loop LAB_0059, the copper
 *              effect off, the fade out; then LAB_0047 asks where to save (`game-menu.ts` `newParty`).
 *   LAB_0059   GetEvent until region 15 (the enter button) is pressed: regions 1-9 = a portrait of the current class (template word +36 = class * 9 + id - 1, LAB_0073);
 *              10-13 = a character panel (LAB_0075: that character becomes current (LAB_0074), then the click's point inside the panel against the ten arrow boxes
 *              (14 x 10 at the table A4-32480): odd box = lower the stat, even = raise it; any panel click ends with a swap); 14 (the guild banner) = the next character;
 *              keys (Amiga raw codes): 0x00-0x3F a letter (the 26-entry table A4-32556 gives 'A' + i; others nothing) appended while the name is shorter than 12;
 *              0x40 space (appended unless the name is empty or 12 long); 0x41 Backspace / 0x46 Del = remove the last letter, with a shift key (qualifier bit 0 or 1)
 *              clear the name; 0x44 Return / 0x4D cursor down = the next character, 0x4C cursor up = the previous one; everything else nothing.
 *              Raise: the stat is not 20 and the pool is not 0. Lower: the stat is not its class minimum. **No check on leaving**: the pool may be unspent and a name empty.
 *   The screen is double-buffered (two 6-plane 320 x 200 screens; LAB_0107 swaps at the vertical blank) and every change is drawn on both, so the port keeps both.
 *   The copper effect: colour 19 (the cursor) is reloaded on seven lines from the current character's name row (the band table) by a list the vertical blank rewrites:
 *   dark green for 15 blanks, a seven-step ramp for 26 (LAB_00D1(38): ramp for 38 after each typed key); below the band it keeps the last value (**code**).
 * Harness: `rules_oracle/oracle_chargen.c` runs LAB_0068 and LAB_0059 for real (`make_vectors_chargen.py` -> `vectors_chargen.json.gz`; `creation.test.ts`): every swap's
 * screen hash, the effect calls and the four templates at the end are equal. The copper effect and the fade timing are **code** (vertical blank read, not run).
 * Everything the screen shows is read from the user's files at the places the code points to (`parseCreation`, instruction-checked); nothing of the game is in this file.
 */
import { fnv1a } from './ending';
import type { MenuMsg, MenuYield } from './menu-screen';
import { CLASS_TEMPLATES, type CharDraft, type Stats } from './chargen';

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
function findAll(b: Uint8Array, pat: (number | null)[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + pat.length <= b.length; i += 2) { let ok = true; for (let k = 0; k < pat.length; k++) if (pat[k] !== null && b[i + k] !== pat[k]) { ok = false; break; } if (ok) out.push(i); }
  return out;
}
const hexPat = (s: string) => s.match(/../g)!.map(h => (h === '??' ? null : parseInt(h, 16)));

/** the code and data hunks of a two-hunk overlay (HUNK_CODE, HUNK_DATA; relocations skipped: the tables read here hold no pointers but the region list's, data-relative) */
export function overlayHunks(f: Uint8Array): { code: Uint8Array; data: Uint8Array } | null {
  if (f.length < 32 || u32(f, 0) !== 0x3f3 || u32(f, 4) !== 0) return null;
  const n = u32(f, 8), first = u32(f, 12), last = u32(f, 16); if (n > 16 || last < first) return null;
  let p = 20 + 4 * (last - first + 1);
  const hunks: Uint8Array[] = [];
  while (p + 8 <= f.length && hunks.length < 2) {
    const t = u32(f, p) & 0x3fffffff; p += 4;
    if (t === 0x3e9 || t === 0x3ea) { const sz = u32(f, p) * 4; p += 4; if (p + sz > f.length) return null; hunks.push(f.subarray(p, p + sz)); p += sz; }
    else if (t === 0x3ec) { for (;;) { const c = u32(f, p); p += 4; if (!c) break; p += 4 + 4 * c; } }
    else if (t === 0x3f2) { /* end of a hunk */ }
    else return null;
  }
  return hunks.length === 2 ? { code: hunks[0], data: hunks[1] } : null;
}

/** a LAB_010D blit descriptor (28 bytes; LAB_011E): colour planes at `src` (stride `stride`), the mask (one plane) at `mask`, all bcdfo offsets */
export interface CgDesc { src: number; stride: number; mask: number; w: number; h: number }
export interface CgRegion { x: number; y: number; w: number; h: number; id: number; mask: number }
export interface CreationExe {
  bcdfo: Uint8Array;
  descs: CgDesc[]; portrait: CgDesc;
  /** the region list A4-32766 in list order (the first nine are also the picker's portrait places) */
  regions: CgRegion[];
  /** the four class templates A4-32440, 38 bytes each: name[14], stats 5 words, pool, minimums 5 words, portrait */
  templates: Uint8Array;
  /** A4-32556: the raw key of 'A' + i */ keys: number[];
  /** A4-32480: the ten arrow boxes (x, y) inside a panel */ arrows: [number, number][];
  /** A4-32504: the six numbers' places (x, y) inside a panel */ nums: [number, number][];
  /** LAB_0148 */ palette: Uint16Array;
  /** bcdfo offsets of the text printer's mask font and colour font (LAB_00FD) */ fontMask: number; fontColour: number;
  /** the copper effect: the seven-step ramp, the band's first line per character, the display window's first line */ ramp: number[]; bands: number[]; diwLine: number;
}

/** read every table from the user's bcdfp (instruction-checked) and keep the user's bcdfo; null when the files are not the ones this port knows */
export function parseCreation(bcdfp: Uint8Array, bcdfo: Uint8Array): CreationExe | null {
  const h = overlayHunks(bcdfp); if (!h || bcdfo.length !== 63010) return null;
  const { code: c, data: d } = h;
  const one = (s: string) => { const m = findAll(c, hexPat(s)); return m.length === 1 ? m[0] : -1; };
  const pcrel = (at: number) => at + s16(c, at);   // (d16,PC): PC = the extension word
  // LAB_010E: MULU #$1C,D2; LEA LAB_010D(PC),A0; LEA 0(A0,D2.W),A0
  const i010E = one('c4fc001c41fa????41f02000');
  // LAB_010F: LEA LAB_010C(PC),A0; MULU #$240,D2; MOVEA.L #$60,A1
  const i010F = one('41fa????c4fc0240227c00000060');
  // LAB_0137: LEA LAB_0148(PC),A1; LEA 0(A1,D3.W),A1
  const i0137 = one('43fa????43f13000');
  // LAB_00FD: ADDA.L #$A148,A3 ... ADDA.L #$A320,A4 (the fonts, indexed by ASCII - 0x20)
  const fm = findAll(c, hexPat('d7fc????????c2fc0030')), fc = findAll(c, hexPat('d9fc????????7600'));
  // the A4 tables, each at its reading instruction: templates (LAB_0080: LEA -32440(A4),A0; MOVE.W 14(A0,D0.L),D5), numbers (LEA -32504(A4),A0; MOVE.W 0(A0,D0.L),D2),
  // arrows (LAB_007B: LEA -32480(A4),A0; MOVE.W 0(A0,D0.L),D3), raw keys (LAB_008A: LEA -32556(A4),A0; MOVE.W 0(A0,D0.L),D0; CMP.W 8(A5),D0), regions (LAB_0070: LEA -32766(A4),A0;
  // MOVE.W 0(A0,D0.L),D3)
  const a4 = (s: string) => { const at = one(s); return at < 0 ? -1 : 0x7ffe + s16(c, at + 2); };
  const tpl = a4('41ec????3a30080e'), num = a4('41ec????34300800'), key = a4('41ec????30300800b06d0008');
  const m36 = findAll(c, hexPat('41ec????36300800')).map(at => 0x7ffe + s16(c, at + 2));   // LAB_0070 (the list head, data +0) and LAB_007B (the arrows)
  const arrs = m36.filter(o => o !== 0), arr = arrs.length === 1 ? arrs[0] : -1;
  // the copper effect in the vertical blank: LEA ramp(PC),A1; MOVEQ #6,D0; ADDQ.L #6,A0; MOVE.W (A1)+,(A0)+; DBF; and LEA bands(PC),A0; MOVE.W 1068(A5),D0; ADD.W D0,D0;
  // MOVE.W 0(A0,D0.W),D1 (the blink and LAB_00D1 both copy the same ramp); and the display window: MOVE.L #$008Exx81,(A2)+; MOVE.L #$0090....,(A2)+
  const rampM = [...new Set(findAll(c, hexPat('43fa????70065c8830d951c8fffa')).map(at => at + 2 + s16(c, at + 2)))], iBand = one('41fa????302d042cd0403230'), iDiw = one('24fc008e??8124fc0090');
  if (rampM.length !== 1 || [i010E, i010F, i0137, tpl, num, arr, key, iBand, iDiw].some(v => v < 0) || fm.length !== 1 || fc.length !== 1) return null;
  if (m36.filter(o => o === 0).length !== 1) return null;
  const descAt = pcrel(i010E + 6), portAt = pcrel(i010F + 2), palAt = pcrel(i0137 + 2);
  const desc = (o: number): CgDesc | null => {
    if (u16(c, o) !== 0 || (c[o + 22] & 1)) return null;   // base = 0(A5) = bcdfo; flag bit 0 (the clipped path) is not used by these screens
    const size = u16(c, o + 14), w = 16 * ((size & 63) - 1), hh = size >> 6;
    if (w !== u16(c, o + 24) || hh !== u16(c, o + 26)) return null;
    const src = u32(c, o + 2), stride = u32(c, o + 6), bit1 = (c[o + 22] & 2) !== 0;
    if (stride !== (w / 8) * hh) return null;
    return bit1 ? { src, stride, mask: u32(c, o + 10), w, h: hh } : { src: src + stride, stride, mask: src, w, h: hh };
  };
  const descs: CgDesc[] = [];
  for (let i = 0; i < 23; i++) { const dd = desc(descAt + 28 * i); if (!dd) return null; descs.push(dd); }
  // LAB_010C: the portrait descriptor; LAB_010F writes its source (0x60 + tile * 0x240) before each blit
  if (u16(c, portAt + 14) !== 0x603 || !(c[portAt + 22] & 2)) return null;
  const portrait: CgDesc = { src: 0x60, stride: u32(c, portAt + 6), mask: u32(c, portAt + 10), w: 32, h: 24 };
  const regions: CgRegion[] = [];
  for (let o = 0, g = 0; g < 32; g++) {
    if (o + 14 > d.length) return null;
    regions.push({ x: s16(d, o), y: s16(d, o + 2), w: u16(d, o + 4), h: u16(d, o + 6), id: (d[o + 8] << 24) >> 24, mask: d[o + 9] });
    const nx = u32(d, o + 10); if (!nx) break; o = nx;
  }
  if (regions.length !== 15) return null;
  const rd = (o: number, n: number) => Array.from({ length: n }, (_v, i) => u16(d, o + 2 * i));
  const pair = (o: number, n: number) => Array.from({ length: n }, (_v, i) => [u16(d, o + 4 * i), u16(d, o + 4 * i + 2)] as [number, number]);
  const palette = new Uint16Array(32); for (let i = 0; i < 32; i++) palette[i] = u16(c, palAt + 2 * i);
  const rampAt = rampM[0], bandAt = pcrel(iBand + 2);
  return {
    bcdfo, descs, portrait, regions, templates: d.slice(tpl, tpl + 4 * 38), keys: rd(key, 26), arrows: pair(arr, 10), nums: pair(num, 6), palette,
    fontMask: u32(c, fm[0] + 2), fontColour: u32(c, fc[0] + 2),
    ramp: Array.from({ length: 7 }, (_v, i) => u16(c, rampAt + 2 * i)), bands: Array.from({ length: 4 }, (_v, i) => u16(c, bandAt + 2 * i)), diwLine: c[iDiw + 4],
  };
}

/** one event of bcdfp's input library as GetEvent (LAB_00EA) hands it over: code 2 = a left press in region `data`, 8 = a key press (Amiga raw code); `qual` = the
 *  qualifier byte 202(A5) (bit 0 / 1 = a shift key) */
export interface CgEvent { code: number; data: number; x: number; y: number; qual: number }
/** what the creation routines wait for: a swap at the vertical blank, a vertical blank of a fade step, the next event, or a call the oracle logs (F / C / B / L) */
export type CgStep = 'swap' | 'blank' | 'event' | { tok: string };
type Gen<T = void> = Generator<CgStep, T, CgEvent | null | undefined>;

export class CreationMachine {
  readonly exe: CreationExe;
  /** the two screens (40(A5) / 64(A5) tables): 6 planes of 8,000 bytes each, sequential */
  readonly scr = [new Uint8Array(48000), new Uint8Array(48000)];
  /** 996(A5): 0 = screen 0 shown, screen 1 drawn */
  flip = 0;
  /** A4-32440: the four templates, edited in place */
  readonly tpl: Uint8Array;
  /** A4-29132 */ cur = 0;
  /** the copper palette (32 colours; black before the fade in, hyp) */ readonly work = new Uint16Array(32);
  /** the copper effect: 1070 on, 1072 counter, 1074 lit, 1068 pending band, the seven lines and values */
  cop = { on: 0, count: 30, lit: 0, pending: -1, lines: [0x51, 0x51, 0x51, 0x51, 0x51, 0x51, 0x51], vals: [0, 0, 0, 0, 0, 0, 0] };
  rev = 0;
  constructor(exe: CreationExe) { this.exe = exe; this.tpl = exe.templates.slice(); }
  get shown() { return this.scr[this.flip]; }
  get drawn() { return this.scr[this.flip ^ 1]; }

  // ── the blits (LAB_011E / LAB_010F / LAB_0110 / LAB_00FD / LAB_011B / LAB_0145), as the blitter leaves the screen: a linear bit address y * 320 + x wraps rows ──
  private put(b: Uint8Array, bit: number, colour: number) {
    if (bit < 0 || bit >= 64000) return;
    const o = bit >> 3, m = 0x80 >> (bit & 7);
    for (let p = 0; p < 6; p++) { if ((colour >> p) & 1) b[p * 8000 + o] |= m; else b[p * 8000 + o] &= ~m; }
  }
  /** LAB_011E (flag bit 0 clear): the mask (A, fixed) cuts the colour planes (B) into the drawn screen */
  blitDesc(dsc: CgDesc, x: number, y: number) {
    const f = this.exe.bcdfo, rb = dsc.w >> 3, b = this.drawn;
    for (let j = 0; j < dsc.h; j++) for (let i = 0; i < dsc.w; i++) {
      const byte = j * rb + (i >> 3), m = 0x80 >> (i & 7);
      if (!(f[dsc.mask + byte] & m)) continue;
      let v = 0; for (let p = 0; p < 6; p++) if (f[dsc.src + p * dsc.stride + byte] & m) v |= 1 << p;
      this.put(b, (y + j) * 320 + x + i, v);
    }
    this.rev++;
  }
  desc(i: number, x: number, y: number) { this.blitDesc(this.exe.descs[i], x, y); }
  /** LAB_010F: a 32 x 24 portrait (tile `t` of bcdfo at 0x60 + t * 0x240), masked by LAB_010C's mask */
  portrait(t: number, x: number, y: number) { const p = this.exe.portrait; this.blitDesc({ ...p, src: 0x60 + t * 0x240 }, x, y); }
  /** LAB_0118 -> LAB_0110: the rectangle filled with colour `c` (two passes: whole words from x, then the last w & 15 pixels) */
  rect(x: number, y: number, w: number, h: number, c: number) {
    const b = this.drawn;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.put(b, (y + j) * 320 + x + i, c);
    this.rev++;
  }
  /** LAB_00FD: the string (bytes until NUL) as 8 x 8 glyphs from x, the mask font cutting the colour font (6 planes, plane-major inside a glyph) */
  text(s: Uint8Array, x: number, y: number) {
    const f = this.exe.bcdfo, b = this.drawn;
    for (let k = 0; k < s.length && s[k] && k < 32; k++) {
      const g = (s[k] - 0x20) & 0xff, mo = this.exe.fontMask + 8 * g, co = this.exe.fontColour + 48 * g;
      for (let r = 0; r < 8; r++) for (let i = 0; i < 8; i++) {
        const m = 0x80 >> i; if (!(f[mo + r] & m)) continue;
        let v = 0; for (let p = 0; p < 6; p++) if (f[co + 8 * p + r] & m) v |= 1 << p;
        this.put(b, (y + r) * 320 + x + 8 * k + i, v);
      }
    }
    this.rev++;
  }
  /** LAB_011A: the shown screen copied to the drawn one */
  copyShown() { this.drawn.set(this.shown); this.rev++; }
  /** LAB_0145 */ clearDrawn() { this.drawn.fill(0); this.rev++; }
  /** LAB_0107: the tables trade places; the vertical blank loads the new bit-plane pointers (the routine waits for it) */
  *swap(): Gen { this.flip ^= 1; this.rev++; yield 'swap'; }

  // ── the templates ──
  word(c: number, k: number) { return u16(this.tpl, 38 * c + 14 + 2 * k); }
  setWord(c: number, k: number, v: number) { const o = 38 * c + 14 + 2 * k; this.tpl[o] = (v >> 8) & 255; this.tpl[o + 1] = v & 255; }
  name(c: number) { const o = 38 * c; let n = 0; while (n < 14 && this.tpl[o + n]) n++; return this.tpl.subarray(o, o + n); }

  // ── the routines ──
  /** LAB_0083: the name line of character `c` (cleared to colour 40, the name centred, the cursor after it when `cursor`) */
  nameLine(c: number, cursor: boolean) {
    const nm = this.name(c), len = nm.length, x = (((12 - len) << 2) + 0xc6) & 0xffff, y = 49 * c + 0x29;
    this.rect(0xc4, y, 0x68, 8, 0x28);
    if (this.tpl[38 * c]) this.text(nm, x, y);
    if (cursor) this.rect(((len << 3) + x + 1) & 0xffff, y, 3, 7, 0x13);
  }
  /** LAB_0080: number `s` of character `c` (0..4 the stats, 5 the pool) as two numeral glyphs, or a blank pair and one centred digit */
  statNum(c: number, s: number) {
    const [nx, ny] = this.exe.nums[s], x = nx + 0x80, y = (49 * c + ny + 5) & 0xffff, v = this.word(c, s), tens = Math.floor(v / 10) & 0xffff, ones = v % 10;
    if (tens) { this.desc(tens + 13, x, y); this.desc(ones + 13, x + 8, y); }
    else { this.desc(12, x, y); this.desc(12, x + 8, y); this.desc(ones + 13, x + 4, y); }
  }
  /** LAB_0072: the portrait of character `c` in its panel */
  panelPortrait(c: number) { this.portrait(this.word(c, 11), 0x96, 49 * c + 0xc); }
  /** LAB_006F: the nine portraits of class `c` at the region list's first nine places */
  picker(c: number) { for (let i = 0; i < 9; i++) this.portrait(c * 9 + i, this.exe.regions[i].x, this.exe.regions[i].y); }
  /** LAB_0068 */
  *screen(): Gen {
    this.cur = 0; this.clearDrawn();
    this.desc(0, 0, 90);
    for (const y of [5, 54, 103, 152]) this.desc(1, 0x80, y);
    this.desc(2, 0, 0); this.desc(8, 0, 65);
    this.rect(0x95, 0x0b, 0x21, 0x1a, 0x13);
    for (let c = 0; c < 4; c++) {
      this.nameLine(c, c === 0);
      this.panelPortrait(c);
      this.desc(c + 4, 0x96, 49 * c + 0x26);
      for (let s = 0; s < 6; s++) this.statNum(c, s);
    }
    this.picker(this.cur);
    yield* this.swap(); this.copyShown();
  }
  /** LAB_0074: make `n` the current character (the old highlight and cursor removed, the new ones drawn, the picker and guild banner of its class) */
  select(n: number) {
    this.rect(0x95, 49 * this.cur + 0xb, 0x21, 0x1a, 0x10); this.panelPortrait(this.cur); this.nameLine(this.cur, false);
    this.cur = n & 0xffff;
    this.nameLine(this.cur, true); this.rect(0x95, 49 * this.cur + 0xb, 0x21, 0x1a, 0x13); this.panelPortrait(this.cur);
    this.picker(this.cur); this.desc(this.cur + 8, 0, 65);
  }
  /** LAB_005E / the cursor keys: the character `n`, the copper band, a swap and the copy */
  *switchTo(n: number): Gen { this.select(n & 3); yield* this.band(this.cur); yield* this.swap(); this.copyShown(); }
  /** LAB_00CC */ *band(n: number): Gen { this.cop.pending = n; yield { tok: `B${n}` }; }
  /** LAB_00D1 */ *flash(n: number): Gen { this.cop.count = n; this.cop.lit = 0xffff; this.cop.vals = this.exe.ramp.slice(); yield { tok: `L${n}` }; }
  /** LAB_00CD */ *copper(on: number): Gen { this.cop.on = on; if (on) this.cop.vals = this.cop.vals.map(() => 0x20); yield { tok: `C${on}` }; }
  raise(k: number) { const c = this.cur; if (this.word(c, k) === 20 || this.word(c, 5) === 0) return; this.setWord(c, k, this.word(c, k) + 1); this.setWord(c, 5, this.word(c, 5) - 1); this.statNum(c, k); this.statNum(c, 5); }
  lower(k: number) { const c = this.cur; if (this.word(c, k) === this.word(c, 6 + k)) return; this.setWord(c, k, this.word(c, k) - 1); this.setWord(c, 5, this.word(c, 5) + 1); this.statNum(c, k); this.statNum(c, 5); }
  /** LAB_007B: the arrow box (1..10) under the point inside the panel, 0 = none */
  arrowAt(x: number, y: number) {
    const ux = x & 0xffff, uy = y & 0xffff;   // CMPA.W with the words sign-extended, BCS / BHI unsigned: a negative offset never matches
    for (let i = 0; i < 10; i++) { const [ax, ay] = this.exe.arrows[i]; if (ux >= ax && ux <= ax + 13 && uy >= ay && uy <= ay + 9 && x >= 0 && y >= 0) return i + 1; }
    return 0;
  }
  /** the name edits (LAB_0086, the Backspace / Del routine, the space routine): redraw with the cursor, the flash, a swap, the redraw again */
  private *nameChanged(): Gen { this.nameLine(this.cur, true); yield* this.flash(38); yield* this.swap(); this.nameLine(this.cur, true); }
  *typeKey(raw: number): Gen {
    const len = this.name(this.cur).length; if (len === 12) return;
    const i = this.exe.keys.indexOf(raw & 0xffff); if (i < 0) return;
    const o = 38 * this.cur; this.tpl[o + len] = 0x41 + i; this.tpl[o + len + 1] = 0;
    yield* this.nameChanged();
  }
  *space(): Gen {
    const len = this.name(this.cur).length; if (len === 0 || len === 12) return;
    const o = 38 * this.cur; this.tpl[o + len] = 0x20; this.tpl[o + len + 1] = 0;
    yield* this.nameChanged();
  }
  *backspace(qual: number): Gen {
    const len = this.name(this.cur).length; if (len === 0) return;
    const o = 38 * this.cur; if (qual & 3) this.tpl[o] = 0; else this.tpl[o + len - 1] = 0;
    yield* this.nameChanged();
  }
  /** LAB_0059: the event loop until the enter button */
  *loop(): Gen<boolean> {
    for (;;) {
      const e = yield 'event'; if (!e) return false;
      const id = (e.data << 16) >> 16;
      if (e.code === 2) {
        if ((id & 0xffff) < 10) {   // LAB_0073 (CMPI.W #10 unsigned)
          this.setWord(this.cur, 11, (this.cur * 9 + id - 1) & 0xffff);
          this.panelPortrait(this.cur); yield* this.swap(); this.panelPortrait(this.cur);
        } else if ((id & 0xffff) < 14) {   // LAB_0075
          if (id - 10 !== this.cur) this.select(id - 10);
          const hit = this.arrowAt(((e.x - 0x80) << 16) >> 16, ((e.y - (49 * this.cur + 5)) << 16) >> 16);
          if (hit >= 1 && hit <= 10) { const k = (hit - 1) >> 1; if (hit & 1) this.lower(k); else this.raise(k); }
          yield* this.band(this.cur); yield* this.swap(); this.copyShown();
        } else if (id === 15) break;
        else yield* this.switchTo(this.cur + 1);
      } else if (e.code === 8) {
        const raw = e.data & 0xffff;
        if (raw < 0x40) yield* this.typeKey(raw);
        else if (raw === 0x40) yield* this.space();
        else if (raw === 0x41 || raw === 0x46) yield* this.backspace(e.qual);
        else if (raw === 0x44 || raw === 0x4d) yield* this.switchTo(this.cur + 1);
        else if (raw === 0x4c) yield* this.switchTo(this.cur - 1);
      }
    }
    this.nameLine(this.cur, false); yield* this.swap(); this.nameLine(this.cur, false);
    return true;
  }
  /** LAB_0131(n): 16 steps, each at the second vertical blank (1113(A5) toggles every blank), every gun one step towards LAB_0148 (in) or 0 (out) */
  *fade(dir: number): Gen {
    yield { tok: `F${dir}` };
    for (let s = 0; s < 16; s++) {
      yield 'blank'; yield 'blank';
      for (let i = 0; i < 32; i++) {
        const w = this.work[i], t = dir ? this.exe.palette[i] : 0;
        let r = w & 0xf00, g = w & 0xf0, b = w & 0xf;
        if (dir) { if (r !== (t & 0xf00)) r += 0x100; if (g !== (t & 0xf0)) g += 0x10; if (b !== (t & 0xf)) b = (b + 1) & 0xff; }
        else { if (r) r -= 0x100; if (g) g -= 0x10; if (b) b -= 1; }
        this.work[i] = (r | g | b) & 0xffff;
      }
      this.rev++;
    }
  }
  /** bcdfp's main routine from LAB_0068 to the fade out; true = left by the enter button */
  *run(): Gen<boolean> {
    yield* this.screen();
    yield* this.fade(1); yield* this.copper(1); yield* this.band(0); yield* this.swap();
    const ok = yield* this.loop();
    if (!ok) return false;
    yield* this.copper(0); yield* this.fade(0);
    return true;
  }
  /** one vertical blank of the copper effect (the vertical blank's phases: the band moved to the pending character, then the blink counter) */
  vblank() {
    const k = this.cop;
    if (k.pending >= 0 && k.pending < 4) { const l = this.exe.bands[k.pending]; k.lines = k.lines.map((_v, i) => (l + i) & 0xff); k.pending = -1; this.rev++; }
    if (!k.on) return;
    k.count = (k.count - 1) & 0xffff;
    if (k.count) return;
    k.lit = (~k.lit) & 0xffff;
    if (k.lit) { k.count = 26; k.vals = this.exe.ramp.slice(); } else { k.count = 15; k.vals = k.vals.map(() => 0x20); }
    this.rev++;
  }
  /** the created party as the remake's drafts (the name up to its NUL, the five stats, the portrait within the class) */
  party(): CharDraft[] {
    return [0, 1, 2, 3].map(c => ({ name: new TextDecoder('latin1').decode(this.name(c)), stats: [0, 1, 2, 3, 4].map(k => this.word(c, k)) as Stats, portrait: this.word(c, 11) - CLASS_TEMPLATES[c].portraitBase }));
  }
  /** the shown picture as RGBA (EXTRA_HALFBRITE; colour 19 from the copper effect's lines down, when it is on) */
  rgba(out: Uint8ClampedArray | Uint8Array) {
    const col = (w: number, half: number) => ((((w >> 8) & 15) >> half) * 17) | (((((w >> 4) & 15) >> half) * 17) << 8) | ((((w & 15) >> half) * 17) << 16);
    const pal = new Uint32Array(64);
    const bmp = this.shown;
    for (let y = 0; y < 200; y++) {
      let c19 = this.work[19];
      if (this.cop.on) { const line = y + this.exe.diwLine; for (let k = 0; k < 7; k++) if (line >= this.cop.lines[k]) c19 = this.cop.vals[k]; }
      for (let i = 0; i < 64; i++) pal[i] = col((i & 31) === 19 ? c19 : this.work[i & 31], i >= 32 ? 1 : 0);
      for (let xb = 0; xb < 40; xb++) {
        const o = y * 40 + xb;
        for (let bit = 0; bit < 8; bit++) {
          let v = 0; for (let p = 0; p < 6; p++) v |= ((bmp[p * 8000 + o] >> (7 - bit)) & 1) << p;
          const q = (y * 320 + xb * 8 + bit) * 4, cc = pal[v];
          out[q] = cc & 255; out[q + 1] = (cc >> 8) & 255; out[q + 2] = (cc >> 16) & 255; out[q + 3] = 255;
        }
      }
    }
  }
  /** the library's hit test (game-rules 17.1): the first region with the button's bit (left 0x20) whose rectangle holds the point */
  regionAt(x: number, y: number, bit = 0x20) {
    for (const r of this.exe.regions) if (r.mask & bit && x >= r.x && x <= r.x + r.w - 1 && y >= r.y && y < r.y + r.h) return r.id;
    return null;
  }
}

/** a run in the oracle's trace format (`oracle_chargen.c`) */
export function creationTrace(exe: CreationExe, events: CgEvent[], patch?: (m: CreationMachine) => void): string {
  const m = new CreationMachine(exe); patch?.(m);
  const out: string[] = [], hx = (v: number) => v.toString(16).padStart(8, '0');
  const gen = m.run(); let inp: CgEvent | null | undefined, ei = 0, ok = false;
  for (;;) {
    const r = gen.next(inp); inp = undefined;
    if (r.done) { ok = r.value; break; }
    const s = r.value;
    if (s === 'swap') out.push(`S${hx(fnv1a(m.shown))}`);
    else if (s === 'event') { out.push('w'); if (ei >= events.length) break; inp = events[ei++]; }
    else if (s !== 'blank') out.push(s.tok);
  }
  if (!ok) { out.push('E'); return out.join(' '); }
  out.push(`X${hx(fnv1a(m.shown))}.${hx(fnv1a(m.drawn))}`);
  for (let c = 0; c < 4; c++) out.push(`P${hx(fnv1a(m.tpl.subarray(38 * c, 38 * c + 14)))}.${Array.from({ length: 12 }, (_v, k) => m.word(c, k)).join('.')}`);
  return out.join(' ');
}

/**
 * The creation screen inside the menu flow (`game-menu.ts` FlowGen): 'tof' for every vertical blank the routines wait for (a swap, a fade step), 'wait' when GetEvent
 * finds no event: the next batch of the window's messages becomes library events (a left press: the region under it, event 2, nothing outside the regions; a key down:
 * event 8; releases and the right button are masked off by SetMask(10)). Returns the party (null never: the original has no way out but the enter button).
 */
export function* creationFlow(m: CreationMachine): Generator<MenuYield, CharDraft[], MenuMsg[] | undefined> {
  const gen = m.run(), queue: CgEvent[] = [];
  let inp: CgEvent | undefined;
  for (;;) {
    const r = gen.next(inp); inp = undefined;
    if (r.done) return m.party();
    const s = r.value;
    if (s === 'swap' || s === 'blank') yield 'tof';
    else if (s === 'event') {
      while (!queue.length) {
        const batch = (yield 'wait') ?? [];
        for (const msg of batch) {
          if (msg.cls === 0x400) { if (!(msg.code & 0x80)) queue.push({ code: 8, data: msg.code & 0x7f, x: 0, y: 0, qual: msg.qual ?? 0 }); continue; }
          if (msg.code !== 0x68) continue;
          const id = m.regionAt(msg.x, msg.y); if (id !== null) queue.push({ code: 2, data: id & 0xffff, x: msg.x, y: msg.y, qual: msg.qual ?? 0 });
        }
      }
      inp = queue.shift();
    }
  }
}
