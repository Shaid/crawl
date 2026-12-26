/** The 3D view's renderer and the decorations' click rectangle against `MAIN.EXE` (`oracle.py view decoClick`). */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { LolRules, loadSegments } from '../rules.ts';
import { decorationHit, loadDecoration, view, VIEW_SEG, type ViewMemory } from '../view-draw.ts';

const EXE = join(import.meta.dirname, '../../../data/landsoflore/dosvga/MAIN.EXE');
type Poke = [string, number, string];
interface Vec { u: string; a: number[]; i: Poke[]; c: [string, number[]][]; w: Poke[]; w0?: Poke[]; x?: number[]; seed?: number; r?: number }
const load = (g: string): Vec[] => JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, `../rules_oracle/vectors/${g}.json.gz`))).toString());
const hex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], b => parseInt(b, 16));
const vmpWord = (i: number, seed: number) => {
  const v = Number((BigInt(i + seed) * 2654435761n) & 0xffffffffn);
  return v % 3 === 0 ? 0 : (v >>> 9) & 0x7fff;
};

type Break = (m: ViewMemory) => void;

function run(v: Vec, start: { ds: Uint8Array; fs: Uint8Array }, breakIt?: Break): string {
  const seg: Record<string, Uint8Array> = { ds: start.ds.slice(), fs: start.fs.slice(), buf: new Uint8Array(0x10000) };
  for (const s of ['y', 't', 'z', 'x']) seg[s] = new Uint8Array(0x10000);
  for (const [s, o, h] of v.i) seg[s]!.set(hex(h), o);
  const calls: [string, number[]][] = [];
  const g = new LolRules({ call: () => 0 }, seg.ds!, seg.fs!);
  const names: Record<number, string> = { [VIEW_SEG.y]: 'y', [VIEW_SEG.t]: 't', [VIEW_SEG.scale]: 'z', [VIEW_SEG.x]: 'x' };
  const vmp = v.seed === undefined ? new Uint16Array(0) : Uint16Array.from({ length: 330 + 431 * 3 }, (_, i) => vmpWord(i, v.seed!));
  const m: ViewMemory = {
    g, vmp,
    far: (s, o) => seg[names[s]!]![o]!,
    shape: ptr => {
      const at = ptr & 0xffff, buf = seg.buf!;
      return { height: buf[at + 2]!, width: buf[at + 3]! | (buf[at + 4]! << 8) };
    },
  };
  breakIt?.(m);
  if (v.u === 'decoClick') {
    let n = 0;
    const r = +decorationHit(m, v.a[0]!, (...rect) => { calls.push(['inside', rect]); return !!v.x?.[n++]; });
    if (JSON.stringify(calls) !== JSON.stringify(v.c)) return `calls ${JSON.stringify(calls)} for ${JSON.stringify(v.c)}`;
    return r === v.r ? '' : `result ${r} for ${v.r}`;
  }
  if (v.u === 'deco') {
    let n = 0;
    const cache = seg.buf!.subarray(0x4000, 0x5388);
    const r = loadDecoration(g, v.a[0]!, seg.buf!.subarray(0x1000, 0x2000), cache, s => { calls.push(['shape', [s]]); return v.x![n++]!; });
    if (JSON.stringify(calls) !== JSON.stringify(v.c)) return `calls ${JSON.stringify(calls)} for ${JSON.stringify(v.c)}`;
    if (r !== v.r) return `result ${r} for ${v.r}`;
    for (const [s, o, h] of v.w) if (Buffer.from(seg[s]!.subarray(o, o + h.length / 2)).toString('hex') !== h) return `memory ${s}:${o.toString(16)}`;
    return '';
  }
  const out = view(m);
  const compare = (list: Poke[], what: string) => {
    for (const [s, o, h] of list) {
      const got = Buffer.from(seg[s]!.subarray(o, o + h.length / 2)).toString('hex');
      if (got !== h) { let k = 0; while (got[k] === h[k]) k++; return `${what}: ${s}:${(o + (k >> 1)).toString(16)} ${got.slice(k & ~1, (k & ~1) + 8)} for ${h.slice(k & ~1, (k & ~1) + 8)} run ${o.toString(16)} ${h.length / 2}`; }
    }
    return '';
  };
  out.walls(v.a[0]!, v.a[1]!);
  const walls = compare(v.w0!, 'walls');
  if (walls) return walls;
  out.scene();
  const w = (n: number) => n & 0xffff;
  for (const o of out.ops) {
    if (o.op === 'clip') calls.push(['clip', [o.win, o.x, o.y, o.w, o.h]]);
    else if (o.op === 'things') calls.push(['things', [o.slot, o.pass]]);
    else if (o.op === 'items') calls.push(['items', [o.slot]]);
    else {
      const d = o.d;
      calls.push(['shape', [d.page, w(d.ptr), d.ptr >>> 16, w(d.x), w(d.y), 13, d.flags, w(d.table), d.table >>> 16, 1, d.sw, d.sh]]);
    }
  }
  const at = calls.findIndex((c, i) => JSON.stringify(c) !== JSON.stringify(v.c[i]));
  if (at >= 0 || calls.length !== v.c.length) return `call ${at}: ${JSON.stringify(calls[at])} for ${JSON.stringify(v.c[at])}`;
  return compare(v.w, 'scene');
}

