/**
 * A spell's handler outside combat (cast.ts, P4 tenth piece) against the same engine running it from the image (`mm1Oracle.image`): from the character
 * sheet's C (level, number, target or Enter) every handler a cast outside combat reaches, with the target's state, the screen's data and the keys of the
 * handlers that ask, steered so each branch is taken; command by command: events, memory, video, frames, the view, the key wait, the sound clock relative
 * to the start. Saves at the handlers' waits load on both paths. Needs the user's files; skips without them.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Mm1Engine, type Mm1Cmd, type Mm1State } from './engine';
import { have, W, withImage, digest, K, play } from './ml-parity';
import { castCover, CAST_WAITS } from './cast';

beforeEach(() => new Promise<void>(r => setImmediate(r)));
vi.setConfig({ testTimeout: 900000 });

const od = (st: Mm1State, o: number, v: number) => st.mem.w8(st.mem.r16(0x132) + o, v);
const mem = (st: Mm1State, i: number) => st.mem.r16(0x3ca8 + 2 * i);
/** the spell's index -> (level 1..7, number 1..8) on its list (cleric from 0, sorcerer from 0x2F: 8 a level up to 4, then 5) */
function where(ix: number): { sorc: boolean; lv: number; n: number } {
  const sorc = ix >= 0x2f, k = sorc ? ix - 0x2f : ix;
  const lv = k < 32 ? (k >> 3) : 4 + Math.floor((k - 32) / 5), n = k < 32 ? (k & 7) : (k - 32) % 5;
  return { sorc, lv: lv + 1, n: n + 1 };
}
/** member 1 casts spell `ix` (spell level 7, spell points, gems, the class of its list); `tgt` = the target's digit (or Enter), `then` = the handler's keys */
function cast(ix: number, then: Mm1Cmd[], tgt?: number, polls = 2): { keys: Mm1Cmd[]; prep: (st: Mm1State) => void } {
  const w = where(ix);
  const keys = [K(0x31, 3), K(0x43, 2), K(0x30 + w.lv, 1), K(0x30 + w.n, 4), tgt === undefined ? K(0x0d, polls) : K(tgt, polls), ...then, K(0x1b, 1), K(0x1b), K(0x1b)];
  const prep = (st: Mm1State) => {
    const c = mem(st, 0);
    st.mem.w8(c + 0x14, w.sorc ? 3 : 2); st.mem.w8(c + 0x30, 7); st.mem.w8(c + 0x2b, 250); st.mem.w8(c + 0x2c, 0); st.mem.w8(c + 0x31, 200); st.mem.w8(c + 0x32, 0);
    st.mem.w8(c + 0x24, 9); st.mem.w8(c + 0x3f, 0);
  };
  return { keys, prep };
}
function run(seed: number, town: number, ix: number, then: Mm1Cmd[] = [], tgt?: number, more?: (st: Mm1State) => void, polls?: number) {
  const c = cast(ix, then, tgt, polls);
  return play(seed, town, c.keys, st => { c.prep(st); more?.(st); });
}

