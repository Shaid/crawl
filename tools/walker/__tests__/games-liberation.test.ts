import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walkerStep, loadLiberationView } from '../games-liberation.ts';
import { interiorCommand, interiorMove, openDoor, fillInterior, type Interior } from '../../liberation/cd32/interior.ts';
import { entrances } from '../../liberation/cd32/buildings.ts';
import { addLayers, blitLayer, decodeLayers, layerFrom, layerKey, type LayerFile } from '../../liberation/cd32/objects.ts';
import { decodeEngine, decodeZone } from '../../liberation/cd32/walker-data.ts';
import { command, move, newParty, cellInfo, type PartyState } from '../../liberation/cd32/move.ts';
import {
  fillWindow, applyVisibility, composeView, cellValue, parseVgm, PLANE_BYTES,
  type EngineTables, type CityZone,
} from '../../liberation/cd32/view-model.ts';
import { splitCaptive, readEngineTables, readBackdrop, readCityWalls } from '../../liberation/cd32/engine-tables.ts';

/**
 * Synthetic tables. Plane-0 types: 0x12 road, 0x01 wall, 0x10 drop (value 0x0f),
 * 0x19 a stair whose value is 0x19 at every layer, 0x0b a ladder/ledge cell.
 */
function synthTables(): EngineTables {
  const id = Array.from({ length: 28 }, (_, i) => i);
  const flags = new Array(64).fill(0);
  flags[1] = 3; flags[0x0f] = 0x10; flags[0x19] = 8; flags[0x0b] = 0x190;
  const z1 = id.slice(); z1[0x10] = 0x0f;
  return { layer: { m1: id, z0: id, z1, z2: id, z3: id }, flags, clip: [0, 1, 3, 4, 6, 10, 11, -1], slots: [], vis: [0], textures: [] };
}
const CHARS: Record<string, number> = { '.': 0x12, '#': 0x01, v: 0x10, s: 0x19, L: 0x0b };
/** rows north-up, y = row index */
function synthZone(rows: string[]): CityZone {
  const planes = new Uint8Array(3 * 4096).fill(0x01);
  planes.fill(0, 4096);
  rows.forEach((r, y) => [...r].forEach((c, x) => { planes[y * 64 + x] = CHARS[c]!; }));
  return { world: 0, zone: 0, planes, start: { x: 1, y: 1, z: 1, facing: 0 } };
}

describe('Liberation movement (synthetic)', () => {
  const t = synthTables();
  const z = synthZone([
    '#####',
    '#...#', // y 1
    '#.#v#', // y 2
    '#...#', // y 3
    '#####',
  ]);
  const at = (x: number, y: number, facing: number, layer = 1) => newParty(x, y, layer, facing);
  const pos = (s: PartyState) => [s.x, s.y, s.z, s.facing];

  it('facing 0 = N moves -y, 1 = E moves +x; walls block', () => {
    expect(pos(command(t, z, at(1, 2, 0), 'fwd').s)).toEqual([1, 1, 1, 0]);
    expect(command(t, z, at(1, 1, 0), 'fwd').r).toBe('blocked');
    expect(pos(command(t, z, at(1, 1, 1), 'fwd').s)).toEqual([2, 1, 1, 1]);
    expect(pos(command(t, z, at(2, 1, 0), 'left').s)).toEqual([1, 1, 1, 0]);
    expect(pos(command(t, z, at(2, 1, 0), 'right').s)).toEqual([3, 1, 1, 0]);
    expect(pos(command(t, z, at(1, 1, 0), 'turnL').s)).toEqual([1, 1, 1, 3]);
    expect(pos(command(t, z, at(1, 1, 0), 'back').s)).toEqual([1, 2, 1, 0]);
  });
  it('a drop refuses twice, takes the third step and then the party falls', () => {
    let s = at(3, 1, 2);
    for (let i = 0; i < 2; i++) {
      const m = move(t, z, s, 'fwd');
      expect([m.r, m.s.x, m.s.y]).toEqual(['refused', 3, 1]);
      s = m.s;
    }
    const m = move(t, z, s, 'fwd');
    expect([m.r, m.fell, ...pos(m.s)]).toEqual(['ok', 1, 3, 2, 0, 2]);
  });
  it('a stair: entered only from its foot, then climbed or descended by the way it is left', () => {
    // value 0x19 & 3 = 1: the foot test is (value - dir + 3) & 3 == 2, so dir 2 (east)
    const sz = synthZone(['#####', '#.s.#', '#####']);
    expect(command(t, sz, at(1, 1, 1), 'fwd').r).toBe('ok');
    expect(command(t, sz, at(3, 1, 3), 'fwd').r).toBe('blocked');
    expect(pos(command(t, sz, at(2, 1, 1), 'fwd').s)).toEqual([3, 1, 2, 1]); // on eastwards: up
    expect(pos(command(t, sz, at(2, 1, 3), 'fwd').s)).toEqual([1, 1, 1, 3]); // back west: level
  });
  it('a ladder: climbed only facing it; a ledge is held only facing it', () => {
    const lz = synthZone(['###', '#L#', '###']);
    // value 0x0b, aux byte 0 -> the ladder is the one at facing 1
    expect(cellInfo(t, lz, 1, 1, 1).a1).toBe(0);
    expect(command(t, lz, at(1, 1, 1), 'up').s.z).toBe(2);
    expect(command(t, lz, at(1, 1, 0), 'up').r).toBe('none');
    expect(move(t, lz, at(1, 1, 1, 2), 'turnL').s.z).toBe(0); // let go: falls to the bottom
    expect(move(t, lz, at(1, 1, 1, 2), 'turnL', false).fell).toBeGreaterThan(0);
  });
  it('noclip walks through walls and changes layers freely, stopping at the map edge', () => {
    expect(walkerStep(t, z, at(1, 1, 0), 'fwd', true).s.y).toBe(0);
    expect(walkerStep(t, z, at(1, 0, 0), 'fwd', true).s.y).toBe(0);
    expect(walkerStep(t, z, at(1, 1, 0), 'down', true).s.z).toBe(0);
  });
});