describe.skipIf(!existsSync(EXE))('Lands of Lore view against the program', () => {
  const start = existsSync(EXE) ? loadSegments(readFileSync(EXE)) : undefined!;
  for (const group of ['view', 'decoClick', 'deco']) {
    it(group, () => {
      const vectors = load(group);
      expect(vectors.length).toBeGreaterThan(100);
      const bad = vectors.map((v, i) => [i, run(v, start)] as const).filter(x => x[1]);
      expect([bad.length, ...bad.slice(0, 4)]).toEqual([0]);
    });
  }

  it('the vectors reach the branches', () => {
    const vectors = load('view');
    const shapes = vectors.flatMap(v => v.c.filter(c => c[0] === 'shape').map(c => c[1]));
    const n = (f: (a: number[]) => boolean) => shapes.filter(f).length;
    expect(n(a => a[6] === 0x105)).toBeGreaterThan(50);                 // mirrored decorations
    expect(n(a => a[10] !== 0x100)).toBeGreaterThan(50);                // scaled
    expect(n(a => a[1]! >= 0x6000 + 16 * 24)).toBeGreaterThan(20);      // door leaves
    expect(vectors.filter(v => v.c.some(c => c[0] === 'items')).length).toBeGreaterThan(20);
    const click = load('decoClick');
    expect(click.filter(v => v.r === 1).length).toBeGreaterThan(20);
    expect(click.filter(v => v.r === 0).length).toBeGreaterThan(20);
  });

  it('fails on a wrong rule (null controls)', () => {
    const fails = (group: string, br: Break) => load(group).filter(v => run(v, start, br)).length;
    expect(fails('view', m => { m.vmp = m.vmp.map(x => x ^ 1); })).toBeGreaterThan(200);
    expect(fails('view', m => { const s = m.shape; m.shape = p => ({ ...s(p), width: s(p).width ^ 8 }); })).toBeGreaterThan(50);
    expect(fails('view', m => { const far = m.far; m.far = (s, o) => far(s, o) ^ (s === VIEW_SEG.x ? 1 : 0); })).toBeGreaterThan(30);
    expect(fails('deco', m => { const ds = m.g.ds; ds[0x4b48] ^= 1; })).toBeGreaterThan(50);
    expect(fails('decoClick', m => { const s = m.shape; m.shape = p => ({ ...s(p), height: s(p).height + 1 }); })).toBeGreaterThan(50);
  });
});
