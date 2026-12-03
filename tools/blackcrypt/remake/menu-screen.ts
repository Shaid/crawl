/**
 * BlackCrypt's menu screen (the main task's own screen, game-rules 26): a port of the main executable's menu routines, run on the user's `BlackCrypt` file.
 *
 * The screen is 320 x 200, 6 planes, EXTRA_HALFBRITE (the NewScreen in the data hunk), its bitmap the 48,000-byte buffer A4-32654. Everything drawn on it is 8 x 8 glyphs of
 * the executable's own font (48 bytes each: 6 planes x 8 rows, `LAB_00F0` writes them byte-aligned at text column / row, overwriting). The routines ported here:
 *   LAB_005F(n)   BltClear, the menu's lines (title centred by LAB_0049, items by LAB_0046: two bullet glyphs 28 at columns 9 / 10, the text from column 12), LAB_004C, the
 *                 click wait LAB_0057(count), LAB_004D; returns the item (1..count).
 *   LAB_008A      message 10's page: NUL-ended lines centred from text row 8 until an empty one, the click prompt at row 18 unless the message word is 1 and the text came
 *                 in the message, LAB_004C, LAB_0057(10), LAB_004D.
 *   LAB_004C      the border (LAB_00F2: two (column, row) tables with glyph switches, the first drawn mirrored at 39 - column) and the fade in LAB_0102 (16 steps of
 *                 2 WaitTOFs, each gun +1 towards the target palette, no direction check), LoadRGB4 of 32 colours per step.
 *   LAB_004D      the fade out LAB_00FB (16 steps of 2 WaitTOFs, each gun -1 down to 0) and BltClear.
 *   LAB_0057(n)   Wait on the window's IDCMP port, then every queued message: a left press (class 8 MOUSEBUTTONS, code 0x68 SELECTDOWN) at text column 9..31 on an even
 *                 row r >= 8 picks item (r - 8) / 2 + 1 when that is <= n (a later press of the same batch overrides an earlier one); with n = 10 (the page) any other left
 *                 press answers 1. Presses at columns 9..31 on rows 18, 20, 22, 24 are ignored on the page (item 6..9 >= 10 fails the compare): a quirk, kept.
 * Harness: `rules_oracle/oracle_menu.c` runs LAB_005F / LAB_008A for real (`make_vectors_menu.py` -> `vectors_menu.json.gz`; `menu-screen.test.ts`).
 * Everything the screen shows (font, border tables, palette, menu texts, prompt) is read from the user's executable at the places the code points to (`parseMenuExe`,
 * instruction-checked); nothing of the game is in this file.
 */
import { fnv1a } from './ending';

/** one IntuiMessage: class `cls` 8 MOUSEBUTTONS (the default; `code` 0x68 = left press, 0xE8 = left release, 0x69 = right press) or 0x400 RAWKEY (`code` = the raw key,
 *  | 0x80 on release; only the configuration menu's key wait reads them, the click wait skips them) */
export interface MenuMsg { x: number; y: number; code: number; cls?: number; /** the key's qualifier (bit 0 / 1 = a shift key; only bcdfp's creation screen reads it) */ qual?: number }
/** a menu line call: centred title (LAB_0049) or item (LAB_0046) */
interface MenuCall { row: number; str: number; item: boolean }
interface MenuDef { calls: [MenuCall[], MenuCall[]]; count: [number, number] }
export interface MenuExe {
  code: Uint8Array;
  font: number; borderA: number; borderB: number; palette: number; work: number; prompt: number;
  /** menus by number (LAB_005F's jump table; 0 and 5 have no routine) */
  menus: Map<number, MenuDef>;
  /** LAB_0049 (centred line), LAB_0046 (item line), LAB_008A (the page) in the code hunk */
  centredAt: number; itemAt: number; pageAt: number;
}

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
function findAll(b: Uint8Array, pat: (number | null)[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + pat.length <= b.length; i += 2) { let ok = true; for (let k = 0; k < pat.length; k++) if (pat[k] !== null && b[i + k] !== pat[k]) { ok = false; break; } if (ok) out.push(i); }
  return out;
}
const one = (b: Uint8Array, pat: (number | null)[]) => { const m = findAll(b, pat); if (m.length !== 1) throw new Error(`BlackCrypt: pattern found ${m.length} times`); return m[0]; };
const _ = null;

