/**
 * Evil's Doom (Amiga AGA): walker data. Depacks what it needs (RNC1 via `ancient`) into
 * build/cache/evilsdoom/unpacked/ and emits to public/assets/evilsdoom/amigaaga/:
 *   walker/dungeons.json      5 dungeons: module tables (slot table, palette), levels (grid, start)
 *   walker/art/<WAL>.json     raw `WAL/<WAL>.DT0` + `.DT1` (base64, 3-plane pieces; see view-model.ts)
 *   dungeon/levels-index.json the walker shell's default level list (id = dungeon*10 + level)
 *   npx tsx tools/evilsdoom/amigaaga/export-walker.ts
 * Maps come from the new-game state blocks data/SAVE/Y/.<DNG> (see NEW_GAME_SLOT).
 * Spec: docs/evilsdoom/amigaaga/data-structure.md.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { ancientDecompressFile } from '@seer-project/pipeline';
import { assetRoot, writeJson } from '../../shared/asset-paths.ts';
import { readModule, readSceneTables } from './module.ts';
import { readFaces, readEves, readMonsters } from './scene.ts';
import { canEnter, readDoors, readLinks, GRID, type EdLevel } from './view-model.ts';

const GAME = 'evilsdoom';
const PLATFORM = 'amigaaga';
const DATA = resolve('data/evilsdoom/amigaaga/data');
const CACHE = resolve('build/cache/evilsdoom/unpacked');

/**
 * Module tag and WAL basename (from each module's own `EVIL:WAL/...` file table). Maps are read
 * from slot Y: the overland program's new-game routine (OUT.DAT +0x390E) loads
 * `SAGA:SAVE/Y/{DATA,CHAR,FACE,.CLL,.MYT,.BEL,.IOW,.MIN}`.
 */
export const NEW_GAME_SLOT = 'Y';
export const DUNGEONS = [
  { tag: 'CLL', name: 'Lost Legions', wal: 'CLL' },
  { tag: 'BEL', name: 'Lake of Belcoon', wal: 'BELCOON' },
  { tag: 'MIN', name: 'Old Steel Mine', wal: 'MINE' },
  { tag: 'MYT', name: 'Castle Mythil', wal: 'MYTHIL' },
  { tag: 'IOW', name: 'Castle of Wisdom', wal: 'IOW' },
] as const;

/** Depack `rel` (relative to data/) into the cache once; returns the unpacked bytes. */
export function unpacked(rel: string): Uint8Array {
  const out = resolve(CACHE, rel);
  if (!existsSync(out)) {
    mkdirSync(dirname(out), { recursive: true });
    ancientDecompressFile(resolve(DATA, rel), out);
  }
  return new Uint8Array(readFileSync(out));
}

export interface StartPose { x: number; y: number; facing: number; source: 'save' | 'heuristic' }

/**
 * Start pose: the party pose words of the new-game state (state-block level/facing/x/y words) for the level the party
 * is on; elsewhere a HYPOTHESIS — the first cell with bit 2 set that can be entered (bit-2 cells
 * are looked up in a per-level list at A6+$791A by the view builder, +0xBA0C; possibly stairs),
 * else the first enterable cell; facing = first enterable neighbour.
 */
export function startPose(level: EdLevel, saved: { level: number; facing: number; x: number; y: number }, li: number): StartPose {
  if (saved.level === li) return { x: saved.x, y: saved.y, facing: saved.facing & 3, source: 'save' };
  const cands: number[] = [];
  for (let i = 0; i < GRID * GRID; i++) if ((level.grid[i] & 0x84) === 0x04) cands.push(i);
  for (let i = 0; i < GRID * GRID; i++) if (level.grid[i] === 0) cands.push(i);
  for (const i of cands) {
    const x = i % GRID, y = Math.floor(i / GRID);
    if (!canEnter(level, x, y)) continue;
    const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    const f = dirs.findIndex(([dx, dy]) => canEnter(level, x + dx, y + dy));
    if (f >= 0) return { x, y, facing: f, source: 'heuristic' };
  }
  return { x: 1, y: 1, facing: 0, source: 'heuristic' };
}

const b64 = (a: Uint8Array) => Buffer.from(a).toString('base64');

