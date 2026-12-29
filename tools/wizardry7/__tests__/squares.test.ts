/**
 * Made-up maps and records, and (when the user's files are present) the results the
 * program itself gave, as hashes (vectors/squares.json, oracle/squares_oracle.py).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sectionTable } from '../maze.ts';
import { exeReader, levelType } from '../program.ts';
import { readSquareProgram, type SquareProgram } from '../squares-program.ts';
import { freshWorld, madeUpSpec, recordPlaces, replay, sha, unpack, type Case } from '../squares-replay.ts';
import {
  MAZE_SIZE, SPEC_SIZE, getBit, newState, squareRecord, step, targetOf, turn,
  type Ctx, type PartyState, type World,
} from '../squares.ts';

/** Made-up message numbers and no hazards. */
const program: SquareProgram = {
  messages: { blocked: 1, locked: 2, offMap: 3, death2: 4, portal: 5, fitting: 6, fittingSix: 7 },
  moves: [0],
  portalStyle: -1,
  leaveLevel: 200,
  hazards: { first: [], second: [], third: [], thirdPast: 0 },
};

interface Rec { kind: number; col: number; row: number; once?: number; a?: number; b?: number; bits?: number; arg?: number }

/** A level of one block at (10,10) with the given records and no walls. */
function world(records: Rec[]): World {
  const maze = new Uint8Array(MAZE_SIZE);
  maze.fill(100, 0x490, 0x4b0);
  maze[0x490] = 10;
  maze[0x4a0] = 10;
  const spec = new Uint8Array(SPEC_SIZE);
  spec.fill(255, 0x870, 0x960);
  const view = new DataView(spec.buffer);
  records.forEach((r, i) => {
    spec[0x5a0 + i] = r.kind;
    spec[0x690 + i] = r.col;
    spec[0x780 + i] = r.row;
    spec[0x870 + i] = 0;
    spec[0x960 + i] = r.once ?? 0;
    spec[0xa50 + i] = r.arg ?? 0;
    view.setInt16(i * 2, r.a ?? 0, true);
    view.setInt16(0x1e0 + i * 2, r.b ?? 0, true);
    view.setUint16(0x3c0 + i * 2, r.bits ?? 0, true);
  });
  return freshWorld(() => ({ maze, spec }));
}

function play(w: World, facing: number): { s: PartyState; ctx: Ctx } {
  const s = newState(0, 0, 2, 2, facing, w);
  return { s, ctx: { world: w, program, random: () => 0, events: [] } };
}