/** the first code hunk of an AmigaOS hunk file */
export function codeHunk(f: Uint8Array): Uint8Array | null {
  if (f.length < 32 || u32(f, 0) !== 0x3f3 || u32(f, 4) !== 0) return null;
  const n = u32(f, 8), first = u32(f, 12), last = u32(f, 16); if (n > 16 || last < first) return null;
  const p = 20 + 4 * (last - first + 1); if ((u32(f, p) & 0x3fffffff) !== 0x3e9) return null;
  const sz = u32(f, p + 4) * 4; if (p + 8 + sz > f.length) return null;
  return f.subarray(p + 8, p + 8 + sz);
}

/** walk one menu routine (LAB_004E..LAB_0056 shape) for one configuration byte value: the line calls and the item count it returns in d0 */
function walkMenu(c: Uint8Array, start: number, centred: number, item: number, cfgByte: 0 | 1): { calls: MenuCall[]; count: number } {
  const calls: MenuCall[] = []; const stack: number[] = []; let pc = start, cc = 0, d0 = -1;
  for (let guard = 0; guard < 200; guard++) {
    const op = u16(c, pc);
    if (op === 0x4e55) pc += 4;                                                     // LINK.W A5,#d
    else if (op === 0x3f3c) { stack.push(u16(c, pc + 2)); pc += 4; }                // MOVE.W #imm,-(A7)
    else if (op === 0x487a) { stack.push(pc + 2 + s16(c, pc + 2)); pc += 4; }        // PEA d16(PC)
    else if (op === 0x4eba) {                                                       // JSR d16(PC)
      const t = pc + 2 + s16(c, pc + 2); const str = stack.pop()!, row = stack.pop()!;
      if (t !== centred && t !== item) throw new Error('BlackCrypt: unexpected call in a menu routine');
      calls.push({ row, str, item: t === item }); pc += 4;
    }
    else if (op === 0x4fef) pc += 4;                                                // LEA d16(A7),A7
    else if (op === 0x5c4f) pc += 2;                                                // ADDQ.W #6,A7
    else if (op === 0x4a2c && u16(c, pc + 2) === 0x80bc) { cc = cfgByte; pc += 4; }  // TST.B -32580(A4): the configuration byte
    else if ((op & 0xff00) === 0x6600) { const d = (op << 24) >> 24; pc = cc ? pc + 2 + d : pc + 2; }   // BNE.S
    else if ((op & 0xff00) === 0x6000 && (op & 0xff) !== 0) pc = pc + 2 + ((op << 24) >> 24);         // BRA.S
    else if ((op & 0xff00) === 0x7000) { d0 = op & 0xff; pc += 2; }                 // MOVEQ #n,D0
    else if (op === 0x4e5d) pc += 2;                                                // UNLK
    else if (op === 0x4e75) { if (d0 < 0) throw new Error('BlackCrypt: menu routine without a count'); return { calls, count: d0 }; }
    else throw new Error(`BlackCrypt: unknown instruction ${op.toString(16)} in a menu routine`);
  }
  throw new Error('BlackCrypt: menu routine too long');
}

