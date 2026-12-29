/**
 * Runs the cases of oracle/squares_oracle.py through squares.ts and forms the same result
 * as the oracle reads out of the program.
 */
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { outsideValue } from './maze.ts';
import type { SquareProgram } from './squares-program.ts';
import { SPEC_RECORDS, arrive, newState, step, type Ctx, type LevelData, type PartyState, type World } from './squares.ts';

export interface Case {
  level: number; block: number; col: number; row: number; facing: number;
  time: number; seed: number; density: number; pass: number[];
}

class Rolls {
  private x: number;
  constructor(seed: number) { this.x = (Math.imul(seed, 2654435761) + 1) >>> 0; }
  next(n: number): number {
    this.x = (Math.imul(this.x, 1103515245) + 12345) >>> 0;
    return (this.x >>> 16) % n;
  }
}

function flagBytes(seed: number, density: number): [Uint8Array, Uint8Array] {
  const rolls = new Rolls((seed ^ 0x5a5a5a5a) >>> 0);
  const byte = (): number => {
    if (!density) return 0;
    let v = rolls.next(256);
    if (density === 1) v &= rolls.next(256) & rolls.next(256);
    return v;
  };
  return [Uint8Array.from({ length: 512 }, byte), Uint8Array.from({ length: 544 }, byte)];
}

export const sha = (b: Uint8Array | string): string => createHash('sha1').update(b).digest('hex').slice(0, 16);

export const unpack = (s: string): Uint8Array => new Uint8Array(inflateSync(Buffer.from(s, 'base64')));

/** A world that hands out copies, so that a case cannot change the next one. */
export function freshWorld(level: (n: number) => LevelData): World {
  const made = new Map<number, LevelData>();
  return {
    level(n) {
      let l = made.get(n);
      if (!l) {
        const from = level(n);
        made.set(n, (l = { maze: from.maze.slice(), spec: from.spec }));
      }
      return l;
    },
  };
}

/** The squares of a level that have a record, in order of block, column, row. */
export function recordPlaces(spec: Uint8Array): Array<[number, number, number]> {
  const all = new Map<number, [number, number, number]>();
  for (let i = 0; i < SPEC_RECORDS; i++) {
    const [kind, col, row, block] = [spec[0x5a0 + i]!, spec[0x690 + i]!, spec[0x780 + i]!, spec[0x870 + i]!];
    if (kind && block < 16) all.set(block * 4096 + col * 64 + row, [block, col, row]);
  }
  return [...all.keys()].sort((a, b) => a - b).map((k) => all.get(k)!);
}

/** A made-up record set with its placeholder destination turned into the program's operand. */
export function madeUpSpec(spec: Uint8Array, leaveLevel: number): Uint8Array {
  const out = spec.slice();
  for (let i = 0; i < SPEC_RECORDS; i++) if (out[0x5a0 + i] === 1 && out[0xa50 + i] === 254) out[0xa50 + i] = leaveLevel;
  return out;
}

/** The outside edge value of a level for the edge rule (maze.ts `outsideValue`). */
export type TypeOf = (level: number) => number;

export function replay(
  program: SquareProgram, world: World, typeOf: TypeOf, kind: 'square' | 'step', rel: number | null, c: Case,
  mutate?: (s: PartyState, ctx: Ctx) => void,
): unknown[] {
  const rolls = new Rolls(c.seed);
  const s = newState(c.level, c.block, c.col, c.row, c.facing, world);
  [s.flags, s.keep] = flagBytes(c.seed, c.density);
  s.time = c.time;
  s.pass = [...c.pass];
  const ctx: Ctx = { world, program, random: (n) => (n > 0 ? rolls.next(n) : 0), events: [] };
  mutate?.(s, ctx);
  // the maze in memory is the one last loaded, also when the party has left for no level
  let maze = world.level(s.level).maze;
  const tracked: World = { level: (n) => { const l = world.level(n); maze = l.maze; return l; } };
  ctx.world = tracked;
  if (kind === 'square') arrive(s, ctx);
  else step(s, rel!, outsideValue(typeOf(c.level)), ctx);
  if (s.level >= 0) maze = world.level(s.level).maze;
  const both = new Uint8Array(512 + 544);
  both.set(s.flags);
  both.set(s.keep, 512);
  return [s.level, s.block, s.col, s.row, s.gx, s.gy, s.facing, s.mode, s.cursor, s.gate, s.pass, sha(both), sha(maze), ctx.events];
}
