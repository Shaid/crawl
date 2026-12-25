/**
 * Perihelion (Amiga) dungeon movement rules: steps, teleports / ladders and door locks.
 * Ports of the main program's own routines (runtime addresses, image at $80000), checked against
 * them under Unicorn (oracle/move.py, __tests__/rules.test.ts):
 *
 *   $BCF26 'w'  $BCFDC 's'  $BD0A2 'a'  $BD150 'd'    step()
 *   $BDD0E  (run after every action)                   teleport()
 *   $BD31C..$BD370, $BD374, $BD3CC  (use-command)      useDoor()
 *
 * Coordinates are grid (x, y) with the game's facing (0 +y, 1 -x, 2 -y, 3 +x). `progress` is the
 * word $F2C1C that the records' stage ranges are compared with (and that they can raise).
 */

export type GameFacing = 0 | 1 | 2 | 3;
export const FWD: ReadonlyArray<readonly [number, number]> = [[0, 1], [-1, 0], [0, -1], [1, 0]];

export interface Grid { width: number; height: number; cells: number[] }

/** 12-byte record of list $C4C98; `type` 0 = no lock. */
export interface LockRecord { x: number; y: number; type: number; from: number; to: number; raise: number }
/** 22-byte record of list $C4CA0 (the trailing message pointer is not kept). */
export interface Teleport {
  x: number; y: number; toX: number; toY: number; facing: number; kind: number; from: number; to: number; raise: number;
}

export interface MoveState {
  dungeon: number;
  x: number; y: number; facing: GameFacing;
  /** $F2C08 / $F2C0C: where the last step started */
  px: number; py: number;
  progress: number;
  /** $F2C30: a party state word; only the value 2 matters here (lock types 8 and 9 give way) */
  mode: number;
}

export function cellAt(g: Grid, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= g.width || y >= g.height) return 1;
  return g.cells[y * g.width + x]!;
}

export type StepKey = 'w' | 's' | 'a' | 'd';
const REL: Record<StepKey, number> = { w: 0, d: 1, s: 2, a: 3 };
export type StepOutcome = 'ok' | 'blocked' | 'exit';

/** one step key; updates x, y, px, py */
export function step(g: Grid, st: MoveState, key: StepKey): StepOutcome {
  // dungeon 1, standing in an open doorway: only 's' moves, back to where the party came from
  if (st.dungeon === 1 && cellAt(g, st.x, st.y) === 3) {
    if (key === 's') { st.x = st.px; st.y = st.py; }
    return 'ok';
  }
  const [dx, dy] = FWD[(st.facing + REL[key]) & 3]!;
  const fromX = st.x, fromY = st.y;
  st.px = fromX; st.py = fromY;
  st.x = (fromX + dx) & 0xffff; st.y = (fromY + dy) & 0xffff;
  // one square of dungeon 5 stops being tested once the progress word reaches $33
  if (st.dungeon === 5 && st.x === 0x12 && st.y === 4 && st.progress >= 0x33) return 'ok';
  const v = cellAt(g, st.x, st.y);
  if (v === 1 || v === 2 || (st.dungeon === 4 && (v === 4 || v === 5))) {
    st.x = fromX; st.y = fromY;
    return 'blocked';
  }
  return v === 6 ? 'exit' : 'ok';
}

export interface TeleportResult {
  record: Teleport;
  /** false: the stage is outside the record's range; the party is put back and a message shown */
  taken: boolean;
  /** $BDE22 transition code (0 none) */
  transition: number;
  raised: boolean;
}

/** $BDD0E: the first record at the party's square, taken or refused. Returns null when none. */
export function teleport(g: Grid, list: readonly Teleport[], st: MoveState): TeleportResult | null {
  const r = list.find((t) => t.x === st.x && t.y === st.y);
  if (!r) return null;
  if (st.progress < r.from || st.progress > r.to) {
    st.x = st.px; st.y = st.py;
    return { record: r, taken: false, transition: 0, raised: false };
  }
  const source = cellAt(g, st.x, st.y);
  const raised = r.raise >= st.progress;
  if (raised) st.progress = r.raise;
  st.x = r.toX; st.y = r.toY; st.facing = r.facing as GameFacing;
  let transition = 0;
  if (r.kind === 1) transition = 1;
  else if (r.kind === 0) {
    if (st.dungeon === 3) transition = source === 5 ? 4 : 3;
    else if (st.dungeon === 5) transition = 2;
    else if (st.dungeon === 2) transition = 5;
  }
  return { record: r, taken: true, transition, raised };
}

/** the squares the interlocked lock types 6..9 watch ($BD3E6..$BD44A) */
const WATCHED: Record<number, readonly [number, number]> = { 6: [11, 6], 7: [11, 10], 8: [20, 7], 9: [16, 7] };

/**
 * $BD374 + $BD3CC: the lock type in force on the door at (x, y), 0 when it may be used. A type-0
 * record raises the progress word as a side effect, as in the game.
 */
export function lockOn(g: Grid, locks: readonly LockRecord[], x: number, y: number, st: MoveState): { type: number; raised: boolean } {
  let type = 0, raised = false;
  for (const r of locks) {
    if (r.x !== x || r.y !== y || st.progress < r.from || st.progress > r.to) continue;
    type = r.type;
    if (type === 0 && r.raise >= st.progress) { st.progress = r.raise; raised = true; }
    break;
  }
  const watched = WATCHED[type];
  if (watched) {
    const open = cellAt(g, watched[0], watched[1]) === 3;
    const overridden = (type === 8 || type === 9) && st.mode === 2;
    if (!open || overridden) type = 0;
  }
  return { type, raised };
}

export interface DoorResult { what: 'open' | 'close' | 'locked' | 'none'; lock: number; raised: boolean }

/** The use-command on the square ahead: toggles an unlocked door (2 closed, 3 open) in `g.cells`. */
export function useDoor(g: Grid, locks: readonly LockRecord[], st: MoveState): DoorResult {
  const [dx, dy] = FWD[st.facing]!;
  const x = st.x + dx, y = st.y + dy;
  const v = x >= 0 && y >= 0 && x < g.width && y < g.height ? g.cells[y * g.width + x]! : 1;
  if (v !== 2 && v !== 3) return { what: 'none', lock: 0, raised: false };
  const { type, raised } = lockOn(g, locks, x, y, st);
  if (type !== 0) return { what: 'locked', lock: type, raised };
  g.cells[y * g.width + x] = v === 2 ? 3 : 2;
  return { what: v === 2 ? 'open' : 'close', lock: 0, raised };
}
