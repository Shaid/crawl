/**
 * Evil's Doom (Amiga AGA): the static first-person view as the game draws it: walls, floor,
 * ceiling, doors with their frames and niches, decorations on wall faces and the pictures of
 * stairs and passages. A port of the draw-list builder (`PRG/BEL.dat` +0xAB72..+0xBA0A) and of
 * the list commands 2, 3, 5, 6, 7 and 8 (+0xC55C..+0xD0F8), checked against the game's own
 * routine (emu/view_oracle.py). NOT ported: floor items, objects and monsters (commands 1, 4
 * and 9), animations.
 */
import { GRID, gatherView, VIEW_CELLS, VIEW_W, VIEW_H, type EdDoor, type EdLevel, type Facing, type Slot } from './view-model.ts';

export const ROW = 46;
export const PLANE = 0x313c;

/** 18-byte face record (A6+$451A): a decoration of the module's MAIN bank on one face of a cell. */
export interface EdFace { x: number; y: number; facing: number; flag: number; bank: number }
/** 6-byte face record (A6+$4512): a decoration on one face, usually from the level's EVE bank. */
export interface EdEve { x: number; y: number; facing: number; frameSet: number; bank: number }

/** 38-byte monster record (A6+$451E), the fields the view reads. */
export interface EdMonster {
  x: number; y: number;
  /** 0..3 quadrant of the cell, 4 = the whole cell */
  quad: number;
  facing: number;
  /** slot of the level's monster files */
  type: number;
  flags: number;
}

export interface EdSceneLevel extends EdLevel {
  faces?: EdFace[];
  eves?: EdEve[];
  monsters?: EdMonster[];
  /** monsters keep their own facing word instead of turning with the party (CLL level 5) */
  rawMonsterFacing?: boolean;
  /** the picture number every monster is drawn with, whatever the list says: MINE levels 5 and 6
   *  take it from a state word (command handler, `CMPI.W #5/#6,level`) */
  monsterFrame?: number;
  /** passage records with their argument byte (the decoration bank of the stairs) */
  passages?: Array<{ x: number; y: number; type: number; arg?: number }>;
}

export interface EdArt {
  /** `WAL/<dng>.DT0` + `.DT1`, and its mirror (view-model.ts `mirrorArt`) */
  walls: Uint8Array;
  wallsMirrored: Uint8Array;
  slots: Slot[];
  /** the block at A6+2502: `EVE/<dng>.MAIN` with the level's door set loaded over it */
  main: Uint8Array;
  /** the level's `EVE/<dng>.<n>` file */
  eve: Uint8Array;
  /** the level's `MON/*` files by slot (A6+2542, +2546) */
  monsters?: Uint8Array[];
}

/** The module's static descriptor tables (module.ts `readSceneTables`). */
export interface EdSceneTables {
  /** A6+$3B04: 7 banks of 164 bytes */
  banks: Uint8Array;
  /** A6+$3C4C: door leaves */
  doors: Uint8Array;
  /** A6+$3CF0: door frames */
  frames: Uint8Array;
  /** 3 x 9 words: rows a moving door has risen, by depth and phase */
  slide: Uint8Array;
  /** per EVE file index, 8 longs: offsets of its banks 7.. */
  eveOffsets: Uint8Array;
}

export type Cmd =
  | { c: 2; bank: number; frame: number }
  | { c: 3; slot: number }
  | { c: 5; mask: number }
  | { c: 6; row: number; frame: number; phase: number }
  | { c: 7; art: number; frame: number }
  | { c: 8; bank: number; frame: number; flag: number }
  /** `pos` 1..11 = view cell; `type` = monster slot + 1, negative = drawn as a silhouette */
  | { c: 9; pos: number; quad: number; face: number; type: number };

const u16 = (d: Uint8Array, o: number) => ((d[o]! << 8) | d[o + 1]!) & 0xffff;
const s16 = (d: Uint8Array, o: number) => (u16(d, o) << 16) >> 16;
const u32 = (d: Uint8Array, o: number) => ((u16(d, o) << 16) | u16(d, o + 2)) >>> 0;

/** (column offsets as in `gatherView`) the map position of gathered cell `i` */
function cellPos(x: number, y: number, facing: number, i: number): [number, number] {
  const [fx, fy, rx, ry] = [[0, -1, 1, 0], [1, 0, 0, 1], [0, 1, -1, 0], [-1, 0, 0, -1]][facing]!;
  const [r, f] = VIEW_CELLS[i]!;
  return [x + f * fx! + r * rx!, y + f * fy! + r * ry!];
}

