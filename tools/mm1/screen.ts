/**
 * MM1 (DOS/EGA) screen layer as TypeScript ports (`rt-port-mm1-setup` / `rt-port-mm1-ega-draw`, docs/remake-runtime-interpreter-inventory.md phases P1 / P2):
 * the game's own routines over its memory (`Mem`: DS offsets, `CS + n` for code-segment bytes) and its video segments (remake/video.ts: A000 behind the
 * sequencer's map mask, the back buffer `scrb_seg`, the shape buffers `shpseg`), written instruction for instruction from MM.EXE's code so that every
 * memory byte, every segment byte, every `out` and the order of the stubbed leaves' calls are the routine's.
 *
 *   text      `puts` 0xBCC (the per-character writer the table DS:0x118[adapter6 + screenflag] names), `ph2` / `ph1` / `ph3` and their one-character forms,
 *             `ptext`, `cout`, `pdec`, the clears 0x4327 / 0x4344 / 0x42D7 and every named clear over them, `home`, `outline`, `settext`, `colorset`
 *   furniture `pnames`, `pnames2`, `pcomand` (with `buildega` 0x8E8), `resfrinn` 0x45EB's body, the `loadnext` message 0x50AF
 *   view      `draw` 0xF45 up to `stclr` 0x11D3 (the scratch clear `scrn` 0x120D, the cell, the dark rule, the wall `plot`s 0xDA7, `setgraph` -> `to_ega` 0x98A)
 *   pictures  `loadtype` 0x4639 -> `getshape` 0x128C (the colour table 0x1423, `readwall_` -> `readpix_` = the file layer, `uncomp` 0x14FB / `nextwall` 0x1504,
 *             the plane split into a shape buffer)
 *   set-up    `egaSetup` (the EGA branch 0x4D0: `egainit` 0x125C, `setegabl` 0xDBBD, grmovsw / grmovax) and `startUp` (`start_` 0x19C2..0x1A66)
 *
 * `n` counts the instructions the routine executes on the game's CPU (as x86.ts counts steps: a `rep` string instruction is one, a stubbed leaf none): the
 * engine advances the sound clock by it (remake/sound.ts INSN_CLOCKS), so a ported routine takes the time the interpreted one took.
 * Only the EGA paths the remake runs are ported (adapter byte DS:0xB7 = 3); another adapter where a routine branches on it throws `ScrUnsupported`.
 * Nothing here holds game data: tables, fonts and strings are read from the memory image (the user's MM.EXE) at run time.
 * Evidence: vector equality against the routines run from the image (tools/mm1/__tests__/screen-port.test.ts: rtscreen / rtview / rtview5 / rtexplore
 * with the ports substituted, and port-vs-interpreter on the user's files), null controls there.
 */
import { CS, type Mem } from './rules-mem.ts';

/** the data segment's paragraph in the game's memory model (x86.ts DSEG): a segment register holding it addresses the tracked memory */
export const DSEG = 0x207b;
export interface ScrSeg { r8(o: number): number; w8(o: number, v: number): void }
export interface ScrIO {
  m: Mem;
  /** a segment other than DS (A000, the back buffer, the shape buffers) */
  seg(s: number): ScrSeg | undefined;
  /** an `out` byte (the sequencer index / data pair) */
  out(port: number, v: number): void;
  /** an `int n` (only the non-EGA paths of `settext` / `colorset` make one) */
  int?(n: number, ah: number): void;
  /** the stubbed leaves the routines call (`clearkey`, `readpix`, `getshape` without picture files), in order, as the interpreter logs them */
  calls?: [string, number[]][];
  /** WALLPIX.DTA / MONPIX.DTA for `readpix_` (without both, `getshape` is a leaf that returns at once, as in the engine's stub set) */
  pix?: { wallpix?: Uint8Array; monpix?: Uint8Array };
  /** replaces the file layer `readpix_` (argument 0x49 WALLPIX / 0x55 MONPIX): the recorded runs' synthetic picture bytes */
  readpix?(arg: number): void;
  /** every string `puts` draws, as the runtime logs it (`putsModel` on a scratch cursor) for the message lines and the text HUD */
  texts?: RtText[];
  /** a stubbed leaf with an effect in the run (`machdelay`: the engine's frames and sound clock), called with these registers; without it the call is only logged */
  leaf?(addr: number, name: string, regs: { ax?: number; dx?: number }): void;
  /** the title's picture files for `readscr_` (SCREEN0..SCREEN9, by upper-case name); without one the title routines throw `ScrUnsupported` */
  screen?(name: string): Uint8Array | undefined;
  /** `titlescr`: called where each ring of the reveal is done (its `call 0xDE75`, the pause the EGA path skips): the engine's animation frames */
  ring?(): void;
}
/** one piece of text `puts` drew (row / column where it began; '\n' for 0x0D; inverse = bit 7 set in any character) */
export interface RtText { text: string; row: number; col: number; inverse: boolean }

/** the text-cursor rule of `puts` CODE+0xBCC (code-read): column DS:0x10F / row DS:0x111 (words); a column past 39 is pulled back to 39 on
 *  the row above; each character advances the column, wrapping at 40; 0x0D starts a new row; bit 7 of a character is inverse video */
export function putsModel(m: { r8(a: number): number; r16(a: number): number; w16(a: number, v: number): void }, out?: RtText[]): void {
  let x = m.r16(0x10f), y = m.r16(0x111);
  if (x >= 0x28) { x = 0x27; y = (y - 1) & 0xffff; }
  let p = m.r16(0x3bd4), s = '', inv = false;
  const row = y, col = x;
  for (let n = 0; n < 4096; n++) {
    const c = m.r8(p & 0xffff); p++;
    if (c === 0) break;
    if (c === 0x0d) { s += '\n'; x = 0; y = (y + 1) & 0xffff; continue; }
    if (c & 0x80) inv = true;
    const ch = c & 0x7f;
    s += ch >= 0x20 && ch < 0x7f ? String.fromCharCode(ch) : '?';
    x++;
    if (x >= 0x28) { x = 0; y = (y + 1) & 0xffff; }
  }
  m.w16(0x10f, x); m.w16(0x111, y);
  out?.push({ text: s, row, col, inverse: inv });
}

export class ScrUnsupported extends Error {}

/** the registers `draw` leaves at `stclr` (to_ega's: AX 0xA00F, BX 4, CX 0, DX 0x3C5, SI = DI = 0x1F40; BP the last cell index draw computed) */
export interface Regs { ax: number; bx: number; cx: number; dx: number; si: number; di: number; bp: number }

const w16 = (v: number) => v & 0xffff;
const b8 = (v: number) => v & 0xff;
/** CF, ZF, SF, OF of `cmp a, b` on bytes */
const cmpFlags8 = (a: number, b: number): [number, number, number, number] => {
  const r = (a - b) & 0xff;
  return [a < b ? 1 : 0, r === 0 ? 1 : 0, r >> 7, ((a ^ b) & (a ^ r) & 0x80) ? 1 : 0];
};
const s16 = (v: number) => (v & 0x8000 ? (v & 0xffff) - 0x10000 : v & 0xffff);

export class Scr {
  /** instructions executed (x86.ts steps) */
  n = 0;
  /** registers the last text routine leaves that its callers read: SI (the string's terminator, from `puts`) and AL (the cursor row, from `ph*` / `ptext`) */
  out: { ax?: number; bx?: number; cx?: number; dx?: number; si?: number; di?: number; bp?: number; f?: [number, number, number, number]; al?: number } = {};
  /** the writer's DI and AL as it leaves them (`puts`'s outgoing registers) */
  /** inside the party lines or the command list (0x4118..0x42C3): screen furniture, not logged as text (as the runtime's FURNITURE ranges) */
  private furn = 0;
  private wdi = 0; private wal: number | undefined; private wde = false;
  readonly io: ScrIO;
  constructor(io: ScrIO) { this.io = io; }
  private get m(): Mem { return this.io.m; }
  private k(n: number) { this.n += n; }
  /** the tracked registers as they stand (a routine that sets AX drops a pending AL-only value) */
  private keep(): Scr['out'] { const o = { ...this.out }; delete o.al; return o; }
  private sg(s: number): ScrSeg {
    s &= 0xffff;
    if (s === DSEG) return { r8: o => this.m.r8(o & 0xffff), w8: (o, v) => this.m.w8(o & 0xffff, v) };
    const g = this.io.seg(s);
    if (!g) throw new ScrUnsupported(`segment ${s.toString(16)} not mapped`);
    return g;
  }
  private sw16(g: ScrSeg, o: number, v: number) { g.w8(o & 0xffff, v & 0xff); g.w8((o + 1) & 0xffff, (v >> 8) & 0xff); }
  private call(name: string, args: number[] = []) { this.io.calls?.push([name, args]); }
  private r8(a: number) { return this.m.r8(a & 0xffff); }
  private r16(a: number) { return this.r8(a) | (this.r8(a + 1) << 8); }
  private w8(a: number, v: number) { this.m.w8(a & 0xffff, v & 0xff); }
  private wr16(a: number, v: number) { this.w8(a, v); this.w8(a + 1, v >> 8); }
  private cr8(a: number) { return this.m.r8(CS + (a & 0xffff)); }
  private cr16(a: number) { return this.cr8(a) | (this.cr8(a + 1) << 8); }
  private cw8(a: number, v: number) { this.m.w8(CS + (a & 0xffff), v & 0xff); }
  private cw16(a: number, v: number) { this.cw8(a, v); this.cw8(a + 1, v >> 8); }
  private adapter() { return this.r8(0xb7); }
  private ega(where: string) { if (this.adapter() !== 3) throw new ScrUnsupported(`${where}: adapter ${this.adapter()} (only the EGA path is ported)`); }

  // ---------------------------------------------------------------- text

