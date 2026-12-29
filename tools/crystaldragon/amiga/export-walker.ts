/**
 * Crystal Dragon (Amiga): walker data, all read from the user's files. Emits to
 * public/assets/crystaldragon/amiga/walker/ (gitignored):
 *   palette.json    dungeon view palette, 32 words at A5+500 (A5 = hunk 0 +0x229E4)
 *   exe.json        the renderer's and move routine's small tables (scene.ts `EXE_TABLES`)
 *   levels.json     23 levels: the decoded level file, its 27 set ids, areas and start cells;
 *                   the new game's start pose from file c4
 *   sets/<id>.json  each used `.SCR` set (decoded `SA`) and its companion table (file id+1)
 *   items.json      floor items: the new game's object block, set 14, the y table of file 15
 *   npx tsx tools/crystaldragon/amiga/export-walker.ts
 * Spec: docs/crystaldragon/amiga/data-structure.md.
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetRoot, writeJson } from '../../shared/asset-paths.ts';
import { unSF } from './codec.ts';
import { exeTables, lookup, regions, GRID_BASE, type CdRegion } from './scene.ts';
import { step } from './movement.ts';
import { readData, readExe, readLevel, readNameIds, slotNames, loadSet, loadItems, fileName, levelFileId } from './load.ts';

export const A5_BASE = 0x229e4; // LEA LAB_17C0,A5 at +0x2E30
export const PALETTE_A5 = 500;
export const LEVEL_COUNT = 23;

const be16 = (d: Uint8Array, o: number) => (d[o]! << 8) | d[o + 1]!;
const b64 = (a: Uint8Array) => Buffer.from(a).toString('base64');

export function readPalette(hunk0: Uint8Array): number[] {
  return Array.from({ length: 32 }, (_, i) => be16(hunk0, A5_BASE + PALETTE_A5 + 2 * i));
}

/** The new game state (file c4, +0x31CE..+0x31F4): level, area, x, y; facing is set to E by +0x3206. */
export function readNewGame(): { level: number; area: number; x: number; y: number; facing: number } {
  const d = unSF(readData('c4'));
  if (String.fromCharCode(...d.subarray(0, 4)) !== 'DUNG') throw new Error('c4: not a game state');
  const s16 = (o: number) => (be16(d, o) << 16) >> 16;
  return { level: be16(d, 8), area: be16(d, 10), x: s16(12), y: s16(14), facing: 2 };
}

/** A viewing pose for an area with no known arrival point: the first cell a step can leave. */
export function defaultStart(level: Uint8Array, r: CdRegion, exe: ReturnType<typeof exeTables>): { x: number; y: number; facing: number } {
  for (let cy = 0; cy < r.h; cy++) for (let cx = 0; cx < r.w; cx++) {
    const x = r.x0 + cx, y = r.y0 + cy;
    const c = lookup(level, r.id, x, y);
    if (!c || (be16(level, c.eff) & 7) !== 0) continue;
    for (let f = 0; f < 4; f++) if (step(level, { area: r.id, x, y, facing: f }, f, exe).kind === 'moved') return { x, y, facing: f };
  }
  return { x: r.x0, y: r.y0, facing: 0 };
}

export function exportWalker(): { levels: number; areas: number; sets: number } {
  const hunk0 = readExe();
  const exe = exeTables(hunk0);
  const names = readNameIds(hunk0);
  const root = resolve(assetRoot('crystaldragon', 'amiga'), 'walker');
  mkdirSync(resolve(root, 'sets'), { recursive: true });
  writeJson(resolve(root, 'palette.json'), { source: 'Crystal_Dragon hunk 0 +0x229E4 (A5) +500', words: readPalette(hunk0) }, false);
  writeJson(resolve(root, 'exe.json'), Object.fromEntries(Object.entries(exe).map(([k, v]) => [k, b64(v)])), false);

  const used = new Map<number, string>();
  const levels: unknown[] = [];
  let areaCount = 0;
  for (let L = 0; L < LEVEL_COUNT; L++) {
    const lv = readLevel(L);
    const sets = slotNames(lv).map((name) => {
      if (!name) return null;
      const id = names.get(name);
      if (id === undefined) throw new Error(`level ${L}: unknown set ${name}`);
      used.set(id, name);
      return id;
    });
    const areas = regions(lv).map((r) => ({ id: r.id, x0: r.x0, y0: r.y0, w: r.w, h: r.h, start: defaultStart(lv, r, exe) }));
    areaCount += areas.length;
    levels.push({ level: L, file: fileName(levelFileId(L)), data: b64(lv), sets, areas });
  }
  writeJson(resolve(root, 'levels.json'), { newGame: readNewGame(), gridBase: GRID_BASE, levels }, false);
  for (const [id, name] of used) {
    const s = loadSet(id);
    writeJson(resolve(root, 'sets', `${fileName(id)}.json`), { id, name, data: b64(s.data), table: b64(s.table) }, false);
  }
  const items = loadItems();
  writeJson(resolve(root, 'items.json'), {
    objects: b64(items.objects), set: b64(items.set.data), iconFrames: items.iconFrames, ypos: b64(items.ypos),
  }, false);
  return { levels: levels.length, areas: areaCount, sets: used.size };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(exportWalker());
}
