/**
 * Black Crypt's intro (game-rules 31): a port of the bcdfq overlay's entry routine (hunk 0 + 0), the first thing BlackCrypt runs (`LAB_0043(bcdfq)` before its main menu
 * `LAB_001C`), on the user's bcdfq / bcdfr. What the entry does, in order (the waits are WaitTOF = one vertical blank, or a busy-wait loop that the CIA-B interrupt ends):
 *
 *   start the title song (+0x11B6: the MED player, `music.ts`; its CIA-B tick entry +0xAD2 first sets the skip flag +0x24(A5) while the left button is down and counts the
 *   intro timer +0x22(A5) down to 0, then plays); sprite DMA off (no mouse pointer during the intro)
 *   read the Raven logo (bcdfr, 8 chunks of 4,000 bytes) into the scratch (+0xBB80); clear the screen, copy 32,000 bytes (planes 0-3); fade in to the logo palette
 *   timer = 500 ticks; read the title (12 chunks, 48,000 bytes); wait until the timer runs out or the skip flag; fade out; copy the title; fade in to its palette
 *   timer = 165; read the banner (4 chunks of 2,640 bytes: 320 x 44, 6 planes of 1,760 bytes); wait; the dissolve +0x60C: 16 steps of 2 WaitTOFs, each blitting one row
 *   phase (every fourth row: 11 rows) of all 6 planes through a pattern word (minterm 0xCA with A = the pattern: D = pattern ? banner : screen) at the table's offsets
 *   read the plot text (48,000 bytes); wait for the skip flag (no timeout); fade out; copy it; fade in to its palette; clear the flag; wait for it again
 *   the end (also reached at once from every skip check): close bcdfr; fade out if a palette is up (+0x20(A5)); the music fade +0x314 (106 WaitTOFs, each track volume
 *   -2, the body of the epilogue's +0xA88); stop the song (+0x11DE); sprite DMA on; return
 * Fades (+0x4FE out, +0x572 in): 16 steps of 2 WaitTOFs, each gun of the working palette (+0x222, 32 words) -1 (down to 0) or +1 when it differs from the target (no
 * direction check, the byte add of the menu screen's fade), LoadRGB4 of 32 colours. A skip during a file read stops the read after its chunk (not visible: the code goes to
 * the end at the next check).
 * Harness: `rules_oracle/oracle_intro.c` runs the entry whole (`make_vectors_intro.py` -> `vectors_intro.json.gz`; `intro.test.ts`): every wait, the screen and palette hashes.
 * Every table (palettes, chunk sizes, dissolve offsets and patterns, timer values, copy sizes, the fade count) is read from the user's bcdfq at the places the code points to
 * (`parseIntro`, instruction-checked); the pictures from the user's bcdfr. Nothing of the game is in this file.
 */
import { fnv1a } from './ending';
import { readHunks, MedPlayer, MusicTimeline, ECLOCK } from './music';

export interface IntroExe {
  code: Uint8Array;
  /** target palettes (32 words read each, as LoadRGB4 32) for the logo, the title, the plot text; the working palette */
  pal: [number, number, number]; work: number;
  /** the two timer values (ticks) */
  timers: [number, number];
  /** bcdfr chunk tables: logo, title, banner (byte counts), and the plot read */
  chunks: [number[], number[], number[]]; plot: number;
  /** bytes the two copies move: the logo (planes 0-3) and a whole screen */
  logoCopy: number; screenCopy: number;
  /** the dissolve: (dest offset, source offset) word pairs and the pattern words, 16 steps */
  wipePairs: number; wipePats: number;
  /** WaitTOFs of the music fade */
  musicFade: number;
  /** the song (MMD0 offset in the chip hunk) and the chip hunk */
  chip: Uint8Array; song: number;
}

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const _ = null;
function findAll(b: Uint8Array, pat: (number | null)[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + pat.length <= b.length; i += 2) { let ok = true; for (let k = 0; k < pat.length; k++) if (pat[k] !== null && b[i + k] !== pat[k]) { ok = false; break; } if (ok) out.push(i); }
  return out;
}
const one = (b: Uint8Array, pat: (number | null)[]) => { const m = findAll(b, pat); if (m.length !== 1) throw new Error(`bcdfq: pattern found ${m.length} times`); return m[0]; };
const rel = (c: Uint8Array, at: number) => at + s16(c, at);   // a d16(PC) operand at `at`

