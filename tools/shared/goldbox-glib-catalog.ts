/**
 * Walk every GLIB file of one title: a catalog of counts and sizes
 * (`data/glib-catalog.json`, no contents) and every TILE image as PNG
 * (`sprites/glib-<file>[-<id>].{png,json}`, gitignored output).
 */
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readBinary, writeJson, writePNG } from '@seer-project/pipeline';
import { assetDir, manifestEntry, writeManifest, type ManifestEntry } from './asset-paths.ts';
import { decodeGlibIndex, parseGlibContainer, type GlibContainer } from './goldbox-glib.ts';
import { decompressGlibBlock, loadGlibFile } from './goldbox-glib-codecs.ts';
import { decodeGlibImage, isGlibPaletteBlock, readGlibPalette, type GlibImage } from './goldbox-glib-image.ts';

export interface GlibLeaf {
  /** Ids from the outer container down (index ids, else block positions). */
  path: number[];
  data: Uint8Array;
  /** Content tag of the innermost container. */
  tag: string;
}

/** All leaf blocks of a GLIB file, descending into nested containers. */
export function glibLeaves(file: Uint8Array): { tag: string; leaves: GlibLeaf[] } {
  const loaded = loadGlibFile(file);
  const leaves: GlibLeaf[] = [];
  const walk = (data: Uint8Array, container: GlibContainer, path: number[]) => {
    const index = container.hasIndex ? decodeGlibIndex(data, container) : null;
    const nests = container.tag === 'GLIB' || container.tag === 'HLIB';
    container.blocks.forEach((block, i) => {
      if (index && i === 0) return;
      const id = index?.find((e) => e.blockIndex === i)?.id ?? i - (index ? 1 : 0);
      if (nests) {
        // Some record files (Item, MonCha, ...) carry the GLIB tag over plain
        // records, so a block that is not a container is a leaf.
        let inner: Uint8Array | null = null;
        try {
          const body = decompressGlibBlock(data, block);
          if (body.length >= 16 && String.fromCharCode(...body.subarray(0, 4)) === 'GLIB') inner = body;
        } catch {
          inner = null;
        }
        if (inner) return walk(inner, parseGlibContainer(inner, 0), [...path, id]);
      }
      leaves.push({ path: [...path, id], data: data.subarray(block.start, block.end), tag: container.tag });
    });
  };
  walk(loaded.data, loaded.container, []);
  return { tag: loaded.container.tag, leaves };
}

const walkFiles = (dir: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walkFiles(join(dir, f)) : [join(dir, f)]));

const tally = (values: Array<string | number>): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
};

/** Colours for images whose container has no palette block: placeholder only. */
function placeholderPalette(): Array<[number, number, number]> {
  const ega = [0x000, 0x00a, 0x0a0, 0x0aa, 0xa00, 0xa0a, 0xa50, 0xaaa, 0x555, 0x55f, 0x5f5, 0x5ff, 0xf55, 0xf5f, 0xff5, 0xfff];
  return Array.from({ length: 32 }, (_, i) =>
    i < 16
      ? [((ega[i] >> 8) & 15) * 17, ((ega[i] >> 4) & 15) * 17, (ega[i] & 15) * 17]
      : [(i - 16) * 17, (i - 16) * 17, (i - 16) * 17],
  );
}

async function writeStrip(
  path: string,
  stem: string,
  images: Array<{ image: GlibImage; palette: Array<[number, number, number]> }>,
): Promise<void> {
  const columns = Math.ceil(Math.sqrt(images.length));
  const cellW = Math.max(...images.map((i) => i.image.width));
  const cellH = Math.max(...images.map((i) => i.image.height));
  const width = columns * cellW;
  const height = Math.ceil(images.length / columns) * cellH;
  const rgba = new Uint8Array(width * height * 4);
  const frames = images.map(({ image, palette }, n) => {
    const ox = (n % columns) * cellW;
    const oy = Math.floor(n / columns) * cellH;
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        const index = image.pixels[y * image.width + x];
        if (index < 0) continue;
        const o = ((oy + y) * width + ox + x) * 4;
        rgba.set(palette[index], o);
        rgba[o + 3] = 255;
      }
    }
    return { name: `${stem}-${n}`, x: ox, y: oy, w: image.width, h: image.height, hotX: image.hotX, hotY: image.hotY };
  });
  await writePNG(path + '.png', rgba, width, height);
  writeJson(path + '.json', { width, height, frames });
}

