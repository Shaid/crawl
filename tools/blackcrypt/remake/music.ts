/**
 * Black Crypt (Amiga) music: a port of the game's own MED player (the MED playroutine both overlays carry, identified by its own name strings: bcdfu hunk 0 +0x1284..+0x1EC2 for the epilogue's three
 * MMD0 modules, bcdfq hunk 0 +0x71A.. for the intro / title module, the same code; game-rules section 30), run on the user's own files. Nothing of the game's music is in
 * this file: the modules (blocks, samples) are read from the user's bcdfu / bcdfq chip hunk at runtime.
 *
 * The port keeps the player's memory: its variables live at their bcdfu hunk-0 addresses (`H0` + offset, the harness's load address) and the module stays in the chip hunk
 * image at `H1` + offset, relocated in place by the start routine as the game does. So every Paula / CIA write it makes carries the same values as the original run in musashi
 * (`rules_oracle/oracle_ending.c` mode `paula`), with sample pointers given relative to the chip hunk (`lc<ch>=<offset>`).
 *
 *   start(song)  +0x1D04 / +0x1D2C / +0x1D4C (bcdfq +0x11B6): allocate the CIA-B timer (+0x1E00), tempo 33, relocate the module (+0x1C24), track volumes and the hold / decay
 *                tables (+0x1C98), then +0x1D7A: stop the timer, tick counter = tempo2, the LED filter from the song flags, the default tempo, start the timer.
 *   tick()       +0x163C, the CIA-B timer interrupt server's code: one player tick.
 *   fadeFrame()  the epilogue's music fade body (+0xA88, once per vertical blank, 106 times): each of the four track volumes -2, AUDxVOL = volume x track volume >> 8.
 *   stop()       +0x1D6C: timer off, all channels off, the timer released.
 *
 * `MusicTimeline` runs the CIA timer against the vertical blanks in exact integer time, `Paula` renders the register writes to PCM (DMA, latched LC / LEN reloads, period,
 * volume, the A500's output filters: hyp), `BcMusic` is the stream source the shell's audio service pulls.
 */
import type { StreamSource } from '../../remake/audio';

export const H0 = 0x10000, H1 = 0x20000;
const HUNK0 = 0x2034;
const CUSTOM = 0xdff000, CIAA_PRA = 0xbfe001;
const EXEC_RES_OK = 1;
/** E clock (CIA) per region */
export const ECLOCK = { 50: 709379, 60: 715909 } as const;

/** one write the player makes: a custom-chip word / byte, a sample pointer (offset in the chip hunk), a CIA timer byte, the timer control or the LED filter bit */
export type PaulaWrite = { k: 'w' | 'b'; r: number; v: number } | { k: 'lc'; ch: number; v: number } | { k: 'tlo' | 'thi' | 'cr' | 'led'; v: number };
/** the oracle's token for a write */
export function fmtWrite(w: PaulaWrite): string {
  switch (w.k) {
    case 'w': return `${w.r.toString(16)}=${w.v.toString(16)}`;
    case 'b': return `${w.r.toString(16)}.b=${w.v.toString(16)}`;
    case 'lc': return `lc${w.ch}=${(w.v >>> 0).toString(16)}`;
    default: return `${w.k}=${w.v.toString(16)}`;
  }
}

// ------------------------------------------------------------------------------------------------------------- files
/** the hunks of an AmigaOS hunk file (code / data contents; BSS as zeros) and the relocations of each */
export function readHunks(f: Uint8Array): { data: Uint8Array; relocs: { to: number; offs: number[] }[] }[] | null {
  const L = (o: number) => ((f[o] << 24) | (f[o + 1] << 16) | (f[o + 2] << 8) | f[o + 3]) >>> 0;
  if (f.length < 24 || L(0) !== 0x3f3) return null;
  let p = 8; const n = L(p); p += 12 + 4 * n;
  const out: { data: Uint8Array; relocs: { to: number; offs: number[] }[] }[] = [];
  while (p + 4 <= f.length) {
    const t = L(p) & 0x3fffffff; p += 4;
    if (t === 0x3e9 || t === 0x3ea) { const sz = L(p) * 4; p += 4; if (p + sz > f.length) return null; out.push({ data: f.slice(p, p + sz), relocs: [] }); p += sz; }
    else if (t === 0x3eb) { const sz = L(p) * 4; p += 4; out.push({ data: new Uint8Array(sz), relocs: [] }); }
    else if (t === 0x3ec) { for (;;) { const c = L(p); p += 4; if (!c) break; const to = L(p); p += 4; const offs: number[] = []; for (let i = 0; i < c; i++, p += 4) offs.push(L(p)); out.at(-1)?.relocs.push({ to, offs }); } }
    else if (t === 0x3f2) continue;
    else return null;
  }
  return out.length ? out : null;
}

/** where a file keeps its songs: the chip hunk and each song's module offset in it, read from the start routines' relocated LEA operands */
export interface MusicFile { chip: Uint8Array; songs: Record<string, number> }
const SONG_SITES = { bcdfu: { A: 0x1d14, B: 0x1d3c, C: 0x1d5c }, bcdfq: { title: 0x11c6 } } as const;
export function musicFile(bytes: Uint8Array, kind: 'bcdfu' | 'bcdfq'): MusicFile | null {
  const h = readHunks(bytes);
  if (!h || h.length !== 2) return null;
  const code = h[0].data, chip = h[1].data;
  const toChip = new Set(h[0].relocs.filter(r => r.to === 1).flatMap(r => r.offs));
  const songs: Record<string, number> = {};
  for (const [name, at] of Object.entries(SONG_SITES[kind])) {
    if (!toChip.has(at) || at + 4 > code.length) return null;
    const off = ((code[at] << 24) | (code[at + 1] << 16) | (code[at + 2] << 8) | code[at + 3]) >>> 0;
    if (off + 0x30 > chip.length || String.fromCharCode(...chip.subarray(off, off + 4)) !== 'MMD0') return null;
    songs[name] = off;
  }
  return { chip, songs };
}

