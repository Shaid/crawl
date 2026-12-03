/**
 * The monster effects game-rules 34 left open (game-rules 35). Renderer and VM code of S_1, ported for the remake:
 *
 *   +0x227DA  DISMISS's shrinking draw (gfx, depth, corner, facing), called by the death routine +0x7ED0 with its fourth argument 1 (`+0x80BA`: depth = the Manhattan distance,
 *             the corner rebased, facing 2) after it unlinked the monster and redrew the view into the back screen. gfx 0xB9 (`BCLR #7` first) -> a tail BRA to the wipe
 *             +0x237E0 with the caller's d0 (the death routine's object offset: the fast mode). depth - 1 < 0 -> nothing. Descriptor and position as the grey copy (+0x2201C /
 *             +0x2204E with lateral 0, no scatter); the corner table's y < 0 -> nothing; y < 0 after the registration -> 0. Then n = ((h - 8) >> 3) steps (h = the
 *             descriptor's height; h < 16 runs the table loop 65,536 times over the code: not modelled), step k at y + 4k with h - 8(k + 1) rows, each output row i taking
 *             the sprite row (i * scale) >> 16, scale = h / (h - 8(k + 1)) in 16.16 (two DIVU). The back screen's view is saved (+0x26482(0, 0, 208, 140)); per step the
 *             saved view is restored into the back screen (+0x26538), the rows are blitted one by one with the mask (+0x22AE4: minterm 0xFCA, the descriptor's x shift,
 *             width words + 1 with the last word masked, no x clip, no mirror) and the screens swap (+0x203A0: shown at the next vertical blank); at the end the saved view is
 *             restored once more, the routine waits for the blank flag A5+0x514, swaps and copies the shown view into the back screen (+0x249DA). So the monster squashes
 *             towards its middle, 8 rows a step, one step a blank (hyp: the drawing fits in a frame), and vanishes.                                                harness
 *   +0x25B0   Estoroth (gfx 0x80C5) at stage A4+0x1A1E = 4 on (depth 1, lateral 0): before his sprite, `+0x214B4(40, 9, 127, 94, 0)` fills that rectangle of the back screen
 *             with colour 0 (+0x2139E: per plane BLTBDAT = the colour's bit, minterm 0xCA on C / D, a second pass for the last w & 15 pixels) and PlayEffect `+0x2558C(0x5D,
 *             A4+0x1A20)` draws group A4+0x1A20 of BCSPEED.EFF effect 0x5D statically (game-rules 27.2).                                                        harness
 *   +0x129E   the tick (+0x8B2, every tick): at stage 4, A4+0x1A20 = (A4+0x1A20 + 1) & 3 and the redraw flag A4+0x1748 = 1: the vortex turns one group a tick.         harness
 *   +0xAB54   the VM entry +0xAAFC on Estoroth (gfx 0x80C5): A4+0x1A1E >= 3 (unsigned) -> 2 before the script (game-rules 11.3 item 6, 35.7).                       harness
 *   +0xB578   event 5's step 0 on Estoroth (game-rules 34.3's "party roll"): unless the party sleeps (A4+0x1746 == 2), the positional helper +0x2FE on his square and the
 *             monster sound request +0x26E44 (the attack table) with key 0x0A twice: channel 2 at base * right / 100, channel 3 at base * left / 100. His roar.         harness
 *   +0xADA2   the behaviour VM's op 0x0A (TELEPORT to (a, w1)): the tick-end flush +0x82A (a pending redraw: +0x2D46(1), then the four flags cleared), the redraw test +0x8388
 *             on the old square, the unlink +0xFE, the redraw (+0x2D46(1)) and the fast wipe +0x237E0(1) when the flag is set; the same for the new square with the link
 *             +0x74; S.b0E as the VM computes it (rules-monster.ts).                                                                                          harness
 *   +0xAC38   the VM's op 0x09 (not a random step: the monster appears beside the party): the scan +0x8D7E(id, px, py, px, py) with S.b0B = 4 for the call (rules-move.ts
 *             `adjacent`: the open neighbours of the party's square); none -> the delay b5 & 0x7F and pc stays (as ported before). Else the flush, d = list[rand16(count)],
 *             S.b0D = d, S.b0C = (d + 2) & 3 (facing the party), the redraw test and the unlink on the old square, the new square = the party's stepped by d, the redraw
 *             test, a door there (type 0x11, +0x27D28) with word +0xE == 0 gets 1, the link, the redraw test again, S.b0D = S.b0C, one redraw + fast wipe when the flag is
 *             set, S.b0E = 1; pc + 1 and the script runs on.                                                                                                    harness
 * Harness: `rules_oracle/make_vectors_monsterfx.py` (`vectors_monsterfx.json.gz`). The constants are read from the user's S_1 (`extractMonsterFxTables`); nothing of the game is
 * in this file.
 */
