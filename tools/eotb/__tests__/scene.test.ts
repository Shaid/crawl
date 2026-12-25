/** The object pass of the view equals the original's draw calls on synthetic views (rules_oracle/scene.py). */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game } from '../rules.ts';
import { assignDecoration } from '../level.ts';
import { drawObjects, setupView, type DrawOp } from '../scene.ts';
import { readDataSegment } from '../remake/exe.ts';

const root = resolve(__dirname, '../../..');
const exe = resolve(root, 'data/eotb/dosvga/EOB.EXE');
const have = existsSync(exe);
const ds0 = have ? readDataSegment(new Uint8Array(readFileSync(exe))) : new Uint8Array(0);
interface Vector { block: number; dir: number; pokes: [number, string][]; script: string; calls: [string, number[]][] }
const vectors = (): Vector[] => JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../rules_oracle/vectors/scene.json.gz'))).toString());

let spoil: ((d: Uint8Array) => void) | undefined;
/** `buffer` is the far pointer the shrinking routine writes to */
const key = (o: DrawOp, buffer: number) => {
  if (o.op === 'clip') return `clip 5,${o.x},${o.y},${o.w},${o.h}`;
  const p = o.scale ? buffer : o.ptr;
  return `${o.scale ?? 0} ${o.grey ? (o.mirror ? 'greymirror' : 'grey') : o.mirror ? 'mirror' : 'draw'} 2,${p & 0xffff},${p >>> 16},${o.x},${o.y},5`;
};
function theirs(calls: [string, number[]][]): string[] {
  const out: string[] = [];
  let scale = 0;
  for (const [n, a] of calls) {
    if (n === 'scale') { scale++; continue; }
    const args = a.map((v, i) => (n === 'clip' ? (i ? (v << 16) >> 16 : v) : i === 3 || i === 4 ? (v << 16) >> 16 : v)).join();
    out.push(n === 'clip' ? `${n} ${args}` : `${scale} ${n} ${args}`);
    if (n !== 'clip') scale = 0;
  }
  return out;
}
/** a clip equal to the one in force changes nothing: the original sometimes re-applies it, by the value of an unset stack byte */
const inForce = (calls: string[]) => {
  let clip = '';
  return calls.filter(c => (c.startsWith('clip') ? c !== clip && !!(clip = c) : true));
};
function check(v: Vector): string {
  const d = ds0.slice();
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  const script = Buffer.from(v.script, 'hex');
  const g = new Game({ call: () => 0 }, d);
  setupView(g, v.block, v.dir);
  spoil?.(d);
  const buffer = g.u32(0xdcfc);
  const header = (p: number, scale = 0) => { const q = (scale ? buffer : p) & 0xffff; return { h: (script[q + 1]! << 24) >> 24, w: (script[q + 2]! << 24) >> 24 }; };
  const got = inForce(drawObjects(g, header).map(o => key(o, buffer)));
  const want = inForce(theirs(v.calls));
  const i = want.findIndex((w, k) => w !== got[k]);
  if (i >= 0) return `call ${i}: ${got[i]} != ${want[i]}`;
  return got.length === want.length ? '' : `${got.length} calls != ${want.length}`;
}
const failures = () => vectors().map((v, i) => [i, check(v)] as const).filter(f => f[1]);

describe.skipIf(!have)('EOB1 decorations, doors, floor items and monsters equal the original draw calls', () => {
  it('synthetic views on all 12 levels', () => {
    expect(vectors().length).toBeGreaterThan(60);
    expect(failures().slice(0, 5)).toEqual([]);
  });
  const cases: [string, (d: Uint8Array) => void][] = [
    ['another cell order', d => d.set(d.slice(0x7278, 0x728a).reverse(), 0x7278)],
    ['no column clipping from the walls ahead', d => d.fill(0, 0x1879, 0x1879 + 70)],
    ['decoration mirroring ignored', d => d.set(d.slice(0x70a8, 0x70a8 + 36).map(v => Math.abs((v << 24) >> 24)), 0x70a8)],
    ['item scatter ignored', d => d.fill(0, 0x6fae, 0x6fbe)],
    ['every door shut at rest', d => d.fill(40, 0x714e, 0x716e)],
    ['monsters never mirrored', d => { for (const t of [0x6fc1, 0x6fe1]) d.set(d.slice(t, t + 32).map(v => Math.abs((v << 24) >> 24)), t); }],
    ['things in flight all in one quarter', d => d.fill(0, 0x7246, 0x725a)],
    ['things in flight never turned', d => d.fill(0, 0x7262, 0x7272)],
    ['monsters never shrunk', d => d.fill(0, 0x6fbe, 0x6fc1)],
  ];
  for (const [name, f] of cases) {
    it(`null control: ${name}`, () => {
      spoil = f;
      try { expect(failures().length).toBeGreaterThan(0); } finally { spoil = undefined; }
    });
  }
});

describe('EOB1 wall decoration records (65e5:01c8) equal the original', () => {
  interface D { wall: number; dec: number; used: number; dat: string; shapes: number; records: string; after: number; wallShape: number }
  const list = (): D[] => JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../rules_oracle/vectors/decor.json.gz'))).toString());
  const run = (v: D, dat = new Uint8Array(Buffer.from(v.dat, 'hex'))) => {
    const g = new Game({ call: () => 0 }, new Uint8Array(0x10000));
    g.w16(0xf538, v.used);
    const shapes = assignDecoration(g, v.wall, v.dec, dat);
    return { shapes: new Set(shapes).size, after: g.u16(0xf538), wallShape: g.u8(0x18bf + v.wall), records: Buffer.from(g.d.slice(0xe06a + 52 * v.used, 0xe06a + 52 * (v.used + 8))).toString('hex') };
  };
  const want = (v: D) => ({ shapes: v.shapes, after: v.after, wallShape: v.wallShape, records: v.records });
  it('made-up decoration files', () => {
    for (const v of list()) expect(run(v)).toEqual(want(v));
  });
  it('null control: chains ignored', () => {
    const cut = (v: D) => { const d = new Uint8Array(Buffer.from(v.dat, 'hex')); for (let i = 0; i < 8; i++) d[2 + 52 * i + 10] = 0; return d; };
    expect(list().some(v => JSON.stringify(run(v, cut(v))) !== JSON.stringify(want(v)))).toBe(true);
  });
});
