/**
 * MM2 SFC (Japan) extractor -> build/mm2-snes-jp/ (gitignored): the 88 decoded picture sheets (greyscale), every monster's picture in its own palette
 * (`monsters/NNN.png`, the primary pose = frame 0 of 4; `sheets/NNN.png` the whole sheet with its 4 frames, greyscale), a contact sheet `monsters-sheet.png`, the raw 4bpp bank sheets of the
 * earlier recon and `summary.json` (counts only). npx tsx tools/mm2/snes/extract-jp.ts [rom.sfc] [outDir]
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { writePNG } from '@seer-project/pipeline';
import { parseHeader, decodeTile4, GREY16 } from './rom.ts';
import { JP_RAW_TILE_BANKS } from './jp.ts';
import { JP_ASSET_COUNT, JP_MONSTER_COUNT, decodeJpPicture, readJpMonsters, jpPalette, jpPoseRgba, jpSheetRgba, jpImageRgba, jpPixels, matchAmiga, type JpPicture } from './jppictures.ts';

const DEFAULT_ROM = 'data/mm2/snes-jp/Might and Magic - Book II (Japan).sfc';
const AMIGA = 'data/mm2/amiga/data/monsters.dat';

function main(): void {
  const romPath = resolve(process.argv[2] ?? DEFAULT_ROM);
  const out = resolve(process.argv[3] ?? 'build/mm2-snes-jp');
  if (!existsSync(romPath)) {
    console.error(`ROM not found: ${romPath}`);
    process.exit(1);
  }
  const rom = new Uint8Array(readFileSync(romPath));
  mkdirSync(resolve(out, 'sheets'), { recursive: true });
  mkdirSync(resolve(out, 'monsters'), { recursive: true });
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
  // every asset sheet, greyscale
  const pics = new Map<number, JpPicture>();
  for (let a = 0; a < JP_ASSET_COUNT; a++) {
    const p = decodeJpPicture(rom, a);
    if (!p) continue;
    pics.set(a, p);
    // monster sheets are 4 frames of square tile blocks (side 4 or 8 tiles); the 82-89 pictures are plain 16-wide tile grids
    const frames = a < 82;
    const r = frames ? jpSheetRgba(p, GREY16, [0, 0, 0]) : jpImageRgba({ ...jpPixels(p) }, GREY16, [0, 0, 0], false);
    writePNG(resolve(out, 'sheets', `${String(a).padStart(2, '0')}.png`), new Uint8Array(r.data.buffer), r.w, r.h);
  }
  // every monster with its own palette; contact sheet of the primary poses
  const mons = readJpMonsters(rom);
  const amiga = existsSync(AMIGA) ? new Uint8Array(readFileSync(AMIGA)) : null;
  const cols = 12, cw = 72, ch = 72, rows = Math.ceil(JP_MONSTER_COUNT / cols);
  const sheet = new Uint8Array(cols * cw * rows * ch * 4);
  let matched = 0;
  for (const m of mons) {
    const p = pics.get(m.asset);
    if (!p) continue;
    const pal = jpPalette(rom, m.palette);
    const r = jpPoseRgba(p, pal, [40, 40, 56], true);
    writePNG(resolve(out, 'monsters', `${String(m.index).padStart(3, '0')}.png`), new Uint8Array(r.data.buffer), r.w, r.h);
    const gx = (m.index % cols) * cw, gy = Math.floor(m.index / cols) * ch;
    for (let y = 0; y < Math.min(r.h, ch); y++) for (let x = 0; x < Math.min(r.w, cw); x++) {
      const s = 4 * (y * r.w + x), d = 4 * ((gy + y) * cols * cw + gx + x);
      sheet.set(r.data.subarray(s, s + 4), d);
    }
    if (amiga && matchAmiga(m, amiga) >= 0) matched++;
  }
  writePNG(resolve(out, 'monsters-sheet.png'), sheet, cols * cw, rows * ch);
  void jpPixels;
  writeFileSync(resolve(out, 'summary.json'), JSON.stringify({ header: parseHeader(rom), rawBanks: JP_RAW_TILE_BANKS, assets: pics.size, monsters: mons.length, amigaMatched: amiga ? matched : null }, null, 1));
  console.log('banks', JP_RAW_TILE_BANKS.length, 'assets', pics.size, 'monsters', mons.length, 'amiga-matched', amiga ? matched : 'n/a');
}

main();
