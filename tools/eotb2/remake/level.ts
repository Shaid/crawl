/**
 * A fresh entry of an EOB2 level's first sub-level, as `START.EXE`'s loader (file-image 0x6B0E5) leaves it: walls,
 * square flags, script offsets and the wall tables, from the unpacked `.INF` and the `.MAZ`. Compared with the
 * loader's own result for every level (`../rules_oracle/level.py`). Not loaded: monsters (the loader also counts them
 * into the low three bits of the square flags), items, decorations, door pictures, timers, later sub-levels.
 */
import { parseInfLevelData, type InfLevelData } from '../decode-inf.ts';
import { V } from '../scene.ts';
import { B, type Game2 } from './rules.ts';
import { addMonster, M, monAt, monsterTimers, T, type MonsterEntry } from '../monsters.ts';

/** a rectangle of a 320 x 200 page; x and w in 8-pixel columns */
export interface Shape { page: string; x: number; y: number; w: number; h: number }
/** the program keeps far pointers to its shapes in the data segment; here they are these numbers */
const KIND = { decor: 1, leaf: 2, button: 3, force: 4, compass: 5, item: 6, monster: 7, part: 8, thrown: 9 } as const;
const shapeId = (kind: number, i: number) => kind * 0x10000 + i;

/** the two door entries behind the names of a (sub-)level's header: where each starts and its picture page */
function doorEntries(own: Uint8Array): { at: number; page: string }[] {
  const out: { at: number; page: string }[] = [];
  let p = 5 + 13 + 13;                                            // behind the maze and wall set names
  if (own[p++] !== 0xff) p += 13;                                 // a palette of its own
  p += 13;                                                        // the sound set
  for (let i = 0; i < 2; i++) {
    const tag = own[p]!;
    if (tag !== 0xec && tag !== 0xea) { p += 1; continue; }
    let page = '';
    for (let k = p + 1; k < p + 14 && own[k]; k++) page += String.fromCharCode(own[k]!);
    out.push({ at: p, page: page.toUpperCase() });
    p += 65;                                                      // name, number, kind, flag, three shapes, two buttons
  }
  return out;
}
export const doorPages = (own: Uint8Array) => doorEntries(own).map(e => e.page);

/** the name of the sound files a (sub-)level asks for, behind the maze, wall set and palette names of its header */
export function soundSet(inf: Uint8Array, sub = 0): string {
  const own = inf.subarray(subLevels(inf)[sub]! - 2);
  let p = 5 + 13 + 13, name = '';
  if (own[p++] !== 0xff) p += 13;
  for (let i = p; i < p + 13 && own[i]; i++) name += String.fromCharCode(own[i]!);
  return name.toLowerCase();
}

/**
 * The pictures of a level and the tables that name them: the level's doors (0x69D15), its decorations (0x69AB8, from
 * the `.DEC` tables: u16 count, 52-byte records, u16 count, rectangles of four words) and the fixed ones cut from
 * DECORATE (wall of force, compass). Call after `loadLevel2`; `inf` is the whole file, `dec(name)` a table file.
 * Returns shape number -> where the picture is.
 */