/** locate the menu screen's code and data in the user's BlackCrypt; null when the file is not the one the port knows (every reference is checked against its instruction) */
export function parseMenuExe(file: Uint8Array): MenuExe | null {
  const c = codeHunk(file); if (!c) return null;
  try {
    // LAB_00F0: LEA LAB_00D8(PC),A5; MULU #$140,D1; ADD.W D0,D1; LEA font(PC),A0; MULU #$30,D2
    const g = one(c, [0x4b, 0xfa, _, _, 0xc2, 0xfc, 0x01, 0x40, 0xd2, 0x40, 0x41, 0xfa, _, _, 0xc4, 0xfc, 0x00, 0x30]);
    const font = g + 12 + s16(c, g + 12);
    // LAB_00F2: MOVEQ #35,D2; LEA table(PC),A2 (twice: the mirrored table, then the plain one)
    const bt = findAll(c, [0x74, 0x23, 0x45, 0xfa]); if (bt.length !== 2) return null;
    const [borderA, borderB] = bt.map(o => o + 4 + s16(c, o + 4));
    // LAB_0102: LEA LAB_00D8(PC),A5; LEA target(PC),A2; MOVEQ #15,D2 ... LEA working(PC),A0
    const f = one(c, [0x4b, 0xfa, _, _, 0x45, 0xfa, _, _, 0x74, 0x0f]);
    const palette = f + 6 + s16(c, f + 6);
    const wl = f + 0x1c; if (u16(c, wl) !== 0x41fa) return null;
    const work = wl + 2 + s16(c, wl + 2);
    // LAB_008A: MOVE.W #$12,-(A7); PEA prompt(PC); JSR LAB_0049(PC); ADDQ.W #6,A7; JSR LAB_004C(PC); MOVE.W #$A,-(A7)
    const p = one(c, [0x3f, 0x3c, 0x00, 0x12, 0x48, 0x7a, _, _, 0x4e, 0xba, _, _, 0x5c, 0x4f, 0x4e, 0xba, _, _, 0x3f, 0x3c, 0x00, 0x0a]);
    const prompt = p + 6 + s16(c, p + 6), centred = p + 10 + s16(c, p + 10);
    // LAB_0046: ... MOVEQ #9,D0; MOVEQ #28,D2 (the bullet glyph)
    const it = one(c, [0x70, 0x09, 0x74, 0x1c]);
    let item = it; while (item > 0 && u16(c, item) !== 0x4e55) item -= 2;
    // LAB_005F's dispatch: CMPI.W #7,D0; BCC.S; ADD.W D0,D0; MOVE.W table(PC,D0.W),D0; JMP base(PC,D0.W)
    const j = one(c, [0x0c, 0x40, 0x00, 0x07, 0x64, _, 0xd0, 0x40, 0x30, 0x3b, 0x00, _, 0x4e, 0xfb, 0x00, _]);
    const table = j + 10 + ((c[j + 11] << 24) >> 24), base = j + 14 + ((c[j + 15] << 24) >> 24);
    const menus = new Map<number, MenuDef>();
    for (let n = 0; n < 7; n++) {
      const t = base + s16(c, table + 2 * n);
      if (u16(c, t) !== 0x4eba || u16(c, t + 4) !== 0x3400) continue;               // JSR menu(PC); MOVE.W D0,D2 (0 and 5 fall through without one)
      const r = t + 2 + s16(c, t + 2);
      const a = walkMenu(c, r, centred, item, 0), b = walkMenu(c, r, centred, item, 1);
      menus.set(n, { calls: [a.calls, b.calls], count: [a.count, b.count] });
    }
    if (!menus.has(3)) return null;
    // LAB_008A: LINK.W A5,#0; MOVEM.L D2/A2-A3,-(A7); MOVEA.L 8(A5),A3
    const pageAt = one(c, [0x4e, 0x55, 0x00, 0x00, 0x48, 0xe7, 0x20, 0x30, 0x26, 0x6d, 0x00, 0x08]);
    return { code: c, font, borderA, borderB, palette, work, prompt, menus, centredAt: centred, itemAt: item, pageAt };
  } catch { return null; }
}

/** a NUL-ended string of the executable */
export function exeString(exe: MenuExe, off: number): Uint8Array { let e = off; while (e < exe.code.length && exe.code[e]) e++; return exe.code.subarray(off, e); }

export type MenuYield = 'tof' | 'wait';
/** the machine: the bitmap, the working palette (it carries over between calls, as the code's LAB_0109 does), the shown palette */
export class MenuMachine {
  readonly bmp = new Uint8Array(48000);
  readonly work = new Uint16Array(32);
  readonly shown = new Uint16Array(32);
  rev = 0;
  readonly exe: MenuExe;
  constructor(exe: MenuExe) { this.exe = exe; for (let i = 0; i < 32; i++) this.work[i] = u16(exe.code, exe.work + 2 * i); }

