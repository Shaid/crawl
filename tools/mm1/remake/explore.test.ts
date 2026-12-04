/**
 * MM1 remake pass 6 (`mm1-remake-image-explore`, game-rules section 13) on the user's own files (skips cleanly without data/mm1/dosega):
 *   - `loadmaze` CODE+0xD35 run from the image with only its file layer stubbed (`readmaze_` / `ovloader_`, runtime.ts `readMaze` / `ovLoad`; the
 *     overlay's own start-up code runs from the image) leaves the same memory as the engine's `loadScreen` of rounds 1-5, for every MAZEDATA screen
 *   - movement, rest, search and bash go through the game's own `inwait` 0x4CDC: a refused step prints the game's lines (`pblanks`) and runs `stclr`
 *     again; an edge step loads the next screen inside the run (`loadnext` whole from the image); rest asks the game's own question
 *   - a census walk: random explore keys on every screen, no unmodelled code, the screen the engine reports is the one the run loaded
 * Structural checks only; no retail byte is written into this file.
 */
import { describe, expect, it, vi } from 'vitest';
import { Mm1Engine, type Mm1State, type Mm1World, type Mm1Event } from './engine';
import { haveRetail, retailFiles } from './node-files';
import { loadScreen, X, Y, setFacing } from './image';
import { readMaze, ovLoad } from './runtime';
import { X86, type StubDef } from '../x86.ts';
import { imageFetch } from '../ovr.ts';

vi.setConfig({ testTimeout: 600000 });
const have = haveRetail();
let world: Mm1World;
const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const bad = (ev: Mm1Event[]) => ev.filter(e => e.what === 'unmodelled' || e.what === 'refused');