// ------------------------------------------------------------------------------------------------------------- the player
/** the player's constants in hunk 0 (not the game's music): period table +0x1F24 (72 words), tempo table +0x1BE2 (tempos 1..10), timer base +0x1BF6, vibrato sine +0x137C */
const PERIODS = [856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453, 428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226, 214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113,
  ...Array.from({ length: 3 }, () => [214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113]).flat()];
const TEMPOS = [2417, 4833, 7250, 9666, 12083, 14500, 16916, 19332, 21436, 24163];
const SINE = [0x00, 0x19, 0x31, 0x47, 0x5a, 0x6a, 0x75, 0x7d, 0x7f, 0x7d, 0x75, 0x6a, 0x5a, 0x47, 0x31, 0x19, 0x00, 0xe7, 0xcf, 0xb9, 0xa6, 0x96, 0x8b, 0x83, 0x81, 0x83, 0x8b, 0x96, 0xa6, 0xb9, 0xcf, 0xe7];
/** variables (hunk-0 offsets) */
const V = { dma: 0x13f4, chans: 0x15f6, numTracks: 0x1636, lines: 0x1638, count: 0x163a, brk: 0x163b, line: 0x1bb2, block: 0x1bb4, pos: 0x1bb6, state: 0x1bb8, tbase: 0x1bf6,
  timer: 0x1ec2, cr: 0x1ec8, tlo: 0x1ecc, thi: 0x1ed0, mod: 0x1ed4, periods: 0x1f24, hold: 0x1fb4, sine: 0x137c, tempos: 0x1be2 } as const;
const sb = (x: number) => ((x & 0xff) << 24) >> 24;
const sw = (x: number) => ((x & 0xffff) << 16) >> 16;

export class MedPlayer {
  /** the writes made since the last `take()` */
  writes: PaulaWrite[] = [];
  private readonly ram = new Uint8Array(HUNK0);
  readonly chip: Uint8Array;
  readonly hz: 50 | 60;
  constructor(chip: Uint8Array, hz: 50 | 60 = 50) {
    this.chip = chip.slice(); this.hz = hz;
    const r = this.ram;
    // the channel structures: 4 with hardware (+0x13F6, stride 0x4A, +0x14 = AUDx base), 12 more (+0x151E, stride 0x12), and the table of their 16 addresses at +0x15F6
    for (let i = 0; i < 16; i++) { const a = i < 4 ? 0x13f6 + 0x4a * i : 0x151e + 0x12 * (i - 4); this.wl(H0 + V.chans + 4 * i, H0 + a); if (i < 4) this.wl(H0 + a + 0x14, CUSTOM + 0xa0 + 0x10 * i); }
    PERIODS.forEach((p, i) => this.ww(H0 + V.periods + 2 * i, p));
    TEMPOS.forEach((t, i) => this.ww(H0 + V.tempos + 2 * i, t));
    SINE.forEach((s, i) => { r[V.sine + i] = s; });
    this.wl(H0 + V.tbase, 470000);
  }
  take(): PaulaWrite[] { const w = this.writes; this.writes = []; return w; }
  /** the track-3 command byte the epilogue's cue wait +0xAF0 polls (channel structure +0x14D4, byte +4) */
  get cueByte() { return this.rb(H0 + 0x14d4 + 4); }
  /** a module is set and playing (state 2) */
  get playing() { return this.rl(H0 + V.mod) !== 0 && this.rw(H0 + V.state) === 2; }
  /** the CIA timer latch the player last wrote */
  latch = 0;
  /** the 4 track volumes (+0x10 of the hardware channel structures; the fade lowers them) */
  trackVolume(ch: number) { return this.rw(H0 + 0x13f6 + 0x4a * ch + 0x10); }

  // memory: hunk 0 at H0, the chip hunk at H1, the custom chips and the CIAs logged; anything else reads 0
  private rb(a: number): number {
    a >>>= 0;
    if (a >= H0 && a < H0 + HUNK0) return this.ram[a - H0];
    if (a >= H1 && a < H1 + this.chip.length) return this.chip[a - H1];
    if (a === CIAA_PRA) return 0x40;
    return 0;
  }
  private rw(a: number) { return (this.rb(a) << 8) | this.rb(a + 1); }
  private rl(a: number) { return ((this.rw(a) << 16) | this.rw(a + 2)) >>> 0; }
  private wb(a: number, v: number) {
    a >>>= 0; v &= 0xff;
    if (a >= H0 && a < H0 + HUNK0) this.ram[a - H0] = v;
    else if (a >= H1 && a < H1 + this.chip.length) this.chip[a - H1] = v;
    else if (a >= CUSTOM && a < CUSTOM + 0x200) { const r = a - CUSTOM; if ((r >= 0xa0 && r < 0xe0) || (r & ~1) === 0x96) this.writes.push({ k: 'b', r, v }); }
    else if (a === 0xbfd400 || a === 0xbfd600) { this.writes.push({ k: 'tlo', v }); this.latch = (this.latch & 0xff00) | v; }
    else if (a === 0xbfd500 || a === 0xbfd700) { this.writes.push({ k: 'thi', v }); this.latch = (this.latch & 0xff) | (v << 8); }
    else if (a === 0xbfde00 || a === 0xbfdf00) this.writes.push({ k: 'cr', v });
    else if (a === CIAA_PRA) this.writes.push({ k: 'led', v: (v >> 1) & 1 });
  }
  private ww(a: number, v: number) {
    a >>>= 0; v &= 0xffff;
    if (a >= CUSTOM && a < CUSTOM + 0x200) { const r = a - CUSTOM; if ((r >= 0xa0 && r < 0xe0) || r === 0x96) this.writes.push({ k: 'w', r, v }); return; }
    this.wb(a, v >> 8); this.wb(a + 1, v);
  }
  private wl(a: number, v: number) {
    a >>>= 0; v >>>= 0;
    if (a >= CUSTOM && a < CUSTOM + 0x200) {
      const r = a - CUSTOM;
      if ((r & 0xf) === 0 && r >= 0xa0 && r < 0xe0) this.writes.push({ k: 'lc', ch: (r - 0xa0) >> 4, v: (v - H1) >>> 0 });
      else { this.ww(a, v >>> 16); this.ww(a + 2, v); }
      return;
    }
    this.ww(a, v >>> 16); this.ww(a + 2, v);
  }
  private chan(i: number) { return this.rl(H0 + V.chans + 4 * (i & 0xffff)); }

