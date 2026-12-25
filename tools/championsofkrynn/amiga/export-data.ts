/**
 * Champions of Krynn (Amiga) extractor.
 *
 * Usage: npx tsx tools/championsofkrynn/amiga/export-data.ts [dataDir]
 * (`dataDir` defaults to `data/ssi/ChampionsOfKrynn/data`.)
 *
 * Champions of Krynn uses the "DOS DaxFile" container/codec
 * (`tools/shared/goldbox-dosdax.ts`) — NOT Pool of Radiance's own bespoke
 * Amiga `.dax` codec, despite sharing the `.dax`/`.DAX` extension and base
 * filenames. See that module's doc for the full derivation. Everything
 * downstream (GEO, ECL, WALLDEF geometry) is byte-for-byte the SAME format
 * this project already cracked for Pool of Radiance / the GLIB titles —
 * confirmed per-format below, not assumed.
 *
 * The game ships TWO campaigns/banks (`GEO1.DAX`+`ECL1.DAX`+`WALLDEF1.DAX`
 * and `GEO2.DAX`+`ECL2.DAX`+`WALLDEF2.DAX`). Level ids are namespaced
 * `bank*1000 + geoId` so both banks' levels coexist in one
 * `dungeon/levels-index.json` (see `tools/walker/games-goldbox.ts`).
 *
 * Writes:
 *   public/assets/championsofkrynn/amiga/data/container-directory.json
 *     — every `.DAX` file's directory, decompressed + verified.
 *   public/assets/championsofkrynn/amiga/textures/{walldef,cokwall}-<id>-wall<n>-view<v>.png
 *     — every view of every wall slice (`tools/shared/goldbox-cok-walls.ts`).
 *   public/assets/championsofkrynn/amiga/dungeon/level-<bank*1000+id>.json
 *     — GEO cell grids + ECL-resolved wallset bindings, one file per level.
 *
 * See docs/championsofkrynn/amiga/data-structure.md for the full writeup
 * and docs/championsofkrynn/TODO.md for what remains open.
 */
import { resolve } from 'node:path';
import { mkdirSync, readdirSync } from 'node:fs';
import { readBinary, writePNG, writeJson } from '@seer-project/pipeline';
import { readDosDaxDirectory, decompressDosDaxEntry, readAmigaDaaDirectory, type DosDaxEntry } from '../../shared/goldbox-dosdax.ts';
import { readChampionsWallPalette } from '../../shared/goldbox-daa-tiles.ts';
import { composeCokWalls, loadCokTileSets } from '../../shared/goldbox-cok-walls.ts';
import { assetDir, syncDataManifest, manifestEntry, writeManifest } from '../../shared/asset-paths.ts';
import { decodePorGeoEntry, type GeoLevel } from '../../shared/goldbox-geo.ts';
import { exportGeoDungeon } from '../../shared/goldbox-dungeon-export.ts';
import { exportKrynnPictures } from '../../shared/goldbox-krynn-pic-export.ts';
import { findWallsetBindings, POR_ECL_PREFIX_LENGTH } from '../../shared/goldbox-ecl.ts';

import { OPCODE_TABLE_COK } from '../../shared/goldbox-ecl-exe.ts';

const GAME = 'championsofkrynn';
const PLATFORM = 'amiga';
const BANKS = [1, 2] as const;
/** Level ids are namespaced per bank so both banks coexist in one dungeon index. */
const LEVEL_ID_MULTIPLIER = 1000;

function decodeAllEntries(data: Uint8Array): { dataOffset: number; entries: DosDaxEntry[]; byId: Map<number, Uint8Array> } {
  const { dataOffset, entries } = readDosDaxDirectory(data);
  const byId = new Map<number, Uint8Array>();
  for (const entry of entries) {
    byId.set(entry.id, decompressDosDaxEntry(data, dataOffset, entry));
  }
  return { dataOffset, entries, byId };
}

