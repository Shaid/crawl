/**
 * Party movement for the walker, from the decoded data (browser safe).
 *
 * Teleporter fields are read by the program as in Dungeon Master 1 (checked by
 * running its accessors); its test of the square's open bit and of the scope
 * mask was read from the code. Door states and pits follow Dungeon Master 1
 * and are not checked against this program. Teleporter rotation is ignored.
 */
import type { QuestMap } from './dungeon.ts';

export interface Position {
  map: number;
  x: number;
  y: number;
  /** 0 north, 1 east, 2 south, 3 west. */
  direction: number;
}

export interface StepResult {
  position?: Position;
  message?: string;
}

export const levelId = (dungeon: number, map: number): number => dungeon * 16 + map;

const WALL = 0;
const PIT = 2;
const STAIRS = 3;
const DOOR = 4;
const TELEPORTER = 5;
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

/** Follow teleporters and pits from a square the party has just entered. */
function arrive(maps: readonly QuestMap[], at: Position): StepResult {
  let p = at;
  for (let hop = 0; hop < 16; hop++) {
    const map = maps[p.map]!;
    const v = map.columns[p.x]![p.y]!;
    if (v >> 5 === TELEPORTER && v & 8) {
      const t = map.squares.find((s) => s.x === p.x && s.y === p.y)?.things.find((x) => x.type === 1);
      // Scope bit 14: the teleporter takes the party.
      if (!t || !((t.words[0]! >> 14) & 1)) break;
      const [w0, w1] = [t.words[0]!, t.words[1]!];
      p = { ...p, map: w1 >> 8, x: w0 & 31, y: (w0 >> 5) & 31 };
      continue;
    }
    if (v >> 5 === PIT && v & 8) {
      const gx = map.offsetX + p.x;
      const gy = map.offsetY + p.y;
      const below = maps.findIndex((o) => o.level === map.level + 1 && o.columns[gx - o.offsetX]?.[gy - o.offsetY] !== undefined);
      if (below < 0) break;
      p = { ...p, map: below, x: gx - maps[below]!.offsetX, y: gy - maps[below]!.offsetY };
      continue;
    }
    break;
  }
  const here = maps[p.map]?.columns[p.x]?.[p.y];
  return { position: p, message: here !== undefined && here >> 5 === STAIRS ? 'Stairs (not followed).' : undefined };
}

/**
 * One step towards `way`. With `stay`, `from` itself is entered instead (the
 * start of a game).
 */
export function step(maps: readonly QuestMap[], from: Position, way: number, noclip: boolean, stay = false): StepResult {
  if (stay) return arrive(maps, from);
  const x = from.x + DX[way]!;
  const y = from.y + DY[way]!;
  const v = maps[from.map]!.columns[x]?.[y];
  if (v === undefined) return { message: 'Edge of the map.' };
  if (!noclip) {
    if (v >> 5 === WALL) return {};
    const state = v & 7;
    if (v >> 5 === DOOR && state >= 1 && state <= 4) return { message: 'The door is closed.' };
  }
  const to = { ...from, x, y };
  return noclip ? { position: to } : arrive(maps, to);
}
