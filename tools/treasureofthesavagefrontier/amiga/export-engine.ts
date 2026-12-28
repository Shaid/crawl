/**
 * Data for the `tsf` shell entry, from the user's files, into
 * public/assets/treasureofthesavagefrontier/amiga/engine.json (gitignored).
 *
 * Usage: npm run tsf:extract [dataDir]
 *
 * The dungeon palette is the program's own (screen mode 3's, data hunk
 * A4-0x71D4) and so is the sky colour table (A4-0x7112, read by 0x1A2A0); both
 * are checked by oracle/palette.py. Wall sets per map are the executable's
 * table (goldbox-script.ts); the sky and roof words are static reads of the scripts.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadGlibFile } from '../../shared/goldbox-glib-codecs.ts';
import { glibLeaves } from '../../shared/goldbox-glib-catalog.ts';
import { decodeGlibImage, isGlibPaletteBlock, readGlibPalette } from '../../shared/goldbox-glib-image.ts';
import { readBlock } from '../../shared/goldbox-glib.ts';
import { readTreasureWallsets } from '../../shared/goldbox-script.ts';
import { glibById, image, tileBanks } from '../../gatewaytothesavagefrontier/amiga/export-view.ts';
import { readCharacter } from '../../gatewaytothesavagefrontier/remake/party.ts';
import { readSavedGame } from '../remake/party.ts';

export const PALETTE_AT = 0x7ffe - 0x71d4;
export const COLOUR_TABLE_AT = 0x7ffe - 0x7112;

/** the resident data hunk (the second) of the overlaid executable, relocations not applied */
export function dataHunk(file: Uint8Array): Uint8Array {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const word = (o: number) => view.getUint32(o);
  if (word(0) !== 0x3f3) throw new Error('not an AmigaDOS executable');
  let o = 20 + 4 * (word(16) - word(12) + 1);
  const hunks: Uint8Array[] = [];
  while (o < file.length && hunks.length < 2) {
    const kind = word(o) & 0x3fffffff;
    o += 4;
    if (kind === 0x3e9 || kind === 0x3ea) {
      const length = word(o) * 4;
      hunks.push(file.subarray(o + 4, o + 4 + length));
      o += 4 + length;
    } else if (kind === 0x3eb) {
      hunks.push(new Uint8Array(0));
      o += 4;
    } else if (kind === 0x3ec) {
      for (let count = word(o); count; count = word(o)) o += 8 + 4 * count;
      o += 4;
    } else if (kind !== 0x3f2) throw new Error(`hunk type ${kind.toString(16)}`);
  }
  if (!hunks[1]) throw new Error('no data hunk');
  return hunks[1];
}

const b64 = (b: ArrayBufferView) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('base64');

/** the first saved game under save/, else the characters saved there one by one */
function savedParty(dataDir: string) {
  const dir = resolve(dataDir, 'save');
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir).sort();
  const game = names.find((n) => /^savgam[a-j]\.dat$/i.test(n));
  const members = game ? readSavedGame(new Uint8Array(readFileSync(resolve(dir, game))))
    : names.filter((n) => /\.guy$/i.test(n)).slice(0, 6).map((n) => readCharacter(new Uint8Array(readFileSync(resolve(dir, n))), 0).character);
  return members.map((m) => ({ record: b64(m.record), items: m.items.map(b64), effects: m.effects.map(b64) }));
}

export function exportEngineData(dataDir: string, outDir: string): void {
  const program = readFileSync(resolve(dataDir, 'Treasure'));
  const data = dataHunk(program);
  const wallsets = readTreasureWallsets(program);
  // four bits a gun on the screen
  const palette = Array.from({ length: 32 }, (_, i) =>
    [0, 1, 2].map((c) => Math.min(15, (data[PALETTE_AT + 3 * i + c] + 8) >> 4) * 17));
  const colourTable = Array.from(data.subarray(COLOUR_TABLE_AT, COLOUR_TABLE_AT + 16));

  const maps: Record<number, string> = {};
  for (const [id, block] of glibById(resolve(dataDir, 'diskb/geo.glb'))) {
    // the maps the executable gives wall sets to (the others are drawn another way)
    if (block.length === 1024 && wallsets[id]) maps[id] = b64(block);
  }
  const walls: Record<number, string> = {};
  for (const [id, block] of glibById(resolve(dataDir, 'DiskC/WallDef.glb'))) walls[id] = b64(block);
  const tiles: Record<number, string> = {};
  tileBanks(resolve(dataDir, 'diska/Walls.tlb'), tiles);
  tileBanks(resolve(dataDir, 'DiskC/walls.tlb'), tiles);
  const sky = loadGlibFile(readFileSync(resolve(dataDir, 'diska/Sky.tlb')));
  const skies = sky.container.blocks.map((b) => image(decodeGlibImage(readBlock(sky.data, b))));

  const colours: Record<number, { open?: number; roof?: number }> = {};
  for (const [id, block] of glibById(resolve(dataDir, 'diskb/ecl.glb'))) {
    const found: { open?: number; roof?: number } = {};
    for (let i = 0; i + 4 < block.length; i++) {
      if (block[i] !== 0 || block[i + 2] < 1 || block[i + 2] > 3 || block[i + 4] !== 0x4b) continue;
      if (block[i + 3] === 0xfd) found.open ??= block[i + 1];
      if (block[i + 3] === 0xfe) found.roof ??= block[i + 1];
    }
    colours[id] = found;
  }

  // script blocks without their 2-byte tag
  const scripts = Object.fromEntries([...glibById(resolve(dataDir, 'diskb/ecl.glb'))].map(([id, block]) => [id, b64(block.subarray(2))]));

  const pictures: Record<string, { width: number; height: number; pixels: string; palette?: number[][] }> = {};
  let palettePicture = '';
  let own: number[][] | undefined;
  for (const leaf of glibLeaves(new Uint8Array(readFileSync(resolve(dataDir, 'DiskC/Pic.tlb')))).leaves) {
    const id = String(leaf.path[0]);
    if (id !== palettePicture) { palettePicture = id; own = undefined; }
    if (isGlibPaletteBlock(leaf.data)) { own = readGlibPalette(leaf.data); continue; }
    if (pictures[id] || leaf.data.length === 8 || ((leaf.data[0] << 8) | leaf.data[1]) > 512) continue;
    try {
      const g = decodeGlibImage(leaf.data);
      pictures[id] = { width: g.width, height: g.height, pixels: b64(g.pixels), ...(own ? { palette: own } : {}) };
    } catch {
      // a block that is not an image
    }
  }

  // the monster files: stored characters, their items and their effects, by number
  const records = (name: string) => Object.fromEntries([...glibById(resolve(dataDir, `diskb/${name}.glb`))].map(([id, block]) => [id, b64(block)]));
  const monsters = { cha: records('moncha'), itm: records('monitm'), spc: records('monspc') };

  const sets = Object.fromEntries(Object.entries(wallsets).filter(([id]) => maps[Number(id)]));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'engine.json'), JSON.stringify({ palette, colourTable, maps, walls, tiles, skies, sets, colours, scripts, pictures, party: savedParty(dataDir), monsters }));
  console.log(`tsf: ${Object.keys(maps).length} maps, ${Object.keys(walls).length} wall sets, ${Object.keys(tiles).length} tile blocks, ${skies.length} sky images`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  exportEngineData(
    process.argv[2] ?? 'data/ssi/TreasureSavageFrontNTSC/data',
    'public/assets/treasureofthesavagefrontier/amiga',
  );
}
