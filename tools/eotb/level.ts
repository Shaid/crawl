/**
 * Level entry (65e5:0a7c, fresh visit): walls, wall properties, trigger list and monster placement, from the
 * decompressed `.INF` and the `.MAZ`. Not ported: graphics loading, monster timers, items on the floor, and the
 * reload of an already visited level (docs/eotb/dosvga/game-rules.md section 7).
 */
import { A, type Game } from './rules.ts';
import { monsterTimers, visible } from './monsters.ts';

export interface LevelHeader { maze: string; wallSet: string; decorationLoads: number; wallMappings: number; end: number }

const name = (b: Uint8Array, o: number) => { let s = ''; for (let i = o; i < o + 12 && b[i]; i++) s += String.fromCharCode(b[i]!); return s; };

/** 65e5:01c8, the table writes (the decoration frame chain itself is graphics data and is not loaded) */
export function assignWall(g: Game, wall: number, vmp: number, decoration: number, special: number, flags: number) {
  if (wall >= A.wallCount) return;
  g.w8(A.wallVmp + wall, vmp);
  g.w8(A.wallShape + wall, decoration === 0xff ? 0 : 1);
  g.w8(A.wallSpecial + wall, special);
  g.w8(A.wallFlags + wall, flags ^ 4);
}

/** 18e6:0297 */
export function moveMonster(g: Game, record: number, block: number, dir?: number) {
  if (block !== 0xffff) {
    const old = g.block(g.u16(record + 2)) + 4;
    if (g.u8(old) & 7) g.w8(old, g.u8(old) - 1);
    g.w16(record + 2, block);
    const p = g.block(block) + 4;
    g.w8(p, g.u8(p) + 1);
  }
  if (dir !== undefined && dir !== 0xff) g.w8(record + 5, dir);
}

/** 18e6:131d: one of the level's 30 monster records */
function initMonster(g: Game, r: { index: number; unit: number; block: number; pos: number; dir: number; type: number; shape: number; mode: number; spell: number; item1: number; item2: number }) {
  const rec = A.monsters + 0x1c * r.index;
  for (let i = 0; i < 0x1c; i++) g.w8(rec + i, 0);
  if (!r.block) return;
  let unit = (r.unit << 1) & 0xff;
  if (r.index & 1) unit = (unit + 1) & 0xff;
  const t = (r.type << 24) >> 24;
  g.w8(rec, r.type);
  g.w8(rec + 0x19, g.u8(0x1a53 + t * 0x1b));
  g.w8(rec + 1, unit);
  g.w8(rec + 4, r.pos);
  g.w8(rec + 7, r.shape);
  g.w8(rec + 8, r.mode);
  g.w8(rec + 0xb, r.spell);
  g.w8(rec + 5, r.dir);
  const dice = g.u8(0x1a3d + t * 0x1b);
  const hp = dice !== 0xff ? g.roll(dice, 8, 0) : g.roll(1, 4, 0);
  g.w16(rec + 0xe, hp);
  g.w16(rec + 0xc, hp);
  g.w16(rec + 0x12, r.item1);
  g.w16(rec + 0x14, r.item2);
  moveMonster(g, rec, r.block, r.dir);
}

/** 18e6:1505, the script's monster: none on a block that holds one; else the first of the 30 records without hit points */
export function createMonster(g: Game, unit: number, block: number, pos: number, dir: number, type: number, shape: number, mode: number, spell: number, item1: number, item2: number): void {
  if (g.u8(g.block(block) + 4) & 7) return;
  for (let index = 0; index < 30; index++) {
    if (g.s16(A.monsters + 0x1c * index + 0xe) > 0) continue;
    initMonster(g, { index, unit, block, pos: pos & 0xff, dir: dir & 0xff, type: type & 0xff, shape: shape & 0xff, mode: mode & 0xff, spell: spell & 0xff, item1, item2 });
    if (block) { visible(g, 0); visible(g, block); }      // the move's redraw mark, from the cleared record and to the block
    return;
  }
}

/** where a decoration picture is cut from: a CPS page, x and w in 8-pixel columns, y and h in rows */
export interface DecorationShape { cps: string; x: number; y: number; w: number; h: number }
export const DECOR = { records: 0xe06a, size: 52, max: 80, used: 0xf538, shapes: 0xefd4 } as const;

