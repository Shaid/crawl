/**
 * Oracle check: the TS movement rule (move.ts) against captiveII's own command
 * dispatcher and fall routine in the musashi harness (emu/gen.c move mode).
 * For each zone: every command at sampled stable poses, half of them near
 * stairs, ledges and building levels; both outcomes of the ledge die; and
 * repeated commands (the edge warning counter).
 *
 *   bash tools/liberation/cd32/emu/build.sh
 *   npx tsx tools/liberation/cd32/verify-move.ts [world zone posesPerZone]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { splitCaptive, readEngineTables } from './engine-tables.ts';
import { MOVE_KEYS, newParty, move, fallStep, cellInfo, type MoveOp, type PartyState } from './move.ts';
import { runGen } from './verify-view.ts';
import type { CityZone, EngineTables } from './view-model.ts';

const DATA = resolve('data/liberation/cd32/data');

export interface MoveCase { s: PartyState; ops: MoveOp[]; holds: boolean }

/** Deterministic sample of stable poses; "interesting" = a stair, ledge, drop or raised layer at or next to the pose. */
export function sampleCases(t: EngineTables, zone: CityZone, count: number, seedIn = 1): MoveCase[] {
  let seed = seedIn >>> 0;
  const rnd = (n: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0, Math.floor((seed / 2 ** 32) * n));
  const interesting = (s: PartyState) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = s.x + dx, y = s.y + dy;
      if (x >= 0 && y >= 0 && x < 64 && y < 64 && (cellInfo(t, zone, x, y, s.z).f & 0x398)) return true;
    }
    return false;
  };
  const stable = (s: PartyState, holds: boolean) => fallStep(t, zone, s, holds) === null;
  const ops = Object.keys(MOVE_KEYS) as MoveOp[];
  const out: MoveCase[] = [];
  while (out.length < count) {
    const s = newParty(rnd(64), rnd(64), rnd(8), rnd(4));
    const holds = rnd(4) !== 0;
    if (!stable(s, holds) || (out.length % 2 === 0 && !interesting(s))) continue;
    // one single command of each kind, plus one three-fold repeat for the edge counter
    for (const op of ops) out.push({ s, ops: [op], holds });
    const rep = ops[rnd(4)]!;
    out.push({ s, ops: [rep, rep, rep], holds });
  }
  return out;
}

export interface OracleRec { x: number; y: number; z: number; facing: number; ret: number; falls: number; flags: number; newZone: number }

export function runOracle(world: number, zone: number, cases: MoveCase[]): { zone: CityZone; recs: OracleRec[] } {
  const out = resolve('build/cache/liberation', 'moves.bin');
  const chunks = cases.flatMap((c) => c.ops.map((op, i) => `${i ? '+' : ''}${c.s.x},${c.s.y},${c.s.z},${c.s.facing},${MOVE_KEYS[op]},${c.holds ? 0xffff : 0}`));
  const recs: OracleRec[] = [];
  let z!: CityZone;
  // the list travels in the environment: keep each run below the size limit, never splitting a repeat chain
  for (let a = 0; a < chunks.length;) {
    let b = Math.min(a + 2000, chunks.length);
    while (b < chunks.length && chunks[b]!.startsWith('+')) b++;
    z = runGen(world, zone, undefined, undefined, { LIB_MOVES: chunks.slice(a, b).join(';'), LIB_MOVEOUT: out }).zone;
    const d = readFileSync(out);
    for (let i = 0; i < d.length; i += 16) {
      const w = (k: number) => d.readUInt16BE(i + 2 * k);
      recs.push({ x: w(0), y: w(1), z: w(2), facing: w(3), ret: d.readInt16BE(i + 8), falls: w(5), flags: w(6), newZone: w(7) });
    }
    a = b;
  }
  return { zone: z, recs };
}

/** Compare one zone; returns the number of commands checked and the differences. */
export function compareZone(t: EngineTables, world: number, zoneN: number, poses: number) {
  const zone = runGen(world, zoneN).zone;
  const cases = sampleCases(t, zone, poses * 9, 1000 * world + zoneN + 7);
  const { recs } = runOracle(world, zoneN, cases);
  let k = 0, checked = 0, skipped = 0;
  const bad: string[] = [];
  const results: Record<string, number> = {};
  for (const c of cases) {
    let s = c.s;
    for (const op of c.ops) {
      const o = recs[k++]!;
      if (o.falls === 0xffff) { skipped++; continue; } // unstable after the previous command of a chain
      const m = move(t, zone, s, op, c.holds);
      checked++;
      results[m.r] = (results[m.r] ?? 0) + 1;
      if (m.fell) results['fell'] = (results['fell'] ?? 0) + 1;
      if (m.s.z !== s.z) results['layerChange'] = (results['layerChange'] ?? 0) + 1;
      let ok: boolean;
      if (m.r === 'edge') ok = o.newZone !== 0xff; // the game leaves the zone
      else {
        const ret = m.r === 'ok' ? [0, 0x7fff] : m.r === 'blocked' ? [-1] : m.r === 'refused' ? [-2] : m.r === 'enter' ? [-3] : [0x7fff];
        const turnOrClimb = op === 'turnL' || op === 'turnR' || op === 'up' || op === 'down';
        ok = o.newZone === 0xff && o.x === m.s.x && o.y === m.s.y && (o.z & 15) === m.s.z && o.facing === m.s.facing && o.falls === m.fell
          && (turnOrClimb || ret.includes(o.ret) || (o.ret === -1 && m.s.z !== s.z)) && ((o.flags & 1) === 1) === (m.r === 'enter');
      }
      if (!ok && bad.length < 12) bad.push(`${s.x},${s.y},${s.z},f${s.facing} ${op} holds=${c.holds}: ts ${m.r} ${m.s.x},${m.s.y},${m.s.z},f${m.s.facing} fell ${m.fell}; game ret ${o.ret} ${o.x},${o.y},${o.z},f${o.facing} fell ${o.falls} flags ${o.flags.toString(16)} zone ${o.newZone} | cur v=${cellInfo(t, zone, s.x, s.y, s.z).v.toString(16)}`);
      if (!ok) results['DIFF'] = (results['DIFF'] ?? 0) + 1;
      if (m.r === 'edge' || (o.falls !== m.fell)) break;
      s = m.s;
    }
    // records of a chain cut short are consumed
    k = cases.slice(0, cases.indexOf(c) + 1).reduce((n, q) => n + q.ops.length, 0);
  }
  return { checked, skipped, bad, results };
}

function main() {
  const img = splitCaptive(new Uint8Array(readFileSync(resolve(DATA, 'captiveII'))));
  const t = readEngineTables(img.code);
  const [w, z, n] = [process.argv[2], process.argv[3], process.argv[4]];
  const zones: Array<[number, number]> = z !== undefined ? [[Number(w), Number(z)]] : [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7], [0, 8], [1, 0], [37, 4]];
  let total = 0, diffs = 0;
  for (const [world, zone] of zones) {
    const r = compareZone(t, world, zone, Number(n ?? 400));
    total += r.checked; diffs += r.results['DIFF'] ?? 0;
    console.log(`world ${world} zone ${zone}: ${r.checked} commands, ${r.skipped} skipped`, JSON.stringify(r.results));
    for (const b of r.bad) console.log('  ' + b);
  }
  console.log(`total ${total} commands, ${diffs} differences`);
}

if (process.argv[1]?.endsWith('verify-move.ts')) main();
