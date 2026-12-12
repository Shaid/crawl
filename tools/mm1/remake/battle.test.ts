/**
 * MM1 engine round 4 (docs/mm1/remake-plan.md, `mm1-remake-battle-screen`): the encounter, the greeting and the battle run from the image with video,
 * so the game's own display routines draw them (monster picture from MONPIX.DTA, monster list, option lines, round texts). Retail data only at run
 * time; skips cleanly without it. Checks are structural (which regions the game drew, which modes the keys lead to) and a census of whole battles under
 * random keys (no unmodelled opcode, every battle ends); no pixel or text of the retail game is in this file.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Mm1Engine, type Mm1State, type Mm1World, type Mm1Event } from './engine';
import { haveRetail, retailFiles } from './node-files';
import { PLANE } from './video';
import { loadScreen, MAZE1 } from './image';

// a macrotask before each test: the worker answers vitest's RPC between long synchronous tests (else `Timeout calling "onTaskUpdate"` once a
// file's consecutive synchronous tests pass 60 s; port-parity.test reproduced it alone)
beforeEach(() => new Promise<void>(r => setImmediate(r)));

vi.setConfig({ testTimeout: 600000 });
const have = haveRetail();
let world: Mm1World;
const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const key = (st: Mm1State, k: number | string): Mm1Event[] => Mm1Engine.step(st, [{ kind: 'key', key: typeof k === 'string' ? k.charCodeAt(0) : k }]);
const bad = (ev: Mm1Event[]) => ev.filter(e => e.what === 'unmodelled');
function lit(st: Mm1State, x0: number, y0: number, x1: number, y1: number): number {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let xb = x0 >> 3; xb < x1 >> 3; xb++) { const o = y * 40 + xb; if (o < PLANE) for (let p = 0; p < 4; p++) if (st.video.planes[p][o]) { n++; break; } }
  return n;
}
const snapView = (st: Mm1State) => Buffer.concat(st.video.planes.map(p => Buffer.from(p.subarray(0, 40 * 128))));

describe.skipIf(!have)('MM1 engine round 4: the encounter and the battle drawn by the game (retail data)', () => {
  it('an encounter draws the monster picture and the monster list; A starts the battle, whose screen the game draws', () => {
    const st = Mm1Engine.newGame(W(), 11, {});
    const before = snapView(st);
    expect(bad(Mm1Engine.step(st, [{ kind: 'encounter' }]))).toEqual([]);
    expect(Mm1Engine.view(st).mode).toBe('greeting');
    expect(snapView(st).equals(before)).toBe(false);                 // `monstpix` drew into the view window
    expect(lit(st, 240, 0, 320, 40)).toBeGreaterThan(50);            // the monster list in the right-hand column
    const ev = key(st, 'A');
    expect(bad(ev)).toEqual([]);
    expect(ev.some(e => e.what === 'encounter')).toBe(true);
    expect(Mm1Engine.view(st).mode).toBe('battle');
    expect(Mm1Engine.view(st).site).toBe('command');
    expect(Mm1Engine.view(st).monsters.length).toBeGreaterThan(0);
    expect(lit(st, 0, 0, 240, 128)).toBeGreaterThan(200);            // the battle's text screen (round, ranks, options)
    expect(lit(st, 0, 136, 320, 200)).toBeGreaterThan(100);          // party lines and the option line
  });

  // a census of whole battles under random keys, 12 x 2 encounters (one test per 2: a long synchronous test starves the runner's worker channel)
  const tally = { keys: 0, won: 0, ran: 0, dead: 0 };
  for (let part = 0; part < 12; part++) it(`census of whole battles under random keys, encounters ${2 * part + 1}..${2 * part + 2}: no unmodelled code, every battle ends, in-battle screens run too`, async () => {
    const pool = [..."AAAAAFFSSBBRDECCUQP123456", '\r', '\x1b', ' '].map(c => c.charCodeAt(0));
    for (let seed = 2 * part + 1; seed <= 2 * part + 2; seed++) {
      const st = Mm1Engine.newGame(W(), seed * 7919, {});
      let rs = seed;
      const rnd = (n: number) => { rs = (Math.imul(rs, 1103515245) + 12345) & 0x7fffffff; return (rs >>> 8) % n; };
      expect(bad(Mm1Engine.step(st, [{ kind: 'encounter' }]))).toEqual([]);
      for (let i = 0; i < 1200 && ['greeting', 'battle'].includes(Mm1Engine.view(st).mode); i++) {
        const v = Mm1Engine.view(st);
        // mostly the game's own commands; after 120 keys only A / B / ESC / 1 so that every battle ends (pass 6: the RNG is reseeded from `wait_`'s poll count at every key, game-rules 13.2, so a battle can take a few hundred keys)
        const k = i > 120 ? [0x41, 0x42, 0x1b, 0x31][rnd(4)] : v.mode === 'greeting' ? [0x41, 0x41, 0x52, 0x42, 0x53, 0x59, 0x4e][rnd(7)] : pool[rnd(pool.length)];
        const ev = key(st, k); tally.keys++;
        if (tally.keys % 20 === 0) await new Promise<void>(r => setImmediate(r));   // let the test runner's worker channel breathe
        expect(bad(ev), `seed ${seed} key ${k}`).toEqual([]);
        for (const e of ev) if (e.what === 'battle') { if (e.result === 'won') tally.won++; else if (e.result === 'ran') tally.ran++; else tally.dead++; }
      }
      // leave whatever followed (a screen, the death screen and the main menu: Esc / Enter); then the engine is exploring, in an event, or the game is over
      for (let i = 0; i < 4 && Mm1Engine.view(st).mode === 'event'; i++) key(st, 0x1b);
      expect(['explore', 'over', 'event']).toContain(Mm1Engine.view(st).mode);
    }
    if (part === 11) { expect(tally.won + tally.ran + tally.dead).toBeGreaterThan(0); console.log(`battle census: 24 encounters, ${tally.keys} keys, won ${tally.won} ran ${tally.ran} dead ${tally.dead}`); }
  });

  it('a save made mid-battle restores and plays on identically, picture included', () => {
    const st = Mm1Engine.newGame(W(), 5, {});
    Mm1Engine.step(st, [{ kind: 'encounter' }, { kind: 'key', key: 0x41 }]);
    const st2 = Mm1Engine.restore(W(), Mm1Engine.save(st));
    expect(Mm1Engine.view(st2)).toEqual(Mm1Engine.view(st));
    const cmds = [{ kind: 'key' as const, key: 0x41 }, { kind: 'key' as const, key: 0x42 }];
    expect(JSON.stringify(Mm1Engine.step(st2, cmds))).toBe(JSON.stringify(Mm1Engine.step(st, cmds)));
    for (let p = 0; p < 4; p++) expect(Buffer.from(st2.video.planes[p]).equals(Buffer.from(st.video.planes[p]))).toBe(true);
  });

  it('movement is refused inside a battle; the battle ends in the explore mode with the view drawn again', () => {
    const st = Mm1Engine.newGame(W(), 11, {});
    Mm1Engine.step(st, [{ kind: 'encounter' }]);
    key(st, 'A');
    expect(Mm1Engine.step(st, [{ kind: 'move', dir: 'forward' }]).some(e => e.what === 'refused')).toBe(true);
    let won = false;
    for (let i = 0; i < 300 && Mm1Engine.view(st).mode === 'battle'; i++) won = key(st, st.mem.r8(0x38b7) !== 0x20 ? 'A' : 'B').some(e => e.what === 'battle' && e.result === 'won') || won;
    if (won) {
      // round 5: the battle won's timed pause is no longer held until a key: it is a frame of the shell's delay playback (the experience message,
      // 0x700 units), and the run goes on to `draw`
      expect(Mm1Engine.view(st).kind).not.toBe('pause');
      const f = st.frames!.find(q => q.units === 0x700);
      expect(f).toBeTruthy();
      let n = 0; for (let o = 0; o < 40 * 128; o++) if (f!.planes[o] | f!.planes[8000 + o] | f!.planes[16000 + o] | f!.planes[24000 + o]) n++;
      expect(n).toBeGreaterThan(100);
    }
    expect(['explore', 'over', 'event']).toContain(Mm1Engine.view(st).mode);
    if (Mm1Engine.view(st).mode === 'explore') expect(lit(st, 240, 0, 320, 128)).toBeGreaterThan(100);   // the command list is back
  });

  it('DEMON\'s table-less handler runs from the image on its special squares (junk keys only: no word is typed, recorded or checked here)', () => {
    const w = W();
    const scr = w.files.slugs.findIndex(x => x.toUpperCase() === 'DEMON');
    expect(scr).toBeGreaterThanOrEqual(0);
    const probe = Mm1Engine.newGame(w, 3, {});
    loadScreen(probe.mem, w.files, scr);
    const cells = [...Array(256).keys()].filter(c => probe.mem.r8(MAZE1 + c) & 0x80);
    expect(cells.length).toBeGreaterThan(0);
    let ran = 0;
    for (const c of cells.slice(0, 6)) for (let f = 0; f < 4; f++) {
      const st = Mm1Engine.newGame(w, 3, {});
      loadScreen(st.mem, w.files, scr); st.screen = scr;
      const ev = Mm1Engine.step(st, [{ kind: 'goto', x: c & 15, y: c >> 4, facing: f }]);
      expect(bad(ev), `cell ${c} facing ${f}`).toEqual([]);
      expect(ev.some(e => e.what === 'refused')).toBe(false);
      // 20 keys that are not letters (digits and space): whatever the gate does with them, the run stays inside the modelled code
      for (let i = 0; i < 20 && Mm1Engine.view(st).mode === 'event'; i++) expect(bad(key(st, i % 2 ? 0x20 : 0x30 + (i % 10)))).toEqual([]);
      ran++;
    }
    expect(ran).toBeGreaterThan(0);
  });
});