/**
 * 65e5:01c8: the wall mapping's decoration. The record chain starting at `decoration` is copied from the DAT file
 * into the level's array (its links renumbered), and the wall keeps the 1-based first slot. Returns the shape
 * numbers the chain names, in the order the original cuts them.
 */
export function assignDecoration(g: Game, wall: number, decoration: number, dat: Uint8Array): number[] {
  const shapes: number[] = [];
  if (decoration === 0xff) { g.w8(A.wallShape + wall, 0); return shapes; }
  g.w8(A.wallShape + wall, g.u16(DECOR.used) + 1);
  const rec = (i: number) => dat.subarray(2 + DECOR.size * i, 2 + DECOR.size * (i + 1));
  for (let id = decoration; id !== -1 && g.u16(DECOR.used) < DECOR.max;) {
    const n = g.u16(DECOR.used), r = rec(id);
    for (let i = 0; i < DECOR.size; i++) g.w8(DECOR.records + DECOR.size * n + i, r[i] ?? 0);
    for (let k = 0; k < 10; k++) if ((r[k] ?? 0xff) !== 0xff) shapes.push(r[k]!);
    g.w16(DECOR.used, n + 1);
    const next = ((r[10] ?? 0) << 24) >> 24;
    if (next) { g.w8(DECOR.records + DECOR.size * n + 10, n + 2); id = next; } else id = -1;
  }
  return shapes;
}

/** every decoration of a level, in file order (65e5:004f for the files, 01c8 per mapping); shape number -> where it is cut from */
export function loadDecorations(g: Game, inf: Uint8Array, file: (name: string) => Uint8Array): Map<number, DecorationShape> {
  const out = new Map<number, DecorationShape>();
  let p = infRecords(inf);
  const count = inf[p]! | (inf[p + 1]! << 8);
  p += 2;
  g.w16(DECOR.used, 0);
  let cps = '', dat = new Uint8Array(4);
  for (let i = 0; i < count; i++) {
    if (inf[p++] === 0xec) {
      cps = name(inf, p).toUpperCase();
      dat = file(name(inf, p + 12).toUpperCase()) as Uint8Array<ArrayBuffer>;
      p += 24;
      continue;
    }
    const wall = inf[p]!;
    if (wall < A.wallCount) {
      const rects = 2 + DECOR.size * (dat[0]! | (dat[1]! << 8)) + 2;
      for (const n of assignDecoration(g, wall, inf[p + 2]!, dat)) {
        if (out.has(n)) continue;                      // the first cut of a number stays
        const u16 = (o: number) => dat[rects + 8 * n + o]! | (dat[rects + 8 * n + o + 1]! << 8);
        out.set(n, { cps, x: u16(0), y: u16(2), w: u16(4), h: u16(6) });
      }
    }
    p += 5;
  }
  return out;
}

/** offset of the record count in an `.INF`: after the header, the monster timers and the 30 monsters */
function infRecords(inf: Uint8Array): number {
  let p = 2 + 12 + 24 + 4 + 5 + 26;
  for (let guard = 0; guard < 64 && inf[p++] !== 0xff; guard++) p++;
  return p + 0x1a4;
}

/** what the original keeps of a level that is left (65e5:0fd1): the four walls of every block and the 30 monsters */
export interface StoredLevel { walls: Uint8Array; monsters: Uint8Array }
/**
 * 65e5:19f7, before a level is stored: monsters drop their pose, things in flight come to rest (an item stays where it
 * is) and spells in flight end, and a door caught moving finishes at once.
 */
export function leaveLevel(g: Game): void {
  for (let i = 0; i < 30; i++) g.w8(A.monsters + 0x1c * i + 0xa, 0);
  for (let i = 0; i < 10; i++) {
    const o = 0xdd2c + 0x12 * i;
    if (g.u8(o) === 1) {
      const p = 0x8dd0 + 14 * g.u16(o + 8) + 5;
      g.w8(p, g.u8(p) & 3);
      g.w8(o, 0);
    }
    if (g.u8(o) === 2) g.w8(o, 0);
  }
  if (!g.u8(A.doorTimer + 0xf)) return;
  const p = g.block(g.u16(A.doorTimer + 0xc)), dir = g.u8(A.doorTimer + 0xe);
  const wall = () => g.s8(A.wallFlags + g.s8(p + side));
  const side: number = g.u8(A.wallFlags + g.s8(p)) & 8 ? 0 : 1;
  while (!(wall() & 0x30)) { g.w8(p + side, g.u8(p + side) + dir); g.w8(p + side + 2, g.u8(p + side + 2) + dir); }
  g.w8(A.doorTimer + 0xf, 0);
}

