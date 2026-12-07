/**
 * MM1 on the MM2 engine, round R6: Node-side inputs of the art generator, read from the user's files under data/ at run time (never committed). Tests and the
 * review sheet script use it; both skip / stop cleanly without the files.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { RETAIL_DIR as MM1_DIR } from '../mm1/remake/node-files.ts';
import { RETAIL_DIR as MM2_DIR } from '../mm2/remake/node-files.ts';
import { decodeImage32 } from '../mm2/image32.ts';
import { haveBoth } from './node-files.ts';
import type { ArtInputs } from './art.ts';
import { parseInes, type NesRom } from '../mm1/nes/rom.ts';
import { readMonsters } from '../mm1/nes/tables.ts';
import { NES_ROM_DIR, NES_ROM_FILE, JP_ROM_DIR, JP_ROM_FILE, EUR_ROM_DIR, EUR_ROM_FILE } from './art-pictures.ts';
import { readJpMonsters, matchAmiga } from '../mm2/snes/jppictures.ts';
import { MM1_MONSTER_COUNT } from './content.ts';

/** R6b: the user's MM1 NES ROM (data/mm1/nes/), or null */
export function nesRom(): NesRom | null {
  const f = resolve('data', NES_ROM_DIR, NES_ROM_FILE);
  return existsSync(f) ? parseInes(new Uint8Array(readFileSync(f))) : null;
}
/** per MM1 monster index, the NES monster's picture id (the NES table is in DOS order), or undefined without the ROM */
export function nesMonsterPictures(rom: NesRom | null): number[] | undefined {
  return rom ? readMonsters(rom).slice(0, MM1_MONSTER_COUNT).map(m => m.picture) : undefined;
}

/** R6c: the user's MM2 JP SNES ROM (data/mm2/snes-jp/), or null */
export function jpRom(): Uint8Array | null {
  const f = resolve('data', JP_ROM_DIR, JP_ROM_FILE);
  return existsSync(f) ? new Uint8Array(readFileSync(f)) : null;
}
/** R6d: the user's MM2 EUR SNES ROM (data/mm2/snes/), or null */
export function eurRom(): Uint8Array | null {
  const f = resolve('data', EUR_ROM_DIR, EUR_ROM_FILE);
  return existsSync(f) ? new Uint8Array(readFileSync(f)) : null;
}
/** the JP monsters as (Amiga picture id, jp value = asset * 16 + palette nibble), or undefined without the ROM */
export function jpMonsterRefs(rom: Uint8Array | null): { picture: number; value: number }[] | undefined {
  return rom ? readJpMonsters(rom).map(m => ({ picture: m.picture, value: m.asset * 16 + (m.rec[13] & 15) })) : undefined;
}
/** per jp value, the Amiga monster records (as indices into monsters.dat) of the JP monsters using it (exact byte match only, matchAmiga) */
export function jpUsers(rom: Uint8Array, amiga: Uint8Array): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const m of readJpMonsters(rom)) {
    const v = m.asset * 16 + (m.rec[13] & 15), a = matchAmiga(m, amiga);
    out.set(v, [...(out.get(v) ?? []), a >= 0 ? a : -1 - m.index]);
  }
  return out;
}

export const haveArtFiles = (): boolean => haveBoth() && ['MONPIX.DTA', 'WALLPIX.DTA'].every(n => existsSync(resolve(MM1_DIR, n))) && existsSync(resolve(MM2_DIR, 'monsters.dat'));
export const mm1File = (n: string): Uint8Array => new Uint8Array(readFileSync(resolve(MM1_DIR, n)));
export const mm2File = (n: string): Uint8Array | null => (existsSync(resolve(MM2_DIR, n)) ? new Uint8Array(readFileSync(resolve(MM2_DIR, n))) : null);

/** the generator's inputs: MM1's MM.EXE, MM2's own monsters.dat, the `NN.anm` present, the `.32` clip layouts */
export function artInputs(): ArtInputs {
  const anm = new Set(readdirSync(MM2_DIR).map(n => /^(\d+)\.anm$/i.exec(n)).filter((m): m is RegExpExecArray => !!m).map(m => Number(m[1])));
  const layouts = new Map<string, string | null>();
  return {
    mm1Exe: mm1File('MM.EXE'),
    mm2Monsters: mm2File('monsters.dat')!,
    nesMonsterPictures: nesMonsterPictures(nesRom()),
    jpMonsters: jpMonsterRefs(jpRom()),
    snesViews: eurRom() !== null,
    jpViews: jpRom() !== null,
    anm,
    layout(file) {
      if (!layouts.has(file)) {
        const b = mm2File(file);
        layouts.set(file, b ? (() => { const im = decodeImage32(b); return `${im.frames.length}:${im.frames.map(f => `${f.width}x${f.height}`).join(',')}`; })() : null);
      }
      return layouts.get(file)!;
    },
  };
}
