/**
 * The main loop's `wait_` / `inwait` and the ported explore handlers (mainloop.ts, P4) against the same engine running them from the image (`mm1Oracle.image`): explore keys
 * step by step from a town start: events, memory (DS / CS, the poll counters and the reseeded RNG included), video, frames, the view, the key wait and the sound clock
 * *relative to the start* (the two paths' arrival `draw` differ on the clock before the first key: the image path runs it from the image, play as a port with its count;
 * from there every ported instruction must be charged as the interpreter counts it). Keys that leave the port (movement, rest, order, a member's sheet) start the image at
 * `inwait` with the registers the port left, so the image's continuation is checked too. Saves at a ported wait load on both paths. Needs the user's files; skips without them.
 */
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { Mm1Engine, mm1Oracle, type Mm1Cmd, type Mm1State, type Mm1World } from './engine';
import { haveRetail, retailFiles } from './node-files';
import { waitKeyInsns } from './mainloop';

vi.setConfig({ testTimeout: 900000 });
const have = haveRetail();
let world: Mm1World;
const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const sha1 = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');
const withImage = <T>(f: () => T): T => { mm1Oracle.image = true; try { return f(); } finally { mm1Oracle.image = false; } };
function digest(st: Mm1State) {
  const v = st.video;
  return { mode: st.mode, ds: sha1(st.mem.ds.slice(0, 0xf000)), cs: sha1(st.mem.cs), planes: v.planes.map(p => sha1(p)), back: sha1(v.back), shp: v.shp.map(b => sha1(b)),
    frames: (st.frames ?? []).map(f => [f.units, f.via, sha1(f.planes)]), view: JSON.stringify(Mm1Engine.view(st)), kind: st.event?.kind, waitAt: st.event?.waitAt, roster: st.roster };
}
const clock = (st: Mm1State) => st.clip!.clock;
const K = (key: number, polls?: number): Mm1Cmd => ({ kind: 'key', key, polls });

/** both paths from the same town start; each command on both, compared after every one */
function play(seed: number, town: number, cmds: Mm1Cmd[], prep?: (st: Mm1State) => void) {
  const a = Mm1Engine.newGame(W(), seed, { town });
  const b = withImage(() => Mm1Engine.newGame(W(), seed, { town }));
  if (prep) { prep(a); prep(b); }
  expect(digest(a)).toEqual(digest(b));
  const d0 = clock(a) - clock(b);
  cmds.forEach((c, i) => {
    const ea = Mm1Engine.step(a, [c]);
    const eb = withImage(() => Mm1Engine.step(b, [c]));
    expect(JSON.stringify(ea), `seed ${seed} events at ${i}`).toBe(JSON.stringify(eb));
    expect(digest(a), `seed ${seed} state at ${i}`).toEqual(digest(b));
    expect(clock(a) - clock(b), `seed ${seed} clock offset at ${i}`).toBeCloseTo(d0, 2);
    expect(JSON.stringify(a.clips?.plays ?? []), `seed ${seed} sounds at ${i}`).toBe(JSON.stringify(b.clips?.plays ?? []));
  });
  return { a, b };
}

describe('wait_ instruction count', () => {
  it('the key poll: 39 for an upper-case key (battle-costs.ts measured 39..40), +1 for a zero seed byte, +3 for a..z, +2 above z', () => {
    expect(waitKeyInsns(0x41, false)).toBe(39);
    expect(waitKeyInsns(0x41, true)).toBe(40);
    expect(waitKeyInsns(0x61, false)).toBe(42);
    expect(waitKeyInsns(0xc8, false)).toBe(41);
  });
});

