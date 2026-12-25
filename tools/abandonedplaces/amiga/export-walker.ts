/**
 * Abandoned Places 1 (Amiga): walker data. Emits to public/assets/abandonedplaces/amiga/walker/:
 *   tables.json       view tables read from the unpacked `module` (HUNK offsets = file offset - 0x20)
 *   levels.json       36 dungeon levels (dungeon1/2/3 x 12): grid, 4 theme areas, the ten object lists, start pose
 *   art.json, art/    which files each theme area loads, and those files as they are
 *   npx tsx tools/abandonedplaces/amiga/export-walker.ts
 * Spec: docs/abandonedplaces/amiga/data-structure.md section 7 (renderer).
 */
import { mkdirSync, readFileSync, readdirSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetRoot, writeJson } from '../../shared/asset-paths.ts';
import { unpackAll } from '../unpack.ts';

const GAME = 'abandonedplaces';
const PLATFORM = 'amiga';
const HUNK_CODE = 0x20; // file offset of hunk 0 data in `module`

export const LEVEL_BYTES = 0x2aa4;
/** Record sizes of the ten object lists after the 0x800+0x100 header (loader 0x10d76). */
export const LIST_SIZES = [0xa, 0xe, 0xc, 0xc, 0xa, 0x10, 0xa, 0x40, 0x20, 0x14];

export interface PieceGeom { w: number; h: number; x: number; y: number; off: number }

/** Data ranges of `module` the object renderer reads (hunk offsets; gaps of the code between routines). */
export const DATA_RANGES: [number, number][] = [
  [0xad62, 0xae3a], [0xaf3e, 0xb0ee], [0xb240, 0xb3d6], [0xb5c4, 0xb5d0], [0xb68e, 0xb690], [0xb78a, 0xb7b4],
  [0xb8c8, 0xb9fe], [0xbb9e, 0xbbe4], [0xbd84, 0xbdda], [0xbea0, 0xbeb8], [0xbfa0, 0xbff0], [0xc068, 0xc1b8],
  [0xc250, 0xc264], [0xc32c, 0xc3ae], [0xc41a, 0xc572], [0xc740, 0xcbce], [0xcc48, 0xccb0], [0xce00, 0xcec8],
  [0xcf40, 0xcfa0], [0xd01c, 0xd08c], [0xd190, 0xd1d6], [0xd228, 0xd2d0], [0xd3d2, 0xd3e2], [0xd506, 0xd590],
  [0xd5de, 0xd740], [0xd844, 0xd84a], [0xd9fa, 0xdba8], [0xdbde, 0xdde4], [0xde96, 0xdea6],
  [0x7330, 0x7342], [0x1613e, 0x1623e], [0x5e1c, 0x5e2c], // lock -> item codes, item classes, floor quarters (world.ts)
];

/** The two file lists of `module`: fixed files (0x11C22) and per-area families (0x11CE6), each with its buffer variable. */
export function readLoadLists(module: Uint8Array) {
  const code = module.subarray(HUNK_CODE);
  const dv = new DataView(code.buffer, code.byteOffset, code.byteLength);
  const str = (a: number) => { let s = ''; while (code[a]) s += String.fromCharCode(code[a++]); return s.toLowerCase(); };
  const fixed: { name: string; slot: number }[] = [];
  for (let a = 0x11c22; dv.getUint32(a); a += 8) fixed.push({ name: str(dv.getUint32(a)), slot: dv.getUint32(a + 4) });
  const themed: { names: number; slot: number }[] = [];
  for (let a = 0x11ce6; dv.getUint32(a); a += 8) themed.push({ names: dv.getUint32(a), slot: dv.getUint32(a + 4) });
  /** File name for header word `k` of an area (1-based). */
  const themedName = (k: number, word: number): string => str(dv.getUint32(themed[k].names + (word - 1) * 4));
  return { fixed, themed: themed.map((t) => t.slot), themedName };
}

