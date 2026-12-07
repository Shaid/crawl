/**
 * Might & Magic I NES: extract graphics to build/mm1-nes/ (gitignored, never committed).
 *   npx tsx tools/mm1/nes/extract.ts [rom.nes] [outDir]
 * Writes: chr/sheet-NN.png (raw CHR tile sheets, greyscale), monsters/NN.png, portraits/NN.png,
 * pictures.json (record metadata, no pixels) and index.html (contact sheet).
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { writePNG } from '@seer-project/pipeline';
import { parseInes, decodeTile, CHR_BANK, type NesRom } from './rom.ts';
import { readAreas, readViewBackgrounds, readWallPieces, renderViewBuffer, composeTiles, WALL_TYPES } from './view.ts';
import { exportData } from './export-data.ts';
import { readPictures, renderPicture, MONSTER_TABLE, PORTRAIT_TABLE, MONSTER_FULL_WIDTH_FROM_ID, type Picture } from './pictures.ts';

/** One representative area per CHR tileset (area 0, 10, 5, 11, 14 -> bg banks 4, 8, 12, 16, 20). */
const THEME_AREAS = [0, 10, 5, 11, 14];
const DEFAULT_ROM = 'data/mm1/nes/Might & Magic - Secret of the Inner Sanctum (USA).nes';

function chrSheet(rom: NesRom, sheet: number): { w: number; h: number; data: Uint8Array } {
  // 16 KiB per sheet = 1024 tiles, 16 tiles wide, 64 rows.
  const w = 128;
  const h = 512;
  const data = new Uint8Array(w * h * 4);
  const grey = [0, 85, 170, 255];
  for (let k = 0; k < 1024; k++) {
    const t = decodeTile(rom.chr, sheet * 16 + (k >> 6), k & 63);
    const tx = (k & 15) * 8;
    const ty = (k >> 4) * 8;
    for (let i = 0; i < 64; i++) {
      const o = ((ty + (i >> 3)) * w + tx + (i & 7)) * 4;
      const v = grey[t[i]];
      data[o] = v; data[o + 1] = v; data[o + 2] = v; data[o + 3] = 255;
    }
  }
  return { w, h, data };
}

function savePictures(rom: NesRom, pics: Picture[], dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const p of pics) {
    const img = renderPicture(rom, p);
    writePNG(resolve(dir, `${String(p.id).padStart(2, '0')}.png`), img.data, img.width, img.height);
  }
}

