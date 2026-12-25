/**
 * Wizardry 6 (Amiga): the combat screen (game-rules section 17, pass 12). Ports of Bane's routines, checked against the game under the Unicorn
 * harness (oracle/screen3.py, __tests__/screen3.test.ts):
 *  - the combat windows: LAB_0AB5's window part (CODE+0x1944a), the round start / end of LAB_0C9F (CODE+0x1ea22..0x1eb98), the group list
 *    LAB_0AC4 with its row-18 header LAB_0AC2, the allies' view shrink and line LAB_0ACD and the restore, the teardown LAB_0A99 (CODE+0x18fca);
 *  - the monsters in the view: the picture slot pick LAB_098A / LAB_097E, the formation LAB_0A69 (LAB_0A64 / LAB_0A5C / LAB_09AF), the frame
 *    state machine LAB_0A7C with its scene build LAB_0A49 (animator LAB_0A34, sorted insert LAB_0A41) and entry draw LAB_0A54, whole frames
 *    LAB_0A87, the entry animation LAB_0A89, and the cel drawer LAB_0229 (CODE+0x35e6) with its compose step LAB_0251.
 * State lives where the game keeps it (A4 displacements and the group records the combat code shares, see planner.ts), read and written
 * through a byte memory; the .PIC slot buffer (LAB_00DA) is a `W6PicBank`. Nothing here holds game data: pictures, section-8 records and
 * text come from the caller (the user's files).
 */
import type { W6Screen, W6Win, W6PlayWindows } from './screen';
import { coverOf, printMessage } from './screen';

export interface W6Bytes {
  u8(a: number): number; w8(a: number, v: number): void; u16(a: number): number; w16(a: number, v: number): void; u32(a: number): number;
}

const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;

// ---- A4 displacements ---------------------------------------------------------------------------------------------------------------------
export const D = {
  members: -15266, records: -15294, groups: -15140, rows: -15104, grid: -15160, jx: -15124, jy: -15114, placed: -10860,
  slotPic: -15096, slotUsed: -15086, slotRec: -15076, anim: -11936, toggle: -11736, scene: -15238, count: -15190, phase: -15132,
  front: -10840, entryMsg: -10862, keyBase: -31744, slide: -31724,
} as const;
export const SEC8_SIZE = 314;
/** LAB_0222: each picture slot's offset in the 0x1e800-byte .PIC buffer LAB_00DA */
export const SLOT_OFFSETS = [0, 0x1c00, 0x3c00, 0x6c00, 0x8000, 0xe400, 0x14800, 0x1ac00, 0x1c000, 0x1d400] as const;
/** LAB_098A's two-slot pictures (a jump on the picture number) */
export const WIDE_PICTURES: ReadonlySet<number> = new Set([9, 13, 27, 28, 32, 34, 45, 47, 50, 54]);

export class W6PicBank { readonly buf = new Uint8Array(0x1e800); }

export interface W6SceneIO {
  /** Random(n) (CODE+0xb9c) on the game's generator */
  random(n: number): number;
  /** LAB_0554 (CODE+0xa810): the 3D view into the drawing BitMap; it also sets the monster rows shown (A4-15104) */
  redraw(): void;
  /** CODE+0x40d0 on the view window: the drawing BitMap to the display */
  present(): void;
  /** the sound player CODE+0xc86 */
  sound(n: number): void;
  /** the timer wait CODE+0x257e (an empty scene entry costs two) */
  wait(): void;
  /** LoadRecord(8, ..., pic): the picture's 314-byte section-8 record */
  section8(pic: number): Uint8Array | undefined;
  /** MON<NN>.PIC */
  picFile(pic: number): Uint8Array | undefined;
  /** optional: called as every scene step starts (a view records its pictures here) */
  step?(): void;
  /** LAB_0A89's row-18 line (message 0x7e9) when A4-10862 is 1; optional */
  entryLine?(id: number): void;
}

export interface W6SceneCtx { m: W6Bytes; a4: number; io: W6SceneIO; bank: W6PicBank; draw: Uint8Array; plane?: number; skin?: W6MonsterSkin }
/**
 * Remake addition (not the game's): another picture set for the monsters (remake/monster-art.ts). It is told what each scene entry stands for and may draw
 * it in the entry's place, on a layer of its own; it reads the scene and writes nothing, so the rules, the generator and the scene list are the same with it.
 */
export interface W6SceneTag { g: number; row: number; col: number }
export interface W6MonsterSkin {
  /** what each entry of the scene list stands for, in the list's order (null: a burst, a missile) */
  tags: (W6SceneTag | null)[]; tag: W6SceneTag | null;
  /** a new picture begins (the view was redrawn) / it is put on the display */
  begin(): void; present(c: W6SceneCtx): void;
  /** true when entry `k` has been drawn here and the game's own picture is left out */
  entry(c: W6SceneCtx, k: number): boolean;
}

