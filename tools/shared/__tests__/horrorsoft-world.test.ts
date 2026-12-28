import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { unpackPkd } from '../horrorsoft-vga.ts';
import { loadWorld, readCommandShapes, type HorrorsoftGame, type World } from '../horrorsoft-world.ts';

// ------------------------------------------------- a small game of our own

const w16 = (v: number): number[] => [(v >> 8) & 255, v & 255];
const w32 = (v: number): number[] => [...w16(v >>> 16), ...w16(v & 0xffff)];
const item32 = (n: number): number[] => (n === 0 ? [255, 255, 255, 255] : w32(n - 2));

/** Operands of the commands used here, by Elvira II's numbers. */
const SHAPES: Record<number, string> = {
  1: 'I', 13: 'BN', 42: 'BN', 43: 'BN', 55: 'I', 61: 'IN', 71: 'N', 72: 'IBN', 87: 'T', 96: 'NB', 124: 'N', 144: 'IB', 148: 'IB',
  153: 'B', 156: 'B', 166: 'B', 171: 'INB',
};

/** A program file with nothing but the table of operands. */
function program(count = 184): Uint8Array {
  const table: number[] = [];
  const texts: number[] = [];
  for (let op = 0; op < count; op++) {
    table.push(...w32(4 * count + texts.length));
    texts.push(...[...(SHAPES[op] ?? '')].map((c) => c.charCodeAt(0)), 0x20);
  }
  while (texts.length % 4) texts.push(0);
  const code = [...table, ...texts];
  return new Uint8Array([
    ...w32(0x3f3), ...w32(0), ...w32(1), ...w32(0), ...w32(0), ...w32(code.length / 4),
    ...w32(0x3e9), ...w32(code.length / 4), ...code,
    ...w32(0x3ec), ...w32(count), ...w32(0), ...Array.from({ length: count }, (_, i) => w32(4 * i)).flat(), ...w32(0),
    ...w32(0x3f2),
  ]);
}

interface MadeItem {
  parent?: number;
  child?: number;
  next?: number;
  properties?: number[][];
}
function item({ parent = 0, child = 0, next = 0, properties = [] }: MadeItem): number[] {
  return [
    ...w32(0), ...w16(0), ...w16(0), ...w16(0), ...item32(next), ...item32(child), ...item32(parent), ...w16(0), ...w16(0),
    ...w32(properties.length), ...(properties.length ? [...properties.flat(), ...w16(0)] : []),
  ];
}
const room = (sides: [number, number][]): number[] => {
  // [exit, state] in the order N E S W up down
  const mask = sides.reduce((m, [, state], i) => m | (state << (2 * i)), 0);
  return [...w16(1), ...w16(0), ...w16(mask), ...sides.filter(([, s]) => s).flatMap(([to]) => item32(to))];
};

type Line = [op: number, ...args: number[]][];
function script(number: number, lines: Line[]): number[] {
  const body = lines.flatMap((line) => [
    ...w16(0),
    ...line.flatMap(([op, ...args]) => [op, ...args.flatMap((value, i) => {
      const letter = SHAPES[op]?.[i];
      if (letter === 'B') return value >= 30000 ? [255, value - 30000] : [value];
      if (letter === 'I') return value < 0 ? w16(-value) : [...w16(0), ...item32(value)];
      return w16(value);
    })]),
    255,
  ]);
  return [...w16(0), ...w16(number), ...body, ...w16(1)];
}

const [A, B, MAZE, CLOSET] = [2, 3, 4, 5];
function world(view: Line[], extra: number[] = []): World {
  const items = [
    item({ properties: [room([[B, 1], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]])] }),
    item({ properties: [room([[0, 0], [0, 0], [A, 1], [CLOSET, 3]])] }),
    item({ properties: [[...w16(4), ...w16(0), ...w16(2), ...w16(1), ...w16(1), ...w16(0b0100), ...w16(0b01000000)]] }),
    item({ properties: [room([[0, 0], [MAZE, 2]])] }),
  ];
  const database = new Uint8Array([
    ...w32(items.length), ...w32(128), ...w32(0), ...w32(1), ...w32(2), 65, 0, ...items.flat(),
    ...script(101, [[[55, B]]]), ...script(7, view), ...script(60, [[[166, 0]], [[13, 0, 2], [55, CLOSET]]]), ...extra,
    ...w16(1),
  ]);
  return loadWorld('elvira2', { program: program(), database });
}

