/**
 * Liberation (CD32): the vector objects of building interiors (doors, lifts,
 * furniture, fittings) as layers for the walker. Each layer is drawn offline by
 * the game's own composer with its own 3D libraries (vector, tridee, math) in
 * the harness; the walker only places them (objects.ts).
 *
 *   npx tsx tools/liberation/cd32/export-objects.ts [processes] [minutes]
 *   npx tsx tools/liberation/cd32/export-objects.ts street [processes] [minutes]
 *
 * Writes public/assets/liberation/cd32/walker/objects-w0-<type>-<room>.lay
 * (gzipped JSON), one per (building type, room) pair of world 0, zones 0-8:
 * the pair +0x24EE2 loads object sets for. A layer already in its file is not
 * drawn again, so a later run continues. With several processes (at most 3)
 * the pairs are divided between them. Needs export-walker.ts first.
 */
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { assetRoot } from '../../shared/asset-paths.ts';
import { splitCaptive, readEngineTables } from './engine-tables.ts';
import { entrances, runBuildings, renderLayers, layerRequests, type Building, type Entrance, type LayerRequest } from './buildings.ts';
import { fillWindow } from './view-model.ts';
import { streetKey, streetSlots } from './street.ts';
import { addLayers, layerFileName, layerKey, layerSet, type LayerFile } from './objects.ts';
import { runGen } from './verify-view.ts';

const WORLD = 0, ZONES = 9;

export const streetFileName = (zone: number) => `objects-w${WORLD}z${zone}-street.lay`;

/** Every distinct street slot of a zone, each with a party pose that shows it. */
export function streetRequests(zoneN: number): Map<string, LayerRequest> {
  const t = readTables(), zone = runGen(WORLD, zoneN).zone;
  let top = 1;
  for (let i = 0; i < 4096; i++) top = Math.max(top, (zone.planes[4096 + i]! >> 4) + 2);
  const out = new Map<string, LayerRequest>();
  for (let z = 0; z < Math.min(16, top); z++) for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) for (let facing = 0; facing < 4; facing++) {
    for (const s of streetSlots(t, zone, fillWindow(t, zone, x, y, z, facing), x, y, z, facing)) {
      const key = streetKey(s, facing);
      if (!out.has(key)) out.set(key, { idx: s.idx, cell: s.value & 0x7f, facing, wall: { p1: s.p1, p2: s.p2, raise: 0, thing: 0, set: 0, exit: 0 }, pos: -1, at: { x, y, z } });
    }
  }
  return out;
}

const keyOfRequest = (map: Map<string, LayerRequest>) => {
  const by = new Map([...map].map(([k, r]) => [r, k]));
  return (r: LayerRequest) => by.get(r)!;
};

/** The street layers of the zones dealt to `part`; false when the time ran out. */
export function exportStreet(part: number, parts: number, end: number): boolean {
  const out = resolve(assetRoot('liberation', 'cd32'), 'walker');
  for (let zone = part; zone < ZONES; zone += parts) {
    const path = resolve(out, streetFileName(zone));
    const f = readLayers(path);
    const all = streetRequests(zone), keyOf = keyOfRequest(all);
    const todo = [...all].filter(([k]) => !(k in f.keys));
    for (let a = 0; a < todo.length; a += 8000) {
      if (Date.now() >= end) return false;
      const part_ = todo.slice(a, a + 8000);
      addLayers(f, part_.map(([k]) => k), renderLayers(WORLD, zone, null, part_.map(([, r]) => r), keyOf));
      writeFileSync(`${path}.tmp`, gzipSync(JSON.stringify(f), { level: 9 }));
      renameSync(`${path}.tmp`, path);
    }
    console.log(`  street zone ${zone}: ${all.size} keys, ${todo.length} drawn now, ${f.layers.length} pictures`);
  }
  return true;
}

export interface ZoneBuilding { zone: number; e: Entrance; b: Building }