import { A4Mem, stepPos } from './rules-spell';
import { OBJ, CELL, unlinkObj, lookupType } from './rules-spell9';
import { squareDraw, inRedrawBox, type MonsterViewTables, type MonsterLevel } from './rules-monsterview';
import { usedRegs, type Blit } from './rules-wipe';
import { positional, type SoundState } from './rules-sound';
import type { BcRng } from './rules';

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const w16 = (v: number) => (v << 16) >> 16;
const bsr = (s1: Uint8Array, at: number) => (u16(s1, at) === 0x6100 ? at + 2 + s16(s1, at + 2) : -1);

export interface MonsterFxTables {
  /** +0x22870: the save region of the shrink (x, y, w, h, the inline words after the BSR +0x26482) */ save: number[];
  /** +0x249E2: the copy region of +0x249DA */ copy: number[];
  /** +0x2672A..+0x2673C: Estoroth's fill (x, y, w, h, colour: the pushed words) */ fill: number[];
  /** +0x2750: the effect PlayEffect draws behind him */ effect: number;
  /** +0xB5B2: the sound key of his roar */ roarKey: number;
}

/** read the constants from the user's S_1, each through the instruction that holds it; null when the image is not the one the port knows */
export function extractMonsterFxTables(s1: Uint8Array): MonsterFxTables | null {
  if (s1.length < 0x28000) return null;
  if (bsr(s1, 0x22870) !== 0x26482 || bsr(s1, 0x2288c) !== 0x22ae4 || bsr(s1, 0x22882) !== 0x26538 || bsr(s1, 0x22890) !== 0x203a0 || bsr(s1, 0x249e2) !== 0x2494a) return null;
  const push = (o: number) => (u16(s1, o) === 0x3f3c ? u16(s1, o + 2) : -1);
  // the kind-13 handler's pushes, last pushed = first argument: x 0x2738, y 0x2734, w 0x2730, h 0x272C, colour (CLR.W -(A7)) 0x272A
  const fill = [push(0x2738), push(0x2734), push(0x2730), push(0x272c), u16(s1, 0x272a) === 0x4267 ? 0 : -1];
  if (fill.some(v => v < 0) || (u16(s1, 0x2750) & 0xff00) !== 0x7000 || u16(s1, 0xb5b2) !== 0x3f3c) return null;
  return { save: [0, 1, 2, 3].map(i => u16(s1, 0x22874 + 2 * i)), copy: [0, 1, 2, 3].map(i => u16(s1, 0x249e6 + 2 * i)), fill, effect: s1[0x2751], roarKey: u16(s1, 0xb5b4) };
}

// ------------------------------------------------------------------ the shrink +0x227DA
export interface ShrinkStep { /** the top row on the screen */ y: number; /** output rows */ rows: number; /** source rows per output row, 16.16 */ scale: number }
export type ShrinkPlan =
  | { kind: 'none' }
  | { kind: 'wipe'; d0: number }
  | { kind: 'shrink'; desc: number; x: number; y: number; w: number; h: number; steps: ShrinkStep[] };

