/**
 * Might & Magic II (Amiga): running the game's own routines at run time (game-rules 24). The user's `mm2` is loaded the way the Unicorn oracle loads it (emu.py: root
 * CODE at 0x100000 and DATA at 0x160000, relocated; A4 = DATA + 0x7FFE) and its routines run on the 68000 interpreter `m68k.ts` over the caller's memory (`Mem`:
 * the engine's `FlatMem`, or a test's `StrictMem`). The stubs are the oracle's (rules_oracle/rules17.py `pic_emu`): the graphics.library glue and BltBitMap draw
 * into a two-page cell picture (`GfxPages`, the oracle's `Pages` / `MPages` / `SPages`), the key readers and the typed number answer from the host, the host
 * calls are logged, the operating system's own calls are quiet. Nothing retail is stored: the code and the strings it prints come from the user's file.
 */
import { M68k, type Bus, type Stub } from './m68k.ts';
import { A4V, g, type Mem, type ItemPage } from './rules-mem.ts';
import type { Cell } from '../mm-classic/mm2/textscreen.ts';
import { fnv } from '../mm-classic/mm2/grid-hash.ts';

export const CODE_BASE = 0x100000, DATA_BASE = 0x160000, WIN = 0x8000, OVL_BASE = 0x300000;
export const STACK_LO = 0x3e0000, STACK_TOP = 0x3f0000, RET_MAGIC = 0x3fff00, HEAP = 0x400000;
/** the two rastports and their bitmaps (rules11.py RP0 / RP1 / BM0 / BM1), in a small host area */
export const RP0 = 0x500000, RP1 = 0x501000, BM0 = 0x502000, BM1 = 0x503000, HOST_LEN = 0x4000;

/** the relocated root hunks (and the position-independent overlay hunk) of the user's executable */
export interface Image { code: Uint8Array; data: Uint8Array; ovl: Uint8Array }
export function loadImage(exe: Uint8Array): Image {
  const dv = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  let p = 0;
  const u32 = () => dv.getUint32(p);
  if (u32() !== 0x3f3) throw new Error('mm2: not an AmigaDOS load file');
  p += 8; p += 4; const first = u32(); p += 4; const last = u32(); p += 4; p += 4 * (last - first + 1);
  const hunks: { data: Uint8Array; relocs: Map<number, number[]> }[] = [];
  let cur: (typeof hunks)[number] | null = null;
  for (;;) {
    const t = u32() & 0x3fffffff; p += 4;
    if (t === 0x3e9 || t === 0x3ea) { const n = u32() * 4; p += 4; cur = { data: exe.subarray(p, p + n), relocs: new Map() }; p += n; hunks.push(cur); }
    else if (t === 0x3eb) { p += 4; cur = { data: new Uint8Array(0), relocs: new Map() }; hunks.push(cur); }
    else if (t === 0x3ec) {
      for (;;) {
        const n = u32(); p += 4; if (n === 0) break;
        const h = u32(); p += 4;
        const l = cur!.relocs.get(h) ?? []; for (let i = 0; i < n; i++) l.push(dv.getUint32(p + 4 * i)); cur!.relocs.set(h, l); p += 4 * n;
      }
    } else if (t === 0x3f2) { if (hunks.length === 3) break; }
    else throw new Error('mm2: unexpected hunk ' + t.toString(16));
  }
  const bases = [CODE_BASE, DATA_BASE, DATA_BASE + WIN];
  const reloc = (h: (typeof hunks)[number], size: number) => {
    const img = new Uint8Array(size); img.set(h.data); const v = new DataView(img.buffer);
    for (const [th, offs] of h.relocs) for (const o of offs) v.setUint32(o, (v.getUint32(o) + bases[th]) >>> 0);
    return img;
  };
  const OVL_FILE = 0x28854, OVL_LEN = 0xf2e * 4;
  const ovl = exe.length >= OVL_FILE + OVL_LEN ? exe.slice(OVL_FILE, OVL_FILE + OVL_LEN) : new Uint8Array(0);
  return { code: reloc(hunks[0], hunks[0].data.length), data: reloc(hunks[1], WIN), ovl };
}

