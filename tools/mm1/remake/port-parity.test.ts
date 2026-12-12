/**
 * `rt-port-mm1-setup` / `rt-port-mm1-ega-draw` (docs/remake-runtime-interpreter-inventory.md P1 / P2), engine level: the engine with the screen-layer ports
 * (tools/mm1/screen.ts: `loadtype`, the `loadnext` message, `resfrinn`, `draw` up to `stclr`) against the same engine running those routines from the image
 * (`mm1Oracle.image`, test only), command by command: events, the whole DS / CS, the video (planes, back buffer, shape buffers, map mask), the frames, the
 * sound stream and the sound clock, the mode and the view. Scenarios: a new game in each town, the main menu start, seeded walks with screen loads
 * (edge exits, `loadnext`), handlers answered by keys, a save in mid-walk restored (and old saves made by the image path load and play on the port path);
 * since P2's rest and the P3 battle screen (the X1 runs with `RtOpts.ports`): battles from debug encounters won, fled and lost (the death screen, the main
 * menu), a save mid-battle restored on both paths.
 * Needs the user's files (data/mm1/dosega); skips without them.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { isOverlayWait } from './ovr-rt';
import { Mm1Engine, mm1Oracle, stepPort, type Mm1Cmd, type Mm1State, type Mm1World, type Mm1Event } from './engine';
import { haveRetail, retailFiles } from './node-files';

vi.setConfig({ testTimeout: 900000 });
const have = haveRetail();
let world: Mm1World;
const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
import { isMenuWait } from './menu';
import { SVC_WAITS } from './services';
import { CAST_WAITS } from './cast';
import { CHEST_WAITS } from './chest';
/** P4 ninth to eleventh pieces: waits the port path holds as `ml` state where the image path holds a CPU (compared in the same canonical form) */
const PORTED_WAITS = new Set<number>([...Object.values(SVC_WAITS), ...Object.values(CAST_WAITS), ...Object.values(CHEST_WAITS)]);
// P5: a special cell's run (kind 'cell') is generated TypeScript up to its waits (overlay and main-loop waits alike): compared as a ported wait

// a macrotask before each test: the worker answers vitest's RPC between long synchronous tests (else `Timeout calling "onTaskUpdate"` once a
// file's consecutive synchronous tests pass 60 s; port-parity.test reproduced it alone)
beforeEach(() => new Promise<void>(r => setImmediate(r)));
const sha1 = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');

/** DS without the display scratch the screen ports do not keep (DS:3BB8..3BBA, the battle delay's register scratch) and the wait's poll counter (DS:3C06) */
function dsMasked(st: Mm1State): Uint8Array { const d = st.mem.ds.slice(0, 0xf000); d.fill(0, 0x3bb8, 0x3bbb); d[0x3c06] = 0; return d; }

/** battle scenarios: an event run that follows a battle (death screen, menu, inn) begins at a different stack depth on the driver's side; its memory is compared, not its CPU registers */
let afterBattle = false;
/** P4: a wait the ports hold (`event.ml`: registers) and the same wait inside the image's run (`event.cpu`) compare by kind, address, keys and registers */
function evCanon(e: NonNullable<Mm1State['event']>): string {
  const c = e.cpu as { r: number[] } | undefined, regs = e.ml ? [e.ml.ax, e.ml.bx, e.ml.cx, e.ml.dx, e.ml.bp, e.ml.si, e.ml.di] : c ? [c.r[0], c.r[1], c.r[2], c.r[3], c.r[5], c.r[6], c.r[7]] : undefined;
  return JSON.stringify({ kind: e.kind, waitAt: e.waitAt, keys: e.keys, polls: e.polls, shown: e.shown, set: e.set, snd: e.snd, dead: e.dead, roster0: sha1(e.roster0), regs: afterBattle ? undefined : regs });
}
function digest(st: Mm1State): Record<string, unknown> {
  const v = st.video;
  return {
    mode: st.mode, screen: st.screen, ds: sha1(dsMasked(st)), cs: sha1(st.mem.cs), planes: v.planes.map(p => sha1(p)), back: sha1(v.back),
    shp: v.shp.map(b => sha1(b)), mask: v.mapMask, snd: st.snd, sound: st.sound ? sha1(JSON.stringify(st.sound)) : undefined,
    frames: (st.frames ?? []).map(f => [f.units, f.via, sha1(f.planes)]), view: JSON.stringify(Mm1Engine.view(st)), event: st.event && st.mode !== 'battle' && st.mode !== 'greeting' ? (st.event.ml || (st.event.cpu && (isMenuWait(st.event.waitAt ?? 0) || PORTED_WAITS.has(st.event.waitAt ?? 0) || isOverlayWait(st.event.waitAt ?? 0) || st.event.kind === 'cell'))) ? evCanon(st.event) : JSON.stringify({ ...st.event, cpu: afterBattle ? undefined : st.event.cpu, ...(afterBattle ? { kn: undefined, phase: undefined, marksShown: undefined, paused: undefined, dead: undefined } : {}), pre: undefined, preTexts: undefined, preMarks: undefined, entry: undefined, regs: undefined, snap: undefined, vsnap: undefined, enter: undefined, roster0: sha1(st.event.roster0) }) : undefined,
  };
}
function withImage<T>(f: () => T): T { mm1Oracle.image = true; try { return f(); } finally { mm1Oracle.image = false; } }