/** The draw list of one view (+0xAB72), painter's order. */
export function buildScene(level: EdSceneLevel, x: number, y: number, facing: Facing): Cmd[] {
  const c = gatherView(level, x, y, facing);
  const out: Cmd[] = [];
  const solid = (i: number) => (c[i]! & 0x80) !== 0;
  const bit = (i: number, b: number) => (c[i]! & (1 << b)) !== 0;
  const pos = (i: number) => cellPos(x, y, facing, i);
  const at = <T extends { x: number; y: number }>(list: T[] | undefined, i: number): T | undefined => {
    const [px, py] = pos(i);
    return list?.find((r) => r.x === px && r.y === py);
  };
  const wall = (slot: number) => out.push({ c: 3, slot });
  /** decorations of the face of solid cell `i` seen looking `turn` from the party's facing */
  const face = (i: number, frame: number, turn: number) => {
    const [px, py] = pos(i);
    const f = (facing + turn) & 3;
    if (bit(i, 4)) {
      // the first record of the cell decides: a record for another face hides later ones
      const r = level.faces?.find((q) => q.x === px && q.y === py);
      if (r && r.facing === f) out.push({ c: 8, bank: r.bank, frame, flag: r.flag });
    }
    if (bit(i, 5) && (px || py)) {
      const r = level.eves?.find((q) => q.x === px && q.y === py && q.facing === f);
      if (r) out.push({ c: 2, bank: r.bank, frame });
    }
  };
  /** +0xBA0C: the picture of a stairway or passage on an open cell */
  const passage = (i: number, frame: number) => {
    if (!bit(i, 2)) return;
    const [px, py] = pos(i);
    // every record on the cell is drawn (+0xBA5E loops)
    for (const r of level.passages ?? []) {
      if (r.x === px && r.y === py && !(frame === 0 && r.type === 9) && r.arg) out.push({ c: 2, bank: r.arg, frame });
    }
  };
  /** +0xBB50 (`half` 0, before a door: quadrants 2 and 3) and +0xBB56 (`half` 1, after it: 0, 1 and
   * the whole-cell monsters): monsters of cell `i`. */
  const beasts = (i: number, at_: number, half: 0 | 1) => {
    if (!bit(i, 1)) return;
    const [px, py] = pos(i);
    for (const m of level.monsters ?? []) {
      if (m.x !== px || m.y !== py) continue;
      let quad = 4;
      // (+0xBB72) in the first pass a whole-cell monster ends the search: later ones are not looked at
      if (m.quad === 4) { if (!half) break; }
      else {
        quad = (m.quad + facing) & 3;
        if (quad >> 1 === half) continue;
      }
      const near = at_ === 10 && (m.flags & 0x10) !== 0;
      const type = m.flags & 3 ? -(m.type + 1) : m.type + 1;
      const face = level.rawMonsterFacing ? m.facing & 3 : (m.facing - facing) & 3;
      out.push({ c: 9, pos: at_, quad, face: near ? 4 : face, type });
    }
  };
  /** +0xBAD2: the door leaf, then its frame when the door faces this view */
  const door = (i: number, row: number, frame: number, frameFrame: number) => {
    const d: EdDoor | undefined = at(level.doors, i);
    out.push({ c: 6, row, frame, phase: d ? d.state : 0 });
    if (!d || frameFrame < 0) return;
    const orient = d.type & 7;
    if (orient !== 4 && orient !== facing) return;
    const open = d.type & 0x20 ? (d.type & 0x08) !== 0 : d.state !== 0 && (d.state === 0x0a || (d.type & 0x40) !== 0);
    out.push({ c: 7, art: open ? d.art5 ?? 0 : d.art, frame: frameFrame });
  };
  const jambs = (frame: number) => out.push({ c: 2, bank: 0, frame }, { c: 2, bank: 1, frame });

  // depth 3, the outer columns
  if (!solid(6) && !solid(10) && !solid(13)) {
    if (solid(0)) { wall(0x16); if (!solid(1)) wall(0x0d); }
    else {
      if (c[0] && bit(0, 3) && solid(1)) door(0, 2, 9, -1);
      beasts(0, 1, 1);
    }
  }
  if (!solid(8) && !solid(12) && !solid(14)) {
    if (solid(4)) { wall(0x18); if (!solid(3)) wall(0x0e); }
    else {
      if (c[4] && bit(4, 3) && solid(3)) door(4, 2, 10, -1);
      beasts(4, 5, 1);
    }
  }
  // depth 3, one left and one right of the centre
  // a solid cell behind a solid one is treated like an open one (+0xACA4, +0xADC4)
  if (solid(1) && !solid(6)) {
    wall(0x15); face(1, 9, 0);
  } else if (c[1]) {
    if (bit(1, 3) && solid(0)) { jambs(3); out.push({ c: 5, mask: 6 }); door(1, 2, 7, 7); }
    beasts(1, 2, 1);
  }
  if (solid(3) && !solid(8)) {
    wall(0x17); face(3, 10, 0);
  } else if (c[3]) {
    if (bit(3, 3) && solid(2)) { jambs(4); out.push({ c: 5, mask: 7 }); door(3, 2, 8, 8); }
    beasts(3, 4, 1);
  }
  // depth 3, centre
  if (solid(2)) {
    if (!solid(11) && !solid(7)) { wall(0x02); face(2, 2, 0); }
  } else {
    if (solid(1)) wall(0x09);
    if (solid(3)) wall(0x0a);
    if (c[2] && bit(2, 3) && solid(1)) { jambs(2); door(2, 2, 2, 2); }
    beasts(2, 3, 1);
  }
  // depth 2, left and right
  if (solid(6) && !solid(10)) { wall(0x13); face(6, 7, 0); }
  else {
    if (!solid(6) && solid(5)) wall(0x0b);
    if (c[6]) {
      passage(6, 4);
      const d = bit(6, 3) && solid(5);
      if (d) out.push({ c: 5, mask: 4 });
      beasts(6, 6, 0);
      if (d) door(6, 1, 5, -1);
      beasts(6, 6, 1);
    }
  }
  if (solid(8) && !solid(12)) { wall(0x14); face(8, 8, 0); }
  else {
    if (!solid(8) && solid(9)) wall(0x0c);
    if (c[8]) {
      passage(8, 5);
      const d = bit(8, 3) && solid(9);
      if (d) out.push({ c: 5, mask: 5 });
      beasts(8, 8, 0);
      if (d) door(8, 1, 6, -1);
      beasts(8, 8, 1);
    }
  }
  // depth 2, centre
  if (solid(7)) {
    if (!solid(11)) { wall(0x01); face(7, 1, 0); }
  } else {
    if (solid(6)) { wall(0x07); face(6, 4, -1); }
    if (solid(8)) { wall(0x08); face(8, 6, 1); }
    if (c[7]) {
      passage(7, 3);
      const d = bit(7, 3) && solid(6);
      if (d) out.push({ c: 5, mask: 3 });
      beasts(7, 7, 0);
      if (d) { jambs(1); door(7, 1, 1, 1); }
      beasts(7, 7, 1);
    }
  }
  // depth 1 and the party's row: left, right, then the centre
  const near = (i: number, at_: number, wallSlot: number, other: number, mask: number, passFrame: number, leaf: number) => {
    if (solid(i) && !solid(other)) { wall(wallSlot); return; }
    if (!c[i]) return;
    passage(i, passFrame);
    const d = bit(i, 3) && solid(11);
    if (d) out.push({ c: 5, mask });
    beasts(i, at_, 0);
    if (d) door(i, 0, leaf, -1);
    beasts(i, at_, 1);
  };
  near(10, 9, 0x11, 13, 1, 1, 4);
  near(12, 11, 0x12, 14, 2, 2, 3);
  if (solid(11)) { wall(0x00); face(11, 0, 0); }
  else {
    if (solid(10)) { wall(0x05); face(10, 3, -1); }
    if (solid(12)) { wall(0x06); face(12, 5, 1); }
    if (c[11]) {
      passage(11, 0);
      const d = bit(11, 3) && solid(10);
      if (d) out.push({ c: 5, mask: 0 });
      beasts(11, 10, 0);
      if (d) { jambs(0); door(11, 0, 0, 0); }
      beasts(11, 10, 1);
    }
  }
  if (solid(13)) wall(0x03);
  if (solid(14)) wall(0x04);
  if (c[16] && bit(16, 3) && solid(11)) out.push({ c: 5, mask: 8 }, { c: 2, bank: 0, frame: 5 });
  return out;
}

