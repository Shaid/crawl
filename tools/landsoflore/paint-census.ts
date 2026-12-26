/**
 * Finished pictures of the user's levels, the remake's painter against the program's:
 * `npx tsx tools/landsoflore/paint-census.ts [step]` paints every `step`th square (all four directions) of every
 * extracted level and writes what was drawn, the files' records the program needs and a hash of each picture;
 * `rules_oracle/paint_levels.py` then paints the same draw lists with the program's own routines. Both files stay in
 * the gitignored `build/lol-remake/`. (That the draw lists are the program's is `view-census.ts`.)
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decompressLCW } from '../eotb/lcw.ts';
import { decodeKyraBitmap } from './kyra-bitmap.ts';
import { readPak } from './pak.ts';
import { makeLolEngine, type LolState, type LolView } from './remake/engine.ts';
import { loadAssets, type SetJson } from './remake/level-data.ts';
import { composeView, paintSet, type Paint } from './remake/view-factory.ts';

const DIR = 'public/assets/landsoflore/dosvga/engine', CACHE = 'build/cache/landsoflore/iso';
const step = Number(process.argv[2] ?? 4);
const json = <T>(p: string) => JSON.parse(readFileSync(`${DIR}/${p}`, 'utf8')) as T;
const assets = (await loadAssets(async <T>(p: string) => json<T>(p)))!;
const exe = readFileSync('data/landsoflore/dosvga/MAIN.EXE');
const engine = makeLolEngine(assets.levels, assets);
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

const sets: Record<string, { tiles: string; base: string; lut: string; palette: string; shapes: Record<string, string[]> }> = {};
const paints: Record<string, Paint> = {};
const jobs: unknown[] = [], seen = new Set<string>();
let views = 0, high = 0;
const files = new Map<string, Uint8Array>();
for (const set of ['KEEP', 'FOREST1', 'MANOR', 'CAVE1', 'SWAMP', 'URBISH', 'MINE1', 'TOWER1', 'YVEL', 'CATWALK', 'RUIN', 'CIMMERIA']) {
  for (const [name, data] of readPak(readFileSync(join(CACHE, 'DATA', `${set}.PAK`)))) files.set(name, data);
}
for (const [name, data] of readPak(readFileSync(join(CACHE, 'DATA', 'STARTUP.PAK')))) if (/^(ITEMSHP|THROWN)\.SHP$/.test(name)) files.set(name, data);
for (const name of [...Array.from({ length: 29 }, (_, i) => `L${String(i + 1).padStart(2, '0')}.PAK`), 'MONSTER.PAK']) {
  if (existsSync(join(CACHE, 'DATA', name))) for (const [n, data] of readPak(readFileSync(join(CACHE, 'DATA', name)))) if (n.endsWith('.SHP') && !files.has(n)) files.set(n, data);
}
const file = (name: string) => files.get(name)!;
/** `--floor`: only the squares from which something lying on a new game's level can be seen; `--monsters`: the same for
 *  the monsters of a new game's level */
const floorOnly = process.argv.includes('--floor'), monstersOnly = process.argv.includes('--monsters');
let onFloor = 0, beasts = 0, variants = 0, ghosts = 0;
const tlcs: Record<number, string> = {};
/** the records of a shape file as they lie in it */
const records = (name: string) => {
  const f = file(name), kind = f[2]! | (f[3]! << 8);
  const p = kind === 0 || kind === 4 ? decodeKyraBitmap(f) : f;
  const u16 = (o: number) => p[o]! | (p[o + 1]! << 8);
  return Array.from({ length: u16(0) }, (_, i) => {
    const at = 2 + ((u16(2 + 4 * i) | (u16(4 + 4 * i) << 16)) >>> 0);
    return b64(p.subarray(at, at + u16(at + 6)));
  });
};