/** 3 x 3 x 2 building: stair foot, landing, a door (type 0x14) and the exit (0x13). */
describe('Liberation interiors (synthetic)', () => {
  const flags = new Array(64).fill(0);
  flags[1] = 3; flags[0x14] = 0x26; flags[0x1c] = 0x20; flags[9] = 8; flags[0x10] = 0x10;
  const make = (rows: string[][]): Interior => {
    const ch: Record<string, number> = { '.': 0, '#': 1, D: 0x14, X: 0x13, s: 9, o: 0x10 };
    const w = rows[0]![0]!.length, h = rows[0]!.length;
    const planes = new Uint8Array(3 * w * h * rows.length);
    rows.forEach((l, z) => l.forEach((r, y) => [...r].forEach((c, x) => { planes[(z * h + y) * w + x] = ch[c]!; })));
    return { w, h, layers: rows.length, planes, start: { x: 0, y: 0, z: 0, facing: 1 } };
  };
  it('walls and the edge block, the exit cell leaves', () => {
    const b = make([['.#.', 'X..', '...']]);
    expect(interiorCommand(flags, b, newParty(0, 0, 0, 1), 'fwd').r).toBe('blocked');
    expect(interiorCommand(flags, b, newParty(0, 0, 0, 0), 'fwd').r).toBe('blocked');
    expect(interiorCommand(flags, b, newParty(0, 0, 0, 2), 'fwd').r).toBe('leave');
  });
  it('a door refuses, then opens unless it is locked', () => {
    const b = make([['.D.']]);
    const m = interiorCommand(flags, b, newParty(0, 0, 0, 1), 'fwd');
    expect([m.r, m.door]).toEqual(['refused', 1]);
    expect(openDoor(b, m.door!, { locked: new Set([1]) })).toBe(false);
    expect(interiorCommand(flags, b, newParty(0, 0, 0, 1), 'fwd').r).toBe('refused');
    expect(openDoor(b, m.door!, { locked: new Set() })).toBe(true);
    expect(interiorCommand(flags, b, newParty(0, 0, 0, 1), 'fwd').r).toBe('ok');
  });
  it('a cell without a floor: walked into it leads down; standing in it falls, only above layer 0', () => {
    const b = make([['..'], ['.o']]);
    expect(interiorMove(flags, b, newParty(0, 0, 1, 1), 'fwd')).toMatchObject({ fell: 0, s: { x: 1, z: 0 } });
    expect(interiorMove(flags, b, newParty(1, 0, 1, 1), 'turnL')).toMatchObject({ fell: 1, s: { x: 1, z: 0 } });
    expect(interiorMove(flags, make([['o']]), newParty(0, 0, 0, 1), 'turnL').fell).toBe(0);
    expect(fillInterior({ vis: [0] } as unknown as EngineTables, flags, b, 0, 0, 0, 1).length).toBe(75);
  });
});

