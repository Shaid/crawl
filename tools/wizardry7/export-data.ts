#!/usr/bin/env npx tsx
/**
 * Export Wizardry 7 Gold's pictures and maps from the user's files.
 *
 *   npx tsx tools/wizardry7/export-data.ts [dataDir] [outDir]
 *
 * Writes (gitignored) public/assets/wizardry7/pc/: maps.json, the palette and the set /
 * picture files the walker reads, PNG previews under images/, and what the view walk
 * needs from the scenario and the program (walk/).
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { writePNG } from '@seer-project/pipeline';
import { parseMazeSet, parsePalette, parsePic, parseScreen, toRgba, type Image, type Rgb } from './pictures.ts';
import { parseLevel, sectionTable, usedBlocks } from './maze.ts';
import { setFiles } from './sets.ts';
import { exeReader, levelType, readProgram, SHADE_LIMIT_VA } from './program.ts';
import { walkTables } from './setup.ts';
import { readSquareProgram } from './squares-program.ts';

/** Pack images into rows no wider than 1024 and write one PNG. */
function sheet(images: Image[], palette: Rgb[], file: string): void {
  const places: Array<{ img: Image; x: number; y: number }> = [];
  let x = 0, y = 0, rowH = 0, width = 1;
  for (const img of images) {
    if (x && x + img.width > 1024) { y += rowH + 2; x = 0; rowH = 0; }
    places.push({ img, x, y });
    x += img.width + 2;
    width = Math.max(width, x);
    rowH = Math.max(rowH, img.height);
  }
  const height = Math.max(1, y + rowH);
  const out = new Uint8Array(width * height * 4);
  for (const p of places) {
    const rgba = toRgba(p.img, palette);
    for (let row = 0; row < p.img.height; row++) {
      out.set(rgba.subarray(row * p.img.width * 4, (row + 1) * p.img.width * 4), ((p.y + row) * width + p.x) * 4);
    }
  }
  writePNG(file, out, width, height);
}

function main(): void {
  const data = resolve(process.argv[2] ?? 'data/wizardry7/gold');
  const out = resolve(process.argv[3] ?? 'public/assets/wizardry7/pc');
  mkdirSync(resolve(out, 'images'), { recursive: true });
  mkdirSync(resolve(out, 'files'), { recursive: true });
  const read = (name: string): Uint8Array => new Uint8Array(readFileSync(resolve(data, name)));
  const copy = (name: string): void => copyFileSync(resolve(data, name), resolve(out, 'files', name));

  const palette = parsePalette(read('PALETTE.DEF'));
  copy('PALETTE.DEF');
  const exe = exeReader(read('WIZARD.EXE'));
  const program = readProgram(exe);
  const sets = setFiles(program);
  for (const name of sets) {
    const set = parseMazeSet(read(`${name}.VGA`));
    copy(`${name}.VGA`);
    sheet(set.images, palette, resolve(out, 'images', `${name}.png`));
  }

  // the Windows program's bitmaps of the same sets, where the installation has them
  const bits = resolve(data, 'res/bits');
  const bitmaps: Record<string, number[]> = {};
  for (const name of existsSync(bits) ? sets : []) {
    const dir = readdirSync(bits).find((d) => d.toUpperCase() === name.toUpperCase());
    if (!dir) continue;
    mkdirSync(resolve(out, 'files/bits', name), { recursive: true });
    bitmaps[name] = [];
    for (const file of readdirSync(resolve(bits, dir))) {
      const n = /^(\d+)\.bmp$/i.exec(file)?.[1];
      if (n === undefined) continue;
      copyFileSync(resolve(bits, dir, file), resolve(out, 'files/bits', name, `${Number(n)}.bmp`));
      bitmaps[name].push(Number(n));
    }
  }
  writeFileSync(resolve(out, 'files/bits.json'), JSON.stringify(bitmaps));

  let decoded = 0;
  const skipped: string[] = [];
  for (const name of readdirSync(data).filter((f) => /^MON\d\d\.PIC$/.test(f)).sort()) {
    copy(name); // all of them: the walker asks for whatever a level loads
    const frames = parsePic(read(name));
    if (!frames) { skipped.push(name); continue; }
    decoded++;
    sheet(frames, palette, resolve(out, 'images', `${name.slice(0, 5)}.png`));
  }

  let screens = 0;
  for (const name of readdirSync(data).filter((f) => /SCR?N.*\.VGA$/.test(f)).sort()) {
    const bytes = read(name);
    if (bytes.length !== 64000) continue;
    sheet([parseScreen(bytes)], palette, resolve(out, 'images', `${name.replace('.VGA', '')}.png`));
    screens++;
  }

  const sections = sectionTable(read('MASTER.HDR'));
  const scenario = read('SCENARIO.GLD');
  const maze = sections[2]!;
  const levels = Array.from({ length: maze.count }, (_, id) => {
    const level = parseLevel(scenario.subarray(maze.offset + id * maze.size, maze.offset + (id + 1) * maze.size));
    return {
      id,
      blocks: usedBlocks(level),
      originX: [...level.originX],
      originY: [...level.originY],
      wallNorth: [...level.wallNorth],
      wallEast: [...level.wallEast],
      feature: [...level.feature],
      featureDir: [...level.featureDir],
    };
  });
  writeFileSync(resolve(out, 'maps.json'), JSON.stringify({ levels }));
  const bytesOf = (i: number): Uint8Array => {
    const s = sections[i]!;
    return scenario.subarray(s.offset, s.offset + s.size * s.count);
  };
  mkdirSync(resolve(out, 'walk'), { recursive: true });
  writeFileSync(resolve(out, 'walk/maze.bin'), bytesOf(2));
  writeFileSync(resolve(out, 'walk/pictures.bin'), bytesOf(8));
  // the square records, what their rules need from the program, and the text they show
  writeFileSync(resolve(out, 'walk/spec.bin'), bytesOf(3));
  writeFileSync(resolve(out, 'walk/squares.json'), JSON.stringify(readSquareProgram(exe)));
  copy('MSG.HDR');
  copy('MSG.GLD');
  writeFileSync(resolve(out, 'walk/tables.bin'), walkTables(exe));
  writeFileSync(resolve(out, 'walk/program.json'), JSON.stringify(program));
  writeFileSync(resolve(out, 'walk/shade-limit.bin'), exe(SHADE_LIMIT_VA, 256));
  writeFileSync(resolve(out, 'walk/levels.json'), JSON.stringify(Array.from({ length: maze.count }, (_, id) => levelType(exe, id))));
  console.log(
    `${sets.length} environment sets, ${decoded} monster pictures (${skipped.length} not decoded: ${skipped.join(' ')}), ` +
      `${screens} screens, ${levels.length} level maps -> ${out}`,
  );
}

main();