describe.skipIf(!have)('a spell\'s handler as TypeScript equals the image run', () => {
  it('the spells without a question: heal, protections, counters, light, food, cures, the party flags', () => {
    let s = 300;
    for (const ix of [0x04, 0x06, 0x0b, 0x0c, 0x0d, 0x10, 0x13, 0x16, 0x17, 0x1a, 0x1b, 0x2c, 0x33, 0x34, 0x3b, 0x4b, 0x4c, 0x57]) run(s++, 1 + (s % 3), ix);
    // heal: under, at, over the maximum (the high byte's carry and its saturation), a dead target keeps its bit
    for (const [hp, mx] of [[1, 30], [29, 30], [250, 255], [0xfff0, 0xffff], [10, 5]]) {
      for (const ix of [0x03, 0x05, 0x08]) {
        run(s++, 1, ix, [], 0x32, st => { const t = mem(st, 1); st.mem.w8(t + 0x33, hp & 0xff); st.mem.w8(t + 0x34, hp >> 8); st.mem.w8(t + 0x37, mx & 0xff); st.mem.w8(t + 0x38, mx >> 8); st.mem.w8(t + 0x3f, 0x40); });
      }
    }
    // the caster's level 0 (random(10) 256 times) and a big level (the 0xFA cap)
    run(s++, 2, 0x05, [], 0x31, st => st.mem.w8(mem(st, 0) + 0x24, 0));
    run(s++, 2, 0x05, [], 0x31, st => st.mem.w8(mem(st, 0) + 0x24, 60));
    // food full; the cures on a dead target and a live one; a party of one (the unrolled loop)
    run(s++, 1, 0x10, [], undefined, st => st.mem.w8(mem(st, 0) + 0x3e, 0x28));
    for (const ix of [0x11, 0x12, 0x18, 0x19, 0x1c]) for (const c of [0x80, 0x7f]) run(s++, 3, ix, [], 0x32, st => st.mem.w8(mem(st, 1) + 0x3f, c));
    play(s++, { town: 2, party: [0] }, cast(0x16, []).keys, cast(0x16, []).prep);
  });
  it('raise, cure, age and rejuvenate: every outcome of their rolls and states', () => {
    let s = 400;
    // the rolls come from the poll counters at the last key (found by a TS-path search): raise 0 / 1 succeed, 8 eradicates, 2 fails
    for (const c of [0xff, 0x80, 0xc0, 0xe0, 0x40]) for (const p of [0, 2, 8]) run(s++, 1, 0x26, [], 0x32, st => st.mem.w8(mem(st, 1) + 0x3f, c), p);
    for (const c of [0xff, 0xa0, 0xe0, 0x20]) run(s++, 2, 0x28, [], 0x32, st => st.mem.w8(mem(st, 1) + 0x3f, c));
    for (const [c, hp] of [[0x80, 5], [0x40, 0], [0x02, 0x100], [0x01, 7]]) run(s++, 3, 0x23, [], 0x32, st => { const t = mem(st, 1); st.mem.w8(t + 0x3f, c); st.mem.w8(t + 0x33, hp & 0xff); st.mem.w8(t + 0x34, hp >> 8); });
    for (const [a, b] of [[9, 9], [3, 9], [8, 9], [0, 0xff]]) run(s++, 1, 0x24, [], 0x32, st => { const t = mem(st, 1); st.mem.w8(t + 0x24, a); st.mem.w8(t + 0x23, b); });
    for (const age of [20, 25, 60, 195, 250, 5]) for (const p of [0, 1, 3]) run(s++, 1, 0x27, [], 0x32, st => st.mem.w8(mem(st, 1) + 0x25, age), p);
    for (const [c, age, e] of [[0x80, 30, 5], [0xff, 30, 5], [0xff, 250, 1], [0xff, 195, 0], [0xff, 40, 9], [0xff, 41, 10]]) {
      for (const p of [0, 2]) run(s++, 1, 0x2d, [], 0x32, st => { const t = mem(st, 1); st.mem.w8(t + 0x3f, c); st.mem.w8(t + 0x25, age); st.mem.w8(t + 0x1b, e); }, p);
    }
  });
  it('dispel, rest, etherealize, surface, the fixed teleport, through the wall', () => {
    let s = 500;
    for (const ix of [0x21, 0x50]) for (const v of [0, 50, 101]) run(s++, 1 + (s % 3), ix, [], undefined, st => { od(st, 0x26, v); for (let i = 0; i < 19; i++) st.mem.w8(0x3c95 + i, i + 1); st.mem.w8(mem(st, 2) + 0x3f, 0x86); });
    run(s++, 1, 0x52, []);
    run(s++, 2, 0x52, [], undefined, st => st.mem.w8(0x3c10, st.mem.r8(0x3c10) | 8));
    run(s++, 1, 0x56, []);
    for (const f of [0, 4]) run(s++, 1, 0x1f, [], undefined, st => { od(st, 0x2e, f); od(st, 0x27, 1); od(st, 0x28, 0); od(st, 0x29, 1); od(st, 0x2a, 3); od(st, 0x2b, 4); });
    run(s++, 3, 0x59, []);
    // through: each facing, at the map's edges and inside, a wall ahead
    for (const [x, y, f] of [[0, 13, 0], [1, 11, 0], [0, 6, 1], [0, 8, 1], [0, 15, 2], [1, 13, 2], [2, 6, 3], [2, 8, 3], [5, 5, 0], [15, 3, 1]] as const) {
      play(s++, { screen: 20 }, [{ kind: 'goto', x, y, facing: f }, ...cast(0x3a, []).keys], cast(0x3a, []).prep);
    }
  });
  it('the spells that ask: town portal, astral, teleport, detect magic, location, recharge, duplicate (Esc, junk, every answer)', () => {
    let s = 600;
    run(s++, 1, 0x29, [K(0x30), K(0x36), K(0x33, 2)]);
    run(s++, 2, 0x29, [K(0x1b)]);
    run(s++, 3, 0x29, [K(0x35, 1)], undefined, st => od(st, 0x2e, 8));
    for (const [l, n] of [[0x41, 0x31], [0x45, 0x34], [0x43, 0x32]]) {
      run(s++, 1, 0x40, [K(0x40), K(0x46), K(l, 2), K(0x30), K(0x35), K(n), K(0x41), K(0x0d, 3)], undefined, st => od(st, 0, 0x80));
    }
    run(s++, 1, 0x40, [K(0x42), K(0x1b), K(0x41), K(0x32), K(0x1b), K(0x1b)], undefined, st => od(st, 0, 0x80));
    run(s++, 1, 0x40, [], undefined, st => od(st, 0, 0));
    for (const [d, n] of [[0x4e, 0x37], [0x45, 0x39], [0x53, 0x33], [0x57, 0x38], [0x4e, 0x30], [0x53, 0x30]]) run(s++, 1 + (s % 3), 0x53, [K(0x41), K(d, 2), K(0x2f), K(0x3a), K(n), K(0x41), K(0x0d, 2)]);
    run(s++, 2, 0x53, [K(0x4e), K(0x1b), K(0x45), K(0x31), K(0x1b), K(0x1b)]);
    run(s++, 3, 0x53, [K(0x57), K(0x32), K(0x0d)], undefined, st => od(st, 0x2e, 2));
    // detect magic: packs of 0..6 items across the id ranges (the yes / no table), the ten-column wrap
    for (let k = 0; k < 4; k++) {
      run(s++, 1, 0x30, [K(0x41, 3)], undefined, st => {
        const c = mem(st, 0), ids = [[0x0b, 0x0c, 0x3d, 0x41, 0x42, 0x56], [0x5c, 0x5d, 0x79, 0x7f, 0x80, 0x9c], [0x9d, 0x9e, 0xfe, 0xff, 0, 0], [0, 0, 0, 0, 0, 0]][k];
        for (let i = 0; i < 6; i++) { st.mem.w8(c + 0x46 + i, ids[i]); st.mem.w8(c + 0x52 + i, i * 7); }
      });
    }
    // location: each kind of getod(0x25), facings
    for (const [a, f] of [[0, 0], [0xff, 1], [0xfe, 2], [0x80, 3], [3, 0], [1, 2]]) run(s++, 1 + (s % 3), 0x35, [K(0x41), K(0x1b, 2)], undefined, st => { od(st, 0x25, a); st.mem.w8(0x3c3d, [0xc0, 0x30, 0x0c, 0x03][f]); });
    // recharge and duplicate: Esc, junk, letters past the pack, an empty pack, charges, a full pack
    for (const ix of [0x58, 0x5a]) {
      run(s++, 1, ix, [K(0x1b)]);
      // the 1-in-100 roll that destroys the item (polls found by a TS-path search)
      run(s++, 1, ix, [K(0x41, 91)], undefined, st => { const c = mem(st, 0); st.mem.w8(c + 0x46, 20); st.mem.w8(c + 0x52, 3); st.mem.w8(c + 0x31, 250); });
      for (let k = 0; k < 6; k++) {
        run(s++, 1, ix, [K(0x40), K(0x47), K(0x46), K(0x41 + k, [0, 91, 2, 219, 1, 5][k])], undefined, st => {
          const c = mem(st, 0);
          for (let i = 0; i < 6; i++) { st.mem.w8(c + 0x46 + i, i < 3 + (k % 4) ? [20, 0xe5, 0xe6, 60, 100, 9][(i + k) % 6] : 0); st.mem.w8(c + 0x52 + i, k === 2 ? 0 : 3 + i); }
          if (ix === 0x5a) st.mem.w8(c + 0x31, 250);
        });
      }
    }
  });
  it('saves at a handler\'s waits load on both paths and play on equally', () => {
    for (const [seed, ix, then] of [[700, 0x29, []], [701, 0x53, [K(0x4e)]], [702, 0x35, []]] as [number, number, Mm1Cmd[]][]) {
      const c = cast(ix, then);
      const keys = c.keys.slice(0, 5 + then.length);
      const { a, b } = play(seed, 1, keys, c.prep);
      expect(Object.values(CAST_WAITS)).toContain(a.event?.waitAt);
      const x = Mm1Engine.restore(W(), Mm1Engine.save(a)), y = withImage(() => Mm1Engine.restore(W(), Mm1Engine.save(b)));
      for (const k of [K(0x32, 2), K(0x0d), K(0x1b), K(0x1b), K(0x1b)]) {
        const ex = Mm1Engine.step(x, [k]), ey = withImage(() => Mm1Engine.step(y, [k]));
        expect(JSON.stringify(ex)).toBe(JSON.stringify(ey));
        expect(digest(x)).toEqual(digest(y));
      }
    }
  });
  it('every handler and branch was taken (run the file whole)', () => {
    console.log('cast handlers', JSON.stringify(castCover));
    for (const k of ['8a74', '8b27', '8b33', '8b6b', '8b63', '8b7b', '8b8b', '8b9b', '8bdb', '8bf5', '8c0e', '8c27', '8c33', '8c77', '8c7c', '8c95', '8bab', '8bbb', '8cae', '8cc3',
      '8d11', '8d9f', '8de4', '8e3a', '8ea3', '8ef8', '8f28', '8f91', '8fa9', '9017', '910f', '911c', '927a', '9321', '932e', '9403', '9410', '941d', '942e', '9539', '8bcb',
      '9545', '9603', '9625', 'fail', 'healMax', 'healCap', 'curedZero', 'restoreFull', 'eradicated', 'raised', 'aged', 'rejuvenated', 'dispelled', 'portal', 'magicNo',
      'magicYes', 'locSurface', 'locFF', 'locLevel', 'locOrigin', 'thruN', 'thruE', 'thruS', 'thruW', 'astral', 'teleport', 'rechargeLost', 'recharged', 'duplicateLost', 'duplicated'])
      expect(castCover[k] ?? 0, k).toBeGreaterThan(0);
  });
});