  /** `puts` CODE+0xBCC: the string at DS:[0x3BD4] from the cursor DS:0x10F / 0x111 (words), drawn by the writer the table DS:0x118 + adapter6 + screenflag names */
  puts(): void {
    const m = this;
    if (this.io.texts && !this.furn) { const c = new Map<number, number>(); putsModel({ r8: a => this.io.m.r8(a), r16: a => c.get(a) ?? this.io.m.r16(a), w16: (a, v) => c.set(a, v) }, this.io.texts); }
    let dx = m.r16(0xa4);
    const bxt = (m.r16(0xb8) & 0xff00) | b8(m.r16(0xb8) + m.r8(0x10e));
    m.wr16(0x130, m.r16(bxt + 0x118));
    this.k(12);
    if (m.r16(0x10f) >= 0x28) { m.wr16(0x10f, 0x27); m.wr16(0x111, m.r16(0x111) - 1); this.k(2); }
    m.wr16(0xe0, m.r16(0x10f) << 1);
    m.wr16(0x113, m.r16(0x111) << 4);
    let si = m.r16(0x3bd4);
    const es = m.r16(0x9a);
    this.k(11);
    // outgoing registers (BX, DX, BP, ES are saved and restored): AX, CX, DI as the last instruction to set them left them, SI at the terminator
    // DI is not touched when the string is empty: it stays as the caller had it (the last routine's, if this one was called from a port)
    let oax = es, ocx = 4, odi: number | undefined = this.out.di;
    for (let guard = 0; ; guard++) {
      if (guard > 0x10000) throw new ScrUnsupported('puts: unterminated string');
      let bp = m.r16(0x113);
      this.k(3);
      const c = m.r8(si);
      if (c === 0) { this.k(1 + 5); this.out = { ...this.keep(), ax: oax, cx: ocx, si, di: odi, f: [0, 1, 0, 0] }; return; }   // flags of `cmp byte [si], 0` (equal)
      this.k(2);
      if (c === 0x0d) { si = w16(si + 1); this.k(2); this.newLine(); oax = this.r16(0x113); continue; }
      m.w8(0x115, c);
      m.w8(0x115, m.r8(0x115) & 0x80);
      let bx = (b8((c & 0x7f) - 0x20) << 4) & 0xffff;
      this.k(9);
      for (let row = 0; row < 8; row++) {
        let ax = m.r16(bx + 0x48fc);
        this.k(3);
        if (m.r8(0x115) !== 0) { ax ^= 0xffff; this.k(1); }
        m.wr16(0xde, ax);
        const t = m.r16(0x130);
        this.k(3);
        this.wal = undefined; this.wde = false;
        dx = this.writer(t, es, bp, bx, dx);
        // AX: `jmp [0x130]` loaded the writer's address; the word writers and `cga_movax` load DS:0xDE; the narrow writer sets AL
        oax = this.wal === undefined ? (this.wde ? this.r16(0xde) : t) : (t & 0xff00) | this.wal; odi = this.wdi; ocx = 0;
        bp = w16(bp + 2); bx = w16(bx + 2);
        this.k(3);
      }
      si = w16(si + 1);
      m.wr16(0xe0, m.r16(0xe0) + 2);
      m.wr16(0x10f, m.r16(0x10f) + 1);
      this.k(5);
      if (m.r16(0x10f) < 0x28) { this.k(1); continue; }
      this.newLine(); oax = this.r16(0x113);
    }
  }
  private newLine() {
    this.wr16(0x113, this.r16(0x113) + 0x10);
    this.wr16(0x111, this.r16(0x111) + 1);
    this.wr16(0xe0, 0); this.wr16(0x10f, 0);
    this.k(6 + 1);
  }
  /** one row of one character: the jump target of `puts` (0xC91 .. 0xCF7); returns DX as the target leaves it */
  private writer(t: number, es: number, bp: number, bx: number, dx: number): number {
    const scr = () => this.sg(es), back = () => this.sg(this.r16(0x9c));
    const word = (g: ScrSeg, base: number) => { this.wde = true; this.wdi = w16(this.r16(bp + base) + this.r16(0xe0)); this.sw16(g, this.wdi, this.r16(0xde)); };
    switch (t) {
      case 0xc91: word(scr(), 0x4f16); word(back(), 0x50a6); this.k(12); return dx;
      case 0xc9f: word(back(), 0x50a6); this.k(8); return dx;
      case 0xcb5: word(scr(), 0x4f16); this.k(5); return dx;
      case 0xcc5: this.k(8); this.movax(dx, scr(), this.r16(bp + 0x4f16)); this.movax(dx, back(), this.r16(bp + 0x50a6)); return dx;
      case 0xccb: this.k(6); this.movax(dx, back(), this.r16(bp + 0x50a6)); return dx;
      case 0xcd9: this.k(3); this.movax(dx, scr(), this.r16(bp + 0x4f16)); return dx;
      case 0xce2: this.k(8); this.narrow(scr(), bp, bx, 1); this.narrow(back(), bp, bx, 4); return 4;
      case 0xce8: this.k(6); this.narrow(back(), bp, bx, 4); return 4;
      case 0xcf7: this.k(3); this.narrow(scr(), bp, bx, 1); return 1;
      default: throw new ScrUnsupported(`puts: writer ${t.toString(16)}`);
    }
  }
  /** 0xD00: the narrow font byte DS:0x4D0C + (BX >> 1) (inverted for bit 7), at baseline[BP] + xoffset / 2, in `n` planes 0x1F40 apart */
  private narrow(g: ScrSeg, bp: number, bx: number, n: number) {
    let al = this.r8((bx >> 1) + 0x4d0c);
    this.k(5);
    if (this.r8(0x115) !== 0) { al ^= 0xff; this.k(1); }
    let di = w16((this.r16(0xe0) >> 1) + this.r16(bp + 0x4f16));
    this.k(5);
    for (let i = 0; i < n; i++) { g.w8(di, al); di = w16(di + 0x1f40); }
    this.k(3 * n + 2);
    this.wdi = di; this.wal = al;
  }
  /** the word writer `grmovax` (DS:0xA4) names: `cga_movax` 0x8AF or `ega_movax` 0x8BA */
  private movax(dx: number, g: ScrSeg, di: number) {
    if (dx === 0x8af) { this.wde = true; this.wdi = w16(di + this.r16(0xe0)); this.sw16(g, this.wdi, this.r16(0xde)); this.k(4); return; }
    if (dx === 0x8ba) {
      di = w16(di + this.r16(0xe0) + this.r16(0xe0));
      this.sw16(g, di, this.cr16(0x68d + 2 * this.r8(0xde)));
      this.sw16(g, di + 2, this.cr16(0x68d + 2 * this.r8(0xdf)));
      this.wdi = w16(di + 2);
      this.k(16); return;
    }
    throw new ScrUnsupported(`grmovax ${dx.toString(16)}`);
  }
  /** 0x40F9: the printers' common body (cursor from DS:0x3BC4 / 0x3BC3, `puts`, cursor back, `clearkey`) */
  private phCommon() {
    this.w8(0x10f, this.r8(0x3bc4)); this.w8(0x111, this.r8(0x3bc3));
    this.k(5); this.puts();
    this.w8(0x3bc4, this.r8(0x10f)); this.w8(0x3bc3, this.r8(0x111)); this.out.ax = ((this.out.ax ?? 0) & 0xff00) | this.r8(0x111);
    this.k(4 + 1); this.call('clearkey');
    this.k(1);
  }
  private one(al: number) { this.wr16(0x3c0e, al & 0xff); this.wr16(0x3bd4, 0x3c0e); this.k(3); }
  /** `ph2` 0x40E1 (screenflag 0) */
  ph2() { this.w8(0x10e, 0); this.k(2); this.phCommon(); }
  ph2one(al: number) { this.one(al); this.ph2(); }
  /** `ph1` 0x40CE (screenflag 2) */
  ph1() { this.w8(0x10e, 2); this.k(2); this.phCommon(); }
  ph1one(al: number) { this.one(al); this.ph1(); }
  /** 0x40F4 (screenflag 4), the `ph3` of the vectors */
  ph3() { this.w8(0x10e, 4); this.k(1); this.phCommon(); }
  ph3one(al: number) { this.one(al); this.ph3(); }
  /** `ptext` 0x4009: cursor DS:0x3BDC / 0x3BDD */
  ptext() {
    const cx0 = this.out.cx;
    this.w8(0x10f, this.r8(0x3bdc)); this.w8(0x111, this.r8(0x3bdd)); this.w8(0x10e, 0);
    this.k(9); this.puts();
    this.w8(0x3bdc, this.r8(0x10f)); this.w8(0x3bdd, this.r8(0x111)); this.out.ax = ((this.out.ax ?? 0) & 0xff00) | this.r8(0x111);
    // BX, CX, BP pushed around `puts`
    if (cx0 === undefined) delete this.out.cx; else this.out.cx = cx0;
    this.k(8);
  }
  /** `cout` 0x3FFF */
  cout(al: number) { this.w8(0x1eb8, al); this.wr16(0x3bd4, 0x1eb8); this.k(3); this.ptext(); }

  /** 0x4327 (A000) / 0x4344 (back buffer): the clear's target (DS:0x1EC4 mode, DS:0x1EDB segment) and line table (returned: SI) */
  private clrA(): number { this.w8(0x1ec4, 0); this.k(3); if (this.adapter() === 3) { this.w8(0x1ec4, 1); this.k(1); } this.wr16(0x1edb, this.r16(0x9a)); this.k(4); return 0x4f16; }
  private clrB(): number { this.w8(0x1ec4, 0); this.k(3); if (this.adapter() === 3) { this.w8(0x1ec4, 2); this.k(1); } this.wr16(0x1edb, this.r16(0x9c)); this.k(4); return 0x50a6; }
  /** 0x42D7: text rows BX..AX (8 lines each) cleared through the line table at SI, one plane (A000) or four (back buffer) */
  private clrRows(ax: number, bx: number, si: number) {
    const bx0 = bx;
    this.wr16(0x1ed9, (ax + 1) << 4);
    bx = (bx << 4) & 0xffff;
    const g = this.sg(this.r16(0x1edb));
    const words = this.r16(0xaa);
    let planes = 1;
    if (!words) throw new ScrUnsupported('clear: scr_width 0');
    this.k(17);
    if (this.r8(0x1ec4) === 2) { planes = 4; this.k(1); }
    let last = 0;
    for (let guard = 0; ; guard++) {
      if (guard > 0x10000) throw new ScrUnsupported('clear: no end row');
      const d0 = this.r16(bx + si);
      last = w16(d0 + planes * 0x1f40);
      this.k(2);
      for (let p = 0; p < planes; p++) {
        let di = w16(d0 + p * 0x1f40);
        for (let i = 0; i < words; i++) { this.sw16(g, di, 0); di = w16(di + 2); }
        this.k(2 + 4 * words + 4);
      }
      bx = w16(bx + 2);
      this.k(4);
      if (bx === this.r16(0x1ed9)) break;
    }
    this.k(5);
    // AX, BX, BP, ES saved and restored; CX 0 after the last row, DX the row width, DI past the last plane of the last row, SI the line table
    this.out = { ...this.keep(), ax, bx: bx0, cx: 0, dx: words, si, di: last, f: [0, 1, 0, 0] };
  }
  /** `clrp2` 0x42CA: the whole back buffer (rows 0..24) */
  clrp2() { this.k(3); const si = this.clrB(); this.k(2); this.clrRows(0x18, 0, si); }
  /** 0x42C3: the whole of A000 (rows 0..24) */
  clrp1() { this.k(3); const si = this.clrA(); this.k(2); this.clrRows(0x18, 0, si); }
  clrp12() { this.k(3); this.clrp1(); this.clrp2(); }
  /** `clrall72` 0x4364: rows 17..19 of A000 and of the back buffer */
  clrall72() { this.k(7); let si = this.clrA(); this.clrRows(0x13, 0x11, si); si = this.clrB(); this.clrRows(0x13, 0x11, si); }
  /** `clrbtm2` 0x43A8: rows 20..24 of the back buffer, then of A000 */
  clrbtm2() {
    const di0 = this.out.di;
    this.k(4 + 4); const si = this.clrB(); this.clrRows(0x18, 0x14, si); this.clrtext4();
    if (di0 === undefined) delete this.out.di; else this.out.di = di0;    // DI saved and restored
  }
  clrall7() { this.k(1); this.clrbtm2(); this.clrall72(); }
  /** `clr1719b` 0x4377: rows 17..19 of the back buffer */
  clr1719b() { this.k(5); const si = this.clrB(); this.clrRows(0x13, 0x11, si); }
  /** `clr40` 0x4384: the row DS:0x3BC3 of A000 (then the row moves down, the column to 0) */
  clr40() { const bx = this.r8(0x3bc3); this.w8(0x3bc4, 0); this.w8(0x3bc3, bx + 1); this.k(8); const si = this.clrA(); this.clrRows(bx, bx, si); }
  /** `clr13to19` 0x439B: rows 13..19 of A000 */
  clr13to19() { this.k(5); const si = this.clrA(); this.clrRows(0x13, 0x0d, si); }
  /** `clrtext4` 0x43BA / `clr2024` 0x43C7: rows 20..24 of A000 */
  clrtext4() { this.k(5); const si = this.clrA(); this.clrRows(0x18, 0x14, si); }
  clr2024() { this.clrtext4(); }
  /** `clear7` 0x246B: rows 17..19 of A000 (`clr40` three times from row 17), then rows 20..24 (`clrtext4`) */
  clear7() { this.w8(0x3bc3, 0x11); this.k(2); for (let i = 0; i < 3; i++) { this.k(1); this.clr40(); } this.k(1); this.clrtext4(); this.k(1); }
  /** `settext` 0xDBE8 / `colorset` 0xDBFE (the BIOS palette call only below adapter 2) */
  settext() { this.w8(0x4f15, 0); this.k(3); this.biosPal(); this.k(1); }
  colorset() { this.w8(0x4f15, 1); this.k(3); this.biosPal(); this.k(1); }
  /** the BIOS palette call below adapter 2 (BX = 0x101, AX = 0xB00; flags after `int` not modelled); else the flags of `cmp byte [0xB7], 2` */
  private biosPal() {
    if (this.adapter() < 2) { this.io.int?.(0x10, 0x0b); this.k(4); this.out = { ...this.keep(), ax: 0xb00, bx: 0x101 }; return; }
    this.out = { ...this.out, f: cmpFlags8(this.adapter(), 2) };
  }
  /** `home` 0x43E6 */
  home() {
    const e = { ...this.out };
    this.k(1); this.settext(); this.k(4); this.clrp1(); this.w8(0x3bdc, 0); this.w8(0x3bdd, 0); this.k(6);
    // AX, BX, BP pushed around `clrp1` (the BIOS call's AX / BX are popped away too): CX, DX, SI, DI and the flags are clrp1's
    for (const r of ['ax', 'bx', 'bp', 'al'] as const) { if (e[r] === undefined) delete this.out[r]; else this.out[r] = e[r]; }
  }
  /** `outline` 0x445E: `home`, the frame's bars (0x44A3 x 4) and its dash / bang lines (`cout`), the word DS:0x3BB9 popped into DS:0x3BDD */
  outline() {
    const e = { ...this.out };
    this.k(1); this.home();
    const saved = this.r16(0x3bb9);
    const dl = this.r8(this.adapter() + 0x1ed5);
    this.k(9);
    for (let bp = 0; bp < 8; bp += 2) { this.k(2); this.bar(bp, dl); this.k(5); }
    for (const [bx, f] of [[1, 0], [0x17, 0], [1, 1], [0x26, 1]] as const) { this.k(2); if (f === 0) this.dashes(bx); else this.bangs(bx); }
    this.k(3); this.wr16(0x3bdd, saved); this.k(2);
    // BX, CX, BP pushed after `home` (so CX is home's 0); DX the bar length; AX, SI, DI the last `cout`'s; flags of the last `inc byte [0x3BDD]` (CF from `puts`)
    this.out = { ...e, ax: this.out.ax, cx: 0, dx: dl, si: this.out.si, di: this.out.di, f: [this.out.f?.[0] ?? 0, 0, 0, 0] };
    delete this.out.al;
  }
  private bar(bp: number, cx0: number) {
    let bx = this.r16(bp + 0x1ecd);
    this.wr16(0x1ed9, bx); this.wr16(0x1ed9, this.r16(0x1ed9) + 0x30);
    const g = this.sg(this.r16(0x9a));
    this.k(6);
    for (let guard = 0; ; guard++) {
      if (guard > 0x10000) throw new ScrUnsupported('outline: no end line');
      let di = this.r16(bx + 0x4f16);
      const a = this.adapter();
      this.k(4);
      if (a > 2) { di = w16(di + (this.r16(bp + 0x1ec5) >> 1)); this.k(3); }
      else if (a < 2) { di = w16(di + this.r16(bp + 0x1ec5)); this.k(3); }
      else { di = w16(di + 2 * this.r16(bp + 0x1ec5)); this.k(4); }
      if (!cx0) throw new ScrUnsupported('outline: a zero-length bar');
      for (let i = 0; i < cx0; i++) { g.w8(di, 0xff); di = w16(di + 1); }
      this.k(3 * cx0);
      bx = w16(bx + 2);
      this.k(3);
      if (bx === this.r16(0x1ed9)) break;
    }
    this.k(2);
  }
  private dashes(bx: number) {
    this.w8(0x3bdc, 3); this.w8(0x3bdd, bx); this.k(3);
    for (let i = 0; i < 0x22; i++) { this.k(3); this.cout(0x2d); this.k(2); }
    this.k(1);
  }
  private bangs(bx: number) {
    this.w8(0x3bdd, 3); this.k(2);
    for (let i = 0; i < 0x13; i++) { this.w8(0x3bdc, bx); this.k(4); this.cout(0x21); this.w8(0x3bdd, this.r8(0x3bdd) + 1); this.k(3); }
    this.k(1);
  }
  /** `pdec` 0x4030: the 32-bit number DS:0x3C14 in decimal, nine digits from BX = 9 down (each a repeated 4-byte subtraction of the power of ten at
   *  DS:0x1E90 / 0x1E9A / 0x1EA4 / 0x1EAE + BX), leading zeros skipped, each digit through `prhex` 0x3FF4 -> `cout` and kept at DS:0x1EBA + BX; then
   *  `clrbuff` clears the number */
  pdec() {
    const e = { ...this.out };
    for (let i = 0; i < 5; i++) this.wr16(0x1eba + 2 * i, 0);
    let bx = 9, lastSi = 0;
    this.w8(0x3c12, 0);
    this.k(5 + 3 * 5 + 3);
    for (;;) {
      this.w8(0x3c13, 0);
      this.k(2);
      for (let guard = 0; ; guard++) {
        if (guard > 0x100) throw new ScrUnsupported('pdec: digit overflow');
        let borrow = 0;
        const r: number[] = [];
        let a = 0, b = 0;
        for (let j = 0; j < 4; j++) {
          a = this.r8(0x3c14 + j); b = this.r8([0x1e90, 0x1e9a, 0x1ea4, 0x1eae][j] + bx);
          const d = a - b - borrow; borrow = d < 0 ? 1 : 0; r.push(d & 0xff);
        }
        const sf = (r[3] & 0x80) !== 0, of = ((a ^ b) & (a ^ r[3]) & 0x80) !== 0;
        this.k(14);
        if (sf !== of) { this.k(3); break; }
        this.w8(0x3c17, r[3]); this.w8(0x3c16, r[2]); this.w8(0x3c15, r[1]); this.w8(0x3c14, r[0]);
        this.w8(0x3c13, this.r8(0x3c13) + 1);
        this.k(9);
      }
      let al = this.r8(0x3c13);
      let print = true;
      this.k(3);
      if ((bx & 0xff) !== 0) {
        this.k(2);
        if (al !== 0) { this.w8(0x3c12, al); this.k(1); }
        al = this.r8(0x3c12);
        this.k(3);
        if (al === 0) print = false; else { al = this.r8(0x3c13); this.k(1); }
      }
      if (print) {
        this.k(1 + 2);
        if (al < 10) { al = al + 0x30; this.k(1); } else { al = 0; this.k(2); }
        this.cout(al);
        lastSi = this.r16(0x3bd4);
        this.w8(bx + 0x1eba, this.r8(lastSi));
        bx &= 0xff;
        this.k(5);
      }
      bx = w16(bx - 1);
      this.k(2);
      if (bx & 0x8000) break;
    }
    this.wr16(0x3c14, 0); this.wr16(0x3c16, 0);
    this.k(7);
    // BX, CX, BP saved; AX 0 (`clrbuff`), SI the digit pointer read back, DI the last `puts`'s; flags of the last `dec bx` (0 -> -1; CF 0 from `puts`)
    this.out = { ...e, ax: 0, si: lastSi, di: this.out.di, f: [0, 0, 1, 0] };
    delete this.out.al;
  }

