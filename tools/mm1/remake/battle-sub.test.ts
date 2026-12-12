/**
 * The battle's sub-run as TypeScript (battle-sub.ts, P4 fifth piece) against the image's own code for the same keys (`mm1Oracle.battleImage`: the driver hands the key to the
 * image at 0x980C as before): the character sheets 1-6, the quick reference, protect and the use-item screen, command by command from the same battle state, with the
 * events, memory, video, frames, view, key wait and sounds equal and the clock offset constant to under one clock (one instruction is 25). Where the use-item screen goes on
 * into the cast's tail (the driver's verified ports on one side, the image on the other) the driver's bounds apply (battle-driver.test). Ctrl+A (round driver) and the
 * music word it leaves are run before a sub-run key. Item records and the members' kit are set in memory by each case (test data, not the game's). Needs the user's
 * files; skips without them. No retail byte or text is in this file.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Mm1Engine, mm1Oracle, waitOf, type Mm1Cmd, type Mm1State, type Mm1NewGame } from './engine';
import { have, W, digest, clock, K } from './ml-parity';
import { bsubCover, bsubDbg, BSUB_WAITS } from './battle-sub';

// a macrotask before each test: the worker answers vitest's RPC between long synchronous tests (else `Timeout calling "onTaskUpdate"` once a
// file's consecutive synchronous tests pass 60 s; port-parity.test reproduced it alone)
beforeEach(() => new Promise<void>(r => setImmediate(r)));

vi.setConfig({ testTimeout: 600000 });
const tick = () => new Promise(r => setTimeout(r, 0));
const withB = <T>(f: () => T): T => { mm1Oracle.battleImage = true; try { return f(); } finally { mm1Oracle.battleImage = false; } };
const E = 0x1b;

/** item `id`'s record: +0x0F (usable unworn when 1), +0x11 (0 = no use, 0xFF = a spell, else the member byte it raises), +0x12 (the value / spell index) */
const rec = (id: number) => (id < 0x56 ? 0x917a + 0x18 * (id - 1) : 0x9972 + 0x18 * (id - 0x56)) & 0xffff;
const item = (st: Mm1State, id: number, sp: number, use: number, v: number) => { const r = rec(id); st.mem.w8(r + 0x0f, sp); st.mem.w8(r + 0x11, use); st.mem.w8(r + 0x12, v); };
/** every member's worn / carried items and their charges */
const kit = (st: Mm1State, worn: [number, number][], pack: [number, number][]) => {
  for (let i = 0; i < st.mem.r8(0x3bc0); i++) {
    const c = st.mem.r16(0x3ca8 + 2 * i);
    for (let s = 0; s < 6; s++) { st.mem.w8(c + 0x40 + s, worn[s]?.[0] ?? 0); st.mem.w8(c + 0x4c + s, worn[s]?.[1] ?? 0); st.mem.w8(c + 0x46 + s, pack[s]?.[0] ?? 0); st.mem.w8(c + 0x52 + s, pack[s]?.[1] ?? 0); }
  }
};
const SCRATCH = (k: number) => (k >= 0x3bb8 && k <= 0x3bba) || k === 0x3c06;

/** both engines from the same new game to the first member's command wait in a debug encounter (the greeting answered A) */
function toCommand(seed: number, o: Mm1NewGame, prep?: (st: Mm1State) => void) {
  const a = Mm1Engine.newGame(W(), seed, o), b = withB(() => Mm1Engine.newGame(W(), seed, o));
  if (prep) { prep(a); prep(b); }
  Mm1Engine.step(a, [{ kind: 'encounter' }]); withB(() => Mm1Engine.step(b, [{ kind: 'encounter' }]));
  for (let n = 0; n < 6 && a.mode === 'greeting'; n++) { Mm1Engine.step(a, [K(0x41, 4)]); withB(() => Mm1Engine.step(b, [K(0x41, 4)])); }
  expect(a.mode, `seed ${seed}`).toBe('battle');
  expect(waitOf(a)).toBe(0x980c);
  expect(digest(a)).toEqual(digest(b));
  return { a, b };
}
/** each key on both; `loose` from the key on (a use item's spell or raised byte: the driver's cast tail on one side, the image on the other) */
function feed(a: Mm1State, b: Mm1State, cmds: Mm1Cmd[], looseFrom = Infinity) {
  const d0 = clock(a) - clock(b), waits: string[] = [];
  for (const [i, c] of cmds.entries()) {
    if (a.mode !== 'battle') break;
    const ea = Mm1Engine.step(a, [c]), eb = withB(() => Mm1Engine.step(b, [c]));
    waits.push(waitOf(a)?.toString(16) ?? a.mode);
    expect(JSON.stringify(ea), `events at ${i}`).toBe(JSON.stringify(eb));
    expect(waitOf(a), `wait at ${i}`).toBe(waitOf(b));
    if (i >= looseFrom) {
      expect(a.mode).toBe(b.mode);
      for (let k = 0; k < 0xf000; k++) if (a.mem.ds[k] !== b.mem.ds[k] && !SCRATCH(k)) expect(`ds ${k.toString(16)} at ${i}`).toBe('equal');
      expect(Buffer.compare(Buffer.from(a.mem.cs), Buffer.from(b.mem.cs)), `cs at ${i}`).toBe(0);
      for (let p = 0; p < 4; p++) expect(Buffer.compare(Buffer.from(a.video.planes[p]), Buffer.from(b.video.planes[p])), `plane ${p} at ${i}`).toBe(0);
      expect(Math.abs(clock(a) - clock(b)), `clock at ${i}`).toBeLessThan(393216);
      continue;
    }
    expect(digest(a), `state at ${i}`).toEqual(digest(b));
    expect(Math.abs(clock(a) - clock(b) - d0), `clock offset at ${i}`).toBeLessThan(1);
    expect(JSON.stringify(a.clips?.plays ?? []), `sounds at ${i}`).toBe(JSON.stringify(b.clips?.plays ?? []));
  }
  return waits;
}
const keys = (s: string, p = 3): Mm1Cmd[] => [...s].map((c, i) => K(c.charCodeAt(0), p + i));

