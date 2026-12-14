/**
 * Wizardry 6 (Amiga): the NPC meeting's picture, scene, greeting box and pauses (game-rules section 26, pass 21). Original TypeScript derived
 * from the disassembly only, checked against the game under Unicorn (oracle/npc_scene.py -> oracle/npc-scene-*.json,
 * __tests__/npc-scene.test.ts).
 *
 * The meeting has its own copy of the combat scene machinery (combat-screen.ts, game-rules 17), keyed by picture slot instead of monster group:
 *  - `loadPicture`: LAB_1764 (CODE+0x400b2), MON<NN>.PIC and its section-8 record into a slot, every time (no cache test, unlike LAB_097E);
 *  - `initAnim`: LAB_1709 (CODE+0x3ecf4), the parts' animation for a column (picture 0x36's first part fixed; no 0x24 / 0x2e exception);
 *  - `animCels`: LAB_170F (CODE+0x3eea4), the parts' cels: the forced sequences A4-9060 (10 x 5 words, by slot and column) replace the random
 *    pick, and the flag A4-8960 shows picture 0x28's fifth part as the fourth's cel + 5 and hides picture 0x36's first;
 *  - `buildCell`: LAB_1724 (CODE+0x3f270), one grid cell (the grid word is the slot; back row: record +306), sort key without the group term;
 *  - `frameStep` / `frame`: LAB_1769 (CODE+0x401bc) / LAB_1774 (CODE+0x40282); entries are drawn by LAB_172F, the same code as LAB_0A54;
 *  - `slideSteps`: LAB_1776(flag) (CODE+0x4029c), the picture slides in (0, with the row-18 line 0x7e9) or out (1) over four frames;
 *  - `pictureSteps`: LAB_194A (CODE+0x4520c), the NPC's picture (record +135) in slot 4 at grid cell 0, its sound (+140) and the slide-in;
 *  - `npcSound`: LAB_194A's sound choice alone (the engine's part: A4-8814, the sample load LAB_1737);
 *  - `pauseSteps`: LAB_1796(n) (CODE+0x406b8), n x 10 scene steps ended by a click or Return;
 *  - `greetingBox`: LAB_17B4(msg, mode) (CODE+0x40944) with the line printer LAB_17A7 and the end LAB_17A4.
 * Timing (code): an empty scene entry costs two timer requests of 10 ms (CODE+0x257e: timer.device UNIT_MICROHZ, TR_ADDREQUEST 10,000 us);
 * the other steps cost their drawing time (not measured: `STEP_MS` is hyp).
 */
import type { Effect } from './combat';
import { D, SEC8_SIZE, SLOT_OFFSETS, drawEntry, insertEntry, type W6Bytes, type W6SceneCtx } from './combat-screen';
import { regionsOf } from './combat-menu';
import type { NpcCtx, NpcInput, NpcUi, NpcWait } from './npc';

const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');

/** A4 displacements of the meeting's scene (with combat-screen.ts `D`) */
export const SD = {
  rec: -8958, pic: -8823, snd: -8818, sound: -8814, sample: -15098, force: -9060, flag: -8960, delay: -18604,
  boxX: -10900, boxLine: -10898, boxLines: -8800, box: -7876, missing: -22718, colour: -31918,
} as const;
/** the timer request of an empty scene entry (CODE+0x257e: 10,000 us on UNIT_MICROHZ; code) */
export const WAIT_MS = 10;
/** the drawing time of the other steps (hyp: not measured; the 3D view redraw and a cel draw on a 7 MHz 68000) */
export const STEP_MS = { redraw: 40, build: 2, entry: 12, present: 4 } as const;

export interface NpcSceneIO {
  /** LAB_1737(n): the sample file SOUND<NN>.SND into the sound buffer (file I/O; the remake has no W6 sound player) */
  sample?(n: number): void;
}
type Ctx = W6SceneCtx & { sio?: NpcSceneIO };

const sr = (c: W6SceneCtx, slot: number, off: number) => c.m.u8(c.a4 + D.slotRec + slot * SEC8_SIZE + off);
const w = (c: W6SceneCtx, d: number) => s16(c.m.u16(c.a4 + d));
const entry = (c: W6SceneCtx, k: number) => c.m.u32(c.a4 + D.scene + 4 * k);

/** LAB_1764(pic, slot): the section-8 record, MON<NN>.PIC (record +4 bytes), the slot and the next ones by record +308 marked */
export function loadPicture(c: W6SceneCtx, pic: number, slot: number): void {
  const { m, a4 } = c;
  const r = c.io.section8(pic & 0xffff);
  const base = a4 + D.slotRec + slot * SEC8_SIZE;
  for (let i = 0; i < SEC8_SIZE; i++) m.w8(base + i, r?.[i] ?? 0);
  const len = m.u32(base + 4), f = c.io.picFile(pic & 0xffff), off = SLOT_OFFSETS[slot];
  if (f && off !== undefined) c.bank.buf.set(f.subarray(0, Math.max(0, Math.min(len, f.length, c.bank.buf.length - off))), off);
  for (let k = 0; k <= sr(c, slot, 308); k++) { m.w8(a4 + D.slotPic + slot + k, pic); m.w8(a4 + D.slotUsed + slot + k, 1); }
}