/** locate the intro's tables in the user's bcdfq; null when the file is not the one the port knows */
export function parseIntro(file: Uint8Array): IntroExe | null {
  const h = readHunks(file); if (!h || h.length !== 2) return null;
  const c = h[0].data, chip = h[1].data;
  try {
    // LEA pal(PC),A0; BSR.W fadeIn; MOVE.W #n,34(A5)   (the logo)
    const a = one(c, [0x41, 0xfa, _, _, 0x61, 0x00, _, _, 0x3b, 0x7c, _, _, 0x00, 0x22]);
    // LEA pal(PC),A0; BSR.W fadeIn; TST.W 36(A5); BNE.S; MOVE.W #n,34(A5)   (the title)
    const b = one(c, [0x41, 0xfa, _, _, 0x61, 0x00, _, _, 0x4a, 0x6d, 0x00, 0x24, 0x66, _, 0x3b, 0x7c, _, _, 0x00, 0x22]);
    // LEA pal(PC),A0; BSR.W fadeIn; CLR.W 36(A5)   (the plot text)
    const p = one(c, [0x41, 0xfa, _, _, 0x61, 0x00, _, _, 0x42, 0x6d, 0x00, 0x24]);
    const fade = rel(c, a + 6);
    if (rel(c, b + 6) !== fade || rel(c, p + 6) !== fade) return null;
    // the fade in: ... MOVEA.L A2,A1; LEA work(PC),A0; MOVEQ #32,D0
    const w = one(c, [0x22, 0x4a, 0x41, 0xfa, _, _, 0x70, 0x20]);
    if (w < fade || w > fade + 0x20) return null;
    // the three chunked reads: ADDA.L #$BB80,A2; LEA table(PC),A3
    const t = findAll(c, [0xd5, 0xfc, 0x00, 0x00, 0xbb, 0x80, 0x47, 0xfa]); if (t.length !== 3) return null;
    const chunks = t.map(o => { const out: number[] = []; for (let q = rel(c, o + 8); u16(c, q); q += 2) out.push(u16(c, q)); return out; }) as [number[], number[], number[]];
    // the plot read: MOVE.L #$BB80,D3 before the Read
    const pr = one(c, [0x26, 0x3c, 0x00, 0x00, _, _, 0x22, 0x2d, 0x00, 0x1c]);
    // the copies: MOVE.W #n,D0 before the loops (LAB_0020: n+1 longs; LAB_001E: n+1 x 16 bytes)
    const lc = one(c, [0x30, 0x3c, _, _, 0x22, 0xd8, 0x51, 0xc8]);
    const sc = one(c, [0x30, 0x3c, _, _, 0x22, 0xd8, 0x22, 0xd8, 0x22, 0xd8, 0x22, 0xd8, 0x51, 0xc8]);
    // the dissolve: LEA pairs(PC),A3; LEA patterns(PC),A4; MOVEQ #15,D4 ... MOVE.W #$02D4,BLTSIZE(A6)
    const d = one(c, [0x47, 0xfa, _, _, 0x49, 0xfa, _, _, 0x78, 0x0f]);
    one(c, [0x3d, 0x7c, 0x02, 0xd4, 0x00, 0x58]); one(c, [0x43, 0xe9, 0x06, 0xe0]); one(c, [0x45, 0xea, 0x1f, 0x40]);
    // the music fade: MOVEM.L D2-D3/A2-A3,-(A7); MOVEQ #n,D2; WaitTOF
    const mf = one(c, [0x48, 0xe7, 0x30, 0x30, 0x74, _, 0x2c, 0x6d, 0x00, 0x08, 0x4e, 0xae, 0xfe, 0xf2]);
    // the song: the start routine's relocated LEA of the module (music.ts reads the same site)
    const songAt = 0x11c6, toChip = new Set(h[0].relocs.filter(r => r.to === 1).flatMap(r => r.offs));
    if (!toChip.has(songAt)) return null;
    const song = ((c[songAt] << 24) | (c[songAt + 1] << 16) | (c[songAt + 2] << 8) | c[songAt + 3]) >>> 0;
    if (String.fromCharCode(...chip.subarray(song, song + 4)) !== 'MMD0') return null;
    return {
      code: c, pal: [rel(c, a + 2), rel(c, b + 2), rel(c, p + 2)], work: rel(c, w + 4),
      timers: [u16(c, a + 10), u16(c, b + 16)], chunks, plot: (u16(c, pr + 2) << 16) | u16(c, pr + 4),
      logoCopy: (u16(c, lc + 2) + 1) * 4, screenCopy: (u16(c, sc + 2) + 1) * 16,
      wipePairs: rel(c, d + 2), wipePats: rel(c, d + 6), musicFade: c[mf + 5] + 1, chip, song,
    };
  } catch { return null; }
}

