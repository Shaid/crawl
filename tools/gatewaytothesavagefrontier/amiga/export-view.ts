/**
 * Data the 3D view needs, from the user's files, into
 * public/assets/gatewaytothesavagefrontier/amiga/view/view.json (gitignored).
 *
 * Usage: npx tsx tools/gatewaytothesavagefrontier/amiga/export-view.ts [dataDir]
 *
 * Contents: the map planes (Geo.glb), the wall definition blocks (WallDef.glb),
 * the 8x8 tile banks (Walls.tlb, colour indices, 0xFF transparent), the three
 * sky images (Sky.tlb), and from the executable the dungeon screen palette and
 * the table that turns the script's sky and floor words into colours.
 * See docs/gatewaytothesavagefrontier/amiga/data-structure.md, section 9.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodeGlibIndex, parseGlibContainer, readBlock } from '../../shared/goldbox-glib.ts';
import { decompressGlibBlock, loadGlibFile } from '../../shared/goldbox-glib-codecs.ts';
import { decodeGlibImage, type GlibImage } from '../../shared/goldbox-glib-image.ts';

/** offsets in the executable's data hunk (A4 = data hunk + 0x7FFE) */
const DUNGEON_PALETTE = 0x7ffe - 0x7374;
const COLOUR_TABLE = 0x7ffe - 0x6e40;

/** the contents of each hunk of an AmigaDOS executable, relocations not applied */
export function hunkData(file: Uint8Array): Uint8Array[] {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const word = (o: number) => view.getUint32(o);
  if (word(0) !== 0x3f3) throw new Error('not an AmigaDOS executable');
  let o = 20 + 4 * word(8);
  const out: Uint8Array[] = [];
  while (o < file.length) {
    const kind = word(o) & 0x3fffffff;
    o += 4;
    if (kind === 0x3e9 || kind === 0x3ea) {
      const length = word(o) * 4;
      out.push(file.subarray(o + 4, o + 4 + length));
      o += 4 + length;
    } else if (kind === 0x3eb) {
      out.push(new Uint8Array(0));
      o += 4;
    } else if (kind === 0x3ec) {
      for (let count = word(o); count; count = word(o)) o += 8 + 4 * count;
      o += 4;
    } else if (kind !== 0x3f2) throw new Error(`hunk type ${kind.toString(16)}`);
  }
  return out;
}

const b64 = (b: ArrayBufferView) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('base64');

export function glibById(path: string): Map<number, Uint8Array> {
  const { data, container } = loadGlibFile(readFileSync(path));
  return new Map(decodeGlibIndex(data, container).map(({ id, blockIndex }) => [id, readBlock(data, container.blocks[blockIndex])]));
}

export const image = (g: GlibImage) => ({ width: g.width, height: g.height, x: g.hotX, y: g.hotY, pixels: b64(g.pixels) });

/** block id -> the block's 8x8 tiles, 64 colour indices each */
export function tileBanks(path: string, out: Record<number, string>): void {
  const { data, container } = loadGlibFile(readFileSync(path));
  for (const { id, blockIndex } of decodeGlibIndex(data, container)) {
    const unpacked = decompressGlibBlock(data, container.blocks[blockIndex]);
    const tiles = parseGlibContainer(unpacked, 0).blocks
      .map((b) => readBlock(unpacked, b))
      .filter((b) => b[1] === 8 && b[6] === 1) // the large sets end with two empty 2040-pixel blocks
      .map((b) => decodeGlibImage(b).pixels);
    const all = new Uint8Array(tiles.length * 64);
    tiles.forEach((t, i) => all.set(new Uint8Array(t.buffer, t.byteOffset, 64), i * 64));
    out[id] = b64(all);
  }
}

export function exportViewData(dataDir: string, outDir: string): void {
  const data = hunkData(readFileSync(resolve(dataDir, 'GateWay')))[1];
  const palette = Array.from({ length: 32 }, (_, i) => {
    const at = DUNGEON_PALETTE + 3 * i;
    // the game keeps four bits per gun
    return [0, 1, 2].map((c) => Math.min(15, (data[at + c] + 8) >> 4) * 17);
  });
  const colourTable = Array.from(data.subarray(COLOUR_TABLE, COLOUR_TABLE + 16));

  const maps: Record<number, string> = {};
  for (const [id, block] of glibById(resolve(dataDir, 'DiskC/Geo.glb'))) if (block.length === 1024) maps[id] = b64(block);
  const walls: Record<number, string> = {};
  for (const [id, block] of glibById(resolve(dataDir, 'DiskC/WallDef.glb'))) walls[id] = b64(block);
  const tiles: Record<number, string> = {};
  tileBanks(resolve(dataDir, 'DiskA/Walls.tlb'), tiles);
  tileBanks(resolve(dataDir, 'DiskC/Walls.tlb'), tiles);

  const sky = loadGlibFile(readFileSync(resolve(dataDir, 'DiskA/Sky.tlb')));
  const skies = sky.container.blocks.map((b) => image(decodeGlibImage(readBlock(sky.data, b))));

  // sky and floor words (0x4BFD outdoors under the sky, 0x4BFE under a roof): the first constant a script saves
  const colours: Record<number, { open?: number; roof?: number }> = {};
  for (const [id, block] of glibById(resolve(dataDir, 'DiskC/ECL.glb'))) {
    const found: { open?: number; roof?: number } = {};
    for (let i = 0; i + 4 < block.length; i++) {
      if (block[i] !== 0 || block[i + 2] < 1 || block[i + 2] > 3 || block[i + 4] !== 0x4b) continue;
      if (block[i + 3] === 0xfd) found.open ??= block[i + 1];
      if (block[i + 3] === 0xfe) found.roof ??= block[i + 1];
    }
    colours[id] = found;
  }

  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'view.json'), JSON.stringify({ palette, colourTable, maps, walls, tiles, skies, colours }));
  console.log(`view data: ${Object.keys(maps).length} maps, ${Object.keys(walls).length} wall sets, ${Object.keys(tiles).length} tile blocks, ${skies.length} sky images, sky/floor words for ${Object.values(colours).filter((c) => c.open !== undefined || c.roof !== undefined).length} scripts`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  exportViewData(
    resolve(process.argv[2] ?? 'data/ssi/GatewayToSavageFrontier/data'),
    resolve('public/assets/gatewaytothesavagefrontier/amiga/view'),
  );
}
