/**
 * Liberation (CD32), offline: run captiveII's building entry and BuildingGen in
 * the musashi harness (emu/gen.c, LIB_BUILD) and read the results; list a city
 * zone's building entrances.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runGen } from './verify-view.ts';
import { packPlanes, slotOffset, type Interior } from './interior.ts';
import { layerFrom, layerKey, hasWallObject, type Layer, type WallData } from './objects.ts';
import { PLANE_BYTES, VIEW_W, VIEW_H } from './view-model.ts';
import { writeFileSync } from 'node:fs';
import { cellInfo } from './move.ts';
import type { CityZone, EngineTables } from './view-model.ts';

/** Per building: grid 0x3000, param block 1200, u16 wall, u32 cmap, u16 type. */
const RECORD = 0x3000 + 1200 + 8;

export interface Building extends Interior {
  /** index of the building in the zone's table (plane 2 of the city cell) */
  index: number;
  /** wall set (WallNN.VGM) and its CMAP's CODE offset in captiveII */
  wall: number; cmap: number;
  /** (7632,A5); with `type` it picks the room's object sets (+0x24EE2) */
  room: number;
  /** building type (A5+8616); 0xFFFF = the generation did not finish in the harness */
  type: number;
  locked: number[];
}

export function parseBuilding(d: Uint8Array): Building {
  const pb = d.subarray(0x3000, 0x3000 + 1200);
  const w16 = (o: number) => (pb[o]! << 8) | pb[o + 1]!;
  const w = w16(36), h = w16(38), layers = w16(40), cell = w16(32);
  const t = 0x3000 + 1200;
  const locked: number[] = [];
  for (let i = 0; i < w16(96) && i < 32; i++) locked.push(w16(98 + 4 * i));
  // the object list BuildingGen leaves at (8098,A5): count, then {cell, id, flags}
  const things: Record<number, number> = {};
  for (let i = 0, p = 8098 - 7546; i < w16(p) && p + 6 + 4 * i <= pb.length; i++) things[w16(p + 2 + 4 * i)] ??= w16(p + 4 + 4 * i); // the game takes the first entry of a cell
  return {
    things,
    w, h, layers, planes: packPlanes(d.subarray(0, 0x3000), w * h * layers), locked,
    start: { x: cell % w, y: Math.floor(cell / w) % h, z: Math.floor(cell / (w * h)), facing: pb[35]! & 3 },
    index: w16(54), room: pb[86]!, wall: (d[t]! << 8) | d[t + 1]!,
    cmap: ((d[t + 2]! << 24) | (d[t + 3]! << 16) | (d[t + 4]! << 8) | d[t + 5]!) >>> 0,
    type: (d[t + 6]! << 8) | d[t + 7]!,
  };
}

export interface Entrance { x: number; y: number; under: boolean }

/**
 * City cells the game lets the party into (+0x29806: window value below 6, and
 * plane 1 `& 0x0C` = 4 on the street, 8 from the underworld).
 */
export function entrances(t: EngineTables, zone: CityZone): Entrance[] {
  const out: Entrance[] = [];
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    for (const [z, bits, under] of [[1, 4, false], [0, 8, true]] as const) {
      const c = cellInfo(t, zone, x, y, z);
      if ((c.v & 0x3f) < 6 && !(c.f & 0x10) && (c.p1 & 0x0c) === bits) out.push({ x, y, under });
    }
  }
  return out;
}

export function runBuildings(world: number, zone: number, list: Entrance[]): Building[] {
  const out = resolve('build/cache/liberation', `buildings-w${world}z${zone}${process.env.LIB_TAG ?? ''}.bin`);
  const res: Building[] = [];
  for (let a = 0; a < list.length; a += 200) {
    const part = list.slice(a, a + 200);
    runGen(world, zone, undefined, undefined, { LIB_BUILD: part.map((e) => `${e.x},${e.y},${e.under ? 1 : 0}`).join(';'), LIB_BUILDOUT: out });
    const d = new Uint8Array(readFileSync(out));
    if (d.length !== part.length * RECORD) throw new Error(`world ${world} zone ${zone}: ${d.length} bytes for ${part.length} buildings`);
    for (let i = 0; i < part.length; i++) res.push(parseBuilding(d.subarray(i * RECORD, (i + 1) * RECORD)));
  }
  return res;
}

/** One layer to draw: the window entry, its cell and where the party then stands. */
const BATCH = 8000;
/** Types whose entry of the indoor handler table +0x266F8 is the bare RTS at +0x267B8. */
const hasNoHandler = (type: number) => type <= 0x0e || type === 0x23 || (type >= 0x28 && type <= 0x2b);

export interface LayerRequest { idx: number; cell: number; facing: number; wall: WallData; pos: number; at: { x: number; y: number; z: number } }

/**
 * The object layers of the requests inside the building at `e`, drawn by the
 * game's composer with its own 3D libraries. A cell of type 8 or more belongs
 * to an object slot (drawn = the same over two different backdrops); a wall
 * cell's objects are what the view gains over the wall alone.
 */
