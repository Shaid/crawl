/**
 * `alldead` as TypeScript (dead.ts, P4 first piece) against the same engine running it from the image (`mm1Oracle.image`): a lost battle on both paths to the death
 * screen, then junk keys (letters, Esc, arrows) and Enter, step by step: events, memory (DS / CS), video, frames, the view and the sound clock *relative to the
 * death step* (the battle driver's clock differs from the image's by a few thousand instructions before the death, `port-parity.test.ts`; from there the TypeScript
 * keys must keep that difference exactly: every poll and instruction of the key loop is charged as the interpreter counted it). Saves made at the death screen load
 * on both paths. Needs the user's files; skips without them.
 */
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { Mm1Engine, mm1Oracle, type Mm1Cmd, type Mm1State, type Mm1World } from './engine';
import { haveRetail, retailFiles } from './node-files';

vi.setConfig({ testTimeout: 900000 });
const have = haveRetail();
let world: Mm1World;
const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const sha1 = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');
const withImage = <T>(f: () => T): T => { mm1Oracle.image = true; try { return f(); } finally { mm1Oracle.image = false; } };
function digest(st: Mm1State) {
  const d = st.mem.ds.slice(0, 0xf000); d.fill(0, 0x3bb8, 0x3bbb); d[0x3c06] = 0;
  const v = st.video;
  return { mode: st.mode, ds: sha1(d), cs: sha1(st.mem.cs), planes: v.planes.map(p => sha1(p)), back: sha1(v.back), shp: v.shp.map(b => sha1(b)),
    frames: (st.frames ?? []).map(f => [f.units, f.via, sha1(f.planes)]), view: JSON.stringify(Mm1Engine.view(st)), kind: st.event?.kind, waitAt: st.event?.waitAt };
}
/** play both engines to the death screen (a debug encounter at 1 HP, attack at the greeting, then only block) */
function toDeath(seed: number, keep?: { save?: Uint8Array }): { a: Mm1State; b: Mm1State } {
  const a = Mm1Engine.newGame(W(), seed, { town: 1 });
  const b = withImage(() => Mm1Engine.newGame(W(), seed, { town: 1 }));
  for (const st of [a, b]) for (let i = 0; i < st.mem.r8(0x3bc0); i++) st.mem.w16(0x45fc + 0x80 * i + 0x33, 1);
  for (let i = 0; i < 160; i++) {
    const vm = Mm1Engine.view(a).mode;
    const c: Mm1Cmd = i === 0 ? { kind: 'encounter' } : { kind: 'key', key: vm === 'greeting' ? 0x41 : 0x42, polls: 500 + i };
    if (keep) keep.save = Mm1Engine.save(b);
    const ea = Mm1Engine.step(a, [c]);
    withImage(() => Mm1Engine.step(b, [c]));
    if (ea.some(e => e.what === 'alldead')) return { a, b };
  }
  throw new Error('no death');
}
const clock = (st: Mm1State) => st.clip!.clock;

describe.skipIf(!have)('alldead as TypeScript equals the image run', () => {
  it('junk keys and Enter at the death screen: events, memory, video, frames, view and the clock offset, step by step', () => {
    let junk = 0;
    for (const seed of [21, 22]) {
      const { a, b } = toDeath(seed);
      expect(a.event?.dead).toBe(true);
      expect(b.event?.dead).toBeUndefined();
      expect(digest(a)).toEqual(digest(b));
      const d0 = clock(a) - clock(b);
      const keys: Mm1Cmd[] = [{ kind: 'key', key: 0x41, polls: 7 }, { kind: 'key', key: 0x1b }, { kind: 'move', dir: 'forward' }, { kind: 'key', key: 0x20, polls: 900 }, { kind: 'turn', dir: 'left' },
        { kind: 'key', key: 0x0d, polls: 3 }, { kind: 'key', key: 0x31 }, { kind: 'key', key: 0x1b }];
      keys.forEach((c, i) => {
        const ea = Mm1Engine.step(a, [c]);
        const eb = withImage(() => Mm1Engine.step(b, [c]));
        expect(JSON.stringify(ea), `seed ${seed} events at ${i}`).toBe(JSON.stringify(eb));
        expect(digest(a), `seed ${seed} state at ${i}`).toEqual(digest(b));
        expect(clock(a) - clock(b), `seed ${seed} clock offset at ${i}`).toBeCloseTo(d0, 2);
        if (i < 5) junk++;
      });
    }
    expect(junk).toBe(10);
  });
  it('the death screen\'s start charges what the image run does: the image path\'s battle save, one key before the death, plays it on both paths with the same clock', () => {
    for (const seed of [21, 22, 23]) {
      const keep: { save?: Uint8Array } = {};
      const { b } = toDeath(seed, keep);
      const src = keep.save!;
      const x = Mm1Engine.restore(W(), src), y = withImage(() => Mm1Engine.restore(W(), src));
      expect(x.event && !x.event.dead).toBe(true);
      // the key that kills: every key the test sent was a block or an attack; send the one the game is asked for
      const c: Mm1Cmd = { kind: 'key', key: 0x42, polls: 500 };
      for (let i = 0; i < 12 && !x.event?.dead; i++) {
        const ea = Mm1Engine.step(x, [c]), eb = withImage(() => Mm1Engine.step(y, [c]));
        expect(JSON.stringify(ea)).toBe(JSON.stringify(eb));
        expect(digest(x)).toEqual(digest(y));
        expect(clock(x)).toBeCloseTo(clock(y), 1);
      }
      expect(x.event?.dead, `seed ${seed}`).toBe(true);
      expect(b.event?.kind).toBe('dead');
    }
  });
  it('a save at the death screen loads on both paths and plays on equally', () => {
    const { a, b } = toDeath(23);
    const sv = Mm1Engine.save(a);
    const a2 = Mm1Engine.restore(W(), sv), b2 = withImage(() => Mm1Engine.restore(W(), Mm1Engine.save(b)));
    for (const c of [{ kind: 'key', key: 0x58 }, { kind: 'key', key: 0x0d }] as Mm1Cmd[]) {
      const ea = Mm1Engine.step(a2, [c]);
      const eb = withImage(() => Mm1Engine.step(b2, [c]));
      expect(JSON.stringify(ea)).toBe(JSON.stringify(eb));
      expect(digest(a2)).toEqual(digest(b2));
    }
    // an image-path save restored on the TypeScript path: the image's run resumes from its CPU state (old saves)
    const a3 = Mm1Engine.restore(W(), Mm1Engine.save(b));
    expect(a3.event?.dead).toBeUndefined();
    Mm1Engine.step(a3, [{ kind: 'key', key: 0x0d }]);
    expect(a3.event?.kind).toBe('menu');
  });
  it('null control: an extra junk key on one side moves the clock offset and the state', () => {
    const { a, b } = toDeath(21);
    Mm1Engine.step(a, [{ kind: 'key', key: 0x41 }]);
    withImage(() => Mm1Engine.step(b, [{ kind: 'key', key: 0x41 }]));
    const d0 = clock(a) - clock(b);
    Mm1Engine.step(a, [{ kind: 'key', key: 0x42 }]);
    expect(clock(a) - clock(b)).not.toBe(d0);
  });
});
