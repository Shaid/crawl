/**
 * MM2 SNES (EUR) extractor -> build/mm2-snes/ (gitignored; never committed).
 *   npx tsx tools/mm2/snes/extract.ts [rom.sfc] [outDir]
 * Writes monsters/NN.png (frame strips), monsters-sheet.png, view/NN.png (greyscale pieces), view-sheet.png,
 * screen.png (the game's own first-person town screen, run on the 65816 harness), summary.json (counts only).
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { writePNG } from '@seer-project/pipeline';
import { parseHeader, GREY16, toRgba, readPalette, type Indexed, type Rgb } from './rom.ts';
import { countPictures, readPicture, composeFrame } from './pictures.ts';
import { readViewPieces, pieceValid, renderPiece } from './view.ts';
import { boot, screenshot } from './harness.ts';

const DEFAULT_ROM = 'data/mm2/snes/Might and Magic II (Europe).sfc';

interface Img {
  w: number;
  h: number;
  data: Uint8Array;
}

function sheet(items: Img[], width: number, gap = 4): Img {
  let x = 0;
  let y = 0;
  let rowH = 0;
  const place: Array<[number, number]> = [];
  for (const it of items) {
    if (x + it.w > width) {
      x = 0;
      y += rowH + gap;
      rowH = 0;
    }
    place.push([x, y]);
    x += it.w + gap;
    rowH = Math.max(rowH, it.h);
  }
  const h = y + rowH;
  const data = new Uint8Array(width * h * 4);
  for (let i = 0; i < width * h; i++) data[i * 4 + 3] = 255;
  items.forEach((it, k) => {
    const [px, py] = place[k];
    for (let r = 0; r < it.h; r++) for (let c = 0; c < it.w; c++) {
      const s = (r * it.w + c) * 4;
      const d = ((py + r) * width + px + c) * 4;
      if (it.data[s + 3]) data.set(it.data.subarray(s, s + 4), d);
    }
  });
  return { w: width, h, data };
}

function strip(imgs: Indexed[], pal: Rgb[]): Img {
  const w = imgs.reduce((a, i) => a + i.width + 4, 0);
  const h = Math.max(...imgs.map((i) => i.height));
  const data = new Uint8Array(w * h * 4);
  let x = 0;
  for (const im of imgs) {
    const rgba = toRgba(im, pal, true);
    for (let r = 0; r < im.height; r++) for (let c = 0; c < im.width; c++) {
      const s = (r * im.width + c) * 4;
      if (rgba[s + 3]) data.set(rgba.subarray(s, s + 4), (r * w + x + c) * 4);
    }
    x += im.width + 4;
  }
  return { w, h, data };
}

function main(): void {
  const romPath = resolve(process.argv[2] ?? DEFAULT_ROM);
  const out = resolve(process.argv[3] ?? 'build/mm2-snes');
  if (!existsSync(romPath)) {
    console.error(`ROM not found: ${romPath}`);
    process.exit(1);
  }
  const rom = new Uint8Array(readFileSync(romPath));
  const hdr = parseHeader(rom);
  mkdirSync(resolve(out, 'monsters'), { recursive: true });
  mkdirSync(resolve(out, 'view'), { recursive: true });

  const n = countPictures(rom);
  const strips: Img[] = [];
  for (let id = 1; id <= n; id++) {
    const p = readPicture(rom, id);
    const frames = p.frames.map((_, k) => composeFrame(rom, p, k));
    const s = strip(frames, p.palette);
    writePNG(resolve(out, 'monsters', `${String(id).padStart(2, '0')}.png`), s.data, s.w, s.h);
    // the sheet shows the composed frame with most opaque pixels (frame 0 alone has holes where the face/mouth patches go)
    const opaque = frames.map((f) => f.px.reduce((a, v) => a + (v ? 1 : 0), 0));
    strips.push(strip([frames[opaque.indexOf(Math.max(...opaque))]], p.palette));
  }
  const ms = sheet(strips, 1024);
  writePNG(resolve(out, 'monsters-sheet.png'), ms.data, ms.w, ms.h);

  const pieces = readViewPieces(rom).filter(pieceValid);
  const grey = GREY16;
  const pics: Img[] = [];
  pieces.forEach((p, i) => {
    const im = renderPiece(rom, p);
    const rgba = toRgba(im, grey, false);
    writePNG(resolve(out, 'view', `${String(i).padStart(3, '0')}.png`), rgba, im.width, im.height);
    pics.push({ w: im.width, h: im.height, data: rgba });
  });
  const vs = sheet(pics, 1024);
  writePNG(resolve(out, 'view-sheet.png'), vs.data, vs.w, vs.h);

  const { bus } = boot(rom);
  const shot = screenshot(bus);
  writePNG(resolve(out, 'screen.png'), shot.data, shot.w, shot.h);
  void readPalette;

  writeFileSync(
    resolve(out, 'summary.json'),
    JSON.stringify({ header: hdr, pictures: n, viewPieces: pieces.length }, null, 1),
  );
  console.log(`pictures ${n}, view pieces ${pieces.length}, header ${hdr.title} checksumOk=${hdr.checksumOk}`);
}

main();