/** what the entry waits for: one vertical blank ('tof'), the next CIA-B tick ('tick', a pass of a busy-wait loop); the music calls ('m1' start, 'fade' one music fade frame
 *  after its WaitTOF, 'm5' stop) */
export type IntroYield = 'tof' | 'tick' | 'm1' | 'fade' | 'm5';

export class IntroMachine {
  readonly exe: IntroExe;
  /** the screen (6 planes x 8,000 bytes) and the scratch at +0xBB80 */
  readonly bmp = new Uint8Array(48000); readonly scratch = new Uint8Array(48000);
  readonly work = new Uint16Array(32); readonly shown = new Uint16Array(32);
  /** +0x22(A5) the intro timer, +0x24(A5) the skip flag, +0x20(A5) a palette is up */
  timer = 0; skip = 0; up = 0;
  rev = 0;
  private readonly file: Uint8Array; private pos = 0;
  constructor(exe: IntroExe, bcdfr: Uint8Array) { this.exe = exe; this.file = bcdfr; for (let i = 0; i < 32; i++) this.work[i] = u16(exe.code, exe.work + 2 * i); }
  /** the tick entry's own part (+0xAD2): the left button sets the skip flag, the timer counts down */
  tick(left: boolean) { if (left) this.skip = 1; if (this.timer) this.timer--; }
  /** a chunked read into the scratch (stops after a chunk once the skip flag is set) */
  private read(chunks: number[]) { let at = 0; for (const n of chunks) { this.scratch.set(this.file.subarray(this.pos, this.pos + n), at); this.pos += n; at += n; if (this.skip) break; } }
  private copy(n: number) { this.bmp.set(this.scratch.subarray(0, n)); this.rev++; }
  private load() { this.shown.set(this.work); this.rev++; }
  /** +0x572: 16 steps toward the target palette */
  private *fadeIn(target: number): Generator<IntroYield> {
    const c = this.exe.code;
    for (let s = 0; s < 16; s++) {
      yield 'tof'; yield 'tof';
      for (let i = 0; i < 32; i++) {
        const d1 = this.work[i], d5 = u16(c, target + 2 * i);
        let r = d1 & 0x0f00; if ((d5 & 0x0f00) !== r) r = (r + 0x100) & 0xffff;
        let g = d1 & 0x00f0; if ((d5 & 0x00f0) !== g) g = (g + 0x10) & 0xffff;
        let b = d1 & 0x000f; if ((d5 & 0x000f) !== b) b = (b + 1) & 0xff;
        this.work[i] = b | r | g;
      }
      this.load();
    }
    this.up = 1;
  }
  /** +0x4FE: 16 steps down */
  private *fadeOut(): Generator<IntroYield> {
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
    this.up = 0;
  }
  /** +0x306: until the timer is 0 or the skip flag is set */
  private *waitTimer(): Generator<IntroYield> { while (this.timer && !this.skip) yield 'tick'; }
  private *waitSkip(): Generator<IntroYield> { while (!this.skip) yield 'tick'; }
  /** +0x60C: the banner dissolve */
  private *wipe(): Generator<IntroYield> {
    const c = this.exe.code, src = this.scratch, dst = this.bmp;
    for (let s = 0; s < 16; s++) {
      yield 'tof'; yield 'tof';
      const pat = u16(c, this.exe.wipePats + 2 * s), d2 = u16(c, this.exe.wipePairs + 4 * s), d3 = s16(c, this.exe.wipePairs + 4 * s + 2);
      for (let pl = 0; pl < 6; pl++) {
        const sp = pl * 1760 + d3, dp = pl * 8000 + d2;
        for (let r = 0; r < 11; r++) for (let x = 0; x < 20; x++) {
          const so = sp + r * 160 + 2 * x, o = dp + r * 160 + 2 * x;
          if (o < 0 || o + 1 >= 48000) continue;
          const bw = so >= 0 && so + 1 < 48000 ? (src[so] << 8) | src[so + 1] : 0, cw = (dst[o] << 8) | dst[o + 1];
          const v = (pat & bw) | (~pat & cw);
          dst[o] = (v >> 8) & 0xff; dst[o + 1] = v & 0xff;
        }
      }
      this.rev++;
    }
  }
  /** the entry */
  *run(): Generator<IntroYield, void, void> {
    const X = this.exe;
    yield 'm1';
    yield* this.body();
    // the end: close bcdfr; fade out if a palette is up; the music fade; stop
    if (this.up) yield* this.fadeOut();
    for (let i = 0; i < X.musicFade; i++) { yield 'tof'; yield 'fade'; }
    yield 'm5';
  }
  private *body(): Generator<IntroYield, void, void> {
    const X = this.exe;
    this.read(X.chunks[0]); if (this.skip) return;
    this.bmp.fill(0); this.copy(X.logoCopy);
    yield* this.fadeIn(X.pal[0]);
    this.timer = X.timers[0];
    this.read(X.chunks[1]); if (this.skip) return;
    yield* this.waitTimer(); if (this.skip) return;
    yield* this.fadeOut(); this.copy(X.screenCopy); yield* this.fadeIn(X.pal[1]); if (this.skip) return;
    this.timer = X.timers[1];
    this.read(X.chunks[2]);
    yield* this.waitTimer(); if (this.skip) return;
    yield* this.wipe();
    this.read([X.plot]);
    yield* this.waitSkip();
    yield* this.fadeOut(); this.copy(X.screenCopy); yield* this.fadeIn(X.pal[2]); this.skip = 0;
    yield* this.waitSkip();
  }
  /** the shown picture as RGBA (EXTRA_HALFBRITE, as the menu screen) */
  rgba(out: Uint8ClampedArray | Uint8Array) { planarRgba(this.bmp, this.shown, out); }
}