describe('Liberation window orientation (synthetic)', () => {
  const t = synthTables();
  // a single road cell ahead of (10,10) in each direction carries a marker type
  const marks = [[10, 9], [11, 10], [10, 11], [9, 10]] as const;
  it('the cell one step forward lands on window row 3, column 2 (index 17 + 25) for every facing', () => {
    for (let f = 0; f < 4; f++) {
      const z = synthZone([]);
      const [mx, my] = marks[f]!;
      z.planes[my * 64 + mx] = 0x13;
      const w = fillWindow(t, z, 10, 10, 1, f);
      expect(w[25 + 17]).toBe(0x13);
      // control: the wrong-orientation window (facing + 1) must not see it there
      const wrong = fillWindow(t, z, 10, 10, 1, (f + 1) & 3);
      expect(wrong[25 + 17]).not.toBe(0x13);
    }
  });
  it('out-of-map window cells keep the 0x06 default', () => {
    const w = fillWindow(t, synthZone([]), 0, 0, 1, 0);
    expect(w[25 + 0]).toBe(0x06);
  });
  it('visibility script: a solid cell blanks the listed cells, an open one skips them', () => {
    const w = new Uint8Array(75).fill(0x12);
    w[42] = 1; // solid
    applyVisibility(w, [42, 3, 0xfe, 37, 32, 0]); // if cell 42 is solid: hide 37, 32
    expect(w[37]).toBe(8); expect(w[32]).toBe(8);
    const o = new Uint8Array(75).fill(0x12);
    applyVisibility(o, [42, 3, 0xfe, 37, 32, 0]);
    expect(o[37]).toBe(0x12);
  });
  it('building-height layer logic (+0x283C8): roof layer -> 16, above -> 15, below -> the wall type', () => {
    const tz: EngineTables = { ...t, layer: { ...t.layer, z2: t.layer.z2.map((v, i) => (i === 1 ? 0x81 : v)), z3: t.layer.z3.map((v, i) => (i === 1 ? 0x81 : v)) } };
    // plane 1 high nibble 1 -> floors = 3
    expect(cellValue(tz, 0x01, 0x10, 0, 3)!.v).toBe(16);
    expect(cellValue(tz, 0x01, 0x10, 0, 2)!.v).toBe(1);
    expect(cellValue(tz, 0x01, 0x00, 0, 3)!.v).toBe(15); // floors = 2 < layer 3
    expect(cellValue(tz, 0x01, 0x00, 0, -2)).toBeNull();
  });
});

const DATA = resolve('data/liberation/cd32/data');
const hasData = existsSync(resolve(DATA, 'captiveII'));

