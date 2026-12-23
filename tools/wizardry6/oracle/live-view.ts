/**
 * The 3D view on live memory, both sides (game-rules 21): cases (pose + maze-block edits + torch / door frames), the remake's render of a case
 * (`live-planes.ts` -> `view-model.ts` -> the package), the oracle's (`oracle.py live`: LAB_0554 on the edited block under Unicorn), and the case
 * sets. Node only; reads the user's scenario.dbs and the generated level / slot / atlas assets, never commits a byte of them.
 *
 * Case classes:
 * - `synth`: random poses on every level, 1-8 random bit-field writes (walls, feature, orientation, flagP / flagQ) mostly on the cells in view,
 *   some anywhere in the block; random torch frame; a quarter get a closed door straight ahead and a door frame -1..2.
 * - `door`: every level's closed doors (front code 3 at depth 0) on the static maze, frames 1 and 2 (the opening animation).
 * - `torch`: poses with a torch in view (code 8, front / lateral / perpendicular), frame 1.
 * - `entity`: the maze block after an entity handler of kind 10, 21 or 23 ran in the engine (every slot on the user's levels, entered as the engine
 *   tests do); the edits are recomputed from the engine at run time, so the committed vector holds only the slot and the pose.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IndexedSurface, compositeDrawList } from '@seer-project/dungeon';
import type { SlotTableFile } from '@seer-project/dungeon/schema';
import type { PieceBank } from '@seer-project/dungeon';
import { buildViewItems } from '../view-model';
import { evalCellFace, stepForward, type CellPlanes } from '../evaluate-cell';
import { BLOCK_FIELDS, BLOCK_SIZE, blockCellOf, blockField, livePlanes, setBlockField, type BlockField, type PlaneBase } from '../live-planes';
import { SEC2, L2_BASE, L2_STRIDE, L3_BASE, L3_STRIDE } from '../remake/image';
import { makeEngine, runMapEditSlot, viewPlanes, type W6State, type W6World } from '../remake/engine';
import { loadAssets, retailFiles } from '../remake/node-files';

export type Edit = [BlockField, number, number];
export interface LiveCase {
  cls: 'synth' | 'door' | 'torch' | 'entity';
  level: number; x: number; y: number; f: number;
  edits?: Edit[]; torch?: number; door?: number;
  /** entity cases: the section-3 slot whose handler made the edits */
  slot?: number;
}

export const DATA = resolve(process.env.W6_DATA ?? 'data/wizardry6/amiga');
export const ASSETS = resolve('public/assets/wizardry6/amiga');
export const VIEW_BYTES = 176 * 112;

export interface LevelBase { base: PlaneBase; origin: { x: number; y: number }; planes: CellPlanes }
const LEVELS = new Map<number, LevelBase>();
export function levelBase(id: number): LevelBase {
  let l = LEVELS.get(id);
  if (!l) {
    const d = JSON.parse(readFileSync(resolve(ASSETS, `dungeon/level${String(id).padStart(2, '0')}.json`), 'utf8'));
    const u = d.units[0].planes;
    const planes: CellPlanes = { width: d.cellSpace.width, height: d.cellSpace.height, wallA: u.wallA, wallB: u.wallB, feature: u.feature, orient: u.orient, flagP: u.flagP, flagQ: u.flagQ, region: u.region, level: id };
    l = { base: { ...planes, region: u.region, level: id }, origin: d.origin ?? { x: 0, y: 0 }, planes };
    LEVELS.set(id, l);
  }
  return l;
}

let SCEN: Uint8Array | null = null;
/** the level's maze block as scenario.dbs holds it (the new-game state the engine and the oracle start from) */
export function baseBlock(level: number): Uint8Array {
  SCEN ??= new Uint8Array(readFileSync(resolve(DATA, 'scenario.dbs')));
  return SCEN.slice(SEC2.off + level * SEC2.size, SEC2.off + (level + 1) * SEC2.size);
}
export function editedBlock(level: number, edits: readonly Edit[] = []): Uint8Array {
  const b = baseBlock(level);
  for (const [f, c, v] of edits) setBlockField(b, f, c, v);
  return b;
}

/** the remake's planes for a case (the null control `staticPlanes` keeps the level file's) */
export function casePlanes(c: LiveCase, edits = c.edits ?? []): CellPlanes {
  const L = levelBase(c.level), b = editedBlock(c.level, edits);
  return livePlanes(L.base, L.origin, off => b[off]!);
}

