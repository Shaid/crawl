#!/usr/bin/env npx tsx
/**
 * Check the .VGA set decoder against the installation's 8-bit bitmaps
 * (res/bits/<SET>/<image>.BMP, twice the size). A bitmap "equals" an image when every
 * second pixel, at one of the four phases, has the same palette index.
 *
 *   npx tsx tools/wizardry7/compare-bmp.ts [dataDir]
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseMazeSet, type Image } from './pictures.ts';
import { setFiles } from './sets.ts';
import { exeReader, readProgram } from './program.ts';

export function readBmp8(bytes: Uint8Array): Image {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = d.getUint32(10, true);
  const width = d.getInt32(18, true);
  const h = d.getInt32(22, true);
  if (d.getUint16(28, true) !== 8 || d.getUint32(30, true) !== 0) throw new Error('bmp: not uncompressed 8-bit');
  const height = Math.abs(h);
  const stride = (width + 3) & ~3;
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = offset + (h > 0 ? height - 1 - y : y) * stride;
    pixels.set(bytes.subarray(row, row + width), y * width);
  }
  return { width, height, pixels };
}

/** Best share of equal pixels over the four phases, or -1 when the sizes do not fit. */
export function similarity(img: Image, bmp: Image): number {
  if (bmp.width !== img.width * 2 || bmp.height !== img.height * 2) return -1;
  let best = 0;
  for (let phase = 0; phase < 4; phase++) {
    let same = 0;
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        if (bmp.pixels[(2 * y + (phase >> 1)) * bmp.width + 2 * x + (phase & 1)] === img.pixels[y * img.width + x]) same++;
      }
    }
    best = Math.max(best, same / img.pixels.length);
  }
  return best;
}

function main(): void {
  const data = resolve(process.argv[2] ?? 'data/wizardry7/gold');
  const total = { images: 0, equal: 0, near: 0, far: 0, size: 0, none: 0 };
  const exe = exeReader(new Uint8Array(readFileSync(resolve(data, 'WIZARD.EXE'))));
  for (const name of setFiles(readProgram(exe))) {
    const set = parseMazeSet(new Uint8Array(readFileSync(resolve(data, `${name}.VGA`))));
    const dir = resolve(data, 'res/bits', name);
    const files = new Map(
      (existsSync(dir) ? readdirSync(dir) : [])
        .filter((f) => /^\d+\.bmp$/i.test(f))
        .map((f) => [Number.parseInt(f, 10), resolve(dir, f)]),
    );
    const notEqual: string[] = [];
    let equal = 0;
    set.images.forEach((img, i) => {
      total.images++;
      const file = files.get(i);
      const score = file ? similarity(img, readBmp8(new Uint8Array(readFileSync(file)))) : null;
      if (score === 1) { equal++; total.equal++; return; }
      if (score === null) { total.none++; notEqual.push(`${i}:no-bmp`); }
      else if (score < 0) { total.size++; notEqual.push(`${i}:size`); }
      else {
        if (score >= 0.95) total.near++; else total.far++;
        notEqual.push(`${i}:${(Math.floor(score * 1000) / 10).toFixed(1)}%`);
      }
    });
    console.log(`${name}: ${equal} of ${set.images.length} equal${notEqual.length ? `; others ${notEqual.join(' ')}` : ''}`);
  }
  console.log(
    `total: ${total.equal} of ${total.images} images equal; ${total.near} at least 95 % of pixels, ` +
      `${total.far} below, ${total.size} of another size, ${total.none} without a bitmap`,
  );
}

if (process.argv[1]?.endsWith('compare-bmp.ts')) main();
