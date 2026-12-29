/**
 * What happens on a square in Wizardry 7 Gold: the special records of SCENARIO.GLD section 3
 * and the rules of a step, ported from WIZARD.EXE (CODE 0x415ECA step, 0x41624D move,
 * 0x48709C hazard, 0x478599 record dispatch; docs/wizardry7/pc/data-structure.md
 * "Square records"). Compared with the program under Unicorn (oracle/squares_oracle.py).
 *
 * The message numbers and level lists the program has in its code are not repeated here:
 * squares-program.ts reads them from the user's WIZARD.EXE.
 */
import type { SquareProgram, Hazards } from './squares-program.ts';

export const MAZE_SIZE = 2768;
export const SPEC_SIZE = 2896;
export const SPEC_RECORDS = 240;
export const LEVELS = 32;

/** One level's records. The maze bytes are changed by some records. */
export interface LevelData {
  maze: Uint8Array;
  spec: Uint8Array;
}
export interface World {
  level(n: number): LevelData;
}

export interface SquareRecord {
  index: number;
  /** 1..25; 0 = unused */
  kind: number;
  block: number;
  col: number;
  row: number;
  /** flag number that switches the record off once set (0 = never) */
  once: number;
  /** words at +0x000, +0x1E0, +0x3C0 and the byte at +0xA50; meaning depends on the kind */
  a: number;
  b: number;
  bits: number;
  arg: number;
}

const word = (s: Uint8Array, at: number): number => ((s[at]! | (s[at + 1]! << 8)) << 16) >> 16;

export function squareRecord(spec: Uint8Array, i: number): SquareRecord {
  return {
    index: i,
    kind: spec[0x5a0 + i]!,
    col: spec[0x690 + i]!,
    row: spec[0x780 + i]!,
    block: spec[0x870 + i]!,
    once: spec[0x960 + i]!,
    arg: spec[0xa50 + i]!,
    a: word(spec, i * 2),
    b: word(spec, 0x1e0 + i * 2),
    bits: word(spec, 0x3c0 + i * 2) & 0xffff,
  };
}

/** First record of each block (+0xB40). */
export const firstRecord = (spec: Uint8Array, block: number): number => spec[0xb40 + block]!;

/** `count` bits of a 16-bit word from bit `start` (CODE 0x431C3B). */
export const field = (w: number, start: number, count: number): number => (w >> start) & ((1 << count) - 1);

export const getBit = (bytes: Uint8Array, n: number): number => ((bytes[n >> 3] ?? 0) >> (n & 7)) & 1;
export function setBit(bytes: Uint8Array, n: number, value: number): void {
  if (n < 0 || n >> 3 >= bytes.length) return;
  if (value) bytes[n >> 3]! |= 1 << (n & 7);
  else bytes[n >> 3]! &= ~(1 << (n & 7));
}

/** Why the program leaves the walking screen. */
export type Mode =
  | 'walk' | 'dead' | 'leave'
  | 'fight' | 'meeting' | 'treasure' | 'screen9' | 'screen12';

export type SquareEvent =
  /** a text window: the run of messages from this number */
  | ['text', number]
  /** one message on the message line */
  | ['line', number]
  /** the door being opened by the step that goes through it */
  | ['door']
  /** the program rolls for the party to notice something */
  | ['search']
  /** damage from the square (needs a party) */
  | ['water']
  | ['hazard']
  /** a record that needs a party or a part that is not ported */
  | ['unported', number];

export interface PartyState {
  level: number;
  block: number;
  col: number;
  row: number;
  gx: number;
  gy: number;
  /** 0 north, 1 east */
  facing: number;
  mode: Mode;
  /** next record to look at, -1 none */
  cursor: number;
  /** facing that a record waits for, -1 none */
  gate: number;
  /** per direction: what the square's record does to the edge (0..3) */
  pass: number[];
  /** level flags, 128 per level, and the copy the program keeps across levels */
  flags: Uint8Array;
  keep: Uint8Array;
  /** the block last found by a search of the grid */
  lastBlock: number;
  /** game clock in minutes */
  time: number;
}

export interface Ctx {
  world: World;
  program: SquareProgram;
  /** the program's random(n): 0..n-1 */
  random(n: number): number;
  events: SquareEvent[];
}