export function installShapes2(g: Game2, inf: Uint8Array, sub: number, dec: (name: string) => Uint8Array): Map<number, Shape> {
  const own = inf.subarray(subLevels(inf)[sub]! - 2), shapes = new Map<number, Shape>();
  const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
  const put = (table: number, id: number, s: Shape) => { if (s.w && s.h) { shapes.set(id, s); g.w32(table, id); } };
  g.d.fill(0, V.doorShapes, V.doorShapes + 24);
  g.d.fill(0, V.buttons, V.buttons + 36);
  g.d.fill(0, V.decorShapes, V.decorShapes + 4 * 300);
  for (let i = 0; i < 6; i++) {
    const r = 0xfd6 + 6 * i;
    put(V.forceShapes + 4 * i, shapeId(KIND.force, i), { page: 'DECORATE', x: g.u8(r), y: g.u8(r + 1), w: g.u8(r + 2), h: g.u8(r + 3) });
  }
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) {
    put(V.compass + 4 * (i * 4 + j), shapeId(KIND.compass, i * 4 + j), { page: 'DECORATE', x: j * 3, y: g.u8(0xfbb + i), w: 3, h: g.u8(0xfb8 + i) });
  }
  for (const { at: p, page } of doorEntries(own)) {
    const t = own[p + 14]!;
    g.w16(V.doorKind + 2 * t, own[p + 15]!);
    g.w16(V.noButton + 2 * t, own[p + 16]!);
    let q = p + 17;
    const rect = (o: number): Shape => ({ page, x: u16(own, o), y: u16(own, o + 2), w: u16(own, o + 4), h: u16(own, o + 6) });
    for (let k = 0; k < 3; k++, q += 8) put(V.doorShapes + 4 * (3 * t + k), shapeId(KIND.leaf, 3 * t + k), rect(q));
    for (let k = 0; k < 2; k++, q += 12) {
      put(V.buttons + 6 * (3 * t + k), shapeId(KIND.button, 3 * t + k), rect(q));
      g.w8(V.buttons + 6 * (3 * t + k) + 4, own[q + 8]!);
      g.w8(V.buttons + 6 * (3 * t + k) + 5, own[q + 10]!);
    }
  }
  // floor and niche items, cut at start-up (0x68CF7): 11 large ones from ITEML1, 26 small ones from ITEMS1 at 15 on
  for (let i = 0; i < 11; i++) put(V.itemShapes + 4 * i, shapeId(KIND.item, i), { page: 'ITEML1', x: (i >> 3) * 8, y: (i & 7) * 24, w: 8, h: 24 });
  for (let i = 0; i < 26; i++) put(V.itemShapes + 4 * (15 + i), shapeId(KIND.item, 15 + i), { page: 'ITEMS1', x: (i >> 3) * 4, y: (i & 7) * 24, w: 4, h: 24 });
  // what a thrown weapon looks like from behind and head on, and the spells' missiles (THROWN)
  for (let i = 0; i < 9; i++) put(V.flyShapes + 4 * i, shapeId(KIND.thrown, i), { page: 'THROWN', x: (i >> 3) * 4, y: (i & 7) * 24, w: 4, h: 24 });
  for (let i = 0; i < 4; i++) put(V.flyShapes + 4 * (9 + i), shapeId(KIND.thrown, 9 + i), { page: 'THROWN', x: 8, y: i * 32, w: 6, h: 32 });   // the larger missiles
  monsterShapes(g, levelMonsters(inf, sub).sets, put, dec);
  // decorations, in the order of the record list
  let cps = '', table: Uint8Array = new Uint8Array(4), count = 0;
  for (const r of parseInfLevelData(own).records) {
    if (r.kind === 'decoration-load') {
      cps = r.record.cpsFile.toUpperCase().replace(/\..*$/, '');
      table = dec(r.record.decFile.toUpperCase());
      continue;
    }
    const w = r.record.wallIndex;
    let at = r.record.decIndex;
    if (at === -1 || at === 0xff) { g.w8(B.wallShape + w, 0); continue; }
    g.w8(B.wallShape + w, count + 1);
    const rects = 2 + 52 * u16(table, 0) + 2;
    for (let guard = 0; guard < 80 && count < 61; guard++) {
      const rec = V.decor + V.decorSize * count;
      g.d.set(table.subarray(2 + 52 * at, 2 + 52 * at + 52), rec);
      for (let k = 0; k < 10; k++) {
        const s = g.u8(rec + k);
        if (s === 0xff || g.u32(V.decorShapes + 4 * s)) continue;
        const o = rects + 8 * s;
        put(V.decorShapes + 4 * s, shapeId(KIND.decor, s), { page: cps, x: u16(table, o), y: u16(table, o + 2), w: u16(table, o + 4), h: u16(table, o + 6) });
      }
      count++;
      at = g.u8(rec + 10);
      if (!at) break;
      g.w8(rec + 10, count + 1);
    }
  }
  return shapes;
}