/** what +0x227DA does for (gfx, depth, corner, facing); `d0` = the caller's d0 (the gfx 0xB9 fallback's wipe mode) */
export function shrinkPlan(T: MonsterViewTables, L: MonsterLevel, gfx: number, depth: number, corner: number, facing: number, d0 = 0): ShrinkPlan {
  const g = gfx & 0x7fff;
  if (g === 0xb9) return { kind: 'wipe', d0 };
  const r = squareDraw(T, L, g, w16(depth), 0, corner, facing, 0, true);
  if (!r.blit) return { kind: 'none' };
  const d = L.desc[r.blit.desc], h = d.h & 0xffff;
  const n = ((((h - 8) & 0xffff) >>> 3) - 1) & 0xffff;
  if (n >= 26) return { kind: 'none' };   // h < 16: the table loop runs 65,536 times (memory overrun in the game; not modelled)
  const steps: ShrinkStep[] = [];
  for (let k = 0; k <= n; k++) {
    const nh = h - 8 * (k + 1);
    steps.push({ y: w16(Math.max(0, r.blit.y) + 4 * k), rows: nh, scale: Math.floor(h / nh) * 0x10000 + Math.floor(((h % nh) * 0x10000) / nh) });
  }
  return { kind: 'shrink', desc: r.blit.desc, x: r.blit.x, y: Math.max(0, r.blit.y), w: d.w, h, steps };
}
/** the sprite row that output row `i` of a step shows (+0x22AE4: the 16.16 accumulator's high word) */
export const shrinkRow = (s: ShrinkStep, i: number) => Math.floor((i * s.scale) / 0x10000) & 0xffff;

// ------------------------------------------------------------------ the shrink's timing (game-rules 35.1)
/**
 * When each step reaches the screen. The code fixes the order (harness / code):
 *   - every swap +0x203A0 sets A5+0x46D and spins until the vertical blank clears it, so step k is shown from the first blank after its drawing ends, and step k + 1 is drawn
 *     after that blank;
 *   - each row blit is started and waited for (`btst #6, DMACONR` at +0x22B6E) before the next is set up: the CPU and the blitter take turns, never overlap;
 *   - at the end the saved view is restored, A5+0x514 is cleared and awaited (the level-3 handler sets it at its end, +0x1E982), then the swap: the clean view comes one
 *     blank after the blank that follows the restore.
 * The CPU side is the harness's own 68000 clock count (token Y, musashi, no wait states), fitted per phase within 0.5 % (`SHRINK_CPU`); the blits are the ported registers
 * (`shrinkBlits`, harness). How long those take on the machine is a bus model (hyp, no cycle-exact capture): the blitter costs 2 colour clocks a word with A + D (0x9F0) and
 * 4 with A + B + C + D (0xFCA) and only gets the slots the display leaves (`busModel`: the dungeon's 6-plane low-resolution window, display lines 40-239, DDF 0x38-0xD0,
 * game-rules 19.x; refresh, disk, audio and sprite slots); the CPU runs at full speed outside the fetch window and at half speed inside it (6 planes leave it 2 slots in 8).
 * The model's answer for the shipped DISMISS targets (heights 31..128): small sprites one blank a step, the tall ones two or three blanks a step at first.        hyp (model)
 */
export interface BusModel { /** colour clocks a frame */ frameCc: number; /** the share of a frame's slots the blitter gets */ free: number; /** CPU wall time / its clock count / 2 */ stretch: number }
export function busModel(region: 'PAL' | 'NTSC'): BusModel {
  const lines = region === 'PAL' ? 312 : 262, perLine = region === 'PAL' ? 227 : 227.5, display = 200, fetch = 160, planes = 120, fixed = 27;
  const frameCc = lines * perLine;
  return { frameCc, free: (lines * (perLine - fixed) - display * planes) / frameCc, stretch: 1 + (display * fetch) / frameCc };
}
/** the routine's 68000 clocks by phase, fitted to the harness's clock stamps (48 cases, every step within 0.5 %): the set-up (both tables, n = steps), the save, a step of
 *  `rows` rows (the restore, the row blits, the swap), the last restore (+ the A5+0x514 wait's own instructions) */
