/** Node-side file loading for tests and headless runs: the user's retail files from `data/mm1/dosega/` as a FileSet (never committed). */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileSetFromMap, type FileSet } from '../../remake/engine';
import { REQUIRED } from './engine';

export const RETAIL_DIR = resolve(process.env.MM1_DATA_DIR ?? 'data/mm1/dosega');
export const haveRetail = (): boolean => Object.keys(REQUIRED).every(n => existsSync(resolve(RETAIL_DIR, n)));
export function retailFiles(dir = RETAIL_DIR): FileSet {
  const names = [...Object.keys(REQUIRED), ...readdirSync(dir).filter(n => n.endsWith('.OVR') || n === 'WALLPIX.DTA' || n === 'MONPIX.DTA' || /^SCREEN\d$/.test(n))];
  return fileSetFromMap(new Map(names.map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))])));
}