function main(): void {
  const romPath = resolve(process.argv[2] ?? DEFAULT_ROM);
  const out = resolve(process.argv[3] ?? 'build/mm1-nes');
  if (!existsSync(romPath)) {
    console.error(`ROM not found: ${romPath}`);
    process.exit(1);
  }
  const rom = parseInes(readFileSync(romPath));
  if (rom.mapper !== 4 || rom.chr.length !== 256 * CHR_BANK) throw new Error('unexpected ROM layout');
  mkdirSync(resolve(out, 'chr'), { recursive: true });
  for (let s = 0; s < 16; s++) {
    const sh = chrSheet(rom, s);
    writePNG(resolve(out, 'chr', `sheet-${String(s).padStart(2, '0')}.png`), sh.data, sh.w, sh.h);
  }
  const monsters = readPictures(rom, MONSTER_TABLE, { fullWidthFromId: MONSTER_FULL_WIDTH_FROM_ID });
  const portraits = readPictures(rom, PORTRAIT_TABLE, { layout: 'halves' });
  savePictures(rom, monsters, resolve(out, 'monsters'));
  savePictures(rom, portraits, resolve(out, 'portraits'));
  // First-person view art (default theme: area 0's CHR banks and palettes).
  const areas = readAreas(rom);
  const bgs = readViewBackgrounds(rom);
  const pieces = readWallPieces(rom);
  mkdirSync(resolve(out, 'view'), { recursive: true });
  for (const bg of bgs) {
    const img = renderViewBuffer(rom, bg.tiles, bg.attr, areas[0]);
    writePNG(resolve(out, 'view', `bg-${bg.index}.png`), img.data, img.width, img.height);
  }
  for (let t = 0; t < WALL_TYPES; t++) {
    const tp = pieces.filter((p) => p.type === t);
    const sheet = new Uint8Array(1280 * 384 * 4);
    for (const p of tp) {
      const img = renderViewBuffer(rom, composeTiles(bgs[0], [p]), bgs[0].attr, areas[0]);
      const ox = (p.slot % 5) * 256;
      const oy = Math.floor(p.slot / 5) * 96;
      for (let y = 0; y < 96; y++) sheet.set(img.data.subarray(y * 1024, y * 1024 + 1024), ((oy + y) * 1280 + ox) * 4);
    }
    writePNG(resolve(out, 'view', `type-${String(t).padStart(2, '0')}.png`), sheet, 1280, 384);
    // All 20 slots overlaid (z-order not ported) in each of the five CHR tilesets (R2..R5 = banks 4, 8, 12, 16, 20).
    const strip = new Uint8Array(1280 * 96 * 4);
    THEME_AREAS.forEach((ai, k) => {
      const img = renderViewBuffer(rom, composeTiles(bgs[0], tp.slice().reverse()), bgs[0].attr, areas[ai]);
      for (let y = 0; y < 96; y++) strip.set(img.data.subarray(y * 1024, y * 1024 + 1024), (y * 1280 + k * 256) * 4);
    });
    writePNG(resolve(out, 'view', `type-${String(t).padStart(2, '0')}-all.png`), strip, 1280, 96);
  }
  writeFileSync(resolve(out, 'areas.json'), JSON.stringify(areas, null, 1));
  writeFileSync(
    resolve(out, 'view-pieces.json'),
    JSON.stringify(pieces.map((p) => ({ type: p.type, slot: p.slot, src: p.src, col: p.col, row: p.row, w: p.w, h: p.h })), null, 0),
  );
  const meta = (ps: Picture[]) => ps.map((p) => ({ id: p.id, kind: p.kind, addr: p.addr, chrBank: p.chrBank }));
  writeFileSync(resolve(out, 'pictures.json'), JSON.stringify({ monsters: meta(monsters), portraits: meta(portraits) }, null, 1));
  const cell = (dir: string, p: Picture) =>
    `<figure><img src="${dir}/${String(p.id).padStart(2, '0')}.png"><figcaption>${p.id} ${p.kind} bank ${p.chrBank}</figcaption></figure>`;
  const html = `<!doctype html><meta charset="utf-8"><title>MM1 NES graphics</title>
<style>body{background:#222;color:#ccc;font:12px sans-serif}figure{display:inline-block;margin:4px;text-align:center}
img{image-rendering:pixelated;background:#000;width:128px}img.sheet{width:384px}</style>
<h1>Monster pictures (${monsters.length} ids)</h1>${monsters.map((p) => cell('monsters', p)).join('')}
<h1>Portrait / NPC pictures (${portraits.length})</h1>${portraits.map((p) => cell('portraits', p)).join('')}
<h1>View backgrounds (8 selectable, area-0 theme)</h1>${bgs.map((b) => `<figure><img src="view/bg-${b.index}.png"><figcaption>bg ${b.index} @${b.addr.toString(16)}</figcaption></figure>`).join('')}
<h1>Wall pieces per wall type (20 view slots each, drawn alone over bg 0) and all slots overlaid</h1>${Array.from({ length: WALL_TYPES }, (_, t) => `<figure><img class="sheet" style="width:640px" src="view/type-${String(t).padStart(2, '0')}.png"><br><img style="width:1280px" src="view/type-${String(t).padStart(2, '0')}-all.png"><figcaption>type ${t}</figcaption></figure>`).join('')}
<h1>Areas (${areas.length})</h1><pre>${areas.map((a) => `${a.index} ${a.name} banks ${a.bgBanks.join(',')}`).join('\n')}</pre>
<h1>Raw CHR sheets (16 tiles wide, 16 KiB each)</h1>${Array.from({ length: 16 }, (_, s) => `<figure><img class="sheet" src="chr/sheet-${String(s).padStart(2, '0')}.png"><figcaption>sheet ${s}</figcaption></figure>`).join('')}`;
  writeFileSync(resolve(out, 'index.html'), html);
  exportData(rom, out, existsSync(resolve('data/mm1/dosega')) ? resolve('data/mm1/dosega') : null);
  console.log(`monsters ${monsters.length}, portraits ${portraits.length}, CHR sheets 16 -> ${out}`);
}

main();