  /** LAB_00F0(column, row, glyph): 6 planes x 8 bytes written at row * 320 + column (word arithmetic, as the code) */
  glyph(col: number, row: number, g: number) {
    const at = ((((row & 0xffff) * 320) + col) << 16) >> 16, src = this.exe.font + ((((g & 0xffff) * 48) << 16) >> 16);
    for (let p = 0; p < 6; p++) for (let r = 0; r < 8; r++) { const o = p * 8000 + at + 40 * r; if (o >= 0 && o < 48000) this.bmp[o] = this.exe.code[src + p * 8 + r] ?? 0; }
    this.rev++;
  }
  /** LAB_0049: centred at column 20 - len / 2 */
  centred(s: Uint8Array, row: number) { let col = (20 - (s.length >>> 1)) & 0xffff; for (const ch of s) { this.glyph(col, row, (((ch << 24) >> 24) - 0x20) & 0xffff); col = (col + 1) & 0xffff; } }
  /** LAB_0046: the two bullets at columns 9, 10 and the text from column 12 */
  item(s: Uint8Array, row: number) { this.glyph(9, row, 28); this.glyph(10, row, 28); let col = 12; for (const ch of s) { this.glyph(col, row, (((ch << 24) >> 24) - 0x20) & 0xffff); col++; } }
  /** LAB_00F2: the border */
  border() {
    const c = this.exe.code;
    for (const [tab, mirror] of [[this.exe.borderA, true], [this.exe.borderB, false]] as const) {
      let g = 35;
      for (let p = tab; p + 1 < c.length; p += 2) {
        if (c[p] & 0x80) { if (c[p + 1] === 0) break; g = c[p + 1]; continue; }
        this.glyph(c[p], c[p + 1], g);
        if (mirror) this.glyph((39 - c[p]) & 0xff, c[p + 1], g);
      }
    }
  }
  clear() { this.bmp.fill(0); this.rev++; }
  private load() { this.shown.set(this.work); this.rev++; }
  /** LAB_0102: 16 steps toward the target (each gun +1 when it differs, the nibble carry is the code's) */
  *fadeIn(): Generator<MenuYield, void, MenuMsg[] | undefined> {
    const c = this.exe.code;
    for (let s = 0; s < 16; s++) {
      yield 'tof'; yield 'tof';
      for (let i = 0; i < 32; i++) {
        const d1 = this.work[i], d5 = u16(c, this.exe.palette + 2 * i);
        let r = d1 & 0x0f00; if ((d5 & 0x0f00) !== r) r = (r + 0x100) & 0xffff;
        let g = d1 & 0x00f0; if ((d5 & 0x00f0) !== g) g = (g + 0x10) & 0xffff;
        let b = d1 & 0x000f; if ((d5 & 0x000f) !== b) b = (b + 1) & 0xff;
        this.work[i] = b | r | g;
      }
      this.load();
    }
  }
  /** LAB_00FB: 16 steps, each non-zero gun -1 */
  *fadeOut(): Generator<MenuYield, void, MenuMsg[] | undefined> {
    for (let s = 0; s < 16; s++) {
      yield 'tof'; yield 'tof';
      for (let i = 0; i < 32; i++) {
        const d1 = this.work[i];
        let r = d1 & 0x0f00; if (r) r -= 0x100;
        let g = d1 & 0x00f0; if (g) g -= 0x10;
        let b = d1 & 0x000f; if (b) b -= 1;
        this.work[i] = b | r | g;
      }
      this.load();
    }
  }
  /** LAB_0057(n): the click wait */
  *clickWait(n: number): Generator<MenuYield, number, MenuMsg[] | undefined> {
    let d4 = 0;
    while (d4 === 0) {
      const batch = (yield 'wait') ?? [];
      for (const m of batch) {
        if ((m.cls ?? 8) !== 8 || m.code !== 0x68) continue;
        const col = (m.x << 16 >> 16) >> 3, d2 = (((m.y << 16 >> 16) >> 3) - 8) << 16 >> 16;
        if (col < 9 || col > 31 || (d2 & 1)) { if (n === 10) d4 = 1; continue; }
        const it = d2 >> 1;
        if ((it & 0xffff) < (n & 0xffff)) d4 = it + 1;
      }
    }
    return d4;
  }
  /** LAB_005F(n), the configuration byte `cfg` (Configuration.Dat byte 6) */
  *menu(n: number, cfg: number): Generator<MenuYield, number, MenuMsg[] | undefined> {
    const def = this.exe.menus.get(n); if (!def) throw new Error(`menu ${n} has no routine`);
    const k = cfg ? 1 : 0;
    this.clear();
    for (const l of def.calls[k]) (l.item ? this.item : this.centred).call(this, exeString(this.exe, l.str), l.row);
    this.border(); yield* this.fadeIn();
    const r = yield* this.clickWait(def.count[k]);
    yield* this.fadeOut(); this.clear();
    return r;
  }
  /** LAB_008A: the page of message 10 (`word` = the message's word +22; `inMessage` = the text came in the message, not as the argument) */
  *page(lines: Uint8Array[], word: number, inMessage = true): Generator<MenuYield, void, MenuMsg[] | undefined> {
    let row = 8; for (const s of lines) { if (!s.length) break; this.centred(s, row); row++; }
    if (!(word === 1 && inMessage)) this.centred(exeString(this.exe, this.exe.prompt), 18);
    this.border(); yield* this.fadeIn();
    yield* this.clickWait(10);
    yield* this.fadeOut(); this.clear();
  }
  /** the shown picture as RGBA (EXTRA_HALFBRITE: 32..63 = 0..31 with every gun halved) */
  rgba(out: Uint8ClampedArray | Uint8Array) {
    const pal = new Uint32Array(64);
    for (let i = 0; i < 64; i++) { const w = this.shown[i & 31], h = i >= 32 ? 1 : 0; pal[i] = ((((w >> 8) & 15) >> h) * 17) | (((((w >> 4) & 15) >> h) * 17) << 8) | ((((w & 15) >> h) * 17) << 16); }
    for (let y = 0; y < 200; y++) for (let xb = 0; xb < 40; xb++) {
      const o = y * 40 + xb;
      for (let bit = 0; bit < 8; bit++) {
        let v = 0; for (let p = 0; p < 6; p++) v |= ((this.bmp[p * 8000 + o] >> (7 - bit)) & 1) << p;
        const q = (y * 320 + xb * 8 + bit) * 4, c = pal[v];
        out[q] = c & 255; out[q + 1] = (c >> 8) & 255; out[q + 2] = (c >> 16) & 255; out[q + 3] = 255;
      }
    }
  }
}

