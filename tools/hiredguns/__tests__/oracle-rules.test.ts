/**
 * Movement, falling and damage against the retail routines. Planted: cell cubes, player, stats and
 * monster-definition records, stair words and registers. Stubbed (never decide the answer): leader
 * selection, door, teleport, boost, sounds, head placement, find-owner calls, death.
 */
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDoors } from '../amiga/export-walker.ts';
import { CELLS, LAYER, MAP_W, PLANE1_OFFSET, PLANE_STRIDE, parseMap } from '../amiga/map.ts';
import { fall, tryStep } from '../amiga/model.ts';
import { DATA_DIR, ROUTINE, hgAvailable, runDamage, runFalls, runMonsterSteps, runSteps, unpacked, type RuleCells } from '../amiga/oracle.ts';
import { damageFitness, fallTick, itemDef, monsterDef, monsterStep, ITEM_TABLE, MONSTER_TABLE } from '../amiga/rules.ts';
import { mulberry, posesFor } from './view-helpers.ts';

const files = () => readdirSync(resolve(DATA_DIR, 'Maps')).filter((f) => /^\d\d\.map$/.test(f)).sort();
const breathe = () => new Promise((r) => setImmediate(r));

/** Random cube dense in the words the rules look at. */
function randomCube(seed: number): RuleCells {
  const rnd = mulberry(seed);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
  const block = (b: number) => (b << 11) | 2;
  const cells = new Uint32Array(CELLS);
  const plane3 = new Uint32Array(CELLS);
  for (let i = 0; i < CELLS; i++) {
    let v = 0;
    if (rnd() < 0.3) v |= pick([1, 0x401, 0x601]);
    if (rnd() < 0.3) v |= pick([block(0) | 0x40, ...[1, 2, 3, 4, 6, 8, 12, 16, 17, 18, 19, 20, 21, 24, 32, 47].map(block)]);
    if (rnd() < 0.15) v |= pick([4, 0x20004, 0x40004, 0x60004]);
    if (rnd() < 0.2) v = (v | pick([0x80000020, 0x90000020, 0xa0000020, 0xb0000020])) >>> 0;
    cells[i] = v >>> 0;
    plane3[i] = rnd() < 0.1 ? 0x20000000 : 0;
  }
  return { cells, plane3 };
}

const innerCells = (seed: number, n: number): number[] => {
  const rnd = mulberry(seed);
  return Array.from({ length: n }, () => (2 + Math.floor(rnd() * 16)) * LAYER + (2 + Math.floor(rnd() * 19)) * MAP_W + 2 + Math.floor(rnd() * 19));
};

