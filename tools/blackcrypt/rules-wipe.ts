/**
 * The view wipe `+0x237E0` (game-rules 33.6): a dissolve of the 208 x 140 view from the picture on the screen to the one just drawn into the back screen, in 16 (or 8) steps
 * of an ordered pattern. Renderer code of S_1, ported for the remake's view:
 *
 *   +0x237E0  d2 = d0 (the caller's d0; only its low word is tested). A5+0x4A7 = 0. `+0x26482(0, 0, 208, 140)` saves the back screen's view (the new picture, drawn by the
 *             redraw +0x2D46(1) just before) into the buffer A5+0xAC (26-byte rows); `+0x249DA` copies the shown screen's view into the back screen (the old picture).
 *             d2 == 0: 16 steps, BLTSIZE 0x08CD (35 rows x 13 words), B modulo 78, C / D modulo 134 (every 4th row), the tables +0x238C8 (dest, src offsets) / +0x23908
 *             (pattern words); else 8 steps, BLTSIZE 0x118D (70 rows), B modulo 26, C / D modulo 54 (every 2nd row), +0x23928 / +0x23948.
 *             Each step: per plane BLTCON0 0x07CA (B, C, D; D = A.B + !A.C) with A = BLTADAT = the step's pattern word (a 4-pixel period: 0x8888 / 0x4444 / 0x2222 /
 *             0x1111 = the pixel x % 4 = 0 / 1 / 2 / 3), B = the saved buffer (plane stride 0xE38), C = D = the back screen; then the swap `+0x203A0` (the back screen is
 *             shown at the next vertical blank: the routine waits for the interrupt's clear of A5+0x46D, +0x1E9E0), `+0x249DA` (the shown copied into the back), the swap
 *             again. So every step is two blanks and the 4 x 4 (2 x 4) cell is revealed one pixel per step: the new picture dissolves in over 32 (16) blanks.
 *   +0x237CE  the flagged entry: A5+0x4A7 = 1, d2 = 0 (16 steps); before each swap A5+0x4DF / +0x4E0 = 1 (the copper band of the field, game-rules 29, stays on).
 * Callers (code): MoveParty's darkness test (+0x16F66, d0 = 0: cell bit 29 of the old and the new square differ and the light counter A4+0x1754 is 0), MoveParty's verdicts
 * 4 / 9 (+0x16EF8, the flagged entry: a teleporter on the map), the action executor's redraws after the light counter ran out (+0xAD8A / +0xADDA / +0xAE24, d0 = 1), and
 * eight more (+0x6C46, +0x805E, +0x8078, +0x90D6, +0xCA6E, +0xCCF6, +0xCD28, +0x112A4, +0x1145E, +0x228B8; d0 at each in game-rules 33.6).
 * Harness: `rules_oracle/make_vectors_wipe.py` (`vectors_wipe.json.gz`: every blit's registers, the swaps' pointer state). Code: one blank per swap (the interrupt).
 * The tables and constants are read from the user's S_1 (`extractWipeTables`, rules-tables.json `wipe`); nothing of the game is in this file.
 */

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;

export interface WipeMode {
  /** steps (the loop counter + 1) */ steps: number;
  /** BLTSIZE of each plane blit */ bltsize: number;
  /** B modulo (the saved buffer) */ bmod: number;
  /** C / D modulo (the screen) */ cdmod: number;
  /** per step: the dest offset (screen bytes), the source offset (buffer bytes) */ offs: number[];
  /** per step: the pattern word (BLTADAT) */ pat: number[];
}
export interface WipeTables {
  slow: WipeMode; fast: WipeMode;
  /** the saved buffer's plane stride (LEA d16(A1),A1 at +0x2386C) */ srcPlane: number;
  /** the region of +0x26482 (the save) and +0x249DA (the copy back): x, y, w, h (inline words) */ save: number[]; copy: number[];
}

