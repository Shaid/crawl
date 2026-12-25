/**
 * Abandoned Places 1 (Amiga): monster and floor-item atlases, cut with the engine's own frame tables.
 *   npx tsx tools/abandonedplaces/amiga/export-sprites.ts
 * A frame is 4 colour planes then 1 mask plane, each `w` bytes x `h` rows (blit 0xD740).
 *  - `monsterN` (22,040 B): frame f at long 0xB8FE[f], shape 0xBFA0[f], size bytes 0xBFB6[shape]
 *    (routine 0xBEB8). Frames 0..21 cover the file with no gap; entry 22 is a 4-row dummy.
 *  - `item` (54 x 1,330 B): per item six sizes, offsets 0xB2C8, sizes 0xBEA0. They cover 1,330 exactly.
 * Output: public/assets/abandonedplaces/amiga/sprites/ (gitignored).
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { writePNG } from '@seer-project/pipeline';
import { shelfPack } from '@seer-project/core';
import { assetDir, manifestEntry, writeJson, writeManifest, writePlatformIndex, type ManifestEntry } from '../../shared/asset-paths.ts';
import { unpackAll } from '../unpack.ts';
import { decodeTables, paletteRGB } from './view-model.ts';
import { readTables } from './export-walker.ts';
import type { Tables } from './draw.ts';

const GAME = 'abandonedplaces';
const PLATFORM = 'amiga';
export interface Frame { name: string; off: number; w: number; h: number }

export function monsterFrames(t: Tables): Frame[] {
  return Array.from({ length: 22 }, (_, f) => {
    const s = t.u8(0xbfa0 + f);
    return { name: `f${f}`, off: t.u32(0xb8fe + f * 4), w: t.u8(0xbfb6 + s * 2), h: t.u8(0xbfb6 + s * 2 + 1) };
  });
}
export function itemFrames(t: Tables, item: number): Frame[] {
  return Array.from({ length: 6 }, (_, k) => ({
    name: `i${item}.${k}`, off: item * 0x532 + t.u32(0xb2c8 + k * 4), w: t.u16(0xbea0 + k * 4), h: t.u16(0xbea0 + k * 4 + 2),
  }));
}

export function decodeFrame(file: Uint8Array, f: Frame, pal: [number, number, number][]): Uint8Array {
  const rgba = new Uint8Array(f.w * 8 * f.h * 4), sz = f.w * f.h;
  for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w * 8; x++) {
    const bi = f.off + y * f.w + (x >> 3), bit = 0x80 >> (x & 7);
    if (!(file[bi + 4 * sz] & bit)) continue;
    let c = 0;
    for (let p = 0; p < 4; p++) if (file[bi + p * sz] & bit) c |= 1 << p;
    rgba.set([...pal[c], 255], (y * f.w * 8 + x) * 4);
  }
  return rgba;
}

function atlas(name: string, file: Uint8Array, frames: Frame[], pal: [number, number, number][], out: string): ManifestEntry {
  const packed = shelfPack(frames.map((f) => ({ name: f.name, width: f.w * 8, height: f.h })), 512);
  const px = new Uint8Array(packed.width * packed.height * 4);
  const json = packed.frames.map((slot) => {
    const f = frames.find((x) => x.name === slot.name)!;
    const img = decodeFrame(file, f, pal), w = f.w * 8;
    for (let y = 0; y < f.h; y++) px.set(img.subarray(y * w * 4, (y + 1) * w * 4), ((slot.y + y) * packed.width + slot.x) * 4);
    return { name: f.name, x: slot.x, y: slot.y, w, h: f.h };
  });
  void writePNG(resolve(out, `${name}.png`), px, packed.width, packed.height);
  writeJson(resolve(out, `${name}.json`), { frames: json, width: packed.width, height: packed.height });
  return manifestEntry(`sprites/${name}`, json.length, true);
}

export function exportSprites(): { atlases: number; frames: number } {
  const { dir: cache } = unpackAll(GAME);
  const module = readTables(new Uint8Array(readFileSync(resolve(cache, 'module'))));
  const t = decodeTables(module), pal = paletteRGB(module.palette);
  const out = assetDir('sprites', GAME, PLATFORM);
  mkdirSync(out, { recursive: true });
  const entries: ManifestEntry[] = [];
  for (let n = 1; n <= 38; n++) {
    const p = resolve(cache, `monster${n}`);
    if (existsSync(p)) entries.push(atlas(`monster${n}`, new Uint8Array(readFileSync(p)), monsterFrames(t), pal, out));
  }
  const items = new Uint8Array(readFileSync(resolve(cache, 'item')));
  entries.push(atlas('items', items, Array.from({ length: items.length / 0x532 }, (_, i) => itemFrames(t, i)).flat(), pal, out));
  writeManifest(entries, GAME, PLATFORM);
  writePlatformIndex([{ game: GAME, platform: PLATFORM }]);
  return { atlases: entries.length, frames: entries.reduce((s, e) => s + e.sprites, 0) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = exportSprites();
  console.log(`${GAME}/${PLATFORM}: ${r.atlases} atlases, ${r.frames} frames`);
}
