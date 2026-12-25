/**
 * Gateway to the Savage Frontier (Amiga): walking, doors and the clock.
 *
 * Ports of the forward step (image 0x38BD8), its edge test (0x387AC), the
 * door attempts (0x38376 bash, 0x38670 pick, 0x38776 knock) and the clock
 * (0x1298C), checked against the game's own routines under Unicorn
 * (oracle/move.py, vectors/move.json.gz). Evidence:
 * docs/gatewaytothesavagefrontier/amiga/data-structure.md, section 10.
 */
import { doorAt, STEP, type Facing, type ViewMap } from './view.ts';

/** what the door attempts read of a character */
export interface Walker {
  strength: number;
  /** exceptional strength, 1..100 */
  exceptional: number;
  /** the 54 memorised spell slots (record +0x1E) */
  memorised: Uint8Array;
  /** open locks percentage (record +0xEB) */
  pick: number;
  /** a thief level (record +0x110 above 0), or an old one (+0x118) that the class check lets count */
  thief: boolean;
  /** record byte +0x19A is 0 (a member with it set rolls but cannot succeed) */
  ready: boolean;
}

export interface Offers { bash: boolean; pick: boolean; knock: boolean }

export interface MoveState {
  map: ViewMap;
  x: number;
  y: number;
  facing: Facing;
  /** which door attempts are still offered (all on when a game starts) */
  offers: Offers;
  /** script word 0x7ECA: bit 0 searching */
  search: number;
  /** script word 0x7EC9: 0xFF or more cancels the step (and is cleared) */
  blocked: number;
  /** word 0x4BE6 is not 0 (the default): a side without a wall is open whatever its door bits say */
  dungeon?: boolean;
}

export interface MoveHost {
  /** 1..sides */
  roll(sides: number): number;
  /** ask which way to try */
  choose(offered: Offers): 'bash' | 'pick' | 'knock' | 'exit';
}

export type MoveResult =
  | { kind: 'moved'; minutes: number }
  | { kind: 'stayed' }
  /** the game never returns from here (see `bashWizardLock`) */
  | { kind: 'hang' };

export const KNOCK = 0x1f;

const inside = (v: number) => v >= 0 && v <= 15;

/** true if stepping this way would leave the 16x16 map (the script word 0x7ED5 the step script sees) */
export function leavesMap(s: Pick<MoveState, 'map' | 'x' | 'y' | 'facing' | 'dungeon'>): boolean {
  if (!doorAt(s.map, s.x, s.y, s.facing, s.dungeon)) return false;
  const [dx, dy] = STEP[s.facing];
  return !inside(s.x + dx) || !inside(s.y + dy);
}

/** set a side's two door bits to 1 (open) */
function setDoorOpen(map: ViewMap, x: number, y: number, facing: Facing): void {
  if (!inside(x) || !inside(y)) return;
  const at = 0x300 + y * 16 + x;
  map.planes[at] = (map.planes[at] & ~(3 << facing)) | (1 << facing);
}

function openBothSides(s: MoveState): void {
  setDoorOpen(s.map, s.x, s.y, s.facing);
  setDoorOpen(s.map, s.x + STEP[s.facing][0], s.y + STEP[s.facing][1], ((s.facing + 4) % 8) as Facing);
}

/** die and highest winning roll for a locked door, by strength; null: no attempt */
function lockedDoorChance(m: Walker): readonly [sides: number, upTo: number] | null {
  const s = m.strength;
  if (s < 3 || s > 25) return null;
  if (s <= 7) return [6, 1];
  if (s <= 15) return [6, 2];
  if (s <= 17) return [6, 3];
  if (s === 18) return [6, m.exceptional < 51 ? 3 : m.exceptional < 99 ? 4 : 5];
  if (s <= 20) return [8, 7];
  if (s === 21) return [10, 9];
  if (s <= 23) return [12, 11];
  return s === 24 ? [20, 19] : [1, 1];
}

/** every member in turn until one opens it */
function bashLock(members: readonly Walker[], host: MoveHost): boolean {
  for (const m of members) {
    const chance = lockedDoorChance(m);
    if (!chance) continue;
    if (chance[0] === 1 || host.roll(chance[0]) <= chance[1]) return true;
  }
  return false;
}