interface Piece {
  data: Uint8Array;
  src: number;
  mask: number;
  x: number; y: number; w: number; h: number; mod: number;
  planes: number;
}

/** 14-byte frame: source and mask offsets from `base`, then x, y, width (words), rows, modulo (words). */
function piece(table: Uint8Array, at: number, data: Uint8Array, base: number, planes: number): Piece {
  return {
    data, src: base + s16(table, at), mask: base + s16(table, at + 2),
    x: s16(table, at + 4), y: s16(table, at + 6), w: u16(table, at + 8), h: u16(table, at + 10), mod: u16(table, at + 12), planes,
  };
}

/** +0xCD96: masked copy of `planes` planes; a 3-plane picture also clears plane 3 under its mask. */
function cookie(screen: Uint8Array, p: Piece, planeBytes: number): void {
  if (!p.w) return;
  const sh = p.x & 15, step = (p.w + p.mod) * 2;
  const dst = (p.x >> 4) * 2 + Math.max(0, p.y) * ROW;
  const passes = p.planes === 3 ? 4 : p.planes;
  for (let n = 0; n < passes; n++) {
    const clear = n >= p.planes;
    let prevA = 0, prevB = 0;
    for (let row = 0; row < p.h; row++) for (let i = 0; i < p.w; i++) {
      const s = p.src + n * planeBytes + row * step + i * 2, m = p.mask + row * step + i * 2;
      const a = clear ? 0 : u16(p.data, s), b = u16(p.data, m);
      const sa = (((prevA << 16) | a) >>> sh) & 0xffff, sb = (((prevB << 16) | b) >>> sh) & 0xffff;
      prevA = a; prevB = b;
      const o = n * PLANE + dst + row * ROW + i * 2;
      if (o + 1 >= screen.length) continue;
      const v = sa | (u16(screen, o) & ~sb & 0xffff);
      screen[o] = v >> 8;
      screen[o + 1] = v & 0xff;
    }
  }
}