  // ---------------------------------------------------------------- furniture

  /** `pnames2` 0x418F: the party's names in the back buffer, rows 17..19 (`ph1`) */
  pnames2() { this.furn++; try { this.pnames2Body(); } finally { this.furn--; } }
  private pnames2Body() {
    this.k(1); this.clr1719b();
    this.w8(0x3bc3, 0x11); this.w8(0x3bc4, 0); this.w8(0x3bba, 0);
    let si = 0x3ca8;
    this.k(4);
    for (let guard = 0; ; guard++) {
      if (guard > 0x100) throw new ScrUnsupported('pnames2: no end');
      const di = this.r16(si); si = w16(si + 2);
      this.k(7);
      if (this.r8(di + 0x3f) !== 0) { this.k(2); this.ph1one(0x2a); this.w8(0x3bc4, this.r8(0x3bc4) - 1); this.k(1); }
      this.w8(0x3bc4, this.r8(0x3bc4) + 1);
      this.k(4); this.ph1one(b8(0x31 + this.r8(0x3bba)));
      this.k(2); this.ph1one(0x29);
      this.w8(0x3bc4, this.r8(0x3bc4) + 1); this.wr16(0x3bd4, di);
      this.k(4); this.ph1();
      this.afterName();
      this.w8(0x3bba, this.r8(0x3bba) + 1);
      this.k(5);
      if (!(this.r8(0x3bba) < this.r8(0x3bc0))) break;
    }
    this.k(1);
    // outgoing registers: AL the member count (AH, CX, DI from the last `puts`), BX / AX of `clr1719b`'s 17..19 kept by `clrRows` with DX its row width, BP 63,
    // SI past the last party pointer; flags of `cmp al, [0x3BC0]`
    const al = this.r8(0x3bba);
    this.out = { ...this.out, ax: ((this.out.ax ?? 0) & 0xff00) | al, bx: 0x11, dx: this.r16(0xaa), bp: 0x3f, si, f: cmpFlags8(al, this.r8(0x3bc0)) };
  }
  private afterName() {
    this.k(2);
    if (this.r8(0x3bc4) === 0) return;
    let al = 0x15;
    this.k(3);
    if (b8(0x15 - this.r8(0x3bc4)) & 0x80) { this.w8(0x3bc3, this.r8(0x3bc3) + 1); al = 0; this.k(2); }
    this.w8(0x3bc4, al); this.k(1);
  }
  /** `pnames` 0x4118: the same in A000 and the back buffer (`ph3`) */
  pnames() { this.furn++; try { this.pnamesBody(); } finally { this.furn--; } }
  private pnamesBody() {
    this.k(1); this.clrall72();
    this.w8(0x3bc3, 0x11); this.w8(0x3bc4, 0); this.w8(0x3bba, 0); this.wr16(0x3cd8, 0x3ca8);
    this.k(7);
    for (let guard = 0; ; guard++) {
      if (guard > 0x100) throw new ScrUnsupported('pnames: no end');
      const di = this.r16(this.r16(0x3cd8));
      this.wr16(0x3cd8, this.r16(0x3cd8) + 2);
      const ax = this.r16(di + 0x3f);
      this.k(8);
      if ((ax & 0xff) !== 0) { this.k(2); this.ph3one(0x2a); this.w8(0x3bc4, this.r8(0x3bc4) - 1); this.k(1); }
      this.w8(0x3bc4, this.r8(0x3bc4) + 1);
      this.k(5); this.ph3one(b8(this.r8(0x3bba) + 0x31));
      this.k(2); this.ph3one(0x29);
      this.w8(0x3bc4, this.r8(0x3bc4) + 1); this.wr16(0x3bd4, di);
      this.k(4); this.ph3();
      this.afterName();
      this.w8(0x3bba, this.r8(0x3bba) + 1);
      this.k(4);
      if (!(this.r8(0x3bba) < this.r8(0x3bc0))) break;
    }
    this.k(1);
    // AL the member count (AH, CX, SI, DI from the last `puts`), BX 0x11 and DX the row width from `clrall72`, BP 63; flags of `cmp al, [0x3BC0]`
    const al = this.r8(0x3bba);
    this.out = { ...this.out, ax: ((this.out.ax ?? 0) & 0xff00) | al, bx: 0x11, dx: this.r16(0xaa), bp: 0x3f, f: cmpFlags8(al, this.r8(0x3bc0)) };
  }
  /** `buildega` 0x8E8: the word table CS:0x68D (256 entries) from the colour words DS:0xE4 / 0xE6 and the masks DS:0xFE / 0xE2 */
  buildega() {
    const a = this.adapter();
    this.k(2);
    if (a === 3) {
      this.wr16(0xea, this.r16(0xe4)); this.wr16(0xec, this.r16(0xe6));
      let bx = this.r16(0xe4) & 0xf;
      this.wr16(0xe4, this.r8(bx + 0xee) | (this.r8(bx + 0xee) << 8));
      bx = this.r16(0xe6) & 0xf;
      this.wr16(0xe6, this.r8(bx + 0xee) | (this.r8(bx + 0xee) << 8));
      this.k(14);
    }
    let di = 0x68d;
    this.k(3);
    for (let bx = 0; bx < 8; bx += 2) this.wr16(bx + 0x106, 0);
    this.k(12);
    let lastAnd = 0, lastDx = 0;
    for (;;) {
      let dx = 0;
      this.k(3);
      for (let bp = 0; bp < 8; bp += 2) {
        const ax = this.r16(bp + 0xfe), bx = this.r16(bp + 0x106);
        lastAnd = ax & this.r16(bx + 0xe2);
        dx |= lastAnd;
        this.k(6);
      }
      dx = ((dx & 0xff) << 8) | (dx >> 8);
      lastDx = dx;
      this.cw16(di, dx); di = w16(di + 2);
      this.k(4);
      let bx = 0, done = false;
      for (;;) {
        this.wr16(bx + 0x106, this.r16(bx + 0x106) + 2);
        this.k(3);
        if (s16(this.r16(bx + 0x106)) < 8) break;
        this.wr16(bx + 0x106, 0); bx += 2;
        this.k(4);
        if (bx === 8) { done = true; break; }
      }
      if (done) break;
    }
    this.k(2);
    if (a === 3) { this.wr16(0xe4, this.r16(0xea)); this.wr16(0xe6, this.r16(0xec)); this.k(4); }
    this.k(1);
    // AX the last word moved (EGA: DS:0xEC) or `and`ed, BX 8 and BP 8 (the counters' ends), CX 0, DX the last table word, DI past the table; flags of `cmp [0xB7], 3`
    this.out = { ...this.keep(), ax: a === 3 ? this.r16(0xec) : lastAnd, bx: 8, cx: 0, dx: lastDx, di, bp: 8, f: cmpFlags8(a, 3) };
  }
  /** `pcomand` 0x4200: the command list (16 lines of the table DS:0x1DD2, `ph1`) and its frame lines in the back buffer */
  pcomand() { this.furn++; try { this.pcomandBody(); } finally { this.furn--; } }
  private pcomandBody() {
    this.wr16(0xe4, 0x2222); this.wr16(0xe6, 0x2222);
    this.k(4);
    if (this.adapter() === 3) { this.wr16(0xe4, 0x4444); this.wr16(0xe6, 0x4444); this.k(2); }
    this.k(1); this.buildega();
    const be = this.out;
    let bl = 0;
    this.k(1);
    do {
      this.w8(0x3bc4, 0x1e); this.w8(0x3bc3, bl); this.w8(0x3bba, bl);
      this.wr16(0x3bd4, this.r16(2 * bl + 0x1dd2));
      this.k(9); this.ph1();
      bl = b8(this.r8(0x3bba) + 1);
      this.k(4);
    } while (bl < 0x10);
    const g = this.sg(this.r16(0x9c));
    let di = this.r16(0x100 + 0x50a6);
    this.k(8);
    if (this.adapter() !== 3) {
      this.wr16(0xe0, 0); this.wr16(0xde, 0x5555);
      const dx = this.r16(0xa4);
      this.k(3);
      for (let i = 0; i < 0x28; i++) { this.k(2); this.movax(dx, g, di); this.wr16(0xe0, this.r16(0xe0) + 2); this.k(3); }
      this.k(1 + 2);
      return;
    }
    for (let i = 0; i < 0x28; i++) { g.w8(di, 0); g.w8(di + 0x1f40, 0xff); g.w8(di + 0x3e80, 0); g.w8(di + 0x5dc0, 0); di = w16(di + 1); }
    di = 0x1e;
    this.k(6 * 0x28 + 2);
    for (let i = 0; i < 0x80; i++) { g.w8(di, 0); g.w8(di + 0x1f40, 0x80); g.w8(di + 0x3e80, 0); g.w8(di + 0x5dc0, 0); di = w16(di + 0x28); }
    this.k(6 * 0x80 + 2);
    // AX the back buffer's segment, BX 0x100, CX 0, DI past the frame line, flags of its last `add di, 40`; DX and BP `buildega`'s, SI the last `puts`'s
    this.out = { ax: this.r16(0x9c), bx: 0x100, cx: 0, dx: be.dx, si: this.out.si, di, bp: be.bp, f: [0, 0, 0, 0] };
  }
  /** `resfrinn` 0x45EB up to its `jmp draw`: `clrp2`, `pcomand`, `pnames2` */
  resfrinn() { this.k(1); this.clrp2(); this.k(1); this.pcomand(); this.k(1); this.pnames2(); this.k(1); }
  /** `loadnext`'s message 0x50AF: three `ph2` lines (rows 7, 6, 8 at column 8; the strings DS:0x2123 and DS:0x2114) */
  loadMsg() {
    this.w8(0x3bc3, 7); this.w8(0x3bc4, 8); this.wr16(0x3bd4, 0x2123); this.k(4); this.ph2();
    this.wr16(0x3bd4, 0x2114); this.w8(0x3bc4, 8); this.w8(0x3bc3, 6); this.k(4); this.ph2();
    this.w8(0x3bc4, 8); this.w8(0x3bc3, 8); this.k(3); this.ph2();
    this.k(1);
  }