export function newState(level: number, block: number, col: number, row: number, facing: number, world: World): PartyState {
  const { maze, spec } = world.level(level);
  return {
    level, block, col, row, facing,
    gx: maze[0x490 + block]! + col,
    gy: maze[0x4a0 + block]! + row,
    mode: 'walk',
    cursor: firstRecord(spec, block),
    gate: -1,
    pass: [0, 0, 0, 0],
    flags: new Uint8Array(LEVELS * 16),
    keep: new Uint8Array(LEVELS * 16 + 32),
    lastBlock: block,
    time: 720,
  };
}

const holds = (maze: Uint8Array, b: number, gx: number, gy: number): boolean => {
  const ox = maze[0x490 + b]!;
  const oy = maze[0x4a0 + b]!;
  return ox <= gx && ox + 7 >= gx && oy <= gy && oy + 7 >= gy;
};

interface Place { col: number; row: number; block: number }

/**
 * The block that holds grid square (gx,gy): the preferred one, the last one found, then the
 * others in turn (CODE 0x486705). False, leaving `at` alone, if none does.
 */
function locate(s: PartyState, maze: Uint8Array, at: Place, gx: number, gy: number): boolean {
  let found = -1;
  if (holds(maze, at.block, gx, gy)) found = at.block;
  else if (holds(maze, s.lastBlock, gx, gy)) found = s.lastBlock;
  else {
    for (let b = (at.block + 1) & 15; b !== at.block; b = (b + 1) & 15) {
      if (holds(maze, b, gx, gy)) { found = b; break; }
    }
  }
  if (found < 0) return false;
  at.col = gx - maze[0x490 + found]!;
  at.row = gy - maze[0x4a0 + found]!;
  at.block = found;
  s.lastBlock = found;
  return true;
}

const cellOf = (at: Place): number => at.block * 64 + at.row * 8 + at.col;

function packedGet(maze: Uint8Array, base: number, index: number, width: number): number {
  const bit = index * width;
  const at = base + (bit >> 3);
  return ((maze[at]! | (maze[at + 1]! << 8)) >> (bit & 7)) & ((1 << width) - 1);
}
function packedSet(maze: Uint8Array, base: number, index: number, width: number, value: number): void {
  for (let k = 0; k < width; k++) setBit(maze.subarray(base), index * width + k, (value >> k) & 1);
}

/** Move `n` squares on the grid and forget what the last square's record said (CODE 0x486E53). */
function shift(s: PartyState, dir: number, n: number): void {
  s.pass = [0, 0, 0, 0];
  if (dir === 0) s.gy += n;
  else if (dir === 1) s.gx += n;
  else if (dir === 2) s.gy -= n;
  else s.gx -= n;
}

/** Find the block of the new grid square; off the blocks is death. */
function land(s: PartyState, ctx: Ctx): boolean {
  if (locate(s, ctx.world.level(s.level).maze, s, s.gx, s.gy)) return true;
  s.mode = 'dead';
  ctx.events.push(['line', ctx.program.messages.offMap]);
  return false;
}

/** 0 none, 1 water, 2 and 4 death, 3 damage (CODE 0x48709C). */
export function hazardAt(maze: Uint8Array, level: number, block: number, cell: number, h: Hazards): number {
  let out = 0;
  if (getBit(maze.subarray(0x9b0), cell)) {
    const rule = h.first[level];
    if (rule && block >= rule.minBlock) out = rule.value;
  }
  if (getBit(maze.subarray(0x8b0), cell)) {
    const v = h.second[level];
    if (v) out = v;
  }
  if (getBit(maze.subarray(0x930), cell)) {
    const v = h.third[level] ?? h.thirdPast;
    if (v) out = v;
  }
  return out;
}

/** The value on an edge of the party's square, past the blocks `outside` (CODE 0x416137). */
function edgeValue(s: PartyState, maze: Uint8Array, dir: number, outside: number): number {
  if (dir === 0) return packedGet(maze, 0x90, cellOf(s), 4);
  if (dir === 1) return packedGet(maze, 0x290, cellOf(s), 4);
  // the neighbour south or west, by the first block that holds it, as maze.ts `edge`
  const x = s.gx - (dir === 3 ? 1 : 0);
  const y = s.gy - (dir === 2 ? 1 : 0);
  let n = holds(maze, s.block, x, y) ? s.block : -1;
  for (let b = 0; n < 0 && b < 16; b++) if (holds(maze, b, x, y)) n = b;
  if (n < 0) return outside;
  const cell = n * 64 + (y - maze[0x4a0 + n]!) * 8 + (x - maze[0x490 + n]!);
  return packedGet(maze, dir === 2 ? 0x90 : 0x290, cell, 4);
}