/** a 320 x 200 x 6-plane EHB bitmap with 32 shown colours (12-bit) as RGBA */
export function planarRgba(bmp: Uint8Array, shown: Uint16Array, out: Uint8ClampedArray | Uint8Array) {
  const pal = new Uint32Array(64);
  for (let i = 0; i < 64; i++) { const w = shown[i & 31], h = i >= 32 ? 1 : 0; pal[i] = ((((w >> 8) & 15) >> h) * 17) | (((((w >> 4) & 15) >> h) * 17) << 8) | ((((w & 15) >> h) * 17) << 16); }
  for (let y = 0; y < 200; y++) for (let xb = 0; xb < 40; xb++) {
    const o = y * 40 + xb;
    for (let bit = 0; bit < 8; bit++) {
      let v = 0; for (let p = 0; p < 6; p++) v |= ((bmp[p * 8000 + o] >> (7 - bit)) & 1) << p;
      const q = (y * 320 + xb * 8 + bit) * 4, c = pal[v];
      out[q] = c & 255; out[q + 1] = (c >> 8) & 255; out[q + 2] = (c >> 16) & 255; out[q + 3] = 255;
    }
  }
}

/**
 * Time: the CIA-B timer against the vertical blanks in exact integer units (`MusicTimeline`, game-rules 30), the song started at time 0 (a vertical blank). A 'tof' goes to
 * the next vertical blank running the ticks due (a tick due at the blank first), a 'tick' runs the next tick. The player runs for its latch (the tick period); its writes are
 * dropped here (the audio is `BcMusic`, posted the same calls at the same blanks).
 */
export class IntroTime {
  readonly m: IntroMachine; readonly player: MedPlayer; readonly line: MusicTimeline;
  /** ticks so far (the press scripts count them from 0), vertical blanks waited */
  ticks = 0; frames = 0; armed = false;
  left: (tick: number) => boolean;
  constructor(m: IntroMachine, hz: 50 | 60, left: (tick: number) => boolean) { this.m = m; this.player = new MedPlayer(m.exe.chip, hz); this.line = new MusicTimeline(this.player); this.left = left; }
  get E() { return ECLOCK[this.player.hz]; }
  private each = () => { this.m.tick(this.left(this.ticks)); this.ticks++; this.player.take(); };
  /** the time (units) the yield waits until */
  due(y: IntroYield): number { return y === 'tof' ? (Math.floor(this.line.t / this.E) + 1) * this.E : y === 'tick' ? this.line.nextTick : this.line.t; }
  /** do what the yield waited for */
  step(y: IntroYield) {
    if (y === 'm1') { this.line.start(this.m.exe.song); this.player.take(); this.armed = true; }
    else if (y === 'tof') { if (this.armed) this.line.nextFrame(this.each); this.frames++; }
    else if (y === 'tick') { this.line.tick(); this.each(); }
    else if (y === 'fade') { this.player.fadeFrame(); this.player.take(); }
    else if (y === 'm5') { this.player.stop(); this.player.take(); }
  }
  /** vertical blanks since the song start (fractional) */
  get vb() { return this.line.t / this.E; }
}