/** LAB_1709(slot, col): each part's animation (sequence, frame, countdown) for a column */
export function initAnim(c: W6SceneCtx, slot: number, col: number): void {
  const { m, a4, io } = c;
  const pic = m.u8(a4 + D.slotPic + slot);
  for (let k = 0; k < sr(c, slot, 312); k++) {
    const fixed = sr(c, slot, 309);
    let seq: number, fr: number;
    if (fixed > 0 && fixed !== 0xff) {
      seq = Math.floor(fixed / 25); fr = fixed % 25;
      if (pic === 0x36 && k === 0) { seq = 0; fr = 0; }
    } else {
      seq = (io.random(sr(c, slot, 94 + k)) + sr(c, slot, 84 + k)) & 0xffff;
      fr = (io.random(sr(c, slot, 114 + seq)) + sr(c, slot, 104 + seq)) & 0xffff;
    }
    const a = a4 + D.anim + col * 40 + k * 4;
    m.w8(a, seq); m.w8(a + 1, fr);
    m.w8(a + 2, io.random(sr(c, slot, 126 + fr * 4)) + sr(c, slot, 125 + fr * 4));
  }
}

/** LAB_170F(slot, col): the parts' cels for a column, advancing the animation; the cels that are 0 are left out */
export function animCels(c: W6SceneCtx, slot: number, col: number): number[] {
  const { m, a4, io } = c;
  const pic = m.u8(a4 + D.slotPic + slot), out: number[] = [];
  for (let k = 0; k < sr(c, slot, 312); k++) {
    const a = a4 + D.anim + col * 40 + k * 4;
    let fr = m.u8(a + 1), left = s16(m.u8(a + 2) - 1);
    if (left <= 0) {
      let seq = m.u8(a);
      fr = (fr + 1) & 0xffff;
      if (fr > ((sr(c, slot, 104 + seq) + sr(c, slot, 114 + seq) - 1) & 0xffff)) {
        const forced = s16(m.u16(a4 + SD.force + slot * 10 + col * 2));
        seq = forced > 0 ? forced : (io.random(sr(c, slot, 94 + k)) + sr(c, slot, 84 + k)) & 0xffff;
        m.w8(a, seq);
        fr = sr(c, slot, 104 + seq);
      }
      m.w8(a + 1, fr);
      left = (io.random(sr(c, slot, 126 + fr * 4)) + sr(c, slot, 125 + fr * 4)) & 0xffff;
    }
    m.w8(a + 2, left);
    let cel = sr(c, slot, 124 + fr * 4);
    if (pic === 0x28 && k === 4) cel = w(c, SD.flag) === 1 ? ((out.length ? out[out.length - 1]! : 0) + 5) & 0xff : 0;
    else if (pic === 0x36 && k === 0 && w(c, SD.flag) === 1) cel = 0;
    if (cel) out.push(cel);
  }
  return out;
}

/** LAB_1724(row, col, xoff): one grid cell (word = the slot) into the scene list */
export function buildCell(c: W6SceneCtx, row: number, col: number, xoff: number): void {
  const { m, a4, io } = c;
  const slot = w(c, D.grid + row * 10 + col * 2);
  if (slot === 0) return;
  const cels = row === 0 ? animCels(c, slot, col) : sr(c, slot, 306) ? [sr(c, slot, 306)] : [];
  if (!cels.length) return;
  const par = col % 2, cell = row * 5 + col;
  if (io.random(10) === 9) {
    m.w8(a4 + D.jx + cell, io.random(sr(c, slot, 310)));
    m.w8(a4 + D.jy + cell, io.random(sr(c, slot, 311)));
  }
  const c1 = cels[0]!;
  const xb = sr(c, slot, 8 + (c1 - 1) * 2 + par);
  if (sr(c, slot, 309)) xoff = 0;
  let key = sr(c, slot, 127 + (c1 - 1) * 4);
  if (!key) key = m.u8(a4 + D.keyBase + cell);
  let x = s16(m.u8(a4 + D.jx + cell) + s8(sr(c, slot, 284 + row * 10 + col * 2)) + xoff + xb);
  if (x < 0) x = 0;
  else if (x >= 0xf8) return;
  const y = s16(m.u8(a4 + D.jy + cell) + sr(c, slot, 58 + c1 - 1) + s8(sr(c, slot, 285 + row * 10 + col * 2)));
  insertEntry(c, key, slot, x, y, 0x48, 0xf8, par, cels);
}

