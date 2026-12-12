/**
 * The main loop's `wait_` / `inwait` and the ported explore handlers (mainloop.ts, P4) against the same engine running them from the image (`mm1Oracle.image`): explore keys
 * step by step from a town start: events, memory (DS / CS, the poll counters and the reseeded RNG included), video, frames, the view, the key wait and the sound clock
 * *relative to the start* (the two paths' arrival `draw` differ on the clock before the first key: the image path runs it from the image, play as a port with its count;
 * from there every ported instruction must be charged as the interpreter counts it). Keys that leave the port (movement, rest, order, a member's sheet) start the image at
 * `inwait` with the registers the port left, so the image's continuation is checked too. Saves at a ported wait load on both paths. Needs the user's files; skips without them.
 */
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { Mm1Engine, mm1Oracle, type Mm1Cmd, type Mm1State, type Mm1World, type Mm1NewGame } from './engine';
import { haveRetail, retailFiles } from './node-files';
import { waitKeyInsns } from './mainloop';
import { mlCover } from './explore-keys';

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
function play(seed: number, town: number | Mm1NewGame, cmds: Mm1Cmd[], prep?: (st: Mm1State) => void) {
  const o = typeof town === 'number' ? { town } : town;
  const a = Mm1Engine.newGame(W(), seed, o);
  const b = withImage(() => Mm1Engine.newGame(W(), seed, o));
  if (prep) { prep(a); prep(b); }
  expect(digest(a)).toEqual(digest(b));
  const d0 = clock(a) - clock(b);
  const events: string[] = [];
  for (const [i, c] of cmds.entries()) {
    const ea = Mm1Engine.step(a, [c]);
    for (const e of ea) events.push(e.what);
    const eb = withImage(() => Mm1Engine.step(b, [c]));
    expect(JSON.stringify(ea), `seed ${seed} events at ${i}`).toBe(JSON.stringify(eb));
    // an encounter (rest's ambush): the battle driver (P3) has its own bounds (battle-driver.test, port-parity.test); compared up to here
    if (a.mode === 'greeting' || a.mode === 'battle') { expect(b.mode).toBe(a.mode); break; }
    expect(digest(a), `seed ${seed} state at ${i}`).toEqual(digest(b));
    // the clocks' offset stays what it was at the start (floating-point drift only: one instruction is 25 clocks)
    expect(Math.abs(clock(a) - clock(b) - d0), `seed ${seed} clock offset at ${i}`).toBeLessThan(1);
    expect(JSON.stringify(a.clips?.plays ?? []), `seed ${seed} sounds at ${i}`).toBe(JSON.stringify(b.clips?.plays ?? []));
  }
  return { a, b, events };
}