/** a run in the oracle's trace format (`oracle_menu.c`): one entry per call, the batches Wait() takes in order; stops with "E" when they run out */
export function menuTrace(exe: MenuExe, calls: ({ kind: 'menu'; menu: number; cfg: number; batches: MenuMsg[][] } | { kind: 'page'; word: number; ptr: number; lines: Uint8Array[]; batches: MenuMsg[][] })[],
  patch?: (m: MenuMachine) => void): string {
  const m = new MenuMachine(exe); patch?.(m);
  const out: string[] = []; let lastS = -1, lastP = -1, run = 0;
  const flush = () => { if (run) { out.push(`t${run}`); run = 0; } };
  const hx = (v: number) => v.toString(16).padStart(8, '0');
  const palHash = () => { const b = new Uint8Array(64); for (let i = 0; i < 32; i++) { b[2 * i] = m.shown[i] >> 8; b[2 * i + 1] = m.shown[i] & 255; } return fnv1a(b); };
  for (let i = 0; i < 32; i++) m.shown[i] = 0;
  for (const c of calls) {
    const gen = c.kind === 'menu' ? m.menu(c.menu, c.cfg) : m.page(c.lines, c.word, c.ptr === 0);
    let bi = 0, inp: MenuMsg[] | undefined, ranOut = false, res: number | void = undefined;
    for (;;) {
      const r = gen.next(inp); inp = undefined;
      if (r.done) { res = r.value; break; }
      if (r.value === 'tof') { const s = fnv1a(m.bmp), p = palHash(); if (s !== lastS || p !== lastP) { flush(); out.push(`T${hx(s)}.${hx(p)}`); lastS = s; lastP = p; } else run++; }
      else { if (bi >= c.batches.length) { ranOut = true; break; } flush(); out.push(`W${bi}`); inp = c.batches[bi++]; }
    }
    if (ranOut) { flush(); out.push('E'); return out.join(' '); }
    flush(); out.push(c.kind === 'menu' ? `x${res}.${hx(fnv1a(m.bmp))}` : `x.${hx(fnv1a(m.bmp))}`);
  }
  flush(); return out.join(' ');
}

/** real-time driver for the remake: one 'tof' per vertical blank (20 ms PAL / 16.7 ms NTSC); presses queue on the window's port and the next Wait() takes them all */
export class MenuClock {
  done = false; result = 0;
  private gen: Generator<MenuYield, number | void, MenuMsg[] | undefined>;
  private acc = 0; private waiting = false; private tof = false; private inp: MenuMsg[] | undefined;
  readonly m: MenuMachine; readonly queue: MenuMsg[]; readonly blankMs: number;
  constructor(m: MenuMachine, gen: Generator<MenuYield, number | void, MenuMsg[] | undefined>, queue: MenuMsg[], blankMs = 20) { this.m = m; this.gen = gen; this.queue = queue; this.blankMs = blankMs; this.pump(); }
  private pump() {
    for (;;) {
      if (this.tof) { if (this.acc < this.blankMs) return; this.acc -= this.blankMs; this.tof = false; }
      if (this.waiting) { if (!this.queue.length) { this.acc = 0; return; } this.inp = this.queue.splice(0); this.waiting = false; }
      const r = this.gen.next(this.inp); this.inp = undefined;
      if (r.done) { this.done = true; this.result = (r.value as number) ?? 0; return; }
      if (r.value === 'wait') this.waiting = true; else this.tof = true;
    }
  }
  /** a press arrived (the window's IDCMP port keeps it until the next Wait()) */
  press(msg: MenuMsg) { this.queue.push(msg); this.pump(); }
  advance(dtMs: number) { if (this.done) return; this.acc += Math.min(dtMs, 500); this.pump(); }
}