export const storeLevel = (g: Game): StoredLevel => ({
  walls: Uint8Array.from({ length: 4096 }, (_, i) => g.u8(A.blocks + 9 * (i >> 2) + (i & 3))),
  monsters: g.d.slice(A.monsters, A.monsters + 0x348),
});
/** 65e5:109d: walls and monsters back, and every one of the 30 records counts in the block it names */
export function restoreLevel(g: Game, s: StoredLevel): void {
  for (let i = 0; i < 4096; i++) g.w8(A.blocks + 9 * (i >> 2) + (i & 3), s.walls[i]!);
  g.d.set(s.monsters, A.monsters);
  for (let i = 0; i < 30; i++) { const p = g.block(g.u16(A.monsters + 0x1c * i + 2)) + 4; g.w8(p, g.u8(p) + 1); }
}

export function loadLevel(g: Game, level: number, inf: Uint8Array, maz: Uint8Array): LevelHeader {
  g.w16(A.level, level);
  g.script = inf;
  // block records: the six header bytes of the maze land in block 0 first, as in the original
  g.d.fill(0, A.blocks, A.blocks + 0x2400);
  g.d.set(maz.subarray(0, 6), A.blocks);
  for (let b = 0; b < 1024; b++) g.d.set(maz.subarray(6 + 4 * b, 10 + 4 * b), A.blocks + 9 * b);

  let p = 2;
  const u8 = () => inf[p++]!;
  const u16 = () => { const a = u8(); return a | (u8() << 8); };
  const maze = name(inf, p); p += 12;
  const wallSet = name(inf, p); p += 24;
  p += 4;                                            // door shapes
  g.w8(0xf51b, u8());
  g.w16(0xf510, u16());
  g.w16(0xfb32, u16());
  g.w32(0xf512, (g.u32(A.clock) + ((g.u16(0xf510) << 16) >> 16)) >>> 0);
  g.w16(0xf540, 0);
  for (let i = 0; i < 2; i++) { u8(); p += 12; }     // monster shape slots
  const pairs: [number, number][] = [];                             // monster timers: picture slot, ticks
  for (let guard = 0; guard < 64; guard++) { const slot = u8(); if (slot === 0xff) break; pairs.push([slot, u8()]); }
  monsterTimers(g, pairs);
  if (!(g.u16(A.visited) & (1 << (level - 1)))) {
    g.d.fill(0, A.monsters, A.monsters + 0x348);
    for (let i = 0; i < 30; i++) {
      const index = u8(), unit = u8(), block = u16(), pos = u8(), dir = u8(), type = u8(), shape = u8(), mode = u8(), spell = u8(), item1 = u16(), item2 = u16();
      if (index < 30) initMonster(g, { index, unit, block, pos, dir, type, shape, mode, spell, item1, item2 });
    }
  } else p += 0x1a4;

  const records = u16();
  let decorationLoads = 0, wallMappings = 0;
  for (let i = 0; i < records; i++) {
    if (u8() === 0xec) { p += 24; decorationLoads++; continue; }
    assignWall(g, inf[p]!, inf[p + 1]!, inf[p + 2]!, inf[p + 3]!, inf[p + 4]!);
    p += 5;
    wallMappings++;
  }
  const end = p;
  g.w16(0x8115, 0);
  let q = inf[0]! | (inf[1]! << 8);
  const next = () => { const v = inf[q]! | (inf[q + 1]! << 8); q += 2; return v; };
  const n = next();
  for (let b = 0; b < 1024; b++) g.w16(g.block(b) + 5, 0);
  for (let i = 0; i < n; i++) {
    const b = next(), flags = inf[q++]!, script = next();
    g.w8(g.block(b) + 4, g.u8(g.block(b) + 4) | flags);
    g.w16(g.block(b) + 7, script);
  }
  return { maze, wallSet, decorationLoads, wallMappings, end };
}
