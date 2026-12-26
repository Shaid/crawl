/**
 * Offline extractor for the EOB2 (DOS) remake: from the user's files into gitignored
 * `public/assets/eotb2/dosvga/engine/`: levels.json (level scripts and mazes, unpacked), wallsets/ (tiles, view map,
 * palette), screen.json (the play screen's picture) and gfx.json (the pages doors, decorations and the compass are cut
 * from, and the decoration tables). The play path only loads these.
 *   npx tsx tools/eotb2/remake/extract.ts [dataDir] [outDir]
 */
import { createTables } from './create-render.ts';
import { readEnding } from './ending-data.ts';
import { farReader } from './exe.ts';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { unpack } from '../../eotb/remake/extract.ts';
import { decompressInf, parseInfLevelData } from '../decode-inf.ts';
import { doorPages, levelMonsters, subLevels } from './level.ts';
import { decodeVcn } from '../decode-vcn.ts';
import { decodeVmp, type VmpTileRef } from '../decode-vmp.ts';
import { decodePal } from '../palette.ts';

export const LEVELS = 16;
export const bundleName = (wallSet: string, palette?: string) => (palette && palette.toLowerCase() !== wallSet.toLowerCase() ? `${wallSet}+${palette}` : wallSet).toLowerCase();

export function extract(dataDir: string, outDir: string): { levels: number; wallSets: number } {
  const names = new Map(readdirSync(dataDir).map(n => [n.toUpperCase(), n]));
  const read = (n: string) => {
    const real = names.get(n.toUpperCase());
    if (!real) throw new Error(`${n} is not in ${dataDir}`);
    return new Uint8Array(readFileSync(join(dataDir, real)));
  };
  const b64 = (a: Uint8Array) => Buffer.from(a).toString('base64');
  mkdirSync(join(outDir, 'wallsets'), { recursive: true });
  const sets = new Map<string, [string, string]>();
  const levels = Array.from({ length: LEVELS }, (_, i) => {
    const inf = decompressInf(read(`LEVEL${i + 1}.INF`));
    // every sub-level names its own maze and wall set
    const subs = subLevels(inf).map(at => {
      const head = parseInfLevelData(inf.subarray(at - 2));
      const palette = head.secondWallSetStem ?? head.wallSetStem, set = bundleName(head.wallSetStem, head.secondWallSetStem);
      sets.set(set, [head.wallSetStem, palette]);
      const maze = read(head.mazStem);
      return { maz: b64(maze.length === 4102 ? maze : unpack(maze)), set };
    });
    return { inf: b64(inf), subs };
  });
  for (const [set, [tiles, palette]] of sets) {
    const vcn = decodeVcn(read(`${tiles}.VCN`)), vmp = decodeVmp(read(`${tiles}.VMP`), vcn.numTiles);
    const refs = (cells: VmpTileRef[]) => cells.map(r => [r.tileIndex, r.mirrorX, r.zMask]);
    writeFileSync(join(outDir, 'wallsets', `${set}.json`), JSON.stringify({
      numTiles: vcn.numTiles, palette: decodePal(read(`${palette}.PAL`)),
      tiles: vcn.tiles.map(t => Array.from(t)), wallTiles: vcn.wallTiles!.map(t => Array.from(t)),
      vmp: { header: 0, backdrop: vmp.backdrop.map(refs), wallTiles: vmp.wallTiles.map(refs) },
    }));
  }
  // the pictures the object pass and the compass are cut from, and the decoration tables
  const pages = new Set(['DECORATE', 'ITEML1', 'ITEMS1', 'ITEMICN', 'INVENT', 'CHARGENA', 'CHARGEN', 'CHARGENB', 'OUTPORTS', 'THROWN']), dats = new Set<string>();
  for (const l of levels) {
    const inf = new Uint8Array(Buffer.from(l.inf, 'base64'));
    for (const [sub, at] of subLevels(inf).entries()) {
      const own = inf.subarray(at - 2);
      for (const page of doorPages(own)) pages.add(page);
      for (const set of levelMonsters(inf, sub).sets) {
        const name = set.name.toUpperCase().replace(/\..*$/, '');
        pages.add(name);
        if (set.decorations) dats.add(`${name}.DCR`);
      }
      for (const r of parseInfLevelData(own).decorationLoads) {
        pages.add(r.cpsFile.toUpperCase().replace(/\..*$/, ''));
        dats.add(r.decFile.toUpperCase());
      }
    }
  }
  // the pictures the scripts show in conversations (instruction 0xE3 with 0xD3) and their frame
  pages.add('BORDER');
  pages.add('PORTALA').add('PORTALB');                           // the animation of 0xE6 0xFE (`../portal.ts`)
  for (const l of levels) {
    const inf = new Uint8Array(Buffer.from(l.inf, 'base64'));
    for (let p = 0; p + 22 <= inf.length; p++) {
      if (inf[p] !== 0xe3 || inf[p + 1] !== 0xd3) continue;
      let name = '';
      for (let k = 0; k < 8 && inf[p + 2 + k]; k++) name += String.fromCharCode(inf[p + 2 + k]!);
      if (/^[\w-]+$/.test(name) && names.has(`${name.toUpperCase()}.CPS`)) pages.add(name.toUpperCase());
    }
  }
  writeFileSync(join(outDir, 'gfx.json'), JSON.stringify({
    pages: Object.fromEntries([...pages].map(n => [n, b64(unpack(read(`${n}.CPS`)))])),
    dats: Object.fromEntries([...dats, 'FONT6.FNT', 'FONT8.FNT'].map(n => [n, b64(read(n))])),
  }));
  writeFileSync(join(outDir, 'levels.json'), JSON.stringify({ levels }));
  writeFileSync(join(outDir, 'screen.json'), JSON.stringify({ playfield: b64(unpack(read('PLAYFLD.CPS'))), create: createTables(farReader(read('START.EXE'))) }));
  // the end of the game: its script, tables and texts, its pictures and palettes
  const data = readEnding(read('START.EXE'));
  writeFileSync(join(outDir, 'ending.json'), JSON.stringify({
    data,
    pictures: Object.fromEntries(data.pictures.map(n => [n, b64(unpack(read(`${n}.CPS`)).subarray(0, 64000))])),
    palettes: Array.from({ length: 8 }, (_, i) => b64(read(`FINALE_${i}.PAL`))),
    // a picture that carries its own colours brings them in as it is loaded
    own: Object.fromEntries(data.pictures.map(n => [n, read(`${n}.CPS`)] as const).filter(([, f]) => f[8] === 0 && f[9] === 3).map(([n, f]) => [n, b64(f.subarray(10, 778))])),
  }));
  return { levels: LEVELS, wallSets: sets.size };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.dirname, 'extract.ts')) {
  const root = resolve(import.meta.dirname, '../../..');
  const out = process.argv[3] ?? join(root, 'public/assets/eotb2/dosvga/engine');
  const n = extract(process.argv[2] ?? join(root, 'data/eotb2/dosvga'), out);
  console.log(`eotb2/dosvga: ${n.levels} levels and ${n.wallSets} wall sets -> ${out}`);
}