/** a seeded command: explore = move / turn mostly forward; an event = Esc, Enter, N, Y or a digit */
function cmdFor(st: Mm1State, r: () => number): Mm1Cmd {
  if (st.mode === 'explore') {
    const x = r();
    return x < 0.55 ? { kind: 'move', dir: 'forward', polls: 1000 } : x < 0.7 ? { kind: 'turn', dir: 'left', polls: 1000 } : x < 0.85 ? { kind: 'turn', dir: 'right', polls: 1000 } : { kind: 'move', dir: 'back', polls: 1000 };
  }
  const keys = [0x1b, 0x1b, 0x0d, 0x4e, 0x59, 0x31, 0x41];
  return { kind: 'key', key: keys[Math.floor(r() * keys.length)], polls: 1000 };
}
function lcg(seed: number) { let s = seed >>> 0 || 1; return () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 0x100000000); }

const stripPre = (ev: Mm1Event[]) => JSON.stringify(ev);

describe.skipIf(!have)('engine: the screen-layer ports equal the image path command by command', () => {
  it('a new game in each town and from the main menu', () => {
    for (const opts of [{ town: 1 }, { town: 2 }, { town: 3 }, { town: 4 }, { town: 5 }, { menu: true }, { screen: 20 }]) {
      const a = Mm1Engine.newGame(W(), 7, opts);
      const b = withImage(() => Mm1Engine.newGame(W(), 7, opts));
      expect(digest(a), JSON.stringify(opts)).toEqual(digest(b));
    }
  });

  let loads = 0, arrivals = 0, specials = 0;
  for (const [seed, town] of [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 1], [7, 3]] as const) {
    it(`a seeded walk from town ${town} (seed ${seed}): 150 commands, screen loads included`, () => {
      const a = Mm1Engine.newGame(W(), seed, { town });
      const b = withImage(() => Mm1Engine.newGame(W(), seed, { town }));
      const r = lcg(seed * 7919);
      for (let i = 0; i < 150 && a.mode !== 'over'; i++) {
        const c = cmdFor(a, r);
        const ea = Mm1Engine.step(a, [c]);
        const eb = withImage(() => Mm1Engine.step(b, [c]));
        expect(stripPre(ea), `events at ${i} ${JSON.stringify(c)}`).toBe(stripPre(eb));
        expect(digest(a), `state at ${i}`).toEqual(digest(b));
        loads += ea.filter(e => e.what === 'screen').length;
        arrivals += ea.filter(e => e.what === 'moved').length;
        specials += ea.filter(e => e.what === 'special').length;
        if (i === 75) {
          // a save in mid-walk: restored on the port path it plays on as the image path does (the same save on both)
          const sa = Mm1Engine.save(b);
          const a2 = Mm1Engine.restore(W(), sa), b2 = Mm1Engine.restore(W(), sa);
          const c2 = cmdFor(a2, lcg(seed));
          expect(stripPre(Mm1Engine.step(a2, [c2]))).toBe(stripPre(withImage(() => Mm1Engine.step(b2, [c2]))));
          expect(digest(a2)).toEqual(digest(b2));
        }
      }
    });
  }
  it('the engine\'s own `loadnext` (rounds 1-5 movement, still used by old saves): the message, loadmaze, loadtype, resfrinn, draw; edge exits', async () => {
    let n = 0;
    for (const town of [13, 17, 21, 25, 29, 33, 37]) {      // outdoor screens (MAZEDATA order), started at their arrivals
      // border squares facing out, until an edge exit loads the next screen
      let found = 0;
      for (let k = 0; k < 64 && found < 1; k++) {
        const side = k & 3, t = k >> 2, x = side === 1 ? 15 : side === 3 ? 0 : t, y = side === 0 ? 15 : side === 2 ? 0 : t;
        const a = Mm1Engine.newGame(W(), town, { screen: town });
        const b = withImage(() => Mm1Engine.newGame(W(), town, { screen: town }));
        const g: Mm1Cmd = { kind: 'goto', x, y, facing: side };
        Mm1Engine.step(a, [g]); withImage(() => Mm1Engine.step(b, [g]));
        if (a.mode !== 'explore') continue;
        const ea: Mm1Event[] = [], eb: Mm1Event[] = [];
        a.chain = 0; b.chain = 0;     // as `step` does for each command
        stepPort(a, ea, 'forward'); withImage(() => stepPort(b, eb, 'forward'));
        expect(stripPre(ea), `town ${town} (${x},${y}) ${side}`).toBe(stripPre(eb));
        expect(digest(a), `town ${town} (${x},${y}) ${side}`).toEqual(digest(b));
        const c = ea.filter(e => e.what === 'screen').length; found += c; n += c; loads += c;
        await new Promise<void>(r => setImmediate(r));
      }
    }
    expect(n).toBeGreaterThanOrEqual(3);
  });
  it('the walks reached screen loads, arrivals and special cells', () => {
    expect(loads).toBeGreaterThanOrEqual(4);
    expect(arrivals).toBeGreaterThan(250)   // 278 observed (7 walks x 150 commands);
    expect(specials).toBeGreaterThan(5);
  });
  // P3 (`rt-port-mm1-battle`): encounters and battles with the battle screen's ports inside the runs; fights won, fled and lost, a save mid-battle
  let battles = 0, overs = 0;
  const results: Record<string, number> = {};
  for (const [seed, town, keys] of [[11, 1, [0x31, 0x41, 0x41, 0x41]], [12, 2, [0x31, 0x52]], [13, 3, [0x32, 0x41, 0x0d]], [14, 4, [0x31, 0x41, 0x46, 0x41]], [15, 5, [0x31, 0x41]], [16, 1, [0x33, 0x41, 0x1b, 0x0d]]] as const) {
    it(`battles from town ${town} (seed ${seed}): debug encounters played by keys, 200 commands`, () => {
      afterBattle = true;
      const a = Mm1Engine.newGame(W(), seed, { town });
      const b = withImage(() => Mm1Engine.newGame(W(), seed, { town }));
      const r = lcg(seed * 104729);
      let k = 0;
      for (let i = 0; i < 200 && a.mode !== 'over'; i++) {
        // battle.test's driver (A while the option line offers it, else B), the walk's own keys now and then (R = run among them)
        const vm = Mm1Engine.view(a).mode;
        const key = vm === 'battle' && r() < 0.8 ? (a.mem.r8(0x38b7) !== 0x20 ? 0x41 : 0x42) : vm === 'greeting' && r() < 0.7 ? 0x41 : r() < 0.6 ? keys[k++ % keys.length] : [0x0d, 0x1b, 0x41, 0x52][Math.floor(r() * 4)];
        const c: Mm1Cmd = a.mode === 'explore' ? (i % 25 === 0 ? { kind: 'encounter' } : cmdFor(a, r)) : { kind: 'key', key, polls: 1000 + i };
        const ea = Mm1Engine.step(a, [c]);
        const eb = withImage(() => Mm1Engine.step(b, [c]));
        expect(stripPre(ea), `events at ${i} ${JSON.stringify(c)}`).toBe(stripPre(eb));
        expect(digest(a), `state at ${i}`).toEqual(digest(b));
        battles += ea.filter(e => e.what === 'encounter').length;
        for (const e of ea) if (e.what === 'battle') results[e.result] = (results[e.result] ?? 0) + 1;
        if ((a.mode as string) === 'over') overs++;
        if (i === 120 && a.mode !== 'explore') {
          // a save mid-battle (or mid-event), restored on both paths
          const sa = Mm1Engine.save(b);
          const a2 = Mm1Engine.restore(W(), sa), b2 = Mm1Engine.restore(W(), sa);
          for (const kk of [0x41, 0x0d, 0x1b]) {
            const c2: Mm1Cmd = { kind: 'key', key: kk, polls: 77 };
            expect(stripPre(Mm1Engine.step(a2, [c2]))).toBe(stripPre(withImage(() => Mm1Engine.step(b2, [c2]))));
            expect(digest(a2)).toEqual(digest(b2));
          }
        }
      }
    });
  }
  it('fights fled: R at the greeting and at the battle options (both paths equal; a flight that fails plays the round)', () => {
    afterBattle = true;
    let ran = 0;
    for (const seed of [31, 32, 33, 34]) {
      const a = Mm1Engine.newGame(W(), seed, { town: 2 });
      const b = withImage(() => Mm1Engine.newGame(W(), seed, { town: 2 }));
      for (let i = 0; i < 120; i++) {
        const vm = Mm1Engine.view(a).mode;
        const c: Mm1Cmd = a.mode === 'explore' ? { kind: 'encounter' } : { kind: 'key', key: vm === 'greeting' || vm === 'battle' ? (a.mem.r8(0x38b7) !== 0x20 && i % 3 === 2 ? 0x41 : 0x52) : 0x0d, polls: 300 + i };
        const ea = Mm1Engine.step(a, [c]);
        const eb = withImage(() => Mm1Engine.step(b, [c]));
        expect(stripPre(ea), `seed ${seed} events at ${i}`).toBe(stripPre(eb));
        expect(digest(a), `seed ${seed} state at ${i}`).toEqual(digest(b));
        ran += ea.filter(e => e.what === 'battle' && e.result === 'ran').length;
      }
    }
    console.log('fled', ran);
    expect(ran).toBeGreaterThan(0);
  });
  it('a fight lost: the party at 1 HP, a debug encounter fought by keys to the death screen and on (alldead, main menu, inn)', () => {
    afterBattle = true;
    let deaths = 0;
    for (const seed of [21, 22, 23]) {
      const a = Mm1Engine.newGame(W(), seed, { town: 1 });
      const b = withImage(() => Mm1Engine.newGame(W(), seed, { town: 1 }));
      for (const st of [a, b]) for (let i = 0; i < st.mem.r8(0x3bc0); i++) st.mem.w16(0x45fc + 0x80 * i + 0x33, 1);
      const r = lcg(seed);
      const kinds = new Set<string>();
      for (let i = 0; i < 160; i++) {
        // round5.test's death: attack at the greeting, then only block
        const vm = Mm1Engine.view(a).mode;
        const c: Mm1Cmd = i === 0 ? { kind: 'encounter' } : a.mode === 'explore' ? cmdFor(a, r) : { kind: 'key', key: vm === 'greeting' ? 0x41 : vm === 'battle' ? 0x42 : 0x0d, polls: 500 + i };
        const ea = Mm1Engine.step(a, [c]);
        const eb = withImage(() => Mm1Engine.step(b, [c]));
        expect(stripPre(ea), `seed ${seed} events at ${i}`).toBe(stripPre(eb));
        expect(digest(a), `seed ${seed} state at ${i}`).toEqual(digest(b));
        if (a.event?.kind) kinds.add(a.event.kind);
        if (ea.some(e => e.what === 'alldead')) deaths++;
      }
      console.log('lost fight', seed, [...kinds].join(','));
    }
    console.log('deaths', deaths);
    expect(deaths).toBeGreaterThan(0);
  });
  it('the battle walks reached encounters', () => {
    afterBattle = false;
    console.log('battles', battles, 'game overs', overs, 'results', JSON.stringify(results));
    expect(battles).toBeGreaterThanOrEqual(6);
    expect(results.won ?? 0).toBeGreaterThan(0);
  });
  it('null control: a perturbed port (one shape-buffer byte flipped after loadtype) is seen', () => {
    const a = Mm1Engine.newGame(W(), 7, { town: 1 });
    const b = withImage(() => Mm1Engine.newGame(W(), 7, { town: 1 }));
    a.video.shp[0][100] ^= 1;
    expect(digest(a)).not.toEqual(digest(b));
  });
});
