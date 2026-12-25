/**
 * rules.ts against the game's own routines (oracle/move.py): made-up worlds in full, the user's
 * five dungeons as hashes. A null control (locks and teleports ignored) must disagree.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { step, teleport, useDoor, type GameFacing, type Grid, type LockRecord, type MoveState, type Teleport } from '../amiga/rules.ts';
import { MainProgram, readDungeons, readLocks, readTeleports, dataDir } from '../amiga/exe.ts';

type In = { dungeon: number; x: number; y: number; facing: number; progress?: number; mode?: number; px?: number; py?: number };
const load = (f: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../amiga/oracle', f), 'utf8'));

const state = (s: In): MoveState => ({
  dungeon: s.dungeon, x: s.x, y: s.y, facing: s.facing as GameFacing,
  px: s.px ?? s.x, py: s.py ?? s.y, progress: s.progress ?? 0, mode: s.mode ?? 0,
});

// the harness poisons nothing else: steps counter is preset to 7, a message flag to 0
function runStep(g: Grid, s: In, key: 'w' | 's' | 'a' | 'd') {
  const st = state(s);
  const what = step(g, st, key);
  return [st.x, st.y, st.px, st.py, what];
}
function runTp(g: Grid, list: Teleport[], s: In) {
  const st = state(s);
  const r = teleport(g, list, st);
  return [st.x, st.y, st.facing, st.progress, r?.raised ? 0 : 7, r?.transition ?? 0, r && !r.taken ? 1 : 0];
}
function runDoor(g: Grid, locks: LockRecord[], s: In) {
  const st = state(s);
  const r = useDoor(g, locks, st);
  return [r.what, r.lock, st.progress, r.raised ? 0 : 7];
}

const toLock = (r: number[]): LockRecord => ({ x: r[0]!, y: r[1]!, type: r[2]!, from: r[3]!, to: r[4]!, raise: r[5]! });
const toTp = (r: number[]): Teleport => ({
  x: r[0]!, y: r[1]!, toX: r[2]!, toY: r[3]!, facing: r[4]!, kind: r[5]!, from: r[6]!, to: r[7]!, raise: r[8]!,
});

describe('Perihelion movement rules vs the game routines (made-up worlds)', () => {
  const v = load('move-vectors.json');
  const H = 14;
  it('steps, teleports and door use are identical', () => {
    let n = 0, withoutTables = 0;
    for (const w of v.worlds) {
      const locks = w.locks.map(toLock), tps = w.teleports.map(toTp);
      const grid = (): Grid => ({ width: w.width, height: H, cells: [...w.grid] });
      for (const [s, key, out] of w.cases.step) { expect(runStep(grid(), s, key)).toEqual(out); n++; }
      for (const [s, out] of w.cases.tp) {
        expect(runTp(grid(), tps, s)).toEqual(out); n++;
        if (JSON.stringify(runTp(grid(), [], s)) !== JSON.stringify(out)) withoutTables++;
      }
      for (const [s, door, watched, out] of w.cases.door) {
        const g = grid();
        const [dx, dy] = [[0, 1], [-1, 0], [0, -1], [1, 0]][s.facing]!;
        g.cells[(s.y + dy!) * w.width + s.x + dx!] = door;
        [[11, 6], [11, 10], [20, 7], [16, 7]].forEach(([x, y], i) => {
          // the door under test may be one of the watched squares; the harness read it afterwards
          if (!(x === s.x + dx! && y === s.y + dy!)) g.cells[y! * w.width + x!] = watched[i];
        });
        expect(runDoor(g, locks, s)).toEqual(out); n++;
        if (JSON.stringify(runDoor({ ...g, cells: [...g.cells] }, [], s)) !== JSON.stringify(out)) withoutTables++;
      }
    }
    expect(n).toBeGreaterThan(3000);
    expect(withoutTables).toBeGreaterThan(300);
  });
});

const HAVE_DATA = existsSync(resolve(dataDir(), '000316B00105D570'));

describe.skipIf(!HAVE_DATA)('Perihelion movement rules vs the game routines (the five dungeons, hashed)', () => {
  const want = load('move-retail.json');
  const line = (a: unknown[]) => '[' + a.map((x) => JSON.stringify(x)).join(', ') + ']';
  it('every square, facing and recorded stage', () => {
    const p = MainProgram.load();
    for (const d of readDungeons(p)) {
      const e = want[String(d.index)];
      const locks = readLocks(p, d.index), tps = readTeleports(p, d.index);
      const h = { step: createHash('sha256'), tp: createHash('sha256'), door: createHash('sha256') };
      const grid = (): Grid => ({ width: d.width, height: d.height, cells: [...d.cells] });
      const g0 = grid();
      for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) for (let f = 0; f < 4; f++) {
        const base = { dungeon: d.index, x, y, facing: f };
        for (const progress of e.progs) h.tp.update(line(runTp(g0, tps, { ...base, progress })));
        if (x === 0 || x === d.width - 1 || y === 0 || y === d.height - 1) continue;
        for (const key of ['w', 's', 'a', 'd'] as const) h.step.update(line(runStep(g0, { ...base, progress: e.progs[1] }, key)));
        const [dx, dy] = [[0, 1], [-1, 0], [0, -1], [1, 0]][f]!;
        const c = d.cells[(y + dy!) * d.width + x + dx!];
        if (c === 2 || c === 3) for (const progress of e.progs) h.door.update(line(runDoor(grid(), locks, { ...base, progress })));
      }
      expect(h.step.digest('hex'), `steps ${d.index}`).toBe(e.step);
      expect(h.tp.digest('hex'), `teleports ${d.index}`).toBe(e.tp);
      expect(h.door.digest('hex'), `doors ${d.index}`).toBe(e.door);
    }
  });
  it('teleports link non-wall squares; locks sit on door squares (dungeon 4: 10 of 12)', () => {
    const p = MainProgram.load();
    let tp = 0, locks = 0, offDoor = 0;
    for (const d of readDungeons(p)) {
      const at = (x: number, y: number) => d.cells[y * d.width + x]!;
      for (const t of readTeleports(p, d.index)) { expect(at(t.x, t.y)).not.toBe(1); expect(at(t.toX, t.toY)).not.toBe(1); tp++; }
      for (const l of readLocks(p, d.index)) {
        locks++;
        if (at(l.x, l.y) !== 2 && at(l.x, l.y) !== 3) { expect(d.index).toBe(4); offDoor++; }
      }
    }
    expect([tp, locks, offDoor]).toEqual([41, 50, 2]);
  });
});