/** moveq #v,Dn / move.w #v,Dn at `at`: [reg, value, length] or null */
function imm(s1: Uint8Array, at: number): [number, number, number] | null {
  const op = u16(s1, at);
  if ((op & 0xf100) === 0x7000) return [(op >> 9) & 7, (op << 24) >> 24, 2];
  if ((op & 0xf1ff) === 0x303c) return [(op >> 9) & 7, u16(s1, at + 2), 4];
  return null;
}
const lea = (s1: Uint8Array, at: number, op: number) => (u16(s1, at) === op ? at + 2 + s16(s1, at + 2) : -1);

function readMode(s1: Uint8Array, at: number): WipeMode | null {
  const r: Record<number, number> = {};
  for (let i = 0; i < 4; i++) { const v = imm(s1, at); if (!v) return null; r[v[0]] = v[1]; at += v[2]; }
  const offAt = lea(s1, at, 0x47fa), patAt = lea(s1, at + 4, 0x49fa);
  if (offAt < 0 || patAt < 0 || [4, 5, 6, 7].some(k => r[k] === undefined)) return null;
  const steps = r[4] + 1;
  return { steps, bltsize: r[5] & 0xffff, bmod: r[6], cdmod: r[7], offs: Array.from({ length: 2 * steps }, (_, i) => s16(s1, offAt + 2 * i)), pat: Array.from({ length: steps }, (_, i) => u16(s1, patAt + 2 * i)) };
}

/** read the wipe's constants and tables from the user's S_1, each through the instruction that uses it; null when the image is not the one the port knows */
export function extractWipeTables(s1: Uint8Array): WipeTables | null {
  if (s1.length < 0x24a00) return null;
  // +0x237EE BSR +0x26482 + 4 inline words; +0x237FA BSR +0x249DA; +0x249E2 BSR +0x2494A + 4 inline words; +0x23800 BNE.B (the fast mode); +0x2386C LEA $E38(A1),A1
  if (u16(s1, 0x237ee) !== 0x6100 || 0x237f0 + s16(s1, 0x237f0) !== 0x26482 || u16(s1, 0x237fa) !== 0x6100 || 0x237fc + s16(s1, 0x237fc) !== 0x249da) return null;
  if (u16(s1, 0x249e2) !== 0x6100 || 0x249e4 + s16(s1, 0x249e4) !== 0x2494a || (u16(s1, 0x23800) & 0xff00) !== 0x6600 || u16(s1, 0x2386c) !== 0x43e9) return null;
  // the slow mode follows the BNE.B at +0x23800, the fast one is its target
  const slow = readMode(s1, 0x23802), fast = readMode(s1, 0x23802 + ((s1[0x23801] << 24) >> 24));
  if (!slow || !fast) return null;
  return { slow, fast, srcPlane: s16(s1, 0x2386e), save: [0, 1, 2, 3].map(i => u16(s1, 0x237f2 + 2 * i)), copy: [0, 1, 2, 3].map(i => u16(s1, 0x249e6 + 2 * i)) };
}

/** the mode the wipe runs: the flagged entry +0x237CE always the 16 steps, +0x237E0 by the low word of d0 */
export const wipeMode = (T: WipeTables, d0: number, flagged = false): WipeMode => (flagged || (d0 & 0xffff) === 0 ? T.slow : T.fast);

// ------------------------------------------------------------------ the blits (harness)
/** the screen state the wipe works on: A5's two plane tables (+0x7C / +0x94, six plane addresses each), the buffer state A5+0x46C, the buffer A5+0xAC, the save offsets */
export interface WipeEnv { a5: number; p7c: number[]; p94: number[]; b46c: number; buf: number; o4b4: number; o4b8: number; flags: number[] /* A5+0x4A7, +0x4DF, +0x4E0 before */ }
/** one blit: [BLTCON0, BLTCON1, BLTAFWM, BLTALWM, BLTCPT, BLTBPT, BLTAPT, BLTDPT, BLTSIZE, BLTCMOD, BLTBMOD, BLTAMOD, BLTDMOD, BLTADAT]; registers a blit does not use are
 *  left as the previous blit left them on the hardware (the port writes -1 there: compare with `usedRegs`) */