function lcg(seed: number) { let s = seed >>> 0 || 1; return () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 0x100000000); }
/** a seeded walk: forward mostly, turns, back; an event's wait gets Esc / Enter / N / Y / a digit (the image run's own keys) */
function walk(seed: number, opts: { town?: number; screen?: number }, n: number) {
  const a = Mm1Engine.newGame(W(), seed, opts);
  const b = withImage(() => Mm1Engine.newGame(W(), seed, opts));
  expect(digest(a)).toEqual(digest(b));
  const d0 = clock(a) - clock(b), r = lcg(seed * 7919);
  const seen = { moved: 0, blocked: 0, screen: 0, special: 0, encounter: 0 };
  for (let i = 0; i < n && a.mode !== 'over'; i++) {
    const x = r(), polls = Math.floor(r() * 2000);
    const c: Mm1Cmd = a.mode === 'explore'
      ? (x < 0.55 ? { kind: 'move', dir: 'forward', polls } : x < 0.7 ? { kind: 'turn', dir: 'left', polls } : x < 0.85 ? { kind: 'turn', dir: 'right', polls } : { kind: 'move', dir: 'back', polls })
      : K([0x1b, 0x1b, 0x0d, 0x4e, 0x59, 0x31, 0x41][Math.floor(x * 7)], polls);
    const ea = Mm1Engine.step(a, [c]);
    const eb = withImage(() => Mm1Engine.step(b, [c]));
    expect(JSON.stringify(ea), `seed ${seed} events at ${i} ${JSON.stringify(c)}`).toBe(JSON.stringify(eb));
    // a wandering encounter: the battle driver (P3) is compared with its own bounds in battle-driver.test / port-parity.test; the walk ends here
    if (a.mode === 'greeting' || a.mode === 'battle') { seen.encounter++; break; }
    expect(digest(a), `seed ${seed} state at ${i}`).toEqual(digest(b));
    expect(Math.abs(clock(a) - clock(b) - d0), `seed ${seed} clock at ${i} (float drift only: an instruction is 25 clocks)`).toBeLessThan(1);
    for (const e of ea) if (e.what in seen && e.what !== 'encounter') seen[e.what as keyof typeof seen]++;
  }
  return seen;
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
  it('movement as TypeScript (mforward, back, the turns, refusals, doors, edges): seeded walks equal the image path, the clock exact', () => {
    const tot = { moved: 0, blocked: 0, screen: 0, special: 0, encounter: 0 };
    for (const [seed, opts] of [[41, { town: 1 }], [42, { town: 2 }], [43, { town: 3 }], [44, { screen: 20 }], [45, { screen: 7 }]] as const) {
      const s = walk(seed, opts, 160);
      for (const k of Object.keys(tot) as (keyof typeof tot)[]) tot[k] += s[k];
    }
    console.log('movement branches', JSON.stringify(mlCover), JSON.stringify(tot));
    // squares that reach the rarer branches (found by a seeded search, TS path only): a locked door, the map-edge refusal 0x4FB1, the four edge loaders, back steps
    const spots: [number, number, number, number][] = [[16, 8, 6, 0], [8, 7, 8, 1], [24, 15, 13, 1], [30, 4, 0, 2], [18, 0, 7, 3], [15, 15, 15, 0], [53, 4, 11, 2], [42, 14, 13, 0], [22, 1, 13, 1]];
    spots.forEach(([screen, x, y, facing], i) => {
      const a = Mm1Engine.newGame(W(), 50 + i, { screen }), b = withImage(() => Mm1Engine.newGame(W(), 50 + i, { screen }));
      const d0 = clock(a) - clock(b);
      for (const c of [{ kind: 'goto', x, y, facing } as Mm1Cmd, { kind: 'move', dir: 'forward', polls: 9 } as Mm1Cmd, { kind: 'move', dir: 'back', polls: 3 } as Mm1Cmd, K(0xcb, 1), K(0x08, 2), K(0x0d, 4)]) {
        if (a.mode !== 'explore') break;
        const ea = Mm1Engine.step(a, [c]), eb = withImage(() => Mm1Engine.step(b, [c]));
        expect(JSON.stringify(ea), `spot ${i} ${JSON.stringify(c)}`).toBe(JSON.stringify(eb));
        if ((a.mode as string) === 'greeting' || (a.mode as string) === 'battle') break;
        expect(digest(a), `spot ${i}`).toEqual(digest(b));
        expect(Math.abs(clock(a) - clock(b) - d0), `spot ${i} clock ${JSON.stringify(c)} ${JSON.stringify(ea.map(e => e.what))}`).toBeLessThan(1);
      }
    });
    console.log('movement branches', JSON.stringify(mlCover));
    // every branch of the ported movement was taken (both facings of each axis, forward and back, refusals, edges)
    for (const k of ['pblanks', 'stopf1', 'edgeRefusal', 'locked', 'backWall', 'wander', 'fwd-c0', 'fwd-30', 'fwd-c', 'fwd-3', 'back-c0', 'back-30', 'back-c', 'back-3', 'yplus', 'xplus', 'ymin', 'xmin']) expect(mlCover[k] ?? 0, k).toBeGreaterThan(0);
    expect(tot.moved).toBeGreaterThan(100);
    expect(tot.blocked).toBeGreaterThan(5);
    expect(tot.screen).toBeGreaterThan(0);
  });
  it('O order: every place picked (junk, 0, digits past the party, a member already placed, lower case), Esc half way, a party of one', () => {
    play(61, 1, [K(0x4f, 3), K(0x30), K(0x39, 2), K(0x32, 4), K(0x32), K(0x31, 7), K(0x58), K(0x33), K(0x36), K(0x35, 1), K(0x34), K(0x56)]);
    play(62, 2, [K(0x6f, 5), K(0x33), K(0x1b, 2), K(0x4f), K(0x31), K(0x32), K(0x1b), K(0x56, 3)]);
    play(63, { town: 1, party: [0] }, [K(0x4f, 3), K(0x56, 2), K(0x1b)]);
  });
  it('P protect: the party protections on the text screen (every slot set, none set), junk, then Esc', () => {
    play(64, 1, [K(0x50, 3), K(0x41), K(0x31, 2), K(0x1b, 4), K(0x56)]);
    play(65, 3, [K(0x70, 3), K(0x1b), K(0x50), K(0x1b, 1)], st => { for (let i = 0; i < 0x12; i++) st.mem.w8(0x3c95 + i, (i * 37 + 5) & 0xff); });
    play(66, 2, [K(0x50, 3), K(0x1b)], st => { for (let i = 0; i < 0x12; i++) st.mem.w8(0x3c95 + i, i & 1 ? 0 : 200 - i); });
  });
  const od = (st: Mm1State, o: number, v: number) => st.mem.w8(st.mem.r16(0x132) + o, v);
  const each = (st: Mm1State, f: (c: number) => void) => { for (let i = 0; i < st.mem.r8(0x3bc0); i++) f(st.mem.r16(0x3ca8 + 2 * i)); };
  it('R rest: N, junk, Y (recovery, spell points by class and level, armour class by speed, food, disease, the wake-up key going to inwait), no rest here, the ambush, ageing and the hang', () => {
    play(67, 1, [K(0x52, 3), K(0x41), K(0x4e, 2), K(0x72, 9), K(0x59, 1), K(0x56, 4), K(0x1b)], st => od(st, 0x2c, 0));
    // every member's stats spread so the tables' rows are taken; one diseased, one without food, one with HP 0, a high level
    play(68, 2, [K(0x52, 3), K(0x59, 7), K(0x0d, 2)], st => {
      od(st, 0x2c, 0);
      let k = 0;
      each(st, c => { k++; st.mem.w8(c + 0x1e, [3, 6, 8, 12, 16, 40][k % 6]); st.mem.w8(c + 0x16, [4, 13, 17, 22, 36, 9][k % 6]); st.mem.w8(c + 0x1a, [6, 8, 15, 19, 27, 41][k % 6]);
        st.mem.w8(c + 0x24, [1, 7, 12, 3, 0, 9][k % 6]); st.mem.w8(c + 0x3c, [0, 2, 1, 5, 3, 0][k % 6]); if (k === 2) st.mem.w8(c + 0x3f, 0x10); if (k === 3) st.mem.w8(c + 0x3e, 0);
        if (k === 4) { st.mem.w8(c + 0x33, 0); st.mem.w8(c + 0x34, 0); st.mem.w8(c + 0x3f, 0x08); } if (k === 5) st.mem.w8(c + 0x3f, 0x80); if (k === 1) st.mem.w8(c + 0x26, 0xff); });
    });
    play(69, 3, [K(0x52, 3), K(0x41), K(0x31, 2)], st => { st.mem.w8(0x3c10, st.mem.r8(0x3c10) | 8); });
    play(70, 1, [K(0x52, 3), K(0x59, 2), K(0x41, 3), K(0x41, 3)], st => od(st, 0x2c, 1));
    // ageing: 60+, 70+, 80+ (stats fall), and the stat at 1 that reaches 0 (the game's endless loop: game over)
    play(71, 1, [K(0x52, 3), K(0x59, 2), K(0x52, 1), K(0x59, 2)], st => { od(st, 0x2c, 0); let k = 0; each(st, c => { st.mem.w8(c + 0x25, [61, 72, 85, 90, 40, 66][k++ % 6]); st.mem.w8(c + 0x18, 30); st.mem.w8(c + 0x1c, 30); st.mem.w8(c + 0x1e, 30); }); });
    play(72, 2, [K(0x52, 3), K(0x59, 2)], st => { od(st, 0x2c, 0); each(st, c => { st.mem.w8(c + 0x25, 65); st.mem.w8(c + 0x1b, 1); st.mem.w8(c + 0x1c, 1); }); });
    play(73, 3, [K(0x52, 3), K(0x59, 2)], st => { od(st, 0x2c, 0); each(st, c => st.mem.w8(c + 0x25, 200)); });
  });
  it('B bash and U unlock at a door (the door type, threshold, trap chance and thievery forced in the screen data): opens, a step through, the trap, the member pick', () => {
    const door = (bash: number, trap: number, skill: number) => (st: Mm1State) => {
      for (const o of [0x1e, 0x1f, 0x20]) od(st, o, 1);
      od(st, 0x2d, bash); od(st, 0x30, trap); od(st, 0x31, 3);
      each(st, c => st.mem.w8(c + 0x6c, skill));
    };
    const at: Mm1Cmd = { kind: 'goto', x: 4, y: 14, facing: 2 };
    for (const [i, [bash, trap, skill]] of [[0, 0, 0], [1, 255, 0], [255, 255, 0], [40, 0, 255], [0, 101, 255], [0, 0, 0]].entries()) {
      play(80 + i, { screen: 9 }, [at, K(0x42, 3 + i), K(0x41, 2), K(0x1b), K(0x0d, 1)], door(bash, trap, skill));
      play(90 + i, { screen: 9 }, [at, K(0x55, 3 + i), K(0x30), K(0x39), K(0x37), K(0x32, 2), K(0x41), K(0x1b)], door(bash, trap, skill));
      play(100 + i, { screen: 9, party: [0] }, [at, K(0x55, 1 + i), K(0x41), K(0x1b), K(0x0d)], door(bash, trap, skill));
    }
    // no door ahead: bash is a step, unlock does nothing; the first member unable (asleep) at the pick
    play(110, 1, [K(0x42, 3), K(0x55, 2), K(0x56)]);
    play(111, { screen: 9 }, [at, K(0x55, 2), K(0x31), K(0x1b)], st => { door(0, 0, 255)(st); st.mem.w8(st.mem.r16(0x3ca8) + 0x3f, 1); });
  });
  it('a member digit: the character sheet (viewmo), its keys (junk, Q and its loop, another member, Esc), the item commands handed to the image, an unable member\'s C / U', () => {
    play(120, 1, [K(0x31, 3), K(0x58, 2), K(0x39), K(0x32, 4), K(0x51, 1), K(0x30), K(0x33, 2), K(0x1b, 5), K(0x34), K(0x71), K(0x1b), K(0x56)]);
    // the sheet's words picked by every value (sex, alignment, race, class out of range too), items equipped and carried (both item tables), conditions
    play(121, 2, [K(0x31, 3), K(0x32), K(0x33), K(0x34, 1), K(0x35), K(0x36), K(0x1b)], st => {
      let k = 0;
      each(st, c => {
        st.mem.w8(c + 0x10, k % 4); st.mem.w8(c + 0x12, k % 5); st.mem.w8(c + 0x13, k % 7); st.mem.w8(c + 0x14, (k * 3) % 8);
        for (let s2 = 0; s2 < 12; s2++) st.mem.w8(c + 0x40 + s2, (s2 + k) % 3 === 0 ? 0 : (s2 * 23 + k * 41) % 0xff + 1);
        st.mem.w8(c + 0x3f, [0, 0x40, 0x81, 0x02, 0x10, 0][k % 6]);
        k++;
      });
    });
    // the commands the image keeps: cast / use with an unable member wait again; equip, discard, gather, remove, share, trade start the image
    play(122, 3, [K(0x31, 3), K(0x43), K(0x55), K(0x45, 2), K(0x1b), K(0x1b), K(0x1b)], st => st.mem.w8(st.mem.r16(0x3ca8) + 0x3f, 1));
    for (const c of [0x43, 0x44, 0x47, 0x52, 0x53, 0x54, 0x55]) play(123 + c, 1, [K(0x32, 3), K(c, 2), K(0x1b), K(0x1b), K(0x1b), K(0x1b)]);
  });
  it('a run the image refuses (unmodelled code at a handed-off entry): both paths go back to the state before the key (explore, or the sheet\'s wait)', () => {
    // `mov ss, ax` (8E D0) at the sheet's discard 0x7428 and at the trap 0x3749: the interpreter refuses it (test only; the user's image is not touched)
    const bad = (st: Mm1State) => { for (const a of [0x7428, 0x3749]) { st.mem.cs[a] = 0x8e; st.mem.cs[a + 1] = 0xd0; } };
    const { a, events } = play(130, 1, [K(0x31, 3), K(0x44, 5), K(0x58), K(0x44, 2), K(0x1b), K(0x56, 1)], bad);
    expect(a.mode).toBe('event');
    expect(events.filter(e => e === 'unmodelled').length).toBe(2);
    const t = play(131, { screen: 9 }, [{ kind: 'goto', x: 4, y: 14, facing: 2 }, K(0x42, 3), K(0x56, 2)], st => {
      bad(st); for (const o of [0x1e, 0x1f, 0x20]) od(st, o, 1); od(st, 0x2d, 0); od(st, 0x30, 0);
    });
    expect(t.events).toContain('unmodelled');
  });
  it.runIf(have)('every branch of the ported handlers was taken by the tests above (run the file whole)', () => {
    for (const k of ['bash', 'bashDoor', 'bashOpen', 'doorTrap', 'unlock', 'unlockDoor', 'unlockOpen', 'unlockFail', 'unlockUnable', 'order', 'protect', 'rest', 'restNo', 'okrest', 'restAmbush', 'restAge', 'restHang', 'restOld', 'restDiseased'])
      expect(mlCover[k] ?? 0, k).toBeGreaterThan(0);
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
