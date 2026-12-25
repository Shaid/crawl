/**
 * Liberation (CD32), offline: run captiveII's building entry and BuildingGen in
 * the musashi harness (emu/gen.c, LIB_BUILD) and read the results; list a city
 * zone's building entrances.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runGen } from './verify-view.ts';
import { packPlanes, type Interior } from './interior.ts';
import { cellInfo } from './move.ts';
import type { CityZone, EngineTables } from './view-model.ts';

/** Per building: grid 0x3000, param block 1200, u16 wall, u32 cmap, u16 type. */
const RECORD = 0x3000 + 1200 + 8;

export interface Building extends Interior {
  /** index of the building in the zone's table (plane 2 of the city cell) */
  index: number;
  /** wall set (WallNN.VGM) and its CMAP's CODE offset in captiveII */
  wall: number; cmap: number;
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
  return {
    w, h, layers, planes: packPlanes(d.subarray(0, 0x3000), w * h * layers), locked,
    start: { x: cell % w, y: Math.floor(cell / w) % h, z: Math.floor(cell / (w * h)), facing: pb[35]! & 3 },
    index: w16(54), wall: (d[t]! << 8) | d[t + 1]!,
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
  const out = resolve('build/cache/liberation', `buildings-w${world}z${zone}.bin`);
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
