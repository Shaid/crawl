import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { stepPose, toggleDoor, recordsAhead, plateAt, fire, triggerState, toGameFacing, toSeerFacing, flattenAreas, type CdPose } from '../games-crystaldragon.ts';
import { unSA, unSF, saLeftover, tagOf } from '../../crystaldragon/amiga/codec.ts';
import { composeSet, parseSlotTable } from '../../crystaldragon/amiga/sets.ts';
import { regions, lookup, paletteRGB, renderScene, GRID_BASE, LISTS, type CdExeTables, type CdSets } from '../../crystaldragon/amiga/scene.ts';
import { readExe, readNameIds, readLevel, loadScene, dataDir, fileName } from '../../crystaldragon/amiga/load.ts';
import { busy, tick } from '../../crystaldragon/amiga/triggers.ts';
import { exeTables } from '../../crystaldragon/amiga/scene.ts';
import { readPalette, readNewGame } from '../../crystaldragon/amiga/export-walker.ts';

/** a one-area level file: rows north-up (first string = highest y), values are cell word0 */
function synth(rows: number[][], x0 = 10, y0 = -5): Uint8Array {
  const d = new Uint8Array(0xb4ae);
  const h = rows.length, w = rows[0]!.length;
  const put = (o: number, v: number) => { d[o] = (v >> 8) & 0xff; d[o + 1] = v & 0xff; };
  put(GRID_BASE, 0); // one region; its record lies 12 bytes before the grid base
  [8, h, w, y0, x0, 0].forEach((v, i) => put(GRID_BASE - 12 + 2 * i, v));
  rows.forEach((r, i) => r.forEach((v, x) => put(GRID_BASE + 8 + 8 * ((h - 1 - i) * w + x), v)));
  return d;
}
const phase = new Uint8Array(258); // phase 0 = open (factor 0), 24 = shut
phase[24] = 0xff; phase[25] = 0xff;
const exe = { doorPhase: phase, spin: new Uint8Array([0, 2, 0, 3, 0, 1, 0, 0]) } as unknown as CdExeTables;
const at = (x: number, y: number, facing: number): CdPose => ({ level: 0, area: 0, x, y, facing });

describe('Crystal Dragon movement (synthetic)', () => {
  const W = 1, o = 0;
  //  x: 10 11 12 13 14
  const level = synth([
    [W, W, W, W, W], // y -1
    [W, o, o, o, W], // y -2
    [W, o, W, o, W], // y -3
    [W, o, o, o, W], // y -4
    [W, W, W, W, W], // y -5
  ]);
  const world = { levels: [level], exe };
  it('facing 0 = N moves +y, 2 = E moves +x; walls block; turns and strafes', () => {
    expect(stepPose(world, at(11, -4, 0), 'fwd')).toEqual(at(11, -3, 0));
    expect(stepPose(world, at(11, -2, 0), 'fwd')).toBeNull();
    expect(stepPose(world, at(11, -4, 2), 'fwd')).toEqual(at(12, -4, 2));
    expect(stepPose(world, at(11, -3, 2), 'fwd')).toBeNull();
    expect(stepPose(world, at(11, -4, 0), 'turnR')!.facing).toBe(2);
    expect(stepPose(world, at(11, -4, 0), 'turnL')!.facing).toBe(3);
    expect(stepPose(world, at(12, -4, 0), 'left')).toEqual(at(11, -4, 0));
    expect(stepPose(world, at(12, -2, 2), 'left')).toBeNull();
  });
  it('a shut door stops a step only through the face it stands on; open it passes', () => {
    // door cell (11,-3) type 6 with face S (bits 7-8 = 1), record 1
    const d = synth([[1, 1, 1], [1, 0, 1], [1, 0x0886, 1], [1, 0, 1], [1, 1, 1]]);
    d[LISTS.doors + 4] = 24;
    const w = { levels: [d], exe };
    // a step north enters through the S face
    expect(stepPose(w, at(11, -4, 0), 'fwd')).toBeNull();
    d[LISTS.doors + 4] = 0;
    expect(stepPose(w, at(11, -4, 0), 'fwd')).toEqual(at(11, -3, 0));
    d[LISTS.doors + 4] = 24;
    // from the north side the face is not crossed
    expect(stepPose(w, at(11, -2, 1), 'fwd')).toEqual(at(11, -3, 1));
    // the debug toggle acts on the door ahead
    expect(toggleDoor(w, at(11, -4, 0))).toBe(true);
    expect(stepPose(w, at(11, -4, 0), 'fwd')).not.toBeNull();
  });
  it('outside the area is solid; noclip stays inside the area', () => {
    expect(stepPose(world, at(11, -4, 0), 'left', true)).toEqual(at(10, -4, 0));
    expect(stepPose(world, at(10, -4, 0), 'left', true)).toBeNull();
  });
  it('seer <-> game facing conversion is a bijection that maps E to 2', () => {
    for (let f = 0; f < 4; f++) expect(toSeerFacing(toGameFacing(f))).toBe(f);
    expect(toGameFacing(1)).toBe(2);
  });
});

