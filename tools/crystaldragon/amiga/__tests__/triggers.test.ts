/**
 * Triggers against per-level hashes of the game's own routines (../emu/trigger_oracle.py). The
 * records and where the party stands are enumerated from the user's files.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { dataDir, readLevel } from '../load.ts';
import { regions, GRID_BASE, LISTS } from '../scene.ts';
import { busy, newTriggerState, tick, useRecord, type TriggerState } from '../triggers.ts';

type Row = [level: number, records: number, steps: number, sha256: string];
type How = 'plate' | 'press' | 'key';
type Kind = 'button' | 'key' | 'plate' | 'slot';
type Spot = [area: number, x: number, y: number];
const TICKS = 48;
const HOW: Record<Kind, How> = { plate: 'plate', button: 'press', key: 'key', slot: 'key' };
const WALL_KIND: Record<number, Kind> = { 0: 'key', 1: 'button', 2: 'slot', 3: 'button', 4: 'button', 5: 'button', 6: 'button' };
const be16 = (d: Uint8Array, o: number) => (d[o]! << 8) | d[o + 1]!;
const s16 = (v: number) => (v << 16) >> 16;

/** every record a cell names, with the first such cell, in the oracle's order */
function sources(lv: Uint8Array): Array<{ kind: Kind; rec: number; cell: Spot }> {
  const seen = new Map<string, { kind: Kind; rec: number; cell: Spot }>();
  const add = (kind: Kind, rec: number, cell: Spot) => {
    if (!seen.has(`${kind} ${rec}`)) seen.set(`${kind} ${rec}`, { kind, rec, cell });
  };
  for (const r of regions(lv)) for (let cy = 0; cy < r.h; cy++) for (let cx = 0; cx < r.w; cx++) {
    let at = GRID_BASE + r.off + 8 * (cx + r.w * cy);
    const first = be16(lv, at);
    if (first === 5) continue;
    if ((first & 7) === 5) at = GRID_BASE + s16(be16(lv, at + 2));
    const t = be16(lv, at) & 7, b2 = lv[at + 2]!, b3 = lv[at + 3]!;
    const cell: Spot = [r.id, r.x0 + cx, r.y0 + cy];
    if ((t === 0 || t === 2) && b2 && !(b2 & 3)) add('plate', LISTS.floorDecor + 8 * ((b2 & 0xfc) - 4), cell);
    if (t === 6) {
      if (b3 & 15) add('button', LISTS.cellDoorDecor + 32 * ((b3 & 15) - 1), cell);
      if (b3 >> 4) add('key', LISTS.cellLocks + 32 * ((b3 >> 4) - 1), cell);
    }
    const refs: number[] = [];
    if (t === 1) for (let f = 0; f < 4; f++) {
      const n = 12 * f, p = at + 2 + (n >> 3);
      if (n & 7) refs.push(((lv[p]! << 2) | (lv[p + 1]! >> 6)) & 0x3f, lv[p + 1]! & 0x3f);
      else refs.push(lv[p]! >> 2, ((lv[p]! & 3) << 4) | (lv[p + 1]! >> 4));
    } else if (t === 3) refs.push(b2 & 0x3f);
    for (const n of refs) {
      if (!n) continue;
      const rec = LISTS.wallDecor + 32 * (n - 1), kind = WALL_KIND[lv[rec]!];
      if (kind) add(kind, rec, cell);
    }
  }
  return [...seen.values()].sort((a, b) => (a.kind === b.kind ? a.rec - b.rec : a.kind < b.kind ? -1 : 1));
}

const digest = (st: TriggerState) => {
  const h = createHash('sha256').update(st.level.subarray(0x360, 0xb140));
  const n = st.touched.length * 2;
  const b = Buffer.alloc(2 + Math.min(n, 64));
  b.writeUInt16BE(n, 0);
  for (let i = 0; i < Math.min(st.touched.length, 32); i++) b.writeUInt16BE(st.touched[i]!, 2 + 2 * i);
  return h.update(b).digest('hex').slice(0, 16);
};

/** each record of a level used three times, with the ticks in between */
function replay(level: number, skipTick = false): Row {
  const lv = readLevel(level);
  let steps = 0;
  const h = createHash('sha256');
  const all = sources(lv);
  all.forEach(({ kind, rec, cell }, number) => {
    const spots: Spot[] = [cell];
    const e = rec + 5;
    if (lv[e + 1] && lv[e + 1]! - 1 < 7) spots.push([lv[e + 2]!, s16(be16(lv, e + 3)), s16(be16(lv, e + 5))]);
    const [area, x, y] = spots[number % spots.length]!;
    const st = newTriggerState(lv.slice(), { area, x, y });
    const record = (op: string) => { h.update(`${op} ${digest(st)}\n`); steps++; };
    for (let press = 0; press < 3; press++) {
      useRecord(st, HOW[kind], rec);
      record('fire');
      for (let i = 0; i < TICKS && busy(st); i++) {
        if (!skipTick) tick(st);
        record('tick');
      }
    }
  });
  return [level, all.length, steps, h.digest('hex')];
}

describe.skipIf(!existsSync(resolve(dataDir(), 'Crystal_Dragon')))('crystal dragon triggers', () => {
  const rows = () => JSON.parse(readFileSync(resolve(__dirname, '../vectors/triggers.json'), 'utf8')) as Row[];
  it("leaves the level as the game's routines do after every press and tick", () => {
    const want = rows();
    expect(want.length).toBe(23);
    for (const row of want) expect(replay(row[0]), `level ${row[0]}`).toEqual(row);
    expect(want.reduce((n, r) => n + r[1], 0)).toBeGreaterThan(200);
  }, 60_000);
  it('differs when the tick is left out (null control)', () => {
    expect(rows().filter((r) => replay(r[0], true)[3] !== r[3]).length).toBeGreaterThan(15);
  }, 60_000);
});