export interface MonsterSet { kind: number; slot: number; name: string; decorations: number }
export interface LevelMonsters {
  /** the sound's interval word (DS:EE1E) */
  noise: number;
  sets: MonsterSet[];
  types: { index: number; at: [number, number][] }[];
  /** null: the file has no monster block at all, and the loader leaves the timers alone */
  pairs: [number, number][] | null;
  monsters: MonsterEntry[];
}

/**
 * The monsters of a sub-level, as the loader reads them: behind the two door entries a word, two picture sets and the
 * type records (0x6A81E); and, shared by the sub-levels, the timer intervals and 30 monsters of 14 bytes (0x6AF8A).
 */
export function levelMonsters(inf: Uint8Array, sub = 0): LevelMonsters {
  const own = inf.subarray(subLevels(inf)[sub]! - 2);
  const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
  let p = 5 + 13 + 13;
  if (own[p++] !== 0xff) p += 13;
  p += 13;
  for (let i = 0; i < 2; i++) p += own[p] === 0xec || own[p] === 0xea ? 1 + 0x10 + 3 * 8 + 2 * 12 : 1;
  const noise = u16(own, p);
  p += 2;
  const sets: MonsterSet[] = [];
  for (let i = 0; i < 2; i++) {
    if (own[p++] !== 0xec) continue;
    let name = '';
    for (let k = 2; k < 15 && own[p + k]; k++) name += String.fromCharCode(own[p + k]!);
    sets.push({ kind: own[p]!, slot: own[p + 1]!, name, decorations: own[p + 15]! });
    p += 16;
  }
  const types: LevelMonsters['types'] = [];
  for (let guard = 0; guard < T.count && own[p] !== 0xff; guard++) {
    const index = own[p++]!, at: [number, number][] = [];
    const bytes = (from: number, n: number) => { for (let k = 0; k < n; k++) at.push([from + k, own[p++]!]); };
    bytes(0, 18);                                        // 16 bytes and a word
    for (const o of [0x12, 0x16, 0x1a]) {
      const v = u16(own, p);
      p += 2;
      at.push([o, v & 0xff], [o + 1, v >> 8], [o + 2, v & 0x8000 ? 0xff : 0], [o + 3, v & 0x8000 ? 0xff : 0]);
    }
    bytes(0x1e, 4);
    if (own[p++] !== 0xff) {
      bytes(0x22, 2);
      const n = (at[at.length - 1]![1] << 24) >> 24;
      for (let k = 0; k < n; k++, p += 2) at.push([0x24 + k, own[p]!]);
    }
    bytes(0x29, 5);
    types.push({ index, at });
  }
  let pairs: [number, number][] | null = null;
  const monsters: MonsterEntry[] = [];
  const s = u16(inf, 0);
  if (inf[s + 2] === 0xec) {
    let q = s + 3;
    pairs = [];
    for (; q < inf.length && inf[q] !== 0xff; q += 2) pairs.push([(inf[q]! << 24) >> 24, inf[q + 1]!]);
    q++;
    for (let i = 0; i < 30; i++, q += 14) {
      if (inf[q] === 0xff) continue;
      const b = (k: number) => inf[q + k]!;
      monsters.push({
        slot: b(0), group: b(1), block: u16(inf, q + 2), place: b(4), dir: b(5), type: b(6), picture: b(7), mode: b(8), pause: b(9),
        items: [u16(inf, q + 10), u16(inf, q + 12)],
      });
    }
  }
  return { noise, sets, types, pairs, monsters };
}

