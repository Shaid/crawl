/**
 * The data the remake engine needs, from the user's files, into
 * public/assets/gatewaytothesavagefrontier/amiga/engine/game.json and
 * ../view/view.json (both gitignored): the script blocks, the monster, item and
 * string blocks as the containers hold them, and the pictures as colour indices.
 *
 * Usage: npx tsx tools/gatewaytothesavagefrontier/amiga/export-engine.ts [dataDir]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodeGlibIndex, readBlock } from '../../shared/goldbox-glib.ts';
import { loadGlibFile } from '../../shared/goldbox-glib-codecs.ts';
import { glibLeaves } from '../../shared/goldbox-glib-catalog.ts';
import { decodeGlibImage, isGlibPaletteBlock, readGlibPalette } from '../../shared/goldbox-glib-image.ts';
import type { GameJson, PictureJson } from '../remake/data.ts';
import { exportViewData } from './export-view.ts';

const b64 = (b: ArrayBufferView) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('base64');

export function buildGameJson(dataDir: string): GameJson {
  const file = (name: string) => readFileSync(resolve(dataDir, name));

  const scripts: Record<number, string> = {};
  const ecl = loadGlibFile(file('DiskC/ECL.glb'));
  for (const { id, blockIndex } of decodeGlibIndex(ecl.data, ecl.container)) scripts[id] = b64(readBlock(ecl.data, ecl.container.blocks[blockIndex]));

  const records = (name: string) => {
    const out: Record<string, string> = {};
    for (const leaf of glibLeaves(file(name)).leaves) out[leaf.path.join('/')] = b64(leaf.data);
    return out;
  };

  const pictures = (name: string) => {
    const out: Record<string, PictureJson> = {};
    let palette: number[][] | undefined;
    let key = '';
    for (const leaf of glibLeaves(file(name)).leaves) {
      const id = String(leaf.path[0]);
      if (id !== key) { key = id; palette = undefined; }
      if (isGlibPaletteBlock(leaf.data)) { palette = readGlibPalette(leaf.data); continue; }
      if (out[id] || leaf.data.length === 8 || ((leaf.data[0] << 8) | leaf.data[1]) > 512) continue;
      try {
        const g = decodeGlibImage(leaf.data);
        out[id] = { width: g.width, height: g.height, pixels: b64(g.pixels), ...(palette ? { palette } : {}) };
      } catch {
        // a block that is not an image
      }
    }
    return out;
  };

  return {
    scripts,
    monsters: { cha: records('DiskB/MonCha.glb'), itm: records('DiskB/MonItm.glb'), spc: records('DiskB/MonSpc.glb') },
    items: records('DiskB/Item.glb'),
    itemTypes: b64(file('DiskA/Items.dat')),
    strings: records('DiskA/Strings.glb'),
    pictures: { pic: pictures('DiskB/Pic.tlb'), big: pictures('DiskC/BigPic.tlb'), head: pictures('DiskB/Head.tlb'), body: pictures('DiskB/Body.tlb') },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = resolve(process.argv[2] ?? 'data/ssi/GatewayToSavageFrontier/data');
  const assets = resolve('public/assets/gatewaytothesavagefrontier/amiga');
  mkdirSync(resolve(assets, 'engine'), { recursive: true });
  const game = buildGameJson(dataDir);
  writeFileSync(resolve(assets, 'engine/game.json'), JSON.stringify(game));
  exportViewData(dataDir, resolve(assets, 'view'));
  const n = (o: object) => Object.keys(o).length;
  console.log(`scripts ${n(game.scripts)}, monsters ${n(game.monsters.cha)}, item blocks ${n(game.items)}, strings ${n(game.strings)}, pictures ${n(game.pictures.pic)}/${n(game.pictures.big)}/${n(game.pictures.head)}/${n(game.pictures.body)}`);
}
