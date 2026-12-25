/**
 * Liberation (CD32): the vector objects of building interiors (doors, lifts,
 * furniture, fittings) as layers for the walker. Each layer is drawn offline by
 * the game's own composer with its own 3D libraries (vector, tridee, math) in
 * the harness; the walker only places them (objects.ts).
 *
 *   npx tsx tools/liberation/cd32/export-objects.ts <world> <zone> [buildings] [seconds]
 *
 * Writes public/assets/liberation/cd32/walker/objects-w<W>z<Z>-<set>.json, one
 * file per (wall set, room sets). Buildings are taken in the walker's order; a
 * layer already in its file is not drawn again, so a later run continues.
 * About half a minute per building. Needs export-walker.ts first.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetRoot, writeJson } from '../../shared/asset-paths.ts';
import { splitCaptive, readEngineTables } from './engine-tables.ts';
import { entrances, runBuildings, renderLayers, layerRequests } from './buildings.ts';
import { addLayers, layerKey, layerSet, type LayerFile } from './objects.ts';
import { runGen } from './verify-view.ts';
import { ensureOracle } from './export-walker.ts';

export function exportObjects(world: number, zone: number, count: number, seconds: number): { buildings: number; keys: number; sets: number } {
  ensureOracle();
  const img = splitCaptive(new Uint8Array(readFileSync(resolve('data/liberation/cd32/data/captiveII'))));
  const t = readEngineTables(img.code);
  const out = resolve(assetRoot('liberation', 'cd32'), 'walker');
  const doors = entrances(t, runGen(world, zone).zone).slice(0, count);
  const buildings = runBuildings(world, zone, doors);
  const files = new Map<string, LayerFile>();
  const end = Date.now() + seconds * 1000;
  let done = 0, keys = 0;
  for (let i = 0; i < doors.length && Date.now() < end; i++) {
    const b = buildings[i]!;
    if (b.type === 0xffff) continue;
    const set = layerSet(b), path = resolve(out, `objects-w${world}z${zone}-${set}.json`);
    let f = files.get(set);
    if (!f) { f = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as LayerFile : { layers: [], keys: {} }; files.set(set, f); }
    const reqs = layerRequests(t, b).map((r) => [layerKey(r.idx, r.cell, r.facing, r.wall), r] as const).filter(([k]) => !(k in f!.keys));
    done++;
    if (!reqs.length) continue;
    addLayers(f, reqs.map(([k]) => k), renderLayers(world, zone, doors[i]!, reqs.map(([, r]) => r)));
    keys += reqs.length;
    writeJson(path, f, false);
    console.log(`  building ${i + 1}/${doors.length} at ${doors[i]!.x},${doors[i]!.y}: set ${set}, ${reqs.length} new layers`);
  }
  return { buildings: done, keys, sets: files.size };
}

if (process.argv[1]?.endsWith('export-objects.ts')) {
  const [world = 0, zone = 8, count = 1e9, seconds = 1e9] = process.argv.slice(2).map(Number);
  console.log(exportObjects(world, zone, count, seconds));
}
