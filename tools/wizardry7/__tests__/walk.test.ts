/** Made-up data only: the walk and the message reader. */
import { describe, expect, it } from 'vitest';
import { findRun, parseDosMessageIndex, parseMessageIndex, readDosMessage, readMessage } from '../messages.ts';
import { SITES, type ProgramData } from '../program.ts';
import { ANCHOR_SIZE, TABLES_END, TABLES_VA, walkView, type WalkInput } from '../walk.ts';

/** Made-up operands: 1 everywhere except the two fills the tests look at. */
function madeUpProgram(): ProgramData {
  const k: Record<number, number> = Object.fromEntries(SITES.map((va) => [va, 1]));
  [0x48060c, 0x48060a, 0x480605, 0x480600, 0x4805fe].forEach((va, i) => (k[va] = [10, 20, 30, 40, 5][i]!));
  const columns = (n: number): number[][] => Array.from({ length: 5 }, () => new Array<number>(n).fill(0));
  return {
    k, front: columns(34), marks: columns(30), sides: columns(29), order: [0, 1, 2, 3, 4], sideOrder: [0, 1, 3, 4],
    lanes: [0, 1, 2, 3, 4], hazardKind: new Array<number>(32).fill(0), loads: {}, bitmaps: { kinds: [], behaviour: {}, baseException: { placement: 0, image: 0 }, flips: [], neverMirrored: [], leftEdge: 0, rightEdge: 0 },
  };
}

const scene = (more: Partial<WalkInput> = {}): WalkInput => {
  const maze = new Uint8Array(2768);
  maze.fill(100, 0x490, 0x4b0); // every other block far away
  maze[0x490] = 10;
  maze[0x4a0] = 10;
  return {
    level: 2, block: 0, col: 1, row: 1, gx: 11, gy: 11, facing: 0, type: 2, outdoor: false, time: 0,
    maze, program: madeUpProgram(), tables: new Uint8Array(TABLES_END - TABLES_VA), anchors: new Uint8Array(16 * ANCHOR_SIZE), ...more,
  };
};

describe('walk', () => {
  it('starts with the window fill and draws the backdrop of the environment type', () => {
    const ops = walkView(scene());
    expect(ops[0]).toEqual([0, 10, 20, 30, 40, 5]);
    expect(ops.filter((o) => o[0] === 1).length).toBeGreaterThan(0);
  });

  it('mirrors the backdrop on every other square', () => {
    const backdrop = (x: number) => walkView(scene({ gx: x, col: x - 10 })).find((o) => o[0] === 1)!;
    expect(backdrop(11)[4]).toBe(-1);
    expect(backdrop(12)[4]).not.toBe(-1);
  });

  it('draws nothing more inside a closed square of type 1', () => {
    const input = scene({ type: 1 });
    input.maze[0x8b0 + 1] = 0x02; // square 9: column 1, row 1
    expect(walkView(input)).toHaveLength(1);
  });

  it('changes when a wall is put ahead', () => {
    const walled = scene();
    walled.maze[0x90 + 4] = 0x20; // square 9: value 2 on its north edge
    expect(walkView(walled)).not.toEqual(walkView(scene()));
  });
});

describe('messages', () => {
  // one run of numbers 5..7 in block 1, the third message running into block 2
  const hdr = new Uint8Array(2 + 7);
  const d = new DataView(hdr.buffer);
  d.setUint16(0, 1, true);
  d.setInt16(2, 5, true);
  d.setInt16(4, 1018, true);
  hdr[6] = 2;
  d.setInt16(7, 1, true);
  const text = new Uint8Array(3072);
  text.set([2, 65, 66, 1, 67, 4, 68, 69, 70, 71], 1024 + 1018);
  const runs = parseMessageIndex(hdr);

  it('finds the run that holds a number', () => {
    expect(findRun(runs, 6)?.first).toBe(5);
    expect(findRun(runs, 4)).toBeNull();
    expect(findRun(runs, 8)).toBeNull();
  });

  it('skips to the message and reads it across the block end', () => {
    expect([...readMessage(runs, text, 5)!]).toEqual([65, 66]);
    expect([...readMessage(runs, text, 6)!]).toEqual([67]);
    expect([...readMessage(runs, text, 7)!]).toEqual([68, 69, 70, 71]);
    expect(readMessage(runs, text, 8)).toBeNull();
  });
});

describe('packed messages of the DOS release', () => {
  // one run: numbers 5 and 6. Code: 0 -> 'A', 10 -> 'B', 11 -> 'C'
  const tree = new Uint8Array(1024);
  const t = new DataView(tree.buffer);
  t.setInt16(0, 65, true);
  t.setInt16(2, -1, true);
  t.setInt16(4, 66, true);
  t.setInt16(6, 67, true);
  const hdr = new Uint8Array(8);
  new DataView(hdr.buffer).setUint16(0, 1, true);
  new DataView(hdr.buffer).setInt16(2, 5, true);
  hdr[6] = 1;
  const text = Uint8Array.from([2, 3, 0b01011000, 2, 1, 0b11000000]);

  it('unpacks by the tree', () => {
    const runs = parseDosMessageIndex(hdr);
    expect([...readDosMessage(runs, text, tree, 5)!]).toEqual([65, 66, 67]);
    expect([...readDosMessage(runs, text, tree, 6)!]).toEqual([67]);
    expect(readDosMessage(runs, text, tree, 7)).toBeNull();
  });
});