describe.skipIf(!have)('the main loop as TypeScript equals the image run', () => {
  it('ported keys (V, S, junk, digits past the party, lower case) and keys handed to the image (arrows, R, O, a member digit), with poll counts', () => {
    const keys: Mm1Cmd[] = [K(0x56, 12), K(0x58, 3), K(0x76, 0), K(0x56, 900), K(0x53), K(0x5a, 40), K(0x39, 2), { kind: 'turn', dir: 'left', polls: 5 }, K(0x56, 1),
      { kind: 'move', dir: 'forward', polls: 77 }, K(0x73, 6), K(0x1b, 0), { kind: 'move', dir: 'forward' }, K(0x30, 1), K(0x20, 300)];
    play(31, 1, keys);
    play(32, 2, [K(0x56, 0), K(0x52, 4), K(0x4e, 0), K(0x56), K(0x56), K(0x31, 9), K(0x1b), K(0x4f, 2), K(0x1b), K(0xd3, 11), K(0x42, 3)]);
  });
  it('Q: the quick reference, its key loop (junk, digits past the party, lower case), Esc back to explore, a member digit handed to the image (the sheet)', () => {
    play(37, 1, [K(0x51, 3), K(0x58, 2), K(0x39, 1), K(0x30), K(0x1b, 4), K(0x71, 0), K(0x31, 5), K(0x1b), K(0x1b), K(0x51), K(0x32, 8), K(0x1b), K(0x1b)]);
    // conditions other than good: each bit of the condition byte prints its word (member 1 to 3 here), the all-dead byte 0xFF, a negative one
    const conds = [0x40, 0x7f, 0x81, 0xff, 0xe0, 0x01];
    play(38, 2, [K(0x51, 3), K(0x1b, 2), K(0x56, 1), K(0x51, 2), K(0x1b)], st => {
      for (let i = 0; i < Math.min(st.mem.r8(0x3bc0), conds.length); i++) if (i > 0) st.mem.w8(st.mem.r16(0x3ca8 + 2 * i) + 0x3f, conds[i]);
    });
  });
  it('a chest left by a battle: S hands the image the chest flow (search 0x3740) at the same clock', () => {
    play(33, 1, [K(0x53, 20), K(0x1b), K(0x4e), K(0x59)], st => { st.mem.w8(0x3c7a, 3); st.mem.w8(0x3c7b, 1); });
  });
  it('the volume toggle mutes and unmutes the sound (CS:0x1879) on both paths', () => {
    const { a } = play(34, 3, [K(0x56, 2), K(0x56, 2), K(0x41, 2), K(0x56, 2), K(0x1b, 2)]);
    expect(a.mem.cs[0x1879]).toBe(1);
  });
  it('a save at a ported wait loads on both paths and plays on equally; an image-path save there loads on the TypeScript path', () => {
    const { a, b } = play(35, 1, [K(0x56, 3)]);
    expect(a.event?.ml).toBeDefined();
    expect(b.event?.ml).toBeUndefined();
    expect(a.event?.waitAt).toBe(0x4a1c);
    const sa = Mm1Engine.save(a), sb = Mm1Engine.save(b);
    const pairs: [Mm1State, Mm1State][] = [[Mm1Engine.restore(W(), sa), withImage(() => Mm1Engine.restore(W(), sb))], [Mm1Engine.restore(W(), sb), withImage(() => Mm1Engine.restore(W(), sb))]];
    for (const [x, y] of pairs) {
      for (const c of [K(0x53, 4), K(0x58), { kind: 'turn', dir: 'right' } as Mm1Cmd]) {
        const ex = Mm1Engine.step(x, [c]), ey = withImage(() => Mm1Engine.step(y, [c]));
        expect(JSON.stringify(ex)).toBe(JSON.stringify(ey));
        expect(digest(x)).toEqual(digest(y));
      }
    }
  });
  it('null control: one more poll before a key on one side changes the reseeded RNG and the clock', () => {
    const a = Mm1Engine.newGame(W(), 36, { town: 1 }), b = Mm1Engine.newGame(W(), 36, { town: 1 });
    Mm1Engine.step(a, [K(0x56, 5)]); Mm1Engine.step(b, [K(0x56, 6)]);
    expect(sha1(a.mem.ds)).not.toBe(sha1(b.mem.ds));
    expect(clock(a)).not.toBe(clock(b));
    const c = Mm1Engine.newGame(W(), 36, { town: 1 }), d = Mm1Engine.newGame(W(), 36, { town: 1 });
    Mm1Engine.step(c, [K(0x58, 5)]); Mm1Engine.step(d, [K(0x78, 5)]);       // X and x: same memory, three instructions apart
    expect(sha1(c.mem.ds)).toBe(sha1(d.mem.ds));
    expect(clock(d) - clock(c)).toBeGreaterThan(0);
  });
});