/**
 * A step: `rel` 0 ahead, 1 right, 2 back, 3 left (CODE 0x415ECA). `outside` is the edge
 * value past the blocks (maze.ts `outsideValue`). Returns whether the party moved.
 */
export function step(s: PartyState, rel: number, outside: number, ctx: Ctx): boolean {
  if (s.mode !== 'walk') return false;
  const dir = (rel + s.facing + 4) & 3;
  const { maze, spec } = ctx.world.level(s.level);
  const value = edgeValue(s, maze, dir, outside);
  const state = s.pass[dir]!;
  const ahead = dir === s.facing;
  const blocked = (): boolean => {
    ctx.events.push(['line', ctx.program.messages.blocked]);
    return false;
  };
  if (state === 0) {
    if (value === 3 && ahead) ctx.events.push(['door']);
    else if (value >= 2 && value !== 5) return blocked();
  } else if (state === 3) {
    if (value !== 2) return blocked();
  } else {
    if ((value === 6 || value === 3) && ahead) {
      ctx.events.push(['line', ctx.program.messages.locked]);
      return false;
    }
    return blocked();
  }
  shift(s, dir, 1);
  if (!land(s, ctx)) return false;
  const hazard = hazardAt(maze, s.level, s.block, cellOf(s), ctx.program.hazards);
  if (hazard === 2 || hazard === 4) {
    s.mode = 'dead';
    ctx.events.push(['line', hazard === 2 ? ctx.program.messages.death2 : ctx.program.messages.offMap]);
    return false;
  }
  if (hazard === 1) ctx.events.push(['water']);
  if (hazard === 3) ctx.events.push(['hazard']);
  s.cursor = firstRecord(spec, s.block);
  arrive(s, ctx);
  return true;
}

/** A turn: `by` 1 right, 3 left. A record waiting for this facing runs again. */
export function turn(s: PartyState, by: 1 | 3, ctx: Ctx): void {
  if (s.mode !== 'walk') return;
  s.facing = (s.facing + by) & 3;
  if (s.facing !== s.gate) return;
  s.cursor = firstRecord(ctx.world.level(s.level).spec, s.block);
  arrive(s, ctx);
}

/** The next record of the party's square from `start`, or -1 (CODE 0x4868F9). */
export function findRecord(s: PartyState, spec: Uint8Array, start: number): number {
  for (let i = start; i >= 0 && i < SPEC_RECORDS; i++) {
    if (spec[0x870 + i] !== s.block) return -1;
    if (spec[0x690 + i] === s.col && spec[0x780 + i] === s.row && spec[0x5a0 + i]! > 0
      && !getBit(s.flags, s.level * 128 + spec[0x960 + i]!)) return i;
  }
  return -1;
}

/** Switch the record off: 1 until the program reloads the flags, more for good (CODE 0x477DC4). */
function markOnce(s: PartyState, r: SquareRecord, n: number): void {
  if (n <= 0 || r.once <= 0) return;
  setBit(s.flags, s.level * 128 + r.once, 1);
  if (n > 1) setBit(s.keep, s.level * 128 + r.once, 1);
}

/** Exchange two level flags by `cond` (CODE 0x477E68). */
function swapFlags(s: PartyState, a: number, b: number, cond: boolean): void {
  const [off, on] = cond ? [b, a] : [a, b];
  for (const [n, v] of [[off, 0], [on, 1]] as const) {
    if (!n) continue;
    setBit(s.flags, s.level * 128 + n, v);
    setBit(s.keep, s.level * 128 + n, v);
  }
}

/** A record's `bits` hold the target square of kinds 1, 10 and 23. */
export const targetOf = (bits: number): Place => ({ col: field(bits, 0, 3), row: field(bits, 3, 3), block: field(bits, 6, 4) });

/** Run the records of the party's square (CODE 0x478599). */
export function arrive(s: PartyState, ctx: Ctx): void {
  s.gate = -1;
  // a chain of teleports can come back to its start; the program would loop for ever
  for (let guard = 0; guard < 64; guard++) {
    const { spec } = ctx.world.level(s.level);
    s.cursor = findRecord(s, spec, s.cursor);
    if (s.cursor < 0) return;
    const goOn = run(s, squareRecord(spec, s.cursor), ctx);
    if (s.mode !== 'walk') return;
    if (goOn) s.cursor++;
  }
}