/**
 * List command 9 (+0xC82C): one monster. The file's byte 1 gives its planes (3 or 4); tables of
 * screen positions (x in words, y, size) per view cell and quadrant at +$B8 and, for monsters that
 * fill a cell, +$1C0; 14-byte frames (data offset, width in words, rows, -, dx, dy) at +$10 by
 * size and facing, and at +2 the close-up; pictures at +$2C6, planes then mask.
 */
function monster(screen: Uint8Array, cmd: Extract<Cmd, { c: 9 }>, files: Uint8Array[]): void {
  const m = files[Math.abs(cmd.type) - 1];
  if (!m) return;
  const planes = m[1]! & 7;
  const tab = cmd.quad === 4 ? 0x1c0 + (cmd.pos - 1) * 6 : 0xb8 + (cmd.pos - 1) * 24 + cmd.quad * 6;
  let x = s16(m, tab);
  let y = s16(m, tab + 2);
  if (!y) return;
  const rec = cmd.face === 4 ? 2 : 16 + s16(m, tab + 4) * 56 + cmd.face * 14;
  let src = 0x2c6 + u32(m, rec);
  let w = u16(m, rec + 4);
  let h = u16(m, rec + 6);
  // no frame (a close-up asked of a file without one): the game would start a full-size blit
  if (!w || !h) return;
  x += s16(m, rec + 10);
  y += s16(m, rec + 12);
  const stride = 2 * w;
  const plane = stride * h;
  if (y + h > VIEW_H) {
    // the game clips at the bottom by clearing the rows in the picture itself (+0xCC4A), over five
    // plane-sized stretches: in a 3-plane file the fifth belongs to the next picture
    const over = y + h - VIEW_H;
    h -= over;
    for (let n = 0; n < 5; n++) {
      const at = src + n * plane + h * stride;
      m.fill(0, at, at + over * stride);
    }
  }
  if (x < 0) {
    if (w <= -x) return;
    src += -x * 2;
    w += x;
    x = 0;
  } else {
    if (x >= VIEW_W / 16) return;
    w = Math.min(w, VIEW_W / 16 - x);
  }
  const mask = src + plane * planes;
  const dst = x * 2 + Math.max(0, y) * ROW;
  for (let n = 0; n < (planes === 3 ? 4 : planes); n++) {
    for (let row = 0; row < h; row++) for (let i = 0; i < w * 2; i++) {
      const o = n * PLANE + dst + row * ROW + i;
      const b = m[mask + row * stride + i]!;
      // a silhouette sets all four planes under the mask; a 3-plane picture else clears plane 3
      const a = cmd.type < 0 ? b : n >= planes ? 0 : m[src + n * plane + row * stride + i]!;
      if (o < screen.length) screen[o] = a | (screen[o]! & ~b);
    }
  }
}