describe('square records', () => {
  it('reads a record and its target', () => {
    const { spec } = world([{ kind: 1, col: 2, row: 3, bits: 0x2a | (4 << 6), a: -1, arg: 9 }]).level(0);
    expect(squareRecord(spec, 0)).toMatchObject({ kind: 1, col: 2, row: 3, a: -1, arg: 9 });
    expect(targetOf(squareRecord(spec, 0).bits)).toEqual({ col: 2, row: 5, block: 4 });
  });

  it('shows text once when the record says so, and only to the facing it names', () => {
    // facing east required (bits 4..6), off after the first time (bits 0..1)
    const w = world([{ kind: 16, col: 2, row: 3, once: 5, a: 40, bits: 1 | (1 << 4) | (1 << 6) }]);
    const { s, ctx } = play(w, 0);
    expect(step(s, 0, 2, ctx)).toBe(true);
    expect(ctx.events).toEqual([]);
    turn(s, 1, ctx);
    expect(ctx.events).toEqual([['text', 40]]);
    expect(getBit(s.flags, 5)).toBe(1);
    expect(getBit(s.keep, 5)).toBe(0);
    turn(s, 3, ctx);
    turn(s, 1, ctx);
    expect(ctx.events).toHaveLength(1);
  });

  it('locks the edge a record names until the party moves off', () => {
    const w = world([{ kind: 7, col: 2, row: 3, bits: 1 << 0 }]);
    w.level(0).maze[0x90 + (3 * 8 + 2) / 2] = 0x03; // a door on the north edge of square (2,3)
    const { s, ctx } = play(w, 0);
    step(s, 0, 2, ctx);
    expect(s.pass).toEqual([1, 0, 0, 0]);
    expect(step(s, 0, 2, ctx)).toBe(false);
    expect(ctx.events).toContainEqual(['line', program.messages.locked]);
    expect(step(s, 2, 2, ctx)).toBe(true);
    expect(s.pass).toEqual([0, 0, 0, 0]);
  });

  it('opens a door only when walking straight at it', () => {
    const w = world([]);
    w.level(0).maze[0x90 + (2 * 8 + 2) / 2] = 0x03;
    const side = play(w, 1);
    expect(step(side.s, 3, 2, side.ctx)).toBe(false);
    const ahead = play(w, 0);
    expect(step(ahead.s, 0, 2, ahead.ctx)).toBe(true);
    expect(ahead.ctx.events).toContainEqual(['door']);
  });

  it('moves the party by stairs and rewrites walls', () => {
    const w = world([
      { kind: 1, col: 2, row: 3, bits: 6 | (6 << 3) },
      { kind: 10, col: 6, row: 6, bits: 1 | (1 << 3), b: 0x4321 },
    ]);
    const { s, ctx } = play(w, 0);
    step(s, 0, 2, ctx);
    expect([s.col, s.row, s.gx, s.gy]).toEqual([6, 6, 16, 16]);
    const { maze } = w.level(0);
    expect(maze[0x90 + 4]! >> 4).toBe(1); // north of (1,1)
    expect(maze[0x290 + 4]! >> 4).toBe(2);
    expect(maze[0x90 + 0]! >> 4).toBe(3); // north of the square south of it
    expect(maze[0x290 + 4]! & 15).toBe(4); // east of the square west of it
  });

  it('dies stepping off the blocks', () => {
    const { s, ctx } = play(world([]), 3);
    for (let i = 0; i < 3; i++) step(s, 0, 0, ctx);
    expect(s.mode).toBe('dead');
  });
});

const data = resolve('data/wizardry7/gold');
describe.skipIf(!existsSync(resolve(data, 'WIZARD.EXE')))('against the program', () => {
  interface Vectors {
    retail: Array<[number, 'square' | 'step', number | null, Case & { place?: number }, string]>;
    worlds: Array<Record<string, [string, string]>>;
    synthetic: Array<[number, 'square' | 'step', number | null, Case, string]>;
  }
  const load = () => {
    const file = (n: string) => new Uint8Array(readFileSync(resolve(data, n)));
    const exe = exeReader(file('WIZARD.EXE'));
    const sections = sectionTable(file('MASTER.HDR'));
    const scenario = file('SCENARIO.GLD');
    const record = (section: number, i: number) => {
      const s = sections[section]!;
      return scenario.subarray(s.offset + i * s.size, s.offset + (i + 1) * s.size);
    };
    return {
      vectors: JSON.parse(readFileSync(resolve('tools/wizardry7/vectors/squares.json'), 'utf8')) as Vectors,
      program: readSquareProgram(exe),
      typeOf: (l: number) => levelType(exe, l).type,
      record,
    };
  };

  it('gives the program\'s results on a sample of the user\'s squares', () => {
    const { vectors, program: p, typeOf, record } = load();
    const bad = vectors.retail.filter(([, kind, rel, c, want]) => {
      const w = freshWorld((n) => ({ maze: record(2, n), spec: record(3, n) }));
      if (c.place !== undefined) [c.block, c.col, c.row] = recordPlaces(record(3, c.level))[c.place]!;
      return sha(JSON.stringify(replay(p, w, typeOf, kind, rel, c))) !== want;
    });
    expect(bad).toEqual([]);
  }, 120_000);

  it('gives the program\'s results on made-up maps and records', () => {
    const { vectors, program: p, typeOf } = load();
    const bad = vectors.synthetic.filter(([w, kind, rel, c, want]) => {
      const levels = vectors.worlds[w]!;
      const made = freshWorld((n) => ({ maze: unpack(levels[n]![0]), spec: madeUpSpec(unpack(levels[n]![1]), p.leaveLevel) }));
      return sha(JSON.stringify(replay(p, made, typeOf, kind, rel, c))) !== want;
    });
    expect(bad).toEqual([]);
  }, 120_000);
});