// ---- the cell picture -----------------------------------------------------------------------------------------------------------------------------------------------------------
type Page = (Cell | null)[][];
/** a recorded drawing operation (GfxPages.log): i = a rastport's starting pens, c = a graphics call, b = BltBitMap, s = ScrollRaster, v / r = save-under / restore */
export type GfxOp = ['i', number, number, number] | ['c', string, number[], number[] | null] | ['b', ...number[]] | ['s', ...number[]] | ['v', ...number[]] | ['r', number];
const blankPage = (): Page => Array.from({ length: 24 }, () => new Array<Cell | null>(40).fill(null));
/** the oracle's two-page cell recorder (rules11.py `Pages` with rules13's save-under and rules17's scroll); `pages` may be a TextScreen's own arrays */
export class GfxPages {
  pages: Page[];
  private st = new Map<number, { a: number; b: number; m: number }>();
  private pos = new Map<number, [number, number]>();
  private saved = new Map<number, [number, [number, number, Cell | null][]]>();
  /** when set, every drawing operation is appended here (with the pens a rastport starts from resolved), for `replay` on another picture */
  log: GfxOp[] | null = null;
  constructor(pages?: Page[]) { this.pages = pages ?? [blankPage(), blankPage()]; }
  private page(rp: number) { return rp === RP1 ? 1 : 0; }
  private s(m: Mem | null, rp: number) {
    let v = this.st.get(rp);
    if (!v) {
      if (!m) throw new Error('mm2 gfx: a rastport without its starting pens');
      v = { a: m.r8((m.r32(g(-24988)) + 18) >>> 0), b: m.r8(g(-854)), m: 1 }; this.st.set(rp, v);
      this.log?.push(['i', rp, v.a, v.b]);
    }
    return v;
  }
  /** apply a recorded operation list (from `log`) to this picture */
  replay(ops: GfxOp[]) {
    const log = this.log; this.log = null;
    for (const o of ops) {
      switch (o[0]) {
        case 'i': this.st.set(o[1], { a: o[2], b: o[3], m: 1 }); break;
        case 'c': this.call(null, o[1], o[2], o[3] ?? undefined); break;
        case 'b': this.blit(...(o.slice(1) as [number, number, number, number, number, number, number, number])); break;
        case 's': this.scroll(null, ...(o.slice(1) as [number, number, number, number, number, number, number])); break;
        case 'v': this.save(o[1], o[2], o[3], o[4], o[5], o[6]); break;
        case 'r': this.restore(o[1]); break;
      }
    }
    this.log = log;
  }
  call(m: Mem | null, name: string, a: number[], text?: number[]) {
    const rp = a[0], s = this.s(m, rp), cells = this.pages[this.page(rp)];
    this.log?.push(['c', name, a, text ?? null]);
    switch (name) {
      case 'APen': s.a = a[1] & 0xff; break;
      case 'BPen': s.b = a[1] & 0xff; break;
      case 'DrMd': s.m = a[1] & 0xff; break;
      case 'Move': this.pos.set(rp, [a[1], a[2]]); break;
      case 'Draw': {
        const [x0, y] = this.pos.get(rp) ?? [0, 0], x1 = a[1];
        if ((((y - 8) % 8) + 8) % 8 === 7) {
          const r = Math.floor((y - 8) / 8);
          for (let c = Math.floor(Math.min(x0, x1) / 8); c <= Math.floor(Math.max(x0, x1) / 8); c++) if (r >= 0 && r < 24 && c >= 0 && c < 40) cells[r][c] = { ch: 0x20, fg: s.a, bg: s.a, mode: 1 };
        }
        this.pos.set(rp, [x1, y]); break;
      }
      case 'Text': {
        const [x, y] = this.pos.get(rp) ?? [0, 0];
        const r = Math.floor((y - 14) / 8), c = Math.floor(x / 8);
        text!.forEach((ch, i) => { if (r >= 0 && r < 24 && c + i >= 0 && c + i < 40) cells[r][c + i] = { ch, fg: s.a, bg: s.b, mode: s.m }; });
        this.pos.set(rp, [x + 8 * text!.length, y]); break;
      }
    }
  }
  blit(src: number, sx: number, sy: number, dst: number, dx: number, dy: number, w: number, h: number) {
    this.log?.push(['b', src, sx, sy, dst, dx, dy, w, h]);
    const S = this.pages[src === BM0 ? 0 : 1], D = this.pages[dst === BM0 ? 0 : 1];
    const snap = S.map(r => r.slice());
    for (let r = 0; r < 24; r++) {
      const y = 8 * r + 8; if (!(sy <= y && y < sy + h)) continue;
      for (let c = 0; c < 40; c++) {
        const x = 8 * c; if (!(sx <= x && x < sx + w)) continue;
        const rr = r + Math.floor((dy - sy) / 8), cc = c + Math.floor((dx - sx) / 8);
        if (rr >= 0 && rr < 24 && cc >= 0 && cc < 40) D[rr][cc] = snap[r][c];
      }
    }
  }
  scroll(m: Mem | null, rp: number, dx: number, dy: number, x0: number, y0: number, x1: number, y1: number) {
    const s = this.s(m, rp), cells = this.pages[this.page(rp)];
    this.log?.push(['s', rp, dx, dy, x0, y0, x1, y1]);
    dx |= 0; dy |= 0;
    const inside = (r: number, c: number) => x0 <= 8 * c && 8 * c <= x1 && y0 <= 8 * r + 8 && 8 * r + 8 <= y1;
    const snap = cells.map(r => r.slice());
    for (let r = 0; r < 24; r++) for (let c = 0; c < 40; c++) {
      if (!inside(r, c)) continue;
      const sr = r + Math.floor(dy / 8), sc = c + Math.floor(dx / 8);
      cells[r][c] = sr >= 0 && sr < 24 && sc >= 0 && sc < 40 && inside(sr, sc) ? snap[sr][sc] : { ch: 0x20, fg: s.b, bg: s.b, mode: 1 };
    }
  }
  save(h: number, page: number, x0: number, y0: number, x1: number, y1: number) {
    this.log?.push(['v', h, page, x0, y0, x1, y1]);
    const cells: [number, number, Cell | null][] = [];
    for (let r = 0; r < 24; r++) for (let c = 0; c < 40; c++) if (x0 <= 8 * c && 8 * c <= x1 && y0 <= 8 * r && 8 * r <= y1) cells.push([r, c, this.pages[page][r][c]]);
    this.saved.set(h, [page, cells]);
  }
  restore(h: number) {
    this.log?.push(['r', h]);
    const v = this.saved.get(h); if (!v) return;
    this.saved.delete(h);
    for (const [r, c, cell] of v[1]) this.pages[v[0]][r][c] = cell;
  }
  digest(p = 0): number {
    const b: number[] = [];
    for (const row of this.pages[p]) for (const c of row) { if (c) b.push(c.ch & 0xff, c.fg & 0xff, c.bg & 0xff, c.mode & 7); else b.push(0x20, 0xff, 0xff, 0xff); }
    return fnv(b);
  }
  rows(p = 0): [number, string, string, string][] {
    const hx = (v: number) => (v < 16 ? (v & 15).toString(16) : '+');
    return this.pages[p].map(row => [fnv(row.map(c => (c ? c.ch : 0x20))), row.map(c => (c ? hx(c.fg) : '.')).join(''), row.map(c => (c ? hx(c.bg) : '.')).join(''), row.map(c => (c ? String(c.mode & 7) : '.')).join('')]);
  }
}

