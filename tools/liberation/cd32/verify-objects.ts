/**
 * Liberation (CD32): the walker's interior views with objects against the
 * game's composer running its own 3D libraries. Null controls: the same views
 * without the object layers, and with the layers of the next facing.
 * With `files`, the layers are read from the exported files instead, on
 * buildings spread over all zones: that tests that a key decides a picture.
 *
 *   npx tsx tools/liberation/cd32/verify-objects.ts [world] [zone] [buildings] [poses]
 *   npx tsx tools/liberation/cd32/verify-objects.ts files [buildings] [poses] [seed]
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { splitCaptive, readEngineTables, readInteriorFlags } from './engine-tables.ts';
import { entrances, runBuildings, renderLayers, layerRequests, type Building, type Entrance } from './buildings.ts';
import { assetRoot } from '../../shared/asset-paths.ts';
import { decodeLayers, layerFileName } from './objects.ts';
import { streetLayers, streetSlots } from './street.ts';
import { readBackdrop } from './engine-tables.ts';
import { composeView, fillWindow } from './view-model.ts';
import { readLayers, streetFileName, worldBuildings } from './export-objects.ts';
import { composeInterior, fillInterior, viewLayers, rawCell } from './interior.ts';
import { parseVgm, PLANE_BYTES, type Sprite } from './view-model.ts';
import { runGen } from './verify-view.ts';

const DATA = resolve('data/liberation/cd32/data');

const REC = 75 + 6 * PLANE_BYTES;
type Pose = [number, number, number, number];

function randomPoses(b: Building, count: number, rnd: (n: number) => number): Pose[] {
  const out: Pose[] = [];
  for (let k = 0; k < count * 20 && out.length < count; k++) {
    const x = rnd(b.w), y = rnd(b.h), z = rnd(b.layers), f = rnd(4);
    if (![1, 2, 5].includes(rawCell(b, x, y, z) & 0x3f)) out.push([x, y, z, f]);
  }
  return out;
}

/** The game's own window + view, with its libraries running, at each pose. */
function gameViews(world: number, zone: number, e: Entrance, poses: Pose[]): Uint8Array {
  const out = resolve('build/cache/liberation/objects-views.bin');
  runGen(world, zone, poses.map((p) => p.join(',')).join(';'), out, {
    LIB_BUILD: `${e.x},${e.y},${e.under ? 1 : 0}`, LIB_BUILDOUT: resolve('build/cache/liberation/objects-build.bin'), LIB_OBJ: '1',
  });
  return new Uint8Array(readFileSync(out));
}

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
    const poses = randomPoses(b, nPoses, rnd);
    const o = gameViews(world, zone, e, poses);
    let exact = 0;
    poses.forEach(([x, y, z, f], k) => {
      const win = o.subarray(k * REC, k * REC + 75), view = o.subarray(k * REC + 75, (k + 1) * REC);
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

/** Exported files against the game, on buildings drawn from all zones of world 0. */
export function verifyFiles(count: number, nPoses: number, seedIn = 1) {
  const img = splitCaptive(new Uint8Array(readFileSync(resolve(DATA, 'captiveII'))));
  const t = readEngineTables(img.code), flags = readInteriorFlags(img.code);
  const out = resolve(assetRoot('liberation', 'cd32'), 'walker');
  // the last building of each exported pair first: the one least like the building that filled the file
  const pool = [...worldBuildings()].filter(([set]) => existsSync(resolve(out, layerFileName(0, set))));
  let seed = seedIn >>> 0;
  const rnd = (n: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0, Math.floor((seed / 2 ** 32) * n));
  const total = { buildings: 0, views: 0, exact: 0, without: 0 };
  for (let i = 0; i < count && pool.length; i++) {
    const [set, list] = pool.splice(rnd(pool.length), 1)[0]!;
    const { zone, e, b } = list[list.length - 1 - (i % 2 ? rnd(list.length) : 0)]!;
    const layers = decodeLayers(readLayers(resolve(out, layerFileName(0, set))));
    const bank0 = parseVgm(new Uint8Array(readFileSync(resolve(DATA, `Wall${String(b.wall).padStart(2, '0')}.VGM`))))[0]! as Sprite[];
    const poses = randomPoses(b, nPoses, rnd);
    const o = gameViews(0, zone, e, poses);
    let exact = 0, worst = 0;
    poses.forEach(([x, y, z, f], k) => {
      const win = o.subarray(k * REC, k * REC + 75), view = o.subarray(k * REC + 75, (k + 1) * REC);
      const same = (v: Uint8Array) => v.every((c, n) => c === view[n]);
      total.views++;
      const ts = composeInterior(t, bank0, win, viewLayers(layers, flags, b, x, y, z, f));
      if (same(ts)) exact++;
      else worst = Math.max(worst, ts.reduce((q, c, n) => q + +(c !== view[n]), 0));
      if (same(composeInterior(t, bank0, win))) total.without++;
    });
    total.buildings++;
    total.exact += exact;
    console.log(`  zone ${zone} building at ${e.x},${e.y} (pair ${set}, 1 of ${list.length}, wall ${b.wall}): ${exact}/${poses.length} exact${worst ? `, worst ${worst} of ${6 * PLANE_BYTES} bytes` : ''}`);
  }
  return total;
}

/**
 * The exported street layers of a zone against the game's views, at poses on
 * and above the street. Null controls: no layers; the layers of the next facing.
 */
export function verifyStreet(zoneN: number, nPoses: number, seedIn = 1) {
  const img = splitCaptive(new Uint8Array(readFileSync(resolve(DATA, 'captiveII'))));
  const t = readEngineTables(img.code), backdrop = readBackdrop(img);
  const first = runGen(0, zoneN), zone = first.zone;
  const bank0 = parseVgm(new Uint8Array(readFileSync(resolve(DATA, `Wall${String(first.wall).padStart(2, '0')}.VGM`))))[0]! as Sprite[];
  const layers = decodeLayers(readLayers(resolve(assetRoot('liberation', 'cd32'), 'walker', streetFileName(zoneN))));
  let seed = seedIn >>> 0;
  const rnd = (n: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0, Math.floor((seed / 2 ** 32) * n));
  const poses: Pose[] = [];
  while (poses.length < nPoses) {
    const p: Pose = [rnd(64), rnd(64), rnd(10) < 7 ? 1 : rnd(6), rnd(4)];
    // squares the party can be on: not inside a wall
    if (![1, 2].includes(zone.planes[p[1] * 64 + p[0]]! & 0x3f)) poses.push(p);
  }
  const out = resolve('build/cache/liberation/street-views.bin');
  runGen(0, zoneN, poses.map((p) => p.join(',')).join(';'), out, { LIB_OBJ: '1' });
  const o = new Uint8Array(readFileSync(out));
  const total = { views: nPoses, windows: 0, exact: 0, without: 0, turned: 0 };
  const bad: string[] = [];
  poses.forEach(([x, y, z, f], k) => {
    const win = o.subarray(k * REC, k * REC + 75), view = o.subarray(k * REC + 75, (k + 1) * REC);
    const diff = (v: Uint8Array) => v.reduce((q, c, n) => q + +(c !== view[n]), 0);
    if (fillWindow(t, zone, x, y, z, f).every((c, n) => c === win[n])) total.windows++;
    const d = diff(composeView(t, bank0, win, 0, backdrop, streetLayers(t, zone, win, x, y, z, f, layers)));
    if (!d) total.exact++;
    else if (bad.length < 10) bad.push(`${x},${y},${z},${f}: ${d} bytes; ${streetSlots(t, zone, win, x, y, z, f).map((s) => `${s.idx}:${s.value.toString(16)}`).join(' ')}`);
    if (!diff(composeView(t, bank0, win, 0, backdrop))) total.without++;
    if (!diff(composeView(t, bank0, win, 0, backdrop, streetLayers(t, zone, win, x, y, z, (f + 1) & 3, layers)))) total.turned++;
  });
  for (const b of bad) console.log('  ' + b);
  return total;
}

if (process.argv[1]?.endsWith('verify-objects.ts')) {
  if (process.argv[2] === 'street') {
    const [zone = 8, poses = 400, seed = 1] = process.argv.slice(3).map(Number);
    console.log(verifyStreet(zone, poses, seed));
  } else if (process.argv[2] === 'files') {
    const [count = 6, poses = 100, seed = 1] = process.argv.slice(3).map(Number);
    console.log(verifyFiles(count, poses, seed));
  } else {
    const [world = 0, zone = 8, count = 3, poses = 200] = process.argv.slice(2).map(Number);
    console.log(verifyObjects(world, zone, count, poses));
  }
}
