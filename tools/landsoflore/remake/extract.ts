/**
 * `npm run lol:extract`: the levels' grids, wall tables and scripts and the wall sets, taken out of the user's
 * `GAME.DAT` (an ISO image; `7z` unpacks the archives into `build/cache/landsoflore/iso`) into the gitignored
 * `public/assets/landsoflore/dosvga/engine/`. Nothing is unpacked or looked up in play.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CACHE_DIR, ensureExtracted } from '../export-dungeon.ts';
import { readPak } from '../pak.ts';
import { decodeKyraBitmap } from '../kyra-bitmap.ts';
import { decodeIniWallSet } from '../decode-ini.ts';
import { decodeVcn } from '../decode-vcn.ts';
import { decodeShp } from './shp.ts';
import { exportFinale } from './extract-finale.ts';
import type { DecoJson, LevelJson } from './level-data.ts';

const iso = resolve(process.argv[2] ?? 'data/landsoflore/dosvga', 'GAME.DAT');
const out = resolve('public/assets/landsoflore/dosvga/engine');
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const two = (n: number) => String(n).padStart(2, '0');

const numbers = Array.from({ length: 29 }, (_, i) => i + 1);
ensureExtracted(iso, CACHE_DIR, [...numbers.map(n => `DATA/L${two(n)}.PAK`), 'DATA/STARTUP.PAK', 'DATA/GENERAL.PAK']);

const levels: LevelJson[] = [];
const strings: Record<number, string> = {};
for (const n of numbers) {
  const files = readPak(readFileSync(join(CACHE_DIR, 'DATA', `L${two(n)}.PAK`)));
  const get = (ext: string) => files.get(`LEVEL${n}.${ext}`);
  const eng = files.get(`LEVEL${two(n)}.ENG`);
  if (eng) strings[n] = b64(eng);
  const cmz = get('CMZ'), wll = get('WLL'), inf = get('INF'), ini = get('INI');
  let wallSet = '';
  try { wallSet = ini ? decodeIniWallSet(ini) : ''; } catch { wallSet = ''; }
  if (!cmz || !wll || !inf || !wallSet) { console.log(`  level ${n}: left out (files or wall set missing)`); continue; }
  // the two tables of a see-through monster
  const tlc = files.get(`LEVEL${two(n)}.TLC`);
  levels.push({ level: n, wallSet: wallSet.toLowerCase(), cmz: b64(decodeKyraBitmap(cmz)), wll: b64(wll), inf: b64(inf), ini: b64(ini!), tlc: tlc ? b64(tlc) : undefined });
}

mkdirSync(join(out, 'wallsets'), { recursive: true });
/** the twelve sets the program's name tables list (DS:0cf6 and 0d26) */
const DECO_SETS = ['KEEP', 'FOREST1', 'MANOR', 'CAVE1', 'SWAMP', 'URBISH', 'MINE1', 'TOWER1', 'YVEL1', 'YVEL2', 'CATWALK', 'RUIN', 'CIMMERIA'];
/** the archive a set is in: one holds both of the sets with a numbered pair of pictures */
const archive = (set: string) => (/^YVEL\d$/.test(set) ? 'YVEL' : set);
const sets = [...new Set([...levels.map(l => l.wallSet.toUpperCase()), ...DECO_SETS])];
const deco: DecoJson = { dats: {}, shps: {} };
ensureExtracted(iso, CACHE_DIR, [...new Set(sets.map(s => `DATA/${archive(s)}.PAK`))]);
const done = new Set<string>();
for (const set of sets) {
  try {
    const files = readPak(readFileSync(join(CACHE_DIR, 'DATA', `${archive(set)}.PAK`)));
    for (const [name, data] of files) {
      if (name.endsWith('.DAT')) deco.dats[name] = b64(data);
      if (!name.endsWith('.SHP')) continue;
      try { deco.shps[name] = decodeShp(data).map(s => ({ w: s.width, h: s.height, t: s.table ? b64(s.table) : undefined, d: b64(s.data) })); }
      catch (e) { console.log(`  shapes ${name}: ${(e as Error).message}`); }
    }
    const vcn = decodeVcn(files.get(`${set}.VCN`)!), vmp = decodeKyraBitmap(files.get(`${set}.VMP`)!);
    writeFileSync(join(out, 'wallsets', `${set.toLowerCase()}.json`), JSON.stringify({
      numTiles: vcn.numTiles, palette: vcn.palette, tiles: vcn.tiles.map(t => b64(t)),
      /** the map's words as the program holds them, the count word left out */
      vmp: b64(vmp.subarray(2)),
    }));
    done.add(set.toLowerCase());
  } catch (e) { console.log(`  wall set ${set}: ${(e as Error).message}`); }
}
const pak = (name: string) => readPak(readFileSync(join(CACHE_DIR, 'DATA', name)));
// the pictures of things lying on the floor, and of things thrown
for (const name of ['ITEMSHP.SHP', 'THROWN.SHP', 'GAMESHP.SHP']) deco.shps[name] = decodeShp(pak('STARTUP.PAK').get(name)!).map(s => ({ w: s.width, h: s.height, t: s.table ? b64(s.table) : undefined, d: b64(s.data) }));
// the monsters' pictures: in the levels' own archives and in MONSTER.PAK
ensureExtracted(iso, CACHE_DIR, ['DATA/MONSTER.PAK']);
for (const name of [...numbers.map(n => `L${two(n)}.PAK`), 'MONSTER.PAK']) {
  for (const [file, data] of pak(name)) if (file.endsWith('.SHP')) deco.shps[file] ??= decodeShp(data).map(s => ({ w: s.width, h: s.height, t: s.table ? b64(s.table) : undefined, d: b64(s.data) }));
}
const general = pak('GENERAL.PAK');
// the healing spell's pictures, and the third spell's
for (const name of ['HEAL.SHP', 'HEALI.SHP', 'FIREBALL.SHP']) deco.shps[name] = decodeShp(general.get(name)!).map(s => ({ w: s.width, h: s.height, t: s.table ? b64(s.table) : undefined, d: b64(s.data) }));
writeFileSync(join(out, 'deco.json'), JSON.stringify(deco));
writeFileSync(join(out, 'text.json'), JSON.stringify({
  global: b64(pak('STARTUP.PAK').get('LANDS.ENG')!), levels: strings, font: b64(general.get('FONT9PN.FNT')!),
  /** the play picture's own 256 colours, VGA 6-bit */
  palette: b64(general.get('PLAYFLD.CPS')!.subarray(10, 10 + 768)),
  // the colours level 11 takes while a freeze lasts (`2d1b:00b2` reads the first 384 bytes of this file)
  ice: b64(general.get('SWAMPICE.COL')!.subarray(0, 384)),
}));
// the timed scripts and their picture animations, from the levels' `Oxx` archives
const scenes = execFileSync('7z', ['l', '-ba', iso], { encoding: 'utf8' }).split('\n').map(l => l.trim().split(/\s+/).pop()!).filter(n => /^DATA\/O\d+[A-Z]\.PAK$/.test(n));
ensureExtracted(iso, CACHE_DIR, scenes);
const tims: Record<string, string> = {};
for (const scene of scenes) for (const [name, data] of readPak(readFileSync(join(CACHE_DIR, scene)))) if (/\.(TIM|WSA|CPS)$/.test(name)) tims[name] = b64(data);
// the spells' animations go with them
for (const name of ['SPARK1.WSA', 'SPARK2.WSA', 'SNOW.WSA', 'ICE.WSA', 'SHATTER.WSA', 'HAND.WSA', 'FOG.WSA', ...[1, 2, 3, 4].flatMap(n => [`MISTS${n}.WSA`, `LITNING${n}.WSA`])]) tims[name] = b64(general.get(name)!);
writeFileSync(join(out, 'tim.json'), JSON.stringify(tims));
const backdrop = (name: string) => {
  for (const p of [general, pak('STARTUP.PAK')]) { const f = p.get(name); if (f) return f; }
  throw new Error(`${name} is in neither archive`);
};
const shape = (s: ReturnType<typeof decodeShp>[number]) => ({ w: s.width, h: s.height, t: s.table ? b64(s.table) : undefined, d: b64(s.data) });
// the champions' face pictures, and the script that sets up the kinds of item
writeFileSync(join(out, 'party.json'), JSON.stringify({
  faces: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => decodeShp(general.get(`FACE0${i}.SHP`)!).map(shape)),
  // the pictures of things, as the inventory row and the pointer show them
  icons: decodeShp(pak('STARTUP.PAK').get('ITEMICN.SHP')!).map(shape),
  onetime: b64(pak('STARTUP.PAK').get('ONETIME.INF')!),
  // the things' own scripts, and the backdrops of the members' pages
  itemScript: b64(pak('STARTUP.PAK').get('ITEM.INF')!),
  pages: [1, 2, 3, 4, 5, 6].map(i => b64(decodeKyraBitmap(backdrop(`INVENT${i}.CPS`)))),
}));
// the play screen's picture, and the compass shapes of GAMESHP.SHP (22..33: a dial per language, nine needles)
writeFileSync(join(out, 'frame.json'), JSON.stringify({
  pixels: b64(decodeKyraBitmap(general.get('PLAYFLD.CPS')!)),
  shapes: decodeShp(pak('STARTUP.PAK').get('GAMESHP.SHP')!).map(shape),
}));
writeFileSync(join(out, 'levels.json'), JSON.stringify({ levels: levels.filter(l => done.has(l.wallSet)) }));
console.log(`${levels.filter(l => done.has(l.wallSet)).length} levels, ${done.size} wall sets -> ${out}`);
exportFinale(iso, CACHE_DIR, out);
