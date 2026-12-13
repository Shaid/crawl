/**
 * `stclr` 0x11D3, `encountr` 0x45FD and the door trap 0x3749 as TypeScript (arrival.ts) against the image (`mm1Oracle.image`), command by command, the
 * hand-over to the battle driver included (both paths stop at `encounter` 0x2F87 and start the driver from the same state). Needs the user's files.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Mm1Engine, mm1Oracle, type Mm1Cmd, type Mm1State } from './engine';
import { W, have, withImage, digest, clock, K, play } from './ml-parity';
import { arrCover, arrDbg } from './arrival';

// audit 2026-12-13: each case runs the image and the ports side by side (6-11 s on a shared machine); the 5 s default timed out under the full suite
vi.setConfig({ testTimeout: 120000 });

// a macrotask before each test: the worker answers vitest's RPC between long synchronous tests (else `Timeout calling "onTaskUpdate"` once a
// file's consecutive synchronous tests pass 60 s; port-parity.test reproduced it alone)
beforeEach(() => new Promise<void>(r => setImmediate(r)));

const od = (st: Mm1State, o: number, v: number) => st.mem.w8(st.mem.r16(0x132) + o, v);
const each = (st: Mm1State, f: (c: number, i: number) => void) => { for (let i = 0; i < st.mem.r8(0x3bc0); i++) f(st.mem.r16(0x3ca8 + 2 * i), i); };

/** both paths, compared after every command, the command that hands over to the battle driver included */
function deep(seed: number, o: Parameters<typeof Mm1Engine.newGame>[2], cmds: Mm1Cmd[], prep?: (st: Mm1State) => void) {
  const a = Mm1Engine.newGame(W(), seed, o), b = withImage(() => Mm1Engine.newGame(W(), seed, o));
  if (prep) { prep(a); prep(b); }
  const d0 = clock(a) - clock(b);
  let fights = 0;
  for (const [i, c] of cmds.entries()) {
    const ea = Mm1Engine.step(a, [c]);
    mm1Oracle.encStop = true;
    let eb; try { eb = withImage(() => Mm1Engine.step(b, [c])); } finally { mm1Oracle.encStop = false; }
    expect(JSON.stringify(ea), `seed ${seed} events at ${i}`).toBe(JSON.stringify(eb));
    expect(digest(a), `seed ${seed} state at ${i}`).toEqual(digest(b));
    expect(Math.abs(clock(a) - clock(b) - d0), `seed ${seed} clock at ${i}`).toBeLessThan(1);
    expect(JSON.stringify(a.clips?.plays ?? []), `seed ${seed} sounds at ${i}`).toBe(JSON.stringify(b.clips?.plays ?? []));
    if (a.mode === 'greeting' || a.mode === 'battle') { fights++; break; }
  }
  return { a, fights };
}

