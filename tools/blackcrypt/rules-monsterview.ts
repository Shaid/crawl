/**
 * Monsters in the 3D view (game-rules 34). Renderer code of S_1, ported for the remake's view:
 *
 *   +0x2C16  the builder's monster enqueue (a record with byte 0 bit 7): corner c = S.b0B (4 = the square's centre), rebased (c + 4 - facing) & 3 unless 4; AddRenderItem
 *            (kind 13, the square's key, priority 0x3D for the far corners 0 / 1, 0x14 for the near ones 2 / 3, 0x1E for the centre).
 *   +0x25B0  the kind-13 handler (obj, depth, lateral): S = word +0x10 (the second record); facing rel = (S.b0C + 4 - facing) & 3, corner rel as above.
 *            gate: gfx 0x80B1 with hp > 0 is not drawn unless the character A4+0x1A24 is class 2 or its word +0x36 names an object of gfx 0xC0;
 *            hp <= 0 -> the grey copy `+0x22B8A`; gfx 0x80C5 with A4+0x1A1E = 4 on (1, 0) -> `+0x214B4(0x28, 9, 0x7F, 0x5E, 0)` and `+0x2558C(0x5D, A4+0x1A20)` first;
 *            S.b0A > 0 on (1, 0) -> the attack pose `+0x221C0(gfx, corner, S.b0A - 1)`; otherwise `+0x220F0(gfx, depth, lateral, corner, facing)` and S.b0A = 0.
 *   +0x220F0 (the monster path; gfx 0xB9 after `BCLR #7` draws wall pieces through +0x22C78 instead): depth -= 1 (the own square: nothing), lateral += 1;
 *            family f = 0 / 1 / 2 by the level's two gfx words (+0x2223E / +0x22240, else 2); descriptor d = f * 12 + depth * 4 + facing (the 42 x 28-byte table +0x22244);
 *            (x, y) = the centre table C[depth][lateral] (+0x220A8) for corner 4, else the floor-item corner table P[depth + 1][lateral][corner] (+0x21D8C; y < 0: nothing);
 *            minus the registration R[d] (+0x22724, 36 (x, y)); A5+0x494 -= 2 (below 0: 16) and the scatter words at that byte offset of +0x220CC added; blit +0x24BF8
 *            (descriptor flag 0x0400: the sprite mirrored first through +0x24B7C).
 *   +0x221C0 the attack pose: f as above; corner < 2 (the far corners) -> `+0x220F0(gfx, 1, 0, corner, 2)` (the plain sprite facing the party); else descriptor 36 + 2f
 *            (+1 for S.b0A >= 2) at the position table +0x226DC [f][corner - 2][frame] (no registration, no scatter, no mirror), blit +0x24C6E.
 *   +0x22B8A the grey copy (a monster with hp <= 0: the death routine's first redraw, game-rules 34.4): as +0x220F0 without the scatter; the sprite copied (mirrored by
 *            +0x24B7C when flagged) into A5+0xAC + 0x2710, every colour pixel replaced by the table +0x27FCE (`stoneRemap`), blit +0x24C6E from there.
 *   +0xB486  event 5 (the monster's attack pose): S.b0A = 0 unless gfx 0x80B3 (1 -> 2 -> 1 -> 0, two ticks each) or 0x80C5 (1 -> 2 -> 0, plus a party roll not ported); then +0x8388 (the redraw flag
 *            when the square is in sight).
 * The per-level table (+0x2223A, 1402 bytes) is the first 1402 bytes of the level's monster file bcdfb..bcdfn, read by the level load +0x21E7E (`parseMonsterLevel`).
 * Harness: `rules_oracle/make_vectors_monsterview.py` (`vectors_monsterview.json.gz`). Nothing of the game is in this file: the tables come from the user's S_1 and level files.
 */
import { A4Mem } from './rules-spell';
import { OBJ, CELL } from './rules-spell9';

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const w16 = (v: number) => (v << 16) >> 16;
const pcrel = (s1: Uint8Array, at: number, op: number) => (u16(s1, at) === op ? at + 2 + s16(s1, at + 2) : -1);