/** the timer requests and drawing time the next `frameStep` costs, in ms (waits: code; drawing: hyp) */
export function stepMs(c: W6SceneCtx): number {
  const ph = w(c, D.phase);
  if (ph === -3) return STEP_MS.present;
  if (ph === -2) return STEP_MS.redraw;
  if (ph === -1) return STEP_MS.build;
  return c.m.u8(entry(c, ph) + 20) === 0xff ? 2 * WAIT_MS : STEP_MS.entry;
}

/** LAB_1769: one step of the meeting's frame machine on A4-15132 (-2 view redraw, -1 scene build, 0..11 entries, -3 present) */
export function frameStep(c: W6SceneCtx): void {
  const { m, a4 } = c;
  const ph = w(c, D.phase);
  if (ph === -3) {
    c.io.present();
    m.w16(a4 + D.toggle, s16(m.u16(a4 + D.toggle) + 1) % 2);
  } else if (ph === -2) {
    c.io.redraw();
    for (let k = 0; k < 12; k++) m.w8(entry(c, k) + 20, 0xff);
    m.w16(a4 + D.count, 0);
  } else if (ph === -1) {
    for (let row = 0; row < 2; row++) for (let col = 0; col < 5; col++) buildCell(c, row, col, 0);
  } else drawEntry(c, ph);
  const n = s16(w(c, D.phase) + 1);
  m.w16(a4 + D.phase, n === 12 ? -3 : n);
}

/** LAB_1774: a whole frame */
export function frame(c: W6SceneCtx): void {
  c.m.w16(c.a4 + D.phase, -2);
  do frameStep(c); while (w(c, D.phase) !== -2);
}

/**
 * LAB_1776(flag): the picture at grid cell 0 slides over four frames (offsets A4-31724[flag * 4 + step], their sign by Random(2)); a step
 * (Random(4), or Random(8) = 0) plays the NPC's sound A4-8814 when it is above 0. Flag 0 puts message 0x7e9 on row 18 first. Yields after
 * each step's frame.
 */
export function* slideSteps(c: W6SceneCtx, flag: number): Generator<number, void, void> {
  const { m, a4, io } = c;
  if (flag === 0) io.entryLine?.(0x7e9);
  const a = io.random(2), b = io.random(4);
  for (let step = 0; step < 4; step++) {
    if ((io.random(8) === 0 || step === b) && w(c, SD.sound) > 0) io.sound(w(c, SD.sound));
    m.w16(a4 + D.phase, -2);
    frameStep(c);
    const t = m.u8(a4 + D.slide + flag * 4 + step);
    buildCell(c, 0, 0, a === 0 ? -t : t);
    m.w16(a4 + D.phase, 0);
    do frameStep(c); while (w(c, D.phase) !== -2);
    yield step;
  }
}

/** LAB_194A's sound choice: record +140 of 14 and up is a sample (loaded by LAB_1737 unless it is the one in the buffer), played as sound 14 */
export function npcSound(c: { m: W6Bytes; a4: number }, fx: Effect[], sio?: NpcSceneIO): void {
  const { m, a4 } = c;
  const snd = s8(m.u8(a4 + SD.snd));
  if (snd >= 14) {
    if (snd !== w(c as W6SceneCtx, SD.sample)) { m.w16(a4 + SD.sample, snd); fx.push(['LAB_1737', hex16(snd)]); sio?.sample?.(snd); }
    m.w16(a4 + SD.sound, 14);
  } else m.w16(a4 + SD.sound, snd > 0 ? snd : 0);
}

/** LAB_194A: the NPC's picture (record +135) into slot 4 at grid cell 0, its animation, its sound, then the slide-in (yields per step) */
export function* pictureSteps(c: Ctx, fx: Effect[] = []): Generator<number, void, void> {
  const { m, a4 } = c;
  loadPicture(c, m.u8(a4 + SD.pic), 4);
  m.w16(a4 + D.grid, 4);
  initAnim(c, 4, 0);
  npcSound(c, fx, c.sio);
  yield* slideSteps(c, 0);
}

/** LAB_1796(n)'s length: n x 10 scene steps (16-bit; none when not above 0); a click or Return ends it earlier, another key is read and dropped */
export const pauseSteps = (n: number): number => Math.max(0, s16(n * 10));

