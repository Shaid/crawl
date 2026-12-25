/** Writes the Krynn titles' sprites and pictures as one frame strip per entry. */
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { readBinary, writeJson, writePNG } from '@seer-project/pipeline';
import { amiga12ToRGB } from './amiga-planar.ts';
import { assetDir, manifestEntry, writeManifest } from './asset-paths.ts';
import { decodeKrynnPicture, readKrynnPictureDirectory } from './goldbox-krynn-pic.ts';

export async function exportKrynnPictures(
  game: string,
  dataDir: string,
  /** `transparent` is the colour the game's mask routine is given for sprites. */
  options: { transparent: number; spritesAreDeltas: boolean },
): Promise<void> {
  const outDir = assetDir('sprites', game, 'amiga');
  const names: Array<{ name: string; frames: number }> = [];
  const files = readdirSync(dataDir).filter((f) => /^(sprit|pic)\d\.daa$/i.test(f)).sort();
  for (const file of files) {
    const sprite = /^sprit/i.test(file);
    const data = readBinary(resolve(dataDir, file));
    for (const entry of readKrynnPictureDirectory(data)) {
      const picture = decodeKrynnPicture(entry.id, entry.data, !sprite || options.spritesAreDeltas);
      const { width, height, frames } = picture;
      const rgba = new Uint8Array(width * frames.length * height * 4);
      const colours = picture.palette.map((w) => amiga12ToRGB(w));
      frames.forEach((indices, f) => {
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const index = indices[y * width + x];
            const o = (y * width * frames.length + f * width + x) * 4;
            rgba.set(colours[index], o);
            rgba[o + 3] = sprite && index === options.transparent ? 0 : 255;
          }
        }
      });
      const stem = `${file.toLowerCase().replace('.daa', '')}-${String(entry.id).padStart(3, '0')}`;
      await writePNG(resolve(outDir, `${stem}.png`), rgba, width * frames.length, height);
      writeJson(resolve(outDir, `${stem}.json`), {
        width: width * frames.length,
        height,
        frames: frames.map((_, f) => ({ name: `${stem}-${f}`, x: f * width, y: 0, w: width, h: height })),
        frameWords: picture.frameWords,
      });
      names.push({ name: `sprites/${stem}`, frames: frames.length });
    }
  }
  writeManifest(names.map((n) => manifestEntry(n.name, n.frames)), game, 'amiga');
  console.log(`sprites and pictures: ${names.length} entries from ${files.join(', ')}`);
}