const R = resolve('public/assets/crystaldragon/amiga/walker');
const haveData = existsSync(resolve(dataDir(), 'Crystal_Dragon'));
const haveAssets = existsSync(resolve(R, 'exe.json'));

describe.skipIf(!haveData)('Crystal Dragon real data: codecs', () => {
  const files = readdirSync(dataDir()).filter((n) => /^[0-9a-f]{2,3}$/.test(n));
  it('every SA set decodes, consumes its packed stream exactly and its frames tile the output', () => {
    let n = 0;
    for (const f of files) {
      const d = new Uint8Array(readFileSync(resolve(dataDir(), f)));
      if (tagOf(d) !== 'SA') continue;
      const out = unSA(d);
      expect(saLeftover, f).toBe(0);
      expect(out.length).toBe(new DataView(d.buffer, d.byteOffset).getUint32(6));
      n++;
    }
    expect(n).toBe(86);
  });
  it('null control: a flipped byte in a packed stream breaks the exact-consumption invariant', () => {
    const d = new Uint8Array(readFileSync(resolve(dataDir(), '32')));
    d[d.length - 40] ^= 0x5a;
    const ref = unSA(new Uint8Array(readFileSync(resolve(dataDir(), '32'))));
    let changed: boolean;
    try { const o = unSA(d); changed = saLeftover !== 0 || Buffer.compare(Buffer.from(o), Buffer.from(ref)) !== 0; } catch { changed = true; }
    expect(changed).toBe(true);
  });
  it('the 23 level maps decode to 46,254 bytes and carry at least one area', () => {
    for (let L = 0; L < 23; L++) {
      const id = L * 9 + 0xcc;
      const lv = unSF(new Uint8Array(readFileSync(resolve(dataDir(), fileName(id)))));
      expect(lv.length).toBe(0xb4ae);
      expect(regions(lv).length).toBeGreaterThan(0);
    }
  });
  it('palette and .scr name list come from the executable', () => {
    const h = readExe();
    expect(readPalette(h).slice(0, 8)).toEqual([0x000, 0x985, 0x874, 0x763, 0x652, 0x541, 0x430, 0x110]);
    expect(paletteRGB([0x985])).toEqual([[153, 136, 85]]);
    const names = readNameIds(h);
    expect(names.get('wall1.scr')).toBe(0x32);
    expect(names.get('pillar1.scr')).toBe(0x1c);
    expect(names.get('floor1.1.scr')).toBe(0x34);
  });
  it('wall set WALL1 composes 78 frames and its slot table has 2 x 39 positions', () => {
    const fr = composeSet(unSA(new Uint8Array(readFileSync(resolve(dataDir(), '32')))));
    expect(fr.length).toBe(78);
    const t = parseSlotTable(new Uint8Array(readFileSync(resolve(dataDir(), '33'))), 39);
    expect(t.sets).toBe(2);
    expect([t.frame[3]! >> 2, t.x[3], t.y[3], fr[3]!.w, fr[3]!.h]).toEqual([3, 24, 7, 116, 99]);
  });
  it('the new game starts on level 1, area 0, facing east, with the door behind it', () => {
    expect(readNewGame()).toEqual({ level: 0, area: 0, x: -6, y: 0, facing: 2 });
    const s = loadScene(0);
    const c = lookup(s.level, 0, -6, 0)!;
    expect([s.level[c.eff + 1]! & 7, ((s.level[c.eff]! << 1) | (s.level[c.eff + 1]! >> 7)) & 3]).toEqual([6, 3]);
  });
});

