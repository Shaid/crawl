/**
 * Black Crypt (Amiga) epilogue player: a port of the bcdfu overlay's main routine (hunk 0 +0x0000..+0x0246, game-rules section 24), run on the user's own `bcdfu` and `bcdfv`.
 * The game hands over to this overlay after FORCEHAMMER (A4+0x1E88 = 3, message 9 to the BCMain port): it reads bcdfv block by block, fades the congratulations screen in and out,
 * dissolves the ten narrated panels into the picture frame and types their text, flashes and ruins the crypt in time with the music, scrolls the credits and waits for a click.
 *
 * The port keeps the overlay's own memory layout: `buf` is the bitmap buffer the caller passes (+20 of its structure): six 8,000-byte planes of a 320 x 200 screen at +0, the bcdfv
 * read / scratch areas at +0xBB80, +0xEA60, +0x11940 (the saved text panel), +0x17700 and the font at +0x1A5E0. The blitter is emulated on the buffer (ascending mode only, which is
 * all the overlay uses). Every wait the original makes is a `yield`: 't' = one vertical blank (WaitTOF, or one pass of a busy-wait loop), after which the overlay's level-3
 * handler runs (`irq`: the click flag from either mouse button, the countdown timer); 'b' = WaitBOVP (the dissolve's per-step wait, no interrupt); 'c' = the music cue wait
 * (+0xAF0); 'm1' / 'm3' / 'm4' / 'm5' = the MED music calls (start song A / B / C, stop). The sequence of waits with the screen and palette hashed at each is harness-diffed
 * against the real overlay (`rules_oracle/oracle_ending.c`, `vectors_ending.json.gz`, `ending.test.ts`).
 *
 * Palettes, the narration records and the dissolve / slide tables are read from the user's bcdfu at their hunk offsets; the pictures and font come from bcdfv. Nothing of the
 * game's text, art or music is in this file. The music calls and the fade frames go out through `EndingClock.onMusic` (played by music.ts, the port of the overlay's MED player,
 * game-rules 30); the cue points are `SONG_C_CUES` (harness, the player run for real; music.test.ts checks the port gives the same).
 */

export const BCDFU_SIZE = 141388, BCDFV_SIZE = 191917;
/** file offset of hunk 0's first byte (the hunk header is 0x24 bytes): hunk offsets below are the disassembly's */
const H0 = 0x24;
const PAL = { congrats: 0x388, a: 0x3c8, b: 0x408, c: 0x448, d: 0x488, e: 0x4c8, crypt: 0x508, flash: 0x548, ruin: 0x588 } as const;
/** the ten narration records (+0x5C8 ..), each `[column, row, text, 0]...` ended by a byte >= 0x80 */
const TEXT = [0x5c8, 0x64a, 0x6bb, 0x708, 0x723, 0x743, 0x75e, 0x77b, 0x809, 0x853];
const DISSOLVE_OFFS = 0xfec, DISSOLVE_MASK = 0x102c, DISSOLVE_SIZE = 0x104c, SLIDE_ROWS = 0x109a;
/** the nine panel pages after the first (+0x0FE .. +0x19C): palette, narration, the size of the NEXT panel's bcdfv block (read while this page waits) */
const PAGES: [keyof typeof PAL, number, number][] = [['a', 0, 0x2a6b], ['a', 1, 0x26e5], ['a', 2, 0x279c], ['c', 3, 0x1ad2], ['c', 4, 0x2074], ['e', 5, 0x1d80], ['c', 6, 0x2688], ['b', 7, 0x266e], ['d', 8, 0x267d]];

/** bcdfv blocks the overlay reads, in order, and where (buffer offsets) */
const S = { screen: 0, read: 0xbb80, panelIn: 0xea60, save: 0x11940, frameIn: 0x17700, font: 0x1a5e0 } as const;

/**
 * The music cue +0xAF0 spins until the command byte of track 3 (player channel structure +0x14D4, byte +4) is 0x0F. Song C (+0x1D4C, started before the crypt fades in) runs at
 * CIA-B timer 31,333 (PAL, 709,379 Hz E clock) / 31,621 (NTSC, 715,909 Hz): one player tick per 44.17 ms either way. Ticks counted from 0 (the first timer interrupt, one period after
 * the start); the byte is 0x0F during these tick ranges, and the song repeats every 324 ticks. Harness: `oracle_ending music` runs the overlay's song start and its player tick for real.
 */