/** the type table and the intervals always; the monsters themselves only on a level not been on before */
export function loadMonsters(g: Game2, data: LevelMonsters, fresh: boolean, clock: number): void {
  g.w16(0xee1e, data.noise);
  for (const t of data.types) for (const [o, v] of t.at) g.w8(T.base + T.size * t.index + o, v);
  if (!data.pairs) return;
  monsterTimers(g, data.pairs, clock);
  if (!fresh) return;
  g.d.fill(0, M.base, M.base + M.size * M.count);
  for (const m of data.monsters) {
    addMonster(g, m, () => {});                          // the squares' scripts are not there yet
    g.w8(monAt(m.slot) + 0x16, g.u8(monAt(m.slot) + 0x16) | 0x40);
  }
}

/**
 * 0x6A19A / 0x6A238 / 0x6A2D6: a picture set's six pictures, cut from its page by one of three tables of rectangles
 * (DS:110A, 119A, 122A), and, for a set that has them, the parts drawn over them, from its `.DCR` file: a count and
 * records of 36 bytes, six of x, y, width, height and the offset (dx, dy) from the monster's picture.
 */
function monsterShapes(g: Game2, sets: MonsterSet[], put: (table: number, id: number, s: Shape) => void, file: (name: string) => Uint8Array): void {
  g.d.fill(0, V.monsterShapes, V.monsterShapes + 4 * 36);
  g.d.fill(0, V.parts, V.parts + 6 * 36);       // two sets, three parts, six pictures; the view's blocks follow
  for (const set of sets) {
    const base = 18 * set.slot, page = set.name.toUpperCase().replace(/\..*$/, '');
    for (let i = 0; i < 6; i++) {
      const r = [0x110a, 0x119a, 0x122a][set.kind]! + 8 * i;
      put(V.monsterShapes + 4 * (base + i), shapeId(KIND.monster, base + i), { page, x: g.u16(r), y: g.u16(r + 2), w: g.u16(r + 4), h: g.u16(r + 6) });
    }
    if (!set.decorations) continue;
    const data = file(`${page}.DCR`);
    const count = (data[0] ?? 0) | ((data[1] ?? 0) << 8);
    for (let n = 0; n < count; n++) for (let i = 0; i < 6; i++) {
      const e = 2 + 36 * n + 6 * i;
      if (e + 6 > data.length || !data[e + 2] || !data[e + 3] || base + 6 * n + i >= 36) continue;
      const slot = base + 6 * n + i;
      put(V.parts + 6 * slot, shapeId(KIND.part, slot), { page, x: data[e]!, y: data[e + 1]!, w: data[e + 2]!, h: data[e + 3]! });
      g.w8(V.parts + 6 * slot + 4, data[e + 4]!);
      g.w8(V.parts + 6 * slot + 5, data[e + 5]!);
    }
  }
}

/** how many sub-levels a level's `.INF` chains: the word at 2 leads to the next, measured from byte 2 */
export function subLevels(inf: Uint8Array): number[] {
  const u16 = (o: number) => inf[o]! | (inf[o + 1]! << 8);
  const at = [2];
  while (at.length < 4) {
    const next = 2 + u16(at[at.length - 1]!);
    if (next >= u16(0) || inf[next + 2] !== 0xec) break;
    at.push(next);
  }
  return at;
}

/** the part of the file the program keeps as the level's script data (0x6B0E5): behind the monsters, to the square list */
export function scriptData(inf: Uint8Array): Uint8Array {
  const u16 = (o: number) => inf[o]! | (inf[o + 1]! << 8);
  const s = u16(0);
  let p = s + 3;
  if (inf[s + 2] === 0xec) {
    while (p < inf.length && inf[p] !== 0xff) p += 2;
    p += 1 + 30 * 14;
  }
  return inf.subarray(p, u16(s));
}