for (const l of assets.levels) {
  const name = l.wallSet.toUpperCase();
  if (!sets[name]) {
    const vcn = file(`${name}.VCN`);
    const size = (vcn[4]! | (vcn[5]! << 8) | (vcn[6]! << 16)) >>> 0;
    const body = vcn.subarray(10 + (vcn[8]! | (vcn[9]! << 8)));
    const raw = (vcn[2] === 0 ? body.subarray(0, size) : decompressLCW(body, size));
    const n = raw[0]! | (raw[1]! << 8), lutAt = 2 + n, palAt = lutAt + 128, tilesAt = palAt + 384;
    sets[name] = { base: b64(raw.subarray(2, lutAt)), lut: b64(raw.subarray(lutAt, palAt)), palette: b64(raw.subarray(palAt, tilesAt)),
      tiles: b64(raw.subarray(tilesAt, tilesAt + 32 * n)), shapes: {} };
    paints[name] = paintSet(json<SetJson>(`wallsets/${l.wallSet}.json`));
  }
  const s = engine.newGame({ exe, ...assets }, 1, { level: l.level }) as LolState;
  if (l.tlc) tlcs[l.level] = b64(l.tlc);
  if (floorOnly || monstersOnly) {
    // every square within three steps of one that holds something, in all four directions
    const near = new Set<number>();
    for (let b = 0; b < 0x400; b++) if (monstersOnly ? s.g.u16(0x8203 + 10 * b + 4) & 0x8000 : s.g.u16(0x8203 + 10 * b + 4)) {
      for (let r = -3; r <= 3; r++) for (let c = -3; c <= 3; c++) near.add((b + 32 * r + c) & 0x3ff);
    }
    for (const b of near) for (let d = 0; d < 4; d++) {
      s.g.w16(0x7fd0, b); s.g.w16(0x7fd2, ((b & 31) << 8) | 0x80); s.g.w16(0x7fd4, ((b >> 5) << 8) | 0x80); s.g.w16(0x7fdf, d);
      paint(s, l.level, name);
    }
  } else for (let b = 0; b < 0x400; b += step) for (let d = 0; d < 4; d++) {
    s.g.w16(0x7fd0, b); s.g.w16(0x7fdf, d);
    paint(s, l.level, name);
  }
}
// a new game walked up to the first door, which is then used: the door at every height on its way
if (!floorOnly && !monstersOnly) {
  const s = engine.newGame({ exe, ...assets }, 1) as LolState;
  const level = s.level, name = assets.levels.find(l => l.level === level)!.wallSet.toUpperCase();
  for (let i = 0; i < 5; i++) { engine.step(s, [{ kind: 'move', dir: 'forward' }]); paint(s, level, name); }
  engine.step(s, [{ kind: 'click' }]);
  for (let i = 0; i < 40; i++) { paint(s, level, name); engine.step(s, []); }
}
function paint(s: LolState, level: number, name: string): void {
  const v = engine.view(s) as LolView;
  views++;
  const ops = v.ops.flatMap(o => {
    if (o.op === 'clip') return [['clip', o.x, o.y, o.w, o.h]];
    if (o.op !== 'shape') return [];
    const r = v.shapes[o.d.ptr - 1];
    if (!r || !assets.decos.shps[r.file]?.[r.index]) return [];
    const named = o.d.frame ? v.shapes[(o.d.frame >>> 16) - 1] : undefined;
    const variant = named ? [named.file, named.index, o.d.frame! & 0xffff] : null;
    return [['shape', r.file, r.index, o.d.x, o.d.y, o.d.flags, o.d.table, o.d.sw, o.d.sh, o.d.count ?? null, variant]];
  });
  const words = b64(new Uint8Array(v.tiles.buffer));
  const own = ops.filter(o => o[0] === 'shape' && o[9] !== null);
  const key = createHash('sha1').update(JSON.stringify([name, v.shade, words, ops, own.some(o => (o[5] as number) & 0x1000) ? level : 0])).digest('hex');
  const items = ops.filter(o => o[0] === 'shape' && /^(ITEMSHP|THROWN)/.test(o[1] as string)).length;
  if (floorOnly && !items) return;
  if (monstersOnly && !own.length) return;
  if (seen.has(key)) return;
  seen.add(key);
  onFloor += items;
  beasts += own.length;
  variants += own.filter(o => o[10]).length;
  ghosts += own.filter(o => (o[5] as number) & 0x1000).length;
  for (const o of own) {
    // the strip of colours and the sixteen frames, for the program to make the variant tables from
    const t = o[10] as [string, number, number] | null;
    if (t) sets[name]!.shapes[t[0]] ??= records(t[0]);
  }
  for (const o of ops) if (o[0] === 'shape') sets[name]!.shapes[o[1] as string] ??= records(o[1] as string);
  const picture = composeView(v, paints[name]!, assets.decos);
  high += picture.filter(p => p >= 128).length;
  jobs.push({ level, set: name, shade: v.shade, words, ops, r: createHash('sha1').update(picture).digest('hex') });
}
mkdirSync('build/lol-remake', { recursive: true });
writeFileSync('build/lol-remake/paint-census.json', JSON.stringify({ sets, jobs, tlcs }));
if (floorOnly) console.log(`items drawn in the lists: ${onFloor}`);
if (monstersOnly) console.log(`monster shapes drawn in the lists: ${beasts} (${variants} with a variant table, ${ghosts} see-through)`);
console.log(`${assets.levels.length} levels, ${views} views, ${jobs.length} different draw lists; ${high} pixels above colour 127;`
  + ` shading (colour, weight): ${[...new Set(jobs.map(j => String((j as { shade: number[] }).shade)))].join(' ')}`);