  // ----------------------------------------------------------------------------------------------------------- entry points
  /** +0x1D04 etc.: start the module at chip-hunk offset `off`; false when the timer could not be had (never in the remake) */
  start(off: number): boolean {
    this.allocTimer();                       // +0x1E00
    this.setTempo(0x21);                     // +0x1BBA(33)
    const mod = H1 + off;
    this.relocate(mod);                      // +0x1C24
    this.startModule(mod);                   // +0x1D7A
    return true;
  }
  /** +0x1D6C */
  stop() {
    if (this.rb(H0 + V.timer)) {
      // +0x1DE6
      const cr = this.rl(H0 + V.cr); this.wb(cr, this.rb(cr) & ~1);
      this.ww(H0 + V.state, 0);
      this.allOff();
    }
    // +0x1EA2: RemICRVector
    this.wb(H0 + V.timer, 0);
  }
  /** one frame of the epilogue's music fade (+0xA88 after its WaitTOF; Disable / Enable around it) */
  fadeFrame() {
    for (let i = 0; i < 4; i++) {
      const a = this.chan(i);
      let tv = this.rw(a + 0x10);
      if (tv) { tv = (tv - 2) & 0xffff; if (tv & 0x8000) tv = 0; this.ww(a + 0x10, tv); }
      this.ww(CUSTOM + 0xa8 + 0x10 * i, ((this.rb(a + 2) * tv) & 0xffff) >> 8);
    }
  }

  private allocTimer() {
    if (this.hz !== 50) this.wl(H0 + V.tbase, 474326);
    // OpenResource("ciab.resource"), AddICRVector(timer B) succeeds: CRB, TBLO, TBHI
    this.wl(H0 + 0x1ec4, EXEC_RES_OK); this.wl(H0 + V.cr, 0xbfdf00); this.wl(H0 + V.tlo, 0xbfd600); this.wl(H0 + V.thi, 0xbfd700);
    const cr = this.rl(H0 + V.cr); this.wb(cr, this.rb(cr) & 0x80);
    this.wb(H0 + V.timer, 2);
    this.ww(H0 + V.state, 0);
  }
  /** +0x1BBA: tempo 1..10 from the table, else timer base / tempo (divu: the quotient's low word) */
  private setTempo(d0: number) {
    let d1: number;
    if ((d0 & 0xff) > 10) {
      const div = d0 & 0xffff, num = this.rl(H0 + V.tbase), q = Math.floor(num / div);
      d1 = q > 0xffff ? num : q;   // divide overflow leaves d1 (hyp: never reached)
    } else {
      const i = sw(((((d0 & 0xff00) | ((d0 - 1) & 0xff)) << 1) & 0xffff));
      d1 = this.rw(H0 + V.tempos + i);
    }
    this.wb(this.rl(H0 + V.tlo), d1); this.wb(this.rl(H0 + V.thi), (d1 & 0xffff) >> 8);
  }
  /** +0x1C24 */
  private relocate(mod: number) {
    const base = mod;
    let a0 = mod + 8;
    const rel = () => { const v = this.rl(a0); if (v) this.wl(a0, v + base); a0 += 4; };
    rel(); a0 += 4; rel(); a0 += 4; rel(); a0 += 4; rel();
    a0 = this.rl(mod + 0x18); const song = this.rl(mod + 8);
    for (let d0 = ((this.rb(song + 0x313) - 1) & 0xff); d0 >= 0; d0--) {
      rel();
      const d3 = this.rl(a0 - 4);
      if (d3 && (this.rw(d3 + 4) & 0x8000)) { let a3 = d3 + 0x116; for (let k = ((this.rw(d3 + 0x14) - 1) & 0xffff) + 1; k > 0; k--) { this.wl(a3, this.rl(a3) + d3); a3 += 4; } }
    }
    a0 = this.rl(mod + 0x10);
    const nb = this.rw(song + 0x1f8);
    for (let d0 = (nb & 0xff00) | ((nb - 1) & 0xff); d0 >= 0; d0--) rel();
    const exp = this.rl(mod + 0x20);
    if (exp) { a0 = exp + 4; rel(); a0 += 4; rel(); }
  }
  /** +0x1C98: the 16 track volumes and the hold / decay tables */
  private trackSetup(mod: number) {
    if (!mod) return;
    const song = this.rl(mod + 8);
    const d0 = sw(sb(this.rb(song + 0x312))) & 0xffff;
    for (let i = 0; i < 16; i++) { const d2 = sw(sb(this.rb(song + 0x302 + i))) & 0xffff; this.ww(this.chan(i) + 0x10, ((d2 * d0) & 0xffff) >>> 4); }
    let a2 = H0 + V.hold;
    const exp = this.rl(mod + 0x20), es = exp ? this.rl(exp + 4) : 0, n = es ? this.rw(exp + 8) : 0;
    if (exp && es && n) {
      const sz = sw(this.rw(exp + 0xa)); let a0 = es;
      for (let k = 0; k < n; k++) { this.wb(a2 + 0x3f, this.rb(a0 + 1)); this.wb(a2, this.rb(a0)); a2++; a0 += sz; }
    } else for (let k = 0; k < 63; k++, a2 += 2) this.ww(a2, 0);
  }
  /** +0x1D7A */
  private startModule(mod: number) {
    this.trackSetup(mod);
    if (!this.rb(H0 + V.timer) || !mod) return;
    const cr = this.rl(H0 + V.cr);
    this.wb(cr, this.rb(cr) & ~1);
    this.wl(H0 + V.mod, 0);
    const song = this.rl(mod + 8);
    this.wb(H0 + V.count, this.rb(song + 0x301));
    if (this.rb(song + 0x2ff) & 1) this.wb(CIAA_PRA, this.rb(CIAA_PRA) & ~2); else this.wb(CIAA_PRA, this.rb(CIAA_PRA) | 2);
    const tempo = this.rw(song + 0x2fc);
    this.wl(H0 + V.line, this.rb(song + 0x1fc));   // line 0, block playseq[0]
    this.wl(H0 + V.pos, 2);                         // position 0, state 2
    this.wl(H0 + V.mod, mod);
    this.setTempo(tempo);
    this.wb(cr, this.rb(cr) | 1);
  }
  /** +0x1284: channel off */
  private chanOff(d0: number) { if (sb(d0) < 4) this.ww(CUSTOM + 0x96, 1 << (d0 & 0xff)); }
  /** +0x12A2 */
  private allOff() { for (let d2 = 15; d2 >= 0; d2--) this.chanOff(d2); this.wl(H0 + V.mod, 0); }

