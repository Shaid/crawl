/**
 * MM1 on the MM2 engine, round R1 (docs/mm1-on-mm2/design.md 8): the built world against both titles' verified rules. Needs the user's files for both
 * titles (data/mm1/dosega, data/mm2/amiga/data); skips cleanly without them. Retail bytes are only read at run time; the assertions hold counts.
 *
 * - every screen loads through MM2's map loader CODE+0x1B2A (rules13 `mapLoader`, harness) on the built world;
 * - walk parity: for every indoor screen x 256 squares x 4 facings, MM2's passability CODE+0x9424 (rules10, harness) on the built bytes plus the world's
 *   solid-edge hook refuses exactly the steps MM1's `Step` (tools/mm1/world.ts, harness) refuses, forward and back;
 * - overland: with no movement skill the same parity; with skills only terrain faces open, never a solid edge; the report's step model equals MM2's rule;
 * - edges: every MM1 edge crossing lands where MM2's border test CODE+0x1D0A lands;
 * - doors: MM2's lock (code 2 + wall bit) exactly where MM1 can unlock / bash;
 * - null controls: MM1's step with its door layer ignored, a swapped neighbour, a wrong area range, no door fix, no back rule.
 */
import { describe, it, expect } from 'vitest';
import { haveBoth, builtWorld, mm1Data, mm2World } from '../node-files';
import { Mm2Engine, newGameState, type Mm2State } from '../../mm2/remake/engine';
import { passability, faceMasks, viewCells, stepForward, areaType, type MlIo } from '../../mm2/rules10';
import { g } from '../../mm2/rules-mem';
import { Step, type StepWrong } from '../../mm1/world';
import { Mm1Mem, image, loadScreen, setFacing, startUp, screenFor, TOWN_STARTS, X, Y } from '../../mm1/remake/image';
import { retailFiles as mm1Files } from '../../mm1/remake/node-files';
import { retailFiles as mm2Files } from '../../mm2/remake/node-files';
import { fileSetFromMap } from '../../remake/engine';
import { mm1Blocked, mm1Openable, isOverland, faceKey, MASK, SHIFT, AREA_RANGES, type M1m2World } from '../world';
import { hybridOpen, reachReport, SKILL_SETS, type Skill } from '../reach';
import { M1m2Engine, findPair } from '../shell-entry';
import { OVERLAND_LANES, OPEN_GATES, TRAVEL_BITS } from '../tables/overland';

const have = haveBoth();
const A = g;
const PX = -31217, PY = -31216, FACE = -31153, LETTERS = [0x4e, 0x45, 0x53, 0x57];
const DRAW = 0xf45, EDGE_STOPS: Record<number, { set: [number, number]; al: number; bl: number; bp: number }> = {
  0x4ff8: { set: [Y, 0], al: 0x08, bl: 0x09, bp: 0x0a }, 0x5022: { set: [X, 0], al: 0x0b, bl: 0x0c, bp: 0x0d },
  0x504c: { set: [Y, 0xf], al: 0x0e, bl: 0x0f, bp: 0x10 }, 0x5076: { set: [X, 0xf], al: 0x11, bl: 0x12, bp: 0x13 },
};

let W: M1m2World | null = null;
const world = () => (W ??= builtWorld());