  // ---------------------------------------------------------------- battle screen (P3, `rt-port-mm1-battle`)

  /** `puttoscr` 0xC5AD: one character AL at column CL, row DL through `puts` (DS:0x38D9; DS:0x3BD4 kept); AX, BX, CX, DX saved */
  puttoscr(al: number, cl: number, dl: number) {
    const e = { ...this.out };
    this.k(4); this.w8(0x10f, cl); this.w8(0x111, dl);
    const bx = this.r16(0x3bd4);
    this.w8(0x38d9, al); this.wr16(0x3bd4, 0x38d9);
    this.k(7); this.puts();
    this.wr16(0x3bd4, bx);
    this.k(7);
    this.out = { ...e, si: this.out.si, di: this.out.di, f: this.out.f };
  }
  /** `escl` 0xBF94 / `escleft` 0xBF8E: the 'Esc' prompt string DS:0x3758 at row 23, column 0 / 12 */
  escl() { this.k(1); this.escAt(0); }
  escleft() { this.k(2); this.escAt(0x0c); }
  private escAt(bx: number) {
    this.w8(0x3bdc, bx); this.w8(0x3bdd, 0x17); this.wr16(0x3bd4, 0x3758);
    this.k(5); this.ptext(); this.k(1);
    this.out = { ...this.out, bx: 0x17 };
  }
  /** `clropt` 0xBFD1: rows 20..24 cleared, the four option letters DS:0x38B4..0x38B7 set to blanks */
  clropt() { this.k(1); this.clr2024(); for (let a = 0x38b4; a < 0x38b8; a++) this.w8(a, 0x20); this.k(5); }
  /** `clragone` 0xBFE9: the acted flags of the party (DS:0x3855, 6) and the monsters (DS:0x385B, 15) cleared */
  clragone() {
    this.k(2);
    for (let b = 0; b < 6; b++) { this.w8(0x3855 + b, 0); this.k(4); }
    this.k(1);
    for (let b = 0; b < 0xf; b++) { this.w8(0x385b + b, 0); this.k(4); }
    this.k(1);
    this.out = { al: 0, bx: 0xf, f: [0, 1, 0, 0] };
  }
  /** the battle's `delay` 0xC219: AL, BL, BP kept in DS:0x3BB8..0x3BBA, `machdelay` (DS:0x3C81 x DS:0x38B8 units) unless the delay setting is 0, `clearkey` */
  delay(ax: number, bx: number, bp: number) {
    this.w8(0x3bba, bx); this.w8(0x3bb9, bp); this.w8(0x3bb8, ax);
    const set = this.r8(0x3c81);
    this.k(7);
    let ah = (ax >> 8) & 0xff, dx: number | undefined;
    if (set !== 0) {
      const prod = set * this.r16(0x38b8);
      ah = (prod >> 8) & 0xff; dx = (prod >>> 16) & 0xffff;
      this.k(3);
      this.leafCall(0x661, 'machdelay', { ax: prod & 0xffff, dx });
    }
    this.k(1); this.call('clearkey');
    const bp2 = this.r8(0x3bb9);
    this.k(6);
    this.out = { ax: (ah << 8) | this.r8(0x3bb8), bx: this.r8(0x3bba), cx: bp & 0xffff, bp: bp2, f: [0, bp2 === 0 ? 1 : 0, 0, 0], ...(dx !== undefined ? { dx } : {}) };
  }
  private leafCall(addr: number, name: string, regs: { ax?: number; dx?: number }) {
    if (this.io.leaf) this.io.leaf(addr, name, regs); else this.call(name);
  }
  private ptextAt(col: number, row: number, str: number) { this.w8(0x3bdc, col); this.w8(0x3bdd, row); this.wr16(0x3bd4, str); }
  /** `pdatal` 0xB6CE: the battle screen's fixed labels (seven strings from DS:0x362B, rows 0, 1, 7..10, 12) and the dash line of row 15 (`puttoscr`) */
  pdatal() {
    this.ptextAt(0, 0, 0x362b); this.k(5); this.ptext();
    this.w8(0x3bdd, this.r8(0x3bdd) + 1); this.ptextAt(0, this.r8(0x3bdd), 0x3632); this.k(5); this.ptext();
    this.ptextAt(0, 7, 0x363b); this.k(6); this.ptext();
    for (const str of [0x3643, 0x364d, 0x3658]) { this.w8(0x3bdd, this.r8(0x3bdd) + 1); this.w8(0x3bdc, 0); this.wr16(0x3bd4, str); this.k(5); this.ptext(); }
    this.w8(0x3bdd, this.r8(0x3bdd) + 2); this.w8(0x3bdc, 0); this.wr16(0x3bd4, 0x3662); this.k(6); this.ptext();
    const ah = (this.out.ax ?? 0) & 0xff00;
    this.k(2);
    for (let bl = 0; bl < 0x28; bl++) { this.k(3); this.puttoscr(0x2d, bl, 0xf); this.k(3); }
    this.k(1);
    // AH: `ptext`'s (puttoscr saves AX); BP saved by every callee
    this.out = { ...this.keep(), ax: ah | 0x2d, bx: 0x28, cx: 0x27, dx: 0xf, si: this.out.si, di: this.out.di, f: [0, 1, 0, 0] };
  }
  /** `pround` 0xB776: the round number DS:0x3BDB at row 1, column 7 (`pdec`), its first two digits kept at DS:0x33BA (swapped when two) */
  pround() {
    this.w8(0x3bdd, 1); this.w8(0x3bdc, 7); this.w8(0x3c14, this.r8(0x3bdb));
    this.k(7); this.pdec();
    let ax = this.r16(0x1eba);
    const ah = ax >> 8;
    this.k(5);
    if (ah !== 0) { ax = ((ax & 0xff) << 8) | ah; this.k(1); }
    this.wr16(0x33ba, ax);
    this.k(2);
    this.out = { ...this.out, ax, bx: 7, si: 0x1eba, di: 0x33ba, f: [0, ah === 0 ? 1 : 0, ah >> 7, 0] };
  }
  /** `pnums` 0xB79F: the party's slot numbers at rows 3..5 (two a row, columns 2 / 6), each after '+' when its rank flag DS:0x3C08 + i is set */
  pnums() {
    this.w8(0x3bdc, 2); this.w8(0x3bdd, 3);
    this.k(4);
    const n = this.r8(0x3bc0);
    let bx = 3;
    for (let i = 0; i < 6; i++) {
      if (i > 0) {
        if (i & 1) { bx = 6; this.w8(0x3bdc, 6); this.k(2); }
        else { this.w8(0x3bdd, this.r8(0x3bdd) + 1); bx = 2; this.w8(0x3bdc, 2); this.k(3); }
      }
      const f = this.r8(0x3c08 + i);
      this.k(3);
      if (f !== 0) { this.k(2); this.cout(0x2b); this.k(1); } else { this.k(2); this.cout(0x20); }
      this.k(2); this.cout(0x31 + i);
      if (i === 5) break;
      this.k(3);
      if (n === i + 1) {
        this.k(1);
        this.out = { ...this.out, ax: ((this.out.ax ?? 0) & 0xff00) | n, bx, f: [0, 1, 0, 0] };
        return;
      }
    }
    this.k(1);
    this.out = { ...this.out, bx };
  }
  /** 0xB892 (`pinit`): row 13 cleared (DS:0x38BE), then the initiative line: DS:0x3BE0 = 0 one string, else one of two followed by the number DS:0x3BE1 */
  pinit() {
    this.w8(0x3bdd, 0xd); this.w8(0x3bdc, 0);
    this.k(5); this.blankLine();
    this.w8(0x3bdc, 0);
    const al = this.r8(0x3be0);
    this.k(5);
    if (al === 0) { this.wr16(0x3bd4, 0x367d); this.k(3); this.ptext(); this.k(1); this.out = { ...this.out, bx: 0 }; return; }
    this.k(2);
    this.wr16(0x3bd4, al === 1 ? 0x3675 : 0x366b); this.k(3); this.ptext();
    this.w8(0x3c14, this.r8(0x3be1)); this.k(3); this.pdec(); this.k(1);
    this.out = { ...this.out, bx: 0 };
  }
  /** 0xBAF5: the blank string DS:0x38BE through `ptext` */
  private blankLine() { this.wr16(0x3bd4, 0x38be); this.k(2); this.ptext(); this.k(1); }
  /** 0xBAEB: three blank lines */
  private blank3() { for (let i = 0; i < 3; i++) { this.k(1); this.blankLine(); } this.k(1); }
  /** `pmonname` 0xBA6B: monster BP's name (the record DS:[0x3C58 + 2 BP], 15 bytes copied to DS:0x38C9, cut at the first double blank) through `ptext` */
  pmonname(bp: number) {
    this.k(1); this.call('clearkey');
    this.wr16(0x38ba, 0x3c58);
    bp = (bp + 1) & 0xff;
    this.k(4);
    for (;;) { bp = (bp - 1) & 0xff; this.k(3); if (bp === 0) break; this.wr16(0x38ba, this.r16(0x38ba) + 2); this.k(3); }
    this.k(1);
    const src = this.r16(this.r16(0x38ba));
    for (bp = 0; bp < 0xf;) { this.w8(bp + 0x38c9, this.r8(w16(bp + src))); bp++; this.k(9); }
    bp = 0;
    this.k(1);
    let cx = 0;
    for (;;) {
      this.k(3);
      if (this.r8(bp + 0x38c9) !== 0x20) {
        bp++; cx = bp; this.k(5);
        if (bp < 0xf) continue;
        this.k(1); break;
      }
      bp++; cx = bp; this.k(5);
      if (bp !== 0xf) { this.k(3); if (this.r8(bp + 0x38c9) !== 0x20) continue; }
      bp = (bp - 1) & 0xff; this.w8(bp + 0x38c9, 0); this.k(4);
      break;
    }
    this.out = { ...this.out, si: src, di: this.r16(0x38ba), cx, bp };
    this.wr16(0x3bd4, 0x38c9); this.k(2); this.ptext(); this.k(1);
    this.out = { ...this.out, cx, bp };
  }
  /** 0xC256 `setmony2` (the monster pointer DS:0x3C58 + 2 BL to DS:0x3CB4) and `setmony` 0xC263 (its index BP among the 15 records from DS:0x2E80) */
  private setmony2(bx: number): { ax: number; bp: number; cx: number; dx: number } {
    const ax = this.r16(((bx & 0xff) << 1) + 0x3c58);
    this.wr16(0x3cb4, ax);
    this.k(6 + 4);
    let bp = 0, dx = 0x2e80, cx = 0xf;
    for (;;) { this.k(2); if (ax === dx) break; bp++; dx = w16(dx + 0x20); cx--; this.k(3); if (cx === 0) break; }
    this.wr16(0x38b2, bp);
    this.k(3);
    return { ax, bp, cx, dx };
  }
  /** 0xBA54: dots up to column 30 (`cout`) */
  private dots(fill = 0x2e, ret = true) {
    for (;;) {
      const bp = this.r8(0x3bdc);
      this.out.cx = bp; this.out.bp = bp;
      this.k(6);
      if (bp >= 0x1e) break;
      this.k(1); this.cout(fill); this.k(1);
    }
    this.out = { ...this.keep(), ax: ((this.out.ax ?? 0) & 0xff00) | fill };
    if (ret) this.k(1);
  }
  /** 0xB9E2: monster BX's condition (DS:0x3879 + its index: a word of the table DS:0x37B4 by its highest bit, 0xFF the last) after dots, or its hit
   *  points against the record (DS:0x3888, record byte 0x11): unhurt = blanks and a blank line, hurt = dots and the string DS:0x37A9 */
  private moncon(bx: number) {
    this.k(1);
    const sm = this.setmony2(bx);
    let bp = sm.bp;
    this.out = { ...this.keep(), ax: sm.ax, bp: sm.bp, cx: sm.cx, dx: sm.dx };
    const al = this.r8(bp + 0x3879);
    this.k(3);
    if (al !== 0) {
      this.w8(0x3bb8, al); this.k(2); this.dots();
      let a = this.r8(0x3bb8), b: number;
      this.k(3);
      if (a === 0xff) { b = 8; this.k(2); }
      else {
        b = 0; this.k(2);
        for (;;) { const c = a & 0x80; a = (a << 1) & 0xff; this.k(2); if (c) break; b++; this.k(3); if (b >= 7) break; this.k(1); }
      }
      this.wr16(0x3bd4, this.r16((b << 1) + 0x37b4)); this.k(4); this.ptext(); this.k(1);
      this.out = { ...this.out, bx: b << 1 };
      return;
    }
    const hp = this.r8(bp + 0x3888);
    const di = this.r16(0x3cb4);
    this.k(5);
    this.out = { ...this.out, di };
    if (hp !== this.r8(w16(0x11 + di))) { this.k(1); this.dots(); this.wr16(0x3bd4, 0x37a9); this.k(2); this.ptext(); this.k(1); this.out = { ...this.out, bx }; return; }
    this.dots(0x20, false);
    this.k(1); this.blankLine(); this.k(1);
    this.out = { ...this.out, bx };
    bp = 0;
  }
  /** `pmonst` 0xB958: the monster list (rows 0..14 at column 11: '+' for the ones in melee range DS:0x3C11, the letter, the name, the condition), blank
   *  rows to row 15 */
  pmonst() {
    this.w8(0x3bdc, 0xb); this.w8(0x3bdd, 0);
    const n = this.r8(0x3c1d);
    this.k(7);
    let bx = 0, cx: number | undefined, bp = n;
    if (n === 0) { this.w8(0x3bdc, this.r8(0x3bdc) - 1); this.k(2); this.blank3(); this.k(1); }
    else {
      for (let bl = 0; ;) {
        this.k(2);
        if (bl < this.r8(0x3c11)) { this.k(2); this.k(1); this.cout(0x2b); } else { this.k(1); this.k(1); this.cout(0x20); }
        this.k(6); this.cout(0x41 + bl);
        this.k(2); this.cout(0x29);
        this.w8(0x3bdc, this.r8(0x3bdc) + 1); this.w8(0x3bba, bl);
        this.k(3); this.pmonname(bl);
        this.k(3); this.moncon(this.r8(0x3bba));
        bl = this.r8(0x3bba);
        bp = 0xb; cx = 0xb; this.w8(0x3bdc, 0xb);
        bl++; this.w8(0x3bdd, bl);
        this.k(9);
        bx = bl;
        if (!(bl < this.r8(0x3c1d))) break;
      }
    }
    for (;;) {
      this.k(3);
      if (this.r8(0x3bdd) === 0xf) break;
      bp = 0xa; cx = 0xa; this.w8(0x3bdc, 0xa);
      this.k(4); this.blank3(); this.k(1);
    }
    this.k(1);
    this.out = { ...this.out, ax: ((this.out.ax ?? 0) & 0xff00) | 0xf, bx, bp, f: [0, 1, 0, 0], ...(cx !== undefined ? { cx } : {}) };
  }
  /** 0xBFAC: rows 16..18 blanked (`puttoscr` of a blank at every column) */
  private blankParty() {
    this.k(2);
    for (let bl = 0; bl < 0x28; bl++) { for (const dl of [0x12, 0x10, 0x11]) { this.k(3); this.puttoscr(0x20, bl, dl); } this.k(3); }
    this.k(1);
    // AL the blank (AH as it was), BX past the last column, CX / DX the last `puttoscr`'s column and row; flags of `cmp bl, 40`
    const o = this.keep();
    if (o.ax !== undefined) o.ax = (o.ax & 0xff00) | 0x20; else o.al = 0x20;
    this.out = { ...o, bx: 0x28, cx: 0x27, dx: 0x11, f: [0, 1, 0, 0] };
  }
  /** `pcharn` 0xBB02: rows 16..18 blanked, the members' numbers and names (two a row, columns 1 / 22), then `pcharco` */
  pcharn() {
    this.k(1); this.blankParty();
    const n = this.r8(0x3bc0);
    const pos: [number, number, number][] = [[1, 0x10, 7], [0x16, 0x10, 4], [1, 0x11, 6], [0x16, 0x11, 4], [1, 0x12, 4], [0x16, 0x12, 4]];
    for (let i = 0; i < 6; i++) {
      const [col, row] = pos[i];
      if (i === 0) { this.w8(0x3bdd, 0x10); this.w8(0x3bdc, 0); this.w8(0x3bdc, 1); this.k(7); }
      else if (i === 2) { this.w8(0x3bdd, 0x11); this.w8(0x3bdc, 1); this.k(6); }
      else if (i === 4) { this.w8(0x3bdc, 1); this.k(4); }
      else { this.w8(0x3bdc, col); this.k(4); }
      this.cout(0x31 + i);
      this.k(2); this.cout(0x29);
      this.w8(0x3bdc, this.r8(0x3bdc) + 1); this.wr16(0x3bd4, this.r16(0x3ca8 + 2 * i));
      this.k(4); this.ptext();
      void row;
      if (i === 5) break;
      if (i === 3) { this.w8(0x3bdd, 0x12); this.k(5); } else this.k(3);
      if (n === i + 1) { if (i < 2) this.k(1); break; }
    }
    this.k(1); this.pcharco(); this.k(1);
  }
  /** `pcharco` 0xBD9A: rows 16..18, a '*' before each member whose byte 0x3F is set (else a blank), two a row (columns 0 / 21) */
  pcharco() {
    this.w8(0x3bdc, 0); this.w8(0x3bdd, 0x10); this.wr16(0x38bc, 0x3ca8);
    this.k(7);
    let bl = 0, cx: number | undefined;
    const n = this.r8(0x3bc0);
    for (;;) {
      const si = this.r16(this.r16(0x38bc));
      this.out = { ...this.out, si, di: this.r16(0x38bc) };
      const al = this.r8(w16(0x3f + si));
      this.k(6);
      if (al !== 0) { this.k(2); this.cout(0x2a); this.k(1); } else { this.k(2); this.cout(0x20); }
      bl = (bl + 1) & 0xff;
      this.k(3);
      if (bl === n) break;
      this.wr16(0x38bc, this.r16(0x38bc) + 2);
      this.k(6);
      if (bl & 1) { cx = 0x15; this.w8(0x3bdc, 0x15); this.k(4); }
      else { cx = 0; this.w8(0x3bdc, 0); this.w8(0x3bdd, this.r8(0x3bdd) + 1); this.k(5); }
    }
    this.k(1);
    this.out = { ...this.out, bx: bl, bp: 0x3f, f: [0, 1, 0, 0], ...(cx !== undefined ? { cx } : {}) };
  }