export function readTables(module: Uint8Array) {
  const code = module.subarray(HUNK_CODE);
  const dv = new DataView(code.buffer, code.byteOffset, code.byteLength);
  const s8 = (a: number, n: number) => Array.from(code.subarray(a, a + n), (v) => (v > 127 ? v - 256 : v));
  const u8 = (a: number, n: number) => Array.from(code.subarray(a, a + n));
  const u16 = (a: number, n: number) => Array.from({ length: n }, (_, i) => dv.getUint16(a + i * 2));
  const NPIECE = 25;
  const pieces: PieceGeom[] = Array.from({ length: NPIECE }, (_, i) => ({
    w: dv.getUint16(0xd5de + i * 4), h: dv.getUint16(0xd5de + i * 4 + 2),
    x: dv.getUint16(0xd642 + i * 4), y: dv.getUint16(0xd642 + i * 4 + 2) + 4, // draw adds 4 to y (0xd5d4)
    off: dv.getUint32(0xd6a6 + i * 4),
  }));
  // view offset tables: 4 facings, pointer table at 0xaf54, 18 (dx,dy) signed-byte pairs each
  const viewOffsets = Array.from({ length: 4 }, (_, f) => s8(dv.getUint32(0xaf54 + f * 4), 36));
  // draw list at 0xaff4: 41 entries of 2 bytes; byte0 >= 0x80 -> object group (not a wall piece)
  const list: { piece: number; cell: number }[] = [];
  for (let i = 0; i < 41; i++) {
    const b0 = code[0xaff4 + i * 2], b1 = code[0xaff4 + i * 2 + 1];
    if (b0 & 0x80) continue;
    list.push({ piece: b0, cell: b1 });
  }
  const fade = u16(0xdbe4, 256); // 16 colours x 16 fade steps; step 15 = full palette
  const palette = Array.from({ length: 16 }, (_, c) => fade[c * 16 + 15]);
  const data = DATA_RANGES.map(([a, b]) => ({ at: a, b64: b64(code.subarray(a, b)) }));
  return { pieces, viewOffsets, drawList: list, backdropParity: u8(0xde96, 16), palette, data };
}

function b64(a: Uint8Array): string { return Buffer.from(a).toString('base64'); }

export interface Teleport { type: number; x: number; y: number; dx: number; dy: number; facing: number; area: number; level: number }

export function parseLevel(rec: Uint8Array) {
  const dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  const grid = Array.from({ length: 1024 }, (_, i) => dv.getUint16(i * 2));
  const areas = Array.from({ length: 4 }, (_, a) => Array.from({ length: 17 }, (_, k) => dv.getUint16(0x800 + a * 0x40 + k * 2)));
  let p = 0x900;
  const lists: number[][][] = [];
  for (const s of LIST_SIZES) {
    const L: number[][] = [];
    while (dv.getInt16(p) >= 0) { L.push(Array.from({ length: s / 2 }, (_, k) => dv.getUint16(p + k * 2))); p += s; }
    p += 2;
    lists.push(L);
  }
  const teleports: Teleport[] = lists[7].filter((r) => (r[0] === 5 || r[0] === 6) && (r[1] | r[2]) !== 0)
    .map((r) => ({ type: r[0], x: r[1], y: r[2], dx: r[4], dy: r[5], facing: r[6], area: r[7], level: r[8] > 0x7fff ? r[8] - 0x10000 : r[8] }));
  const doors = lists[6].filter((r) => r[0] !== 0).map((r) => ({ type: r[0], x: r[1], y: r[2], orient: r[3], state: r[4] & 7 }));
  const records = lists.map((l, k) => l.map((r) => {
    const b = new Uint8Array(LIST_SIZES[k]);
    r.forEach((w, i) => { b[i * 2] = w >> 8; b[i * 2 + 1] = w & 0xff; });
    return b64(b);
  }));
  return { grid, areas, teleports, doors, records, end: p, counts: lists.map((l) => l.length) };
}

/** Entry table of the outer program `code` (hunk 0x35DC, 21 x 8 words: d0..d7 as the dungeon engine gets them). */
export function readEntrances(code: Uint8Array): { level: number; x: number; y: number; facing: number; area: number }[] {
  const dv = new DataView(code.buffer, code.byteOffset, code.byteLength);
  return Array.from({ length: 21 }, (_, i) => {
    const w = (k: number) => dv.getUint16(HUNK_CODE + 0x35dc + i * 16 + k * 2);
    return { level: w(0), area: w(1), x: w(2), y: w(3), facing: w(4) };
  });
}

/** The entrance that stands on the square next to one of this level's exit records, facing away from it. */
export function entranceOf(entrances: ReturnType<typeof readEntrances>, level: number, exits: { x: number; y: number }[]) {
  const d = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  return entrances.find((e) => e.level === level && exits.some((t) => t.x === e.x - d[e.facing][0] && t.y === e.y - d[e.facing][1]));
}

