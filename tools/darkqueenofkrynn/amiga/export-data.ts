/**
 * The Dark Queen of Krynn (Amiga) extractor.
 *
 * Usage: npx tsx tools/darkqueenofkrynn/amiga/export-data.ts [dataDir]
 * (`dataDir` defaults to the WHDLoad rip staged at
 * `data/ssi/DarkQueenOfKrynn/data` — the real game title, confirmed from
 * the rip's own `ReadMe`, is "The Dark Queen of Krynn", 1992 SSI — the
 * third and final title in the Krynn/Dragonlance Gold Box trilogy.)
 *
 * Format: the shared "GLIB" container (`tools/shared/goldbox-glib.ts`) —
 * confirmed byte-exact identical to the sibling titles' container. TWO
 * genuinely NEW format findings for this title, both documented in full in
 * `docs/darkqueenofkrynn/amiga/data-structure.md`:
 *
 * 1. Several of this title's own top-level `.TLB` files (`ALWAYS`,
 *    `COMSPR`, `TOPVIEW`, `GEN`, `CBODY`, `FRAME`) are COMPRESSED at the
 *    outermost level (not just nested sub-containers, as every sibling
 *    title's own top-level files always are) — `loadGlibFile`
 *    (`tools/shared/goldbox-glib-codecs.ts`) handles this transparently.
 *    This retroactively re-explains 7 files across the Curse/Secret/Pools
 *    corpus this project previously (wrongly) diagnosed as dump truncation.
 * 2. `GEO.GLB` uses a VARIABLE-size record shape (`u8 width, u8 height`, 6
 *    reserved bytes, then 4 planes of `width*height` bytes each) instead of
 *    the sibling titles' fixed 1024-byte/16x16 shape — confirmed 20/20 zero
 *    deviation, see `tools/shared/goldbox-geo.ts`'s module doc.
 *    `goldbox-glib-export.ts`'s `decodeGeoLevel` auto-detects this.
 *
 * Wall art: `Disk2/8X8DB.TLB` / `8X8DC.TLB`, composed by
 * `tools/shared/goldbox-dqk-walls.ts` as the game's wall routine does. Each
 * level's three wall sets are bytes 2-4 of its GEO record.
 */
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { exportGoldBoxGlibData } from '../../shared/goldbox-glib-export.ts';
import { exportGlibCatalog, glibLeaves } from '../../shared/goldbox-glib-catalog.ts';
import { composeDqkView, dqkGeoWallsets, loadDqkWallSet, DQK_STYLES } from '../../shared/goldbox-dqk-walls.ts';
import { assetDir } from '../../shared/asset-paths.ts';
import { readBinary, writePNG } from '@seer-project/pipeline';
import { OPCODE_TABLE_DQK } from '../../shared/goldbox-ecl.ts';

const GAME = 'darkqueenofkrynn';
const PLATFORM = 'amiga';

export async function exportTheDarkQueenOfKrynnData(dataDir: string) {
  // Wall art and each level's three wall sets come before the dungeon export,
  // whose wall index scans `textures/`.
  await exportWalls(dataDir);
  const geo = new Map(
    glibLeaves(readBinary(resolve(dataDir, 'Disk3/GEO.GLB'))).leaves.map((l) => [l.path[0], l.data]),
  );
  await exportGoldBoxGlibData(GAME, PLATFORM, dataDir, {
    // No walldefPath / tilesPath: the walls are exported above.
    geoPath: 'Disk3/GEO.GLB',
    // The exe's own v1.3-family ECL table (0 unknown / 0 desync).
    eclPath: 'Disk3/ECL.GLB',
    eclOptions: {
      opcodeTable: OPCODE_TABLE_DQK,
      wallsetLoad: { opcode: 0x21, mode: 'fill-all-from-second-operand' },
    },
    // The 3D view takes its wall sets from the GEO record, not from the script.
    wallsetOverride: (geoId) => {
      const record = geo.get(geoId);
      return record ? dqkGeoWallsets(record) : undefined;
    },
  });
  await exportGlibCatalog(GAME, dataDir);
}

/** Each style's front face (view 6) as `walldef-<set>-wall<style>-view6.png`, the other views as `dqkwall-*`. */
async function exportWalls(dataDir: string): Promise<void> {
  const outDir = assetDir('textures', GAME, PLATFORM);
  let sets = 0;
  for (const file of ['Disk2/8X8DB.TLB', 'Disk2/8X8DC.TLB']) {
    const blocks = new Map<number, Uint8Array[]>();
    for (const leaf of glibLeaves(readBinary(resolve(dataDir, file))).leaves) {
      if (!blocks.has(leaf.path[0])) blocks.set(leaf.path[0], []);
      blocks.get(leaf.path[0])!.push(leaf.data);
    }
    for (const [id, set] of blocks) {
      const { palette, pieces } = loadDqkWallSet(set);
      const rgbaOf = (pixels: Int8Array) => {
        const rgba = new Uint8Array(pixels.length * 4);
        pixels.forEach((v, i) => {
          if (v >= 0) rgba.set([...palette[v], 255], i * 4);
        });
        return rgba;
      };
      for (let style = 0; style < DQK_STYLES; style++) {
        for (let view = 0; view < 10; view++) {
          const { width, height, pixels } = composeDqkView(pieces, style, view);
          const name = view === 6 ? `walldef-${id}-wall${style}-view6` : `dqkwall-${id}-wall${style}-view${view}`;
          await writePNG(resolve(outDir, `${name}.png`), rgbaOf(pixels), width, height);
        }
      }
      sets++;
    }
  }
  console.log(`walls: ${sets} sets, ${DQK_STYLES} styles x 10 views each`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = resolve(process.argv[2] ?? 'data/ssi/DarkQueenOfKrynn/data');
  mkdirSync(dataDir, { recursive: true });
  exportTheDarkQueenOfKrynnData(dataDir).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