  // ---------------------------------------------------------------- view

  /** `setgraph` 0x43FD: EGA -> `to_ega`; other adapters copy the back buffer line by line and call `colorset` */
  setgraph() {
    this.k(2);
    if (this.adapter() === 3) { this.k(1); this.toEga(); this.k(1); return; }
    const scr = this.sg(this.r16(0x9a)), back = this.sg(this.r16(0x9c));
    const words = this.r16(0xaa);
    this.k(5);
    for (let bx = 0; bx !== 0x190; bx += 2) {
      let si = this.r16(bx + 0x50a6), di = this.r16(bx + 0x4f16);
      for (let i = 0; i < 2 * words; i++) { scr.w8(di, back.r8(si)); si = w16(si + 1); di = w16(di + 1); }
      this.k(11);
    }
    this.k(2); this.colorset(); this.k(1);
  }
  /** `to_ega` 0x98A: back-buffer lines 0..129 plane by plane (map mask from CS:0x986), then lines 130..199 of plane 0 into all four planes */
  toEga() {
    const back = this.sg(this.r16(0x9c)), vram = this.sg(0xa000);
    this.io.out(0x3c4, 2);
    let si = 0, di = 0;
    this.k(13);
    for (let line = 0; line < 0x82; line++) {
      const s0 = si;
      this.k(3);
      for (let bx = 0; bx < 4; bx++) {
        this.io.out(0x3c5, this.cr8(bx + 0x986));
        let s = w16(s0 + bx * 0x1f40), d = di;
        for (let i = 0; i < 0x28; i++) { vram.w8(d, back.r8(s)); s = w16(s + 1); d = w16(d + 1); }
        this.k(12);
      }
      si = w16(s0 + 0x28); di = w16(di + 0x28);
      this.k(5);
    }
    this.io.out(0x3c5, 0xf);
    for (let i = 0; i < 0x578 * 2; i++) { vram.w8(di, back.r8(si)); si = w16(si + 1); di = w16(di + 1); }
    this.k(7);
    // AX 0xA000 with AL = the last map mask, BX 4, CX 0, DX the sequencer data port; flags of the last `add di, 40` (0x1428 -> 0x1450)
    this.out = { ...this.keep(), ax: 0xa00f, bx: 4, cx: 0, dx: 0x3c5, si, di, f: [0, 0, 0, 0] };
  }
  /** `scrn` 0x120D: the view's 128 lines x 30 bytes of the back buffer cleared (four planes on EGA) */
  scrn() {
    const g = this.sg(this.r16(0x9c));
    let ax = 0x1e, dx = 0x50, bp = 1;
    const a = this.adapter();
    this.k(10);
    if (a === 2) { ax <<= 1; dx <<= 1; this.k(4); } else if (a > 2) { ax >>= 1; dx >>= 1; bp = 4; this.k(4); }
    let si = 0;
    for (let bx = 0; bx < 0x80; bx++) {
      this.k(2);
      for (let p = 0; p < bp; p++) {
        let di = w16(si + p * 0x1f40);
        for (let i = 0; i < ax; i++) { this.sw16(g, di, 0); di = w16(di + 2); }
        this.k(2 + 3 * ax + 4);
      }
      si = w16(si + dx);
      this.k(5);
    }
    this.k(2);
    // AX / DX / BP the row sizes and plane count, BX 0x80, CX 0, SI past the last row, DI past its last plane; flags of `cmp bx, 0x80`
    this.out = { ax, bx: 0x80, cx: 0, dx, si, di: w16(si - dx + bp * 0x1f40), bp, f: [0, 1, 0, 0] };
  }
  /** `getod` 0xD5B: the overlay data byte BX */
  /** `getod` 0xD5B: byte BX of the screen's data (DS:[0x132] + BX) in AL; SI saved; flags of `add si, bx` */
  getod(bx: number): number {
    this.k(6);
    const base = this.r16(0x132), sum = base + (bx & 0xffff), r = sum & 0xffff;
    const al = this.r8(r);
    const of = (~(base ^ bx) & (base ^ r) & 0x8000) ? 1 : 0;
    this.out = { ...this.keep(), al, f: [sum > 0xffff ? 1 : 0, r === 0 ? 1 : 0, r >> 15, of] };
    if (this.out.ax !== undefined) { this.out.ax = (this.out.ax & 0xff00) | al; delete this.out.al; }
    return al;
  }
  /** `plot` 0xDA7 (EGA path 0xE99): the shape `DS:0x3C50` selects (buffer 0 / 1 / 2 by its 0x55 / 0xAA bits) copied into the back buffer: 4 planes, CS:0xDA1
   *  bytes a line, (DS:0x3C45 << 4) lines, from DS:0x3C48 + yoff to toy + (8 - DS:0x3C45) * 8 * DS:0x3C0, source stride DS:0x3D1 */
  plot() {
    let bx = 0;
    const al = this.r8(0x3c50);
    this.k(6);
    if ((al & 0x55) !== al) { bx = 2; this.k(5); if ((al & 0xaa) === al) this.k(1); else { bx = 4; this.k(1); } }
    this.k(2);
    this.ega('plot');
    this.k(1);
    this.wr16(0x3ba, this.r16(bx + 0x9e));
    const a8 = b8(b8(8 - this.r8(0x3c45)) << 3);
    const prod = (a8 & 0x80 ? a8 | 0xff00 : a8) * this.r16(0x3c0), ax = w16(prod & 0xffff), dh = (prod >>> 24) & 0xff;
    let di = w16(this.r16(0x3cd) + ax);
    let si = w16(this.r16(0x3c48) + this.r16(0x3cf));
    let dl = b8(this.r8(0x3c45) << 4);
    const back = this.sg(this.r16(0x9c));
    let cf = 0;
    this.k(18);
    do {
      const shp = this.sg(this.r16(0x3ba));
      this.cw16(0xda3, si); this.cw16(0xda5, di);
      for (let p = 0; p < 4; p++) {
        const n = this.cr16(0xda1);
        let s = w16(si + p * 0x15e0), d = w16(di + p * 0x1f40);
        for (let i = 0; i < n; i++) { back.w8(d, shp.r8(s)); s = w16(s + 1); d = w16(d + 1); }
      }
      di = w16(this.cr16(0xda5) + 0x28);
      const sum = this.cr16(0xda3) + this.r16(0x3d1);
      si = w16(sum); cf = sum > 0xffff ? 1 : 0;
      dl = b8(dl - 1);
      this.k(32);
    } while (dl !== 0);
    this.k(2);
    // `mul` left DX's high byte, the loop DL = 0; flags: CF of `add si, [0x3D1]`, the rest of `dec dl`
    this.out = { ...this.keep(), ax, bx, cx: 0, dx: dh << 8, si, di, f: [cf, 1, 0, 0] };
  }
  /** one wall piece of `draw`: the plot parameters from the tables at `t` (indices: CS:0xDA1 width, 0x3D1 stride, 0x3CD toy, 0x3C45 depth, 0x3CF yoff) */
  private piece(bx: number, t: [number, number, number, number, number]) {
    this.cw8(0xda1, this.r8(bx + t[0])); this.w8(0x3d1, this.r8(bx + t[1])); this.w8(0x3cd, this.r8(bx + t[2]));
    this.w8(0x3c45, this.r8(bx + t[3])); this.w8(0x3cf, this.r8(bx + t[4]));
  }
  /** `draw` 0xF45 up to `stclr` 0x11D3 (lit view or the dark branch 0x11F8: its `ph1` text, then `setgraph`). Returns the registers at `stclr`;
   *  BP is draw's entry BP only if no cell was computed (never: the cell is always computed) */
  draw(bp0 = 0, o: { stopDark?: boolean } = {}): Regs | 'dark' {
    this.k(1); this.scrn();
    let bp = bp0;
    for (let i = 7; i >= 0; i--) this.w8(i + 0x42d, 0);
    this.k(2 + 3 * 8);
    bp = 0xffff;
    const y = this.r8(0x3c39), x = this.r8(0x3c38);
    const cell = b8(b8(y << 4) + x + ((y >> 4) & 1));
    this.w8(0x3c3a, cell); this.w8(0x3c3b, cell);
    bp = cell;
    this.w8(0x3c3c, this.r8(cell + 0x3cfa));
    const layer = this.r8(cell + 0x3dfa);
    this.w8(0x3c10, layer);
    this.k(15);
    let dark = false;
    if (layer & 0x20) {
      this.k(3);
      if (this.r8(0x3c9c) === 0) { this.k(1); dark = true; } else { this.w8(0x3c9c, this.r8(0x3c9c) - 1); this.k(1); }
    }
    if (!dark) {
      this.k(6);
      const od = this.getod(0x2e);
      if (od & 1) { this.k(3); if (this.r8(0x3c9c) === 0) { this.k(1); dark = true; } }
    }
    if (dark && o.stopDark) return 'dark';
    if (dark) {
      this.wr16(0x3bd4, 0x3c2); this.w8(0x3bc4, 9); this.w8(0x3bc3, 7);
      this.k(5); this.ph1();
      this.k(1);
    } else {
      this.w8(0x42b, 0); this.w8(0x42c, 0);
      this.k(3);
      for (;;) {
        bp = this.r8(0x3c3b);
        const w = this.r8(bp + 0x3cfa);
        this.w8(0x3c51, w);
        this.w8(0x3c50, w & this.r8(0x3c3e));
        this.k(8);
        if (this.r8(0x3c50) !== 0) {
          // the wall ahead
          this.wr16(0x3c48, this.r16(this.r8(0x42c) + 0x413));
          const bx = this.r8(0x42b);
          this.piece(bx, [0x3db, 0x3ff, 0x3eb, 0x3d3, 0x407]);
          this.w8(bx + 0x42e, this.r8(bx + 0x42e) + 1);
          this.k(18); this.plot(); this.k(1);
        } else {
          // the left side: the square to the left (DS:0x3C42) and its facing wall
          bp = b8(this.r8(0x3c3b) + this.r8(0x3c42));
          this.w8(0x3c50, this.r8(bp + 0x3cfa) & this.r8(0x3c3d));
          this.k(9);
          if (this.r8(0x3c50) !== 0) {
            this.wr16(0x3c48, this.r16(this.r8(0x42c) + 0x423));
            const bx = this.r8(0x42b);
            this.w8(bx + 0x42e, this.r8(bx + 0x42e) + 1);
            const prev = this.r8(bx + 0x42d);
            this.k(10);
            if (prev !== 0) { this.piece(bx, [0x3e3, 0x403, 0x3eb, 0x3d7, 0x40f]); this.k(11); this.plot(); this.k(1); }
            else { this.piece(bx, [0x3df, 0x403, 0x3ef, 0x3d7, 0x40b]); this.k(11); this.plot(); }
          }
        }
        this.w8(0x3c50, this.r8(0x3c51) & this.r8(0x3c3f));
        this.k(4);
        if (this.r8(0x3c50) !== 0) {
          this.wr16(0x3c48, this.r16(this.r8(0x42c) + 0x41b));
          const bx = this.r8(0x42b);
          this.piece(bx, [0x3db, 0x3ff, 0x3f3, 0x3d3, 0x407]);
          this.w8(bx + 0x433, this.r8(bx + 0x433) + 1);
          this.k(18); this.plot(); this.k(1);
        } else {
          bp = b8(this.r8(0x3c3b) + this.r8(0x3c43));
          this.w8(0x3c50, this.r8(bp + 0x3cfa) & this.r8(0x3c3d));
          this.k(9);
          if (this.r8(0x3c50) !== 0) {
            this.wr16(0x3c48, this.r16(this.r8(0x42c) + 0x423));
            const bx = this.r8(0x42b);
            this.w8(bx + 0x433, this.r8(bx + 0x433) + 1);
            const prev = this.r8(bx + 0x432);
            this.k(10);
            if (prev !== 0) { this.piece(bx, [0x3e3, 0x403, 0x3f7, 0x3d7, 0x407]); this.k(11); this.plot(); this.k(1); }
            else { this.piece(bx, [0x3df, 0x403, 0x3f7, 0x3d7, 0x407]); this.k(11); this.plot(); }
          }
        }
        this.w8(0x3c50, this.r8(0x3c51) & this.r8(0x3c3d));
        this.k(4);
        if (this.r8(0x3c50) !== 0) {
          // the wall in front of this square ends the view
          this.wr16(0x3c48, this.r16(this.r8(0x42c) + 0x423));
          const bx = this.r8(0x42b);
          this.piece(bx, [0x3e7, 0x403, 0x3fb, 0x3d7, 0x407]);
          this.k(17); this.plot(); this.k(1);
          break;
        }
        this.w8(0x42b, this.r8(0x42b) + 1);
        this.w8(0x3c3b, this.r8(0x3c3b) + this.r8(0x3c41));
        const r = b8(this.r8(0x42c) + 2);
        this.w8(0x42c, r);
        this.k(11);
        if (!(b8(r - 8) & 0x80)) break;
        this.k(1);
      }
    }
    this.k(1); this.setgraph();
    const regs = { ax: 0xa00f, bx: 4, cx: 0, dx: 0x3c5, si: 0x1f40, di: 0x1f40, bp };
    // flags of to_ega's last `add di, 40` (0x1428 -> 0x1450)
    this.out = { ...regs, f: [0, 0, 0, 0] };
    return regs;
  }

