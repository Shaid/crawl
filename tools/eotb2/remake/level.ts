/**
 * A fresh entry of an EOB2 level's first sub-level, as `START.EXE`'s loader (file-image 0x6B0E5) leaves it: walls,
 * square flags, script offsets and the wall tables, from the unpacked `.INF` and the `.MAZ`. Compared with the
 * loader's own result for every level (`../rules_oracle/level.py`). Not loaded: monsters (the loader also counts them
 * into the low three bits of the square flags), items, decorations, door pictures, timers, later sub-levels.
 */
import { parseInfLevelData, type InfLevelData } from '../decode-inf.ts';
import { V } from '../scene.ts';
import { B, type Game2 } from './rules.ts';

/** a rectangle of a 320 x 200 page; x and w in 8-pixel columns */
export interface Shape { page: string; x: number; y: number; w: number; h: number }
/** the program keeps far pointers to its shapes in the data segment; here they are these numbers */
const KIND = { decor: 1, leaf: 2, button: 3, force: 4, compass: 5, item: 6 } as const;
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

export function loadLevel2(g: Game2, level: number, inf: Uint8Array, maz: Uint8Array, sub = 0, walls?: Uint8Array): InfLevelData {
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
    wallVmp: g.d.slice(B.wallVmp, B.wallVmp + 80),
    wallSpecial: g.d.slice(B.wallSpecial, B.wallSpecial + 80),
    wallFlags: g.d.slice(B.wallFlags, B.wallFlags + 80),
  };
}