describe.skipIf(!haveAssets)('Crystal Dragon real data: exported walker', () => {
  const fromB64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
  const json = (n: string) => JSON.parse(readFileSync(resolve(R, n), 'utf8'));
  it('23 levels, 83 areas; the exported files render the same start view as the loader', () => {
    const j = json('levels.json');
    expect(j.levels.length).toBe(23);
    expect(flattenAreas(j.levels).length).toBe(83);
    for (const lv of j.levels) expect(regions(fromB64(lv.data)).length).toBe(lv.areas.length);
    const lv = j.levels[0];
    const sets: CdSets = lv.sets.map((id: number | null) => {
      if (id === null) return null;
      const s = json(`sets/${id >= 0x100 ? '1' : ''}${(id & 0xff).toString(16).padStart(2, '0')}.json`);
      return { data: fromB64(s.data), table: fromB64(s.table) };
    });
    const exeJ = Object.fromEntries(Object.entries(json('exe.json') as Record<string, string>).map(([k, v]) => [k, fromB64(v)])) as CdExeTables;
    const n = j.newGame;
    const a = renderScene({ level: fromB64(lv.data), sets, exe: exeJ }, n.area, n.x, n.y, n.facing);
    const b = renderScene(loadScene(0), n.area, n.x, n.y, n.facing);
    expect(Buffer.compare(Buffer.from(a), Buffer.from(b))).toBe(0);
    expect(a.filter((v) => v !== 7).length).toBeGreaterThan(146 * 40);
  });
});

describe.skipIf(!haveData)('Crystal Dragon real data: buttons and plates open the way', () => {
  it('more of the first level is reachable from the new game with the triggers than without', () => {
    const exe = exeTables(readExe());
    const ng = readNewGame();
    const reach = (use: boolean): number => {
      const world = { levels: [readLevel(ng.level).slice()], exe, states: new Map() };
      const start = { level: 0, area: ng.area, x: ng.x, y: ng.y, facing: ng.facing };
      const seen = new Map<string, CdPose>([[`${start.area},${start.x},${start.y}`, start]]);
      const settle = () => { const st = triggerState(world, 0); for (let i = 0; i < 200 && busy(st); i++) tick(st); };
      for (let size = 0, round = 0; seen.size > size && round < 100; round++) {
        size = seen.size;
        for (const p of [...seen.values()]) for (let facing = 0; facing < 4; facing++) {
          const q = { ...p, facing };
          if (use && !stepPose(world, q, 'fwd') && fire(world, q, 'press', recordsAhead(world.levels[0]!, q).press)) settle();
          const n = stepPose(world, q, 'fwd');
          if (!n || n.level !== 0 || seen.has(`${n.area},${n.x},${n.y}`)) continue;
          seen.set(`${n.area},${n.x},${n.y}`, n);
          const plate = plateAt(world.levels[0]!, n);
          if (use && plate !== null && fire(world, n, 'plate', [plate])) settle();
        }
      }
      return seen.size;
    };
    const shut = reach(false);
    expect(shut).toBeGreaterThan(10);
    expect(reach(true)).toBeGreaterThan(shut);
  });
});