  // ---------------------------------------------------------------- pictures

  /** `loadtype` 0x4639: the screen's three wall sets (overlay bytes 2/3, 4/5, 6/7 with byte 1) through `getshape` into shape buffers 1..3 */
  loadtype() {
    for (let set = 1; set <= 3; set++) {
      this.w8(0x3be8, this.getod(2 * set)); this.w8(0x3be9, this.getod(2 * set + 1)); this.w8(0x3bea, this.getod(1));
      this.wr16(0x438, set);
      this.k(11);
      this.getshape();
    }
    this.k(1);
  }
  /** `getshape` 0x128C (EGA): the wall set's picture number from the set tables, `readpix_` (the file layer), `uncomp` of the twelve pieces into the back
   *  buffer, then the plane split through the colour table into shape buffer DS:0x438 - 1 (masked with 0xAA for a dimmed set) */
  getshape() {
    const pix = this.io.pix;
    if (!(pix?.wallpix && pix?.monpix)) { this.call('getshape'); return; }
    let bp = w16((this.r16(0x3bea) & 0xff) - 1);
    let ax = this.r8(bp + 0x441);
    bp = w16(bp << 1);
    const si = this.r16(bp + 0x43b);
    const dx = this.r16(0x3be8);
    this.k(9);
    for (let bx = 0, guard = 0; dx !== this.r16(bx + si); bx = w16(bx + 2), guard++) {
      if (guard > 0x8000) throw new ScrUnsupported('getshape: wall set not in its table');
      ax = w16(ax + 1); this.k(5);
    }
    this.k(2);
    this.w8(0x43a, 0xff);
    this.k(3);
    if (s16(ax) >= 0x13) { const eq = ax === 0x13; ax = 1; this.k(2); if (!eq) { this.w8(0x43a, 0xaa); this.k(1); } }
    ax = w16(ax - 1);
    this.wr16(0x90b8, ax);
    this.k(4);
    this.ega('getshape');
    const colours = this.r16(2 * ax + 0xcae);
    const di = this.r16(0x46c);
    this.k(1 + 4 + 2);
    this.colourTable(colours, di);
    // readwall_ 0x213 -> readpix_ 0x231 (argument 0x49)
    this.k(1 + 9);
    this.call('readpix', [0x49, this.r16(0x90b8)]);
    if (this.io.readpix) this.io.readpix(0x49); else readPixMem(this.m, pix.wallpix);
    this.k(2 + 1);
    const back = this.sg(this.r16(0x9c));
    let a = this.r16(0xcd2);
    this.wr16(0xd04, a);
    a = w16(a * this.r16(0xcea));
    this.wr16(0xd09, a); this.wr16(0xd02, a);
    this.k(9);
    this.uncomp(back, 0);
    this.k(2);
    let lastProd = 0, lastEnd = 0;
    for (let bx = 2, n = 0; n < 11; n++, bx += 2) {
      const d = this.r16(0xd02);
      const wd = this.r16(bx + 0xcd2);
      this.wr16(0xd04, wd);
      const prod = wd * this.r16(bx + 0xcea), e = w16(prod);
      lastProd = prod;
      this.wr16(0xd09, e); this.wr16(0xd02, this.r16(0xd02) + e);
      this.k(8); lastEnd = w16(this.r16(0xd04) + d); this.nextwall(back, d); this.k(3);
    }
    const shp = this.sg(this.r16(2 * (this.r16(0x438) - 1) + 0x9e));
    this.k(8);
    let s = 0, lastP = 0;
    for (let bx = 0; bx < 0x15e0; bx++) {
      let p = back.r8(s) ;
      shp.w8(bx, this.r8(p + 0x472)); shp.w8(bx + 0x15e0, this.r8(p + 0x472 + 0x200)); shp.w8(bx + 0x2bc0, this.r8(p + 0x472 + 0x400)); shp.w8(bx + 0x41a0, this.r8(p + 0x472 + 0x600));
      s = w16(s + 1); p = back.r8(s);
      shp.w8(bx, shp.r8(bx) | this.r8(p + 0x472 + 0x100)); shp.w8(bx + 0x15e0, shp.r8(bx + 0x15e0) | this.r8(p + 0x472 + 0x300));
      shp.w8(bx + 0x2bc0, shp.r8(bx + 0x2bc0) | this.r8(p + 0x472 + 0x500)); shp.w8(bx + 0x41a0, shp.r8(bx + 0x41a0) | this.r8(p + 0x472 + 0x700));
      s = w16(s + 1);
      lastP = p;
    }
    this.k(30 * 0x15e0 + 2);
    // outgoing registers: AH from the last `nextwall` (its column end), AL the last table byte, DX its high word, BX / SI the counts, DI the table,
    // BP the last source byte, CX 0; flags of the last `inc bx`
    this.out = { ax: (lastEnd & 0xff00) | this.r8(lastP + 0x472 + 0x700), bx: 0x15e0, cx: 0, dx: (lastProd >>> 16) & 0xffff, si: 0x2bc0, di: 0x472, bp: lastP, f: [0, 0, 0, 0] };
  }
  /** `loadcas` 0xDC16 (BX = 6), `treaspix` 0xDC19 (BX + 0x41), `monstpix` 0xDC1C (BX = the picture): a MONPIX.DTA picture onto the screen. The picture's two
   *  colours (DS:0x90E1 + 2 BX) through `buildega` (0xDF38, EGA), `readmon_` 0x222 -> `readpix_` (the file layer), `uncomp` into DS:0x86F8 (26 bytes a line,
   *  96 lines), `grmovsw` (`ega_movsw` 0x892) of each line through the word table CS:0x68D into DS:0x5238, then `to_ega_s` 0x9D9 into A000 at (8, 16) */
  loadcas() { if (!this.pics()) { this.call('loadcas'); return; } this.k(1); this.treaspix(6); }
  treaspix(bx: number) { if (!this.pics()) { this.call('treaspix', [bx]); return; } this.k(1); this.monstpix(w16(bx + 0x41)); }
  /** without both picture files the three are leaves that return at once (the engine's stub set) */
  private pics() { const pix = this.io.pix; return !!(pix?.wallpix && pix?.monpix); }
  monstpix(bx: number) {
    const pix = this.io.pix;
    if (!this.pics()) { this.call('monstpix', [bx]); return; }
    this.wr16(0x90b8, bx);
    this.k(2);
    // 0xDF38
    this.k(2);
    if (this.adapter() >= 2) {
      const b = w16(bx << 1);
      const c1 = this.r8(w16(b + 0x90e1)), c2 = this.r8(w16(b + 1 + 0x90e1));
      this.wr16(0xe4, c1 * 0x101); this.wr16(0xe6, c2 * 0x101);
      this.k(9); this.buildega();
    }
    this.k(1);
    // readmon_ 0x222 -> readpix_ 0x231 (argument 0x55)
    this.k(1 + 9);
    this.call('readpix', [0x55, this.r16(0x90b8)]);
    if (this.io.readpix) this.io.readpix(0x55); else readPixMem(this.m, pix!.monpix!);
    this.wr16(0xd04, 0x1a); this.wr16(0xd09, 0x9c0);
    this.k(5);
    const ds = this.sg(DSEG);
    this.uncomp(ds, 0x86f8);
    const dx = this.r16(0xa6);
    this.k(4);
    this.ega('monstpix');
    if (dx !== 0x892) throw new ScrUnsupported(`monstpix: grmovsw ${dx.toString(16)}`);
    let si = 0x86f8, di = 0x5238;
    this.k(3);
    for (let row = 0; row < 0x60; row++) {
      // ega_movsw: AX = 0 added twice, CX = 13 doubled; each byte through the word table
      this.k(2 + 3);
      for (let i = 0; i < 0x1a; i++) { this.sw16(ds, di, this.cr16(0x68d + 2 * this.r8(si))); si = w16(si + 1); di = w16(di + 2); this.k(8); }
      this.k(1 + 2);
    }
    this.k(6);
    this.toEgaS(0x5238, 0x60, 0x288, 0xd);
    this.k(1);
  }
  /** `to_ega_s` 0x9D9: CX lines of BX bytes a plane from DS:SI (two 4-bit pixels a byte, plane bits dealt by shifts) into A000 at DI, map mask 1 / 2 / 4 / 8 */
  private toEgaS(si: number, cx: number, di: number, bx: number, src: ScrSeg = this.sg(DSEG)) {
    const vram = this.sg(0xa000);
    this.io.out(0x3c4, 2);
    this.k(7);
    let q = [0, 0, 0, 0];
    for (let row = 0; row < cx; row++) {
      let d = di;
      this.k(4);
      for (let b = 0; b < bx; b++) {
        this.k(2);
        for (let w = 0; w < 2; w++) {
          const lo = src.r8(si), hi = src.r8(w16(si + 1)); si = w16(si + 2);
          for (const v of [lo, hi]) for (let i = 0; i < 8; i++) q[i & 3] = ((q[i & 3] << 1) | ((v >> (7 - i)) & 1)) & 0xff;
          this.k(35);
        }
        [1, 2, 4, 8].forEach((mk, p) => { this.io.out(0x3c5, mk); vram.w8(d, q[p]); });
        d = w16(d + 1);
        this.k(15);
      }
      di = w16(di + 0x28);
      this.k(5);
    }
    this.io.out(0x3c5, 0xf);
    this.k(4);
    const r = di, prev = w16(di - 0x28);
    // AL the last map mask (AH shifted out), BX the line width, CX 0, DX the data port, BP 0; flags of the last `add di, 40`
    this.out = { ax: 0x0f, bx, cx: 0, dx: 0x3c5, si, di: r, bp: 0, f: [prev + 0x28 > 0xffff ? 1 : 0, r === 0 ? 1 : 0, r >> 15, ((prev ^ r) & (0x28 ^ r) & 0x8000) ? 1 : 0] };
    q = [];
  }
  /** 0x1423 (EGA): the 2-bit-pair colour table at DI (8 pages of 256: the nibble planes of each source byte) from the two colours in AX */
  private colourTable(ax: number, di: number) {
    this.wr16(0xc74, (ax & 0xff) * 0x101); this.wr16(0xc76, ((ax >> 8) & 0xff) * 0x101);
    this.k(8);
    for (let bx = 0; bx < 8; bx += 2) this.wr16(bx + 0xc82, 0);
    this.k(12);
    for (;;) {
      let dx = 0;
      this.k(3);
      for (let bp = 0; bp < 8; bp += 2) { dx |= this.r16(bp + 0xc7a) & this.r16(this.r16(bp + 0xc82) + 0xc72); this.k(6); }
      dx = ((dx & 0xff) << 8) | (dx >> 8);
      this.k(3);
      // 32 shl / rcl: the bits of DL then DH, MSB first, dealt to BL, BH, AL, AH in turn
      const q = [0, 0, 0, 0];
      for (let i = 0; i < 16; i++) { const bit = i < 8 ? (dx >> (7 - i)) & 1 : (dx >> (15 - (i - 8))) & 1; q[i & 3] = ((q[i & 3] << 1) | bit) & 0xff; }
      let [bl, bh, al, ah] = q;
      this.w8(di + 0x100, bl); this.w8(di + 0x300, bh); this.w8(di + 0x500, al); this.w8(di + 0x700, ah);
      const axw = w16(((ah << 8) | al) << 4), bxw = w16(((bh << 8) | bl) << 4);
      al = axw & 0xff; ah = axw >> 8; bl = bxw & 0xff; bh = bxw >> 8;
      this.w8(di, bl); this.w8(di + 0x200, bh); this.w8(di + 0x400, al); this.w8(di + 0x600, ah);
      di = w16(di + 1);
      this.k(47 + 1);
      let bx = 0, done = false;
      for (;;) {
        this.wr16(bx + 0xc82, this.r16(bx + 0xc82) + 2);
        this.k(3);
        if (this.r16(bx + 0xc82) < 8) { this.k(1); break; }
        this.wr16(bx + 0xc82, 0); bx += 2;
        this.k(4);
        if (bx === 8) { done = true; break; }
      }
      if (done) break;
    }
    this.k(1);
  }
  /** `uncomp` 0x14FB: the run-length data at DS:0x5238 from its start */
  private uncomp(g: ScrSeg, di: number) { this.wr16(0xd0b, 0); this.k(2); this.nextwall(g, di); }
  /** `nextwall` 0x1504: one picture of the stream, column-major (`widthh_` DS:0xD04 a line, `eocol` DS:0xD09 the column's end), runs escaped by DS:0xD08 */
  private nextwall(g: ScrSeg, di: number) {
    const si = 0x5238;
    let bp = 0, bx = this.r16(0xd0b);
    const end = w16(this.r16(0xd04) + di);
    this.wr16(0xd0d, end);
    this.k(7);
    for (let guard = 0; ; guard++) {
      if (guard > 0x100000) throw new ScrUnsupported('nextwall: no end');
      let al = this.r8(bx + si);
      let cx = 0;
      bx = w16(bx + 1);
      this.k(5);
      if (al === this.r8(0xd08)) { cx = this.r8(bx + si); bx = w16(bx + 1); al = this.r8(bx + si); bx = w16(bx + 1); this.k(4); }
      cx = w16(cx + 1);
      this.k(1);
      for (;;) {
        g.w8(w16(bp + di), al);
        bp = w16(bp + this.r16(0xd04));
        this.k(4);
        if (!(s16(bp) < s16(this.r16(0xd09)))) {
          bp = 0; di = w16(di + 1);
          this.k(4);
          if (di === this.r16(0xd0d)) { this.wr16(0xd0b, bx); this.k(4); return; }
        }
        cx = w16(cx - 1);
        this.k(1);
        if (cx === 0) { this.k(1); break; }
      }
    }
  }
  // ---------------------------------------------------------------- title (`start_` 0x1982: `gettitle`, `titlescr`, `demo`)