// ---- the machine ----------------------------------------------------------------------------------------------------------------------------------------------------------------
/** what the host answers and records while a routine runs */
export interface CpuHost {
  /** the next key of the game's key readers (throw to stop the routine at a key wait) */
  key(): number;
  /** the typed number CODE+0x3EE0 (a host answer; unused with `numReal`) */
  num?(): number;
  /** run the game's own typed-number reader CODE+0x3EE0 (game-rules 27): its key reader CODE+0x3D8C is answered by `key` (digits, Backspace 0x08 / 0xF0, Esc, Enter) */
  numReal?: boolean;
  /** the battle CODE+0x51C2 (after its log entry): the outcome byte written to A4-30653, or throw to stop */
  battle?(): number;
  /** a file the game reads (CODE+0x2117E): its bytes or null */
  file?(name: string): Uint8Array | null;
  /** logged host calls, in order (the oracle's `calls`) */
  calls: [string, number[]][];
  /** the picture (null: draw nothing) */
  pages: GfxPages | null;
  /** called at every key wait with the visible page (the oracle's `pics`) */
  onKeyWait?(): void;
  /** a host that acts on a logged call (the map loader `goto`, the roster save `rsave`, ...) inside the routine, on the routine's memory, after it is logged */
  onCall?(name: string, args: number[]): void;
  /** every clip blit CODE+0x2367C (driver command 0x13): the picture's handle, the clip, x, y (the logged `blit` call keeps the oracle's three words) */
  onBlit?(handle: number, clip: number, x: number, y: number): void;
}

