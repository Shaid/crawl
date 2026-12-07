/**
 * MM2 SFC (Japan) recon -> build/mm2-snes-jp/ (gitignored): raw 4bpp tile sheets of the picture banks
 * (greyscale) and summary.json. npx tsx tools/mm2/snes/extract-jp.ts [rom.sfc] [outDir]
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { writePNG } from '@seer-project/pipeline';
import { parseHeader, decodeTile4 } from './rom.ts';
import { JP_RAW_TILE_BANKS } from './jp.ts';

const DEFAULT_ROM = 'data/mm2/snes-jp/Might and Magic - Book II (Japan).sfc';

function main(): void {
  const romPath = resolve(process.argv[2] ?? DEFAULT_ROM);
  const out = resolve(process.argv[3] ?? 'build/mm2-snes-jp');
  if (!existsSync(romPath)) {
    console.error(`ROM not found: ${romPath}`);
    process.exit(1);
  }
  const rom = new Uint8Array(readFileSync(romPath));
  mkdirSync(out, { recursive: true });
  for (const bank of JP_RAW_TILE_BANKS) {
    const cols = 16;
    const n = 0x8000 / 32;
    const w = cols * 8;
    const h = (n / cols) * 8;
    const rgba = new Uint8Array(w * h * 4);
    for (let t = 0; t < n; t++) {
      const px = decodeTile4(rom, bank * 0x8000 + t * 32);
      for (let i = 0; i < 64; i++) {
        const o = (((t / cols) | 0) * 8 + (i >> 3)) * w + (t % cols) * 8 + (i & 7);
        rgba[o * 4] = rgba[o * 4 + 1] = rgba[o * 4 + 2] = px[i] * 17;
        rgba[o * 4 + 3] = 255;
      }
    }
    writePNG(resolve(out, `bank-${bank.toString(16).padStart(2, '0')}.png`), rgba, w, h);
  }
  writeFileSync(resolve(out, 'summary.json'), JSON.stringify({ header: parseHeader(rom), rawBanks: JP_RAW_TILE_BANKS }, null, 1));
  console.log('banks', JP_RAW_TILE_BANKS.length);
}

main();