/** the remake's 176x112 viewport (palette indices) for a case */
export function renderCase(c: LiveCase, slots: SlotTableFile, bank: PieceBank, o: { planes?: CellPlanes; torch?: number; door?: number } = {}): Uint8Array {
  const L = levelBase(c.level), planes = o.planes ?? casePlanes(c);
  const s = new IndexedSurface(slots.surface.width, slots.surface.height);
  s.clear(0);
  compositeDrawList(s, { [slots.banks[0]!.id]: bank }, slots, buildViewItems(planes, c.x, c.y, c.f, slots, L.origin, o.torch ?? c.torch ?? 0, o.door ?? c.door ?? 0));
  const out = new Uint8Array(VIEW_BYTES);
  for (let r = 0; r < 112; r++) out.set(s.data.subarray((32 + r) * 320 + 72, (32 + r) * 320 + 248), r * 176);
  return out;
}

export const hashView = (v: Uint8Array): string => createHash('sha256').update(v).digest('hex').slice(0, 24);

/** a deterministic generator (the same LCG as oracle-parity.test.ts) */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
}

function inRegion(L: LevelBase): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [], p = L.planes;
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) if ((p.region![y * p.width + x] ?? -1) >= 0) out.push({ x, y });
  return out;
}
const FIELD_WEIGHTS: Array<[BlockField, number]> = [['wallA', 20], ['wallB', 20], ['feature', 30], ['orient', 10], ['flagP', 10], ['flagQ', 10]];

export function synthCases(seed: number, n: number): LiveCase[] {
  const rand = rng(seed), pick = <T>(a: readonly T[]): T => a[Math.floor(rand() * a.length)]!;
  const field = (): BlockField => { let k = rand() * 100; for (const [f, w] of FIELD_WEIGHTS) { if ((k -= w) < 0) return f; } return 'feature'; };
  const out: LiveCase[] = [];
  for (let i = 0; i < n; i++) {
    const level = Math.floor(rand() * 14), L = levelBase(level), at = pick(inRegion(L)), f = Math.floor(rand() * 4);
    const b = baseBlock(level), read = (o: number) => b[o]!;
    const edits: Edit[] = [];
    const k = 1 + Math.floor(rand() * 8);
    for (let e = 0; e < k; e++) {
      let cell: number;
      if (rand() < 0.75) {   // a cell in the view cone: depth 0-3, lateral -2..2
        const d = Math.floor(rand() * 4), lat = Math.floor(rand() * 5) - 2, c = stepForward(at.x, at.y, f, d);
        const dx = [1, 0, -1, 0][f]!, dy = [0, -1, 0, 1][f]!;   // the party's right in grid terms (facing 0 = +y)
        const x = c.x + lat * dx, y = c.y + lat * dy;
        cell = x >= 0 && y >= 0 && x < L.planes.width && y < L.planes.height ? blockCellOf(L.base, L.origin, read, x, y) : -1;
        if (cell < 0) continue;
      } else cell = Math.floor(rand() * 768);
      const fl = field();
      edits.push([fl, cell, Math.floor(rand() * (1 << BLOCK_FIELDS[fl].bits))]);
    }
    const c: LiveCase = { cls: 'synth', level, x: at.x, y: at.y, f, edits, torch: rand() < 0.5 ? 1 : 0, door: 0 };
    if (rand() < 0.25) {   // a closed door straight ahead, and a door frame
      const own = f === 0 || f === 1, nb = own ? at : stepForward(at.x, at.y, f, 1);
      const cell = nb.x >= 0 && nb.y >= 0 && nb.x < L.planes.width && nb.y < L.planes.height ? blockCellOf(L.base, L.origin, read, nb.x, nb.y) : -1;
      if (cell >= 0) { edits.push([f === 0 || f === 2 ? 'wallA' : 'wallB', cell, 3]); c.door = Math.floor(rand() * 4) - 1; }
    }
    out.push(c);
  }
  return out;
}

/** every closed door straight ahead (front code 3 at depth 0) on the static maze, with door frames 1 and 2 */
export function doorCases(perLevel = 1e9): LiveCase[] {
  const out: LiveCase[] = [];
  for (let level = 0; level < 14; level++) {
    const L = levelBase(level);
    let n = 0;
    for (const { x, y } of inRegion(L)) for (let f = 0; f < 4 && n < perLevel; f++) {
      if (evalCellFace(L.planes, x, y, f, 0) !== 3) continue;
      for (const door of [1, 2]) out.push({ cls: 'door', level, x, y, f, torch: 0, door });
      n++;
    }
  }
  return out;
}

/** poses with a torch (code 8) in view: the front or a lateral face at depth 0-2, frame 1 */
export function torchCases(perLevel = 1e9): LiveCase[] {
  const out: LiveCase[] = [];
  for (let level = 0; level < 14; level++) {
    const L = levelBase(level);
    let n = 0;
    for (const { x, y } of inRegion(L)) for (let f = 0; f < 4 && n < perLevel; f++) {
      let hit = false;
      for (let d = 0; d < 3 && !hit; d++) { const c = stepForward(x, y, f, d); for (const lat of [-1, 0, 1]) if (evalCellFace(L.planes, c.x, c.y, f, lat) === 8) hit = true; }
      if (!hit) continue;
      out.push({ cls: 'torch', level, x, y, f, torch: 1, door: 0 });
      n++;
    }
  }
  return out;
}

