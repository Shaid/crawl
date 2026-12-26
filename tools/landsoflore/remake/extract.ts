/**
 * `npm run lol:extract`: the levels' grids, wall tables and scripts and the wall sets, taken out of the user's
 * `GAME.DAT` (an ISO image; `7z` unpacks the archives into `build/cache/landsoflore/iso`) into the gitignored
 * `public/assets/landsoflore/dosvga/engine/`. Nothing is unpacked or looked up in play.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CACHE_DIR, ensureExtracted } from '../export-dungeon.ts';
import { readPak } from '../pak.ts';
import { decodeKyraBitmap } from '../kyra-bitmap.ts';
import { decodeIniWallSet } from '../decode-ini.ts';
import { decodeVcn } from '../decode-vcn.ts';
import { decodeVmp } from '../decode-vmp.ts';
import type { LevelJson } from './level-data.ts';

const iso = resolve(process.argv[2] ?? 'data/landsoflore/dosvga', 'GAME.DAT');
const out = resolve('public/assets/landsoflore/dosvga/engine');
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const two = (n: number) => String(n).padStart(2, '0');

const numbers = Array.from({ length: 29 }, (_, i) => i + 1);
ensureExtracted(iso, CACHE_DIR, numbers.map(n => `DATA/L${two(n)}.PAK`));

const levels: LevelJson[] = [];
for (const n of numbers) {
  const files = readPak(readFileSync(join(CACHE_DIR, 'DATA', `L${two(n)}.PAK`)));
  const get = (ext: string) => files.get(`LEVEL${n}.${ext}`);
  const cmz = get('CMZ'), wll = get('WLL'), inf = get('INF'), ini = get('INI');
  let wallSet = '';
  try { wallSet = ini ? decodeIniWallSet(ini) : ''; } catch { wallSet = ''; }
  if (!cmz || !wll || !inf || !wallSet) { console.log(`  level ${n}: left out (files or wall set missing)`); continue; }
  levels.push({ level: n, wallSet: wallSet.toLowerCase(), cmz: b64(decodeKyraBitmap(cmz)), wll: b64(wll), inf: b64(inf) });
}

mkdirSync(join(out, 'wallsets'), { recursive: true });
const sets = [...new Set(levels.map(l => l.wallSet.toUpperCase()))];
ensureExtracted(iso, CACHE_DIR, sets.map(s => `DATA/${s}.PAK`));
const done = new Set<string>();
for (const set of sets) {
  try {
    const files = readPak(readFileSync(join(CACHE_DIR, 'DATA', `${set}.PAK`)));
    const vcn = decodeVcn(files.get(`${set}.VCN`)!), vmp = decodeVmp(files.get(`${set}.VMP`)!, vcn.numTiles);
    writeFileSync(join(out, 'wallsets', `${set.toLowerCase()}.json`), JSON.stringify({
      numTiles: vcn.numTiles, palette: vcn.palette, tiles: vcn.tiles.map(t => b64(t)),
      vmp: {
        backdrop: vmp.backdrop.map(c => c.map(r => [r.tileIndex, +r.mirrorX, +r.zMask])),
        wallTiles: vmp.wallTiles.map(c => c.map(r => [r.tileIndex, +r.mirrorX, +r.zMask])),
      },
    }));
    done.add(set.toLowerCase());
  } catch (e) { console.log(`  wall set ${set}: ${(e as Error).message}`); }
}
writeFileSync(join(out, 'levels.json'), JSON.stringify({ levels: levels.filter(l => done.has(l.wallSet)) }));
console.log(`${levels.filter(l => done.has(l.wallSet)).length} levels, ${done.size} wall sets -> ${out}`);
