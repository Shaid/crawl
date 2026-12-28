/**
 * Treasures of the Savage Frontier (Amiga) extractor.
 *
 * Usage: npx tsx tools/treasureofthesavagefrontier/amiga/export-data.ts [dataDir]
 * (`dataDir` defaults to the WHDLoad rip staged at
 * `data/ssi/TreasureSavageFrontNTSC/data` — the real game title, confirmed
 * from the rip's own `ReadMe`, is "Treasures Of The Savage Frontier"
 * (plural "Treasures"), 1991 SSI.)
 *
 * Format: the shared "GLIB" container (`tools/shared/goldbox-glib.ts`) —
 * confirmed byte-exact identical to the sibling titles' container+codec.
 * GEO is the fixed 16x16 shape (69.6% cell wall coverage, 98%+ adjacency
 * self-consistency). WALLDEF's per-wall-id "scheme 2" tile bank pairing is
 * `DiskC/walls.tlb` (co-located with `WallDef.glb`, ids matching WALLDEF's
 * own id set exactly) + `diska/Walls.tlb` (ids `{202,203}`, the universal
 * prefix — identical convention to Gateway/Curse).
 *
 * Level scripts: docs/goldbox-scripts-and-dax.md. Every block starts with two
 * bytes the program drops. For the maps 16 to 50 the program puts its own wall
 * sets in place of the script's (29 maps); `readTreasureWallsets` reads them out
 * of the user's program. The other maps keep what their script names; for the
 * wilderness maps 51 to 62 that is open
 * (`docs/treasureofthesavagefrontier/TODO.md`).
 */
import { resolve } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { exportGoldBoxGlibData } from '../../shared/goldbox-glib-export.ts';
import { exportGlibCatalog } from '../../shared/goldbox-glib-catalog.ts';
import { OPCODE_TABLE_TSF, readTreasureWallsets, remapTreasureWallId, SCRIPT_PREFIX, WALLSET_LOAD_TSF } from '../../shared/goldbox-script.ts';

const GAME = 'treasureofthesavagefrontier';
const PLATFORM = 'amiga';

export async function exportTreasuresOfTheSavageFrontierData(dataDir: string) {
  const wallsets = readTreasureWallsets(readFileSync(resolve(dataDir, 'Treasure')));
  await exportGoldBoxGlibData(GAME, PLATFORM, dataDir, {
    walldefPath: 'DiskC/WallDef.glb',
    tilesPath: 'diska/Walls.tlb',
    specificTilesPath: 'DiskC/walls.tlb',
    universalTilesPath: 'diska/Walls.tlb',
    geoPath: 'diskb/geo.glb',
    eclPath: 'diskb/ecl.glb',
    eclBlockPrefixLength: SCRIPT_PREFIX,
    eclOptions: { opcodeTable: OPCODE_TABLE_TSF, wallsetLoad: WALLSET_LOAD_TSF },
    // the program's own wall sets, in place of the script's
    wallsetOverride: (geoId) => {
      const raw = wallsets[geoId];
      if (!raw) return undefined;
      const [slot1, slot2, slot3] = raw.map(remapTreasureWallId);
      return { slot1, slot2, slot3 };
    },
  });
  await exportGlibCatalog(GAME, dataDir);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = resolve(process.argv[2] ?? 'data/ssi/TreasureSavageFrontNTSC/data');
  mkdirSync(dataDir, { recursive: true });
  exportTreasuresOfTheSavageFrontierData(dataDir).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