// ---- the greeting box ---------------------------------------------------------------------------------------------------------------------
interface B { c: NpcCtx; ui: NpcUi; fx: Effect[] }
const G = (t: B, d: number) => t.c.a4 + d;
const W = (t: B, d: number) => s16(t.c.m.u16(G(t, d)));
const bytes = (s: string) => Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 0xff);
/** LoadMessage (CODE+0x872) into the 80-byte buffer: 79 characters at most; a missing id sets A4-22718 */
function load(t: B, id: number): Uint8Array {
  const s = t.ui.msg(id & 0xffff);
  t.fx.push(['jt-32676', hex16(id)]);
  if (s === undefined) { t.c.m.w16(G(t, SD.missing), 1); return new Uint8Array(0); }
  t.c.m.w16(G(t, SD.missing), 0);
  const b = bytes(s), z = b.indexOf(0);
  return (z < 0 ? b : b.subarray(0, z)).subarray(0, 79);
}
/** LAB_1796(n) as a 'delay' wait (the engine answers it with a tick; the shell plays it) */
function* pause(t: B, n: number): Generator<NpcWait, void, NpcInput> {
  t.fx.push(['LAB_1796', hex16(n)]);
  t.c.scene?.pause?.(s16(n));
  yield { kind: 'delay', regions: [] };
}
/** LAB_179C: Return or a click (its blinking marker at column 39 of the box's last line is a frame effect, not drawn) */
function* moreWait(t: B): Generator<NpcWait, void, NpcInput> {
  t.fx.push(['LAB_179C', '']);
  for (;;) {
    const inp = yield { kind: 'more', regions: regionsOf(t.c.m, t.c.a4) };
    if ('click' in inp) return;
    if ('key' in inp && (inp.key & 0xff) === 0x0d) return;
  }
}

/** LAB_17B4(msg, mode): messages msg, msg + 1, ... (until one is missing) in a box over rows 19-23, line by line (LAB_17A7), then LAB_17A4(mode) */
export function* greetingBox(c: NpcCtx, ui: NpcUi, fx: Effect[], msg: number, mode: number): Generator<NpcWait, void, NpcInput> {
  const t: B = { c, ui, fx }, { s, ws } = ui, { m } = c;
  m.w16(G(t, SD.boxX), 0); m.w16(G(t, SD.boxLine), 0);
  s.begin(ws.row18); s.begin(ws.row24);
  const win = s.create(0, 0x13, 0x28, 5, 0x1e, -1, 0, 1);
  m.w16(G(t, SD.boxLines), 4);
  /** LAB_17A4(mode): mode 1 a pause, else the key wait, the box cleared and its line count reset */
  function* end(md: number): Generator<NpcWait, void, NpcInput> {
    if (s16(md) === 1) { yield* pause(t, W(t, SD.delay)); return; }
    yield* moreWait(t);
    s.clear(win, 1);
    m.w16(G(t, SD.boxLine), 0);
  }
  for (let id = msg; ; id = (id + 1) & 0xffff) {
    const text = load(t, id);
    if (W(t, SD.missing) !== 0) break;
    // LAB_17A7: the controls ! (a line skipped) % (a pause) # (a picture) & (no picture) ] (the box cleared) @ (the key wait)
    let o = 0;
    for (;;) {
      const ch = text[o] ?? 0;
      if (ch === 0x21) { o++; m.w16(G(t, SD.boxLine), W(t, SD.boxLine) + 1); }
      else if (ch === 0x25) { o++; yield* pause(t, W(t, SD.delay)); }
      else if (ch === 0x23) {
        o++;
        const pic = text[o] ?? 0;
        fx.push(['LAB_1764', hex16(pic) + hex16(4)]);
        c.scene?.load?.(pic, 4);
        m.w16(G(t, D.grid), 4);
        fx.push(['LAB_1709', hex16(4) + hex16(0)], ['LAB_1774', '']);
        c.scene?.init?.(4, 0); c.scene?.frame?.(m);
        o++;
      } else if (ch === 0x26) { o++; m.w16(G(t, D.grid), 0); fx.push(['LAB_1774', '']); c.scene?.frame?.(m); }
      else if (ch === 0x5d) { o++; s.clear(win, 1); m.w16(G(t, SD.boxLine), 0); }
      else if (ch === 0x40) { o++; yield* end(0); }
      else break;
    }
    if (W(t, SD.boxLine) > W(t, SD.boxLines)) yield* end(0);
    const rest = text.subarray(o);
    let len = rest.indexOf(0); if (len < 0) len = rest.length;
    let x = 20 - Math.trunc((len + 1) / 2);
    if (rest[0] === 0x24) { o++; x = 0; } else if (rest[0] === 0x5e) { o++; x = W(t, SD.boxX); }
    s.gotoxy(win, x & 0xffff, W(t, SD.boxLine) & 0xffff);
    m.w16(G(t, SD.boxX), x);
    m.w16(G(t, SD.boxLine), W(t, SD.boxLine) + 1);
    s.putsText(win, text.subarray(o), W(t, SD.colour));
  }
  yield* end(mode);
  s.destroy(win, 0);
  m.w16(G(t, SD.box), 0); m.w16(G(t, SD.box) + 2, 0);
  s.end(ws.row18); s.end(ws.row24);
}