describe.skipIf(!have)('the battle\'s sub-run as TypeScript equals the image\'s code from 0x980C', () => {
  it('the sheets 1-6 and the quick reference: other members, ignored keys, Q from a sheet, a digit from the quick reference, Esc', async () => {
    await tick();
    let { a, b } = toCommand(3, {});
    const w = feed(a, b, keys('1X90' + '2Q3' + 'QZ' + 'Q\x1b' + 'Q0' + 'Q7' + '6\x1b'));
    expect(w.slice(0, 7)).toEqual(['c1f1', 'c1f1', 'c1f1', 'c1f1', 'c1f1', 'c19e', 'c1f1']);
    expect(w[8]).toBe('980c');
    // a party of three: digits past it are ignored at a sheet and leave the quick reference
    ({ a, b } = toCommand(5, { town: 1, party: [0, 1, 2] }));
    feed(a, b, keys('15' + '\x1b' + 'Q5' + '3\x1b'));
    // a party of one: no "of n" line
    ({ a, b } = toCommand(8, { town: 1, party: [0] }));
    feed(a, b, keys('1\x1bQ1\x1b'));
  });
  it('protect: the protections listed (each slot set), a key that is not Esc waits again, Esc goes back to the round', async () => {
    await tick();
    const { a, b } = toCommand(3, {}, st => { for (let k = 0; k < 0x12; k++) st.mem.w8(0x3c95 + k, k % 3 ? 10 + k : 0); });
    const w = feed(a, b, keys('PX\x1b1\x1b'));
    expect(w.slice(0, 2)).toEqual(['498e', '498e']);
    expect(a.event?.mlRet).toBeUndefined();
  });
  it('Ctrl+A leaves the music word; the next command\'s sheet key restores it (0xA22C) on both paths', async () => {
    await tick();
    const { a, b } = toCommand(3, {});
    feed(a, b, [K(0x01, 3), K(0x31, 4), K(E, 2), K(0x51, 1), K(E, 1)]);
  });
  it('Ctrl+A in the round driver (attack, shoot or block, the sound stopped and muted) against the whole image run, within the driver\'s bounds', async () => {
    await tick();
    for (const seed of [3, 5]) {
      const mk = () => Mm1Engine.newGame(W(), seed, {});
      const a = mk(); mm1Oracle.image = true; const b = mk(); mm1Oracle.image = false;
      const both = (c: Mm1Cmd) => { const ea = Mm1Engine.step(a, [c]); mm1Oracle.image = true; try { return { ea, eb: Mm1Engine.step(b, [c]) }; } finally { mm1Oracle.image = false; } };
      both({ kind: 'encounter' });
      for (let n = 0; n < 6 && a.mode === 'greeting'; n++) both(K(0x41, 4));
      for (const [i, k] of [0x01, 0x01, 0x01, 0x42, 0x01, 0x31, E, 0x01].entries()) {
        if (a.mode !== 'battle') break;
        const { ea, eb } = both(K(k, 5 + i));
        expect(JSON.stringify(ea), `seed ${seed} events at ${i}`).toBe(JSON.stringify(eb));
        for (let q = 0; q < 0xf000; q++) if (a.mem.ds[q] !== b.mem.ds[q] && !SCRATCH(q)) expect(`ds ${q.toString(16)} at ${i}`).toBe('equal');
        expect(Buffer.compare(Buffer.from(a.mem.cs), Buffer.from(b.mem.cs)), `cs at ${i}`).toBe(0);
        expect(JSON.stringify(a.clips), `clips at ${i}`).toBe(JSON.stringify(b.clips));
        expect(Math.abs(clock(a) - clock(b)), `clock at ${i}`).toBeLessThan(393216);
      }
      expect(a.mem.cs[0x1879] | a.mem.r8(0x2e7e)).not.toBe(0);
    }
  });
  it('the use-item screen: ignored keys, an empty slot, the three refusals (no use, not worn, no charge), Esc', async () => {
    await tick();
    const prep = (st: Mm1State) => {
      item(st, 5, 0, 0, 0); item(st, 6, 0, 0x1e, 1); item(st, 0x3e, 1, 0x1e, 1);
      kit(st, [[0x3e, 3]], [[5, 2], [6, 2], [0x3e, 0]]);
    };
    const { a, b } = toCommand(3, {}, prep);
    const w = feed(a, b, keys('U07G6ABC\x1b'));
    expect(w.slice(0, 8)).toEqual(Array(8).fill(BSUB_WAITS.use.toString(16)));
    expect(w[8]).toBe('980c');
  });
  it('the use-item screen into the cast\'s success tail (a raised byte: charge left, a spent worn item, a spent carried item) and its tail (an item\'s spell)', async () => {
    await tick();
    const prep = (st: Mm1State) => {
      item(st, 0x7a, 0, 0x1e, 2); item(st, 0x9d, 1, 0x20, 1); item(st, 0xb0, 1, 0xff, 1); item(st, 0x57, 0, 0x1e, 1);
      kit(st, [[0x7a, 2], [0x57, 1]], [[0x9d, 1], [0xb0, 2]]);
    };
    for (const [seed, k] of [[3, 'U1'], [5, 'U2'], [8, 'UA'], [3, 'UB']] as const) {
      const { a, b } = toCommand(seed, {}, prep);
      feed(a, b, [...keys(k), ...keys('A\r1BBB\x1b', 9)], 1);
    }
  });
  it('a save at a sub-run wait (one inside `call protect`) loads on both paths and plays on equally', () => {
    for (const k of ['1', 'P', 'Q', 'U']) {
      const { a, b } = toCommand(3, {});
      feed(a, b, keys(k));
      expect(a.event?.bsub).toBe(true);
      expect(b.event?.cpu).toBeDefined();                            // the other path is the image's run
      if (k === 'P') expect(a.event?.mlRet).toEqual([0x9904]);
      const sa = Mm1Engine.save(a), sb = Mm1Engine.save(b);
      const pairs: [Mm1State, Mm1State][] = [[Mm1Engine.restore(W(), sa), withB(() => Mm1Engine.restore(W(), sb))], [Mm1Engine.restore(W(), sb), withB(() => Mm1Engine.restore(W(), sb))]];
      for (const [x, y] of pairs) feed(x, y, keys(k === 'Q' ? '2\x1bB' : 'X\x1bB', 5));
    }
  });
  it('null controls: one instruction more at each wait shows on the clock (memory unchanged); another member\'s digit shows on the screen', () => {
    const run = (extra: number, k: number) => { const { a } = toCommand(3, {}); bsubDbg.extra = extra; try { Mm1Engine.step(a, [K(k, 3)]); } finally { bsubDbg.extra = undefined; } return a; };
    const p = run(0, 0x31), q = run(1, 0x31), r = run(0, 0x32);
    expect(digest(p).ds).toBe(digest(q).ds);
    expect(Math.abs(clock(q) - clock(p))).toBeGreaterThan(20);
    expect(digest(p).planes).not.toEqual(digest(r).planes);
  });
  it('every branch of the sub-run was taken by the tests above (run the file whole)', () => {
    console.log('battle sub-run branches', JSON.stringify(bsubCover));
    for (const k of ['protect', 'protectEsc', 'doqr', 'doview', 'doviewOf', 'doviewOne', 'quickLeave', 'quickView', 'viewQuick', 'viewEsc', 'viewIgnored', 'viewOther',
      'useitem', 'useEsc', 'useIgnored', 'useWorn', 'usePack', 'useEmpty', 'useNoMagic', 'useNotWorn', 'useNoCharge', 'useStat', 'useSpell', 'chargeLeft', 'spentWorn',
      'spentPack', 'musicRestore'])
      expect(bsubCover[k] ?? 0, k).toBeGreaterThan(0);
  });
});