/** MM1 side: the game image with its start-up state, one screen loaded (loadmaze: maze record + overlay) */
function mm1Mem(screen: number): Mm1Mem {
  const files = mm1Files(), d = mm1Data();
  const exe = files.read('MM.EXE')!;
  const m = Mm1Mem.fromImage(image(exe));
  startUp(m);
  loadScreen(m, { exe, maze: files.read('MAZEDATA.DTA')!, roster: files.read('ROSTER.DTA')!, slugs: d.slugs, ovr: n => files.read(n) }, screen);
  return m;
}
/** MM1's Step (harness port) for square `c` facing `f`: 'open' (moved or an edge loader), else 'blocked'; the edge destination when it crosses */
function mm1Step(m: Mm1Mem, c: number, f: number, back: boolean, wrong?: StepWrong): { open: boolean; edge?: [number, number, number] } {
  const sc = mm1Data().screens[m.r16(0x138) >> 9];
  m.w8(X, c & 15); m.w8(Y, c >> 4); setFacing(m, f);
  m.w8(0x3c3c, sc.page0[c]); m.w8(0x3c10, sc.page1[c]); m.w8(0x3c9f, 0);
  const r = new Step(m, wrong).run(back ? 0x4e81 : 0x4d7e);
  if (r.stop === DRAW) return { open: true };
  const e = EDGE_STOPS[r.stop];
  if (e) {
    m.w8(e.set[0], e.set[1]);
    const od = (o: number) => m.r8(m.r16(0x132) + o);
    return { open: true, edge: [screenFor(m.clone(), od(e.al), od(e.bl), od(e.bp)), m.r8(X), m.r8(Y)] };
  }
  return { open: false };
}

/** MM2 side: an engine state on the built world, standing on `screen` (the map loader ran), with a party of no movement skills unless given */
function mm2State(w: M1m2World, screen: number, skills: readonly Skill[] = []): Mm2State {
  const st = newGameState(w, 1, { screen, equipAll: false });
  setSkills(st, skills);
  return st;
}
function setSkills(st: Mm2State, skills: readonly Skill[]) {
  const m = st.mem;
  const n = (m.r16(A(-31066)) << 16) >> 16;
  const nib = (k: Skill | undefined) => (k === 'M' ? 11 : k === 'P' ? 13 : 0);
  const land = skills.filter(k => k !== 'W');
  for (let i = 0; i < n; i++) {
    const slot = (m.r16(A(-31082) + 2 * i) << 16) >> 16;
    const p = A(-10814) + 130 * slot;
    // members 0 and 1 carry the land skills (two of each, as MM2's check needs two), the rest none
    m.w8(p + 80, i < 2 ? (nib(land[0]) | (nib(land[1] ?? land[0]) << 4)) & 0xff : 0);
    if (i < 2 && land.length === 2) m.w8(p + 80, nib(land[0]) | (nib(land[1]) << 4));
    m.w8(p + 38, 0);
  }
  m.w8(A(-31143), skills.includes('W') ? 1 : 0);
}
/** MM2's passability (rules10, harness) at square c facing f on the loaded screen, plus the world's solid-edge hook: true = refused */
function mm2Refused(st: Mm2State, w: M1m2World, c: number, f: number, back: boolean): boolean {
  const m = st.mem, dir = back ? (f + 2) & 3 : f;
  m.w8(A(PX), c & 15); m.w8(A(PY), c >> 4); m.w8(A(FACE), LETTERS[dir]);
  faceMasks(m); viewCells(m);
  const rule = passability(m) !== 0xffff;
  return rule || w.ext.blocked!({ screen: st.screen, x: c & 15, y: c >> 4, dir, back });
}

