/**
 * The town services (services.ts, P4 eleventh piece) against the same engine running them from the image (`mm1Oracle.image`): each town's training,
 * food, temple, blacksmith and tavern square and the statues, entered from the special cell's own question, then the service's keys, with the members'
 * state steered so every branch is taken; command by command: events, memory, video, frames, the view, the key wait, the sound clock relative to the
 * start. Saves at the services' waits load on both paths. Needs the user's files; skips without them.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Mm1Engine, type Mm1Cmd, type Mm1State } from './engine';
import { have, W, withImage, digest, K, play } from './ml-parity';
import { svcCover, svcDbg, SVC_WAITS } from './services';

beforeEach(() => new Promise<void>(r => setImmediate(r)));
vi.setConfig({ testTimeout: 900000 });

const mem = (st: Mm1State, i: number) => st.mem.r16(0x3ca8 + 2 * i);
type F = Record<number, number>;
/** member i's bytes */
const set = (st: Mm1State, i: number, f: F) => { const p = mem(st, i); for (const [o, v] of Object.entries(f)) st.mem.w8(p + Number(o), v); };
const gold = (g: number): F => ({ 0x39: g & 0xff, 0x3a: (g >> 8) & 0xff, 0x3b: (g >> 16) & 0xff });
const xp = (x: number): F => ({ 0x27: x & 0xff, 0x28: (x >>> 8) & 0xff, 0x29: (x >>> 16) & 0xff, 0x2a: (x >>> 24) & 0xff });
const hp = (c: number, m: number): F => ({ 0x33: c & 0xff, 0x34: c >> 8, 0x35: m & 0xff, 0x36: m >> 8, 0x37: m & 0xff, 0x38: m >> 8 });
/** the squares (town, x, y, facing) from the event table (public/assets/mm1/dosega/data/ovr-events.json), in the engine's town numbering */
const SQ = {
  temple: [[1, 4, 1, 0], [2, 14, 6, 1], [3, 8, 11, 2]],
  blacks: [[1, 6, 5, 3], [2, 12, 13, 2], [3, 12, 12, 1]],
  food: [[1, 10, 5, 1], [2, 2, 11, 1], [3, 12, 14, 1]],
  training: [[1, 13, 11, 0], [2, 6, 13, 2], [3, 10, 11, 2]],
  tavern: [[1, 11, 14, 1], [2, 0, 6, 3], [3, 8, 5, 1]],
  statue: [[1, 7, 1, 0], [1, 0, 2, 3], [1, 0, 4, 3], [1, 2, 4, 1], [1, 0, 6, 3], [1, 0, 9, 2], [1, 10, 12, 1], [1, 14, 14, 3]],
} as const;
/** into service `s` at its `k`-th square, then `keys` */
function visit(seed: number, s: keyof typeof SQ, k: number, keys: Mm1Cmd[], prep?: (st: Mm1State) => void) {
  const [town, x, y, facing] = SQ[s][k];
  return play(seed, town, [{ kind: 'goto', x, y, facing }, K(0x59, 2), ...keys], prep);
}
const ESC = K(0x1b);