export const SHRINK_CPU = { setup: (n: number) => 12990 + 347 * n, save: 1026, step: (rows: number) => 1767 + 1054 * rows, last: 1757 };
/** the blitter's colour clocks for one blit (words x 2 for one source + D, x 4 for A + B + C + D; HRM's per-word figures, hyp) */
export function blitClocks(b: Blit): number {
  const size = b[8] & 0xffff, words = (size & 63 || 64) * ((size >>> 6) || 1024), chans = [0x800, 0x400, 0x200].filter(m => b[0] & m).length;
  return words * (chans >= 3 ? 4 : chans === 2 ? 3 : 2);
}
export interface ShrinkSchedule { /** the blank (from the call) at which step k is first shown */ shown: number[]; /** the blank at which the clean view is shown */ clean: number }
/** the schedule of `plan` (the call taken to start on a blank: hyp, it follows the death routine's redraw) */
export function shrinkSchedule(F: MonsterFxTables, L: MonsterLevel, plan: ShrinkPlan, region: 'PAL' | 'NTSC' = 'PAL'): ShrinkSchedule {
  if (plan.kind !== 'shrink') return { shown: [], clean: 0 };
  const bus = busModel(region), run = shrinkBlits(F, L, plan, { a5: 0, p7c: [0, 0, 0, 0, 0, 0], p94: [0, 0, 0, 0, 0, 0], b46c: 0, buf: 0, o4b4: 0, o4b8: 0 }, () => 0);
  const T = (cpu: number, dma: number) => dma / bus.free + (cpu / 2) * bus.stretch;
  // the blits between swaps: [0, swaps[0]) = the save and step 0, then one span per step, then the last restore (and the copy, after the last swap)
  const dma = (from: number, to: number) => run.blits.slice(from, to).reduce((n, b) => n + blitClocks(b), 0);
  const ends = run.swaps, F0 = bus.frameCc, n = plan.steps.length, shown: number[] = [];
  let t = T(SHRINK_CPU.setup(n) + SHRINK_CPU.save + SHRINK_CPU.step(plan.steps[0].rows), dma(0, ends[0])), B = Math.max(1, Math.ceil(t / F0));
  shown.push(B);
  for (let k = 1; k < n; k++) { t = B * F0 + T(SHRINK_CPU.step(plan.steps[k].rows), dma(ends[k - 1], ends[k])); B = Math.max(B + 1, Math.ceil(t / F0)); shown.push(B); }
  t = B * F0 + T(SHRINK_CPU.last, dma(ends[n - 1], ends[n]));
  return { shown, clean: Math.max(B + 1, Math.ceil(t / F0)) + 1 };
}
/** the step on the screen `blanks` vertical blanks after the call: -1 = still the old picture, steps.length = the clean view */
export function shrinkShown(p: ShrinkPlan, blanks: number, s: ShrinkSchedule): number {
  if (p.kind !== 'shrink') return 0;
  if (blanks >= s.clean) return p.steps.length;
  return s.shown.filter(b => b <= blanks).length - 1;
}
export const shrinkBlanks = (p: ShrinkPlan, s: ShrinkSchedule) => (p.kind === 'shrink' ? s.clean : 0);

/** the screen state the routine works on (as rules-wipe.ts WipeEnv): A5's plane tables, the buffer state, the save buffer and its offsets */
export interface ScreenEnv { a5: number; p7c: number[]; p94: number[]; b46c: number; buf: number; o4b4: number; o4b8: number }
export interface ScreenRun { blits: Blit[]; swaps: number[]; after: { p464: number; p468: number; b46c: number; b46d: number; shown: number[] } }