describe.skipIf(!hasData)('Liberation real data', () => {
  const img = hasData ? splitCaptive(new Uint8Array(readFileSync(resolve(DATA, 'captiveII')))) : null!;
  const t = hasData ? readEngineTables(img.code) : null!;
  it('reads the composer tables out of captiveII', () => {
    expect(t.slots.length).toBeGreaterThan(150);
    expect(t.slots.filter((s) => s.obj).length).toBeGreaterThan(40);
    expect(t.flags[0x12]).toBe(0); // road
    expect(t.flags[1] & 6).not.toBe(0); // building
    expect(t.clip.slice(0, 8)).toEqual([0, 1, 3, 4, 6, 10, 11, -1]);
    expect(readCityWalls(img.code)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(readBackdrop(img).length).toBe(14400);
  });
  it('every Wall*.VGM bank 0 parses to 42 sprites and the four banks end at EOF', () => {
    const buf = new Uint8Array(readFileSync(resolve(DATA, 'Wall01.VGM')));
    const banks = parseVgm(buf);
    expect(banks.map((b) => b.length)).toEqual([42, 45, 24, 41]);
  });
  const gen = resolve('build/cache/liberation/gen');
  it.skipIf(!existsSync(gen))('TS composer == captiveII composer (musashi oracle) on sampled poses', async () => {
    const { runGen } = await import('../../liberation/cd32/verify-view.ts');
    const poses: Array<[number, number, number, number]> = [];
    for (let i = 0; i < 40; i++) poses.push([(i * 37) % 64, (i * 23 + 5) % 64, 1, i & 3]);
    const vout = resolve('build/cache/liberation/test-views.bin');
    const g = runGen(0, 8, poses.map((p) => p.join(',')).join(';'), vout);
    const ov = new Uint8Array(readFileSync(vout));
    const bank0 = parseVgm(new Uint8Array(readFileSync(resolve(DATA, `Wall${String(g.wall).padStart(2, '0')}.VGM`))))[0]!;
    const bd = readBackdrop(img);
    const rec = 75 + PLANE_BYTES * 6;
    let exact = 0, nullOk = 0;
    poses.forEach(([x, y, z, f], k) => {
      const w = fillWindow(t, g.zone, x, y, z, f);
      const v = composeView(t, bank0, w, 0, bd);
      const o = ov.subarray(k * rec + 75, (k + 1) * rec);
      if (v.every((b, i) => b === o[i])) exact++;
      // null control: a view composed for the opposite facing must differ somewhere
      const vw = composeView(t, bank0, fillWindow(t, g.zone, x, y, z, (f + 2) & 3), 0, bd);
      if (!vw.every((b, i) => b === o[i])) nullOk++;
    });
    expect(exact).toBe(poses.length);
    expect(nullOk).toBeGreaterThan(poses.length * 0.8);
    // the CityGen start cell has a way out
    const start = newParty(g.zone.start.x, g.zone.start.y, 1, g.zone.start.facing);
    expect((['fwd', 'back', 'left', 'right'] as const).some((op) => command(t, g.zone, start, op).r === 'ok')).toBe(true);
  });
  it.skipIf(!existsSync(gen))('TS movement == captiveII movement (musashi oracle), with a null control', async () => {
    const { compareZone, sampleCases, runOracle } = await import('../../liberation/cd32/verify-move.ts');
    const r = compareZone(t, 0, 8, 120);
    expect(r.bad).toEqual([]);
    expect(r.checked).toBeGreaterThan(1000);
    expect(r.results['layerChange'] ?? 0).toBeGreaterThan(0);
    expect(r.results['fell'] ?? 0).toBeGreaterThan(0);
    // null control: a rule that reads the wrong facing must disagree with the game
    const cases = sampleCases(t, runOracle(0, 8, [{ s: newParty(1, 1, 1, 0), ops: ['turnL'], holds: true }]).zone, 600, 99).filter((c) => c.ops.length === 1);
    const o = runOracle(0, 8, cases);
    const differ = cases.filter((c, i) => {
      const m = move(t, o.zone, { ...c.s, facing: (c.s.facing + 1) & 3 }, c.ops[0]!, c.holds);
      return m.s.x !== o.recs[i]!.x || m.s.y !== o.recs[i]!.y || m.s.z !== o.recs[i]!.z;
    }).length;
    expect(differ).toBeGreaterThan(cases.length / 10);
  });
  const assets = resolve('public/assets/liberation/cd32');
  it.skipIf(!existsSync(resolve(assets, 'walker/buildings-w0z8.json')))('walker: into a building from the street and back out', async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => new Response(readFileSync(url))) as typeof fetch;
    try {
      const json = (n: string) => JSON.parse(readFileSync(resolve(assets, 'walker', n), 'utf8'));
      const engine = json('engine.json'), meta = json('zones.json')[8];
      const tables = decodeEngine(engine).tables, zone = decodeZone(meta, json('zone-w0z8.json'));
      // an entrance with an open street square next to it
      const found = entrances(tables, zone).filter((e) => !e.under).flatMap((e) => [0, 1, 2, 3].map((f) => {
        const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][f]!;
        return { x: e.x - dx!, y: e.y - dy!, facing: f };
      })).find((p) => move(tables, zone, newParty(p.x, p.y, 1, p.facing), 'fwd').r === 'enter')!;
      const view = await loadLiberationView(assets, meta.id, { level: meta.id, x: found.x, y: found.y, facing: found.facing as 0 });
      const street = view.frame();
      view.command('fwd');
      expect(view.isInside).toBe(true);
      expect(view.frame()).not.toEqual(street);
      // search the inside for the way out, using the view itself
      const inner = view as unknown as { inside: { b: Interior }; party: PartyState };
      const b = inner.inside.b, start = { ...inner.party };
      const seen = new Map<string, { s: PartyState; path: Array<'fwd' | 'turnL' | 'turnR'> }>([['', { s: start, path: [] }]]);
      let out: Array<'fwd' | 'turnL' | 'turnR'> | null = null;
      for (const q of seen.values()) {
        for (const op of ['fwd', 'turnL', 'turnR'] as const) {
          const m = interiorMove(engine.indoorFlags, b, q.s, op);
          if (m.r === 'leave') { out = [...q.path, op]; break; }
          const k = `${m.s.x},${m.s.y},${m.s.z},${m.s.facing}`;
          if (!seen.has(k)) seen.set(k, { s: m.s, path: [...q.path, op] });
        }
        if (out) break;
      }
      expect(out).not.toBeNull();
      for (const op of out!) view.command(op);
      expect(view.isInside).toBe(false);
      expect([view.pose.x, view.pose.y, view.layer]).toEqual([found.x, found.y, 1]);
    } finally { globalThis.fetch = real; }
  });
  it.skipIf(!existsSync(gen))('TS interior view and movement == captiveII indoors (musashi oracle)', async () => {
    const { compareInteriors } = await import('../../liberation/cd32/verify-interior.ts');
    const r = compareInteriors(0, 8, 3, 40);
    expect(r.bad).toEqual([]);
    expect([r.winOk, r.viewOk]).toEqual([r.views, r.views]);
    expect(r.commands).toBeGreaterThan(500);
    expect(r.results['door'] ?? 0).toBeGreaterThan(0);
  });
});

