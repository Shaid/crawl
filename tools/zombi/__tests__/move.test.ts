/**
 * move.ts against the game's own routine (oracle/move.py): made-up worlds in full, the user's map
 * as a hash. Null control: taking every exit for a plain wall must disagree.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { move, type MoveWorld, type MoveEvent } from '../amiga/move.ts';
import { ARROWS, moveArrow, type Arrow } from '../amiga/map.ts';
import { buildZombiMap } from '../amiga/export-map.ts';

const load = (f: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../amiga/oracle', f), 'utf8'));

function event(e: MoveEvent): unknown[] {
  switch (e.type) {
    case 'enter': return ['enter', e.location];
    case 'die': return ['die', e.cause];
    case 'write': return ['write', e.location, e.offset, e.value];
    default: return [e.type];
  }
}

/** the oracle lists record writes after the other events */
function run(w: MoveWorld, c: number[]) {
  const [location, floor, row, col, dir, held] = c as [number, number, number, number, 0 | 1 | 2 | 3, number];
  const r = move(w, { location, floor, row, col, held }, dir);
  const writes = r.events.filter((e) => e.type === 'write');
  return [r.floor, r.row, r.col, [...r.events.filter((e) => e.type !== 'write'), ...writes].map(event)];
}

describe('Zombi move(dir) vs the game routine (made-up worlds)', () => {
  it('position and events are identical', () => {
    let n = 0, differ = 0;
    const seen = new Set<string>();
    for (const world of load('move-vectors.json').worlds) {
      const w: MoveWorld = { plan: Uint8Array.from(world.plan), records: Uint8Array.from(world.records) };
      const walls: MoveWorld = { plan: w.plan, records: w.records.map((v, i) => (i % 50 < 6 ? 0x0a : v)) };
      for (const [c, out] of world.cases) {
        expect(run(w, c), JSON.stringify(c)).toEqual(out);
        for (const e of out[3]) seen.add(e[0] + (e[0] === 'die' ? e[1] : ''));
        if (JSON.stringify(run(walls, c)) !== JSON.stringify(out)) differ++;
        n++;
      }
    }
    expect([...seen].sort()).toEqual(['blocked', 'board', 'die0', 'die5', 'dropped', 'enter', 'write']);
    expect(n).toBeGreaterThan(1500);
    expect(differ).toBeGreaterThan(n / 3);
  });
});

const DATA = resolve('data/zombi/amiga/data');

describe.skipIf(!existsSync(resolve(DATA, 'i-lieux')))('Zombi move(dir) vs the game routine (the user\'s map, hashed)', () => {
  it('the walker\'s moveArrow agrees with move() for an empty-handed character', () => {
    const w: MoveWorld = { plan: new Uint8Array(readFileSync(resolve(DATA, 'plan'))), records: new Uint8Array(readFileSync(resolve(DATA, 'i-lieux'))) };
    const DIR: Record<Arrow, 0 | 1 | 2 | 3> = { right: 0, left: 1, bottom: 2, top: 3 };
    const map = buildZombiMap(DATA);
    let n = 0;
    for (const l of map.levels) l.cells.forEach((cell, i) => {
      if (!cell) return;
      const x = i % l.width, y = Math.floor(i / l.width);
      for (const a of ARROWS) {
        const got = moveArrow(map, { level: l.id, x, y }, a);
        const want = move(w, { location: cell.id, floor: l.id + 1, row: y + 1, col: x + 1, held: 0 }, DIR[a]);
        const entered = want.events.some((e) => e.type === 'enter');
        expect(got.ok, `${cell.id} ${a}`).toBe(entered);
        if (got.ok) expect([got.to.level + 1, got.to.y + 1, got.to.x + 1]).toEqual([want.floor, want.row, want.col]);
        n++;
      }
    });
    expect(n).toBe(86 * 4);
  });
  it('every location, arrow and held item', () => {
    const w: MoveWorld = { plan: new Uint8Array(readFileSync(resolve(DATA, 'plan'))), records: new Uint8Array(readFileSync(resolve(DATA, 'i-lieux'))) };
    const h = createHash('sha256');
    let n = 0;
    for (let f = 0; f < 6; f++) for (let r = 0; r < 7; r++) for (let c = 0; c < 8; c++) {
      const location = w.plan[(f * 7 + r) * 8 + c]!;
      if (!location) continue;
      for (let dir = 0; dir < 4; dir++) for (const held of [0, 0x29, 0x31]) {
        h.update(JSON.stringify(run(w, [location, f + 1, r + 1, c + 1, dir, held])));
        n++;
      }
    }
    const want = load('move-retail.json');
    expect(n).toBe(want.cases);
    expect(h.digest('hex')).toBe(want.sha256);
  });
});