describe('a made-up game', () => {
  it('reads the operands from the program', () => {
    const shapes = readCommandShapes(program());
    expect(shapes).toHaveLength(184);
    expect(shapes[171]).toBe('INB');
    expect(shapes[0]).toBe('');
  });

  it('knows rooms, exits and where a new game starts', () => {
    const w = world([]);
    expect(w.rooms()).toEqual([A, B, CLOSET]);
    expect(w.firstRoom).toBe(B);
    expect(w.exits(A)[0]).toEqual({ to: B, state: 1 });
    expect(w.exits(B).map((e) => e.state)).toEqual([0, 0, 1, 3, 0, 0]);
  });

  it('knows the maze and its doorway', () => {
    const w = world([]);
    expect(w.gridMazes()).toMatchObject([{ item: MAZE, width: 2, height: 1, levels: 1 }]);
    expect(w.mazeSide(MAZE, 1, 1)).toBe(1);
    expect(w.mazeSide(MAZE, 1, 0)).toBe(0);
    expect(w.mazeStep(MAZE, 1, 1)).toBe(2);
    expect(w.mazeStep(MAZE, 2, 1)).toBe(0);
    expect(w.doorways()).toEqual([{ room: CLOSET, direction: 1, maze: MAZE, cell: 2, facing: 3, state: 2 }]);
  });

  it('runs the view script for a room and a facing', () => {
    const w = world([
      [[1, A], [13, 150, 0], [42, 9, 77], [153, 3], [96, 100, 4]],
      [[1, A], [96, 200, 4]],
      [[0], [1, A], [96, 300, 4]],
    ]);
    const north = w.roomView(A, 0);
    // The line for the facing draws first, the next one over it.
    expect(north.picture).toBe(200);
    expect(north.vars.get(9)).toBe(77);
    expect(north.bits.has(3)).toBe(true);
    expect(w.roomView(A, 1).vars.has(9)).toBe(false);
    expect(w.roomView(B, 0).picture).toBe(300);
    // Nothing of that stays.
    expect(w.roomView(B, 0).bits.has(3)).toBe(false);
  });

  it('goes through variables, loops and other scripts', () => {
    const w = world(
      [[[42, 5, 6], [42, 6, 400], [71, 61]], [[96, VAR(6), 4]]], script(61, [[[43, 6, 1]], [[43, VAR(5), 1]]]),
    );
    expect(w.roomView(A, 0).picture).toBe(402);
  });

  it('says so when only a running game knows the answer', () => {
    const v = world([[[124, 5], [96, 100, 4]]]).roomView(A, 0);
    expect(v).toMatchObject({ picture: null, unsure: [124], gated: true });
  });

  it('notices scripts without an end', () => {
    expect(world([[[71, 7]]]).roomView(A, 0).endless).toBe(true);
  });

  it('looks at maze squares', () => {
    const w = world([[[1, MAZE], [166, 0], [171, MAZE, VAR(0), VAR(150)], [96, 500, 4]]]);
    expect(w.mazeView(MAZE, 1, 1).picture).toBe(500);
    expect(w.mazeView(MAZE, 1, 0).picture).toBeNull();
  });
});

function VAR(n: number): number {
  return 30000 + n;
}

// ------------------------------------------------- the user's files, if there

const ROOT = resolve(__dirname, '../../..');
/** Rooms, first room, and a hash over every room's exits and the picture each way; as the programs have it. */
const KNOWN: Record<HorrorsoftGame, [rooms: number, first: number, sha: string]> = {
  elvira: [374, 876, 'e3be3b9c357318f91e665d78'],
  elvira2: [167, 854, '9353006414567ffe301c45c8'],
  waxworks: [1396, 311, '26d645f5ba48e77e33469620'],
};
for (const game of ['elvira', 'elvira2', 'waxworks'] as const) {
  const folder = join(ROOT, 'data', game, 'amiga/data');
  describe.skipIf(!existsSync(join(folder, 'runit')))(`${game}, the user's files`, () => {
    it('gives the rooms the program shows', () => {
      const read = (name: string): Uint8Array => new Uint8Array(readFileSync(join(folder, name)));
      const packed = read('gameamiga');
      const w = loadWorld(game, {
        program: read('runit'), database: game === 'waxworks' ? unpackPkd(packed) : packed,
        scriptFiles: new Map(readdirSync(folder).filter((n) => /^(x?tables?\d\d|x?tbllist)$/i.test(n)).map((n) => [n, read(n)])),
      });
      const list = w.rooms().map((r) => [
        r, w.exits(r).map((e) => [e.to, e.state]), [0, 1, 2, 3].map((f) => w.roomView(r, f).picture),
      ]);
      const sha = createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 24);
      expect([list.length, w.firstRoom, sha]).toEqual(KNOWN[game]);
    }, 20000);
  });
}