/** One record; false if it has already set the cursor itself. */
function run(s: PartyState, r: SquareRecord, ctx: Ctx): boolean {
  const { events } = ctx;
  const facingOk = (dir: number): boolean => {
    s.gate = dir;
    return s.facing === dir;
  };
  switch (r.kind) {
    case 1:
      return moveTo(s, r, ctx);
    case 2:
      return forced(s, r, ctx);
    case 3: // a find
      if (field(r.bits, 14, 1) && !facingOk(field(r.bits, 12, 2))) break;
      if (r.a > 0) events.push(['text', r.a]);
      if (!field(r.bits, 8, 1)) s.mode = 'treasure';
      break;
    case 4: // a fight
      s.mode = 'fight';
      markOnce(s, r, field(r.bits, 1, 2));
      s.cursor++;
      break;
    case 5: // a meeting
      if (field(r.bits, 2, 1) && !facingOk(field(r.bits, 0, 2))) break;
      s.mode = 'meeting';
      s.cursor++;
      break;
    case 7: { // what the square does to its edges
      s.pass = [0, 1, 2, 3].map((d) => field(r.bits, d * 2, 2));
      if ([0, 1, 2, 3].some((d) => field(r.bits, 8 + d * 2, 2) === 2)) events.push(['search']);
      markOnce(s, r, field(r.arg, 5, 2));
      break;
    }
    case 8:
      if (r.a > 0) events.push(['text', r.a]);
      else if (field(r.bits, 11, 1)) events.push(['search']);
      break;
    case 9:
      s.mode = 'screen9';
      break;
    case 10:
      changeWalls(s, r, ctx);
      break;
    case 11: // one flag set or cleared if two others have a value
      flagGate(s, r);
      break;
    case 12:
      s.mode = 'screen12';
      break;
    case 13:
      clockGate(s, r);
      break;
    case 16: { // text
      if (field(r.bits, 6, 1) && !facingOk(field(r.bits, 4, 2))) break;
      events.push(['text', r.a]);
      markOnce(s, r, field(r.bits, 0, 2));
      break;
    }
    case 17: { // text chosen by how many of a run of flags differ from a value
      const from = field(r.bits, 0, 8);
      let n = 0;
      for (let i = 0; i < field(r.bits, 8, 4); i++) {
        if (getBit(s.flags, s.level * 128 + from + i) !== field(r.bits, 15, 1)) n++;
      }
      events.push(['text', ((r.arg * n + r.a) << 16) >> 16]);
      markOnce(s, r, field(r.bits, 12, 2));
      break;
    }
    case 6:
    case 14:
    case 21:
    case 22:
      events.push(['unported', r.kind]);
      break;
    case 23:
      changeFitting(s, r, ctx);
      break;
    case 24:
      if (field(r.bits, 2, 1)) events.push(['unported', r.kind]);
      else {
        swapFlags(s, r.a, r.b, getBit(s.keep, LEVELS * 128 + r.arg) !== 0);
        markOnce(s, r, field(r.bits, 0, 2));
      }
      break;
    default:
      // 15, 19, 20 and 25 do nothing on arrival (the party's commands read them); 18 sets a
      // value of the main loop that is not modelled
      break;
  }
  return true;
}

/** Kind 1: stairs and teleports (CODE 0x478C21 and 0x478D02). */
function moveTo(s: PartyState, r: SquareRecord, ctx: Ctx): boolean {
  if (!ctx.program.moves.includes(r.a)) return true;
  if (r.a === ctx.program.portalStyle) ctx.events.push(['line', ctx.program.messages.portal]);
  markOnce(s, r, field(r.bits, 10, 2));
  const to = targetOf(r.bits);
  Object.assign(s, to);
  const level = r.arg === ctx.program.leaveLevel ? -1 : r.arg;
  const here = ctx.world.level(s.level);
  s.cursor = firstRecord(here.spec, to.block);
  s.gx = here.maze[0x490 + to.block]! + to.col;
  s.gy = here.maze[0x4a0 + to.block]! + to.row;
  if (level === s.level) return false;
  // leaving the level keeps its flags; the new one gets back what was kept
  s.keep.set(s.flags.subarray(s.level * 16, s.level * 16 + 16), s.level * 16);
  s.level = level;
  if (level < 0) {
    s.mode = 'leave';
    return false;
  }
  s.flags.set(s.keep.subarray(level * 16, level * 16 + 16), level * 16);
  s.gate = -1;
  const next = ctx.world.level(level);
  s.cursor = firstRecord(next.spec, to.block);
  s.gx = next.maze[0x490 + to.block]! + to.col;
  s.gy = next.maze[0x4a0 + to.block]! + to.row;
  return false;
}