  /** +0x12B8 play note: d0 track, d1 note, d2 volume, d3 instrument, a3 instrument header, a4 song, a5 channel structure, a6 module */
  private playNote(d0: number, d1: number, d2: number, d3: number, a3: number, a4: number, a5: number, a6: number) {
    const vol = d2 & 0xffff;
    const d4 = (1 << (d0 & 31)) >>> 0;
    const a0s = this.rl(a6 + 0x18);
    const d5s = this.rl(a0s + sw((d3 * 4) & 0xffff));
    if (!d5s) return;
    d1 = (d1 & ~0xff) | ((d1 + this.rb(a4 + 0x2fe)) & 0xff);
    d1 = (d1 & ~0xff) | ((d1 + this.rb(a3 + 7)) & 0xff);
    if (sb(d0) < 4) this.ww(CUSTOM + 0x96, d4);
    if (sw(d0) >= 4) return;
    this.wb(a5 + 0x49, 0); this.wb(a5 + 0x48, this.rb(a5 + 9)); this.wb(a5 + 0x20, 0);
    this.ww(H0 + V.dma, this.rw(H0 + V.dma) | (d4 & 0xffff));
    d1 = (d1 & ~0xff) | ((d1 - 1) & 0xff);
    while (sb(d1) < 0) d1 = (d1 & ~0xff) | ((d1 + 12) & 0xff);
    if (sb(d1) > 0x3e) d1 = (d1 & ~0xff) | ((d1 - 12) & 0xff);
    // +0x1BFA
    const tab = H0 + V.periods;
    this.wl(a5 + 0x42, tab);
    d1 = (d1 & ~0xff) | ((d1 << 1) & 0xff);
    const per = this.rw(tab + sw(d1 & 0xffff));
    const data = (d5s + 6) >>> 0, len = this.rl(d5s), rep = this.rw(a3), replen = this.rw(a3 + 2);
    const hw = this.rl(a5 + 0x14);
    this.ww(hw + 8, vol);
    this.wl(hw + 0, data);
    if (replen <= 1) { this.wl(a5 + 0x18, H1); this.ww(a5 + 0x1c, 1); this.ww(hw + 4, len >>> 1); }
    else { this.ww(hw + 4, rep ? rep : replen); this.wl(a5 + 0x18, (data + rep * 2) >>> 0); this.ww(a5 + 0x1c, replen); }
    this.ww(hw + 6, per); this.ww(a5 + 0x12, per);
  }
  /** +0x13D4: DMA on for the channels that got a note this tick, then their repeat pointer and length */
  private dmaRestart() {
    const d0 = this.rw(H0 + V.dma);
    if (!d0) return;
    this.ww(CUSTOM + 0x96, d0 | 0x8000);
    for (let i = 0; i < 4; i++) {
      if (!((d0 >> i) & 1)) continue;
      const a5 = this.chan(i), rp = this.rl(a5 + 0x18);
      if (rp) { const hw = this.rl(a5 + 0x14); this.wl(hw, rp); this.ww(hw + 4, this.rw(a5 + 0x1c)); }
    }
  }

  /** +0x163C: one tick */
  tick() {
    const a6 = this.rl(H0 + V.mod);
    if (!a6) return;
    this.ww(H0 + V.dma, 0);
    const a4 = this.rl(a6 + 8);
    let d3 = (this.rb(H0 + V.count) + 1) & 0xff;
    if (sb(d3) < sb(this.rb(a4 + 0x301))) { this.wb(H0 + V.count, d3); this.effects(d3, a4); this.dmaRestart(); return; }
    this.wb(H0 + V.count, 0);
    if (this.row(a4, a6) === 'stop') return;
    if (this.rb(a4 + 0x2ff) & 0x20) { this.dmaRestart(); return; }
    this.effects(0, a4);
    this.dmaRestart();
  }