class Screens {
  b46c: number; b46d = 0; p464: number; p468: number; shown: number[] = []; blits: Blit[] = []; swaps: number[] = [];
  // the save +0x26482's results (A5+0x4A8 modulo, +0x4AA offset, +0x4AE BLTSIZE, +0x4B0 plane stride)
  m4a8 = 0; o4aa = 0; s4ae = 0; st4b0 = 0;
  readonly env: ScreenEnv;
  constructor(env: ScreenEnv) {
    this.env = env;
    this.b46c = env.b46c & 1;
    this.p464 = this.b46c ? env.a5 + 0x7c : env.a5 + 0x94; this.p468 = this.b46c ? env.a5 + 0x94 : env.a5 + 0x7c;
  }
  tab(p: number) { return p === this.env.a5 + 0x7c ? this.env.p7c : this.env.p94; }
  back() { return this.tab(this.p464); }
  /** +0x26482(x, y, w, h): the back screen -> the buffer + A5+0x4B4 */
  save([x, y, w, h]: number[]) {
    this.m4a8 = (0x140 - w) >>> 3; this.o4aa = y * 40 + (x >>> 3); this.s4ae = ((h << 6) + (w >>> 4)) & 0xffff; this.st4b0 = this.env.o4b8 || (w >>> 3) * h;
    let d = (this.env.buf + this.env.o4b4) >>> 0;
    for (let p = 0; p < 6; p++) { this.blits.push([0x9f0, 0, 0xffff, 0xffff, -1, -1, (this.back()[p] + this.o4aa) >>> 0, d, this.s4ae, -1, -1, this.m4a8, 0, -1]); d = (d + this.st4b0) >>> 0; }
  }
  /** +0x26538: the buffer (A5+0xAC, without +0x4B4) -> the back screen */
  restore() {
    let s = this.env.buf >>> 0;
    for (let p = 0; p < 6; p++) { this.blits.push([0x9f0, 0, 0xffff, 0xffff, -1, -1, s, (this.back()[p] + this.o4aa) >>> 0, this.s4ae, -1, -1, 0, this.m4a8, -1]); s = (s + this.st4b0) >>> 0; }
  }
  /** +0x249DA -> +0x2494A(x, y, w, h): the shown screen -> the back screen */
  copy([x, y, w, h]: number[]) {
    const off = y * 40 + (x >>> 3), size = ((h << 6) + (w >>> 4)) & 0xffff, mod = (0x140 - w) >>> 3;
    for (let p = 0; p < 6; p++) this.blits.push([0x9f0, 0, 0xffff, 0xffff, -1, -1, (this.tab(this.p468)[p] + off) >>> 0, (this.back()[p] + off) >>> 0, size, -1, -1, mod, mod, -1]);
  }
  /** +0x203A0 */
  swap() {
    this.swaps.push(this.blits.length);
    this.shown = this.back().slice(); this.b46d = 1; this.b46c ^= 1;
    const a5 = this.env.a5;
    if (this.b46c) { this.p468 = a5 + 0x94; this.p464 = a5 + 0x7c; } else { this.p468 = a5 + 0x7c; this.p464 = a5 + 0x94; }
  }
  run(): ScreenRun { return { blits: this.blits, swaps: this.swaps, after: { p464: this.p464, p468: this.p468, b46c: this.b46c, b46d: this.b46d, shown: this.shown } }; }
}

/** +0x227DA's blits in order on `env` (the descriptor's pixels at `slotBase(slot) + src`; the wipe fallback and the no-draw cases blit nothing) */
export function shrinkBlits(F: MonsterFxTables, L: MonsterLevel, plan: ShrinkPlan, env: ScreenEnv, slotBase: (slot: number) => number): ScreenRun {
  const S = new Screens(env);
  if (plan.kind !== 'shrink') return S.run();
  const d = L.desc[plan.desc], x = plan.x & 0xffff;
  // +0x22A76: the row record
  const rec0 = x >>> 3, con1 = (x & 15) << 12, con0 = con1 | 0x0fca, size = ((d.w >>> 4) + 0x41) & 0xffff, bpr = d.w >>> 3;
  const mask = (slotBase(d.slot) + d.src) >>> 0, colour = (mask + d.bpp) >>> 0;
  S.save(F.save);
  for (const st of plan.steps) {
    S.restore();
    // +0x22AE4(y, scale, rows - 1)
    const d3 = ((st.y << 5) + (st.y << 3) + rec0) & 0xffff;
    let d2 = w16(d3) >>> 0, acc = 0;
    for (let i = 0; i < st.rows; i++) {
      const off = w16((((acc >>> 16) & 0xffff) * bpr) & 0xffff);
      let b = (colour + off) >>> 0;
      const a = (mask + off) >>> 0;
      for (let p = 0; p < 6; p++) {
        const dst = (d2 + S.back()[p]) >>> 0;
        S.blits.push([con0, con1, 0xffff, 0, dst, b, a, dst, size, 0, 0, 0, 0, -1]);
        b = (b + d.bpp) >>> 0;
      }
      d2 = ((d2 & 0xffff0000) | ((d2 + 40) & 0xffff)) >>> 0;
      acc = (acc + st.scale) >>> 0;
    }
    S.swap();
  }
  S.restore(); S.swap(); S.copy(F.copy);
  return S.run();
}