export type Blit = number[];
export interface WipeRun { blits: Blit[]; swaps: number[] /* blit count before each swap */; after: { p464: number; p468: number; b46c: number; b46d: number; b4a7: number; b4df: number; b4e0: number; shown: number[] } }

/** +0x237E0 / +0x237CE run on `env`: the blits in order and the state after (the vertical-blank waits are not modelled: the hardware shows a swap at the next blank) */
export function wipeBlits(T: WipeTables, d0: number, env: WipeEnv, flagged = false): WipeRun {
  const m = wipeMode(T, d0, flagged), A5 = env.a5;
  let b46c = env.b46c & 1, b46d = 0, [b4a7, b4df, b4e0] = env.flags;
  let p464 = b46c ? A5 + 0x7c : A5 + 0x94, p468 = b46c ? A5 + 0x94 : A5 + 0x7c;
  const tab = (p: number) => (p === A5 + 0x7c ? env.p7c : env.p94);
  let shown: number[] = [];
  const blits: Blit[] = [], swaps: number[] = [];
  b4a7 = flagged ? 1 : 0;
  // +0x26482(x, y, w, h): the back screen -> the buffer (+0x4B4), A modulo (320 - w) / 8, D modulo 0, plane stride +0x4B8 or w / 8 * h
  {
    const [x, y, w, h] = T.save, off = y * 40 + (x >> 3), size = (h << 6) + (w >> 4), step = env.o4b8 || (w >> 3) * h;
    let d = (env.buf + env.o4b4) >>> 0;
    for (let p = 0; p < 6; p++) { blits.push([0x9f0, 0, 0xffff, 0xffff, -1, -1, (tab(p464)[p] + off) >>> 0, d, size, -1, -1, (320 - w) >> 3, 0, -1]); d = (d + step) >>> 0; }
  }
  const copy = () => {   // +0x249DA -> +0x2494A(x, y, w, h): the shown screen -> the back screen
    const [x, y, w, h] = T.copy, off = y * 40 + (x >> 3), size = (h << 6) + (w >> 4), mod = (320 - w) >> 3;
    for (let p = 0; p < 6; p++) blits.push([0x9f0, 0, 0xffff, 0xffff, -1, -1, (tab(p468)[p] + off) >>> 0, (tab(p464)[p] + off) >>> 0, size, -1, -1, mod, mod, -1]);
  };
  const swap = () => {   // +0x203A0: the back screen's planes to the shown list A5+0x46E, A5+0x46D = 1, A5+0x46C ^= 1 picks the new back screen
    if (b4a7) { b4df = 1; b4e0 = 1; }
    swaps.push(blits.length);
    shown = tab(p464).slice(); b46d = 1; b46c ^= 1;
    if (b46c) { p468 = A5 + 0x94; p464 = A5 + 0x7c; } else { p468 = A5 + 0x7c; p464 = A5 + 0x94; }
  };
  copy();
  for (let k = 0; k < m.steps; k++) {
    const dOff = m.offs[2 * k], sOff = m.offs[2 * k + 1];
    let src = env.buf >>> 0;
    for (let p = 0; p < 6; p++) {
      const dst = (tab(p464)[p] + dOff) >>> 0;
      blits.push([0x7ca, 0, 0xffff, 0xffff, dst, (src + sOff) >>> 0, -1, dst, m.bltsize, m.cdmod, m.bmod, 0, m.cdmod, m.pat[k]]);
      src = (src + T.srcPlane) >>> 0;
    }
    swap(); copy(); swap();
  }
  return { blits, swaps, after: { p464, p468, b46c, b46d, b4a7, b4df, b4e0, shown } };
}