  /** `readscr_` CODE+0x2C3 (the C file layer, code-read): the file `scrfile_` names (DS:0x90BA, its digit at DS:0x90C0) through `readScrMem` */
  private readscr() {
    let name = '';
    for (let a = 0x90ba; a < 0x90ca; a++) { const c = this.r8(a); if (!c) break; name += String.fromCharCode(c); }
    this.call('readscr', [this.r8(0x90c0)]);
    const f = this.io.screen?.(name.toUpperCase());
    if (!f) throw new ScrUnsupported(`readscr: ${name} not available`);
    readScrMem(this.m, f);
  }
  /** `gettitle` 0xDC8C: the two title pictures (SCREEN0, SCREEN1: `readscr_`, 0x280 words cleared, `uncomp` 80 bytes x 200 lines column by column) into the
   *  first shape buffer at 0 and 0x3E80 (each after its cleared 0x500 bytes), then the colour words 0x2222 / 0x4444 through `buildega` */
  gettitle() {
    const shp = this.sg(this.r16(0x9e));
    this.wr16(0x90c9, 0);
    this.k(4);
    do {
      this.k(2);
      this.readscr();
      let di = this.r16(0x90c9);
      this.k(4);
      for (let i = 0; i < 0x280; i++) { this.sw16(shp, di, 0); di = w16(di + 2); }
      this.k(3 * 0x280);
      this.wr16(0xd04, 0x50); this.wr16(0xd09, 0x3e80);
      this.k(4);
      this.uncomp(shp, di);
      this.wr16(0x90c9, this.r16(0x90c9) + 0x3e80);
      this.w8(0x90c0, this.r8(0x90c0) + 1);
      this.k(4);
    } while (((this.r8(0x90c0) << 24) >> 24) < 0x32);
    this.wr16(0xe4, 0x2222); this.wr16(0xe6, 0x4444);
    this.k(4);
    this.buildega();
    this.k(1);
  }
  /**
   * `titlescr` 0xDCE3 (EGA path: the line writers `egamovsw` 0xA73 / `egamovax` 0xAFE): the other title picture (DS:0x90C4 flips 0 / 1: the picture at 0 or
   * 0x3E80 of the shape buffer) drawn over the screen as a closing spiral: each ring a band of 5 lines at the top (left to right), a column down the right,
   * a band of 5 lines at the bottom (right to left, a byte a call), a column up the left; the ring's edges move in by 5 lines / 2 bytes until the column
   * height DS:0x90DB is 0. Between rings 0xDE75 is a CPU-speed pause on the other adapters and returns at once on EGA (`io.ring` is called there).
   */
  titlescr() {
    this.ega('titlescr');
    this.wr16(0x90c5, 0xa73); this.wr16(0x90c7, 0xafe);
    this.wr16(0x90c9, 0);
    this.w8(0x90c4, (this.r8(0x90c4) + 1) & 1);
    this.k(12);
    if (this.r8(0x90c4)) { this.wr16(0x90c9, this.r16(0x90c9) + 0x3e80); this.k(1); }
    const shp = this.sg(this.r16(0x9e)), scr = this.sg(this.r16(0x9a));
    this.wr16(0x90cf, 0); this.wr16(0x90d1, 0x4e); this.wr16(0x90d9, 0x28); this.wr16(0x90db, 0xbe);
    this.wr16(0x90d3, 0); this.wr16(0x90d5, 0); this.wr16(0x90d7, 0x184);
    this.k(10);
    const src = (bx: number, x: number) => w16(w16(w16(bx * this.r16(0x90cb)) + x) + this.r16(0x90c9));
    const opw = (si: number) => { this.wr16(0xde, shp.r8(si) | (shp.r8(w16(si + 1)) << 8)); };
    for (;;) {
      let bx = this.r16(0x90d5);
      this.k(2);
      for (let bp = 4; bp >= 0; bp--) {
        const si = src(bx, this.r16(0x90cf));
        this.k(13);
        this.egamovsw(shp, scr, this.r16(0x90cf), si, this.r16(bx + 0x4f16), this.r16(0x90d9));
        bx = w16(bx + 2);
        this.k(5);
      }
      this.wr16(0xe0, this.r16(0x90d1));
      this.k(4);
      if (this.r16(0x90db)) {
        let si = src(bx, this.r16(0x90d1)), cx = this.r16(0x90db);
        this.k(7);
        do {
          opw(si);
          this.k(7);
          this.egamovax(scr, this.r16(bx + 0x4f16));
          si = w16(si + this.r16(0x90cd)); bx = w16(bx + 2); cx = w16(cx - 1);
          this.k(3);
        } while (cx);
      }
      this.k(1);
      for (let bp = 4; bp >= 0; bp--) {
        this.wr16(0xe0, this.r16(0x90d1));
        const di = this.r16(bx + 0x4f16);
        let si = src(bx, this.r16(0x90d1)), cx = w16(this.r16(0x90d9) << 1);
        this.k(13);
        do {
          opw(si);
          this.k(7);
          this.egamovax(scr, di);
          this.wr16(0xe0, this.r16(0xe0) - 2); si = w16(si - 2); cx = w16(cx - 1);
          this.k(4);
        } while (cx);
        bx = w16(bx + 2);
        this.k(3);
      }
      this.k(2);
      if (!this.r16(0x90db)) { this.k(2); return; }
      bx = this.r16(0x90d7);
      let si = src(bx, this.r16(0x90cf)), cx = this.r16(0x90db);
      this.wr16(0xe0, this.r16(0x90d3));
      this.k(10);
      do {
        opw(si);
        this.k(7);
        this.egamovax(scr, this.r16(bx + 0x4f16));
        si = w16(si - this.r16(0x90cd)); bx = w16(bx - 2); cx = w16(cx - 1);
        this.k(3);
      } while (cx);
      this.wr16(0x90cf, this.r16(0x90cf) + 2); this.wr16(0x90d5, this.r16(0x90d5) + 0xa); this.wr16(0x90d1, this.r16(0x90d1) - 2);
      this.wr16(0x90d3, this.r16(0x90d3) + 2); this.wr16(0x90d7, this.r16(0x90d7) - 0xa); this.wr16(0x90d9, this.r16(0x90d9) - 2);
      this.wr16(0x90db, this.r16(0x90db) - 0xa);
      this.k(7);
      // call 0xDE75: `cmp [0xB7], 3 / je / ret` on EGA
      this.k(1); this.io.ring?.(); this.k(3);
      this.k(1);
    }
  }
  /** the four plane bytes of 8 pixels from two source bytes through the word table CS:0x68D (al's bits then ah's, dealt to planes 0..3 in turn), at A000:DI */
  private egaByte(scr: ScrSeg, di: number, b0: number, b1: number) {
    const q = [0, 0, 0, 0];
    for (const b of [b0, b1]) {
      const t = this.cr16(0x68d + 2 * b);
      for (const v of [t & 0xff, t >> 8]) for (let i = 0; i < 8; i++) q[i & 3] = ((q[i & 3] << 1) | ((v >> (7 - i)) & 1)) & 0xff;
    }
    [1, 2, 4, 8].forEach((mk, p) => { this.io.out(0x3c5, mk); scr.w8(di, q[p]); });
  }
  /** `egamovsw` 0xA73: CX screen bytes at DI + AX / 2 from 2 CX source bytes at DS:SI (DS = the shape buffer) */
  private egamovsw(src: ScrSeg, scr: ScrSeg, ax: number, si: number, di: number, cx: number) {
    di = w16(di + (ax >> 1));
    this.io.out(0x3c4, 2);
    this.k(9);
    let n = cx || 0x10000;
    while (n--) { this.egaByte(scr, di, src.r8(si), src.r8(w16(si + 1))); si = w16(si + 2); di = w16(di + 1); this.k(100); }
    this.io.out(0x3c5, 0xf);
    this.k(6);
  }
  /** `egamovax` 0xAFE: one screen byte at DI + `xoffset` (DS:0xE0) / 2 from the word `opw` (DS:0xDE) */
  private egamovax(scr: ScrSeg, di: number) {
    this.io.out(0x3c4, 2);
    this.egaByte(scr, w16(di + (this.r16(0xe0) >> 1)), this.r8(0xde), this.r8(0xdf));
    this.io.out(0x3c5, 0xf);
    this.k(104);
  }
  /** `demo` 0xDE8F up to its first page: the line step DS:0x90C2 (160 on EGA), the colour words 0x3333 / 0x5555 through `buildega`, the digit '2' */
  demoHead() {
    this.ega('demo');
    this.wr16(0x90c2, 0xa0);
    this.wr16(0xe4, 0x3333); this.wr16(0xe6, 0x5555);
    this.k(9);
    this.buildega();
    this.w8(0x90c0, 0x32);
    this.k(1);
  }
  /** one page of `demo` (0xDEB5 -> 0xDEDB: SCREEN2..9 through `readscr_` and `uncomp` into the shape buffer, `grmovsw` (`ega_movsw` 0x892) of its 200 lines into
   *  the back buffer, `demo_toega` 0xA5C -> `to_ega_s` onto the screen), then `mov ax, 1000 / call machdelay`: the caller makes the delay */
  demoPage() {
    this.k(2);
    this.readscr();
    const shp = this.sg(this.r16(0x9e));
    this.wr16(0xd04, 0x50); this.wr16(0xd09, 0x3e80);
    this.k(8);
    this.uncomp(shp, 0);
    if (this.r16(0xa6) !== 0x892) throw new ScrUnsupported(`demo: grmovsw ${this.r16(0xa6).toString(16)}`);
    const back = this.sg(this.r16(0x9c));
    this.k(7);
    let si = 0, bx = 0;
    for (let row = 0; row < 0xc8; row++) {
      this.k(8);
      let d = bx, s = si;
      for (let i = 0; i < 0x50; i++) { this.sw16(back, d, this.cr16(0x68d + 2 * shp.r8(s))); s = w16(s + 1); d = w16(d + 2); }
      this.k(4 + 8 * 0x50);
      si = w16(si + 0x50); bx = w16(bx + this.r16(0x90c2));
      this.k(6);
    }
    this.k(4 + 8);
    this.toEgaS(0, 0xc8, 0, 0x28, back);
    this.k(2 + 1 + 2);
  }
  /** after a page's `machdelay` with its AL (0 = no key, else the key it read): Esc ends the demo ('esc'), else the next page ('page', drawn) or the end ('end');
   *  the demo's tail (0xDED0) sets DS:0x90C4 = 1 and the digit back to '0' */
  demoNext(al: number): 'page' | 'esc' | 'end' {
    this.k(2);
    const tail = () => { this.w8(0x90c4, 1); this.w8(0x90c0, 0x30); this.k(3); };
    if ((al & 0xff) === 0x1b) { tail(); return 'esc'; }
    this.w8(0x90c0, this.r8(0x90c0) + 1);
    this.k(3);
    if (((this.r8(0x90c0) << 24) >> 24) < 0x3a) { this.demoPage(); return 'page'; }
    this.k(1);
    tail();
    return 'end';
  }
}