/** one 28-byte blit descriptor of the level table (+0x22244 + 28 i) */
export interface MonsterDesc { slot: number; src: number; bpp: number; alt: number; bltsize: number; modulo: number; x: number; y: number; flags: number; w: number; h: number }
/** the level's table as the level load puts it at +0x2223A: packed size, the two family gfx words, 42 descriptors, the attack positions, the registration */
export interface MonsterLevel { ids: [number, number]; desc: MonsterDesc[]; /** +0x226DC: [family][corner 2..4][frame 0..1] (x, y), 36 words */ atk: number[]; /** +0x22724: [descriptor 0..35] (x, y), 72 words */ reg: number[] }
export const LEVEL_BYTES = 0x57a;

/** the first 1402 bytes of a level's monster file (bcdfb = level 1 .. bcdfn = level 13) */
export function parseMonsterLevel(f: Uint8Array): MonsterLevel | null {
  if (f.length < LEVEL_BYTES) return null;
  const desc: MonsterDesc[] = [];
  for (let i = 0; i < 42; i++) {
    const o = 10 + 28 * i;
    desc.push({ slot: u16(f, o), src: u32(f, o + 2), bpp: u32(f, o + 6), alt: u32(f, o + 10), bltsize: u16(f, o + 14), modulo: u16(f, o + 16), x: s16(f, o + 18), y: s16(f, o + 20), flags: u16(f, o + 22), w: u16(f, o + 24), h: u16(f, o + 26) });
  }
  const words = (o: number, n: number) => Array.from({ length: n }, (_, i) => s16(f, o + 2 * i));
  return { ids: [u16(f, 4), u16(f, 6)], desc, atk: words(10 + 42 * 28, 36), reg: words(10 + 42 * 28 + 72, 72) };
}

export interface MonsterViewTables {
  /** +0x220A8: the centre positions [depth - 1][lateral + 1] (x, y), 18 words */ centre: number[];
  /** +0x21D8C: the corner positions [depth - 1][lateral + 1][corner] (x, y), 72 words (the floor items' P from depth 1 on) */ corner: number[];
  /** +0x220CC: the scatter words (18) */ scatter: number[];
  /** +0x27FCE: the grey remap of the 64 colours */ stone: number[];
}

/** read the tables from the user's S_1, each through the instruction that uses it; null when the image is not the one the port knows */
export function extractMonsterViewTables(s1: Uint8Array): MonsterViewTables | null {
  if (s1.length < 0x28000) return null;
  const cAt = pcrel(s1, 0x22062, 0x43fa), pAt = pcrel(s1, 0x22094, 0x43fa), sAt = pcrel(s1, 0x2214c, 0x43fa), tAt = pcrel(s1, 0x27f7e, 0x4dfa);
  // the level table's own sites (the load +0x21EC6, the family compare +0x22024, the descriptor base +0x22042, the registration +0x22070, the attack tables +0x221D6 / +0x2220A)
  const lv = [pcrel(s1, 0x21ec6, 0x41fa), pcrel(s1, 0x22024, 0x41fa), pcrel(s1, 0x22042, 0x41fa), pcrel(s1, 0x22070, 0x43fa), pcrel(s1, 0x221d6, 0x41fa), pcrel(s1, 0x2220a, 0x43fa)];
  if ([cAt, pAt, sAt, tAt].some(v => v < 0) || lv[0] < 0 || lv.join() !== [lv[0], lv[0] + 4, lv[0] + 10, lv[0] + 10 + 42 * 28 + 72, lv[0] + 10 + 36 * 28, lv[0] + 10 + 42 * 28].join()) return null;
  if (u16(s1, 0x2211c) !== 0x6100 || u16(s1, 0x2215a) !== 0x6100) return null;   // BSR +0x2201C / BSR +0x24BF8
  const words = (at: number, n: number) => Array.from({ length: n }, (_, i) => s16(s1, at + 2 * i));
  return { centre: words(cAt, 18), corner: words(pAt, 72), scatter: words(sAt, 18), stone: Array.from(s1.subarray(tAt, tAt + 64)) };
}

/** the builder's enqueue +0x2C16: the rebased corner and the list priority */
export function monsterEnqueue(corner: number, facing: number): { corner: number; prio: number } {
  const c = corner === 4 ? 4 : (corner + 4 - facing) & 3;
  return { corner: c, prio: c <= 1 ? 0x3d : c <= 3 ? 0x14 : 0x1e };
}