  /** the row part of the tick (+0x166A..+0x1966) */
  private row(a4: number, a6: number): 'stop' | void {
    let a2 = this.rl(this.rl(a6 + 0x10) + sw((this.rw(H0 + V.block) << 2) & 0xffff));
    this.wb(H0 + V.numTracks + 1, this.rb(a2++)); this.wb(H0 + V.lines + 1, this.rb(a2++));
    a2 += sw(((this.rw(H0 + V.line) * 3) & 0xffff) * this.rw(H0 + V.numTracks) & 0xffff);
    let d7 = 0;
    do {
      const a5 = this.chan(d7);
      let d5 = this.rb(a2), d6 = this.rb(a2 + 1); this.wb(a5 + 5, this.rb(a2 + 2)); a2 += 3;
      const d4 = d5 & 0x80, d3 = d5 & 0x40; d5 &= 0x3f;
      let d0 = d6 & 0xf0;
      if (d0 || d4 || d3) {
        d0 >>= 4; if (d4) d0 += 0x10; if (d3) d0 += 0x20;
        d0 = (d0 & 0xff00) | ((d0 - 1) & 0xff);
        this.wb(a5 + 1, d0);
        this.wb(a5 + 8, this.rb(H0 + V.hold + sw(d0))); this.wb(a5 + 9, this.rb(H0 + V.hold + 0x3f + sw(d0)));
        const a3 = (a4 + sw((d0 << 3) & 0xffff)) >>> 0;
        this.wl(a5 + 0xc, a3);
        this.wb(a5 + 2, ((this.rb(a3 + 6) * this.rw(a5 + 0x10)) & 0xffff) >> 8);
        this.wb(a5 + 0xa, this.rb(a3 + 7));
      }
      const cmd = d6 & 0x0f;
      this.wb(a5 + 4, cmd);
      let skip = false;
      if (cmd) {
        d6 = this.rb(a5 + 5);
        if (cmd === 0xf) {
          if (d6 === 0) this.wb(H0 + V.brk, this.rb(H0 + V.brk) + 1);
          else if (d6 <= 0xf0) this.setTempo(d6);
          else if (d6 === 0xf2) { this.wb(a5, d5); d5 = 0; }
          else if (d6 === 0xfe) { this.ww(H0 + V.state, 0); const cr = this.rl(H0 + V.cr); this.wb(cr, this.rb(cr) & ~1); this.allOff(); return 'stop'; }
          else if (d6 === 0xfd) {
            if (d7 < 4) {
              const a0 = this.rl(a5 + 0x42); d5 = (d5 - 1) & 0xff;
              if (d5 & 0x80) skip = true;
              else { this.ww(this.rl(a5 + 0x14) + 6, this.rw(a0 + ((d5 + d5) & 0xff))); d5 = 0; }
            }
          } else if (d6 === 0xff) this.chanOff(d7);
        } else if (cmd === 0xe) this.wb(a5 + 0x2f, d6);
        else if (cmd === 0xc) {
          let v = d6;
          if (!(this.rb(a4 + 0x2ff) & 0x10)) v = (((d6 >> 4) * 10) + (d6 & 0xf)) & 0xff;
          if (v > 0x40) v = 0x40;
          this.wb(a5 + 2, ((v * this.rw(a5 + 0x10)) & 0xffff) >> 8);
        } else if (cmd === 0x9) { let t = d6 & 0x1f; if (!t) t = 0x20; this.wb(a4 + 0x301, t); }
        else if (cmd === 0x8) { this.wb(a5 + 9, d6 >> 4); this.wb(a5 + 8, d6 & 0xf); }
        else if (cmd === 0xb) { if (d6 <= this.rw(a4 + 0x1fa)) { this.ww(H0 + V.pos, d6); this.wb(H0 + V.brk, 0xff); } }
        else if (cmd === 0x3) {
          const n = (d5 - 1) & 0xff;
          if (n & 0x80) { if (d6 === 0) skip = true; else { this.wb(a5 + 0x46, d6); d5 = 0; } }
          else if (d7 >= 4) skip = true;
          else {
            const a0 = this.rl(a5 + 0x42);
            let x = (n + this.rb(a4 + 0x2fe)) & 0xff; x = (x + this.rb(a5 + 0xa)) & 0xff;
            if (x & 0x80) skip = true;
            else { this.ww(a5 + 0x1e, this.rw(a0 + 2 * x)); this.wb(a5 + 0x46, d6); d5 = 0; }
          }
        }
      }
      if (!skip && d5) {
        this.wb(a5, d5);
        const hold = this.rb(a5 + 8); this.wb(a5 + 7, hold || 0xff);
        this.playNote(d7, d5, this.rb(a5 + 2), this.rb(a5 + 1), this.rl(a5 + 0xc), a4, a5, a6);
      }
      d7 = (d7 + 1) & 0xff;
    } while (sw(d7) < sw(this.rw(H0 + V.numTracks)));
    // the next line / block / position (+0x18AC)
    let d1 = (this.rw(H0 + V.line) + 1) & 0xffff;
    if (sw(d1) > sw(this.rw(H0 + V.lines)) || this.rb(H0 + V.brk)) {
      d1 = 0;
      if (this.rw(H0 + V.state) === 2) {
        let d0 = this.rw(H0 + V.pos);
        if (!(this.rb(H0 + V.brk) & 0x80)) d0 = (d0 + 1) & 0xffff;
        if (sw(d0) >= sw(this.rw(a4 + 0x1fa))) { d0 = 0; d1 = 0; }
        this.wb(H0 + V.pos + 1, d0);
        let b = this.rb(a4 + 0x1fc + sw(d0));
        if (sb(b) >= sb(this.rb(a4 + 0x1f9))) b = 0;
        this.wb(H0 + V.block + 1, b);
      }
      this.wb(H0 + V.brk, 0);
    }
    this.ww(H0 + V.line, d1);
    // hold look-ahead: a track whose next line has no new note (or a portamento) holds on for another tempo2 ticks
    let a2n = this.rl(this.rl(a6 + 0x10) + sw((this.rw(H0 + V.block) << 2) & 0xffff));
    const nt = this.rb(a2n);
    a2n += 2 + sw(((d1 * 3) & 0xffff) * nt & 0xffff);
    const t2 = this.rb(a4 + 0x301);
    for (let k = 0, n = ((nt - 1) & 0xff); k <= n; k++, a2n += 3) {
      const a1 = this.rl(H0 + V.chans + 4 * k);
      if (this.rb(a1 + 7) & 0x80) continue;
      const nb = this.rb(a2n);
      let add: boolean;
      if (!nb) add = (this.rb(a2n + 1) & 0xf0) !== 0;
      else if (!(nb & 0x3f)) add = true;
      else add = (this.rb(a2n + 1) & 0xf) === 3;
      if (add) this.wb(a1 + 7, this.rb(a1 + 7) + t2);
    }
  }