/**
 * Remake-only (MM1 on MM2, docs/mm1-on-mm2/design.md 8 "items past 256"): the game's every read of an items.dat record (census of the user's CODE: 17 sites, all
 * `MULU id, 20` then `LEA A4-16126 (+field), An`) with where that item's flags byte is at the LEA (from the routine's frame). With a page installed on the memory
 * (rules-mem `ItemPage`), the hook turns D0 = 20 * id into the page record's offset from the table, so the LEA and every pointer made from it reach the page record.
 * Sites without an entry read a record before the item has flags or with no flags at all (loot roll 0x122A6, service item 0xD974, quests 0x18E9A / 0x190DA /
 * 0x19358 / 0x196F0) and keep MM2's record; the overlay's loader OVL+0x6CA / 0x6E6 is not run (the engine loads the tables).
 */
const s16v = (v: number) => (v << 16) >> 16;
type FlagsAt = (c: M68k) => number;
const slotKey = (ch: number, k: number) => (k >= 0x41 ? ch + 0x46 + k - 0x41 : ch + 0x34 + k - 0x31);
export const ITEM_SITES: Record<number, FlagsAt> = {
  0x037a8: c => c.bus.r32(c.a[5] - 8) + 12,                                                          // CODE+0x3730 the item list: the id's address + 12
  0x0ea52: c => slotKey(c.bus.r32(c.a[5] + 8), s16v(c.bus.r16(c.a[5] - 4))),                        // CODE+0xE94A use (explore): A-F pack, 1-6 equipped
  0x0ee6a: c => c.bus.r32(c.a[5] + 8) + 0x46 + s16v(c.bus.r16(c.a[5] - 4)),                         // CODE+0xED9C equip command: the pack letter - 'A'
  0x0f132: c => c.bus.r32(c.a[5] + 8) + 0x34 + s16v(c.bus.r16(c.a[5] + 12)),                        // CODE+0xF110 remove the stat bonus (ch, slot)
  0x0f1e2: c => c.bus.r32(c.a[5] + 8) + 0x34 + s16v(c.bus.r16(c.a[5] + 12)),                        // CODE+0xF1C0 apply the stat bonus
  0x0f2aa: c => c.bus.r32(c.a[5] + 8) + 0x34 + s16v(c.bus.r16(c.a[5] + 12)),                        // CODE+0xF270 unequip_item
  0x0f3a6: c => c.bus.r32(c.a[5] + 8) + 0x34 + s16v(c.bus.r16(c.a[5] + 12)),                        // CODE+0xF36C equip_item
  0x13a68: c => slotKey(c.bus.r32(c.a[5] - 4), s16v(c.bus.r16(c.a[5] - 8))),                        // CODE+0x1394A use (battle)
  0x1ac3e: c => c.a[5] - 3,                                                                         // CODE+0x1AB0C found item to a pack: its flags local
  0x1b6c4: c => c.bus.r32(A4V - 0x5a3e) + 0x46 + s16v(c.bus.r16(c.a[5] - 2)),                       // CODE+0x1B646 the shop mirrors the buyer's pack
  0x1c114: c => { const md = s16v(c.bus.r16(A4V - 0x5ad0)); return md === 1 || md === 3 ? c.bus.r32(c.a[5] - 14) : -1; },   // CODE+0x1C00E stock lists 1 and 3
};
function installItemPage(cpu: M68k, page: ItemPage) {
  const base = A4V - 16126;
  cpu.hooks ??= new Map();
  for (const [off, at] of Object.entries(ITEM_SITES)) cpu.hooks.set(CODE_BASE + Number(off), c => {
    const d0 = c.d[0] >>> 0;
    if (d0 % 20) return;
    const fa = at(c);
    if (fa < 0) return;
    const rec = page.rec(d0 / 20, c.bus.r8(fa >>> 0));
    if (rec !== undefined) c.d[0] = (rec - base) >>> 0;
  });
}

