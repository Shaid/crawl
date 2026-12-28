import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodeDecorations, decorationChain } from '../decode-decorations.ts';
import { parseInf, resolveWallDecorationAssignments, findWallSet } from '../decode-inf.ts';
import { rotateOffset, type Facing } from '../view-model.ts';
import { CELL_OFFSETS } from '../decode-vmp.ts';

const WALL_SETS = ['BRICK', 'BLUE', 'DROW', 'GREEN', 'XANATHA'];

function loadDat(name: string) {
  return decodeDecorations(new Uint8Array(readFileSync(resolve(`data/eotb/amiga/${name}.DAT`))));
}

describe('decodeDecorations', () => {
  it('parses every real wall-set .DAT file with zero residue (0 leftover bytes)', () => {
    for (const name of WALL_SETS) {
      const data = loadDat(name);
      expect(data.properties.length).toBeGreaterThan(0);
      expect(data.rects.length).toBeGreaterThan(0);
      // decodeDecorations itself throws on residue != 0 -- reaching here means the oracle already passed.
    }
  });

  it('every non-sentinel shapeIndex value in BRICK.DAT resolves to a real, non-degenerate rect', () => {
    const data = loadDat('BRICK');
    for (const prop of data.properties) {
      for (const shapeIndex of prop.shapeIndex) {
        if (shapeIndex === 0xffff) continue;
        const rect = data.rects[shapeIndex];
        expect(rect).toBeDefined();
        expect(rect!.w).toBeGreaterThan(0);
        expect(rect!.h).toBeGreaterThan(0);
      }
    }
  });
});

describe('decorationChain', () => {
  it('returns a single-element chain when next === 0', () => {
    const data = loadDat('BRICK');
    const chain = decorationChain(data, 39); // real record with next=0 (verified this session)
    expect(chain.length).toBe(1);
    expect(chain[0]!.next).toBe(0);
  });

  it('follows a real multi-element next-chain (BRICK.DAT decIndex 34 -> 51)', () => {
    const data = loadDat('BRICK');
    const chain = decorationChain(data, 34);
    expect(chain.length).toBe(2);
    expect(chain[0]!.next).toBe(51);
    expect(chain[1]).toBe(data.properties[51]);
  });

  it('returns an empty chain for decIndex -1 (no decoration)', () => {
    const data = loadDat('BRICK');
    expect(decorationChain(data, -1)).toEqual([]);
  });
});

describe('resolveWallDecorationAssignments', () => {
  it('LEVEL1.INF: wallIndex 39 (specialType 3) resolves to decIndex 0 against the FIRST decoration-load (brick1), not a later one', () => {
    const infData = readFileSync(resolve('data/eotb/amiga/LEVEL1.INF'));
    const assignments = resolveWallDecorationAssignments(new Uint8Array(infData));
    const a = assignments.get(39);
    expect(a).toBeDefined();
    expect(a!.cpsFile).toBe('brick1');
    expect(a!.decFile).toBe('brick.dat');
    expect(a!.decIndex).toBe(0);
  });

  it('LEVEL1.INF: wallIndex 58 (the wall-mapping-fix landmark case) resolves against brick2, per its position after the second decoration-load', () => {
    const infData = readFileSync(resolve('data/eotb/amiga/LEVEL1.INF'));
    const assignments = resolveWallDecorationAssignments(new Uint8Array(infData));
    const a = assignments.get(58);
    expect(a).toBeDefined();
    expect(a!.cpsFile).toBe('brick2');
    expect(a!.decIndex).toBe(35);
  });

  it('omits wallIndex entries whose decIndex is -1 (no decoration)', () => {
    const infData = readFileSync(resolve('data/eotb/amiga/LEVEL2.INF'));
    const { wallMappings } = parseInf(new Uint8Array(infData));
    const assignments = resolveWallDecorationAssignments(new Uint8Array(infData));
    const noneWall = wallMappings.find((w) => w.decIndex === -1);
    expect(noneWall).toBeDefined();
    expect(assignments.has(noneWall!.wallIndex)).toBe(false);
  });

  it('produces a real, non-empty assignment map for every real LEVEL1-12.INF', () => {
    for (let n = 1; n <= 12; n++) {
      const infData = readFileSync(resolve(`data/eotb/amiga/LEVEL${n}.INF`));
      const assignments = resolveWallDecorationAssignments(new Uint8Array(infData));
      expect(assignments.size).toBeGreaterThan(0);
    }
  });
});

describe('rotateOffset', () => {
  it('turns the cell straight ahead with the party', () => {
    const [dx, dy] = CELL_OFFSETS['D']!;
    expect(([0, 1, 2, 3] as Facing[]).map(f => rotateOffset(dx, dy, f))).toEqual([[0, -3], [3, 0], [0, 3], [-3, 0]]);
  });
});

describe('findWallSet / decoration corpus cross-check', () => {
  it('every wall set referenced by a level has a matching .DAT file in the corpus', () => {
    for (let n = 1; n <= 12; n++) {
      const infData = readFileSync(resolve(`data/eotb/amiga/LEVEL${n}.INF`));
      const wallSet = findWallSet(new Uint8Array(infData));
      expect(() => loadDat(wallSet)).not.toThrow();
    }
  });
});