describe('Liberation object layers (synthetic)', () => {
  it('cuts the drawn pixels of a view and puts them back', () => {
    const view = new Uint8Array(6 * PLANE_BYTES), drawn = new Uint8Array(192 * 100);
    for (const [x, y, c] of [[10, 5, 63], [13, 7, 0], [11, 6, 21]] as const) {
      drawn[y * 192 + x] = 1;
      for (let p = 0; p < 6; p++) if ((c >> p) & 1) view[p * PLANE_BYTES + y * 24 + (x >> 3)]! |= 0x80 >> (x & 7);
    }
    const l = layerFrom(view, drawn)!;
    expect([l.x, l.y, l.w, l.h]).toEqual([10, 5, 4, 3]);
    const back = new Uint8Array(6 * PLANE_BYTES);
    blitLayer(back, l);
    expect(back).toEqual(view);
    const all = new Uint8Array(6 * PLANE_BYTES).fill(0xff);
    blitLayer(all, l); // colour 0 is drawn, everything else is kept
    expect(all[7 * 24 + 1]).toBe(0xff & ~(0x80 >> 5));
    expect(layerFrom(view, new Uint8Array(192 * 100))).toBeNull();
  });
  it('keys a wall by the object list only for type 5; an object slot by its cell data', () => {
    const w = { p1: 1, p2: 2, raise: 0, thing: 0x102, set: 7, exit: 3 };
    expect(layerKey(3, 0x85, 1, w)).toBe('3,5,1,258,w7');
    expect(layerKey(3, 0x01, 1, w)).toBe('3,1,1');
    expect(layerKey(3, 0x20, 1, w)).toBe('3,32,1,1,2,0,258');
    expect(layerKey(3, 0x13, 1, w)).toBe('3,19,1,1,2,0,258,e3');
  });
  it('shares equal pictures in a layer file and remembers empty ones', () => {
    const f: LayerFile = { layers: [], keys: {} };
    const pic = { x: 1, y: 2, w: 2, h: 1, pix: Uint8Array.of(7, 255) };
    addLayers(f, ['a', 'b', 'c'], new Map([['a', pic], ['b', pic]]));
    expect([f.layers.length, f.keys]).toEqual([1, { a: 0, b: 0, c: -1 }]);
    const m = decodeLayers(f);
    expect(m.get('b')).toEqual(pic);
    expect(m.has('c')).toBe(false);
  });
});