export const SONG_C_CUES: [number, number][] = [[30, 36], [120, 126], [168, 180], [222, 324]];
export const SONG_C_LOOP = 324;
export const MUSIC_TICK_MS = { PAL: 31333 / 709.379, NTSC: 31621 / 715.909 };

export type EndingWait = 't' | 'b' | 'c' | 'm1' | 'm3' | 'm4' | 'm5';
type Gen = Generator<EndingWait, void, void>;
export interface EndingFiles { bcdfu: Uint8Array; bcdfv: Uint8Array }

/** the user's two files, size-checked and the hunk header of bcdfu (HUNK_HEADER, two hunks, code hunk of 0x2034 bytes) */
export function endingFilesOk(f: Partial<EndingFiles>): f is EndingFiles {
  const u = f.bcdfu, v = f.bcdfv;
  if (!u || !v || u.length !== BCDFU_SIZE || v.length !== BCDFV_SIZE) return false;
  const l = (o: number) => ((u[o] << 24) | (u[o + 1] << 16) | (u[o + 2] << 8) | u[o + 3]) >>> 0;
  return l(0) === 0x3f3 && l(8) === 2 && l(0x14) === 0x2034 / 4;
}

export class EndingPlayer {
  /** the bitmap buffer (+20 of the caller's structure): planes 0-5 of the screen at 0, 8,000 bytes each, then the overlay's scratch */
  readonly buf = new Uint8Array(0x20000);
  /** the colours the display shows: the last LoadRGB4's 32 words */
  readonly pal = new Uint16Array(32);
  /** the fade's working copy (+0x348, LAB_0006) */
  private work = new Uint16Array(32);
  /** +38(A5) the countdown, +40(A5) the click flag, +32(A5) "the picture is up" */
  timer = 0; click = 0; shown = 0;
  /** level-3 interrupts so far (the input scripts count in these) */
  vbn = 0;
  /** mouse buttons: sampled by the vertical-blank handler (`irq`) */
  button: (vbn: number) => boolean = () => false;
  done = false;
  /** bumped by every write to the buffer or the shown palette (lets a caller skip re-hashing / re-drawing an unchanged picture) */
  rev = 0;
  private vpos = 0;
  private readonly unit: number;
  private readonly it: Generator<EndingWait, void, void>;

