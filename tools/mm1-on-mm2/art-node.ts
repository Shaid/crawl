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