/**
 * The door with code 3. The game's loop never goes on to the next member: the
 * first one rolls until he succeeds, and a first member who cannot succeed
 * (strength under 18 or over 25, or 18 with exceptional strength outside
 * 91..100) leaves it looping for ever. Strength under 18 or over 25 also
 * withdraws the offer.
 */
function bashWizardLock(s: MoveState, members: readonly Walker[], host: MoveHost): 'open' | 'fail' | 'hang' {
  const m = members[0];
  if (!m) return 'fail';
  const str = m.strength;
  if (str < 18 || str > 25) {
    s.offers.bash = false;
    return 'hang';
  }
  if (str === 25) return 'open';
  let sides = 6;
  let upTo: number;
  if (str === 18) {
    if (m.exceptional < 91 || m.exceptional > 100) return 'hang';
    upTo = m.exceptional === 100 ? 2 : 1;
  } else if (str <= 20) upTo = 3;
  else if (str <= 22) upTo = 4;
  else if (str === 23) upTo = 5;
  else [sides, upTo] = [8, 7];
  // at exceptional 100 a failed roll also withdraws the offer
  while (host.roll(sides) > upTo) if (str === 18 && m.exceptional === 100) s.offers.bash = false;
  return 'open';
}

function knock(members: readonly Walker[]): boolean {
  for (const m of members) {
    const slot = m.memorised.indexOf(KNOCK);
    if (slot >= 0) {
      m.memorised[slot] = 0;
      return true;
    }
  }
  return false;
}

/** one try per game, whatever happens */
function pickLock(s: MoveState, members: readonly Walker[], host: MoveHost): boolean {
  let open = false;
  for (const m of members) {
    if (host.roll(100) <= m.pick && m.ready) {
      open = true;
      break;
    }
  }
  s.offers.pick = false;
  return open;
}

function step(s: MoveState): MoveResult {
  s.x = (s.x + STEP[s.facing][0] + 16) % 16;
  s.y = (s.y + STEP[s.facing][1] + 16) % 16;
  return { kind: 'moved', minutes: s.search & 1 ? 10 : 1 };
}

/** the forward key on a dungeon map, after the level's step script has run */
export function forward(s: MoveState, members: readonly Walker[], host: MoveHost): MoveResult {
  if (s.blocked >= 0xff) {
    s.blocked = 0;
    return { kind: 'stayed' };
  }
  const door = doorAt(s.map, s.x, s.y, s.facing, s.dungeon);
  if (door === 0) return { kind: 'stayed' };
  if (door === 1) return step(s);

  const offered: Offers = {
    bash: s.offers.bash,
    pick: s.offers.pick && members.some((m) => m.thief),
    knock: s.offers.knock && members.some((m) => m.memorised.includes(KNOCK)),
  };
  if (!offered.bash && !offered.pick && !offered.knock) return { kind: 'stayed' };
  const way = host.choose(offered);
  // the answer is acted on whether or not that way was offered
  let open = false;
  if (way === 'knock') open = knock(members); // the party passes; the door stays shut
  else if (way === 'bash') {
    if (door === 3) {
      const r = bashWizardLock(s, members, host);
      if (r === 'hang') return { kind: 'hang' };
      open = r === 'open';
    } else open = bashLock(members, host);
    if (open) openBothSides(s);
  } else if (way === 'pick') {
    if (door === 3) s.offers.pick = false;
    else {
      open = pickLock(s, members, host);
      if (open) openBothSides(s);
    }
  }
  return open ? step(s) : { kind: 'stayed' };
}

/** the clock's seven words (script 0x4BC6..0x4BCC): tick, minute, ten minutes, hour, day, month, year */
export const CLOCK_LIMITS = [10, 10, 6, 24, 30, 12, 256] as const;

/**
 * Add `count` to clock word `digit` (1: minutes), carrying as the game does:
 * after each single unit every word over its limit gives one up to the next.
 * Returns how many years the party aged.
 */
export function advanceClock(clock: number[], count: number, digit: number): number {
  let years = 0;
  for (let n = 0; n < count; n++) {
    clock[digit] += 1;
    for (let i = 0; i < CLOCK_LIMITS.length; i++) {
      if (clock[i] < CLOCK_LIMITS[i]) continue;
      if (i === 6) years += 1; // the last word is never taken down again
      else {
        clock[i + 1] += 1;
        clock[i] -= CLOCK_LIMITS[i];
      }
    }
  }
  return years;
}
