/**
 * Treasures of the Savage Frontier (Amiga): the forward step and turning.
 *
 * `forward` is a port of the game's routine (image 0x346C0 with the move at
 * 0x33ECE), checked against it under Unicorn (oracle/move.py,
 * vectors/move.json.gz). Unlike Gateway's, it offers no way through a locked
 * door: only a side that reads 1 is stepped through. Where the game offers to
 * bash or pick is not yet found. Turning is code grade.
 */
import { advanceClock } from '../gatewaytothesavagefrontier/rules.ts';
import { doorAt, STEP, type Facing, type ViewMap } from '../gatewaytothesavagefrontier/view.ts';
import { wallAtTreasures } from './view.ts';

export interface MoveState {
  map: ViewMap;
  x: number;
  y: number;
  facing: Facing;
  /** script word 3: 0xFF or more cancels the step (and is cleared) */
  blocked: number;
  /** script word 0x19: bit 0 searching */
  search: number;
  /** script words 5..11 */
  clock: number[];
}

/** the door rule of Gateway with this game's walls: none outside the map */
export function sideAt(map: ViewMap, x: number, y: number, facing: Facing): number {
  const clamp = (v: number) => (v > 15 ? 0 : v < 0 ? 15 : v);
  if ((x < 0 || x > 15 || y < 0 || y > 15) && map.level === 0) return 0;
  if (wallAtTreasures(map, clamp(x), clamp(y), facing) === 0) return 1;
  return doorAt(map, x, y, facing);
}

export function forward(s: MoveState): 'moved' | 'stayed' {
  if (s.blocked >= 0xff) {
    s.blocked = 0;
    return 'stayed';
  }
  if (sideAt(s.map, s.x, s.y, s.facing) !== 1) return 'stayed';
  s.x = (s.x + STEP[s.facing][0] + 16) % 16;
  s.y = (s.y + STEP[s.facing][1] + 16) % 16;
  // one minute, or ten while searching
  advanceClock(s.clock, 1, s.search & 1 ? 2 : 1);
  return 'moved';
}

export const turn = (facing: Facing, by: 'left' | 'right' | 'about'): Facing =>
  ((facing + (by === 'left' ? 6 : by === 'right' ? 2 : 4)) % 8) as Facing;
