import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { MainProgram, dataDir } from '../amiga/exe.ts';
import { LIST_SHAPES, FIGHT_LIST, FIGHT_SIZE, listPointer, walkList, readRecord, endsAt } from '../amiga/events.ts';

const HAVE_DATA = existsSync(resolve(dataDir(), '000316B00105D570'));

const walk = (p: MainProgram, list: number, d: number, size = shape(list).size) =>
  walkList(p, listPointer(p, list, d), size, endsAt(list));
const lands = (p: MainProgram, list: number, d: number, next: number, size: number) => {
  try { return walk(p, list, d, size).end + 2 === next; } catch { return false; }
};
const shape = (n: number) => LIST_SHAPES.find((s) => s.list === n)!;

/**
 * Two layouts close the sizes. Lists 1, 4, 8, 9 are stored dungeon after dungeon; lists
 * 3, 2, 5, 6, 7, 10 are stored one after the other inside each dungeon's block.
 */
function closures(p: MainProgram, delta: number): { good: number; of: number } {
  let good = 0, of = 0;
  for (const list of [1, 4, 8, 9]) for (let d = 1; d <= 4; d++) {
    of++;
    if (lands(p, list, d, listPointer(p, list, d + 1), shape(list).size + delta)) good++;
  }
  const chain = [3, 2, 5, 6, 7, 10];
  for (let d = 1; d <= 5; d++) for (let i = 0; i < chain.length; i++) {
    if (i === chain.length - 1 && d === 5) continue;
    const next = i < chain.length - 1 ? listPointer(p, chain[i + 1]!, d) : listPointer(p, chain[0]!, d + 1);
    of++;
    if (lands(p, chain[i]!, d, next, shape(chain[i]!).size + delta)) good++;
  }
  return { good, of };
}

describe.skipIf(!HAVE_DATA)('Perihelion event lists', () => {
  it('record sizes close every boundary but one (dungeon 2 has its two teleport messages there)', () => {
    const p = MainProgram.load();
    for (const s of LIST_SHAPES) expect(s.fields.reduce((n, f) => n + (f.endsWith(':l') ? 4 : 2), 0)).toBe(s.size);
    expect(closures(p, 0)).toEqual({ good: 44, of: 45 });
    expect(closures(p, 2).good).toBeLessThan(12);
    expect(walkList(p, FIGHT_LIST, FIGHT_SIZE).records.length).toBe(37);
  });
  it('every pointer of the moving-people list lands on a people, word-spot or fight record', () => {
    const p = MainProgram.load();
    const targets = new Set<number>(walkList(p, FIGHT_LIST, FIGHT_SIZE).records);
    for (const l of [1, 5]) for (let d = 1; d <= 5; d++) for (const a of walk(p, l, d).records) targets.add(a);
    let n = 0;
    for (let d = 1; d <= 5; d++) for (const a of walk(p, 2, d).records) {
      const r = readRecord(p, shape(2), a);
      for (const ptr of [r.place1!, r.place2!]) if (ptr) { expect(targets.has(ptr)).toBe(true); n++; }
    }
    expect(n).toBe(11);
  });
  it('handler longs point into code and positions are below the widest grid', () => {
    const p = MainProgram.load();
    for (const s of LIST_SHAPES) for (let d = 1; d <= 5; d++) {
      for (const a of walk(p, s.list, d).records) {
        const r = readRecord(p, s, a);
        if (r.handler !== undefined) expect(r.handler > 0xb7000 && r.handler < 0xf2c00).toBe(true);
        if (r.x !== undefined) expect(r.x).toBeLessThan(44);
      }
    }
  });
});
