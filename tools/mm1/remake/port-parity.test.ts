/**
 * `rt-port-mm1-setup` / `rt-port-mm1-ega-draw` (docs/remake-runtime-interpreter-inventory.md P1 / P2), engine level: the engine with the screen-layer ports
 * (tools/mm1/screen.ts: `loadtype`, the `loadnext` message, `resfrinn`, `draw` up to `stclr`) against the same engine running those routines from the image
 * (`mm1Oracle.image`, test only), command by command: events, the whole DS / CS, the video (planes, back buffer, shape buffers, map mask), the frames, the
 * sound stream and the sound clock, the mode and the view. Scenarios: a new game in each town, the main menu start, seeded walks with screen loads
 * (edge exits, `loadnext`), handlers answered by keys, a save in mid-walk restored (and old saves made by the image path load and play on the port path).
 * Needs the user's files (data/mm1/dosega); skips without them.
 */
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { Mm1Engine, mm1Oracle, stepPort, type Mm1Cmd, type Mm1State, type Mm1World, type Mm1Event } from './engine';
import { haveRetail, retailFiles } from './node-files';

vi.setConfig({ testTimeout: 900000 });
const have = haveRetail();
let world: Mm1World;
const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const sha1 = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');

function digest(st: Mm1State): Record<string, unknown> {
  const v = st.video;
  return {
    mode: st.mode, screen: st.screen, ds: sha1(st.mem.ds.subarray(0, 0xf000)), cs: sha1(st.mem.cs), planes: v.planes.map(p => sha1(p)), back: sha1(v.back),
    shp: v.shp.map(b => sha1(b)), mask: v.mapMask, snd: st.snd, sound: st.sound ? sha1(JSON.stringify(st.sound)) : undefined,
    frames: (st.frames ?? []).map(f => [f.units, f.via, sha1(f.planes)]), view: JSON.stringify(Mm1Engine.view(st)), event: st.event ? JSON.stringify({ ...st.event, pre: undefined, entry: undefined, regs: undefined, snap: undefined, vsnap: undefined, enter: undefined, roster0: sha1(st.event.roster0) }) : undefined,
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
  it('null control: a perturbed port (one shape-buffer byte flipped after loadtype) is seen', () => {
    const a = Mm1Engine.newGame(W(), 7, { town: 1 });
    const b = withImage(() => Mm1Engine.newGame(W(), 7, { town: 1 }));
    a.video.shp[0][100] ^= 1;
    expect(digest(a)).not.toEqual(digest(b));
  });
});
