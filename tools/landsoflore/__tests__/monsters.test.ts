/** Monsters against the program (`rules_oracle/monsters.py`): made-up kinds, monsters, blocks, shapes and tables only. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules } from '../rules';
import {
  defineKind, drawMonster, moveMonster, placeMonster, room, setShapes, setState, variantTables,
  type MonsterDraw, type MonsterHost, type MonsterView,
} from '../monsters';
import { BLOCKS } from '../view-draw';

type Call = { script?: number[]; sound?: number[]; ptr?: number; made?: string } & Record<string, unknown>;
interface Case {
  u: string; a: number[]; i: [string, number, string][]; w: [string, number, string][]; c: Call[]; r: number;
  args?: number[]; widths?: number[]; slot?: number; anim?: number; parts?: [number, number, number][];
  strip?: string[]; records?: string[]; tables?: string[]; far?: Record<string, string>; m?: number; state?: number;
  x?: number; y?: number; shapes?: Record<string, [number, number, number]>; blood?: number;
}
const all = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../rules_oracle/vectors/monsters.json.gz'))).toString()) as Case[];
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const s16 = (v: number) => (v << 16) >> 16;
const FAR: Record<number, [string, number]> = { 0x24dc: ['scale', 0], 0x1afa: ['turn', 0] };
/** the segments where a difference shows: what the program wrote */
const DS_PARTS: [number, number][] = [[BLOCKS, BLOCKS + 0x2800], [0x3ff8, 0x4002], [0x4d5e, 0x4d62], [0x7672, 0x7c72], [0x3e0c, 0x3e10]];

function run(c: Case, twist = 0) {
  const g = new LolRules({ call: () => 0 });
  for (const [seg, ofs, h] of c.i) (seg === 'ds' ? g.ds : g.fs).set(hex(h), ofs);
  const want = { ds: g.ds.slice(), fs: g.fs.slice() };
  for (const [seg, ofs, h] of c.w) if (seg !== 'buf') want[seg as 'ds' | 'fs'].set(hex(h), ofs);
  const calls: Call[] = [];
  const host: MonsterHost = {
    kind: () => undefined, itemScript: () => {}, taken: () => {},
    blockScript: (b, f, i) => { calls.push({ script: [b, f, i] }); },
    sound: (id, b) => { calls.push({ sound: [id, b] }); },
  };
  const tables = Object.fromEntries(Object.entries(c.far ?? {}).map(([k, v]) => [k, hex(v)]));
  const far = (seg: number, ofs: number) => tables[FAR[seg]![0]]![ofs - FAR[seg]![1]] ?? 0;
  const view: MonsterView = {
    g, far, width: p => c.shapes![p]?.[0] ?? 0, height: p => (c.shapes![p]?.[1] ?? 0) + twist, colours: p => c.shapes![p]?.[2] ?? 0, leftover: false,
  };
  const a = c.a;
  let r: number | null = null;
  switch (c.u) {
    case 'define': defineKind(g, c.args!, c.widths!.map(w => w + twist * 500)); break;
    case 'shapes': setShapes(g, c.slot! , c.anim! ^ twist, stored(c)); break;
    case 'room': r = room(g, a[0]!, a[1]!, s16(a[2]! + twist * 40), a[3]!, a[4]!); break;
    case 'state': setState(g, a[0]!, c.state! ^ twist, far, host); break;
    case 'move': moveMonster(g, a[0]!, c.x! + twist, c.y!, host); break;
    case 'place': r = placeMonster(g, c.args!.map((v, i) => (i === 3 ? v ^ twist : v)), far, host); break;
    case 'draw': drawMonster(view, c.m!, (d: MonsterDraw) => {
      const { made, ...rest } = d;
      calls.push({ ...rest, ...(made ? { made: Buffer.from(made).toString('hex') } : {}) });
    }); break;
  }
  return { g, want, calls, r };
}
/** what the loader stored: the frames as the program left them, the variant pointers it was given */
function stored(c: Case) {
  const written = new Uint8Array(0x10000), ds = new Uint8Array(0x10000);
  for (const [seg, ofs, h] of c.w) if (seg === 'fs') written.set(hex(h), ofs); else if (seg === 'ds') ds.set(hex(h), ofs);
  const dword = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
  const list = (at: number) => Array.from({ length: 16 }, (_, i) => dword(written, c.slot! * 64 + at + 4 * i));
  return { frames: list(0x4ca), variants: list(0x40a), parts: c.parts! };
}

/** a draw as compared: the port's places are signed, the program's words are not */
const shape = (x: Call) => (x.ptr === undefined ? x : { ...x, x: s16(x.x as number), y: s16(x.y as number) });
const text = (l: Call[]) => JSON.stringify(l.map(x => Object.entries(shape(x)).sort()));
function same(c: Case, t: ReturnType<typeof run>): boolean {
  if (t.r !== null && t.r !== c.r) return false;
  for (const [from, to] of DS_PARTS) if (!Buffer.from(t.g.ds.subarray(from, to)).equals(Buffer.from(t.want.ds.subarray(from, to)))) return false;
  return Buffer.from(t.g.fs).equals(Buffer.from(t.want.fs)) && text(t.calls) === text(c.c);
}

describe('monsters', () => {
  it.each(['define', 'shapes', 'room', 'state', 'move', 'place', 'draw'])('%s equals the program', name => {
    const cases = all.filter(c => c.u === name);
    expect(cases.length).toBeGreaterThan(30);
    const bad = cases.filter(c => !same(c, run(c)));
    expect(bad.length).toBe(0);
  });

  it.each(['define', 'shapes', 'room', 'state', 'move', 'place', 'draw'])('null control: a changed %s differs', name => {
    const cases = all.filter(c => c.u === name);
    const bad = cases.filter(c => !same(c, run(c, 1)));
    expect(bad.length).toBeGreaterThan(cases.length / 8);
  });

  it('the colour variants equal the program', () => {
    const cases = all.filter(c => c.u === 'variants');
    expect(cases.length).toBeGreaterThan(30);
    let changed = 0, nulls = 0;
    for (const c of cases) {
      const strip = c.strip!.map(hex), at = (x: number, y: number) => strip[y]?.[x] ?? 0;
      c.records!.forEach((h, i) => {
        const got = variantTables(at, hex(h));
        expect(Buffer.from(got).toString('hex')).toBe(c.tables![i]);
        const colours = hex(h).subarray(1);
        if (colours.some((v, n) => got[n] !== v)) changed++;
        if (Buffer.from(variantTables((x, y) => at(x + (x ? 1 : 0), y), hex(h))).toString('hex') !== c.tables![i]) nulls++;
      });
    }
    expect(changed).toBeGreaterThan(100);
    expect(nulls).toBeGreaterThan(100);
  });
});