/** +0xC71E / +0xC6EC..+0xC7BA: shading of door niches (list command 5). */
function niche(screen: Uint8Array, mask: number): void {
  const andWord = (o: number, v: number) => {
    for (let p = 0; p < 3; p++) { screen[p * PLANE + o]! &= v >> 8; screen[p * PLANE + o + 1]! &= v & 0xff; }
  };
  if (mask === 6 || mask === 7) {
    for (let r = 0; r < 80; r++) andWord((mask === 6 ? 0xf26 : 0xf36) + r * ROW, mask === 6 ? 0x0fff : 0xfff0);
    return;
  }
  if (mask === 8) {
    for (let r = 0; r < 17; r++) andWord(0x16 + r * ROW, 0x8001);
    const base = 0x16 + 17 * ROW + 0x2b4e;
    for (let r = 0; r < 16; r++) andWord(base + r * ROW, r & 1 ? 0xaaab : 0xd555);
    return;
  }
  // [offset, longs - 1, rows - 1, row skip, gap between the two passes]
  const [off, longs, rows, skip, gap] = [
    [0x822, 5, 3, 0x16, 0x1da6], [0x816, 0, 3, 0x2a, 0x1da6], [0x840, 0, 3, 0x2a, 0x1da6],
    [0xcd2, 3, 2, 0x1e, 0x12b0], [0xcc2, 2, 2, 0x22, 0x12b0], [0xce4, 2, 2, 0x22, 0x12b0],
  ][mask]!;
  let o = off!, m = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let r = 0; r <= rows!; r++) {
      for (let l = 0; l <= longs!; l++) {
        andWord(o, (m >>> 16) & 0xffff);
        andWord(o + 2, m & 0xffff);
        o += 4;
      }
      o += skip!;
      m = ((m >>> 1) | (m << 31)) >>> 0;
    }
    o += gap!;
    m = 0x55555555;
  }
}

/** Draws one list command into the 4-plane screen. */
export function drawCmd(screen: Uint8Array, cmd: Cmd, art: EdArt, t: EdSceneTables, eveIndex: number, phase: 0 | 1): void {
  if (cmd.c === 3) {
    const s = art.slots[cmd.slot]!;
    let src = s.src;
    if (phase && cmd.slot >= 3 && cmd.slot <= 14) src = art.slots[cmd.slot % 2 === 1 ? cmd.slot + 1 : cmd.slot - 1]!.src;
    const buf = phase ? art.wallsMirrored : art.walls;
    const rb = s.w * 2 + s.mod, dst = s.y * ROW + s.x / 8;
    for (let p = 0; p < 4; p++) for (let r = 0; r < s.h; r++) for (let b = 0; b < s.w * 2; b++) {
      const o = p * PLANE + dst + r * ROW + b;
      if (o < screen.length) screen[o] = p === 3 ? 0 : buf[src + p * rb * s.h + r * rb + b]!;
    }
    return;
  }
  if (cmd.c === 5) { niche(screen, cmd.mask); return; }
  if (cmd.c === 9) { monster(screen, cmd, art.monsters ?? []); return; }
  if (cmd.c === 7) {
    const base = u32(t.frames, 0), p = piece(t.frames, 10 + 14 * cmd.frame, art.main, base, 4);
    p.src += cmd.art * 0x490;
    cookie(screen, p, (p.w + p.mod) * 2 * p.h);
    return;
  }
  if (cmd.c === 6) {
    if (cmd.phase === 0x0a) return;
    const base = u32(t.doors, 0), p = piece(t.doors, 10 + 14 * cmd.frame, art.main, base, u16(t.doors, 4));
    const planeBytes = (p.w + p.mod) * 2 * p.h;
    if (cmd.phase) {
      const up = u16(t.slide, 18 * cmd.row + 2 * (cmd.phase - 1));
      p.h -= up;
      p.src += (p.w + p.mod) * 2 * up;
      p.mask += (p.w + p.mod) * 2 * up;
    }
    cookie(screen, p, planeBytes);
    return;
  }
  let p: Piece;
  if (cmd.bank < 7) {
    const at = 164 * cmd.bank;
    p = piece(t.banks, at + 10 + 14 * cmd.frame, art.main, u32(t.banks, at), u16(t.banks, at + 4));
  } else {
    const at = u32(t.eveOffsets, 32 * eveIndex + 4 * (cmd.bank - 7));
    p = piece(art.eve, at + 6 + 14 * cmd.frame, art.eve, at + 160, u16(art.eve, at));
    // the alternate picture of a bank, `flag`: the header word 4 bytes into the frame table
    if (cmd.c === 8 && cmd.flag) { const d = s16(art.eve, at + 4); p.src += d; p.mask += d; }
  }
  if (cmd.bank < 7 && cmd.c === 8 && cmd.flag) { const d = s16(t.banks, 164 * cmd.bank + 4); p.src += d; p.mask += d; }
  cookie(screen, p, (p.w + p.mod) * 2 * p.h);
}