  private readonly f: EndingFiles;
  readonly hz: 50 | 60;
  constructor(f: EndingFiles, hz: 50 | 60 = 50) {
    this.f = f; this.hz = hz;
    this.unit = Math.floor(hz / 10);
    this.it = this.main();
  }
  /** run to the next wait; null once the overlay has returned */
  next(): EndingWait | null {
    if (this.done) return null;
    const r = this.it.next();
    if (r.done) { this.done = true; return null; }
    return r.value;
  }
  /** the vertical-blank handler +0xEEA: either button sets the click flag; a running countdown counts down */
  irq() {
    if (this.button(this.vbn)) this.click = 1;
    this.vbn++;
    if (this.timer) this.timer = (this.timer - 1) & 0xffff;
  }
  /** the picture as RGBA (320 x 200): six planes, extra half-brite (index 32-63 = colour index - 32 at half brightness) */
  rgba(out = new Uint8ClampedArray(320 * 200 * 4)): Uint8ClampedArray {
    const b = this.buf, rgb: number[][] = [];
    for (let i = 0; i < 64; i++) { const w = this.pal[i & 31], s = i >= 32 ? 1 : 0; rgb.push([((w >> 8) & 15) >> s, ((w >> 4) & 15) >> s, (w & 15) >> s].map(n => n * 17)); }
    for (let y = 0; y < 200; y++) for (let xb = 0; xb < 40; xb++) {
      const o = y * 40 + xb;
      for (let bit = 7; bit >= 0; bit--) {
        let ix = 0;
        for (let p = 0; p < 6; p++) ix |= ((b[p * 8000 + o] >> bit) & 1) << p;
        const q = (y * 320 + xb * 8 + 7 - bit) * 4, c = rgb[ix];
        out[q] = c[0]; out[q + 1] = c[1]; out[q + 2] = c[2]; out[q + 3] = 255;
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------------------------- the main routine (+0x0000)
  private *main(): Gen {
    this.clear(0, 96000);                                   // +0xA32
    this.read(0x4eb0, S.read); this.rle(S.read, S.screen);   // +0xB3E congratulations, planes 0-3
    yield* this.fadeIn(PAL.congrats);
    yield 'm1';
    this.setTimer(200);
    this.read(0x5067, S.frameIn); this.rle(S.frameIn, S.read);   // +0xBD0 the picture frame, 48,000 bytes
    this.click = 0;
    yield* this.waitTimerOrClick();
    yield* this.fadeOut();
    this.buf.copyWithin(S.screen, S.read, S.read + 48000); this.rev++;   // +0xC32
    this.clear(S.frameIn, 0x555 * 16);                   // +0xCC2
    this.read(0xb10, S.font);                                 // +0xC0C
    this.read(0x2500, S.panelIn); this.rle(S.panelIn, S.read);   // +0xC4E panel 1
    yield* this.fadeIn(PAL.a);
    for (const [p, t, next] of PAGES) yield* this.page(PAL[p], TEXT[t], next);
    this.load(PAL.d);
    yield* this.dissolve(S.read);
    yield* this.type(TEXT[9]);
    this.saveText();
    this.setTimer(120); this.click = 0;
    yield* this.waitTimerOrClick();
    yield* this.dissolve(S.frameIn);
    yield* this.slide();
    yield* this.fadeOut();
    yield* this.musicFade();
    yield 'm5';
    this.clear(0, 96000);
    this.read(0x6754, S.read); this.rle(S.read, S.screen);    // +0xB74 the crypt, planes 0-4
    this.read(0x678c, S.read);                                 // +0xBAA the ruin, kept packed
    yield 'm4';
    yield* this.fadeIn(PAL.crypt);
    yield 'c'; yield* this.flash();
    yield 'c'; yield* this.flash();
    yield 'c'; yield* this.ruin();
    yield 'c';
    yield 'm5';
    this.setTimer(5); yield* this.waitTimer();
    yield 'm3';
    this.read(0xa81, S.panelIn); this.rle(S.panelIn, S.read);  // +0xC86 the credits, one plane
    yield* this.credits();
    if (this.shown) yield* this.fadeOut();
    yield* this.musicFade();
    yield 'm5';
  }
  /** +0x9A8: one narrated page; the next panel is read while this one waits (12 s or a click) */
  private *page(pal: number, text: number, next: number): Gen {
    this.load(pal);
    yield* this.dissolve(S.read);
    yield* this.type(text);
    this.saveText();
    this.setTimer(120);
    this.read(next, S.panelIn); this.rle(S.panelIn, S.read);
    this.click = 0;
    yield* this.waitTimerOrClick();
    yield* this.dissolve(S.frameIn);
    yield* this.slide();
  }

  // ---------------------------------------------------------------------------------------------------------------- timing
  private setTimer(n: number) { this.timer = (n * this.unit) & 0xffff; }   // +0xA68: tenths of a second (VBlankFrequency / 10 per unit)
  private *tof(): Generator<EndingWait, void, void> { yield 't'; this.irq(); }
  private *waitTimer(): Gen { while (this.timer) yield* this.tof(); }   // +0xA72
  private *waitTimerOrClick(): Gen { while (this.timer && !this.click) yield* this.tof(); }   // +0xA7A
  /** +0xA88: the music fade, 106 frames (the channel volumes only): WaitTOF, then the fade body (music.ts `fadeFrame`, called through `musicFadeFrame`) */
  private *musicFade(): Gen { for (let i = 0; i < 106; i++) { yield* this.tof(); this.musicFadeFrame(); } }
  /** the music fade's body for one frame (the remake's music player hooks it; the wait sequence does not depend on it) */
  musicFadeFrame: () => void = () => undefined;

  // ---------------------------------------------------------------------------------------------------------------- palette
  private palAt(off: number): number[] { const u = this.f.bcdfu, o = H0 + off; return Array.from({ length: 32 }, (_, i) => (u[o + 2 * i] << 8) | u[o + 2 * i + 1]); }
  /** +0xD76 LoadRGB4 straight from the table (the working copy is not touched) */
  private load(off: number) { this.pal.set(this.palAt(off)); this.rev++; }
  /** +0xD88: 16 steps, two frames each, every gun one nibble towards the target (up) */
  private *fadeIn(off: number): Gen {
    const t = this.palAt(off);
    for (let s = 0; s < 16; s++) { yield* this.tof(); yield* this.tof(); this.step(t, +1); this.pal.set(this.work); this.rev++; }
    this.shown = 1;
  }
  /** +0xDCE: the same towards the target, down (the crypt's ruin out of white) */
  private *fadeDown(off: number): Gen {
    const t = this.palAt(off);
    for (let s = 0; s < 16; s++) { yield* this.tof(); yield* this.tof(); this.step(t, -1); this.pal.set(this.work); this.rev++; }
    this.shown = 1;
  }
  /** +0xD02: 16 steps to black */
  private *fadeOut(): Gen {
    for (let s = 0; s < 16; s++) {
      yield* this.tof(); yield* this.tof();
      for (let i = 0; i < 32; i++) { const w = this.work[i]; let r = w & 0xf00, g = w & 0xf0, b = w & 0xf; if (r) r -= 0x100; if (g) g -= 0x10; if (b) b -= 1; this.work[i] = r | g | b; }
      this.pal.set(this.work); this.rev++;
    }
    this.shown = 0;
  }
  /** +0xE14 / +0xE64: each gun that differs from the target moves one step (the direction is fixed by the caller, not checked) */
  private step(t: number[], d: 1 | -1) {
    for (let i = 0; i < 32; i++) {
      const w = this.work[i], v = t[i]; let r = w & 0xf00, g = w & 0xf0, b = w & 0xf;
      if (r !== (v & 0xf00)) r = (r + d * 0x100) & 0xffff;
      if (g !== (v & 0xf0)) g = (g + d * 0x10) & 0xffff;
      if (b !== (v & 0xf)) b = (b & 0xff00) | ((b + d) & 0xff);
      this.work[i] = (r | g | b) & 0xffff;
    }
  }
  /** +0x9E6: the lightning, the bright crypt palette for 0.2 s, then the crypt's for 0.5 s */
  private *flash(): Gen { this.load(PAL.flash); this.setTimer(2); yield* this.waitTimer(); this.load(PAL.crypt); this.setTimer(5); yield* this.waitTimer(); }
  /** +0xEB4: white, the ruin unpacked over planes 0-3, plane 4 cleared, then down from white to the ruin's colours */
  private *ruin(): Gen {
    this.work.fill(0xfff); this.pal.set(this.work); this.rev++;
    this.rle(S.read, S.screen);
    this.clear(0x7d00, 8000);
    yield* this.fadeDown(PAL.ruin);
  }

  // ---------------------------------------------------------------------------------------------------------------- file, unpack
  private read(n: number, at: number) { const v = this.f.bcdfv, m = Math.min(n, v.length - this.vpos); this.buf.set(v.subarray(this.vpos, this.vpos + m), at); this.vpos += m; this.rev++; }
  private clear(at: number, n: number) { this.buf.fill(0, at, at + n); this.rev++; }
  /** +0xCE0: control byte 0 ends; odd = (c >> 1) literal bytes, even = the next byte (c >> 1) times (a count of 0 is 65,536, as DBF makes it) */
  private rle(src: number, dst: number) {
    const b = this.buf; this.rev++;
    for (;;) {
      const c = b[src++]; if (c === 0) return;
      const n = (((c >> 1) - 1) & 0xffff) + 1;
      if (c & 1) { for (let i = 0; i < n; i++) b[dst++] = b[src++]; }
      else { const v = b[src++]; for (let i = 0; i < n; i++) b[dst++] = v; }
    }
  }

  // ---------------------------------------------------------------------------------------------------------------- text
  /** +0x8E2: records [column, row, text, 0] until a byte with bit 7; each character drawn (+0x93E), then three frames */
  private *type(off: number): Gen {
    const u = this.f.bcdfu; let p = H0 + off;
    for (;;) {
      const col0 = u[p++]; if (col0 & 0x80) return;
      const row = u[p++]; let col = col0;
      for (let ch = u[p++]; ch !== 0; ch = u[p++]) { this.glyph(col, row, ch); col = (col + 1) & 0xffff; yield* this.tof(); yield* this.tof(); yield* this.tof(); }
    }
  }
  /** +0x93E: an 8 x 8 glyph, six planes, written over whatever is there (48 bytes per glyph from ' ') */
  private glyph(col: number, row: number, ch: number) {
    const sx = (v: number) => ((v & 0xffff) << 16) >> 16;
    const at = sx(row * 40 + col), g = S.font + sx(((ch - 0x20) & 0xffff) * 0x30); this.rev++;
    for (let p = 0; p < 6; p++) for (let r = 0; r < 8; r++) this.buf[p * 8000 + at + 40 * r] = this.buf[g + p * 8 + r];
  }
  /** +0x1140: the text panel (256 x 55 at x 32, row 135) copied out, all six planes */
  private saveText() {
    this.rev++;
    for (let p = 0; p < 6; p++) for (let r = 0; r < 55; r++) this.buf.copyWithin(S.save + p * 1760 + r * 32, p * 8000 + 5404 + r * 40, p * 8000 + 5404 + r * 40 + 32);
  }
  /** +0x106C: the saved panel drawn lower and lower, one frame per row of the table (+0x109A), clipped at the panel's bottom */
  private *slide(): Gen {
    const u = this.f.bcdfu;
    for (let p = H0 + SLIDE_ROWS; ; p += 2) {
      yield* this.tof();
      const row = (u[p] << 8) | u[p + 1]; if (!row) return;
      // +0x10C6: A -> D, 16 words, D modulo 8, height 55 - (row - 0x87)
      const h = ((55 - (row - 0x87)) << 6) + 0x10;
      this.setBlit({ con0: 0x09f0, con1: 0, amod: 0, dmod: 8 });
      for (let pl = 0; pl < 6; pl++) this.blit({ a: S.save + pl * 1760, d: pl * 8000 + ((row * 40 + 4) & 0xffff), size: h & 0xffff });
    }
  }
  /** +0xF38: 16 steps (one WaitBOVP each) of six blits through a 4 x 4 pattern: every fourth row, one pixel in four; the source is the panel (+0xBB80) or the cleared area (+0x17700) */
  private *dissolve(src: number): Gen {
    const u = this.f.bcdfu, w = (o: number) => (u[H0 + o] << 8) | u[H0 + o + 1];
    for (let s = 0; s < 16; s++) {
      yield 'b';
      const size = w(DISSOLVE_SIZE + 2 * s), dst = w(DISSOLVE_OFFS + 4 * s), so = w(DISSOLVE_OFFS + 4 * s + 2);
      this.setBlit({ con0: 0x07ca, con1: 0, amod: 0, bmod: 60, cmod: 140, dmod: 140, adat: w(DISSOLVE_MASK + 2 * s) });
      for (let p = 0; p < 6; p++) this.blit({ b: src + p * 1980 + so, c: p * 8000 + dst, d: p * 8000 + dst, size });
    }
  }
  /** +0x1218: the credits (one plane, 240 x 153) scrolled up through plane 4 from row 199, one row per six frames; a click ends it, else it waits for one at the end */
  private *credits(): Gen {
    this.click = 0;
    let d2 = 199;
    for (;;) {
      for (let i = 0; i < 6; i++) yield* this.tof();
      this.creditBlit(d2);
      d2 = ((d2 - 1) << 16) >> 16;
      if (this.click) return;
      if (d2 === -153) break;
    }
    while (!this.click) yield* this.tof();   // +0x1270
  }
  /** +0x1178: A shifted right 5, A -> D, 15 words, D modulo 10, into plane 4 (+0x7D00), clipped at the top and the bottom */
  private creditBlit(d0: number) {
    let src = 0, dst: number, size: number;
    if (d0 < 0) { const n = -d0; src = n * 30; size = (((0x99 - n) << 6) + 0xf) & 0xffff; dst = 4; }
    else { size = d0 >= 0x30 ? (((0x99 - (d0 - 0x2f)) << 6) + 0xf) & 0xffff : 0x264f; dst = (d0 * 40 + 4) & 0xffff; }
    this.setBlit({ con0: 0x59f0, con1: 0x5000, amod: 0, dmod: 10 });
    this.blit({ a: S.read + src, d: 0x7d00 + dst, size });
  }

  // ---------------------------------------------------------------------------------------------------------------- the blitter (ascending mode), registers latched like the chip's
  private bl = { con0: 0, con1: 0, amod: 0, bmod: 0, cmod: 0, dmod: 0, adat: 0, bdat: 0, cdat: 0, afwm: 0xffff, alwm: 0xffff };
  private setBlit(r: Partial<EndingPlayer['bl']>) { Object.assign(this.bl, r); }
  private blit(p: { a?: number; b?: number; c?: number; d: number; size: number }) {
    const r = this.bl, buf = this.buf, rd = (o: number) => (buf[o] << 8) | buf[o + 1]; this.rev++;
    let h = p.size >> 6, w = p.size & 63; if (!h) h = 1024; if (!w) w = 64;
    const ash = r.con0 >> 12, bsh = r.con1 >> 12, lf = r.con0 & 0xff;
    const useA = (r.con0 & 0x800) !== 0, useB = (r.con0 & 0x400) !== 0, useC = (r.con0 & 0x200) !== 0, useD = (r.con0 & 0x100) !== 0;
    let ap = p.a ?? 0, bp = p.b ?? 0, cp = p.c ?? 0, dp = p.d;
    let aold = 0, bold = 0;   // hyp: the shifters start empty at each blit (the credits' right margin is blank, so only the first credits blit could see a difference)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let a = useA ? rd(ap) : r.adat; if (useA) ap += 2;
        const b = useB ? rd(bp) : r.bdat; if (useB) bp += 2;
        const c = useC ? rd(cp) : r.cdat; if (useC) cp += 2;
        if (x === 0) a &= r.afwm; if (x === w - 1) a &= r.alwm;
        const as = ((((aold << 16) | a) >>> ash) & 0xffff); aold = a;
        const bs = ((((bold << 16) | b) >>> bsh) & 0xffff); bold = b;
        let d = 0;
        for (let m = 0; m < 8; m++) if (lf & (1 << m)) d |= ((m & 4) ? as : ~as) & ((m & 2) ? bs : ~bs) & ((m & 1) ? c : ~c);
        if (useD) { buf[dp] = (d >> 8) & 0xff; buf[dp + 1] = d & 0xff; }
        dp += 2;
      }
      if (useA) ap += (r.amod << 16) >> 16; if (useB) bp += (r.bmod << 16) >> 16; if (useC) cp += (r.cmod << 16) >> 16; dp += (r.dmod << 16) >> 16;
    }
  }
}

/** FNV-1a 32 (the oracle's screen / palette hash) */
export function fnv1a(b: Uint8Array): number { let h = 0x811c9dc5; for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; }

/**
 * The oracle's trace format, from the port: the waits in order, run-length coded while neither the screen (the first 48,000 bytes) nor the palette changes ("t<n>", "b<n>"), a changed
 * state as "T<screen>.<palette>" / "B..." (8 hex digits each), "m<k>" for the music calls, "c" for the cue wait, "x<n>" at the end (n = interrupts). `press` = [from, to) interrupt ranges.
 */
export function endingTrace(f: EndingFiles, hz: 50 | 60, press: [number, number][], limit = 1e6): string {
  const p = new EndingPlayer(f, hz); p.button = v => press.some(([a, b]) => v >= a && v < b);
  const out: string[] = []; let runK = '', runN = 0, lastS = 0, lastP = 0;
  const flush = () => { if (runN) { out.push(runK + runN); runN = 0; } };
  const palBytes = new Uint8Array(64); let seen = -1, s = 0, q = 0;
  for (let n = 0; n < limit; n++) {
    const w = p.next();
    if (w === null) break;
    if (w === 't' || w === 'b') {
      if (p.rev !== seen) { seen = p.rev; for (let i = 0; i < 32; i++) { palBytes[2 * i] = p.pal[i] >> 8; palBytes[2 * i + 1] = p.pal[i] & 0xff; } s = fnv1a(p.buf.subarray(0, 48000)); q = fnv1a(palBytes); }
      if (s !== lastS || q !== lastP) { flush(); out.push(`${w.toUpperCase()}${s.toString(16).padStart(8, '0')}.${q.toString(16).padStart(8, '0')}`); lastS = s; lastP = q; }
      else { if (runN && runK !== w) flush(); runK = w; runN++; }
    } else { flush(); out.push(w); }
  }
  flush(); out.push(`x${p.vbn}`);
  return out.join(' ');
}

/**
 * Real-time driver for the shell: one `advance(dtMs)` per animation frame. A 't' wait is one vertical blank (20 ms PAL / 16.7 ms NTSC). 'b' (WaitBOVP, the dissolve steps):
 * hyp, three steps per frame (each step's six blits take about 26 raster lines on an A500; the steps run in the 68 lines between the picture's bottom and the next frame).
 * 'c' (the music cue): the music clock starts at 'm4' and runs on vertical blanks; the cue holds until song C's tick is inside a `SONG_C_CUES` range (harness for the ranges, the
 * coupling of the 44.17 ms player tick to the frame clock is code). The mouse buttons are sampled by the player's own handler at each vertical blank.
 */
export class EndingClock {
  readonly player: EndingPlayer;
  held = false;
  private acc = 0; private vb = 0; private m4At = -1; private cueUntil = -1; private bovp = 0;
  readonly vbMs: number;
  readonly region: 'PAL' | 'NTSC';
  /** the music calls as they run, with the vertical blank they run at: 'm1' / 'm3' / 'm4' start song A / B / C, 'm5' stops, 'fade' = one frame of the music fade */
  onMusic: ((ev: 'm1' | 'm3' | 'm4' | 'm5' | 'fade', vb: number) => void) | null = null;
  constructor(files: EndingFiles, region: 'PAL' | 'NTSC' = 'PAL') {
    this.region = region;
    this.player = new EndingPlayer(files, region === 'PAL' ? 50 : 60);
    this.player.button = () => this.held;
    this.player.musicFadeFrame = () => this.onMusic?.('fade', this.vb);
    this.vbMs = region === 'PAL' ? 20 : 1000 / 60;
  }
  get done() { return this.player.done; }
  /** vertical blanks of real time so far (the music's clock) */
  get frames() { return this.vb; }
  /** vertical blanks to hold at a cue reached `vb` frames after song C started (0 when the cue byte is already up) */
  static cueWait(sinceStartVb: number, vbMs: number, tickMs: number): number {
    const t = sinceStartVb * vbMs;
    const ticked = Math.floor(t / tickMs);            // ticks 0 .. ticked-1 have run (tick k at (k + 1) * tickMs)
    const cur = ticked - 1;
    const inCue = (k: number) => { const m = ((k % SONG_C_LOOP) + SONG_C_LOOP) % SONG_C_LOOP; return SONG_C_CUES.some(([a, b]) => m >= a && m < b); };
    if (cur >= 0 && inCue(cur)) return 0;
    for (let k = cur + 1; k < cur + 1 + SONG_C_LOOP * 2; k++) if (inCue(k)) return Math.max(0, Math.ceil(((k + 1) * tickMs - t) / vbMs));
    return 0;
  }
  advance(dtMs: number) {
    this.acc += dtMs;
    while (this.acc >= this.vbMs && !this.player.done) { this.acc -= this.vbMs; this.frame(); }
  }
  /** one vertical blank of real time */
  private frame() {
    this.vb++;
    if (this.cueUntil >= 0) { if (this.vb < this.cueUntil) { this.player.irq(); return; } this.cueUntil = -1; }
    for (let guard = 0; guard < 100000; guard++) {
      const w = this.player.next();
      if (w === null) return;
      if (w === 't') return;
      if (w === 'b') { if (++this.bovp % 3 === 0) return; continue; }
      if (w === 'm4') this.m4At = this.vb;
      if (w === 'm1' || w === 'm3' || w === 'm4' || w === 'm5') { this.onMusic?.(w, this.vb); continue; }
      if (w === 'c') {
        const n = this.m4At < 0 ? 0 : EndingClock.cueWait(this.vb - this.m4At, this.vbMs, MUSIC_TICK_MS[this.region]);
        if (n > 0) { this.cueUntil = this.vb + n; this.player.irq(); return; }
        continue;
      }
    }
  }
}