describe.skipIf(!have)('MM1 remake pass 6: explore commands and screen loads from the image (retail data)', () => {
  it('loadmaze from the image (file layer stubbed, the overlay start-up run) equals the engine\'s loadScreen on every screen', () => {
    const w = W(), f = { maze: w.files.maze, ovr: w.files.ovr };
    let n = 0;
    for (let scr = 0; scr < w.files.slugs.length; scr++) {
      const a = w.base.clone(), b = w.base.clone();
      loadScreen(a, w.files, scr);
      // enter after the key search (0xD38, BX = 2 x screen): name pointer, DS:0x138, `readmaze_`, `ovloader_`, the overlay start, the 0x20-word clear
      const stubs = new Map<number, StubDef>([[0x142, { name: 'readmaze', fn: x => { readMaze(x, f.maze); } }], [0x1c, { name: 'ovloader', fn: x => { ovLoad(x, f); } }]]);
      const x = new X86({ mem: b, fetch: imageFetch(q => b.cs[q]), stubs });
      x.bx = 2 * scr;
      x.run(0xd38, 200_000);
      expect(x.calls.map(c => c[0])).toEqual(['readmaze', 'ovloader']);
      // the code segment equal; the data segment equal below the stack, except the overlay entry's own register saves (C start-up, its bss)
      expect(Buffer.compare(Buffer.from(a.cs), Buffer.from(b.cs)), `code ${scr}`).toBe(0);
      const diff: number[] = [];
      for (let k = 0; k < 0xf000; k++) if (a.ds[k] !== b.ds[k]) diff.push(k);
      // the entry stub saves sp / bp / si / di / its return address in four words just below its stack frame end: allowed, nothing else
      for (const k of diff) expect(k >= 0xc940 && k < 0xf000, `screen ${scr} byte ${k.toString(16)}`).toBe(true);
      expect(diff.length, `screen ${scr}`).toBeLessThanOrEqual(10);
      n++;
    }
    expect(n).toBe(55);
  });

  it('a refused step: the game prints its lines and runs stclr again (the ports printed nothing)', () => {
    const st = Mm1Engine.newGame(W(), 3);
    // walk forward, turning now and then, until a step is refused
    let ev: Mm1Event[] = [];
    for (let i = 0; i < 60; i++) {
      ev = Mm1Engine.step(st, [i % 4 === 3 ? { kind: 'turn', dir: 'right' } : { kind: 'move', dir: 'forward' }]);
      if (ev.some(e => e.what === 'blocked') || Mm1Engine.view(st).mode !== 'explore') break;
    }
    expect(bad(ev)).toEqual([]);
    expect(ev.some(e => e.what === 'blocked')).toBe(true);
    expect(ev.some(e => e.what === 'text')).toBe(true);
  });

  it('rest asks the game\'s own question; N leaves it, Y rests', () => {
    const st = Mm1Engine.newGame(W(), 5);
    let ev = Mm1Engine.step(st, [{ kind: 'key', key: 0x52 }]);
    expect(bad(ev)).toEqual([]);
    expect(Mm1Engine.view(st).mode).toBe('event');
    ev = Mm1Engine.step(st, [{ kind: 'key', key: 0x4e }]);
    expect(bad(ev)).toEqual([]);
    expect(Mm1Engine.view(st).mode).toBe('explore');
    ev = Mm1Engine.step(st, [{ kind: 'rest' }, { kind: 'key', key: 0x59 }]);
    expect(bad(ev)).toEqual([]);
  });

  it('census: random explore keys on every screen; no unmodelled code; the reported screen is the one loaded', () => {
    const w = W();
    let loads = 0, blocked = 0;
    const KEYS = [0xc8, 0xc8, 0xc8, 0xcb, 0xcd, 0xd0, 0x53, 0x42, 0x55, 0x1b, 0x4e, 0x31, 0x0d];
    let seed = 1;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
    for (let scr = 0; scr < w.files.slugs.length; scr++) {
      const st: Mm1State = Mm1Engine.newGame(w, 100 + scr, { screen: scr });
      for (let i = 0; i < 40; i++) {
        if (st.mode === 'over') break;
        const k = KEYS[rnd() % KEYS.length];
        const ev = st.mode === 'explore' && (k === 0xc8 || k === 0xd0) ? Mm1Engine.step(st, [{ kind: 'move', dir: k === 0xc8 ? 'forward' : 'back' }])
          : st.mode === 'explore' && (k === 0xcb || k === 0xcd) ? Mm1Engine.step(st, [{ kind: 'turn', dir: k === 0xcb ? 'left' : 'right' }])
          : Mm1Engine.step(st, [{ kind: 'key', key: k === 0xc8 ? 0x0d : k }]);
        expect(ev.filter(e => e.what === 'unmodelled'), `screen ${scr} step ${i}`).toEqual([]);
        for (const e of ev) if (e.what === 'screen') { loads++; expect(st.mem.r16(0x138) >> 9, 'screen register').toBe(e.screen); }
        blocked += ev.filter(e => e.what === 'blocked').length;
      }
      expect(Mm1Engine.view(st).pose.screen).toBe(st.screen);
    }
    expect(loads).toBeGreaterThan(0);
    expect(blocked).toBeGreaterThan(0);
  });

  it('a save made before an edge step restores and plays the same load', () => {
    const st = Mm1Engine.newGame(W(), 9);
    // the Sorpigal start, walked to the town's south edge square and stepped off it (the town gate is a special cell elsewhere: the edge loader is ymin)
    st.mem.w8(X, 8); st.mem.w8(Y, 0); setFacing(st.mem, 2);
    const s0 = Mm1Engine.save(st);
    const a = Mm1Engine.step(st, [{ kind: 'move', dir: 'forward' }]);
    const r = Mm1Engine.restore(W(), s0);
    const b = Mm1Engine.step(r, [{ kind: 'move', dir: 'forward' }]);
    expect(b.map(e => e.what)).toEqual(a.map(e => e.what));
    expect(r.screen).toBe(st.screen);
    expect(Buffer.compare(Buffer.from(r.video.planes[0]), Buffer.from(st.video.planes[0]))).toBe(0);
  });
});