  /** the effects part (+0x196C..+0x1BA4), d3 = the tick within the line */
  private effects(d3: number, a4: number) {
    let d7 = 0;
    do {
      const a5 = this.chan(d7);
      let d5 = 0, d4 = this.rb(a5 + 5);
      const cmd = this.rb(a5 + 4);
      if (d7 < 4) {
        if (!(this.rb(a5 + 7) & 0x80)) {
          const h = (this.rb(a5 + 7) - 1) & 0xff; this.wb(a5 + 7, h);
          if (h & 0x80) { const dv = this.rb(a5 + 0x48); this.wb(a5 + 0x49, dv); if (!dv) { this.ww(CUSTOM + 0x96, 1 << d7); } }
        }
        const dr = this.rb(a5 + 0x49);
        if (dr) {
          const v = (this.rb(a5 + 2) - dr) & 0xff; this.wb(a5 + 2, v);
          if (v & 0x80) { this.wb(a5 + 2, 0); this.wb(a5 + 0x49, 0); }
          this.wb(this.rl(a5 + 0x14) + 9, this.rb(a5 + 2));
        }
        let write = true;
        switch ((cmd * 2) & 0xff) {
          case 0x00: {   // arpeggio
            if (!d4) { write = false; break; }
            const rem = d3 % 3;
            let n = rem === 0 ? (d4 & 0xf) + this.rb(a5) : rem === 1 ? (d4 >> 4) + this.rb(a5) : this.rb(a5);
            n = (n - 1) & 0xff; n = (n + this.rb(a4 + 0x2fe)) & 0xff; n = (n + this.rb(a5 + 0xa)) & 0xff; n = (n << 1) & 0xff;
            d5 = this.rw(this.rl(a5 + 0x42) + n);
            break;
          }
          case 0x02: {   // slide up, period floor 0x71
            this.ww(a5 + 0x12, this.rw(a5 + 0x12) - d4);
            d5 = this.rw(a5 + 0x12);
            if (sw(d5) < 0x71) { d5 = 0x71; this.ww(a5 + 0x12, d5); }
            break;
          }
          case 0x04: this.ww(a5 + 0x12, this.rw(a5 + 0x12) + d4); d5 = this.rw(a5 + 0x12); break;   // slide down
          case 0x06: {   // portamento
            const d0 = this.rw(a5 + 0x1e);
            if (!d0) break;
            let d1 = this.rw(a5 + 0x12); const sp = this.rb(a5 + 0x46);
            let reach: boolean;
            if (d1 > d0) { d1 = (d1 - sp) & 0xffff; reach = !(d1 > d0); }
            else { d1 = (d1 + sp) & 0xffff; reach = sw(d1) >= sw(d0); }
            if (reach) { d1 = this.rw(a5 + 0x1e); this.ww(a5 + 0x1e, 0); }
            this.ww(a5 + 0x12, d1); d5 = d1;
            break;
          }
          case 0x08: {   // vibrato
            if (d4) this.wb(a5 + 0x21, d4);
            const i = (this.rb(a5 + 0x20) >> 2) & 0x1f;
            const prod = sb(this.rb(H0 + V.sine + i)) * (this.rb(a5 + 0x21) & 0xf);
            d5 = ((sw(prod) >> 5) + this.rw(a5 + 0x12)) & 0xffff;
            this.wb(a5 + 0x20, this.rb(a5 + 0x20) + ((this.rb(a5 + 0x21) >> 3) & 0x3e));
            break;
          }
          case 0x0a: d5 = this.rw(a5 + 0x12); if (sb(d3) < 3) d5 = (d5 - d4) & 0xffff; break;
          case 0x14: case 0x1a: {   // volume slide (A / D)
            let v = this.rb(a5 + 2);
            if (!(d4 & 0xf0)) { v = (v - d4) & 0xff; if (v & 0x80) v = 0; }
            else { v = (v + (d4 >> 4)) & 0xff; if (sb(v) > 0x40) v = 0x40; }
            this.wb(a5 + 2, v);
            break;
          }
          case 0x18: break;   // C: the volume (and no period)
          case 0x1e: {
            write = false;
            const replay = d4 === 0xf1 || d4 === 0xf2 ? d3 === 3 : d4 === 0xf3 ? (d3 & 6) !== 0 : false;
            if (replay) this.playNote(d7, this.rb(a5), this.rb(a5 + 2), this.rb(a5 + 1), this.rl(a5 + 0xc), a4, a5, this.rl(H0 + V.mod));
            else if (d4 === 0xf8) this.wb(CIAA_PRA, this.rb(CIAA_PRA) | 2);
            else if (d4 === 0xf9) this.wb(CIAA_PRA, this.rb(CIAA_PRA) & ~2);
            break;
          }
          default: write = false;   // 6, 7, 8, 9, B, E
        }
        if (write) { const hw = this.rl(a5 + 0x14); if (d5 & 0xffff) this.ww(hw + 6, d5); this.wb(hw + 9, this.rb(a5 + 2)); }
      }
      d7 = (d7 + 1) & 0xff;
    } while (sw(d7) < sw(this.rw(H0 + V.numTracks)));
  }
}

