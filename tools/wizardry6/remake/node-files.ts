/** Node-side file loading for tests and headless runs: the user's retail files from `data/wizardry6/amiga/` as a FileSet, and the walker's generated level files (never committed). */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileSetFromMap, type FileSet } from '../../remake/engine';
import { REQUIRED, parseLevels, type W6Assets } from './engine';

export const RETAIL_DIR = resolve(process.env.W6_DATA ?? 'data/wizardry6/amiga');
export const LEVEL_DIR = resolve('public/assets/wizardry6/amiga/dungeon');
export const haveRetail = (): boolean => Object.keys(REQUIRED).every(n => existsSync(resolve(RETAIL_DIR, n)));
export const haveLevels = (): boolean => Array.from({ length: 14 }, (_, l) => existsSync(resolve(LEVEL_DIR, `level${String(l).padStart(2, '0')}.json`))).every(Boolean);
/** the play screen's optional files (screen.ts, msgwin.ts): fonts, portraits and the top strip's cels */
export const SCREEN_FILES = ['WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA', 'mazedata.ega', 'GRAVEYRD.EGA'];
/** the monster pictures (combat-screen.ts draws them in a fight): MON00..MON63.PIC as the directory names them */
export const monsterPictures = (dir = RETAIL_DIR): string[] => (existsSync(dir) ? readdirSync(dir).filter(n => /^mon\d\d\.pic$/i.test(n)) : []);
/** the required files, plus the screen's files (and the monster pictures) with `screen` when they are there */
export function retailFiles(dir = RETAIL_DIR, screen = false): FileSet {
  const names = [...Object.keys(REQUIRED), ...(screen ? [...SCREEN_FILES.filter(n => existsSync(resolve(dir, n))), ...monsterPictures(dir)] : [])];
  return fileSetFromMap(new Map(names.map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))])));
}
export function loadAssets(withMessages = true): W6Assets {
  const levels = parseLevels(Array.from({ length: 14 }, (_, l) => JSON.parse(readFileSync(resolve(LEVEL_DIR, `level${String(l).padStart(2, '0')}.json`), 'utf8'))));
  let msg: W6Assets['msg'];
  const mf = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
  if (withMessages && existsSync(mf)) {
    const all = (JSON.parse(readFileSync(mf, 'utf8')) as { messages: Record<string, string> }).messages;
    msg = id => all[String(id)];
  }
  return { levels, msg };
}