const grp = (c: W6SceneCtx, g: number) => c.m.u32(c.a4 + D.members + 4 * g);
const rec = (c: W6SceneCtx, g: number) => c.m.u32(c.a4 + D.records + 4 * g);
const sr = (c: W6SceneCtx, slot: number, off: number) => c.m.u8(c.a4 + D.slotRec + slot * SEC8_SIZE + off);
const w = (c: W6SceneCtx, d: number) => s16(c.m.u16(c.a4 + d));
const cellW = (c: W6SceneCtx, d: number, row: number, col: number) => c.a4 + d + row * 10 + col * 2;
const entry = (c: W6SceneCtx, k: number) => c.m.u32(c.a4 + D.scene + 4 * k);

// ---- picture slots ------------------------------------------------------------------------------------------------------------------------
/** LAB_097E (CODE+0x15cf2): the section-8 record and MON<NN>.PIC into the slot; the slot (and the next ones by record +308) marked */
export function loadSlot(c: W6SceneCtx, pic: number, slot: number): void {
  const { m, a4 } = c;
  if (m.u8(a4 + D.slotPic + slot) === (pic & 0xffff)) return;
  const r = c.io.section8(pic);
  const base = a4 + D.slotRec + slot * SEC8_SIZE;
  for (let i = 0; i < SEC8_SIZE; i++) m.w8(base + i, r?.[i] ?? 0);
  const len = m.u32(base + 4), f = c.io.picFile(pic);
  const off = SLOT_OFFSETS[slot];
  if (f && off !== undefined) c.bank.buf.set(f.subarray(0, Math.min(len, f.length, c.bank.buf.length - off)), off);
  for (let k = 0; k <= m.u8(base + 308); k++) { m.w8(a4 + D.slotPic + slot + k, pic); m.w8(a4 + D.slotUsed + slot + k, 1); }
}

/** LAB_098A (CODE+0x15ebc): a slot already holding the picture, else the last free run of slots 4..6 (loaded); -1 when none */
export function pickSlot(c: W6SceneCtx, pic: number): number {
  const { m, a4 } = c;
  const wd = WIDE_PICTURES.has(pic) ? 1 : 0;
  let cand = -1;
  for (let s = 4; s < 7 - wd; s++) {
    let hit = true, free = true;
    for (let k = 0; k <= wd; k++) {
      if (!(m.u8(a4 + D.slotPic + s + k) === pic && m.u8(a4 + D.slotUsed + s + k) === 1)) hit = false;
      if (m.u8(a4 + D.slotUsed + s + k)) free = false;
    }
    if (hit) return s;
    if (free) cand = s;
  }
  if (cand !== -1) { m.w8(a4 + D.slotPic + cand, 0xff); loadSlot(c, pic, cand); }
  return cand;
}

