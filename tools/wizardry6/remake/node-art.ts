/** The SNES monster pictures from the extracted files, for Node tools and tests (null without `npm run w6:snes:monsters`). */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { MonsterArt, checkIndex } from './monster-art';
import { SnesWalls, wallPalettes } from './snes-walls';
import { extractPoolIndices, type LevelPalettesFile, type MazeWindowsFile, type Palette16, type ViewPiecesFile } from '../snes/view-model';

export const ART_DIR = resolve('public/assets/wizardry6/snes/monsters');
export function snesArt(): MonsterArt | null {
  const f = resolve(ART_DIR, 'index.json');
  if (!existsSync(f)) return null;
  const art = new MonsterArt(checkIndex(JSON.parse(readFileSync(f, 'utf8'))), async r => {
    const p = PNG.sync.read(readFileSync(resolve(ART_DIR, `${r}.png`)));
    return { width: p.width, height: p.height, px: Uint8Array.from({ length: p.width * p.height }, (_, i) => p.data[4 * i]!) };
  });
  art.on = true;
  return art;
}

const SNES_DIR = resolve('public/assets/wizardry6/snes');
/** the SNES walls likewise (`npm run w6:snes:view`, `npm run w6:snes:windows`) */
export function snesWalls(): SnesWalls | null {
  const j = <T>(f: string): T => JSON.parse(readFileSync(resolve(SNES_DIR, f), 'utf8')) as T;
  if (!['dungeon/maze-windows.json', 'dungeon/view-pieces.json', 'dungeon/level-palettes.json'].every(f => existsSync(resolve(SNES_DIR, f)))) return null;
  const pieces = j<ViewPiecesFile>('dungeon/view-pieces.json'), palettes = j<LevelPalettesFile>('dungeon/level-palettes.json'), p = PNG.sync.read(readFileSync(resolve(SNES_DIR, 'dungeon', pieces.poolAtlas)));
  const colours = new Map(wallPalettes(palettes).filter(g => existsSync(resolve(SNES_DIR, `palettes/dungeon-region-${g}.json`))).map((g): [number, Palette16] => [g, j<{ colors: Palette16 }>(`palettes/dungeon-region-${g}.json`).colors]));
  return new SnesWalls({ windows: j<MazeWindowsFile>('dungeon/maze-windows.json'), pieces, palettes, colours, pool: extractPoolIndices(p.data, p.width, p.height), poolW: p.width });
}