/** a run in the oracle's trace format (`oracle_intro.c`): `press` = [from, to) tick intervals the left button is held; stops with "E" after 30,000 ticks */
export function introTrace(exe: IntroExe, bcdfr: Uint8Array, hz: 50 | 60, press: [number, number][], patch?: (m: IntroMachine) => void): string {
  const m = new IntroMachine(exe, bcdfr); patch?.(m);
  const tm = new IntroTime(m, hz, k => press.some(([a, b]) => k >= a && k < b));
  const out: string[] = []; let lastS = -1, lastP = -1, runK = '', runN = 0;
  const flush = () => { if (runN) { out.push(`${runK}${runN}`); runN = 0; } };
  const hx = (v: number) => v.toString(16).padStart(8, '0');
  const palHash = () => { const b = new Uint8Array(64); for (let i = 0; i < 32; i++) { b[2 * i] = m.shown[i] >> 8; b[2 * i + 1] = m.shown[i] & 255; } return fnv1a(b); };
  let seen = -1, s = 0, p = 0;
  const point = (k: string) => { if (m.rev !== seen) { seen = m.rev; s = fnv1a(m.bmp); p = palHash(); } if (s !== lastS || p !== lastP) { flush(); out.push(`${k.toUpperCase()}${hx(s)}.${hx(p)}`); lastS = s; lastP = p; } else { if (runN && runK !== k) flush(); runK = k; runN++; } };
  const gen = m.run();
  for (;;) {
    const r = gen.next(); if (r.done) break;
    const y = r.value;
    if (y === 'tof') point('t'); else if (y === 'tick') point('k'); else if (y === 'm1' || y === 'm5') { flush(); out.push(y); }
    tm.step(y);
    if (tm.ticks > 30000) { flush(); out.push('E'); return out.join(' '); }
  }
  flush(); out.push(`x${tm.frames}.${tm.ticks}`);
  return out.join(' ');
}

/**
 * Real-time driver for the remake: the entry's waits against the clock (`IntroTime`, exact CIA / vertical-blank time), the left button as the tick entry samples it. Remake
 * choices (hyp): a press shorter than a tick still counts at the next tick (the browser's events are not sampled), the song's start / fade frames / stop are reported at
 * their vertical blank for the audio (`onMusic`).
 */
export class IntroClock {
  readonly m: IntroMachine; readonly time: IntroTime;
  done = false;
  /** the left button held / pressed since the last tick */
  held = false; private latched = false;
  onMusic?: (op: 'start' | 'fade' | 'stop', vb: number) => void;
  private readonly gen: Generator<IntroYield, void, void>; private pending: IntroYield | null = null; private now = 0; private readonly perMs: number;
  constructor(m: IntroMachine, hz: 50 | 60 = 50) {
    this.m = m; this.time = new IntroTime(m, hz, () => { const v = this.held || this.latched; this.latched = false; return v; });
    this.gen = m.run(); this.perMs = (ECLOCK[hz] * hz) / 1000;
  }
  press(down: boolean) { this.held = down; if (down) this.latched = true; }
  /** vertical blanks since the song start */
  get vb() { return this.time.vb; }
  advance(dtMs: number) {
    if (this.done) return;
    this.now += Math.min(dtMs, 500) * this.perMs;
    for (;;) {
      if (!this.pending) { const r = this.gen.next(); if (r.done) { this.done = true; return; } this.pending = r.value; }
      const y = this.pending;
      if (this.time.due(y) > this.now) return;
      this.time.step(y); this.pending = null;
      if (y === 'm1') this.onMusic?.('start', this.time.vb); else if (y === 'fade') this.onMusic?.('fade', this.time.vb); else if (y === 'm5') this.onMusic?.('stop', this.time.vb);
    }
  }
}
