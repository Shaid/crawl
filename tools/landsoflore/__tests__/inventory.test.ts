/** The hand and the inventory row against the program (`rules_oracle/items.py`), made-up items and kinds only. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules } from '../rules';
import { ITEMS } from '../party';
import { clickPlace, deleteHand, drawRow, HAND, itemProperty, makeInHand, ROW, rowPlace, SCROLL, scrollRow, setHand, type HandHost, type RowOp } from '../inventory';
import { makeItem } from '../party';

interface Case {
  items: Record<string, string>; props: Record<string, string>; row: number[]; hand: number; scroll: number; flags: number;
  k?: number; shift?: number; item?: number; args?: number[]; ax: number;
  after: { row: number[]; hand: number; scroll: number; items: [number, string][] }; calls: (string | number)[][];
}
const v = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../rules_oracle/vectors/items.json.gz'))).toString()) as Record<string, Case[]>;
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));

function setup(c: Case) {
  const g = new LolRules({ call: () => 0 }), calls: (string | number)[][] = [];
  for (let i = 0; i < 400; i++) g.fs[ITEMS + 16 * i + 15] = i ? 0x80 : 0;
  g.fs.fill(0, ITEMS, ITEMS + 16);
  for (const [i, r] of Object.entries(c.items)) g.fs.set(hex(r), ITEMS + 16 * Number(i));
  c.row.forEach((n, i) => g.w16(ROW + 2 * i, n));
  g.w16(HAND, c.hand); g.w16(SCROLL, c.scroll); g.w16(0x806a, c.flags);
  const host: HandHost = {
    kind: n => (c.props[n] ? hex(c.props[n]!) : undefined),
    itemScript: (m, i) => { calls.push(['script', m & 0xffff, i]); },
    taken: () => { calls.push(['message']); },
  };
  return { g, host, calls, before: g.fs.slice(ITEMS, ITEMS + 6400) };
}

function state({ g, before }: ReturnType<typeof setup>) {
  const items: [number, string][] = [];
  for (let i = 0; i < 400; i++) {
    const now = g.fs.subarray(ITEMS + 16 * i, ITEMS + 16 * i + 16);
    if (Buffer.compare(now, before.subarray(16 * i, 16 * i + 16))) items.push([i, Buffer.from(now).toString('hex')]);
  }
  return { row: c48(g), hand: g.u16(HAND), scroll: g.u16(SCROLL), items };
}
const c48 = (g: LolRules) => Array.from({ length: 48 }, (_, i) => g.u16(ROW + 2 * i));
const said = (c: Case) => c.calls.filter(x => x[0] === 'script' || x[0] === 'message');
/** the program's shape calls as places of the row: a background (GAMESHP 4), then the icon when there is one */
const places = (c: Case): RowOp[] => c.calls.filter(x => x[0] === 'shape').reduce<RowOp[]>((out, x) => {
  const [, lo, seg, at, , mirror] = x as [string, number, number, number, number, number];
  if (seg === 0x6000) out.push({ x: at, icon: 0, mirror: !!mirror });
  else out[out.length - 1]!.icon = (lo - 1) & 0xffff;
  return out;
}, []);

function run(name: string, c: Case, t = setup(c)) {
  const { g, host } = t, a = c.args ?? [];
  if (name === 'click') { clickPlace(g, c.k!, host); return { ax: 0, ops: [rowPlace(g, c.k!, host)] }; }
  if (name === 'arrow') { scrollRow(g, c.k!, !!c.shift); return { ax: 0, ops: drawRow(g, host) }; }
  if (name === 'row') return { ax: 0, ops: drawRow(g, host) };
  if (name === 'hand') { setHand(g, c.item!, host); return { ax: 0, ops: [] as RowOp[] }; }
  const ax = name === 'f12' ? deleteHand(g, host) : name === 'f15' ? makeItem(g, a[0]!, a[1]!, a[2]!)
    : name === 'f73' ? makeInHand(g, a[0]!, a[1]!, host) : itemProperty(g, a[0]!, a[1]!, host);
  return { ax, ops: [] as RowOp[] };
}

describe('Lands of Lore hand and inventory row against the program', () => {
  for (const name of ['click', 'arrow', 'row', 'hand', 'f12', 'f15', 'f73', 'f18']) {
    it(name, () => {
      expect(v[name]!.length).toBeGreaterThan(50);
      for (const c of v[name]!) {
        const t = setup(c), r = run(name, c, t);
        expect(state(t)).toEqual(c.after);
        expect(t.calls).toEqual(said(c));
        if (name.startsWith('f')) expect([c.args![1] ?? 0, r.ax]).toEqual([c.args![1] ?? 0, c.ax]);
        // a click draws its place twice around the animation when the pair is made: the last drawing counts
        if (name === 'click') expect(r.ops).toEqual(places(c).slice(-1));
        if (name === 'arrow' || name === 'row') expect(r.ops).toEqual(places(c));
      }
    });
  }
  it('fails on a wrong rule (null controls)', () => {
    // the neighbouring place, the other way round, a property one further on
    const off = (name: string, change: (c: Case) => Case) => v[name]!.filter(c => {
      const d = change(c), t = setup(d), r = run(name, d, t);
      return JSON.stringify(state(t)) !== JSON.stringify(c.after) || (name === 'f18' && r.ax !== c.ax);
    }).length;
    expect(off('click', c => ({ ...c, k: (c.k! + 1) % 9 }))).toBeGreaterThan(v.click!.length / 3);
    expect(off('arrow', c => ({ ...c, k: -c.k! }))).toBe(v.arrow!.length);
    // two cases in three ask about no item, which answers 0 whatever is asked
    expect(off('f18', c => ({ ...c, args: [c.args![0]!, c.args![1]! + 1] }))).toBeGreaterThan(v.f18!.length / 8);
  });
});