/** The whole view as colour indices 0..15, VIEW_W x VIEW_H. */
export function renderScene(level: EdSceneLevel, art: EdArt, t: EdSceneTables, eveIndex: number,
  x: number, y: number, facing: Facing, phase: 0 | 1 = 0): Uint8Array {
  const screen = new Uint8Array(4 * PLANE);
  // monster pictures are cut in place when clipped: each frame works on its own copy
  const own: EdArt = { ...art, monsters: art.monsters?.map((m) => m.slice()) };
  // ceiling and floor (slots 15 and 16); rows 84-162 stay clear (+0xBFB8)
  drawCmd(screen, { c: 3, slot: 15 }, art, t, eveIndex, phase);
  drawCmd(screen, { c: 3, slot: 16 }, art, t, eveIndex, phase);
  for (const cmd of buildScene(level, x, y, facing)) {
    const drawn = cmd.c === 9 && level.monsterFrame !== undefined ? { ...cmd, face: level.monsterFrame } : cmd;
    drawCmd(screen, drawn, own, t, eveIndex, phase);
  }
  const out = new Uint8Array(VIEW_W * VIEW_H);
  for (let p = 0; p < 4; p++) for (let yy = 0; yy < VIEW_H; yy++) for (let xb = 0; xb < ROW; xb++) {
    const v = screen[p * PLANE + yy * ROW + xb]!;
    if (v) for (let b = 0; b < 8; b++) if (v & (0x80 >> b)) out[yy * VIEW_W + xb * 8 + b]! |= 1 << p;
  }
  return out;
}

/** The block at A6+2502: the `.MAIN` bank with the level's door set loaded at the door table's offset. */
export function composeMain(main: Uint8Array, door: Uint8Array, t: EdSceneTables): Uint8Array {
  const at = u32(t.doors, 0);
  const out = new Uint8Array(Math.max(main.length, at + door.length));
  out.set(main);
  out.set(door, at);
  return out;
}

/** 18-byte face records, ended by a cell word of $FFFF. */
export function readFaces(state: Uint8Array, off: number): EdFace[] {
  const out: EdFace[] = [];
  for (let o = off; o + 18 <= state.length && u16(state, o) !== 0xffff; o += 18) {
    out.push({ x: state[o]!, y: state[o + 1]!, facing: state[o + 3]!, flag: u16(state, o + 4), bank: u16(state, o + 14) });
  }
  return out;
}

/**
 * 6-byte face records (x, y, facing word, frame-set byte, bank byte). The game's search (+0xBD52)
 * ends only at four $FF bytes, so it reads past a `$FFFF` cell word into whatever follows; the
 * records there are read the same way here (only real cells are kept).
 */
export function readEves(state: Uint8Array, off: number): EdEve[] {
  const out: EdEve[] = [];
  for (let o = off; o + 6 <= state.length && u32(state, o) !== 0xffffffff; o += 6) {
    if (state[o]! < GRID && state[o + 1]! < GRID && state[o + 2] === 0 && state[o + 3]! < 4) {
      out.push({ x: state[o]!, y: state[o + 1]!, facing: state[o + 3]!, frameSet: state[o + 4]!, bank: state[o + 5]! });
    }
  }
  return out;
}

export { GRID };

/** 38-byte monster records, ended by a cell word with bit 15 set. */
export function readMonsters(state: Uint8Array, off: number): EdMonster[] {
  const out: EdMonster[] = [];
  for (let o = off; o + 38 <= state.length && state[o]! < 0x80; o += 38) {
    out.push({ x: state[o]!, y: state[o + 1]!, quad: state[o + 3]!, facing: u16(state, o + 4), type: u16(state, o + 6), flags: state[o + 12]! });
  }
  return out;
}