describe.skipIf(!hgAvailable())('Hired Guns rules vs the game', () => {
  it('player forward/backward equals tryStep before falling, on 41 maps', async () => {
    let n = 0, differing = 0, wrong = 0;
    for (const f of files()) {
      await breathe();
      const buf = unpacked(`Maps/${f}`);
      const map = parseMap(buf), doors = readDoors(buf);
      const poses = posesFor(map, 150, Number(f.slice(0, 2))).map((p, k) => ({ ...p, backward: k % 3 === 0 }));
      runSteps(`Maps/${f}`, PLANE1_OFFSET, map.cells, poses).forEach((game, k) => {
        const p = poses[k]!;
        const pos = { x: p.cell % MAP_W, y: Math.floor(p.cell / MAP_W) % MAP_W, z: Math.floor(p.cell / LAYER) };
        const dir = p.backward ? (p.facing + 2) % 4 : p.facing;
        const port = tryStep({ cells: map.cells.slice(), doors }, pos, dir);
        const cell = (port.pos.z + port.fell) * LAYER + port.pos.y * MAP_W + port.pos.x;
        const kind = port.moved ? 'moved' : port.event.startsWith('door') ? 'door' : ['teleport', 'boost', 'exit'].includes(port.event) ? port.event : 'refused';
        n++;
        if (game.kind !== kind || game.cell !== cell) differing++;
        // null control: the same model turned a quarter
        const turned = tryStep({ cells: map.cells.slice(), doors }, pos, (dir + 1) % 4);
        if (turned.moved !== (game.kind === 'moved')) wrong++;
      });
    }
    expect(n).toBe(6150);
    expect(differing).toBe(0);
    expect(wrong).toBeGreaterThan(500);
  }, 180_000);

  it('monsterStep equals the game monster step; each trait and the ledge rule matter', { timeout: 120_000 }, () => {
    const w = randomCube(5);
    const rnd = mulberry(6);
    const poses = innerCells(7, 6000).map((cell) => ({ cell, dir: Math.floor(rnd() * 4), twoHigh: rnd() < 0.3, waterOnly: rnd() < 0.15 }));
    const at = (i: number) => w.cells[i] ?? 0;
    const noMonster = (i: number) => ((w.plane3[i] ?? 0) & 0x20000000) !== 0;
    const code = { refused: 0, bump: 1, moved: 2 } as const;
    const game = runMonsterSteps(w, poses);
    const wrong = { traits: 0, flag: 0 };
    const seen = new Set<string>();
    game.forEach((g, k) => {
      const p = poses[k]!;
      const port = monsterStep(at, noMonster, p.cell, p.dir, p);
      expect({ d0: g.d0, cell: g.cell, door: g.openedDoor }, `case ${k}`).toEqual({ d0: code[port.result], cell: port.cell, door: port.openedDoor });
      seen.add(`${port.result}${port.openedDoor ? '+door' : ''}${Math.abs(port.cell - p.cell) > 100 ? '+stair' : ''}`);
      if (code[monsterStep(at, noMonster, p.cell, p.dir, { twoHigh: false, waterOnly: false }).result] !== g.d0) wrong.traits++;
      if (code[monsterStep(at, () => false, p.cell, p.dir, p).result] !== g.d0) wrong.flag++;
    });
    expect([...seen].sort()).toEqual(expect.arrayContaining(['bump', 'moved', 'moved+stair', 'refused', 'refused+door']));
    expect(wrong.traits).toBeGreaterThan(100);
    expect(wrong.flag).toBeGreaterThan(20);
  });

  it('fallTick equals one tick of the game players_fall', { timeout: 120_000 }, () => {
    const w = randomCube(11);
    const rnd = mulberry(12);
    const cases = innerCells(13, 6000).map((cell) => ({
      cell, fallDamage: rnd() < 0.5 ? 0 : Math.floor(rnd() * 0x1000000), waterFall: Math.floor(rnd() * 3),
      weight: Math.floor(rnd() * 200_000), agility: 1 + Math.floor(rnd() * 3000), physique: Math.floor(rnd() * 3000),
    }));
    const at = (i: number) => w.cells[i] ?? 0;
    const game = runFalls(w, cases);
    let hits = 0, noWater = 0;
    game.forEach((g, k) => {
      const c = cases[k]!;
      const port = fallTick(at, c, c);
      expect({ cell: g.cell, d: g.fallDamage, w: g.waterFall, hit: g.hit }, `case ${k}`)
        .toEqual({ cell: port.cell, d: port.fallDamage, w: port.waterFall, hit: port.hit });
      expect(g.calls.includes(ROUTINE.teleport), `case ${k} teleport`).toBe(port.onto === 'teleport');
      const finder = { monster: ROUTINE.findMonster, player: ROUTINE.findPlayer, sentry: ROUTINE.findSentry };
      for (const [name, target] of Object.entries(finder)) expect(g.calls.includes(target), `case ${k} ${name}`).toBe(port.onto === name);
      if (g.hit) hits++;
      if (fallTick((i) => at(i) & ~0x60004, c, c).hit !== g.hit) noWater++; // null control: ignore water
    });
    expect(hits).toBeGreaterThan(300);
    expect(noWater).toBeGreaterThan(50);
  });

  it('the walker\'s fall() lands where repeated players_fall ticks do', () => {
    const w = randomCube(31);
    w.cells.fill(0x42, 0, LAYER); // bedrock, as z = 0 is in every map
    const world = { cells: w.cells, doors: [] };
    const at = (i: number) => w.cells[i] ?? 0;
    const starts = innerCells(32, 600);
    const where = starts.slice();
    const water = starts.map(() => 0);
    const body = { weight: 0, agility: 1, physique: 1 };
    for (let tick = 0; tick < 48; tick++) {
      runFalls(w, where.map((cell, k) => ({ cell, fallDamage: 0, waterFall: water[k]!, ...body }))).forEach((g, k) => {
        where[k] = g.cell;
        water[k] = g.waterFall;
      });
    }
    let sank = 0;
    starts.forEach((c, k) => {
      expect(fall(world, c).cell, `start ${c}`).toBe(where[k]);
      if ((at(c) & 0x60004) >= 0x40004 && where[k] !== c) sank++; // the old model stopped here
    });
    expect(sank).toBeGreaterThan(5);
  }, 120_000);

  it('damageFitness equals the game; the CD32 source rule (half damage) does not', { timeout: 120_000 }, () => {
    const rnd = mulberry(21);
    const cases = Array.from({ length: 4000 }, (_, k) => ({
      hit: k % 10 === 0 ? Math.floor(rnd() * 0x1000000) : Math.floor(rnd() * 400_000),
      fitness: Math.floor(rnd() * 65536), physique: 1 + Math.floor(rnd() * (k % 7 === 0 ? 20 : 4000)),
      shielded: rnd() < 0.2, resting: rnd() < 0.2,
    }));
    const game = runDamage(cases);
    let halved = 0, dead = 0;
    game.forEach((g, k) => {
      const c = cases[k]!;
      const port = damageFitness(c.hit, c);
      expect(g.dead, `case ${k} dead`).toBe(port.dead);
      // On a killing blow handle_dead (stubbed) owns the record; fitness is only compared when alive.
      if (!port.dead) expect(g.fitness, `case ${k}`).toBe(port.fitness);
      else dead++;
      if (!g.dead && c.fitness - (port.damage >>> 1) !== g.fitness) halved++;
    });
    expect(dead).toBeGreaterThan(200);
    expect(halved).toBeGreaterThan(500);
  });

  it('monster and item tables sit where the game indexes them', () => {
    const gf = unpacked('Game/GameFast.dat');
    expect(MONSTER_TABLE.offset + MONSTER_TABLE.count * MONSTER_TABLE.stride).toBeLessThanOrEqual(gf.length);
    // The spawn code multiplies by 22 from A5+0x5A476 and the window code by 286 from A5+0x50D7A:
    // the same GameFast load address for both table offsets.
    const exe = unpacked('Hired Guns');
    const dv = new DataView(exe.buffer, exe.byteOffset);
    expect(dv.getUint32(0x20 + 0xd6f4 + 2) - MONSTER_TABLE.offset).toBe(dv.getUint32(0x20 + 0x68ba + 2) - ITEM_TABLE.offset);
    expect(PLANE_STRIDE).toBe(0xa8e8);
    // 20 kinds of 4 records each, in order: a wrong offset or stride breaks this at once.
    for (let i = 0; i < MONSTER_TABLE.count; i++) expect(monsterDef(gf, i).number, `monster ${i}`).toBe(Math.floor(i / 4) + 1);
    for (let i = 0; i < ITEM_TABLE.count; i++) expect(itemDef(gf, i).category, `item ${i}`).toBeLessThanOrEqual(26);
  });
});