/** FNV-1a 32 over the used registers of every blit (the harness stores this digest of its blit log) */
export function blitDigest(blits: Blit[]): number {
  let h = 0x811c9dc5;
  for (const b of blits) for (const i of usedRegs(b[0])) { const v = b[i] >>> 0; for (let k = 0; k < 4; k++) { h ^= (v >>> (8 * k)) & 0xff; h = Math.imul(h, 0x01000193) >>> 0; } }
  return h;
}

// ------------------------------------------------------------------ Estoroth at stage 4
/** +0x2139E(x, y, w, h, colour) on the back screen's planes: [blit + BLTBDAT] in order */
export function fillBlits(fill: number[], back: number[]): { blit: Blit; bdat: number }[] {
  const [x, y, w, h, colour] = fill, out: { blit: Blit; bdat: number }[] = [];
  const con0 = (((x & 15) << 12) | 0x3ca) & 0xffff;
  let mod = (((0x140 - (w & 0xfff0)) >>> 3) - 2) & 0xffff, size = ((h << 6) + (w >>> 4) + 1) & 0xffff, d2 = y * 40 + (x >>> 3), afwm = 0xffff;
  const pass = () => { for (let p = 0; p < 6; p++) { const a = (back[p] + w16(d2)) >>> 0; out.push({ blit: [con0, 0, afwm, 0, a, -1, -1, a, size, mod, -1, -1, mod, 0xffff], bdat: (colour >> p) & 1 ? 0xffff : 0 }); } };
  pass();
  if (w & 15) { afwm = (0xffff << (16 - (w & 15))) & 0xffff; size = ((h << 6) + 2) & 0xffff; d2 = y * 40 + ((x + (w & 0xfff0)) >>> 3); mod = 0x24; pass(); }
  return out;
}
/** the kind-13 handler's backdrop for Estoroth: the fill and the effect group, or null (another monster, another stage, not on (1, 0)) */
export function bossBackdrop(F: MonsterFxTables, a: A4Mem, gfx: number, depth: number, lateral: number): { fill: number[]; effect: number; group: number } | null {
  if ((gfx & 0xffff) !== 0x80c5 || a.w(0x1a1e) !== 4 || depth !== 1 || lateral !== 0) return null;
  return { fill: F.fill, effect: F.effect, group: a.w(0x1a20) };
}
/**
 * +0xAB54..+0xAB6A, the behaviour VM's entry (+0xAAFC): Estoroth's activation drops the stage back to 2 whenever it is 3 or more (unsigned word compare: 5 and 0xFFFF too)
 * before his script runs. So SOULFREEZER's 200-tick act reschedule (game-rules 11.3) is the window for VORTEX and FORCEHAMMER: the reset is the game's, not a sim fault.  harness
 */
export function bossStageReset(a: A4Mem, gfx: number): void {
  if ((gfx & 0xffff) === 0x80c5 && a.w(0x1a1e) >= 3) a.setW(0x1a1e, 2);
}
/** +0x129E..+0x12B4 in the tick: the vortex's group */
export function bossFrameTick(a: A4Mem): void {
  if (a.w(0x1a1e) !== 4) return;
  a.setW(0x1a20, (a.w(0x1a20) + 1) & 3); a.setB(0x1748, 1);
}
/** event 5's step 0 on Estoroth (+0xB578..+0xB5DE): the two requests +0x26E44(key, volume, channel), or none while the party sleeps */
export function bossRoar(F: MonsterFxTables, s: SoundState, x: number, y: number, distance: (i: number) => number): [number, number, number][] {
  if ((s.rest & 0xffff) === 2) return [];
  const p = positional(s, x, y, distance);
  const sc = (pct: number) => Math.floor(((p.base * pct) & 0xffff) / 100) & 0xffff;
  return [[F.roarKey, sc(p.right), 2], [F.roarKey, sc(p.left), 3]];
}