/** what the kind-13 handler drew: a blit of descriptor `desc` with its top-left at (x, y) */
export interface MonsterBlit {
  /** 'square' +0x24BF8 (mirror = descriptor flag 0x0400), 'attack' +0x24C6E from the attack table (never mirrored), 'stone' +0x24C6E of the grey copy */
  kind: 'square' | 'attack' | 'stone';
  desc: number; x: number; y: number; mirror: boolean;
}
export interface MonsterDraw {
  blits: MonsterBlit[];
  /** gfx 0xB9: the wall pieces it draws instead (+0x22C78 d0, d1) */ walls: [number, number][];
  /** the boss's calls before the sprite: +0x214B4 and +0x2558C */ boss: boolean;
  /** S.b0A cleared after the plain draw */ clearA: boolean;
  /** A5+0x494 after */ w494: number;
}

const family = (L: MonsterLevel, id: number) => (id === L.ids[0] ? 0 : id === L.ids[1] ? 1 : 2);

/** +0x2204E: the position of descriptor `d` (lateral already + 1, depth already - 1); null = not drawn (y < 0 in the corner table) */
function position(T: MonsterViewTables, L: MonsterLevel, d: number, lat1: number, corner: number, depth1: number): [number, number] | null {
  let x: number, y: number;
  if (corner === 4) { const i = depth1 * 6 + lat1 * 2; x = T.centre[i]; y = T.centre[i + 1]; }
  else {
    const i = (lat1 * 16 + corner * 4 + depth1 * 48) >> 1;
    x = T.corner[i]; y = T.corner[i + 1];
    if (y === undefined || y < 0) return null;
  }
  return [w16(x - L.reg[2 * d]), w16(y - L.reg[2 * d + 1])];
}

/** +0x220F0 for a monster record (and +0x22B8A with `stone`) */
export function squareDraw(T: MonsterViewTables, L: MonsterLevel, gfx: number, depth: number, lateral: number, corner: number, facing: number, w494: number, stone = false): { blit: MonsterBlit | null; walls: [number, number][]; w494: number } {
  const id = gfx & 0x7fff;
  if (id === 0xb9) {
    if (stone) return { blit: null, walls: [], w494 };
    const walls: [number, number][] = [];
    if (depth === 0) walls.push([lateral < 0 ? 3 : 4, 0]);
    else if (depth === 1) { walls.push([lateral, 0]); if (lateral !== 0) walls.push([lateral > 0 ? 4 : 3, 1]); }
    else walls.push(lateral === 0 ? [0, depth - 1] : [lateral > 0 ? 4 : 3, depth]);
    return { blit: null, walls, w494 };
  }
  const d1 = w16(depth - 1); if (d1 < 0) return { blit: null, walls: [], w494 };
  const lat1 = lateral + 1, d = family(L, id) * 12 + d1 * 4 + facing;
  const p = position(T, L, d, lat1, corner, d1); if (!p) return { blit: null, walls: [], w494 };
  let [x, y] = p;
  const mirror = (L.desc[d].flags & 0x0400) !== 0;
  if (stone) return { blit: { kind: 'stone', desc: d, x, y, mirror }, walls: [], w494 };
  w494 = w16(w494 - 2); if (w494 < 0) w494 = 16;
  x = w16(x + T.scatter[w494 >> 1]); y = w16(y + T.scatter[(w494 >> 1) + 1]);
  return { blit: { kind: 'square', desc: d, x, y, mirror }, walls: [], w494 };
}

/** +0x221C0(gfx, corner, frame): the attack pose (frame = S.b0A - 1) */
export function attackDraw(T: MonsterViewTables, L: MonsterLevel, gfx: number, corner: number, frame: number, w494: number): { blit: MonsterBlit | null; walls: [number, number][]; w494: number } {
  const f = family(L, gfx & 0x7fff);
  if (corner - 2 < 0) return squareDraw(T, L, gfx, 1, 0, corner, 2, w494);
  let i = f * 0x18 + (corner - 2) * 8, d = 36 + 2 * f;
  if (frame !== 0) { i += 4; d += 1; }
  return { blit: { kind: 'attack', desc: d, x: L.atk[i >> 1], y: L.atk[(i >> 1) + 1], mirror: false }, walls: [], w494 };
}

/** the fields of a monster's two records the kind-13 handler reads */
export interface MonsterRec { gfx: number; hp: number; b0a: number; b0b: number; b0c: number }
export const monsterRec = (a: A4Mem, obj: number): MonsterRec => {
  const o = OBJ(obj), S = OBJ(a.w(o + 0x10));
  return { gfx: a.w(o), hp: a.sw(o + 8), b0a: a.b(S + 0xa), b0b: a.b(S + 0xb), b0c: a.b(S + 0xc) };
};