export function exportWalker(): { levels: number; files: number; modules: number; backdrops: number } {
  const { dir: cache } = unpackAll(GAME);
  const root = resolve(assetRoot(GAME, PLATFORM), 'walker');
  mkdirSync(resolve(root, 'art'), { recursive: true });
  const tables = readTables(new Uint8Array(readFileSync(resolve(cache, 'module'))));
  writeJson(resolve(root, 'tables.json'), tables, false);

  const levels: unknown[] = [];
  const parsed: ReturnType<typeof parseLevel>[] = [];
  for (let f = 1; f <= 3; f++) {
    const d = new Uint8Array(readFileSync(resolve(cache, `dungeon${f}`)));
    for (let n = 0; n < 12; n++) parsed.push(parseLevel(d.subarray(n * LEVEL_BYTES, (n + 1) * LEVEL_BYTES)));
  }
  const entrances = readEntrances(new Uint8Array(readFileSync(resolve(cache, 'code'))));
  parsed.forEach((p, id) => {
    const f = Math.floor(id / 12), n = id % 12;
    if (p.end !== LEVEL_BYTES) throw new Error(`level ${id}: list walk ends at ${p.end}, expected ${LEVEL_BYTES}`);
    // Start pose: an entrance of the outer program's table; else the arrival square of a stairs record
    // that leads here; else (level 1 of dungeon 1) the square its exit record names.
    let start: { x: number; y: number; facing: number; area: number } | null = null;
    const e = entranceOf(entrances, n + 1, p.teleports.filter((t) => t.level < 0));
    if (e) start = { x: e.x, y: e.y, facing: e.facing, area: e.area };
    const exit = p.teleports.find((t) => t.level === -1 && (t.dx | t.dy) !== 0);
    if (!start && exit) start = { x: exit.dx, y: exit.dy, facing: exit.facing, area: exit.area };
    if (!start) {
      for (let o = 0; o < 12 && !start; o++) {
        // one shipped record (dungeon1 level 6 -> 5) lands on a wall; skip destinations that are not open cells
        const t = parsed[f * 12 + o].teleports.find((t) => t.level === n + 1 && (p.grid[t.dy * 32 + t.dx] & 1) === 0);
        if (t) start = { x: t.dx, y: t.dy, facing: t.facing === 4 ? 0 : t.facing, area: t.area };
      }
    }
    if (!start) {
      const i = p.grid.findIndex((v) => (v & 1) === 0);
      start = { x: i % 32, y: Math.floor(i / 32), facing: 0, area: 0 };
    }
    levels.push({ id, file: `dungeon${f + 1}`, index: n, label: `Dungeon ${f + 1}, level ${n + 1}`, grid: p.grid, areas: p.areas, teleports: p.teleports, doors: p.doors, records: p.records, start });
  });
  writeJson(resolve(root, 'levels.json'), levels, false);

  // art: the files each area loads, and the fixed files, copied byte for byte (gitignored output)
  const lists = readLoadLists(new Uint8Array(readFileSync(resolve(cache, 'module'))));
  const wanted = new Set(lists.fixed.map((x) => x.name));
  const areas = parsed.map((p) => p.areas.map((words) => {
    if (words.slice(0, 16).some((w) => w < 1 || w > 64)) return null;
    const files = lists.themed.map((slot, k) => ({ name: lists.themedName(k, words[k]), slot }));
    files.forEach((x) => wanted.add(x.name));
    return files;
  }));
  const byName = new Map(readdirSync(cache, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => [e.name.toLowerCase(), e.name]));
  let files = 0;
  for (const name of wanted) {
    const real = byName.get(name);
    if (!real) continue;
    copyFileSync(resolve(cache, real), resolve(root, 'art', name));
    files++;
  }
  writeJson(resolve(root, 'art.json'), { fixed: lists.fixed, areas }, false);
  const count = (stem: string) => [...wanted].filter((n) => byName.has(n) && new RegExp(`^${stem}\\d+$`).test(n)).length;
  return { levels: levels.length, files, modules: count('module'), backdrops: count('backgnd') };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = exportWalker();
  console.log(`${GAME}/${PLATFORM} walker: ${r.levels} levels, ${r.files} art files`);
}