// ------------------------------------------------------------------------------------------------------------- time
/**
 * The CIA timer against the vertical blanks, in integer units of 1 / (E clock x vblank rate) seconds: a vertical blank lasts E units, a timer period of `latch` E-clocks lasts
 * latch x hz units. Time 0 = the song start (on a vertical blank); the first tick comes one timer period later. **Hyp (CIA 8520 reload):** a latch the tick writes takes effect
 * from the next underflow, so the period after a tick is the latch as it was before that tick ran. Ties: a tick due at a vertical blank runs before the frame's own work.
 */
export class MusicTimeline {
  readonly player: MedPlayer;
  readonly E: number;
  /** units since the song start; the next tick's time */
  t = 0; nextTick = 0; ticks = 0; frames = 0;
  constructor(player: MedPlayer) { this.player = player; this.E = ECLOCK[player.hz]; }
  get hz() { return this.player.hz; }
  /** start a song now (resets the clock: time 0 = this vertical blank) */
  start(off: number) { this.t = 0; this.frames = 0; this.player.start(off); this.nextTick = this.player.latch * this.hz; }
  /** run one tick at its time */
  tick() { const L = this.player.latch; this.t = this.nextTick; this.ticks++; this.player.tick(); this.nextTick = this.t + L * this.hz; }
  /** run the ticks due up to `units` (inclusive) */
  runTo(units: number, each?: () => void) { while (this.nextTick <= units) { this.tick(); each?.(); } if (units > this.t) this.t = units; }
  /** the next tick's time in vertical blanks since the song start */
  get nextTickVb() { return this.nextTick / this.E; }
  /** to the next vertical blank (running the ticks due), as the fade's WaitTOF does */
  nextFrame(each?: () => void) { const v = (Math.floor(this.t / this.E) + 1) * this.E; this.runTo(v, each); this.t = v; this.frames++; }
}

// ------------------------------------------------------------------------------------------------------------- Paula
export const PAULA_HZ = { 50: 3546895, 60: 3579545 } as const;
/** two full-scale channels a side make 1.0, less a little headroom for the filters' overshoot (the remake's choice, not the machine's) */
const HEADROOM = 0.5 * 0.9;
/**
 * Paula's four DMA audio channels, from the register writes: LC / LEN / PER / VOL are latched; DMA on (DMACON with bit 15) copies LC / LEN into the channel's own pointer and
 * counter and starts it, and every time the counter runs out it reloads from the latches as they are then (so the player's repeat pointer written after the start is the loop).
 * DMA off stops the channel. Each sample byte is held for `period` colour clocks (zero-order hold; periods below 113 are played at 113: hyp, one DMA word per scan line; the
 * player itself floors its slides at 113 and its period table ends there). Volume bit 6 = 64.
 * Output: channels 0 / 3 left, 1 / 2 right. Filters (hyp, an A500): a fixed one-pole low-pass at 4.42 kHz, the LED filter, a two-pole Butterworth at 3.28 kHz, while the
 * LED is on (the player's `led=0`), and the output's AC coupling (a one-pole high-pass at 5 Hz: no DC from samples that sit off zero).
 */
export class Paula {
  private readonly lc = new Float64Array(4); private readonly len = new Uint32Array(4); private readonly per = new Uint16Array(4); private readonly vol = new Uint8Array(4);
  private readonly on = new Uint8Array(4); private readonly ptr = new Float64Array(4); private readonly left = new Float64Array(4);
  private readonly phase = new Float64Array(4); private readonly cur = new Int8Array(4); private readonly word = new Int8Array(4); private readonly half = new Uint8Array(4);
  led = 0;
  private readonly chip: Uint8Array;
  readonly clock: number;
  filters = true;
  private fl = [0, 0]; private bq = [[0, 0, 0, 0], [0, 0, 0, 0]]; private hp = [0, 0, 0, 0];
  constructor(chip: Uint8Array, hz: 50 | 60 = 50) { this.chip = chip; this.clock = PAULA_HZ[hz]; }
  /** the chip byte at a hunk offset (0 outside) */
  private byte(o: number) { return o >= 0 && o < this.chip.length ? (this.chip[o] << 24) >> 24 : 0; }
  write(w: PaulaWrite) {
    if (w.k === 'lc') { this.lc[w.ch] = w.v | 0; return; }
    if (w.k === 'led') { this.led = w.v; return; }
    if (w.k !== 'w' && w.k !== 'b') return;
    const r = w.r & ~1, v = w.k === 'b' ? ((w.v << 8) | w.v) & 0xffff : w.v;
    if (r === 0x96) {
      for (let c = 0; c < 4; c++) if (v & (1 << c)) {
        if (v & 0x8000) { if (!this.on[c]) this.startDma(c); }
        else { this.on[c] = 0; }
      }
      return;
    }
    const c = (r - 0xa0) >> 4, o = (r - 0xa0) & 0xf;
    if (c < 0 || c > 3) return;
    if (o === 4) this.len[c] = v;
    else if (o === 6) this.per[c] = v;
    else if (o === 8) this.vol[c] = v & 0x40 ? 64 : v & 0x3f;
  }
  private startDma(c: number) { this.on[c] = 1; this.reload(c); this.phase[c] = 0; this.half[c] = 0; this.fetch(c); }
  private reload(c: number) { this.ptr[c] = this.lc[c]; this.left[c] = this.len[c] || 0x10000; }
  /** the next byte of the channel's DMA stream */
  private fetch(c: number) {
    if (!this.half[c]) { this.word[c] = this.byte(this.ptr[c] + 1); this.cur[c] = this.byte(this.ptr[c]); this.half[c] = 1; }
    else {
      this.cur[c] = this.word[c]; this.half[c] = 0; this.ptr[c] += 2;
      if (--this.left[c] <= 0) this.reload(c);
    }
  }
  /** mix `n` frames at `rate` into l / r from `at` */
  render(l: Float32Array, r: Float32Array, at: number, n: number, rate: number) {
    const step = this.clock / rate;
    const a1 = this.filters ? 1 - Math.exp(-2 * Math.PI * 4420 / rate) : 1;
    const w0 = 2 * Math.PI * 3275 / rate, cw = Math.cos(w0), al = Math.sin(w0) / (2 * Math.SQRT1_2), a0 = 1 + al;
    const hpk = 1 / (1 + 2 * Math.PI * 5 / rate);
    const b0 = (1 - cw) / 2 / a0, b1 = (1 - cw) / a0, b2 = b0, c1 = -2 * cw / a0, c2 = (1 - al) / a0;
    for (let i = 0; i < n; i++) {
      let sl = 0, sr = 0;
      for (let c = 0; c < 4; c++) {
        if (!this.on[c]) continue;
        const s = (this.cur[c] * this.vol[c]) / (128 * 64);
        if (c === 0 || c === 3) sl += s; else sr += s;
        this.phase[c] += step;
        const p = Math.max(113, this.per[c] || 0x10000);
        while (this.phase[c] >= p) { this.phase[c] -= p; this.fetch(c); }
      }
      let ol = sl * HEADROOM, or = sr * HEADROOM;
      if (this.filters) {
        const f = this.fl; f[0] += a1 * (ol - f[0]); f[1] += a1 * (or - f[1]); ol = f[0]; or = f[1];
        if (!this.led) {
          const q = this.bq[0], u = this.bq[1];
          const yl = b0 * ol + b1 * q[0] + b2 * q[1] - c1 * q[2] - c2 * q[3]; q[1] = q[0]; q[0] = ol; q[3] = q[2]; q[2] = yl; ol = yl;
          const yr = b0 * or + b1 * u[0] + b2 * u[1] - c1 * u[2] - c2 * u[3]; u[1] = u[0]; u[0] = or; u[3] = u[2]; u[2] = yr; or = yr;
        }
      }
      if (this.filters) {
        const h = this.hp, k = hpk;
        const yl = k * (h[1] + ol - h[0]); h[0] = ol; h[1] = yl; ol = yl;
        const yr = k * (h[3] + or - h[2]); h[2] = or; h[3] = yr; or = yr;
      }
      l[at + i] = ol; r[at + i] = or;
    }
  }
}

