/**
 * The view on the user's own levels, port against program: `npx tsx tools/landsoflore/view-census.ts [step]` writes, for
 * every `step`th square (all four directions) of every extracted level, the state the engine holds (only the bytes that
 * differ from the program as loaded) and what the port draws; `rules_oracle/view_levels.py` then runs the program's
 * routines on that state and compares. Both files stay in the gitignored `build/lol-remake/`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { makeLolEngine, type LolState } from './remake/engine.ts';
import { loadAssets } from './remake/level-data.ts';
import { loadSegments } from './rules.ts';
import { tileLayers, view } from './view-draw.ts';

const DIR = 'public/assets/landsoflore/dosvga/engine', BUF = 0x8000, SHAPES = 0x6000;
const step = Number(process.argv[2] ?? 3);
const assets = (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(`${DIR}/${p}`, 'utf8')) as T))!;
const exe = readFileSync('data/landsoflore/dosvga/MAIN.EXE');
const engine = makeLolEngine(assets.levels, assets), pristine = loadSegments(exe);
const diff = (now: Uint8Array, was: Uint8Array) => {
  const out: [number, string][] = [];
  for (let i = 0; i < 0x10000; i++) {
    if (now[i] === was[i]) continue;
    let j = i;
    while (j < 0x10000 && now[j] !== was[j]) j++;
    out.push([i, Buffer.from(now.subarray(i, j)).toString('hex')]);
    i = j;
  }
  return out;
};
const levels = assets.levels.map(l => {
  const s = engine.newGame({ exe, ...assets }, 1, { level: l.level }) as LolState;
  // the shape pointers are moved first, to headers the harness can read: a wall number past its table reads into the
  // pointer table (level 19 does), so both sides must hold the same bytes there
  const ds0 = s.g.ds, fs0 = s.g.fs, sizes = s.shapes.map(r => assets.decos.shps[r.file]?.[r.index]);
  const move = (mem: Uint8Array, at: number) => {
    const id = mem[at]! | (mem[at + 1]! << 8);
    if (id && !(mem[at + 2]! | mem[at + 3]!)) { const off = SHAPES + 16 * (id - 1); mem.set([off & 0xff, off >> 8, BUF & 0xff, BUF >> 8], at); }
  };
  for (let i = 0; i < 400; i++) move(ds0, 0x5412 + 4 * i);
  move(fs0, 0x58a); move(fs0, 0x58e);
  const idOf = (ptr: number) => (((ptr & 0xffff) - SHAPES) / 16) + 1;
  const vmp = assets.vmps[l.wallSet]!;
  const poses = [];
  for (let b = 0; b < 0x400; b += step) for (let d = 0; d < 4; d++) {
    s.g.w16(0x7fd0, b); s.g.w16(0x7fdf, d);
    const draw = view({ g: s.g, vmp, far: (seg, ofs) => exe[0x3800 + seg * 16 + ofs] ?? 0, shape: ptr => sizes[idOf(ptr) - 1] ?? { width: 0, height: 0 } });
    draw.walls(b, d);
    draw.scene();
    const ops = draw.ops.map(o => o.op === 'clip' ? ['clip', [o.win, o.x, o.y, o.w, o.h]] : o.op === 'things' ? ['things', [o.slot, o.pass]]
      : o.op === 'items' ? ['items', [o.slot]]
      : ['shape', [idOf(o.d.ptr), o.d.x & 0xffff, o.d.y & 0xffff, o.d.flags, o.d.sw, o.d.sh]]);
    poses.push({ b, d, ops, tiles: Buffer.from(tileLayers(s.g.ds).buffer).toString('base64') });
  }
  const ds = s.g.ds.slice(), fs = s.g.fs.slice();
  return { level: l.level, wallSet: l.wallSet, ds: diff(ds, pristine.ds), fs: diff(fs, pristine.fs).filter(x => x[0] < 0x3885), shapes: sizes.map(x => [x?.width ?? 0, x?.height ?? 0]), poses };
});
mkdirSync('build/lol-remake', { recursive: true });
const vmps = Object.fromEntries(Object.entries(assets.vmps).map(([n, w]) => [n, Buffer.from(w.buffer).toString('base64')]));
writeFileSync('build/lol-remake/view-census.json', JSON.stringify({ vmps, levels }));
console.log(`${levels.length} levels, ${levels.reduce((n, l) => n + l.poses.length, 0)} views`);