function writeWav(path: string, rate: number, signed: Uint8Array): void {
  const out = Buffer.alloc(44 + signed.length);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + signed.length, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate, 28);
  out.writeUInt16LE(1, 32);
  out.writeUInt16LE(8, 34);
  out.write('data', 36);
  out.writeUInt32LE(signed.length, 40);
  for (let i = 0; i < signed.length; i++) out[44 + i] = signed[i] ^ 0x80;
  writeFileSync(path, out);
}

export async function exportGlibCatalog(game: string, dataDir: string): Promise<void> {
  const outDir = assetDir('sprites', game, 'amiga');
  const catalog: Record<string, unknown> = {};
  const manifest: ManifestEntry[] = [];
  let decoded = 0;
  let failed = 0;
  for (const path of walkFiles(dataDir).filter((f) => /\.(glb|tlb)$/i.test(f))) {
    const name = path.slice(dataDir.length + 1);
    const stem = 'glib-' + name.toLowerCase().replace(/^.*\//, '').replace(/\./g, '-');
    const { tag, leaves } = glibLeaves(readBinary(path));
    const record: Record<string, unknown> = {
      tag,
      blocks: leaves.length,
      ids: new Set(leaves.map((l) => l.path[0])).size,
      sizes: tally(leaves.map((l) => l.data.length)),
    };
    // Images, grouped by everything but the last path element when nested.
    const groups = new Map<string, Array<{ image: GlibImage; palette: Array<[number, number, number]> }>>();
    const geometry: string[] = [];
    const errors: string[] = [];
    let palettes = 0;
    let empties = 0;
    let notImages = 0;
    let palette = placeholderPalette();
    let group = '';
    for (const leaf of leaves) {
      if (leaf.tag !== 'TILE') continue;
      const key = leaf.path.length > 1 ? `-${String(leaf.path[0]).padStart(3, '0')}` : '';
      if (key !== group) {
        group = key;
        palette = placeholderPalette();
      }
      if (isGlibPaletteBlock(leaf.data)) {
        palette = readGlibPalette(leaf.data);
        palettes++;
        continue;
      }
      if (leaf.data.length === 8) {
        empties++;
        continue;
      }
      // Treasures' Luck.glb carries the TILE tag over text.
      if (((leaf.data[0] << 8) | leaf.data[1]) > 512) {
        notImages++;
        continue;
      }
      try {
        const image = decodeGlibImage(leaf.data);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push({ image, palette });
        geometry.push(`${image.width}x${image.height} ${image.planes}p${image.masked ? '+mask' : ''}${image.packed ? ' packed' : ''}`);
        decoded++;
      } catch (e) {
        errors.push(`${leaf.path.join('/')}: ${(e as Error).message}`);
        failed++;
      }
    }
    if (empties) record.emptyImages = empties;
    if (notImages) record.notImages = notImages;
    if (geometry.length || palettes || errors.length) {
      record.images = geometry.length;
      record.geometry = tally(geometry);
      record.paletteBlocks = palettes;
      if (errors.length) record.undecoded = errors;
    }
    if (tag === 'DIG8') {
      // { u16 rate, u32 length, signed 8-bit samples }. The length is exact in
      // every block; the rate being in Hz is a hypothesis.
      const audioDir = assetDir('audio', game, 'amiga');
      const rates: number[] = [];
      leaves.forEach((leaf, n) => {
        const view = new DataView(leaf.data.buffer, leaf.data.byteOffset, leaf.data.byteLength);
        const rate = view.getUint16(0);
        const length = view.getUint32(2);
        if (length !== leaf.data.length - 6) return;
        rates.push(rate);
        writeWav(resolve(audioDir, `${stem}-${String(n).padStart(2, '0')}.wav`), rate, leaf.data.subarray(6));
      });
      record.samples = rates.length;
      record.rates = tally(rates);
    }
    for (const [key, images] of groups) {
      await writeStrip(resolve(outDir, stem + key), stem + key, images);
      manifest.push(manifestEntry(`sprites/${stem}${key}`, images.length));
    }
    catalog[name] = record;
  }
  writeJson(resolve(assetDir('data', game, 'amiga'), 'glib-catalog.json'), catalog);
  writeManifest(manifest, game, 'amiga');
  console.log(`glib catalog: ${Object.keys(catalog).length} files, ${decoded} images decoded, ${failed} not`);
}