export function exportWalker(): { dungeons: number; levels: number } {
  const root = assetRoot(GAME, PLATFORM);
  mkdirSync(resolve(root, 'walker/art'), { recursive: true });
  mkdirSync(resolve(root, 'walker/scene'), { recursive: true });
  mkdirSync(resolve(root, 'dungeon'), { recursive: true });
  const index: Array<{ id: number; file: string }> = [];
  const dungeons = DUNGEONS.map((dn, di) => {
    const t = readModule(unpacked(`PRG/${dn.tag}.dat`), `.${dn.tag}`);
    const state = new Uint8Array(readFileSync(resolve(DATA, `SAVE/${NEW_GAME_SLOT}/.${dn.tag}`)));
    if (state.length !== t.stateSize) throw new Error(`${dn.tag}: state ${state.length} != module size ${t.stateSize}`);
    const dv = new DataView(state.buffer, state.byteOffset, state.byteLength);
    const p = t.poseOffset;
    const saved = { level: dv.getInt16(p), facing: dv.getInt16(p + 2), x: dv.getInt16(p + 4), y: dv.getInt16(p + 6) };
    const scene = readSceneTables(unpacked(`PRG/${dn.tag}.dat`));
    /** the level's monster files by slot; a number is a state word holding the file number */
    const monsterNames = (li: number): string[] => (scene.levelFiles[li]?.monsters ?? []).flatMap((m) => {
      if (typeof m === 'string') return [m];
      const n = scene.fileName((state[m - t.stateBase]! << 8) | state[m - t.stateBase + 1]!);
      return n.startsWith('MON/') ? [n] : [];
    });
    const doorSets = [...new Set(scene.levelFiles.flatMap((f) => (f ? [f.door] : [])))];
    writeJson(resolve(root, `walker/scene/${dn.tag}.json`), {
      tables: { banks: b64(scene.banks), doors: b64(scene.doors), frames: b64(scene.frames), slide: b64(scene.slide), eveOffsets: b64(scene.eveOffsets) },
      main: b64(unpacked(scene.mainName)),
      doorSets: Object.fromEntries(doorSets.map((n) => [n, b64(unpacked(n))])),
      eveFiles: scene.eveNames.map((n) => b64(unpacked(n))),
      monsterFiles: Object.fromEntries([...new Set(scene.levelFiles.flatMap((_, li) => monsterNames(li)))].map((n) => [n, b64(unpacked(n))])),
    }, false);
    const allLinks = readLinks(state, t.linkOffset);
    const levels = t.gridOffsets.flatMap((off, li) => {
      if (off === null) return [];
      const grid = state.slice(off, off + GRID * GRID);
      const doors = readDoors(state, t.doorOffsets[li]!);
      const links = allLinks.filter((l) => l.level === li).map(({ level: _, ...l }) => l);
      const faces = readFaces(state, t.faceOffsets[li]!);
      const eves = readEves(state, t.eveListOffsets[li]!);
      const files = scene.levelFiles[li]!;
      const monsters = readMonsters(state, t.monsterOffsets[li]!);
      const id = di * 10 + li;
      index.push({ id, file: 'walker/dungeons.json' });
      return [{ id, level: li, stateOffset: off, grid: b64(grid), start: startPose({ grid, doors }, saved, li), doors, links, faces, eves, monsters, door: files.door, eve: files.eve, monsterFiles: monsterNames(li), rawMonsterFacing: li === scene.rawFacingLevel,
        monsterFrame: scene.frameOverride?.levels.includes(li) ? (state[scene.frameOverride.at - t.stateBase]! << 8) | state[scene.frameOverride.at - t.stateBase + 1]! : undefined }];
    });
    const dt0 = unpacked(`WAL/${dn.wal}.DT0`), dt1 = unpacked(`WAL/${dn.wal}.DT1`);
    const art = new Uint8Array(dt0.length + dt1.length);
    art.set(dt0, 0); art.set(dt1, dt0.length);
    writeJson(resolve(root, `walker/art/${dn.wal}.json`), { dt0: dt0.length, dt1: dt1.length, data: b64(art) }, false);
    return { index: di, tag: dn.tag, name: dn.name, wal: dn.wal, slot: NEW_GAME_SLOT, a6: t.a6, stateBase: t.stateBase, stateSize: t.stateSize, poseOffset: t.poseOffset, palette: t.palette, slots: t.slots, levels };
  });
  writeJson(resolve(root, 'walker/dungeons.json'), dungeons);
  writeJson(resolve(root, 'dungeon/levels-index.json'), { levels: index });
  return { dungeons: dungeons.length, levels: index.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = exportWalker();
  console.log(`evilsdoom/amigaaga walker: ${r.dungeons} dungeons, ${r.levels} levels`);
}