/** `fresh` false: the level has been on before, so its monsters are the caller's to put back */
export function loadLevel2(g: Game2, level: number, inf: Uint8Array, maz: Uint8Array, sub = 0, walls?: Uint8Array, fresh = true, clock = 0): InfLevelData {
  const u16 = (o: number) => inf[o]! | (inf[o + 1]! << 8);
  const at = subLevels(inf)[sub];
  if (at === undefined) throw new Error(`level ${level} has no sub-level ${sub}`);
  const own = inf.subarray(at - 2);                              // the sub-level's header at the place of the first
  const head = parseInfLevelData(own);
  g.w16(B.level, level);
  g.w16(B.sub, sub);
  g.script = scriptData(inf);
  // the maze's six header bytes land in block 0 first; its walls then replace the first four
  g.d.fill(0, B.blocks, B.blocks + 0x2800);
  g.d.set(maz.subarray(0, 6), B.blocks);
  for (let b = 0; b < 1024; b++) g.d.set(walls ? walls.subarray(4 * b, 4 * b + 4) : maz.subarray(6 + 4 * b, 10 + 4 * b), g.block(b));
  doorWalls(g, own);
  for (const m of head.wallMappings) {                            // 0x69AB8
    const w = m.wallIndex;
    g.w8(B.wallVmp + w, m.vmpIndex);
    g.w8(B.wallSpecial + w, m.specialType);
    g.w8(B.wallFlags + w, m.flags ^ 4);
  }
  loadMonsters(g, levelMonsters(inf, sub), fresh, clock);
  g.d.fill(0, B.doors, B.doors + 9);
  g.d.fill(0, B.force, B.force + 30);
  // the square list that closes the script: block, flags (ORed), script offset
  let p = u16(u16(0));
  const count = u16(p);
  p += 2;
  for (let i = 0; i < count; i++, p += 6) {
    const at = g.block(u16(p));
    g.w16(at + 4, g.u16(at + 4) | u16(p + 2));
    g.w16(at + 8, u16(p + 4));
  }
  return head;
}

/**
 * The level's two door entries, behind the three or four names of the header. Each sets (tag 0xEA) or clears (0xEC)
 * bit 1 of the flags of its door's eight walls (0x6AB09), before the wall mappings are applied.
 */
function doorWalls(g: Game2, inf: Uint8Array): void {
  let p = 5 + 13 + 13;                                            // behind the maze and wall set names
  if (inf[p++] !== 0xff) p += 13;                                 // a palette of its own
  p += 13;                                                        // the sound set
  for (let i = 0; i < 2; i++) {
    const tag = inf[p]!;
    if (tag !== 0xec && tag !== 0xea) { p += 1; continue; }
    const first = 10 * ((inf[p + 14]! << 24) >> 24) + 3;
    for (let k = 0; k < 9; k++) {
      if (k === 4) continue;
      const a = B.wallFlags + first + k;
      g.w8(a, tag === 0xea ? g.u8(a) | 2 : g.u8(a) & 0xfd);
    }
    p += 1 + 0x10 + 3 * 8 + 2 * 12;                               // name, number, three shapes, two buttons
  }
}

/** what `rules_oracle/level.py` hashes, from the data segment */
export function regions(g: Game2): Record<string, Uint8Array> {
  const each = (f: (at: number) => number[]) => Uint8Array.from(Array.from({ length: 1024 }, (_, b) => f(g.block(b))).flat());
  return {
    walls: each(at => [g.u8(at), g.u8(at + 1), g.u8(at + 2), g.u8(at + 3)]),
    flags: each(at => [g.u8(at + 4) & 0xf8, g.u8(at + 5)]),
    script: each(at => [g.u8(at + 8), g.u8(at + 9)]),
    counts: each(at => [g.u8(at + 4) & 7]),
    monsters: g.d.slice(M.base, M.base + M.size * M.count),
    types: g.d.slice(T.base, T.base + T.size * T.count),
    // (without each record's far routine pointer: the program's is relocated, the file's is not)
    timers: Uint8Array.from(Array.from({ length: 6 }, (_, i) => [...g.d.subarray(0x5bfc + 16 * i + 4, 0x5bfc + 16 * (i + 1))]).flat()),
    wallVmp: g.d.slice(B.wallVmp, B.wallVmp + 80),
    wallSpecial: g.d.slice(B.wallSpecial, B.wallSpecial + 80),
    wallFlags: g.d.slice(B.wallFlags, B.wallFlags + 80),
  };
}