// ------------------------------------------------------------------ the VM's relocations
/** what the relocations ask of the rest of the game */
export interface RelocHooks {
  /** +0x2D46(1): the view redrawn into the back screen */ redraw(): void;
  /** +0x237E0(d0) */ wipe(d0: number): void;
  /** +0x382A: the flush's auto-map reveal (rules-automap.ts revealAround) */ reveal?(): void;
}
/** +0x74(id, x, y): the object to the head of the square's chain */
export function linkObj(a: A4Mem, id: number, x: number, y: number): void {
  const c = CELL(x, y), v = ((a.w(c) << 16) | a.w(c + 2)) >>> 0;
  a.setW(OBJ(id) + 0x12, v & 0xfff);
  const n = (((v & 0xfffff000) >>> 0) + id) >>> 0;
  a.setW(c, n >>> 16); a.setW(c + 2, n & 0xffff);
}
/** +0x8388(x, y): the redraw flag when the square is in the redraw box (nothing while the flag is already set) */
export function redrawTest(a: A4Mem, x: number, y: number): void {
  if (a.b(0x1748)) return;
  if (inRedrawBox(a, x, y)) a.setB(0x1748, 1);
}
/** +0x82A, the tick-end flush (the redraw part; the swaps and the screen-mode redraws are presentation) */
export function flushRedraw(a: A4Mem, h: RelocHooks): void {
  if (a.b(0x1748)) { h.redraw(); h.reveal?.(); }
  for (const o of [0x174d, 0x174c, 0x1749, 0x1748]) a.setB(o, 0);
}
const redrawWipe = (a: A4Mem, h: RelocHooks) => { if (a.b(0x1748)) { h.redraw(); h.wipe(1); a.setB(0x1748, 0); } };

/** op 0x0A's body (+0xADA2..+0xAE30): the monster from `from` to `to` */
export function vmTeleport(a: A4Mem, id: number, from: [number, number], to: [number, number], h: RelocHooks): void {
  flushRedraw(a, h);
  redrawTest(a, from[0], from[1]); unlinkObj(a, id, from[0], from[1]); redrawWipe(a, h);
  redrawTest(a, to[0], to[1]); linkObj(a, id, to[0], to[1]); redrawWipe(a, h);
}

/** op 0x09's body after the scan (+0xAC7C..+0xAD9E): `list` = the scan's open directions (A4+0x1E8A, count A4+0x1E8E); null = nothing open (the caller waits) */
export function vmBeside(a: A4Mem, id: number, from: [number, number], list: number[], rng: BcRng, h: RelocHooks): [number, number] | null {
  if (!list.length) return null;
  flushRedraw(a, h);
  const S = OBJ(a.w(OBJ(id) + 0x10));
  const d = list[rng.rand16(list.length)] & 0xff;
  a.setB(S + 0xd, d); a.setB(S + 0xc, (d + 2) & 3);
  redrawTest(a, from[0], from[1]); unlinkObj(a, id, from[0], from[1]);
  const [x, y] = stepPos(a.w(0x1742), a.w(0x1740), a.b(S + 0xd));
  redrawTest(a, x, y);
  const door = lookupType(a, x, y, 0x11);
  if (door && a.w(OBJ(door) + 0xe) === 0) a.setW(OBJ(door) + 0xe, 1);
  linkObj(a, id, x, y); redrawTest(a, x, y);
  a.setB(S + 0xd, a.b(S + 0xc));
  redrawWipe(a, h);
  a.setB(S + 0xe, 1);
  return [x, y];
}
