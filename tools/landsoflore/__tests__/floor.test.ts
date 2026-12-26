/** Things on the floor against the program (`rules_oracle/floor.py`): made-up blocks, items, shapes and tables only. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules } from '../rules';
import { HAND } from '../inventory';
import { makeItem } from '../party';
import {
  drawInsert, drawItems, drawRemove, drop, insert, nthDrawn, pickAt, pickDraws, pickUp, placeInLevel, placeLevel,
  prepend, putDown, remove, storeLevel, unlink, type FloorHost, type FloorView, type ItemDraw,
} from '../floor';
import { BLOCKS } from '../view-draw';

type Call = Partial<ItemDraw> & { script?: number[]; hand?: number; monster?: number; span?: number };
interface Case {
  u: string; a: number[]; i: [string, number, string][]; w: [string, number, string][]; c: Call[]; r: number;
  party: number; front: number; dir: number; kinds: Record<string, string>; shapes: Record<string, number>;
  far: Record<string, string>; slot?: number; args?: number[]; mouse?: [number, number]; pixels?: [number, number, number][]; quarter?: number;
}
const all = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../rules_oracle/vectors/floor.json.gz'))).toString()) as Case[];
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const s16 = (v: number) => (v << 16) >> 16;
const FAR: Record<number, string> = { 0x27b1: 'picture', 0x27dd: 'quarter' };
const FAR_AT: Record<string, number> = { picture: 0x4c, quarter: 0 };

function run(c: Case, twist = 0) {
  const g = new LolRules({ call: () => 0 });
  for (const [seg, ofs, h] of c.i) (seg === 'ds' ? g.ds : g.fs).set(hex(h), ofs);
  const want = { ds: g.ds.slice(), fs: g.fs.slice() };
  for (const [seg, ofs, h] of c.w) want[seg as 'ds' | 'fs'].set(hex(h), ofs);
  const calls: Call[] = [];
  const host: FloorHost = {
    kind: k => (c.kinds[k] ? hex(c.kinds[k]!) : undefined),
    itemScript: () => {}, taken: () => {},
    blockScript: (b, f, i) => { calls.push({ script: [b, f, i] }); },
  };
  const tables = Object.fromEntries(Object.entries(c.far).map(([k, v]) => [k, hex(v)]));
  const view: FloorView = {
    // segment 24dc holds the scale table and, over part of it, the looks of things in flight
    g, far: (seg, ofs) => (seg === 0x24dc ? (ofs >= 0x82 && ofs < 0x82 + 120 ? tables.record![ofs - 0x82] : tables.scale![ofs])
      : tables[FAR[seg]!]![ofs - FAR_AT[FAR[seg]!]!]) ?? 0,
    flyer: n => (0x80000000 + 0x1000 + 16 * (n + 1 + 24) + twist * 16) >>> 0,
    height: ptr => c.shapes[ptr] ?? 0, kind: host.kind,
    picture: (thrown, n) => (0x80000000 + 0x1000 + 16 * (n + (thrown ? 12 : 0)) + twist * 16) >>> 0,
    monster: id => { calls.push({ monster: id }); },
  };
  const a = c.a, block = (at: number) => (at - BLOCKS) / 10;
  let r: number | null = null;
  switch (c.u) {
    case 'insert': insert(g, block(a[0]! - 4), a[2]! + twist); break;
    case 'prepend': prepend(g, block(a[0]! - 4), a[2]! + twist); break;
    case 'remove': remove(g, block(a[0]! - 4), a[2]!); break;
    case 'drawInsert': drawInsert(g, a[0]!, a[1]!, block(a[2]!), !!a[4]); break;
    case 'drawRemove': drawRemove(g, block(a[0]!), a[2]!); break;
    case 'nth': r = nthDrawn(g, block(a[0]! - 6), a[2]! + twist); break;
    case 'drop': drop(g, a[0]!, a[1]!, a[2]!, a[3]!, !!a[4], host); break;
    case 'unlink': unlink(g, a[0]!, a[1]!, host); break;
    case 'place': case 'f16': {
      const p = c.args ?? a;
      placeInLevel(g, p[0]!, p[1]!, p[2]!, p[3]! + twist * 64, p[4]!, p[5]!, host);
      if (c.u === 'f16') r = 1;
      break;
    }
    case 'f17': {
      const p = c.args!;
      r = makeItem(g, p[0]!, p[1]!, p[2]!);
      placeInLevel(g, r, p[3]!, p[4]!, p[5]! + twist * 64, p[6]!, p[7]!, host);
      break;
    }
    case 'store': storeLevel(g); break;
    case 'replace': placeLevel(g); break;
    case 'items': drawItems(view, c.slot!, d => { calls.push(d); }); break;
    case 'pick': pickDraws(view, slot => { calls.push({ span: slot }); }, (_, d) => { calls.push(d); }); break;
    case 'pickUp': {
      const pixel = (x: number, y: number) => c.pixels!.find(p => p[0] === x && p[1] === y)?.[2] ?? 0;
      r = Number(pickUp(g, pickAt(g, pixel, ...c.mouse!), c.front, host));
      break;
    }
    case 'putDown': r = Number(putDown(view, c.quarter! ^ twist, c.front, host)); break;
  }
  return { g, want, calls, r };
}

/** the program's calls in the port's terms: the order of draws and monsters kept, the hand compared by its value */
function expected(c: Case): Call[] {
  return c.c.filter(x => x.hand === undefined).map(x => (x.ptr === undefined ? x : { ...x, x: s16(x.x!), y: s16(x.y!) }));
}
function same(c: Case, t: ReturnType<typeof run>): boolean {
  const hand = [...c.c].reverse().find(x => x.hand !== undefined)?.hand;
  if (hand !== undefined && t.g.u16(HAND) !== hand) return false;
  if (hand === undefined && c.u !== 'f17' && c.u !== 'f16' && (t.want.ds[HAND] !== t.g.ds[HAND])) return false;
  if (c.r !== undefined && t.r !== null && t.r !== c.r) return false;
  const ds = (b: Uint8Array) => Buffer.from(b.subarray(BLOCKS, BLOCKS + 0x2800));
  return ds(t.g.ds).equals(ds(t.want.ds)) && Buffer.from(t.g.fs).equals(Buffer.from(t.want.fs))
    && JSON.stringify(t.calls.map(x => Object.entries(x).sort())) === JSON.stringify(expected(c).map(x => Object.entries(x).sort()));
}

const groups = [...new Set(all.map(c => c.u))];
describe('things on the floor', () => {
  it.each(groups)('%s equals the program', name => {
    const cases = all.filter(c => c.u === name);
    expect(cases.length).toBeGreaterThan(40);
    const bad = cases.filter(c => !same(c, run(c)));
    expect(bad.length).toBe(0);
  });

  it('null control: things in flight seen from another side differ', () => {
    const cases = all.filter(c => c.u === 'items' || c.u === 'pick');
    const turned = (c: Case): Case => ({ ...c, i: [...c.i, ['ds', 0x4dcc + 11, '02'], ['ds', 0x4dcc + 28, '04']] });
    const bad = cases.filter(c => !same(c, run(turned(c))));
    console.log('turned flights differ in', bad.length, 'of', cases.length);
    expect(bad.length).toBeGreaterThan(8);
  });

  it.each(['insert', 'prepend', 'nth', 'place', 'f16', 'f17', 'items', 'pick', 'putDown'])('null control: a changed %s differs', name => {
    const cases = all.filter(c => c.u === name);
    const bad = cases.filter(c => !same(c, run(c, 1)));
    expect(bad.length).toBeGreaterThan(cases.length / 8);
  });
});