export function renderLayers(world: number, zone: number, e: Entrance | null, reqs: LayerRequest[], keyOf = (r: LayerRequest) => layerKey(r.idx, r.cell, r.facing, r.wall)): Map<string, Layer> {
  if (reqs.length > BATCH) {
    // one harness run writes 28,800 bytes per request
    const all = new Map<string, Layer>();
    for (let a = 0; a < reqs.length; a += BATCH) for (const [k, l] of renderLayers(world, zone, e, reqs.slice(a, a + BATCH), keyOf)) all.set(k, l);
    return all;
  }
  const dir = resolve('build/cache/liberation');
  const tag = process.env.LIB_TAG ?? '';
  const rq = resolve(dir, `layers${tag}.req`), so = resolve(dir, `layers${tag}.bin`);
  writeFileSync(rq, reqs.map((r) => `${r.idx} ${r.cell} ${r.facing} ${r.wall.p1} ${r.wall.p2} ${r.pos} ${r.at.x} ${r.at.y} ${r.at.z}`).join('\n'));
  runGen(world, zone, '0,0,0,0', resolve(dir, `layers-view${tag}.bin`), {
    // no entrance = the street
    ...(e ? { LIB_BUILD: `${e.x},${e.y},${e.under ? 1 : 0}`, LIB_BUILDOUT: resolve(dir, `layers-build${tag}.bin`) } : {}),
    LIB_OBJ: '1', LIB_SPRITES: rq, LIB_SPRITEOUT: so,
  });
  const d = new Uint8Array(readFileSync(so)), n = 6 * PLANE_BYTES;
  if (d.length !== reqs.length * 2 * n) throw new Error(`layers: ${d.length} bytes for ${reqs.length} requests`);
  const out = new Map<string, Layer>();
  const drawn = new Uint8Array(VIEW_W * VIEW_H);
  reqs.forEach((r, k) => {
    const a = d.subarray(2 * k * n, (2 * k + 1) * n), b = d.subarray((2 * k + 1) * n, (2 * k + 2) * n);
    const wall = (r.cell & 0x3f) <= 7 && r.pos >= 0;
    for (let i = 0; i < drawn.length; i++) {
      let diff = 0;
      for (let p = 0; p < 6; p++) diff |= (a[p * PLANE_BYTES + (i >> 3)]! ^ b[p * PLANE_BYTES + (i >> 3)]!) & (0x80 >> (i & 7));
      drawn[i] = wall ? +(diff !== 0) : +(diff === 0);
    }
    const l = layerFrom(a, drawn);
    if (l) out.set(keyOf(r), l);
  });
  return out;
}

/**
 * Every object a view inside this building can show: each object-bearing cell
 * in each window entry, from each facing, with the party inside the building.
 * One request per distinct key; the handlers compare the cell's position with
 * the party's, so both are the real ones.
 */
export function layerRequests(t: EngineTables, b: Interior): LayerRequest[] {
  const objIdx = [...new Set(t.slots.filter((s) => s.obj).map((s) => s.idx))];
  const wallIdx = [...new Set(t.slots.filter((s) => !s.obj).map((s) => s.idx))];
  const n = b.w * b.h * b.layers, bits = Math.log2(b.w) + Math.log2(b.h);
  const offsets = [0, 1, 2, 3].map((f) => Array.from({ length: 75 }, (_, i) => slotOffset(i, f)));
  const out = new Map<string, LayerRequest>();
  for (let i = 0; i < n; i++) {
    const p1 = b.planes[n + i]!, p2 = b.planes[2 * n + i]!, stored = b.planes[i]! & 0x7f, thing = b.things?.[i] ?? 0;
    // a closed door (types 0x14-0x17, 0x24-0x27) is also needed open: the game adds 8 (+0x230FC)
    const door = [0x14, 0x24].includes(stored & 0x3c);
    for (const cell of door ? [stored, (stored + 8) & 0x7f] : [stored]) {
    const type = cell & 0x3f;
    if (type <= 7 ? !hasWallObject(cell, thing) : hasNoHandler(type)) continue;
    const x = i % b.w, y = Math.floor(i / b.w) % b.h, layer = Math.floor(i / (b.w * b.h));
    const pos = (layer << bits) | (i % (b.w * b.h)), obj = (cell & 0x3f) > 7;
    for (let facing = 0; facing < 4; facing++) for (const idx of obj ? objIdx : wallIdx) for (let raise = 0; raise < (obj ? 2 : 1); raise++) {
      const wall = { p1, p2, raise, thing, set: b.wall ?? 0, exit: b.start.facing };
      const key = layerKey(idx, cell, facing, wall);
      if (out.has(key)) continue;
      const [dx, dy, dz] = offsets[facing]![idx]!;
      const at = { x: x - dx, y: y - dy, z: layer - dz - raise };
      if (at.x < 0 || at.y < 0 || at.z < 0 || at.x >= b.w || at.y >= b.h || at.z >= b.layers) continue;
      out.set(key, { idx, cell, facing, wall, pos, at });
    }
    }
  }
  return [...out.values()];
}