/** Kind 2: the square turns and throws the party (CODE 0x47882F). */
function forced(s: PartyState, r: SquareRecord, ctx: Ctx): boolean {
  if (r.a > 0) ctx.events.push(['line', r.a]);
  const allowed = [0, 1, 2, 3].map((d) => field(r.bits, 8 + d, 1));
  let goOn = true;
  for (let n = 0; n < field(r.bits, 0, 8); n++) {
    if (!allowed.includes(1)) return goOn; // the program would loop for ever
    let dir = ctx.random(4);
    while (!allowed[dir]) dir = (dir + 1) & 3;
    s.facing = dir;
    if (r.arg > 0) {
      shift(s, dir, field(r.bits, 14, 1) ? ctx.random(r.arg) + 1 : r.arg);
      if (!land(s, ctx)) return true;
      s.cursor = firstRecord(ctx.world.level(s.level).spec, s.block);
      goOn = false;
    }
  }
  return goOn;
}

/** Kind 10: walls around one square are rewritten (CODE 0x4791B7). */
function changeWalls(s: PartyState, r: SquareRecord, ctx: Ctx): void {
  const { maze } = ctx.world.level(s.level);
  const at = targetOf(r.bits);
  const gx = maze[0x490 + at.block]! + at.col;
  const gy = maze[0x4a0 + at.block]! + at.row;
  const value = (i: number): number => field(r.b & 0xffff, i * 4, 4);
  packedSet(maze, 0x90, cellOf(at), 4, value(0));
  packedSet(maze, 0x290, cellOf(at), 4, value(1));
  if (locate(s, maze, at, gx, gy - 1)) packedSet(maze, 0x90, cellOf(at), 4, value(2));
  if (locate(s, maze, at, gx - 1, gy)) packedSet(maze, 0x290, cellOf(at), 4, value(3));
  markOnce(s, r, field(r.bits, 11, 2));
}

/** Kind 23: the fitting on a square (maze +0x4B0 / +0x7B0) is replaced (CODE 0x47A20C). */
function changeFitting(s: PartyState, r: SquareRecord, ctx: Ctx): void {
  const { maze } = ctx.world.level(s.level);
  const cell = cellOf(targetOf(r.bits));
  packedSet(maze, 0x4b0, cell, 6, r.a);
  packedSet(maze, 0x7b0, cell, 2, r.arg);
  // a change that is shown says so for some fittings
  if (field(r.bits, 10, 1) && (r.a === 6 || r.a === 10 || r.a === 11)) {
    const { fitting, fittingSix } = ctx.program.messages;
    ctx.events.push(['line', r.a === 6 ? fittingSix : fitting]);
  }
  markOnce(s, r, field(r.bits, 11, 2));
}

/** Kind 11 (CODE 0x479485). */
function flagGate(s: PartyState, r: SquareRecord): void {
  const want = field(r.bits, 15, 1);
  const base = s.level * 128;
  if (getBit(s.flags, base + r.a) !== want || getBit(s.flags, base + r.b) !== want) return;
  const bit = field(r.bits, 8, 5) * 128 + field(r.bits, 0, 8);
  setBit(s.flags, bit, field(r.bits, 13, 1));
  if (field(r.bits, 14, 1)) setBit(s.keep, bit, getBit(s.flags, bit));
}

/** Kind 13: flags by the hour of the day (CODE 0x477F54). */
function clockGate(s: PartyState, r: SquareRecord): void {
  const from = field(r.bits, 0, 5);
  const to = field(r.bits, 5, 5);
  const hour = Math.trunc((s.time % 1440) / 60);
  let outside = !(hour >= from && hour < (to >= from ? to : 24));
  if (to < from && hour >= 0 && hour < to) outside = false;
  if (!field(r.bits, 12, 1)) swapFlags(s, r.a, r.b, outside);
  else {
    const n = outside ? r.b : r.a;
    if (n > 0) {
      setBit(s.flags, s.level * 128 + n, 0);
      setBit(s.keep, s.level * 128 + n, 0);
    }
  }
  markOnce(s, r, field(r.bits, 10, 2));
}