/** the field writes that turn the base block into `block` */
export function editsOf(level: number, block: (off: number) => number): Edit[] {
  const b = baseBlock(level), out: Edit[] = [];
  for (let o = 0; o < BLOCK_SIZE; o++) if (o >= 0x1e0 && o < 0x1f8 && b[o] !== block(o)) throw new Error('region origins changed');
  for (const f of Object.keys(BLOCK_FIELDS) as BlockField[]) {
    for (let cell = 0; cell < 768; cell++) {
      const v = blockField(block, f, cell);
      if (v !== blockField(o => b[o]!, f, cell)) out.push([f, cell, v]);
    }
  }
  return out;
}

export const haveLiveData = (): boolean =>
  ['scenario.dbs', 'Bane', 'mazedata.ega', 'newgame.dbs'].every(f => existsSync(resolve(DATA, f))) &&
  ['dungeon/slots.json', 'maps/mazedata-indexed.png', 'dungeon/level13.json'].every(f => existsSync(resolve(ASSETS, f)));

/**
 * The engine side of the `entity` cases: every slot of kinds 10, 21 and 23 on the user's levels, its handler run by the engine with the party on
 * the slot's cell and the dispatcher's cursor on the slot, whatever its trigger flags say (`runMapEditSlot`). Returned when the block changed.
 */
export interface EntityVisit { level: number; slot: number; kind: number; st: W6State; edits: Edit[] }
let ENGINE: { E: ReturnType<typeof makeEngine>; world: W6World } | null = null;
function engine() {
  if (!ENGINE) { const E = makeEngine(loadAssets(false)); ENGINE = { E, world: E.load(retailFiles(), 'amiga') as W6World }; }
  return ENGINE;
}
export function entityVisits(only?: { level: number; slot: number }): EntityVisit[] {
  const { E, world } = engine(), out: EntityVisit[] = [];
  for (let lv = 0; lv < 14; lv++) {
    if (only && only.level !== lv) continue;
    const L = world.levels[lv]!, base = L3_BASE + lv * L3_STRIDE, m0 = E.newGame(world, 1, { start: 'stub' }).m;
    for (let i = 0; i < 144; i++) {
      if (only && only.slot !== i) continue;
      const kind = m0.u8(base + 864 + i), o = L.links.regionOrigin[m0.u8(base + 1296 + i)];
      if (![10, 21, 23].includes(kind) || !o) continue;
      const x = o.x + m0.u8(base + 1008 + i), y = o.y + m0.u8(base + 1152 + i);
      if (x < 0 || y < 0 || x >= L.width || y >= L.height || (L.planes.region?.[y * L.width + x] ?? -1) < 0) continue;
      // the handler on its own: placed on its square without entering the dungeon (the opening closes a gate on level 0, and arriving scans the square's other slots)
      const st = E.newGame(world, 7 + i, { start: 'create' });
      st.mode = 'explore'; st.pose = { level: lv, x, y, facing: 0 };
      runMapEditSlot(st, i);
      const blk = L2_BASE + lv * L2_STRIDE, edits = editsOf(lv, off => st.m.u8(blk + off));
      if (edits.length) out.push({ level: lv, slot: i, kind, st, edits });
    }
  }
  return out;
}
/** render poses for a visit: for each edited cell (up to 2), the cell itself in four facings and the cells one and two steps away facing it */
export function entityCases(v: EntityVisit): LiveCase[] {
  const L = levelBase(v.level), b = editedBlock(v.level, v.edits), out: LiveCase[] = [], seen = new Set<string>();
  const W = L.planes.width, H = L.planes.height, ok = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && (L.planes.region![y * W + x] ?? -1) >= 0;
  const cells = [...new Set(v.edits.map(e => e[1]))].slice(0, 2);
  for (const cell of cells) {
    const r = cell >> 6, x = b[0x1e0 + r]! + (cell & 7) - L.origin.x, y = b[0x1ec + r]! + ((cell >> 3) & 7) - L.origin.y;
    if (!ok(x, y) || L.planes.region![y * W + x] !== r) continue;
    const add = (px: number, py: number, f: number) => { const k = `${px},${py},${f}`; if (ok(px, py) && !seen.has(k)) { seen.add(k); out.push({ cls: 'entity', level: v.level, slot: v.slot, x: px, y: py, f, torch: 0, door: 0 }); } };
    for (let f = 0; f < 4; f++) { add(x, y, f); for (const d of [1, 2]) { const p = stepForward(x, y, (f + 2) & 3, d); add(p.x, p.y, f); } }
  }
  return out;
}
/** the engine's own view planes after the visit (what the shell draws) */
export const engineViewPlanes = (v: EntityVisit): CellPlanes => viewPlanes(v.st);
