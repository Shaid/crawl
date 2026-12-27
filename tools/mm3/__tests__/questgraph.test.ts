/**
 * The symbolic walk over square scripts (`remake/questgraph.ts`), on made-up records only; and, where the user's files
 * are present, that everything the ending's gate stands on can be had from a new game (counts only).
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOOL, buildGraph, factKey, goals, reach, records, squarePaths } from '../remake/questgraph.ts';
import { loadEngine } from '../remake/longplay.ts';

/** one record: x, y, side, line, opcode, parameters */
const rec = (x: number, y: number, line: number, op: number, ...p: number[]) => [5 + p.length, x, y, 4, line, op, ...p];
const paths = (...list: number[][]) => squarePaths(records(Uint8Array.from(list.flat())), { map: 1, x: 2, y: 3, side: 0 }, []);
const gives = (p: ReturnType<typeof paths>) => p.flatMap(x => x.effects).filter(e => e.kind === 'give');

describe('square scripts, walked symbolically', () => {
  it('a test of a thing branches, and what follows carries the need', () => {
    // line 0: if item 7 is carried (mode ==) go to line 2; line 1: stop; line 2: give item 9 (take nothing)
    const p = paths(rec(2, 3, 0, 0x09, BOOL.item, 7, 2), rec(2, 3, 1, 0x12), rec(2, 3, 2, 0x0c, 0, 0, BOOL.item, 9, 0, 0));
    const g = gives(p);
    expect(g.map(e => e.key)).toContain(factKey(BOOL.item, 9));
    expect(g.every(e => e.needs.some(n => n.key === factKey(BOOL.item, 7) && n.want))).toBe(true);
  });
  it('a call runs another square and comes back', () => {
    const p = paths(rec(2, 3, 0, 0x19, 40, 40, 0), rec(2, 3, 1, 0x1b, BOOL.flag, 200), rec(40, 40, 0, 0x1a));
    expect(gives(p).map(e => e.key)).toContain(factKey(BOOL.flag, 200));
  });
  it('a typed answer only marks what lies behind it', () => {
    const p = paths(rec(2, 3, 0, 0x15, 1, 2, 0, 0), rec(2, 3, 1, 0x12), rec(2, 3, 2, 0x1b, BOOL.flag, 5));
    expect(gives(p).every(e => e.typed)).toBe(true);
    expect(gives(p).length).toBeGreaterThan(0);
  });
  it('a line another line rewrites is taken both ways', () => {
    const p = paths(rec(2, 3, 0, 0x18, 1, 0x12), rec(2, 3, 1, 0x1b, BOOL.flag, 5));
    expect(gives(p).length).toBeGreaterThan(0);
  });
});

describe.skipIf(!existsSync('data/mm3/amiga/Might&MagicIII') || !existsSync('public/assets/mm3/amiga/engine/world.json'))('the user\'s own squares', () => {
  it('everything the gate wants can be had from a new game, and not without the lines behind typed answers', () => {
    const { engine, world } = loadEngine();
    const gr = buildGraph(engine.newGame(world, 1));
    const cl = reach(gr);
    expect(gr.gateItems.filter(v => cl.facts.has(factKey(BOOL.item, v)))).toHaveLength(gr.gateItems.length);
    expect(goals(gr, cl).unmet).toHaveLength(0);
    // null control: one of them does stand behind a typed answer
    const without = reach(gr, { noTyped: true });
    expect(gr.gateItems.filter(v => without.facts.has(factKey(BOOL.item, v))).length).toBeLessThan(gr.gateItems.length);
  });
});
