/**
 * Abandoned Places 1 (Amiga) dungeon model for the walker: levels, movement and the view.
 * The view itself is `draw.ts` (walls and every object layer, checked against the game's routines).
 * Movement is the party's can-step test 0x5C0C. Monsters, doors and items are shown as the level
 * starts: nothing moves, opens or is picked up. Pure: no DOM, no fs.
 */
import { LIST_BITS, Tables, makeScene, rd16, renderScreen, windowOf, type Art, type Flags, type Scene } from './draw.ts';

export { VIEW_W, VIEW_H } from './draw.ts';

export type Facing = 0 | 1 | 2 | 3; // 0 = north (-y), 1 = east, 2 = south, 3 = west (move tables 0xAD62)
export const DELTAS: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const SOLID = 0x0001, ILLUSORY = 0x2000, MONSTER_BLOCK = 0x4000;

export interface Teleport { type: number; x: number; y: number; dx: number; dy: number; facing: number; area: number; level: number }
export interface Ap1Level {
  id: number; label: string; index: number; file: string;
  areas: number[][]; teleports: Teleport[];
  start: { x: number; y: number; facing: number; area: number };
  /** Runtime grid (level words plus list flags) and the ten object lists. */
  scene: Scene;
}
export interface LevelJson {
  id: number; label: string; index: number; file: string; grid: number[]; areas: number[][];
  teleports: Teleport[]; records: string[][]; start: Ap1Level['start'];
}
export interface TablesJson { data: { at: number; b64: string }[] }
export interface ArtJson { fixed: { name: string; slot: number }[]; areas: ({ name: string; slot: number }[] | null)[][] }

export function fromB64(s: string): Uint8Array { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }
export function decodeTables(j: TablesJson): Tables { return new Tables(j.data.map((r) => ({ at: r.at, b: fromB64(r.b64) }))); }
export function decodeLevel(j: LevelJson): Ap1Level {
  const { grid, records, ...rest } = j;
  return { ...rest, scene: makeScene(grid, records.map((l) => l.map(fromB64))) };
}

/** The buffers in force in one area: every file under the variable the loader puts it in. */
export function areaArt(art: ArtJson, level: number, area: number, file: (name: string) => Uint8Array | undefined): Art {
  const out = new Map<number, Uint8Array>();
  const themed = art.areas[level][area] ?? art.areas[level][0] ?? [];
  for (const { name, slot } of [...art.fixed, ...themed]) {
    const b = file(name);
    if (b) out.set(slot, b);
  }
  return out;
}

export function cellAt(l: Ap1Level, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= 32 || y >= 32) return 0;
  return l.scene.grid[y * 32 + x];
}
export function teleportAt(l: Ap1Level, x: number, y: number): Teleport | undefined {
  return l.teleports.find((t) => t.x === x && t.y === y);
}
const bit = (list: number): number => 1 << LIST_BITS[list];
const recordsAt = (l: Ap1Level, list: number, x: number, y: number): Uint8Array[] =>
  l.scene.lists[list].filter((r) => rd16(r, 0) !== 0 && rd16(r, 2) === x && rd16(r, 4) === y);

/**
 * 0x5C0C: rock and monsters block. A square with a list 7 record can be entered only when a record
 * there is a teleport (type 5 or 6). A door square is entered when the door's state (low 3 bits) is
 * 2 or more. The words 0x2000 (illusory wall) and 0x4000 (monster barrier) do not block the party.
 */
export function canEnter(l: Ap1Level, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= 32 || y >= 32) return false;
  const v = cellAt(l, x, y);
  if (v & (SOLID | bit(8))) return false;
  if (v & bit(7)) return recordsAt(l, 7, x, y).some((r) => rd16(r, 0) === 5 || rd16(r, 0) === 6);
  if (v & bit(6)) {
    const door = recordsAt(l, 6, x, y)[0];
    if (door && (door[9] & 7) < 2) return false;
  }
  return true;
}

/** Walker aid, not the game's rule: open or close the door on a square without its lock. */
export function toggleDoor(l: Ap1Level, x: number, y: number): boolean {
  const door = x >= 0 && y >= 0 && x < 32 && y < 32 ? recordsAt(l, 6, x, y)[0] : undefined;
  if (!door) return false;
  door[9] = (door[9] & 0xf8) | ((door[9] & 7) < 2 ? 4 : 1);
  return true;
}

/** The 144x96 view as palette indices. */
export function renderView(l: Ap1Level, t: Tables, art: Art, px: number, py: number, facing: Facing, flags: Flags = {}): Uint8Array {
  return windowOf(renderScreen(t, art, l.scene, px, py, facing, flags));
}

/** 12-bit Amiga RGB -> 8-bit. */
export function paletteRGB(words: number[]): [number, number, number][] {
  return words.map((w) => [((w >> 8) & 15) * 17, ((w >> 4) & 15) * 17, (w & 15) * 17]);
}