export async function exportChampionsOfKrynnData(dataDir: string) {
  const dataOutDir = assetDir('data', GAME, PLATFORM);
  const textureOutDir = assetDir('textures', GAME, PLATFORM);

  const daxFiles = readdirSync(dataDir).filter((f) => f.toUpperCase().endsWith('.DAX'));

  // 1. Container directory dump, every .DAX file, verified (chain +
  // declared-rawSize match, see goldbox-dosdax.ts's module doc).
  const containerDump: Record<string, unknown> = {};
  let totalEntries = 0;
  let totalOk = 0;
  for (const fname of daxFiles) {
    const path = resolve(dataDir, fname);
    const data = readBinary(path);
    const { dataOffset, entries } = readDosDaxDirectory(data);
    const entryResults = entries.map((entry) => {
      totalEntries++;
      try {
        const out = decompressDosDaxEntry(data, dataOffset, entry);
        const ok = out.length === entry.rawSize;
        if (ok) totalOk++;
        return { ...entry, verified: ok };
      } catch (e) {
        return { ...entry, verified: false, error: (e as Error).message };
      }
    });
    containerDump[fname] = { fileSize: data.length, dataOffset, entries: entryResults };
  }
  writeJson(resolve(dataOutDir, 'container-directory.json'), {
    totalEntries,
    totalVerified: totalOk,
    files: containerDump,
  });
  console.log(`container-directory.json: ${totalOk}/${totalEntries} entries verified (chain + exact decompressed length)`);

  // 2. Wall views, composed as the game does (`goldbox-cok-walls.ts`).
  // Palette: entries 0-15 of `DUNGCOM.DAA` (DOS-index-identical, not compared
  // with an Amiga screen).
  const dungcomData = readBinary(resolve(dataDir, 'DUNGCOM.DAA'));
  const { dataOffset: dungcomOffset, entries: dungcomEntries } = readAmigaDaaDirectory(dungcomData);
  const dungcomRaw = decompressDosDaxEntry(dungcomData, dungcomOffset, dungcomEntries[0]);
  const wallPalette = readChampionsWallPalette(dungcomRaw);

  const tileSets = new Map<number, Map<number, Uint8Array[]>>(
    BANKS.map((bank) => [bank, loadCokTileSets(readBinary(resolve(dataDir, `8X8D${bank}.DAA`)), wallPalette)]),
  );
  // The universal set is loaded once at start-up; only disk 1 carries it.
  const universal = tileSets.get(1)!.get(203)!;

  const allRenderedFiles: string[] = [];
  const perBankLevels: GeoLevel[][] = [];

  for (const bank of BANKS) {
    const walldefPath = resolve(dataDir, `WALLDEF${bank}.DAX`);
    const walldefData = readBinary(walldefPath);
    const { entries: wEntries, byId: wById } = decodeAllEntries(walldefData);
    let rendered = 0;
    let foreign = 0;
    for (const entry of wEntries) {
      for (const wall of composeCokWalls(entry.id, wById.get(entry.id)!, tileSets.get(bank)!, universal)) {
        foreign += wall.foreign;
        // Namespaced by bank*1000, as the level ids are. Front faces (view 6)
        // are `walldef-*` (the wall index scans them), the rest `cokwall-*`.
        const prefix = wall.view === 6 ? 'walldef' : 'cokwall';
        const name = `${prefix}-${bank * LEVEL_ID_MULTIPLIER + entry.id}-wall${wall.wallNumber}-view${wall.view}`;
        await writePNG(resolve(textureOutDir, `${name}.png`), wall.pixels, wall.width, wall.height);
        allRenderedFiles.push(`textures/${name}`);
        rendered++;
      }
    }
    console.log(`bank ${bank}: ${rendered} wall views written, ${foreign} cells name another binding's tiles`);

    // 3. GEO + ECL wallset bindings, per bank.
    const geoPath = resolve(dataDir, `GEO${bank}.DAX`);
    const geoData = readBinary(geoPath);
    const { entries: geoEntries, byId: geoById } = decodeAllEntries(geoData);
    const levels = geoEntries.map((entry) => {
      const level = decodePorGeoEntry(geoById.get(entry.id)!, bank * LEVEL_ID_MULTIPLIER + entry.id);
      return level;
    });

    const eclPath = resolve(dataDir, `ECL${bank}.DAX`);
    const eclData = readBinary(eclPath);
    const { byId: eclById } = decodeAllEntries(eclData);
    const resolveBlock = (id: number): Uint8Array | undefined => {
      const raw = eclById.get(id);
      return raw ? raw.subarray(POR_ECL_PREFIX_LENGTH) : undefined;
    };
    let levelsWithAnyBinding = 0;
    for (const level of levels) {
      const geoIdInBank = level.id - bank * LEVEL_ID_MULTIPLIER;
      const raw = resolveBlock(geoIdInBank);
      if (!raw) continue;
      // Base 0x8000 (not PoR's 0x9900), the executable's own operand counts,
      // wallset load via opcode 0x37 "LOAD PIECES" (default) — see
      // docs/championsofkrynn/amiga/data-structure.md §ECL for the base
      // sweep + manual disassembly evidence.
      const { binding } = findWallsetBindings(raw, { base: 0x8000, opcodeTable: OPCODE_TABLE_COK, resolveBlock });
      const n = (binding.slot1 !== undefined ? 1 : 0) + (binding.slot2 !== undefined ? 1 : 0) + (binding.slot3 !== undefined ? 1 : 0);
      if (n > 0) {
        // Remap into the same bank*1000-namespaced wall-id space the
        // texture filenames above use, so `resolveWallFlatId` (shared,
        // unmodified) finds the right bank's own PNG.
        // The 0x7f/0xff "don't touch this slot" sentinels stay un-namespaced
        // (2026-11-18 audit: they were exported as 1255/2127 before).
        const ns = (v: number | undefined) =>
          v === undefined || v === 0x7f || v === 0xff ? v : bank * LEVEL_ID_MULTIPLIER + v;
        level.wallsetBinding = { slot1: ns(binding.slot1), slot2: ns(binding.slot2), slot3: ns(binding.slot3) };
        levelsWithAnyBinding++;
      }
    }
    console.log(`bank ${bank}: ECL wallset bindings: ${levelsWithAnyBinding}/${levels.length} level(s) got at least one statically-resolved slot`);
    perBankLevels.push(levels);
  }

  if (allRenderedFiles.length) {
    writeManifest(
      allRenderedFiles.map((n) => manifestEntry(n, 1)),
      GAME,
      PLATFORM,
    );
  }

  exportGeoDungeon(GAME, PLATFORM, perBankLevels.flat());
  await exportKrynnPictures(GAME, dataDir, { transparent: 13, spritesAreDeltas: true });
  syncDataManifest(GAME, PLATFORM);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = resolve(process.argv[2] ?? 'data/ssi/ChampionsOfKrynn/data');
  mkdirSync(dataDir, { recursive: true });
  exportChampionsOfKrynnData(dataDir).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
