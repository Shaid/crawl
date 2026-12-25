/** The SNES monster pictures from the extracted files, for Node tools and tests (null without `npm run w6:snes:monsters`). */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { MonsterArt, checkIndex } from './monster-art';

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