describe.skipIf(!have)('MM1 on MM2, R1: the world', () => {
  it('every screen loads through the MM2 map loader with the built attrib, area type and position', () => {
    const w = world();
    const st = newGameState(w, 1, { screen: 0, equipAll: false });
    let loaded = 0;
    for (let s = 0; s < 60; s++) {
      Mm2Engine.step(st, [{ kind: 'warp', screen: s }]);
      const m = st.mem, e = w.attrib[s].entryCoord;
      expect(st.screen).toBe(s);
      expect([m.r8(A(PX)), m.r8(A(PY))]).toEqual([e & 15, e >> 4]);
      for (let k = 0; k < 64; k++) expect(m.r8(A(-22042) + k)).toBe(w.attribRaw[s * 64 + k]);
      const t = AREA_RANGES.find(([lo, hi]) => s >= lo && s <= hi)![2];
      expect(areaType(m, s)).toBe(t);
      expect(m.r8(A(-31202))).toBe(isOverland(s) ? 1 : 0);
      expect(w.ext.loads[w.ext.loads.length - 1]).toBe(s);
      loaded++;
    }
    expect(loaded).toBe(60);
    // screen numbers are MM1's: the five MM1 towns are MM2 town slots 0..4 with MM1's inn exits as the town starts (rules9 roster screen tables)
    for (const t of TOWN_STARTS) {
      const s = w.ext.info.screens.findIndex((_, i) => i < 5 && w.ext.info.screens[i].entry[0] === t.x && w.ext.info.screens[i].entry[1] === t.y);
      expect(s).toBeGreaterThanOrEqual(0);
      expect([w.img[A(-0x7670) - 0x160000 + s], w.img[A(-0x766b) - 0x160000 + s], w.img[A(-0x7666) - 0x160000 + s]]).toEqual([t.x, t.y, 'NESW'.charCodeAt(t.facing)]);
    }
    // the era byte is the present on every screen; screens 41..44 (MM2's own graphics-set table) are not overland here, so that table is never read
    for (let s = 0; s < 60; s++) expect(w.attribRaw[s * 64 + 0x0f]).toBe(mm2World().attribRaw[0x0f]);
    for (let s = 41; s <= 44; s++) expect(isOverland(s)).toBe(false);
    for (let s = 0; s < 60; s++) expect(w.attribRaw[s * 64 + 0x1a] & TRAVEL_BITS).toBe(TRAVEL_BITS);
  }, 120_000);   // the first build of the world translates every handler (R3: ~7 s)

  it('null control: a wrong area range makes some screen load with the wrong overland flag', () => {
    const w = builtWorld({ wrong: 'areaRange' });
    const st = newGameState(w, 1, { screen: 0, equipAll: false });
    let wrong = 0;
    for (let s = 0; s < 55; s++) { Mm2Engine.step(st, [{ kind: 'warp', screen: s }]); if (st.mem.r8(A(-31202)) !== (isOverland(s) ? 1 : 0)) wrong++; }
    expect(wrong).toBeGreaterThan(0);
  });

  it('walk parity, indoor screens: MM2 passability + hook refuses exactly where MM1 Step refuses (all squares x facings, forward and back)', () => {
    const w = world();
    let n = 0, diff = 0, nullDiff = 0;
    for (let s = 0; s < 55; s++) {
      if (isOverland(s)) continue;
      const m1 = mm1Mem(s), st = mm2State(w, s);
      for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) for (const back of [false, true]) {
        const a = !mm1Step(m1, c, f, back).open, b = mm2Refused(st, w, c, f, back);
        n++; if (a !== b) diff++;
        if (!back && !mm1Step(m1, c, f, back, 'stepIgnoreDoorLayer').open !== b) nullDiff++;
      }
    }
    expect(n).toBe(35 * 256 * 4 * 2);
    expect(diff).toBe(0);
    expect(nullDiff).toBeGreaterThan(0);   // null control: MM1's step with the door layer ignored disagrees
  });

  it('null control: without the back rule the step back differs from MM1 on faces with a wall code and no wall bit', () => {
    const w = builtWorld({ backRule: false });
    const m1 = mm1Mem(0), st = mm2State(w, 0);
    let diff = 0;
    for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) if (!mm1Step(m1, c, f, true).open !== mm2Refused(st, w, c, f, true)) diff++;
    expect(diff).toBe(w.mm1.screens[0].page0.reduce((t, _v, c) => t + [0, 1, 2, 3].filter(f => mm1Blocked(w.mm1.screens[0], c, f, true) && !mm1Blocked(w.mm1.screens[0], c, f)).length, 0));
    expect(diff).toBeGreaterThan(0);
  });

  it('overland, no movement skill: the hybrid refuses exactly where MM1 refuses (forward and back)', () => {
    const w = world();
    let n = 0, diff = 0;
    for (let s = 14; s <= 33; s++) {
      const m1 = mm1Mem(s), st = mm2State(w, s, []);
      for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) for (const back of [false, true]) {
        n++; if (!mm1Step(m1, c, f, back).open !== mm2Refused(st, w, c, f, back)) diff++;
      }
    }
    expect(n).toBe(20 * 256 * 8);
    expect(diff).toBe(0);
  });

  it('overland with skills: only terrain faces open, never a solid edge; the report model equals MM2 rule + hook for every skill set', () => {
    const w = world();
    let opened = 0, solidOpened = 0, modelDiff = 0;
    for (const sk of SKILL_SETS) {
      for (let s = 14; s <= 33; s++) {
        const st = mm2State(w, s, sk), sc = w.mm1.screens[s];
        for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) {
          const open = !mm2Refused(st, w, c, f, false);
          if (open !== hybridOpen(w, s, c, f, sk)) modelDiff++;
          if (!open || !mm1Blocked(sc, c, f)) continue;
          opened++;
          if (w.ext.solid.has(faceKey(s, c, f))) solidOpened++;
        }
      }
    }
    expect(modelDiff).toBe(0);
    expect(solidOpened).toBe(0);
    expect(opened).toBeGreaterThan(0);
    // with all three skills every terrain face opens (terrain = refused by MM1 and not solid)
    const all = w.ext.info.overland.terrain;
    let allOpen = 0;
    for (let s = 14; s <= 33; s++) {
      const st = mm2State(w, s, ['M', 'P', 'W']), sc = w.mm1.screens[s];
      for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) if (mm1Blocked(sc, c, f) && !mm2Refused(st, w, c, f, false)) allOpen++;
    }
    expect(allOpen).toBe(all);
  });

  it('edges: every MM1 edge crossing lands where MM2 border test lands (null control: a swapped neighbour)', () => {
    const run = (w: M1m2World) => {
      let n = 0, diff = 0;
      for (let s = 0; s < 55; s++) {
        const m1 = mm1Mem(s), st = mm2State(w, s), m = st.mem;
        for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) {
          const x = (c & 15) + [0, 1, 0, -1][f], y = (c >> 4) + [1, 0, -1, 0][f];
          if (x >= 0 && x < 16 && y >= 0 && y < 16) continue;
          const r1 = mm1Step(m1, c, f, false);
          if (!r1.open) continue;
          m.w8(A(PX), c & 15); m.w8(A(PY), c >> 4); m.w8(A(FACE), LETTERS[f]); faceMasks(m); viewCells(m);
          const io: MlIo = { calls: [], key: () => 0 };
          const r = stepForward(m, io);
          const go = io.calls.find(k => k[0] === 'goto')?.[1];
          n++;
          if (r !== 0xffff || !go || go[0] !== r1.edge![0] || go[1] !== r1.edge![1] || go[2] !== r1.edge![2]) diff++;
        }
      }
      return { n, diff };
    };
    const ok = run(world());
    expect(ok.n).toBeGreaterThan(400);
    expect(ok.diff).toBe(0);
    expect(run(builtWorld({ wrong: 'swapNeighbour' })).diff).toBeGreaterThan(0);
  });

  it('edges through the engine: a step off a screen edge changes screen as MM1 does (first open edge of each overland screen)', () => {
    const w = world();
    let checked = 0;
    for (let s = 14; s <= 33; s++) {
      const m1 = mm1Mem(s);
      for (let c = 0; c < 256 && checked < s - 13; c++) for (let f = 0; f < 4 && checked < s - 13; f++) {
        const x = (c & 15) + [0, 1, 0, -1][f], y = (c >> 4) + [1, 0, -1, 0][f];
        if (x >= 0 && x < 16 && y >= 0 && y < 16) continue;
        const r1 = mm1Step(m1, c, f, false);
        if (!r1.open || r1.edge![0] === s) continue;
        const st = newGameState(w, 1, { screen: s, x: c & 15, y: c >> 4, facing: f, equipAll: false });
        Mm2Engine.step(st, [{ kind: 'move', dir: 'forward' }]);
        expect([st.screen, st.mem.r8(A(PX)), st.mem.r8(A(PY))]).toEqual(r1.edge);
        checked++;
      }
    }
    expect(checked).toBe(20);
  });

  it('the solid-edge hook through the engine: a back-solid face refuses a step back that MM2 alone would take', () => {
    const w = world(), sc = w.mm1.screens[0];
    let c = -1, f = -1;
    for (let i = 0; i < 256 && c < 0; i++) for (let k = 0; k < 4; k++) if (w.ext.backSolid.has(faceKey(0, i, k))) { c = i; f = k; break; }
    expect(c).toBeGreaterThanOrEqual(0);
    expect(mm1Blocked(sc, c, f)).toBe(false);
    const facing = (f + 2) & 3;   // backing into direction f
    const st = newGameState(w, 1, { screen: 0, x: c & 15, y: c >> 4, facing, equipAll: false });
    const ev = Mm2Engine.step(st, [{ kind: 'move', dir: 'back' }]);
    expect(ev.some(e => e.what === 'blocked')).toBe(true);
    expect([st.mem.r8(A(PX)), st.mem.r8(A(PY))]).toEqual([c & 15, c >> 4]);
    // the same world without the hook object: MM2 takes the step
    const bare = { ...w, ext: undefined };
    const st2 = newGameState(bare, 1, { screen: 0, x: c & 15, y: c >> 4, facing, equipAll: false });
    Mm2Engine.step(st2, [{ kind: 'move', dir: 'back' }]);
    expect([st2.mem.r8(A(PX)), st2.mem.r8(A(PY))]).not.toEqual([c & 15, c >> 4]);
  });

  it('the solid-edge hook through the engine, forward: gate faces Walk on Water would cross stay shut with the hook, open without it', () => {
    const w = world();
    let moved = 0, movedHook = 0;
    for (const [s, c, f] of w.ext.info.overland.gates) for (const ww of [{ ...w, ext: undefined }, w]) {
      const st = newGameState(ww as M1m2World, 1, { screen: s, x: c & 15, y: c >> 4, facing: f, equipAll: false });
      st.mem.w8(A(-31143), 1);
      Mm2Engine.step(st, [{ kind: 'move', dir: 'forward' }]);
      if (!(st.screen === s && st.mem.r8(A(PX)) === (c & 15) && st.mem.r8(A(PY)) === c >> 4)) { if (ww === w) movedHook++; else moved++; }
    }
    expect(moved).toBeGreaterThan(0);
    expect(movedHook).toBe(0);
  });

  it('doors: MM2 lock (wall code 2 with the wall bit) exactly where MM1 can unlock / bash (null control: no door fix)', () => {
    const count = (w: M1m2World) => {
      let n = 0, diff = 0;
      for (let s = 0; s < 55; s++) {
        if (isOverland(s)) continue;
        const sc = w.mm1.screens[s];
        for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) {
          const v = w.map[s * 512 + c], col = w.map[s * 512 + 256 + c];
          const mm2Lock = ((v >> SHIFT[f]) & 3) === 2 && (col & MASK[f] & 0x55) !== 0;
          if (mm1Openable(sc, c, f)) n++;
          if (mm2Lock !== mm1Openable(sc, c, f)) diff++;
        }
      }
      return { n, diff };
    };
    const ok = count(world());
    expect(ok.n).toBeGreaterThan(100);
    expect(ok.diff).toBe(0);
    expect(count(builtWorld({ wrong: 'noDoorFix' })).diff).toBeGreaterThan(0);
  });

  it('special cells: bit 0x80 kept on standard-miss cells and (R2) on cells with a dispatcher entry; flag bits 0x20 / 0x08 / 0x02 copied', () => {
    const w = world();
    const ev = w.ext.events!;
    // R4: the invented guild / skill squares beside the inns are special cells MM1 does not have (translate/services.ts)
    const invented = new Set(ev.services.map(x => x.screen * 256 + x.cell));
    // every town has its guild; a screen whose record is full drops the last kinds (Dusk: no pathfinding teacher; MM1's translations come first)
    expect(new Set(ev.services.filter(x => x.kind === 'guild').map(x => x.screen))).toEqual(new Set([0, 1, 2, 3, 4]));
    expect(ev.services.length).toBeGreaterThanOrEqual(14);
    for (let s = 0; s < 55; s++) {
      const sc = w.mm1.screens[s], inf = w.ext.info.screens[s];
      let set = 0;
      for (let c = 0; c < 256; c++) {
        const col = w.map[s * 512 + 256 + c];
        if (invented.has(s * 256 + c)) { expect(col & 0x80).toBe(0x80); expect(sc.page1[c] & 0x80).toBe(0); continue; }
        if (inf.extraCells?.includes(c)) { expect(col & 0x80).toBe(0x80); expect(sc.page1[c] & 0x80).toBe(0); continue; }   // R5: extra wandering squares
        expect(col & 0x2a).toBe(sc.page1[c] & 0x2a);
        if (col & 0x80) { set++; expect(sc.page1[c] & 0x80).toBe(0x80); expect(sc.standardMiss || ev.cells.has(s * 256 + c)).toBe(true); }
        if (ev.cells.has(s * 256 + c) && sc.page1[c] & 0x80) expect(col & 0x80).toBe(0x80);
      }
      expect(set).toBe(inf.specialKept);
    }
    // R1's event file (events: 'empty'): 71 empty records the interpreter parses (a no-triplet cell is MM2's random fight, then the bit clears)
    expect(builtWorld({ events: 'empty' }).evf.length).toBe(71 * 6 + 71 * 7);
  });

  it('reachability report: no skill = MM1; with the gates solid no skill set reaches a land region MM1 cannot walk to', () => {
    const r = reachReport(world(), builtWorld({ gates: 'terrain' }));
    const mm1 = r.rows.find(x => x.mode === 'mm1')!, pass = r.rows.find(x => x.mode === 'mm1-pass-flag')!;
    const none = r.rows.find(x => x.mode === 'hybrid' && x.skills === '-')!;
    expect(none.squares).toBe(mm1.squares);
    const allowed = new Set(pass.newLand.map(n => n.region));
    for (const x of r.rows.filter(y => y.mode === 'hybrid')) for (const nl of x.newLand) expect(allowed.has(nl.region)).toBe(true);
    // with the gates open, the gated regions become reachable (the report's point): every gated region shows up in some gates-open row
    const open = new Set(r.rows.filter(x => x.mode === 'hybrid-gates-open').flatMap(x => x.newLand.map(n => n.region)));
    for (const gg of r.gates) expect(open.has(gg.to)).toBe(true);
    expect(OPEN_GATES.length).toBe(0);
  });

  it('the dev shell entry detects both file sets under one root and loads the built world', () => {
    const f1 = mm1Files(), f2 = mm2Files();
    const files = new Map<string, Uint8Array>();
    for (const n of ['MM.EXE', 'MAZEDATA.DTA', 'ROSTER.DTA', ...mm1Data().slugs.map(s => s.toUpperCase() + '.OVR')]) files.set('mm1/dosega/' + n, f1.read(n)!);
    for (const n of ['mm2', 'map.dat', 'attrib.dat', 'monsters.dat', 'items.dat', 'spells.dat', 'roster.dat']) files.set('mm2/amiga/data/' + n, f2.read(n)!);
    const fs = fileSetFromMap(files);
    expect(findPair(fs)).toEqual({ mm1: 'mm1/dosega/', mm2: 'mm2/amiga/data/' });
    const det = M1m2Engine.detect(fs)!;
    expect(det.engine).toBe('mm1-on-mm2');
    const w = M1m2Engine.load(fs, det.variant) as M1m2World;
    expect(w.map.length).toBe(60 * 512);
    expect(M1m2Engine.detect(fileSetFromMap(new Map([...files].filter(([k]) => !k.startsWith('mm1/')))))).toBeNull();
  }, 120_000);
});

describe('MM1 on MM2 tables (no data needed)', () => {
  it('hold integers only', () => {
    for (const v of OVERLAND_LANES) expect(Number.isInteger(v)).toBe(true);
    expect(Number.isInteger(TRAVEL_BITS)).toBe(true);
    for (const r of AREA_RANGES) for (const v of r) expect(Number.isInteger(v)).toBe(true);
  });
});
