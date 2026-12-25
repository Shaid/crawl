/**
 * Oracle check: building interiors. For sampled buildings the TS indoor window,
 * composed view and movement (interior.ts) are compared with captiveII's own
 * indoor code run in the musashi harness on the interior BuildingGen wrote.
 *
 *   npx tsx tools/liberation/cd32/verify-interior.ts [buildingsPerZone]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { splitCaptive, readEngineTables, readInteriorFlags } from './engine-tables.ts';
import { parseVgm, PLANE_BYTES, type EngineTables, type Sprite } from './view-model.ts';
import { runGen } from './verify-view.ts';
import { entrances, runBuildings, type Building, type Entrance } from './buildings.ts';
import { fillInterior, composeInterior, interiorMove, interiorFall } from './interior.ts';
import { MOVE_KEYS, newParty, type MoveOp, type PartyState } from './move.ts';

const DATA = resolve('data/liberation/cd32/data');
const CACHE = resolve('build/cache/liberation');

export interface Result { views: number; viewOk: number; winOk: number; commands: number; diffs: number; results: Record<string, number>; bad: string[] }

export function compareBuilding(t: EngineTables, flags: number[], world: number, zoneN: number, e: Entrance, b: Building, poses: number, seedIn: number, out: Result): void {
  let seed = seedIn >>> 0;
  const rnd = (n: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0, Math.floor((seed / 2 ** 32) * n));
  const stable: PartyState[] = [newParty(b.start.x, b.start.y, b.start.z, b.start.facing)];
  for (let i = 0; i < 4000 && stable.length < poses; i++) {
    const s = newParty(rnd(b.w), rnd(b.h), rnd(b.layers), rnd(4));
    if (!interiorFall(flags, b, s)) stable.push(s);
  }
  const ops = Object.keys(MOVE_KEYS) as MoveOp[];
  const cases = stable.flatMap((s) => ops.map((op) => ({ s, op })));
  const vout = resolve(CACHE, 'iviews.bin'), mout = resolve(CACHE, 'imoves.bin');
  runGen(world, zoneN, stable.map((p) => `${p.x},${p.y},${p.z},${p.facing}`).join(';'), vout, {
    LIB_BUILD: `${e.x},${e.y},${e.under ? 1 : 0}`, LIB_BUILDOUT: resolve(CACHE, 'ibuild.bin'),
    LIB_MOVES: cases.map(({ s, op }) => `${s.x},${s.y},${s.z},${s.facing},${MOVE_KEYS[op]},0`).join(';'), LIB_MOVEOUT: mout,
  });
  const vgm = parseVgm(new Uint8Array(readFileSync(resolve(DATA, `Wall${String(b.wall).padStart(2, '0')}.VGM`))))[0]!;
  const ov = new Uint8Array(readFileSync(vout)), rec = 75 + PLANE_BYTES * 6;
  if (ov.length !== stable.length * rec) throw new Error('view record count');
  stable.forEach((p, k) => {
    const ow = ov.subarray(k * rec, k * rec + 75), of = ov.subarray(k * rec + 75, (k + 1) * rec);
    const w = fillInterior(t, flags, b, p.x, p.y, p.z, p.facing);
    const wEq = w.every((v, i) => v === ow[i]);
    const v = composeInterior(t, vgm as Sprite[], ow);
    let diff = 0;
    for (let i = 0; i < v.length; i++) if (v[i] !== of[i]) diff++;
    out.views++;
    if (wEq) out.winOk++;
    if (diff === 0) out.viewOk++;
    if ((!wEq || diff) && out.bad.length < 8) out.bad.push(`view ${world}/${zoneN} ${e.x},${e.y} @ ${p.x},${p.y},${p.z},f${p.facing}: ${diff} bytes${wEq ? '' : ', window differs'}`);
  });
  const mv = readFileSync(mout);
  cases.forEach(({ s, op }, k) => {
    const w = (i: number) => mv.readUInt16BE(k * 16 + 2 * i);
    const o = { x: w(0), y: w(1), z: w(2), facing: w(3), ret: mv.readInt16BE(k * 16 + 8), falls: w(5), flags: w(6) };
    if (o.falls === 0xffff) return;
    const m = interiorMove(flags, b, s, op);
    out.commands++;
    out.results[m.r] = (out.results[m.r] ?? 0) + 1;
    if (m.fell) out.results['fell'] = (out.results['fell'] ?? 0) + 1;
    if (m.s.z !== s.z) out.results['layerChange'] = (out.results['layerChange'] ?? 0) + 1;
    if (m.door !== undefined) out.results['door'] = (out.results['door'] ?? 0) + 1;
    // -3 = the exit; a turn or climb key returns no step code
    const step = op === 'fwd' || op === 'back' || op === 'left' || op === 'right';
    const ret = m.r === 'ok' ? 0 : m.r === 'blocked' ? -1 : m.r === 'refused' ? -2 : -3;
    const ok = o.x === m.s.x && o.y === m.s.y && (o.z & 15) === (m.s.z & 15) && o.facing === m.s.facing && o.falls === m.fell
      // off the edge of the building: the game never reaches its step routine (+0x2944C)
      && (!step || o.ret === ret || (o.ret === 0x7fff && ret === -1)) && (((o.flags >> 4) & 1) === 1) === (m.r === 'leave');
    if (!ok) {
      out.diffs++;
      if (out.bad.length < 16) out.bad.push(`move ${world}/${zoneN} ${e.x},${e.y} @ ${s.x},${s.y},${s.z},f${s.facing} ${op}: ts ${m.r} ${m.s.x},${m.s.y},${m.s.z} fell ${m.fell}; game ret ${o.ret} ${o.x},${o.y},${o.z} fell ${o.falls} flags ${o.flags.toString(16)}`);
    }
  });
}

export function compareInteriors(world: number, zoneN: number, count: number, poses: number): Result {
  const img = splitCaptive(new Uint8Array(readFileSync(resolve(DATA, 'captiveII'))));
  const t = readEngineTables(img.code), flags = readInteriorFlags(img.code);
  const zone = runGen(world, zoneN).zone;
  const all = entrances(t, zone);
  const pick = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / count)) === 0).slice(0, count);
  const built = runBuildings(world, zoneN, pick);
  // entrances the harness cannot finish carry no interior to compare
  const out: Result = { views: 0, viewOk: 0, winOk: 0, commands: 0, diffs: 0, results: {}, bad: [] };
  pick.forEach((e, i) => built[i]!.type !== 0xffff && compareBuilding(t, flags, world, zoneN, e, built[i]!, poses, 31 * zoneN + i + 1, out));
  return out;
}

function main() {
  const n = Number(process.argv[2] ?? 6);
  let commands = 0, diffs = 0, views = 0, viewOk = 0;
  for (const [w, z] of [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7], [0, 8], [1, 0], [37, 4]] as const) {
    const r = compareInteriors(w, z, n, 120);
    commands += r.commands; diffs += r.diffs; views += r.views; viewOk += r.viewOk;
    console.log(`world ${w} zone ${z}: window ${r.winOk}/${r.views}, view ${r.viewOk}/${r.views}, ${r.commands} commands ${r.diffs} diffs`, JSON.stringify(r.results));
    for (const b of r.bad) console.log('  ' + b);
  }
  console.log(`total: views ${viewOk}/${views} byte-exact, ${commands} commands, ${diffs} differences`);
}

if (process.argv[1]?.endsWith('verify-interior.ts')) main();