/** Every finished building of world 0, by (type, room) pair. */
export function worldBuildings(): Map<string, ZoneBuilding[]> {
  const t = readEngineTables(splitCaptive(new Uint8Array(readFileSync(resolve('data/liberation/cd32/data/captiveII')))).code);
  const out = new Map<string, ZoneBuilding[]>();
  for (let zone = 0; zone < ZONES; zone++) {
    const doors = entrances(t, runGen(WORLD, zone).zone);
    runBuildings(WORLD, zone, doors).forEach((b, i) => {
      if (b.type === 0xffff) return;
      const set = layerSet(b);
      out.set(set, [...(out.get(set) ?? []), { zone, e: doors[i]!, b }]);
    });
  }
  return out;
}

export function readLayers(path: string): LayerFile {
  return existsSync(path) ? JSON.parse(gunzipSync(readFileSync(path)).toString()) as LayerFile : { layers: [], keys: {} };
}

/** Process `part` of `parts`; returns false when the time ran out. */
export function exportPart(part: number, parts: number, end: number): boolean {
  const out = resolve(assetRoot('liberation', 'cd32'), 'walker');
  // largest pairs first, dealt round the processes
  const sets = [...worldBuildings()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).filter((_, i) => i % parts === part);
  for (const [set, list] of sets) {
    const path = resolve(out, layerFileName(WORLD, set));
    const f = readLayers(path);
    let added = 0, saved = Date.now();
    // written whole and renamed, so a stopped run leaves a good file
    const save = () => { writeFileSync(`${path}.tmp`, gzipSync(JSON.stringify(f), { level: 9 })); renameSync(`${path}.tmp`, path); saved = Date.now(); };
    for (const { zone, e, b } of list) {
      if (Date.now() >= end) { if (added) save(); return false; }
      const reqs = layerRequests(readTables(), b).map((r) => [layerKey(r.idx, r.cell, r.facing, r.wall), r] as const).filter(([k]) => !(k in f.keys));
      if (!reqs.length) continue;
      addLayers(f, reqs.map(([k]) => k), renderLayers(WORLD, zone, e, reqs.map(([, r]) => r)));
      added += reqs.length;
      if (Date.now() - saved > 60_000) save();
    }
    if (added) save();
    console.log(`  part ${part + 1}/${parts}: pair ${set}, ${list.length} buildings, ${added} new layers, ${f.layers.length} pictures`);
  }
  return true;
}

let tables: ReturnType<typeof readEngineTables> | null = null;
function readTables() {
  return tables ??= readEngineTables(splitCaptive(new Uint8Array(readFileSync(resolve('data/liberation/cd32/data/captiveII')))).code);
}

if (process.argv[1]?.endsWith('export-objects.ts')) {
  const street = process.argv[2] === 'street';
  const [a = '3', b = '1e6', part] = process.argv.slice(street ? 3 : 2);
  const parts = Math.max(1, Math.min(3, Number(a)));
  if (part === undefined) {
    // build once and keep a private copy: a rebuild elsewhere must not reach a running export
    execFileSync('bash', [resolve('tools/liberation/cd32/emu/build.sh')], { stdio: 'ignore' });
    const gen = resolve('build/cache/liberation/gen-export');
    copyFileSync(resolve('build/cache/liberation/gen'), gen);
    for (let i = 0; i < parts; i++) {
      spawn(process.execPath, [...process.execArgv, process.argv[1], ...(street ? ['street'] : []), String(parts), b, String(i)], { stdio: 'inherit', env: { ...process.env, LIB_GEN: gen, LIB_TAG: `-p${i}` } })
        .on('exit', (code) => console.log(`part ${i + 1} ended (${code})`));
    }
  } else {
    const finished = (street ? exportStreet : exportPart)(Number(part), parts, Date.now() + Number(b) * 60_000);
    console.log(finished ? `part ${Number(part) + 1}: complete` : `part ${Number(part) + 1}: out of time`);
  }
}