describe.skipIf(!have)('the town services as TypeScript equal the image run', () => {
  it('training: the experience shown, eligible or not, the fee, the level up by class / endurance / level, the spell levels', () => {
    let s = 800;
    for (let k = 0; k < 3; k++) visit(s++, 'training', k, [K(0x30), K(0x37), K(0x32), K(0x47), K(0x31), K(0x41), ESC]);
    // every class (0..7) at levels around the spell steps, endurance from 3 to 45, the fee rows (level 0..9), the level cap (200)
    const lv = [0, 1, 2, 4, 6, 8, 10, 12, 199, 200];
    let j = 0;
    for (const cls of [0, 1, 2, 3, 4, 5, 6, 7]) {
      for (const e of [3, 6, 8, 10, 14, 16, 18, 20, 22, 25, 28, 31, 36, 45]) {
        const l = lv[j++ % lv.length];
        visit(s++, 'training', j % 3, [K(0x41, j % 7), K(0x41), ESC], st => set(st, 0, { 0x14: cls, 0x1b: e, 0x23: l, 0x24: l, 0x25: 218 + (j % 4), 0x3f: 0, ...xp(0xffffffff), ...gold(0x50000), ...hp(30, 40) }));
      }
    }
    // the experience just short / equal / over; no gold; not well
    for (const x of [0, 1999, 2000, 2001, 0x10000]) visit(s++, 'training', 0, [K(0x41), ESC], st => set(st, 0, { 0x14: 1, 0x23: 1, 0x24: 1, ...xp(x), ...gold(5000) }));
    visit(s++, 'training', 1, [K(0x41), ESC], st => set(st, 0, { 0x14: 2, 0x23: 3, ...xp(0xfffff), ...gold(0) }));
    visit(s++, 'training', 2, [K(0x41), ESC], st => set(st, 0, { 0x14: 2, 0x23: 3, ...xp(0xfffff), ...gold(90000), 0x3f: 0x40 }));
  });
  it('food: Y with members who can and cannot pay, N, other keys', () => {
    let s = 900;
    for (let k = 0; k < 3; k++) {
      visit(s++, 'food', k, [K(0x41), K(0x59)], st => { set(st, 0, gold(0)); set(st, 1, gold(1000)); set(st, 2, gold(3)); });
      visit(s++, 'food', k, [K(0x4e)]);
    }
    visit(s++, 'food', 0, [K(0x59)], st => { for (let i = 0; i < 6; i++) set(st, i, gold(0)); });
    play(s++, { town: 1, party: [0] }, [{ kind: 'goto', x: 10, y: 5, facing: 1 }, K(0x59, 2), K(0x59)]);
  });
  it('the temple: every member state and price, heal / uncurse / realign / donate with and without gold, the blessing', () => {
    let s = 1000;
    const cursed = [25, 42, 45, 85, 110, 147];     // getinfo's DS:0x3CEA = 0xFF (found by a TS-path search, compared on both paths here)
    for (const [k, f] of [
      [0, { 0x3f: 0xff, 0x1b: 5, ...gold(90000) }], [1, { 0x3f: 0xff, 0x1b: 0, ...gold(90000) }], [2, { 0x3f: 0x80, ...gold(90000) }], [0, { 0x3f: 0x02, ...gold(90000) }],
      [1, { 0x3f: 0, ...hp(3, 40), ...gold(90000) }], [2, { 0x3f: 0, ...hp(40, 40), ...gold(90000) }], [0, { 0x3f: 0x80, ...gold(0) }], [1, { 0x3f: 0, ...hp(40, 40), ...gold(0) }],
    ] as [number, F][]) {
      visit(s++, 'temple', k, [K(0x41), K(0x42), K(0x43), K(0x44, 2), K(0x44, 5), K(0x47), K(0x32), K(0x30), K(0x37), K(0x45), ESC], st => {
        set(st, 0, { ...f, 0x11: 1, 0x12: 2, 0x40: cursed[s % 6], 0x41: 3, 0x42: 0 });
        set(st, 1, { 0x11: 2, 0x12: 2 });
      });
    }
    // the blessing (random(15) = 10): the polls at D found by a TS-path search
    for (const p of [0, 6]) visit(s++, 'temple', 0, [K(0x44, p), ESC], st => set(st, 0, gold(5000)));
    visit(s++, 'temple', 0, [K(0x41), K(0x42), K(0x43), ESC], st => set(st, 0, { 0x3f: 0, ...hp(40, 40), 0x11: 1, 0x12: 1, 0x40: 0, 0x41: 0, ...gold(50) }));
  });
  it('the blacksmith: the three lists, buy, a full pack, no gold, sell with and without charges, the class mark', () => {
    let s = 1100;
    for (let k = 0; k < 3; k++) {
      for (const cls of [0, 1, 3, 6, 7]) {
        visit(s++, 'blacks', k, [K(0x41), K(0x40), K(0x47), K(0x41, 2), K(0x42), ESC, K(0x42), K(0x43), ESC, K(0x43), K(0x46), ESC, K(0x44), K(0x41), K(0x43), K(0x47), ESC, K(0x30), K(0x47), ESC],
          st => set(st, 0, { 0x14: cls, ...gold(cls === 7 ? 3 : 60000), 0x46: 0, 0x47: 20, 0x48: 0, 0x49: 100, 0x4a: 0, 0x4b: 0, 0x53: 0, 0x55: 4 }));
      }
    }
    visit(s++, 'blacks', 0, [K(0x41), K(0x41), ESC, ESC], st => set(st, 0, { ...gold(60000), 0x46: 1, 0x47: 2, 0x48: 3, 0x49: 4, 0x4a: 5, 0x4b: 6 }));
    visit(s++, 'blacks', 1, [K(0x44), K(0x46), K(0x41), K(0x41), K(0x41), ESC, ESC], st => set(st, 0, { 0x46: 0x60, 0x47: 0x9c, 0x48: 0, 0x49: 0, 0x4a: 0, 0x4b: 0, 0x52: 0, 0x53: 5 }));
    visit(s++, 'blacks', 2, [K(0x32), K(0x37), K(0x44), K(0x42), ESC, ESC]);
    // a charged kind with no charges left sells at a quarter (ids found by a TS-path search; compared on both paths here)
    visit(s++, 'blacks', 0, [K(0x44), K(0x42), K(0x41), ESC, ESC], st => set(st, 0, { 0x46: 24, 0x47: 30, 0x48: 24, 0x52: 0, 0x53: 0, 0x54: 3 }));
  });
  it('the tavern: drinks to drunk, tips, the rumour once and again, not well, members', () => {
    let s = 1200;
    for (let k = 0; k < 3; k++) {
      for (const p of [0, 3, 7]) {
        visit(s++, 'tavern', k, [K(0x42), K(0x41), K(0x41), K(0x42, p), K(0x41, p), K(0x41, p + 1), K(0x41, p + 2), K(0x42, p), K(0x42, p + 1), K(0x43, p), K(0x43, p), K(0x32), K(0x41), K(0x47), K(0x30), K(0x37), K(0x44), ESC],
          st => { set(st, 0, { ...gold(500), 0x1c: 3, 0x3f: 0 }); set(st, 1, { 0x3f: 0x01, ...gold(10) }); st.mem.w8(0xda6, 0); });
      }
    }
    visit(s++, 'tavern', 0, [K(0x41), ESC], st => set(st, 0, gold(0)));
    for (let p = 0; p < 6; p++) visit(s++, 'tavern', 1, [K(0x43, p), ESC], st => st.mem.w8(0xda6, 0));
    visit(s++, 'tavern', 2, [K(0x41), K(0x41), K(0x41), K(0x41), ESC], st => set(st, 0, { ...gold(50), 0x1c: 1, 0x3f: 0x80 }));
  });
  it('the statues: each square, any key', () => {
    let s = 1300;
    for (let k = 0; k < SQ.statue.length; k++) visit(s++, 'statue', k, [K(0x59, 2), K(0x41)]);
  });
  it('saves at a service\'s waits load on both paths and play on equally', () => {
    for (const [seed, sv, keys] of [[1400, 'temple', []], [1401, 'blacks', [K(0x41)]], [1402, 'tavern', []], [1403, 'training', []]] as [number, keyof typeof SQ, Mm1Cmd[]][]) {
      const { a, b } = visit(seed, sv, 0, keys);
      expect(Object.values(SVC_WAITS)).toContain(a.event?.waitAt);
      const x = Mm1Engine.restore(W(), Mm1Engine.save(a)), y = withImage(() => Mm1Engine.restore(W(), Mm1Engine.save(b)));
      for (const k of [K(0x47), K(0x41), ESC, ESC]) {
        const ex = Mm1Engine.step(x, [k]), ey = withImage(() => Mm1Engine.step(y, [k]));
        expect(JSON.stringify(ex)).toBe(JSON.stringify(ey));
        expect(digest(x)).toEqual(digest(y));
      }
    }
  });
  it('null control: one instruction more in a block is caught', () => {
    svcDbg.extra = a => (a === 0x1e7d ? 1 : 0);
    try { expect(() => visit(1500, 'food', 0, [K(0x59)])).toThrow(); } finally { svcDbg.extra = undefined; }
  });
  it('every service and branch was taken (run the file whole)', () => {
    console.log('services', JSON.stringify(svcCover));
    for (const k of ['1b08', '1df3', '1f2d', '2196', '2544', '276c', 'out', 'pick', 'gather', 'noGold', 'packFull', 'foodYes', 'foodNo', 'foodShort', 'trainCond', 'trained',
      'trainHp1', 'trainSpell', 'trainMax', 'trainNeedXp', 'healed', 'healedEradicated', 'uncursed', 'realigned', 'donated', 'blessed', 'tplEradicated', 'tplDead', 'tplCond',
      'tplHurt', 'tplCursed', 'tplAlign', 'markNo', 'bought', 'sold', 'sellQuarter', 'drink', 'drunk', 'tipDry', 'tipNone', 'tip', 'rumour', 'rumourAgain', 'tavNotWell'])
      expect(svcCover[k] ?? 0, k).toBeGreaterThan(0);
  });
});
