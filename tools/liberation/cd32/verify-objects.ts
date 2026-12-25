/**
 * Liberation (CD32): the walker's interior views with objects against the
 * game's composer running its own 3D libraries. Null controls: the same views
 * without the object layers, and with the layers of the next facing.
 *
 *   npx tsx tools/liberation/cd32/verify-objects.ts [world] [zone] [buildings] [poses]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { splitCaptive, readEngineTables, readInteriorFlags } from './engine-tables.ts';
import { entrances, runBuildings, renderLayers, layerRequests } from './buildings.ts';
import { composeInterior, fillInterior, viewLayers, rawCell } from './interior.ts';
import { parseVgm, PLANE_BYTES, type Sprite } from './view-model.ts';
import { runGen } from './verify-view.ts';

const DATA = resolve('data/liberation/cd32/data');

export function verifyObjects(world: number, zone: number, count: number, nPoses: number) {
  const img = splitCaptive(new Uint8Array(readFileSync(resolve(DATA, 'captiveII'))));
  const t = readEngineTables(img.code), flags = readInteriorFlags(img.code);
  const doors = entrances(t, runGen(world, zone).zone);
  const all = runBuildings(world, zone, doors);
  // one building of each of the first `count` distinct room types
  const pick: number[] = [], types = new Set<number>();
  for (let i = 0; i < all.length && pick.length < count; i++) if (all[i]!.type !== 0xffff && !types.has(all[i]!.type)) { types.add(all[i]!.type); pick.push(i); }
  const total = { views: 0, exact: 0, windows: 0, without: 0, turned: 0, withObjects: 0 };
  let seed = 7;
  const rnd = (n: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0, Math.floor((seed / 2 ** 32) * n));
  for (const i of pick) {
    const e = doors[i]!, b = all[i]!;
    const layers = renderLayers(world, zone, e, layerRequests(t, b));
    const bank0 = parseVgm(new Uint8Array(readFileSync(resolve(DATA, `Wall${String(b.wall).padStart(2, '0')}.VGM`))))[0]! as Sprite[];
    const poses: Array<[number, number, number, number]> = [];
    for (let k = 0; k < nPoses * 20 && poses.length < nPoses; k++) {
      const x = rnd(b.w), y = rnd(b.h), z = rnd(b.layers), f = rnd(4);
      if (![1, 2, 5].includes(rawCell(b, x, y, z) & 0x3f)) poses.push([x, y, z, f]);
    }
    const out = resolve('build/cache/liberation/objects-views.bin');
    runGen(world, zone, poses.map((p) => p.join(',')).join(';'), out, {
      LIB_BUILD: `${e.x},${e.y},${e.under ? 1 : 0}`, LIB_BUILDOUT: resolve('build/cache/liberation/objects-build.bin'), LIB_OBJ: '1',
    });
    const o = new Uint8Array(readFileSync(out)), rec = 75 + 6 * PLANE_BYTES;
    let exact = 0;
    poses.forEach(([x, y, z, f], k) => {
      const win = o.subarray(k * rec, k * rec + 75), view = o.subarray(k * rec + 75, (k + 1) * rec);
      const same = (v: Uint8Array) => v.every((c, n) => c === view[n]);
      total.views++;
      if (fillInterior(t, flags, b, x, y, z, f).every((c, n) => c === win[n])) total.windows++;
      if (same(composeInterior(t, bank0, win, viewLayers(layers, flags, b, x, y, z, f)))) { total.exact++; exact++; }
      else {
        const v = composeInterior(t, bank0, win, viewLayers(layers, flags, b, x, y, z, f));
        console.log(`    differs at pose ${x},${y},${z},${f}: ${v.reduce((q, c, n) => q + +(c !== view[n]), 0)} bytes; window types ${[...new Set(win)].map((c) => c.toString(16)).join(' ')}`);
      }
      const bare = same(composeInterior(t, bank0, win));
      if (bare) total.without++; else total.withObjects++;
      if (same(composeInterior(t, bank0, win, viewLayers(layers, flags, b, x, y, z, (f + 1) & 3)))) total.turned++;
    });
    console.log(`  building at ${e.x},${e.y} (type ${b.type}, room ${b.room}, wall ${b.wall}): ${exact}/${poses.length} exact, ${layers.size} layers`);
  }
  return total;
}

if (process.argv[1]?.endsWith('verify-objects.ts')) {
  const [world = 0, zone = 8, count = 3, poses = 200] = process.argv.slice(2).map(Number);
  console.log(verifyObjects(world, zone, count, poses));
}