/** the kind-13 handler +0x25B0(obj, depth, lateral) on the A4 image (reads only; S.b0A's clear is returned, not written) */
export function monsterDraw(T: MonsterViewTables, L: MonsterLevel, a: A4Mem, obj: number, depth: number, lateral: number, w494: number): MonsterDraw {
  return recordDraw(T, L, a, monsterRec(a, obj), depth, lateral, w494);
}
/** the same for a record given by value (`a` supplies the party: facing, the boss stage, the active character) */
export function recordDraw(T: MonsterViewTables, L: MonsterLevel, a: A4Mem, m: MonsterRec, depth: number, lateral: number, w494: number): MonsterDraw {
  const gfx = m.gfx, out: MonsterDraw = { blits: [], walls: [], boss: false, clearA: false, w494 };
  if (gfx === 0x80b1 && m.hp > 0) {
    const ch = 0x1758 + 0xa8 * a.w(0x1a24);
    if (a.w(OBJ(a.w(ch + 0x36))) !== 0xc0 && a.w(ch) !== 2) return out;
  }
  const f = a.w(0x1744);
  const facing = (m.b0c + 4 - f) & 3;
  let corner = m.b0b; if (corner !== 4) corner = (corner + 4 - f) & 3;
  const put = (r: { blit: MonsterBlit | null; walls: [number, number][]; w494: number }) => { if (r.blit) out.blits.push(r.blit); out.walls.push(...r.walls); out.w494 = r.w494; };
  if (m.hp <= 0) { put(squareDraw(T, L, gfx, depth, lateral, corner, facing, w494, true)); return out; }
  if (gfx === 0x80c5 && a.w(0x1a1e) === 4 && depth === 1 && lateral === 0) out.boss = true;
  if (m.b0a > 0 && depth === 1 && lateral === 0) { put(attackDraw(T, L, gfx, corner, (m.b0a - 1) & 0xffff, w494)); return out; }
  put(squareDraw(T, L, gfx, depth, lateral, corner, facing, w494));
  out.clearA = true;
  return out;
}

/** one monster as the view list draws it (drain order), with its square */
export interface MonsterInView extends MonsterDraw { depth: number; lateral: number; obj: number; prio: number; x: number; y: number; ghost: boolean }
/**
 * The monsters of the view in the game's drain order (+0x2D46's squares far to near, lateral -1, +1, 0; per square the list priority, ties in chain order), A5+0x494
 * running through them from the list reset's 0 (+0x24AAE: A5+0x496 is only ever cleared). `ghosts` = records the image no longer holds but the picture still shows
 * (a dying monster's grey copy between the death routine's two redraws), drawn after the square's own monsters with hp 0.
 */
export function monstersInView(T: MonsterViewTables, L: MonsterLevel, a: A4Mem, ghosts: (MonsterRec & { x: number; y: number })[] = [], hidden: readonly number[] = []): MonsterInView[] {
  const x0 = a.w(0x1742), y0 = a.w(0x1740), f = a.w(0x1744) & 3;
  const D: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0]], [fx, fy] = D[f], [rx, ry] = D[(f + 1) & 3];
  const out: MonsterInView[] = [];
  let w494 = 0;
  for (let depth = 3; depth >= 0; depth--) for (const lateral of [-1, 1, 0]) {
    const x = x0 + depth * fx + lateral * rx, y = y0 + depth * fy + lateral * ry;
    if (x < 0 || y < 0 || x > 63 || y > 63) continue;
    const list: { rec: MonsterRec; obj: number; prio: number; ghost: boolean }[] = [];
    const cell = CELL(x, y);
    let id = a.w(cell + 2) & 0xfff;
    for (let guard = 0; id && guard < 4096; guard++, id = a.w(OBJ(id) + 0x12)) {
      if (!(a.b(OBJ(id)) & 0x80) || hidden.includes(id)) continue;   // `hidden`: records the game has unlinked at this moment (a remake picture between two wipes)
      const rec = monsterRec(a, id);
      list.push({ rec, obj: id, prio: monsterEnqueue(rec.b0b, f).prio, ghost: false });
    }
    for (const g of ghosts) if (g.x === x && g.y === y) list.push({ rec: { ...g, hp: 0 }, obj: 0, prio: monsterEnqueue(g.b0b, f).prio, ghost: true });
    list.sort((p, q) => q.prio - p.prio);
    for (const it of list) {
      const d = recordDraw(T, L, a, it.rec, depth, lateral, w494); w494 = d.w494;
      out.push({ ...d, depth, lateral, obj: it.obj, prio: it.prio, x, y, ghost: it.ghost });
    }
  }
  return out;
}