describe.runIf(have)('the arrival tail, the encounter entry and the door trap as TypeScript equal the image run', () => {
  it('stclr: the wandering flag after a step and after a refused step (pblanks) goes to encountr and the battle driver at the same state and clock', () => {
    let n = 0;
    for (const [seed, town] of [[301, 1], [302, 2], [303, 3], [304, 4]] as const) {
      n += deep(seed, { town }, [{ kind: 'move', dir: 'forward', polls: 3 }], st => st.mem.w8(0x3c18, 1)).fights;
      n += deep(seed + 10, { town }, [K(0xcb, 2), K(0xcb, 2), { kind: 'move', dir: 'forward', polls: 5 }, { kind: 'move', dir: 'forward', polls: 5 }, { kind: 'move', dir: 'forward', polls: 5 }], st => st.mem.w8(0x3c18, 1)).fights;
    }
    expect(n).toBeGreaterThan(2);
    expect(arrCover.wander ?? 0).toBeGreaterThan(0);
  });
  it('encountr from rest\'s ambush: the same state at the hand-over', () => {
    let n = 0;
    for (let s = 0; s < 6; s++) n += deep(320 + s, { town: 1 + (s % 5) }, [K(0x52, 3), K(0x59, 2 + s)], st => od(st, 0x2c, 1)).fights;
    expect(n).toBeGreaterThan(0);
  });
  it('the door trap: every level class, the protection and resistance rolls, the saving roll, down, dead, the condition, the whole party down', async () => {
    const at: Mm1Cmd = { kind: 'goto', x: 4, y: 14, facing: 2 };
    const door = (lv: number, f?: (st: Mm1State) => void) => (st: Mm1State) => {
      for (const o of [0x1e, 0x1f, 0x20]) od(st, o, 1);
      od(st, 0x2d, 1); od(st, 0x30, 0); od(st, 0x31, lv);
      f?.(st);
    };
    const cases: [number, ((st: Mm1State) => void) | undefined][] = [
      [0, undefined], [1, undefined], [2, undefined], [3, undefined], [5, undefined], [6, undefined], [9, undefined], [10, undefined], [14, undefined], [255, undefined],
      // the party's protections (DS:0x3C95..) at 100: the halving roll always wins
      [3, st => { for (let q = 0; q < 8; q++) st.mem.w8(0x3c95 + q, 100); }],
      [7, st => { for (let q = 0; q < 8; q++) st.mem.w8(0x3c95 + q, 100); }],
      // low hit points (down), a member down already (killed), one dead, the endurance at 0 (no saving roll), resistances at 100
      [12, st => each(st, (c, i) => { st.mem.w8(c + 0x33, 1 + i); st.mem.w8(c + 0x34, 0); })],
      [12, st => each(st, (c, i) => { if (i === 1) st.mem.w8(c + 0x3f, 0x40); if (i === 2) st.mem.w8(c + 0x3f, 0x80); })],
      [12, st => each(st, c => { st.mem.w8(c + 0x22, 0); st.mem.w8(c + 0x24, 0); })],
      [8, st => each(st, c => { for (let q = 0x26; q < 0x2e; q++) st.mem.w8(c + q, 100); })],
      [12, st => each(st, c => { for (let q = 0x26; q < 0x2e; q++) st.mem.w8(c + q, 100); st.mem.w8(c + 0x22, 0); st.mem.w8(c + 0x24, 0); })],
      // the whole party at 1 hit point: everyone down, `chkall` -> the death screen
      [255, st => each(st, c => { st.mem.w8(c + 0x33, 1); st.mem.w8(c + 0x34, 0); st.mem.w8(c + 0x22, 0); st.mem.w8(c + 0x24, 0); })],
    ];
    for (const [i, [lv, f]] of cases.entries()) {
      await new Promise<void>(r => setImmediate(r));
      for (let k = 0; k < 3; k++) {
        play(400 + 10 * i + k, { screen: 9 }, [at, K(0x42, 2 + k), K(0x41, 1 + k), K(0x1b), K(0x0d, 1)], door(lv, f));
        play(600 + 10 * i + k, { screen: 9 }, [at, K(0x55, 2 + k), K(0x31, k), K(0x1b), K(0x0d)], door(lv, f));
      }
    }
    console.log('arrival branches', JSON.stringify(arrCover));
  }, 600_000);
  // 'trapVictim' is not reachable: 0x3EA9 compares the member pointer's low byte with the victim's high byte, and no party copy (DS:0x45FC + 0x80 x i) has equal bytes
  it.runIf(have)('every branch of arrival.ts was taken (run the file whole)', () => {
    for (const k of ['wander', 'idle', 'encountr', 'special', 'trap', 'trapDead', 'trapProtected', 'trapResisted', 'trapSaved', 'trapDown', 'trapKilled', 'trapAlreadyDead', 'trapCondition', 'trapConditionHp'])
      expect(arrCover[k] ?? 0, k).toBeGreaterThan(0);
  });
  it('null control: one more instruction counted in the trap\'s member loop changes the clock against the image path, the memory stays equal', () => {
    const at: Mm1Cmd = { kind: 'goto', x: 4, y: 14, facing: 2 };
    const prep = (st: Mm1State) => { for (const o of [0x1e, 0x1f, 0x20]) od(st, o, 1); od(st, 0x2d, 1); od(st, 0x30, 0); od(st, 0x31, 3); };
    const a = Mm1Engine.newGame(W(), 700, { screen: 9 }), b = withImage(() => Mm1Engine.newGame(W(), 700, { screen: 9 }));
    prep(a); prep(b);
    const d0 = clock(a) - clock(b), t0 = arrCover.trap ?? 0;
    arrDbg.extra = { at: 0x3e8a, n: 1 };
    try { for (const c of [at, K(0x42, 2), K(0x41, 1)]) { Mm1Engine.step(a, [c]); withImage(() => Mm1Engine.step(b, [c])); } } finally { arrDbg.extra = undefined; }
    expect(arrCover.trap ?? 0).toBeGreaterThan(t0);
    expect(digest(a).ds).toBe(digest(b).ds);
    expect(Math.abs(clock(a) - clock(b) - d0)).toBeGreaterThan(1);
  });
});