const GFX: Record<number, string> = { 0x257ba: 'Move', 0x25778: 'Draw', 0x25828: 'Text', 0x257e8: 'APen', 0x257f8: 'BPen', 0x25808: 'DrMd' };
const KEY_READERS = [0x097a2, 0x1e9ce, 0x22586, 0x03d8c];
const OS_QUIET = [0x132e6, 0x06798, 0x22958, 0x22b4a, 0x22b7a, 0x22e3a, 0x23ed2, 0x25470, 0x23eaa, 0x257a8, 0x25842];

export class Machine {
  readonly cpu: M68k;
  private stack = new Uint8Array(STACK_TOP + 0x100 - STACK_LO);
  readonly host = new Uint8Array(HOST_LEN);
  heap = HEAP;
  private hn = 0;
  /** memory nobody maps (a garbage pointer's target): zero, as the oracle's unused address space reads */
  private scratch = new Map<number, number>();
  /** `inMem`: the addresses the caller's memory holds (default: the A4 window and the oracle's heap); the code, the stack, the rastports are the machine's own,
   * anything else is scratch */
  readonly img: Image; readonly mem: Mem; h: CpuHost;
  constructor(img: Image, mem: Mem, h: CpuHost, inMem: (a: number) => boolean = a => (a >= DATA_BASE && a < DATA_BASE + WIN) || (a >= HEAP && a < HEAP + 0x100000)) {
    this.img = img; this.mem = mem; this.h = h;
    const me = this;
    const hv = new DataView(this.host.buffer); hv.setUint32(4, BM0); hv.setUint32(0x1004, BM1);
    const sv = new DataView(this.stack.buffer);
    const cl = img.code.length, ol = img.ovl.length;
    let code = img.code;
    const reg = (a: number): [Uint8Array, number] | null => {
      if (a >= CODE_BASE && a < CODE_BASE + cl) return [code, a - CODE_BASE];
      if (a >= STACK_LO && a < STACK_TOP + 0x100) return [me.stack, a - STACK_LO];
      if (a >= RP0 && a < RP0 + HOST_LEN) return [me.host, a - RP0];
      if (ol && a >= OVL_BASE && a < OVL_BASE + ol) return [img.ovl, a - OVL_BASE];
      return null;
    };
    const sc = me.scratch;
    const sr8 = (a: number) => sc.get(a >>> 0) ?? 0;
    const mr8 = (a: number) => (inMem(a) ? mem.r8(a) : sr8(a));
    const mw8 = (a: number, v: number) => { if (inMem(a)) mem.w8(a, v); else sc.set(a >>> 0, v & 0xff); };
    const mr16 = (a: number) => (inMem(a) && inMem(a + 1) ? mem.r16(a) : (mr8(a) << 8) | mr8(a + 1));
    const mr32 = (a: number) => (inMem(a) && inMem(a + 3) ? mem.r32(a) : ((mr16(a) << 16) | mr16(a + 2)) >>> 0);
    const mw16 = (a: number, v: number) => { if (inMem(a) && inMem(a + 1)) mem.w16(a, v); else { mw8(a, v >> 8); mw8(a + 1, v); } };
    const mw32 = (a: number, v: number) => { if (inMem(a) && inMem(a + 3)) mem.w32(a, v); else { mw16(a, v >>> 16); mw16(a + 2, v); } };
    void sv;
    const bus: Bus = {
      r8: a => { const r = reg(a); return r ? r[0][r[1]] : mr8(a); },
      r16: a => { const r = reg(a); return r ? (r[0][r[1]] << 8) | r[0][r[1] + 1] : mr16(a); },
      r32: a => { const r = reg(a); return r ? ((r[0][r[1]] << 24) | (r[0][r[1] + 1] << 16) | (r[0][r[1] + 2] << 8) | r[0][r[1] + 3]) >>> 0 : mr32(a); },
      w8: (a, v) => { const r = reg(a); if (r) { if (r[0] === img.code) { code = img.code.slice(); r[0] = code; } r[0][r[1]] = v & 0xff; } else mw8(a, v); },
      w16: (a, v) => { const r = reg(a); if (r) { if (r[0] === img.code) { code = img.code.slice(); r[0] = code; } r[0][r[1]] = (v >> 8) & 0xff; r[0][r[1] + 1] = v & 0xff; } else mw16(a, v); },
      w32: (a, v) => { const r = reg(a); if (r) { if (r[0] === img.code) { code = img.code.slice(); r[0] = code; } r[0][r[1]] = (v >>> 24) & 0xff; r[0][r[1] + 1] = (v >>> 16) & 0xff; r[0][r[1] + 2] = (v >>> 8) & 0xff; r[0][r[1] + 3] = v & 0xff; } else mw32(a, v); },
      fetch16: a => {
        if (a >= CODE_BASE && a < CODE_BASE + cl) { const i = a - CODE_BASE; return (code[i] << 8) | code[i + 1]; }
        if (a >= DATA_BASE && a < DATA_BASE + WIN) { const i = a - DATA_BASE; return (img.data[i] << 8) | img.data[i + 1]; }
        if (ol && a >= OVL_BASE && a < OVL_BASE + ol) { const i = a - OVL_BASE; return (img.ovl[i] << 8) | img.ovl[i + 1]; }
        throw new Error(`mm2 cpu: instruction fetch outside the code at ${a.toString(16)}`);
      },
    };
    this.cpu = new M68k(bus);
    this.install();
    if (mem.xitem) installItemPage(this.cpu, mem.xitem);
  }
  stub(off: number, f: Stub) { this.cpu.stubs.set(CODE_BASE + off, f); }
  private install() {
    const c = this.cpu, b = c.bus, me = this;
    const r16 = (a: number) => b.r16(a), r32 = (a: number) => b.r32(a);
    for (const [off, name] of Object.entries(GFX)) this.stub(Number(off), (_, sp) => {
      const a = [r32(sp), r32(sp + 4), r32(sp + 8)];
      let text: number[] | undefined;
      if (name === 'Text') { text = []; for (let i = 0; i < (a[2] & 0xffff); i++) text.push(b.r8(a[1] + i)); }
      me.h.pages?.call(me.mem, name, a, text);
    });
    this.stub(0x25728, (_, sp) => { const a = Array.from({ length: 8 }, (__, i) => r32(sp + 4 * i)); me.h.pages?.blit(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7]); });
    this.stub(0x257cc, (_, sp) => { const a = Array.from({ length: 7 }, (__, i) => r32(sp + 4 * i)); me.h.pages?.scroll(me.mem, a[0], a[1], a[2], a[3], a[4], a[5], a[6]); });
    for (const off of KEY_READERS) this.stub(off, () => { me.h.onKeyWait?.(); return me.h.key(); });
    if (!me.h.numReal) this.stub(0x03ee0, () => (me.h.num ? me.h.num() : 0));
    const log = (name: string, n: number): Stub => (_, sp) => { const a = Array.from({ length: n }, (__, i) => r16(sp + 2 * i)); me.h.calls.push([name, a]); me.h.onCall?.(name, a); };
    this.stub(0x01b2a, log('goto', 3));
    this.stub(0x06fb8, log('sound', 1));
    this.stub(0x14ea4, log('control', 0));
    this.stub(0x0339c, log('rsave', 0));
    this.stub(0x1a1f8, log('roster', 0));
    this.stub(0x03290, log('rload', 0));   // the roster read back from disk (only the game-over routine CODE+0x14106 calls it; game-rules 29.3)
    this.stub(0x2367c, (_, sp) => { me.h.calls.push(['blit', [r16(sp + 4), r16(sp + 6), r16(sp + 8)]]); me.h.onBlit?.(r32(sp + 2), r16(sp + 6), r16(sp + 8), r16(sp + 10)); });
    this.stub(0x051c2, () => {
      const m = me.mem;
      me.h.calls.push(['battle', [...Array.from({ length: 11 }, (_, k) => m.r8(g(-4574) + k)), m.r8(g(-30654)), m.r8(g(-31083))]]);
      const v = me.h.battle ? me.h.battle() : 0;
      m.w8(g(-30653), v);
    });
    this.stub(0x2303a, (_, sp) => {
      const [x0, y0, x1, y1] = [0, 1, 2, 3].map(i => r16(sp + 2 + 2 * i));
      me.hn++; const h = 0x3e0000 + 0x40 * me.hn;
      if (me.h.pages) me.h.pages.save(h, me.mem.r32(g(-1148)) === RP1 ? 1 : 0, x0, y0, x1, y1);
      me.h.calls.push(['save', [x0, y0, x1, y1]]);
      return h;
    });
    this.stub(0x231f6, (_, sp) => { const h = r32(sp + 2); me.h.pages?.restore(h); me.h.calls.push(['restore', []]); return 0; });
    this.stub(0x25526, () => 0x80000);
    for (const off of OS_QUIET) this.stub(off, () => {});
    // the libc file read (emu.py stub_libc): read_file(name*, buf*, offset.w, len.w) -> bytes read; alloc(len.l) -> a bump allocator
    this.stub(0x2117e, (_, sp) => {
      const np = r32(sp); let name = ''; for (let q = np; ; q++) { const ch = b.r8(q); if (!ch) break; name += String.fromCharCode(ch); }
      const buf = r32(sp + 4), off = r16(sp + 8), n = r16(sp + 10);
      const f = me.h.file?.(name) ?? null;
      const data = f ? f.subarray(off, off + n) : new Uint8Array(0);
      for (let i = 0; i < data.length; i++) b.w8(buf + i, data[i]);
      return data.length;
    });
    this.stub(0x23e5c, (_, sp) => { const n = r32(sp); const a = (me.heap + 15) & ~15; me.heap = a + n; return a; });
  }
  /** a C call (emu.py `call`): 16-bit arguments unless given as [value, 4]; returns D0 */
  call(off: number, args: (number | [number, number])[] = [], max = 60_000_000, absolute = false): number {
    const c = this.cpu;
    let sp = STACK_TOP;
    for (const a of [...args].reverse()) {
      const [v, s] = Array.isArray(a) ? a : [a, 2];
      sp -= s; if (s === 2) c.bus.w16(sp, v & 0xffff); else c.bus.w32(sp, v >>> 0);
    }
    sp -= 4; c.bus.w32(sp, RET_MAGIC);
    c.d.fill(0); c.a.fill(0);
    c.a[7] = sp; c.a[4] = A4V;
    c.pc = absolute ? off : CODE_BASE + off;
    c.run(RET_MAGIC, max);
    return c.d[0];
  }
}

/** the start-up's two windows and the rastports (rules11.py `setup_screen`, OVL+0x618..0x65E): text window (0, 0)-(39, 23) A4-31302, pixel window
 * (0, 0)-(319, 191) A4-31294, both made current; the rastport pointers A4-1152 / -1004 / -1148 */
export function setupScreen(mc: Machine) {
  const m = mc.mem;
  m.w32(g(-1152), RP0); m.w32(g(-1004), RP1); m.w32(g(-1148), RP0);
  const w = mc.call(0x21624, [0, 0, 0x27, 0x17]); m.w32(g(-31302), w);
  const gw = mc.call(0x2145e, [0, 0, 0x13f, 0xbf]); m.w32(g(-31294), gw);
  mc.call(0x21b1e, [[gw, 4]]); mc.call(0x21b9a, [[w, 4]]);
}