/** `readpix_` CODE+0x231 (the C file layer, code-read): the container's index entry `pix_` (DS:0x90B8): its u16 length to DS:0xD06 (`lengthh_`) and that many
 *  bytes to DS:0x5238 (`compbuf_`) */
export function readPixMem(m: Mem, file: Uint8Array): void {
  const pix = m.r16(0x90b8);
  const isz = file[0] | (file[1] << 8);
  const at = 2 + isz + ((file[2 + 4 * pix] | (file[3 + 4 * pix] << 8) | (file[4 + 4 * pix] << 16) | (file[5 + 4 * pix] << 24)) >>> 0);
  const len = file[at] | (file[at + 1] << 8);
  m.w16(0xd06, len);
  for (let i = 0; i < len; i++) m.w8(0x5238 + i, file[at + 2 + i] ?? 0);
}

/** `readscr_` CODE+0x2C3 (the C file layer, code-read): the title file's u16 length to DS:0xD06 (`lengthh_`) and that many bytes to DS:0x5238 (`compbuf_`) */
export function readScrMem(m: Mem, file: Uint8Array): void {
  const len = file[0] | (file[1] << 8);
  m.w16(0xd06, len);
  for (let i = 0; i < len; i++) m.w8(0x5238 + i, file[2 + i] ?? 0);
}

/** the EGA set-up the game's start-up makes (X5): adapter byte 3 and `adapter6` = 18 as `scrnset_` CODE+0x451 leaves them, then the EGA branch CODE+0x4D0:
 *  scr_width = 20 words, `egainit` 0x125C halves the position bytes DS:0x3EB..0x412 and words DS:0x413..0x42A, scr_seg = A000, `setegabl` 0xDBBD writes the
 *  line tables `baseline` DS:0x4F16 / `bufbasel` DS:0x50A6 (200 lines x 40 bytes), grmovsw / grmovax = 0x892 / 0x8BA (the BIOS mode set has no effect
 *  here). Then the four segments `getseg_` would allocate (the engine's choice, video.ts). Computed from the image's own bytes. */
export function egaSetup(m: Mem, segs: { back: number; shp: readonly number[] }): void {
  m.w8(0xb7, 3); m.w16(0xb8, 18);
  m.w16(0xaa, 0x14);
  for (let a = 0x3eb; a < 0x413; a++) m.w8(a, m.r8(a) >> 1);
  for (let a = 0x413; a < 0x42b; a += 2) m.w16(a, m.r16(a) >> 1);
  m.w16(0x9a, 0xa000);
  for (let i = 0; i < 0xc8; i++) m.w16(0x4f16 + 2 * i, (i * 0x28) & 0xffff);
  for (let i = 0; i < 0xc8; i++) m.w16(0x50a6 + 2 * i, (i * 0x28) & 0xffff);
  m.w16(0xa6, 0x892); m.w16(0xa4, 0x8ba);
  m.w16(0x9c, segs.back); m.w16(0x9e, segs.shp[0]); m.w16(0xa0, segs.shp[1]); m.w16(0xa2, segs.shp[2]);
}

/** the game's own start-up state after the title (X5, `start_` CODE+0x19C2..0x1A66, up to `getdisk2`): the playing flag CS:0x1878 cleared, the zero page
 *  DS:0x3BB8..0x3BD7 and 0x3C0E..0x3CB6 cleared (after DS:0x3BBF = 0x40, which the first clear overwrites), the RNG state 0xAAAA... with DS:0x3BD0 = 3,
 *  DS:0x3BD2 = 0xFF and the retry count DS:0x3BD3 = 4, the facing masks for north, the start-up party table and DS:0x3C81 = 5 (the immediates of the code) */
export function startUp(m: Mem): void {
  m.w8(CS + 0x1878, 0);
  m.w8(0x3bbf, 0x40);
  for (let b = 0; b < 0x20; b++) m.w8(0x3bb8 + b, 0);
  for (let b = 0x56; b < 0xff; b++) m.w8(0x3bb8 + b, 0);
  m.w16(0x3bca, 0xaaaa); m.w16(0x3bcc, 0xaaaa); m.w16(0x3bce, 0xaaaa); m.w8(0x3bd1, 0xaa);
  m.w8(0x3bd0, 3); m.w8(0x3bd2, 0xff); m.w8(0x3bd3, 4);
  [0xc0, 0x03, 0x30, 0x0c, 0x10, 0xff, 0x01, 0xf0].forEach((v, i) => m.w8(0x3c3d + i, v));
  [0xa0, 0xa1, 0x13, 0xa2, 0x86, 0xa2, 0xf9, 0xa2, 0x6c, 0xa3, 0xdf, 0xa3].forEach((v, i) => m.w8(0x3ca8 + i, v));
  m.w8(0x3c81, 5);
}
