/* eslint-disable @typescript-eslint/no-explicit-any -- harness vectors are untyped JSON */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { load } from './vectors';
import { dataHunk, EXE, mazeFiles } from './retail';
import { g, StrictMem } from '../rules-mem';
import { ImageMem } from '../image-mem';
import { redrawIndoor, type ViewOpts } from '../view';
import { crossEdges, loadBlocks, startSquare, walk, type WalkHost, type WalkOpts } from '../walk';

type Vec = { init: Record<string, number>; wpre: Record<string, number>; fin: Record<string, number>; calls: [string, number[]][]; meta: Record<string, number> };
const present = existsSync(EXE);
const data = present ? dataHunk() : null;
/** committed vectors name the program's constants by address only: refill them from the user's executable */
function vectors(name: string): any[] {
  return (load(name) as any[]).map(v => {
    for (const a of v.rom ?? []) v.init[a] = data!.at(a - 0x207ffe);
    return v;
  });
}

/** a run on the footprint the game had; returns false when the port differs in any way */
function same(v: Vec, run: (m: StrictMem) => [string, number[]][] | void, keep: (a: number) => boolean = () => true): boolean {
  const m = new StrictMem(v.init, v.wpre);
  let calls: [string, number[]][] | void;
  try { calls = run(m); } catch { return false; }
  const got = Object.fromEntries(Object.entries(m.changes()).filter(([a]) => keep(Number(a))));
  const want = v.fin;
  const keys = new Set([...Object.keys(got), ...Object.keys(want)]);
  for (const k of keys) if (got[k] !== want[k]) return false;
  return calls === undefined || JSON.stringify(calls) === JSON.stringify(v.calls);
}
const differs = (vs: Vec[], f: (v: Vec) => boolean) => vs.filter(v => !f(v)).length;

/** the program's RNG (rules.ts) and movement ports, with the harness's stubs as the host */
function hostFor(v: Vec, calls: [string, number[]][]): WalkHost {
  const u16 = (n: number) => n & 0xffff;
  return {
    tick: () => calls.push(['tick', []]),
    sound: n => calls.push(['sound', [u16(n)]]),
    skill: k => { calls.push(['skill', [k]]); return v.meta.skill !== 0; },
    pickMember: () => { calls.push(['pick', []]); return v.meta.pick === 0xffff ? -1 : v.meta.pick; },
    thievery: () => { calls.push(['thievery', []]); return v.meta.thievery; },
    level: () => { calls.push(['level', []]); return v.meta.level; },
    trap: (d, k, t) => calls.push(['trap', [d, k, t]]),
    message: () => calls.push(['message', []]),
    missing: () => {},
  };
}

const view = (o: ViewOpts) => (v: Vec) => same(v, m => { redrawIndoor(m, o); });
const walked = (o: WalkOpts) => (v: Vec) => same(v, m => { const calls: [string, number[]][] = []; walk(m, v.meta.key, hostFor(v, calls), o); return calls; });

describe.skipIf(!present)('mm3 indoor view against the program', () => {
  const vs: Vec[] = present ? vectors('objview') : [];
  it('writes the same flags and draw list', () => expect(differs(vs, view({}))).toBe(0));
  it('null controls differ', () => {
    for (const o of [{ noLight: true }, { noOcclusion: true }, { oneFrameTorch: true }]) expect(differs(vs, view(o))).toBeGreaterThan(0);
  });
});

describe.skipIf(!present)('mm3 walking against the program', () => {
  const vs: Vec[] = present ? vectors('walk') : [];
  it('one movement command: same writes and calls', () => expect(differs(vs, walked({}))).toBe(0));
  it('null controls differ', () => {
    for (const o of [{ noDoor: true }, { noTerrain: true }, { noSpecial: true }]) expect(differs(vs, walked(o))).toBeGreaterThan(0);
  });
});

/** the harness's made-up maze files come from a seed; rebuilt here the same way would need Python's RNG, so vectors carry them */
const record = (v: any) => (id: number): Uint8Array => Uint8Array.from(Buffer.from(v.mazes[id], 'base64'));

describe.skipIf(!present)('mm3 map edges and blocks against the program', () => {
  const blocks: any[] = present ? vectors('blocks') : [];
  it('loads four blocks', () => {
    const port = (flagged: boolean) => (v: any) => same(v, m => {
      const calls: [string, number[]][] = [];
      loadBlocks(m, v.meta.map, { maze: id => { calls.push(['maze', [id]]); return record(v)(id); }, flag: () => flagged && v.meta.flag !== 0 });
      return calls;
    });
    expect(differs(blocks, port(true))).toBe(0);
    expect(differs(blocks, port(false))).toBeGreaterThan(0);
  });
  const cross: Vec[] = present ? vectors('cross') : [];
  it('crosses map edges', () => {
    const port = (skip: boolean) => (v: Vec) => same(v, m => {
      const calls: [string, number[]][] = [];
      // the loader is stubbed in this unit
      if (!skip) crossEdges(m, {
        maze: () => new Uint8Array(0), flag: () => false,
        entered: (map, graphics) => { if (graphics) calls.push(['graphics', [(map - 1) & 0xffff]]); calls.push(['entered', [(map - 1) & 0xffff]]); },
      }, (_m, id) => calls.push(['blocks', [id]]));
      return calls;
    });
    expect(differs(cross, port(false))).toBe(0);
    expect(differs(cross, port(true))).toBeGreaterThan(0);
  });
  it('places the party on a new map', () => {
    const vs: Vec[] = vectors('startsq');
    expect(differs(vs, v => same(v, m => { startSquare(m); }))).toBe(0);
    expect(differs(vs, v => same(v, m => { m.w8(g(-0x1667), 0); m.w8(g(-0x1666), 0); }))).toBeGreaterThan(0);
  });
});

/** the user's maps: the program's draw list by hash (generated by `rules7.py retailview`, never committed) */
const RETAIL = 'tools/mm3/rules_oracle/generated/retailview.json';
describe.skipIf(!present || !existsSync(RETAIL))("mm3 view of the user's maps", () => {
  it('draws the same list', () => {
    const views = JSON.parse(readFileSync(RETAIL, 'utf8')) as { map: number; block: number; x: number; y: number; f: number; len: number; sha: string }[];
    const maze = mazeFiles();
    let bad = 0;
    for (const v of views) {
      const m = new ImageMem();
      data!.fill(m);
      for (const d of [0xc6a, 0xc6e, 0xc72, 0xc76, 0xc86]) m.w32(g(d), 0x00aa0000 + d);
      loadBlocks(m, v.map, { maze: id => maze(id)!, flag: () => false });
      m.w8(g(0xdb9), v.block); m.w8(g(-0x1667), v.x); m.w8(g(-0x1666), v.y); m.w8(g(-0x1668), v.f);
      redrawIndoor(m);
      const lst = Uint8Array.from({ length: v.len }, (_, i) => m.r8(g(0x21fe + i)));
      if (createHash('sha256').update(lst).digest('hex') !== v.sha) bad++;
    }
    expect(views.length).toBeGreaterThan(1000);
    expect(bad).toBe(0);
  });
});
