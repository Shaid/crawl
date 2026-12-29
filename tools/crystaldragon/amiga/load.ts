/** Node side: one level's scene data from the user's files (data/crystaldragon/amiga/data). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { unSA, unSF } from './codec.ts';
import { exeTables, type CdItems, type CdScene, type CdSets, type CdSet } from './scene.ts';

export const HUNK0 = 0x24; // file offset of hunk 0 data in Crystal_Dragon
export const NAME_LIST = 0x25176; // lowercase .scr names; id = 0x1C + 2*index (+0x41D0..+0x41F8)

export const dataDir = () => resolve('data/crystaldragon/amiga/data');
export const fileName = (id: number) => (id >= 0x100 ? '1' : '') + (id & 0xff).toString(16).padStart(2, '0');
export const levelFileId = (level: number) => level * 9 + 0xcc;
export const readData = (name: string) => new Uint8Array(readFileSync(resolve(dataDir(), name)));
export const readExe = () => readData('Crystal_Dragon').subarray(HUNK0);
export const readLevel = (level: number) => unSF(readData(fileName(levelFileId(level))));

/** .scr name (lowercase) -> file id, from the executable's ordered name list. */
export function readNameIds(hunk0: Uint8Array): Map<string, number> {
  const m = new Map<string, number>();
  let p = NAME_LIST;
  for (let id = 0x1c; id < 0x88; id += 2) {
    let e = p;
    while (hunk0[e] !== 0) e++;
    m.set(Buffer.from(hunk0.subarray(p, e)).toString('latin1').toLowerCase(), id);
    p = e + 1;
  }
  return m;
}

/** the 27 graphic-set names at the head of a level file */
export function slotNames(level: Uint8Array): string[] {
  return Array.from({ length: 27 }, (_, k) => {
    const s = level.subarray(32 * k, 32 * k + 32);
    const e = s.indexOf(0);
    return Buffer.from(s.subarray(0, e < 0 ? 32 : e)).toString('latin1').toLowerCase();
  });
}

const setCache = new Map<number, CdSet>();
export function loadSet(id: number): CdSet {
  let s = setCache.get(id);
  if (!s) { s = { data: unSA(readData(fileName(id))), table: readData(fileName(id + 1)) }; setCache.set(id, s); }
  return s;
}

/** the object block of the new game (file c4), the item graphics (+0x1182A..) and their y positions */
const frameCount = (set: Uint8Array) => ((((set[2]! << 24) | (set[3]! << 16) | (set[4]! << 8) | set[5]!) >>> 0) >>> 2) - 2;

export function loadItems(): CdItems {
  const objects = unSF(readData('c4')).slice(16, 16 + 0x8000);
  return { objects, set: { data: unSA(readData('14')), table: new Uint8Array(0) }, iconFrames: frameCount(unSA(readData('13'))), ypos: readData('15') };
}

export function loadScene(level: number): CdScene {
  const hunk0 = readExe();
  const lv = readLevel(level);
  const names = readNameIds(hunk0);
  const sets: CdSets = slotNames(lv).map((n) => {
    if (!n) return null;
    const id = names.get(n);
    if (id === undefined) throw new Error(`level ${level}: unknown set ${n}`);
    return loadSet(id);
  });
  return { level: lv, sets, exe: exeTables(hunk0) };
}