/** the registers a blit uses (by BLTCON0's channel bits; BLTADAT when channel A is off): indices into a `Blit` */
export function usedRegs(con0: number): number[] {
  const a = (con0 & 0x800) !== 0, b = (con0 & 0x400) !== 0, c = (con0 & 0x200) !== 0, d = (con0 & 0x100) !== 0;
  return [0, 1, 2, 3, 8, ...(c ? [4, 9] : []), ...(b ? [5, 10] : []), ...(a ? [6, 11] : [13]), ...(d ? [7, 12] : [])];
}

// ------------------------------------------------------------------ the picture
/**
 * The step at which each view pixel takes the new picture (`w` x `h`, row-major; -1 = never): pixel (x, y) is written by step k when its row is one of the blit's rows
 * (the source offset's row, then every (B modulo + row bytes) / row bytes rows, BLTSIZE's height of them) and the pattern word's bit 15 - (x & 15) is set.
 */
export function revealSteps(m: WipeMode, w = 208, h = 140, rowBytes = 26): Int16Array {
  const out = new Int16Array(w * h).fill(-1);
  const every = (m.bmod + rowBytes) / rowBytes, rows = m.bltsize >> 6, words = m.bltsize & 63;
  for (let k = 0; k < m.steps; k++) {
    const r0 = Math.floor(m.offs[2 * k + 1] / rowBytes), x0 = (m.offs[2 * k + 1] % rowBytes) * 8;
    for (let j = 0; j < rows; j++) {
      const y = r0 + j * every; if (y >= h) break;
      for (let x = x0; x < Math.min(w, x0 + words * 16); x++) {
        if (!((m.pat[k] >> (15 - ((x - x0) & 15))) & 1)) continue;
        const i = y * w + x; if (out[i] < 0) out[i] = k;
      }
    }
  }
  return out;
}

/** how many steps are on the screen `blanks` vertical blanks after the wipe started: step k is shown at the blank after its first swap (2k + 1), the wipe ends after 2 * steps */
export const stepsShown = (m: WipeMode, blanks: number) => Math.max(0, Math.min(m.steps, Math.floor((blanks + 1) / 2)));
export const wipeBlanks = (m: WipeMode) => 2 * m.steps;

/** compose the shown view: the new picture where the pixel's step is below `shown`, the old picture elsewhere (RGBA, same size) */
export function composeWipe(steps: Int16Array, shown: number, oldPx: Uint8ClampedArray, newPx: Uint8ClampedArray, out: Uint8ClampedArray = new Uint8ClampedArray(newPx.length)): Uint8ClampedArray {
  for (let i = 0; i < steps.length; i++) {
    const src = steps[i] >= 0 && steps[i] < shown ? newPx : oldPx, o = 4 * i;
    out[o] = src[o]; out[o + 1] = src[o + 1]; out[o + 2] = src[o + 2]; out[o + 3] = src[o + 3];
  }
  return out;
}

/**
 * MoveParty's tail (+0x16F0A..+0x16F78, code): which wipe a party step runs. Verdicts 4 / 9 (a teleporter on the map, +0x16ED0..+0x16EF8): the flagged entry. The verdicts that
 * reach +0x16F0A (0, 5, 6: no pit, no stairs, no map teleport): the darkness test, cell bit 29 of the old square against the new with the light counter A4+0x1754 at 0: the
 * plain wipe with d0 = 0. Anything else: no wipe (the plain redraw).
 */
export function stepWipe(verdict: number, oldCell: number, newCell: number, light: number): { flagged: boolean; d0: number } | null {
  if (verdict === 4 || verdict === 9) return { flagged: true, d0: 0 };
  if (verdict === 2 || verdict === 3 || verdict === 1 || verdict === 7 || verdict === 8) return null;
  if (((oldCell ^ newCell) & 0x20000000) !== 0 && (light & 0xffff) === 0) return { flagged: false, d0: 0 };
  return null;
}
