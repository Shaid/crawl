/**
 * Perihelion (Amiga): pictures, portraits, overhead tilesets / maps -> public/assets/perihelion/amiga/.
 *   npx tsx tools/perihelion/amiga/export-pictures.ts
 * All in the in-game palette $E7BDE, the only colour table loaded while these are on screen.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { assetDir, manifestEntry, writeJson, writeManifest, type ManifestEntry } from '../../shared/asset-paths.ts';
import { MainProgram, dataDir, readPalette } from './exe.ts';
import { paletteRGB } from './view-model.ts';
import {
  composeMap, loadFiles, locationPicture, locationPictureRecords, overheadMaps, portrait, portraitRecords,
  tileset, tilesetRecords, TILE, type Bitmap,
} from './pictures.ts';

const GAME = 'perihelion';
const PLATFORM = 'amiga';

function png(path: string, b: Bitmap, pal: Array<[number, number, number]>) {
  const out = new PNG({ width: b.w, height: b.h });
  for (let i = 0; i < b.px.length; i++) out.data.set([...pal[b.px[i]!]!, 255], i * 4);
  writeFileSync(path, PNG.sync.write(out));
}

/** lay equal-sized frames out in a grid and name them */
function atlas(frames: Array<{ name: string; bm: Bitmap }>, cols: number) {
  const { w, h } = frames[0]!.bm;
  const W = cols * w, H = Math.ceil(frames.length / cols) * h;
  const px = new Uint8Array(W * H);
  const rects = frames.map((f, i) => {
    const x = (i % cols) * w, y = Math.floor(i / cols) * h;
    for (let r = 0; r < h; r++) px.set(f.bm.px.subarray(r * w, (r + 1) * w), (y + r) * W + x);
    return { name: f.name, x, y, w, h };
  });
  return { image: { w: W, h: H, px }, json: { frames: rects, width: W, height: H } };
}

export function exportPictures(dir = dataDir()) {
  const p = MainProgram.load(dir);
  const { names, file } = loadFiles(dir);
  const pal = paletteRGB(readPalette(p));
  const entries: ManifestEntry[] = [];
  writeJson(resolve(assetDir('palettes', GAME, PLATFORM), 'game.json'), { colors: pal.map(([r, g, b]) => ({ r, g, b })) });

  const screens = assetDir('screens', GAME, PLATFORM);
  const locations = locationPictureRecords(p);
  locations.forEach((rec, i) => png(resolve(screens, `location-${i + 1}.png`), locationPicture(file(rec)), pal));
  entries.push({ ...manifestEntry('screens/location-1', 1, true) });

  const sprites = assetDir('sprites', GAME, PLATFORM);
  const ports = portraitRecords(dir);
  const pa = atlas(ports.map((rec) => ({ name: `portrait-${names[rec]}`, bm: portrait(file(rec)) })), 8);
  png(resolve(sprites, 'portraits.png'), pa.image, pal);
  writeJson(resolve(sprites, 'portraits.json'), pa.json);
  entries.push(manifestEntry('sprites/portraits', ports.length, true));

  const textures = assetDir('textures', GAME, PLATFORM);
  const sets = tilesetRecords(p).map((rec, i) => {
    const tiles = tileset(file(rec));
    const a = atlas(tiles.map((bm, k) => ({ name: `tile-${k}`, bm })), 16);
    png(resolve(textures, `tileset-${i + 1}.png`), a.image, pal);
    writeJson(resolve(textures, `tileset-${i + 1}.json`), a.json);
    entries.push(manifestEntry(`textures/tileset-${i + 1}`, tiles.length, true));
    return tiles;
  });

  const maps = overheadMaps(p, dir);
  for (const m of maps) png(resolve(screens, `overhead-${m.record.toString(16).padStart(2, '0')}.png`), composeMap(m, sets[m.location - 1]!), pal);
  writeJson(resolve(assetDir('data', GAME, PLATFORM), 'overhead.json'), { tile: TILE, width: 40, height: 40, maps }, false);
  writeManifest(entries, GAME, PLATFORM);
  return { locations: locations.length, portraits: ports.length, tilesets: sets.length, maps: maps.length };
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(exportPictures());