// ------------------------------------------------------------------------------------------------------------- the stream
export type MusicCmd = { at: number; op: 'start'; off: number } | { at: number; op: 'stop' } | { at: number; op: 'fade' };
/**
 * The game's music as a shell stream source: commands are posted in vertical blanks of the title's own clock (`at`), the player runs on the timeline against them, the
 * register writes drive `Paula`, and `render` produces the PCM the audio service schedules. When the audio has fallen behind the title's clock (`syncTo`, e.g. audio unlocked
 * late) by more than `maxLagMs`, the gap is run silently so the music and the picture stay together; when it is ahead by more than `maxAheadMs` (the picture paused or
 * hidden) it renders silence until the clock catches up.
 */
export class BcMusic implements StreamSource {
  readonly player: MedPlayer; readonly line: MusicTimeline; readonly paula: Paula;
  private readonly cmds: MusicCmd[] = [];
  /** the audio position in vertical blanks (fractional) and the start of the running song in vertical blanks */
  pos = 0; private songAt = -1;
  private target = 0; private synced = false;
  maxLagMs = 400;
  /** how far the audio may run ahead of the title's clock before it holds (silence) for it: a paused or hidden picture pauses the music */
  maxAheadMs = 600;
  readonly vbMs: number;
  /** a log of what ran (debug) */
  readonly log: string[] = [];
  constructor(chip: Uint8Array, hz: 50 | 60 = 50) {
    this.player = new MedPlayer(chip, hz); this.line = new MusicTimeline(this.player); this.paula = new Paula(this.player.chip, hz);
    this.vbMs = 1000 / hz;
  }
  post(c: MusicCmd) { this.cmds.push(c); this.cmds.sort((a, b) => a.at - b.at); }
  /** the title's clock, in vertical blanks */
  syncTo(vb: number) { this.target = vb; this.synced = true; }
  private apply() { for (const w of this.player.take()) this.paula.write(w); }
  /** run everything up to vertical blank `vb` (fractional), commands at their blank, ticks between */
  private advance(vb: number) {
    for (;;) {
      const c = this.cmds[0];
      const lim = c && c.at <= vb ? c.at : vb;
      if (this.songAt >= 0) this.line.runTo((lim - this.songAt) * this.line.E, () => this.apply());
      if (!c || c.at > vb) break;
      this.cmds.shift();
      if (c.op === 'start') { this.songAt = c.at; this.line.start(c.off); this.log.push(`start ${c.off.toString(16)} @${c.at}`); }
      else if (c.op === 'stop') { this.player.stop(); this.songAt = -1; this.log.push(`stop @${c.at}`); }
      else this.player.fadeFrame();
      this.apply();
    }
  }
  render(l: Float32Array, r: Float32Array, rate: number) {
    const lagVb = this.target - this.pos;
    if (lagVb * this.vbMs > this.maxLagMs) { this.advance(this.target); this.pos = this.target; }
    if (this.synced && -lagVb * this.vbMs > this.maxAheadMs) { l.fill(0); r.fill(0); return; }
    const n = l.length, perVb = (rate * this.vbMs) / 1000;
    let i = 0;
    while (i < n) {
      this.advance(this.pos);
      // the slice ends at the next tick or command (writes land on their own output frame)
      const nextVb = Math.min(this.cmds[0]?.at ?? Infinity, this.songAt >= 0 ? this.songAt + this.line.nextTickVb : Infinity);
      const k = Math.max(1, Math.min(n - i, Math.ceil((nextVb - this.pos) * perVb)));
      this.paula.render(l, r, i, k, rate);
      this.pos += k / perVb; i += k;
    }
    this.advance(this.pos);
  }
}