/**
 * +0x27F5E: the grey remap of a sprite's six colour planes in place (`buf` from `at`, planes `size` bytes apart; the routine's own bit loop, one pixel of lag through
 * the 17 shifts of each word). Returns the buffer.
 */
export function stoneRemap(T: number[], buf: Uint8Array, at: number, size: number): Uint8Array {
  const rd = (p: number) => (buf[p] << 8) | buf[p + 1];
  for (let p = at; p < at + size; p += 2) {
    const d = [0, 1, 2, 3, 4, 5].map(k => rd(p + k * size));
    let d7 = 0, X = 0;
    for (let it = 0; it < 17; it++) {
      X = d7 & 1; d7 >>= 1;                                   // LSR.B #1,D7
      for (let k = 0; k < 6; k++) {
        const out = (d[k] >> 15) & 1; d[k] = ((d[k] << 1) | X) & 0xffff; X = out;   // ROXL.W #1,Dk
        const cnt = k < 5 ? 1 : 3;                           // ROXR.B #1,D7 (#3 after the last plane)
        for (let c = 0; c < cnt; c++) { const o2 = d7 & 1; d7 = ((X << 7) | (d7 >> 1)) & 0xff; X = o2; }
      }
      d7 = T[d7] & 0xff;                                      // MOVE.B (A6,D7.W),D7
    }
    for (let k = 0; k < 6; k++) { buf[p + k * size] = d[k] >> 8; buf[p + k * size + 1] = d[k] & 0xff; }
  }
  return buf;
}

/** +0x24B7C: the mirrored copy of a sprite (w pixels, `rows` = h * planes rows), each row's bytes reversed and bit-reversed through the table +0x279C0 */
export function mirrorRows(src: Uint8Array, w: number, rows: number): Uint8Array {
  const bpr = w >> 3, out = new Uint8Array(bpr * rows);
  const rev = (v: number) => { let r = 0; for (let i = 0; i < 8; i++) r |= ((v >> i) & 1) << (7 - i); return r; };
  for (let r = 0; r < rows; r++) for (let i = 0; i < bpr; i++) out[r * bpr + bpr - 1 - i] = rev(src[r * bpr + i]);
  return out;
}

/** +0xB486(obj, x, y, step): the attack-pose event 5 on S.b0A; returns the next event's step (null = none) */
export function attackEvent(a: A4Mem, obj: number, step: number): { next: number | null } {
  const o = OBJ(obj), S = OBJ(a.w(o + 0x10)), gfx = a.w(o);
  if (a.b(S + 0xa) === 0) return { next: null };
  if (gfx === 0x80b3) {
    if (step === 0) { a.setB(S + 0xa, a.b(S + 0xa) + 1); return { next: 1 }; }
    if (step === 1) { a.setB(S + 0xa, a.b(S + 0xa) - 1); return { next: 2 }; }
  } else if (gfx === 0x80c5 && step === 0) { a.setB(S + 0xa, a.b(S + 0xa) + 1); return { next: 1 }; }
  a.setB(S + 0xa, 0);
  return { next: null };
}

/** the event type; +0xB486's boss branch (0x80C5 step 0) also runs a party roll (`+0x80356`, `+0xA6E9C` twice) that the port does not (game-rules 34.3, open) */
export const ATTACK_EVENT = 5;

/** +0x8388(x, y): the square is inside the redraw box (depth 1..3, lateral -1..1 from the party; the own square is not) -> the redraw flag A4+0x1748 */
export function inRedrawBox(a: A4Mem, x: number, y: number): boolean {
  const px = a.w(0x1742), py = a.w(0x1740), f = a.w(0x1744) & 3;
  const box = [[px - 1, py + 1, px + 1, py + 3], [px + 1, py - 1, px + 3, py + 1], [px - 1, py - 3, px + 1, py - 1], [px - 3, py - 1, px - 1, py + 1]][f];
  return x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
}
