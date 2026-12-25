/**
 * Export Eye of the Beholder II (DOS) dungeon assets for the browser walker: one JSON per level (maze, view map types,
 * wall decorations with their tables and picture sheets) and one per wall set (tiles, palette, view map), under
 * `public/assets/eotb2/dosvga/`. Our own code; the formats are those of the decoders it calls.
 *
 * A level whose header names a second wall set keeps the first set's tiles and view map and takes the second's
 * palette; that bundle is written as `<first>+<second>`.
 *
 * Usage: npx tsx tools/eotb2/export-dungeon.ts <dataDir>
 */
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { readBinary, writeJson } from '@seer-project/pipeline';
import { decodeCps } from './decode-cps.ts';
import { decodeVcn } from './decode-vcn.ts';
import { decodeVmp } from './decode-vmp.ts';
import { decodeMaze } from './decode-maze.ts';
import { decodeInf, parseInf, buildWallTypeMap, resolveWallDecorationAssignments } from './decode-inf.ts';
import { decodePal } from './palette.ts';
import { decodeDecorations, type DecorationData } from '../eotb/decode-decorations.ts';

const LEVELS = 16;

interface Sheet { width: number; height: number; indices: number[] }

function main() {
  const dataDir = process.argv[2];
  if (!dataDir) {
    console.error('Usage: npx tsx tools/eotb2/export-dungeon.ts <dataDir>');
    process.exit(1);
  }
  const read = (file: string) => readBinary(resolve(dataDir, file.toUpperCase()));
  const outDir = resolve('public/assets/eotb2/dosvga');
  mkdirSync(resolve(outDir, 'dungeon'), { recursive: true });
  mkdirSync(resolve(outDir, 'wallsets'), { recursive: true });

  const bundles = new Set<string>();
  const writeBundle = (tileSet: string, paletteSet: string): string => {
    const bundle = tileSet === paletteSet ? tileSet : `${tileSet}+${paletteSet}`;
    if (bundles.has(bundle)) return bundle;
    const vcn = decodeVcn(read(`${tileSet}.VCN`));
    const vmp = decodeVmp(read(`${tileSet}.VMP`), vcn.numTiles);
    const refs = (run: { tileIndex: number; mirrorX: boolean; zMask: boolean }[]) => run.map(r => [r.tileIndex, r.mirrorX, r.zMask]);
    writeJson(resolve(outDir, 'wallsets', `${bundle}.json`), {
      numTiles: vcn.numTiles,
      palette: decodePal(read(`${paletteSet}.PAL`)),
      tiles: vcn.tiles.map(t => Array.from(t)),
      wallTiles: vcn.wallTiles!.map(t => Array.from(t)),
      vmp: { backdrop: vmp.backdrop.map(refs), wallTiles: vmp.wallTiles.map(refs) },
    });
    bundles.add(bundle);
    console.log(`  ${bundle}: ${vcn.numTiles} tiles`);
    return bundle;
  };

  const levels: { level: number; wallSet: string }[] = [];
  const decFiles = new Set<string>();
  const cpsFiles = new Set<string>();
  let decorated = 0;
  for (let level = 1; level <= LEVELS; level++) {
    const inf = read(`LEVEL${level}.INF`);
    const { mazStem, wallSetStem, secondWallSetStem } = decodeInf(inf);
    const tileSet = wallSetStem.toLowerCase();
    const wallSet = writeBundle(tileSet, secondWallSetStem?.toLowerCase() ?? tileSet);
    const maze = decodeMaze(read(mazStem));
    const wallDecorations = resolveWallDecorationAssignments(inf);
    const decorationsByFile: Record<string, DecorationData> = {};
    const decorationSheets: Record<string, Sheet> = {};
    for (const { cpsFile, decFile } of parseInf(inf).decorationLoads) {
      decorationsByFile[decFile] ??= decodeDecorations(read(decFile));
      if (!decorationSheets[cpsFile]) {
        const cps = decodeCps(read(`${cpsFile}.CPS`));
        decorationSheets[cpsFile] = { width: cps.width, height: cps.height, indices: Array.from(cps.indices) };
      }
      decFiles.add(decFile);
      cpsFiles.add(cpsFile);
    }
    writeJson(resolve(outDir, 'dungeon', `level${level}.json`), {
      level,
      wallSet,
      width: maze.width,
      height: maze.height,
      cells: maze.cells.map(c => Array.from(c)),
      wallTypeMap: Array.from(buildWallTypeMap(inf)),
      wallDecorations: Object.fromEntries(wallDecorations),
      decorationsByFile,
      decorationSheets,
    });
    levels.push({ level, wallSet });
    decorated += wallDecorations.size;
    console.log(`  LEVEL${level}: wall set ${wallSet}, maze ${mazStem}, ${wallDecorations.size} decorated walls`);
  }
  writeJson(resolve(outDir, 'dungeon', 'levels.json'), { levels });
  console.log(`Wrote ${levels.length} levels and ${bundles.size} wall sets to ${outDir} ` +
    `(${decorated} decorated walls, ${decFiles.size} decoration tables, ${cpsFiles.size} sheets)`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) main();