// ---- formation ------------------------------------------------------------------------------------------------------------------------------
/** LAB_09AF (CODE+0x16552): each part's animation (sequence, frame, countdown) for a front-row column */
export function initAnim(c: W6SceneCtx, g: number, col: number): void {
  const { m, a4, io } = c;
  const slot = m.u8(grp(c, g) + 411), pic = m.u8(a4 + D.slotPic + slot);
  for (let k = 0; k < sr(c, slot, 312); k++) {
    const fixed = sr(c, slot, 309);
    let seq: number, fr: number;
    if (fixed > 0 && fixed !== 0xff && pic !== 0x2e && pic !== 0x24) {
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

/** LAB_0A5C (CODE+0x18a8c): the group's first unplaced member to the cell; 0 when placed, -1 when not */
function placeMember(c: W6SceneCtx, g: number, row: number, col: number): number {
  const { m } = c;
  if (g > w(c, D.groups)) return -1;
  const G = grp(c, g);
  if (row === 1 && sr(c, m.u8(G + 411), 306) === 0) return -1;
  for (let i = 0; i < m.u8(G + 413); i++) {
    const M = G + 44 * i;
    if (m.u8(M + 42) !== 0xff) continue;
    m.w16(cellW(c, D.placed, row, col), 1);
    m.w16(cellW(c, D.grid, row, col), g);
    m.w8(M + 42, row * 10 + col);
    if (row === 0) initAnim(c, g, col);
    return 0;
  }
  return -1;
}

/** LAB_0A64 (CODE+0x18b9e): groups g..3 in turn */
function placeFrom(c: W6SceneCtx, g: number, row: number, col: number): void {
  for (; g <= 3; g++) if (placeMember(c, g, row, col) === 0) return;
}

/** LAB_0A69 (CODE+0x18bcc): fill the 2 x 5 formation grid's empty cells in a random column order */
export function placeGroups(c: W6SceneCtx): void {
  const { m, io } = c;
  for (let row = 0; row <= w(c, D.rows); row++) {
    const used = [0, 0, 0, 0, 0];
    for (let col = 0; col < 5; col++) m.w16(cellW(c, D.placed, row, col), 0);
    for (let k = 0; k < 5; k++) {
      let col: number;
      do col = io.random(5); while (used[col] === 1);
      if (used[0] === 0 && w(c, D.front) === 1) col = 0;
      used[col] = 1;
      if (m.u16(cellW(c, D.grid, row, col))) continue;
      const n = w(c, D.groups);
      if (row === 0) {
        if (col < 3 || n === 1) placeFrom(c, 1, row, col);
        else if (col === 3 || w(c, D.rows) === 1 || n === 2) placeFrom(c, 2, row, col);
        else placeFrom(c, 3, row, col);
      } else if (row === 1) {
        if (n === 1) placeFrom(c, 1, row, col);
        else if (col === 1 || col === 2 || n === 2) placeFrom(c, 2, row, col);
        else placeFrom(c, 3, row, col);
      }
    }
  }
}

// ---- scene --------------------------------------------------------------------------------------------------------------------------------
/** LAB_0A34 (CODE+0x18038): the front-row cell's cel list, one cel per animated part; advances the animation unless the member is down */
export function animCels(c: W6SceneCtx, g: number, col: number): number[] {
  const { m, a4, io } = c;
  const G = grp(c, g), slot = m.u8(G + 411), pic = m.u8(a4 + D.slotPic + slot);
  let mi = 0;
  for (let i = 0; i < m.u8(G + 413); i++) if (s8(m.u8(G + 44 * i + 42)) === col) mi = i;
  const M = G + 44 * mi, out: number[] = [];
  for (let k = 0; k < sr(c, slot, 312); k++) {
    const a = a4 + D.anim + col * 40 + k * 4;
    let fr: number;
    if (m.u8(M + 34) === 2 || m.u8(M + 17) > 0 || m.u8(M + 16) > 0) fr = sr(c, slot, 104 + m.u8(a));
    else {
      fr = m.u8(a + 1);
      const left = s16(m.u8(a + 2) - 1);
      if (left > 0) m.w8(a + 2, left);
      else {
        const seq = m.u8(a);
        fr = (fr + 1) & 0xffff;
        if (fr > ((sr(c, slot, 104 + seq) + sr(c, slot, 114 + seq) - 1) & 0xffff)) {
          const ns = (io.random(sr(c, slot, 94 + k)) + sr(c, slot, 84 + k)) & 0xffff;
          m.w8(a, ns);
          fr = sr(c, slot, 104 + ns);
        }
        m.w8(a + 1, fr);
        m.w8(a + 2, io.random(sr(c, slot, 126 + fr * 4)) + sr(c, slot, 125 + fr * 4));
      }
    }
    let cel = sr(c, slot, 124 + fr * 4);
    if (pic === 0x28 && k === 4) cel = 0;
    if (cel) out.push(cel);
  }
  return out;
}

/** LAB_0A41 (CODE+0x18338): insert into the scene list, sorted by key (after equal keys) */
export function insertEntry(c: W6SceneCtx, key: number, slot: number, x: number, y: number, c0: number, c1: number, flags: number, cels: number[]): void {
  const { m, a4 } = c;
  const n = w(c, D.count);
  let i = 0;
  while (i < n && !((key & 0xffff) < m.u8(entry(c, i) + 20))) i++;
  for (let k = n; k > i; k--) { const to = entry(c, k), from = entry(c, k - 1); for (let b = 0; b < 24; b++) m.w8(to + b, m.u8(from + b)); }
  if (i >= 12) throw new Error('wizardry6: combat scene list overflow (the game hangs in a sound loop)');
  const e = entry(c, i);
  m.w8(e + 20, key); m.w8(e + 21, slot); m.w16(e, x); m.w16(e + 2, y); m.w16(e + 4, c0); m.w16(e + 6, c1); m.w8(e + 22, flags);
  cels.forEach((v, k) => m.w8(e + 8 + k, v)); m.w8(e + 8 + cels.length, 0);
  m.w16(a4 + D.count, n + 1);
  if (c.skin) c.skin.tags.splice(i, 0, c.skin.tag);
}

/** LAB_0A49 (CODE+0x1847e): one formation cell into the scene list (front row: the animated parts; back row: record +306) */
export function buildCell(c: W6SceneCtx, row: number, col: number, xoff: number, round = false): void {
  const { m, a4, io } = c;
  const g = w(c, D.grid + row * 10 + col * 2);
  if (g < 1 || g > 3 || row > w(c, D.rows)) return;
  const slot = m.u8(grp(c, g) + 411);
  const cels = row === 0 ? animCels(c, g, col) : sr(c, slot, 306) ? [sr(c, slot, 306)] : [];
  if (!cels.length) return;
  const par = col % 2, cell = row * 5 + col;
  if (io.random(10) === 9) {
    m.w8(a4 + D.jx + cell, io.random(sr(c, slot, 310)));
    m.w8(a4 + D.jy + cell, io.random(sr(c, slot, 311)));
  }
  const c1 = cels[0]!;
  const xb = sr(c, slot, 8 + (c1 - 1) * 2 + par);
  if (!round && sr(c, slot, 309)) xoff = 0;
  let key = sr(c, slot, 127 + (c1 - 1) * 4);
  if (!key) key = s16(m.u8(a4 + D.keyBase + cell) - g);
  let x = s16(m.u8(a4 + D.jx + cell) + s8(sr(c, slot, 284 + row * 10 + col * 2)) + xoff + xb);
  if (!round) {
    if (x < 0) x = 0;
    else if (x >= 0xf8) return;
  }
  const y = s16(m.u8(a4 + D.jy + cell) + sr(c, slot, 58 + c1 - 1) + s8(sr(c, slot, 285 + row * 10 + col * 2)));
  if (c.skin) c.skin.tag = { g, row, col };
  insertEntry(c, key, slot, x, y, 0x48, 0xf8, par, cels);
  if (c.skin) c.skin.tag = null;
}

// ---- the round's copy of the scene (LAB_0D6B .. LAB_0D9F, game-rules 46) --------------------------------------------------------------------
/** words of the round's scene: the burst per formation cell, 'play sound 5', the burst counter */
export const RS = { burst: -10478, vanish: -10458, count: -11734, burstX: -31814, burstY: -31794, path: -31010, missileSound: -10486 } as const;
/** LAB_0D90's picture per burst value (+10 in the back row): [cel, mirrored]; a value not listed shows cel 1; 7 and 15 end the burst */
const BURST_CEL: Readonly<Record<number, readonly [number, number]>> = {
  0: [5, 0], 1: [3, 0], 2: [3, 1], 3: [2, 0], 4: [2, 1], 5: [1, 0], 6: [1, 1], 10: [4, 0], 11: [2, 0], 12: [2, 1], 13: [1, 0], 14: [1, 1],
};
const BURST_KEY: Readonly<Record<number, number>> = { 0: 29, 1: 50, 2: 50, 3: 24, 4: 24, 10: 14, 11: 19, 12: 19, 13: 9, 14: 9 };

/** LAB_0D90(row, col) (CODE+0x216c0): the cell's burst into the scene list (slot 0), moving on one picture every third frame */
export function burstEntry(c: W6SceneCtx, row: number, col: number): void {
  const { m, a4 } = c;
  const at = cellW(c, RS.burst, row, col), v = s16(m.u16(at));
  if (v === -1) return;
  if (w(c, RS.count) === 1 && v === 1) m.w16(a4 + RS.vanish, 1);
  const d = s16(v + row * 10);
  if (d === 7 || d === 15) { m.w16(at, -1 & 0xffff); return; }
  const [cel, mirror] = BURST_CEL[d] ?? [1, 0];
  const y = s16(s16(m.u16(cellW(c, RS.burstY, row, col))) + sr(c, 0, 58 + cel - 1) - (row === 1 ? 8 : 0));
  const x = s16(s16(m.u16(cellW(c, RS.burstX, row, col))) + sr(c, 0, 8 + (cel - 1) * 2));
  insertEntry(c, BURST_KEY[row * 10 + col] ?? 30, 0, x, y, 0x48, 0xf8, mirror, [cel]);
  if (w(c, RS.count) === 0) m.w16(at, (v + 1) & 0xffff);
}

/** LAB_0D88's scene build (phase -1) of the round: cell by cell its monster then its burst */
export function buildRound(c: W6SceneCtx): void {
  for (let row = 0; row < 2; row++) for (let col = 0; col < 5; col++) { buildCell(c, row, col, 0, true); burstEntry(c, row, col); }
}

/**
 * LAB_0E13 (CODE+0x229e4): one step of the round's scene. As `frameStep`, but the frame's end also plays sound 5 when a burst asked for it and counts
 * the burst counter mod 3, and the scene build is the round's ({@link buildRound}).
 */
export function roundStep(c: W6SceneCtx, sound: (n: number) => void): void {
  const { m, a4 } = c;
  const ph = w(c, D.phase);
  if (ph === -1) {
    c.io.step?.();
    buildRound(c);
    m.w16(a4 + D.phase, 0);
    return;
  }
  if (ph === -3) {
    if (w(c, RS.vanish) === 1) sound(5);
    m.w16(a4 + RS.vanish, 0);
    m.w16(a4 + RS.count, (w(c, RS.count) + 1) % 3);
  }
  frameStep(c);
}

/** missile directions drawn unmirrored toward one side (LAB_0D9F) */
const MISSILE_SIDE: ReadonlySet<number> = new Set([6, 8, 10, 11, 12, 13, 15]);

/**
 * LAB_0D9F (CODE+0x21940) after its first whole frame: the three frames of missile `kind` from attacker (ag, ai) at formation row `row`
 * toward member `member`; each frame redraws the view, adds the missile to the list, and runs on to the frame's present. `step` is one
 * scene step, `sound` the player.
 */
export function missileFrames(c: W6SceneCtx, ag: number, ai: number, kind: number, member: number, step: () => void, sound: (n: number) => void): void {
  const { m, a4 } = c;
  const slot = kind < 5 ? 7 : kind < 13 ? 8 : 9, sub = kind < 5 ? kind : kind < 13 ? kind - 5 : kind - 13;
  let base: number, offsets: number[], side: number, mirror: number;
  if (ag === 0 || ag === 6) {
    base = 0; offsets = [2, 1, 0]; side = ai % 2; mirror = ai % 2;
  } else {
    base = 1; offsets = [0, 1, 2];
    const odd = !(member === -1 || member % 2 === 0);
    side = odd ? 1 : 0;
    mirror = MISSILE_SIDE.has(kind) === odd ? 1 : 0;
  }
  sound(m.u16(a4 + RS.missileSound));
  const first = sr(c, slot, 104 + sub);
  for (let k = 0; k < 3; k++) {
    const cel = (offsets[k]! + sr(c, slot, 124 + first * 4)) & 0xff;
    m.w16(a4 + D.phase, -2 & 0xffff);
    step();
    const i = a4 + RS.path + kind * 24 + base * 12 + side * 6 + k * 2;
    insertEntry(c, 42, slot, m.u8(i), m.u8(i + 1), 0x48, 0xf8, mirror, [cel]);
    do step(); while (w(c, D.phase) !== -2);
  }
  // the hit's burst after the frames (LAB_0D9F's flag) is the caller's
}

/** LAB_0A54 (CODE+0x18730): draw scene entry k (pictures 0x14 / 0x23 / 0x36 / 0x39 cel by cel with their own offsets) */
export function drawEntry(c: W6SceneCtx, k: number): void {
  const { m, a4 } = c;
  const e = entry(c, k);
  if (m.u8(e + 20) === 0xff) { c.io.wait(); c.io.wait(); return; }
  if (c.skin?.entry(c, k)) return;
  const slot = m.u8(e + 21), pic = m.u8(a4 + D.slotPic + slot), fl = m.u8(e + 22);
  const ex = s16(m.u16(e)), ey = s16(m.u16(e + 2)), c0 = m.u16(e + 4), c1 = m.u16(e + 6);
  if (pic === 0x14 || pic === 0x23 || pic === 0x36 || pic === 0x39) {
    const first = m.u8(e + 8);
    for (let i = 0; m.u8(e + 8 + i); i++) {
      const cel = m.u8(e + 8 + i);
      if (pic === 0x36 && cel === 8) { m.w8(e + 8 + i, 9); i--; }
      const x = s16(ex - sr(c, slot, 8 + (first - 1) * 2 + (fl & 1)) + sr(c, slot, 8 + (cel - 1) * 2 + (fl & 1)));
      const y = s16(ey - sr(c, slot, 58 + first - 1) + sr(c, slot, 58 + cel - 1));
      drawCels(c.bank, slot, x, y, c0, c1, fl, [cel], c.draw, c.plane);
    }
  } else {
    const cels: number[] = [];
    for (let i = 0; m.u8(e + 8 + i); i++) cels.push(m.u8(e + 8 + i));
    drawCels(c.bank, slot, ex, ey, c0, c1, fl, cels, c.draw, c.plane);
  }
}

/** LAB_0A7C (CODE+0x18d30): one step of the frame state machine on A4-15132 (-2 view redraw, -1 scene build, 0..11 entries, -3 present) */
export function frameStep(c: W6SceneCtx): void {
  const { m, a4 } = c;
  const ph = w(c, D.phase);
  c.io.step?.();
  if (ph === -3) {
    c.io.present();
    c.skin?.present(c);
    const t = s16(m.u16(a4 + D.toggle) + 1);
    m.w16(a4 + D.toggle, t % 2);
  } else if (ph === -2) {
    c.io.redraw();
    if (c.skin) { c.skin.tags = []; c.skin.begin(); }
    for (let k = 0; k < 12; k++) m.w8(entry(c, k) + 20, 0xff);
    m.w16(a4 + D.count, 0);
  } else if (ph === -1) {
    for (let row = 0; row < 2; row++) for (let col = 0; col < 5; col++) buildCell(c, row, col, 0);
  } else drawEntry(c, ph);
  const n = s16(w(c, D.phase) + 1);
  m.w16(a4 + D.phase, n === 12 ? -3 : n);
}

/** LAB_0A87 (CODE+0x18df6): one whole frame */
export function frame(c: W6SceneCtx): void {
  c.m.w16(c.a4 + D.phase, -2);
  do frameStep(c); while (w(c, D.phase) !== -2);
}

/**
 * LAB_0A89 (CODE+0x18e10): the monsters slide in over four frames (offsets A4-31724[flag * 4 + step], away from the centre by column), a random
 * step plays sound 14; yields after each step's frame so a view can pace it (`entryAnimation` runs it through).
 */
export function* entrySteps(c: W6SceneCtx, flag: number): Generator<number, void, void> {
  const { m, a4, io } = c;
  if (w(c, D.entryMsg) === 1) { io.entryLine?.(0x7e9); m.w16(a4 + D.entryMsg, 0); }
  const at = io.random(4);
  for (let step = 0; step < 4; step++) {
    if ((io.random(8) === 0 || step === at) && m.u8(rec(c, 1) + 210) > 0) io.sound(14);
    m.w16(a4 + D.phase, -2);
    frameStep(c);
    for (let row = 0; row < 2; row++) for (let col = 0; col < 5; col++) {
      const t = m.u8(a4 + D.slide + flag * 4 + step);
      let v = col % 2 === 1 || col === 0 ? -t : t;
      if (m.u16(cellW(c, D.placed, row, col)) !== 1) v = 0;
      if (row === 0 && col === 0 && w(c, D.front) === 1) v = 0;
      buildCell(c, row, col, v);
    }
    m.w16(a4 + D.phase, 0);
    do frameStep(c); while (w(c, D.phase) !== -2);
    if (step < 3) yield step;
  }
  for (let row = 0; row < 2; row++) for (let col = 0; col < 5; col++) m.w16(cellW(c, D.placed, row, col), 0);
  m.w16(a4 + D.front, 0);
}
export function entryAnimation(c: W6SceneCtx, flag: number): void { for (const _ of entrySteps(c, flag)) { /* unpaced */ } }

// ---- the cel drawer ---------------------------------------------------------------------------------------------------------------------------
const REV = Uint8Array.from({ length: 256 }, (_, v) => { let r = 0; for (let b = 0; b < 8; b++) if (v & (1 << b)) r |= 0x80 >> b; return r; });

/**
 * LAB_0229 (CODE+0x35e6): compose the cels of one slot's picture into the 0x1400-byte work buffer (sized by the first cel; colour 15 is
 * transparent), mirror (flags bit 0) and flip (bit 1) it, blank the columns outside clip0..clip1 and blit it into the drawing BitMap at
 * (x, y) with transparency; rows from 144 down are not drawn. `plane` is the drawing BitMap's plane stride (8000 here, 0x2000 in the game).
 */
export function drawCels(bank: W6PicBank, slot: number, x: number, y: number, clip0: number, clip1: number, flags: number, cels: readonly number[], draw: Uint8Array, plane = 8000): void {
  const base = SLOT_OFFSETS[slot];
  if (base === undefined || !cels.length) return;
  const B = bank.buf, work = new Uint8Array(0x1400).fill(0xff);
  const d0 = base + ((cels[0]! - 1) & 0xff) * 26;
  const W = B[d0 + 4] ?? 0, H = B[d0 + 5] ?? 0;
  if (W + H === 0) return;
  const wr = (i: number, v: number) => { if (i >= 0 && i < work.length) work[i] = v; };
  const rd = (i: number) => (i >= 0 && i < work.length ? work[i]! : 0);
  for (const cel of cels) {
    if (!cel) break;
    // LAB_0251: the cel's present tiles (mask bits LSB first, row major) over the buffer
    const d = base + ((cel - 1) & 0xff) * 26;
    const off = ((B[d]! << 24) | (B[d + 1]! << 16) | (B[d + 2]! << 8) | B[d + 3]!) >>> 0;
    if (!off) continue;
    let src = base + off, mp = d + 6, a2 = flags & 2 ? W * 32 * (H - 1) : 0, bit = 1;
    for (let ty = 0; ty < H; ty++) {
      const row = mp;
      let b = bit, found = false;
      for (let tx = 0; tx < W; tx++) {
        if (B[mp]! & b) { found = true; break; }
        b = (b << 1) & 0xff;
        if (!b) { mp++; b = 1; }
      }
      if (!found) { bit = b; a2 += W * 32; }
      else {
        mp = row;
        if (flags & 1) a2 += (W - 1) * 32;
        for (let tx = 0; tx < W; tx++) {
          if (B[mp]! & bit) {
            for (let r = 0; r < 8; r++) {
              const t = B[src + r]! & B[src + 8 + r]! & B[src + 16 + r]! & B[src + 24 + r]!;
              for (let p = 0; p < 4; p++) wr(a2 + p * 8 + r, (rd(a2 + p * 8 + r) & t) | (B[src + p * 8 + r]! & ~t & 0xff));
            }
            src += 32;
          }
          a2 += 32;
          if (flags & 1) a2 -= 64;
          bit = (bit << 1) & 0xff;
          if (!bit) { mp++; bit = 1; }
        }
        if (flags & 1) a2 += W * 32 + 32;
      }
      if (flags & 2) a2 -= 2 * W * 32;
    }
  }
  const n = W * H * 32;
  if (flags & 1) for (let i = 0; i < n && i < work.length; i++) work[i] = REV[work[i]!]!;
  if (flags & 2) for (let g = 0; g < W * H * 4 && g * 8 + 8 <= work.length; g++) work.subarray(g * 8, g * 8 + 8).reverse();
  const column = (col: number, mask: number) => { for (let ty = 0; ty < H; ty++) for (let i = 0; i < 32; i++) { const k = (ty * W + col) * 32 + i; wr(k, mask === 0xff ? 0xff : rd(k) | mask); } };
  const sx = s16(x), w8 = W * 8;
  // left clip
  if (s16(clip0) > sx) {
    let k = (clip0 - x) & 0xffff;
    if (k >= (w8 & 0xffff)) return;
    for (let col = 0; k; col++) {
      if (k >= 8) { k -= 8; column(col, 0xff); } else { column(col, (0xff << (8 - k)) & 0xff); break; }
    }
  }
  // right clip
  const e = (w8 + x) & 0xffff;
  if (!(e < (clip1 & 0xffff))) {
    if (!(s16(clip1) > sx)) return;
    let k = (e - clip1) & 0xffff;
    for (let col = (w8 - k) >>> 3; k; col++) {
      const r = k & 7;
      if (!r) { k -= 8; column(col, 0xff); } else { k -= r; column(col, 0xff >> (8 - r)); }
    }
  }
  // the blit
  let d6: number, d7: number, at: number;
  const yy = (y & 0xffff) * 40;
  if (sx >= 0) { d6 = sx & 7; d7 = 8 - d6; at = yy + (sx >> 3); } else { const nx = -sx; d7 = nx & 7; d6 = 8 - d7; at = yy - 1 - (nx >>> 3); }
  const cov = coverOf.get(draw);
  const put = (p: number, i: number, keep: number, v: number) => { if (i >= 0 && i < plane) { const o = p * plane + i; draw[o] = (draw[o]! & keep) | v; } };
  let tb = 0;
  for (let ty = 0; ty < H; ty++, at += 320) for (let tx = 0; tx < W; tx++, tb += 32) {
    let a2 = at + tx;
    for (let r = 0; r < 8; r++, a2 += 40) {
      if (a2 >= 0x1680) break;
      const t = work[tb + r]! & work[tb + 8 + r]! & work[tb + 16 + r]! & work[tb + 24 + r]!;
      const v = 0xff00 | t;
      const kr = ((v >>> d6) | (v << (16 - d6))) & 0xff, kl = ((v << d7) | (v >>> (16 - d7))) & 0xff;
      if (cov) { if (a2 >= 0) cov[a2] = cov[a2]! | (~kr & 0xff); if (a2 >= -1) cov[a2 + 1] = cov[a2 + 1]! | (~kl & 0xff); }
      for (let p = 0; p < 4; p++) {
        const s = work[tb + p * 8 + r]! & ~t & 0xff;
        put(p, a2, kr, d6 >= 8 ? 0 : s >> d6);
        put(p, a2 + 1, kl, d7 >= 8 ? 0 : (s << d7) & 0xff);
      }
    }
  }
}

// ---- windows --------------------------------------------------------------------------------------------------------------------------------
export interface W6CombatWindows { group: W6Win; cmd: W6Win; ally?: W6Win }
type Msg = (id: number) => string | undefined;

function cstr(m: W6Bytes, a: number): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < 256; i++) { const v = m.u8(a + i); if (!v) break; out.push(v); }
  return Uint8Array.from(out);
}

/** the able count +414: members with state below 2 and no +16 / +17 status (LAB_0AC4 / LAB_0ACD) */
function countAble(m: W6Bytes, G: number): void {
  m.w8(G + 414, 0);
  for (let i = 0; i < m.u8(G + 413); i++) {
    const M = G + 44 * i;
    if (m.u8(M + 34) < 2 && !m.u8(M + 17) && !m.u8(M + 16)) m.w8(G + 414, m.u8(G + 414) + 1);
  }
}

/** LAB_0AB5's window part (CODE+0x1944a): the group window (0,19,19,5) and the combat command window (20,19,20,5), both deferred */
export function combatOpen(s: W6Screen, ws: W6PlayWindows): W6CombatWindows {
  if (ws.cmd) s.begin(ws.cmd);
  const group = s.create(0, 0x13, 0x13, 5, 0xb, -4, 0, 0);
  const cmd = s.create(0x14, 0x13, 0x14, 5, 0xa, -1, 0, 0);
  s.begin(cmd); s.begin(group);
  s.clear(ws.msg, 0);
  return { group, cmd };
}

/** LAB_0AC4 (CODE+0x19684) with LAB_0AC2: the row-18 header, then one line per group: count, name (singular / plural), able count */
export function groupList(s: W6Screen, ws: W6PlayWindows, win: W6Win, flag: number, m: W6Bytes, a4: number, msg: Msg): void {
  s.begin(ws.row18); s.gotoxy(ws.row18, 0x16, 0); printMessage(s, 0xdaf, ws.row18, 0x12, msg); s.end(ws.row18);
  s.begin(win); s.clear(win, 1);
  for (let g = 1; g <= s16(m.u16(a4 + D.groups)); g++) {
    const G = m.u32(a4 + D.members + 4 * g), R = m.u32(a4 + D.records + 4 * g);
    countAble(m, G);
    s.gotoxy(win, 0, g - 1); s.putText(win, (m.u8(G + 413) + 0x30) & 0xff, 6); win.cx = (win.cx + 1) & 0xff;
    s.putsText(win, cstr(m, R + 32 * m.u8(G + 412) + (m.u8(G + 413) === 1 ? 0 : 16)), 14);
    s.gotoxy(win, 0x13, g - 1); s.putText(win, (m.u8(G + 414) + 0x30) & 0xff, 9);
  }
  s.end(win);
  if (flag === 1) { s.redraw(ws.row18); s.redraw(win); }
}

/** LAB_0020 (CODE+0x3f4): blanks over columns x0..x1 of rows y0..y1 */
export function blankLine(s: W6Screen, win: W6Win, x0: number, y0: number, x1: number, y1: number): void {
  const n = Math.max(0, Math.min(80, x1 - x0 + 1));
  for (let y = y0; y <= y1; y++) { s.gotoxy(win, x0, y); s.putsText(win, ' '.repeat(n), 0); }
}

/** LAB_0ACD (CODE+0x1988a): the allies' line (group 6) under the shrunken view */
export function allyLine(s: W6Screen, win: W6Win, m: W6Bytes, a4: number, msg: Msg): void {
  s.begin(win); s.fill(win, 0x1c, 3, 0); s.gotoxy(win, 4, 0); printMessage(s, 0xdbc, win, 0x12, msg);
  blankLine(s, win, 0, 1, 0x15, 1);
  const G = m.u32(a4 + D.members + 24), R = m.u32(a4 + D.records + 24);
  countAble(m, G);
  s.gotoxy(win, 1, 1); s.putText(win, (m.u8(G + 413) + 0x30) & 0xff, 4); win.cx = (win.cx + 1) & 0xff;
  s.putsText(win, cstr(m, R + 32 * m.u8(G + 412) + (m.u8(G + 413) === 1 ? 0 : 16)), 12);
  s.gotoxy(win, 0x14, 1); s.putText(win, (m.u8(G + 414) + 0x30) & 0xff, 9);
  s.end(win);
}

/** LAB_0C9F's start (CODE+0x1ea22..0x1ea74): the group list in the command window, both windows shown, the divider marks */
export function roundOpen(s: W6Screen, ws: W6PlayWindows, cw: W6CombatWindows, m: W6Bytes, a4: number, msg: Msg): void {
  s.end(ws.row18); s.end(ws.row24);
  groupList(s, ws, cw.cmd, 0, m, a4, msg);
  s.end(cw.group); s.end(cw.cmd);
  s.dividerMark(ws.row18, ws.row18, 0); s.dividerMark(ws.row24, ws.row18, 0);
}

/** true when group 6 (allies) has members: LAB_0C9F shrinks the view for their line */
export const haveAllies = (m: W6Bytes, a4: number): boolean => m.u8(m.u32(a4 + D.members + 24) + 413) > 0;

/** CODE+0x1ea7e..0x1eae0: the view window to (9,4,22,12) and the allies' window (9,16,22,2) */
export function allyShrink(s: W6Screen, ws: W6PlayWindows, cw: W6CombatWindows, m: W6Bytes, a4: number, msg: Msg): void {
  s.destroy(ws.view, 0);
  ws.view = s.create(9, 4, 0x16, 0xc, 2, -1, 2, 0);
  cw.ally = s.create(9, 0x10, 0x16, 2, 0x10, -1, 0, 0);
  allyLine(s, cw.ally, m, a4, msg);
}

/** CODE+0x1eaf0..0x1eb36: the allies' window removed, the view back to (9,4,22,14) (the game then runs frames until the present) */
export function allyRestore(s: W6Screen, ws: W6PlayWindows, cw: W6CombatWindows): void {
  if (cw.ally) s.destroy(cw.ally, 0);
  cw.ally = undefined;
  s.destroy(ws.view, 0);
  ws.view = s.create(9, 4, 0x16, 0xe, 2, -1, 2, 0);
}

/** LAB_0C9F's end (CODE+0x1eb48..0x1eb98 around the monsters' planning LAB_0C96): both windows deferred, dividers refilled, messages cleared */
export function roundClose(s: W6Screen, ws: W6PlayWindows, cw: W6CombatWindows): void {
  s.begin(cw.group); s.begin(cw.cmd);
  s.fillDivider(ws.row18, ws.row18, 0); s.fillDivider(ws.row24, ws.row18, 0);
  s.clear(ws.msg, 0);
  s.begin(ws.row18); s.begin(ws.row24);
}

/** LAB_0A99 (CODE+0x18fca): the combat windows removed, the exploration bottom's frame restored; the monster slots freed */
export function combatClose(s: W6Screen, ws: W6PlayWindows, cw: W6CombatWindows, m?: W6Bytes, a4 = 0): void {
  s.destroy(cw.group, 0); s.destroy(cw.cmd, 0);
  s.end(ws.row18); s.end(ws.row24); if (ws.cmd) s.end(ws.cmd);
  s.fillDivider(ws.row18, ws.row18, 0);
  s.begin(ws.msg); s.fill(ws.msg, 0x1a, 3, 0);
  for (let r = 0; r < 5; r++) { s.gotoxy(ws.msg, 0x13, r); s.putTile(ws.msg, 0x1b, 3); }
  s.end(ws.msg);
  s.dividerMark(ws.row24, ws.row18, 0);
  if (m) for (let k = 0; k < 3; k++) m.w8(a4 + D.slotUsed + 4 + k, 0);
}
