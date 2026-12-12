/**
 * The character sheet's item commands (sheet-items.ts, P4 fourth piece) against the image run (`mm1Oracle.image`): discard, gather, share, equip, remove, trade
 * (the member pick, the typed amount), use, cast (up to a spell's handler, which stays the image's), command by command with the clock exact. Item records,
 * members and their kit are set in memory by each case (test data, not the game's). Needs the user's files; skips without them.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Mm1Engine, type Mm1Cmd, type Mm1State } from './engine';
import { have, W, withImage, digest, K, play } from './ml-parity';
import { itemCover, ITEM_WAITS } from './sheet-items';

// a macrotask before each test: the worker answers vitest's RPC between long synchronous tests (else `Timeout calling "onTaskUpdate"` once a
// file's consecutive synchronous tests pass 60 s; port-parity.test reproduced it alone)
beforeEach(() => new Promise<void>(r => setImmediate(r)));

vi.setConfig({ testTimeout: 900000 });
/** let the worker's RPC run between long synchronous cases */
const tick = () => new Promise(r => setTimeout(r, 0));

describe.skipIf(!have)('the sheet\'s item commands as TypeScript equal the image run', () => {
  // ---- the sheet's item commands (sheet-items.ts) ----
  /** item `id`'s record (DS:0x917A / 0x9972, 0x18 bytes): bytes 0x0E.. = class bits, special, amount, use, use value, .., damage / armour (test data, not the game's) */
  const rec = (id: number) => (id < 0x56 ? 0x917a + 0x18 * (id - 1) : 0x9972 + 0x18 * (id - 0x56)) & 0xffff;
  const item = (st: Mm1State, id: number, b: { cls?: number; sp?: number; n?: number; use?: number; v?: number; d1?: number; d2?: number }) => {
    const r = rec(id);
    st.mem.w8(r + 0x0e, b.cls ?? 0); st.mem.w8(r + 0x0f, b.sp ?? 0); st.mem.w8(r + 0x10, b.n ?? 0); st.mem.w8(r + 0x11, b.use ?? 0); st.mem.w8(r + 0x12, b.v ?? 0);
    st.mem.w8(r + 0x16, b.d1 ?? 3); st.mem.w8(r + 0x17, b.d2 ?? 4);
  };
  /** member `i`'s equipped (0x40..) and pack (0x46..) items and charges */
  const kit = (st: Mm1State, i: number, worn: number[], pack: number[], ch = 2) => {
    const c = st.mem.r16(0x3ca8 + 2 * i);
    for (let s = 0; s < 6; s++) { st.mem.w8(c + 0x40 + s, worn[s] ?? 0); st.mem.w8(c + 0x4c + s, worn[s] ? ch : 0); st.mem.w8(c + 0x46 + s, pack[s] ?? 0); st.mem.w8(c + 0x52 + s, pack[s] ? ch + s : 0); }
  };
  const mb = (st: Mm1State, i: number, o: number, v: number) => st.mem.w8(st.mem.r16(0x3ca8 + 2 * i) + o, v);
  const E = 0x1b;
  it('D discard, G gather and S share (gems, gold, food: carries, the 40-food limit, a saturated sum, the remainder of the division)', async () => {
    await tick();
    play(140, 1, [K(0x31, 3), K(0x44), K(0x58), K(0x47, 1), K(0x42), K(0x44, 9), K(0x46), K(0x44), K(0x41), K(0x44), K(E), K(E), K(E)], st => kit(st, 0, [], [5, 6, 0, 7, 0, 8]));
    // gather: gems with a carry, gold with carries into both upper bytes, food under 40; then over 40 (maxf) and a full byte
    play(141, 1, [K(0x32, 3), K(0x47), K(0x39), K(0x31, 2), K(0x47), K(0x32), K(0x47), K(0x33), K(0x47), K(E), K(E), K(E)], st => {
      for (let i = 0; i < 6; i++) { mb(st, i, 0x31, 0xf0 - i); mb(st, i, 0x32, i); mb(st, i, 0x39, 0xc0 + i); mb(st, i, 0x3a, 0xff - i); mb(st, i, 0x3b, i); mb(st, i, 0x3e, 6); }
    });
    play(142, 2, [K(0x31, 3), K(0x47), K(0x33), K(0x47), K(0x31), K(0x47), K(0x32), K(E), K(E)], st => {
      for (let i = 0; i < 6; i++) { mb(st, i, 0x3e, 9); mb(st, i, 0x32, 0x80); mb(st, i, 0x3b, 0x90); mb(st, i, 0x3a, 0xff); mb(st, i, 0x39, 0xff); }
    });
    play(143, 3, [K(0x31, 3), K(0x47), K(0x33), K(E), K(E)], st => { for (let i = 0; i < 6; i++) mb(st, i, 0x3e, 0x60); });
    // share: sums with carries, a remainder for the member; a party of one
    play(144, 1, [K(0x33, 3), K(0x53), K(0x58), K(0x31, 4), K(0x53), K(0x32), K(0x53), K(0x33), K(0x53), K(E), K(E), K(E)], st => {
      for (let i = 0; i < 6; i++) { mb(st, i, 0x31, 0xfd - 7 * i); mb(st, i, 0x32, 2 * i); mb(st, i, 0x39, 0xf1 + i); mb(st, i, 0x3a, 0xfe); mb(st, i, 0x3b, 0xff - i); mb(st, i, 0x3e, 7 + i); }
    });
    play(145, { town: 2, party: [0] }, [K(0x31, 3), K(0x53), K(0x31), K(0x53), K(0x32), K(0x47), K(0x33), K(E), K(E)], st => { mb(st, 0, 0x39, 0xff); mb(st, 0, 0x3a, 0xff); mb(st, 0, 0x3b, 0xff); mb(st, 0, 0x31, 0xff); mb(st, 0, 0x32, 0xff); });
  });
  it('E equip and R remove: every kind of item against what is worn, the class and alignment checks, a cursed item, full slots, the specials and the armour class', () => {
    const ids = [5, 6, 0x3e, 0x3f, 0x57, 0x58, 0x7a, 0x7b, 0x9d, 0x9e, 0xb0, 0xb1, 0xff];
    const base = (st: Mm1State) => { for (const id of ids) item(st, id, { sp: 0xff, d1: 2, d2: 5 }); };
    const base0 = (st: Mm1State) => { for (const id of ids) item(st, id, { sp: 0, d1: 2, d2: 5 }); };
    const keys = (n: number) => { const k: Mm1Cmd[] = [K(0x31, 3)]; for (let i = 0; i < n; i++) k.push(K(0x45), K(0x41 + (i % 6), i)); k.push(K(E), K(E)); return k; };
    // nothing worn: each kind goes on; then each kind against each kind worn
    play(150, 1, keys(6), st => { base(st); kit(st, 0, [], [5, 0x3e, 0x57, 0x7a, 0x9d, 0xb0]); });
    for (const [i, worn] of [[5], [0x3e], [0x57], [0x7a], [0x9d], [0xb0], [5, 0x57, 0x7b, 0x9e, 0xb1]].entries())
      play(151 + i, 1, keys(6), st => { base(st); kit(st, 0, worn, [6, 0x3f, 0x58, 0x7b, 0x9e, 0xb0]); });
    play(158, 1, [K(0x31, 3), K(0x45), K(0x41), K(E), K(E)], st => { base(st); kit(st, 0, [0x3e], [0x3f]); });
    // all six worn; the class bits (each class), alignments 1..3 and out of range, the special (cursed 1, a stat raised, 0xFF none), id 0xFF
    play(160, 1, keys(2), st => { base(st); kit(st, 0, [0xb1, 0xb1, 0xb1, 0xb1, 0xb1, 0xb1], [6, 0x3f]); });
    for (let c = 0; c <= 7; c++) play(161 + c, 1, keys(2), st => { base(st); item(st, 6, { cls: 0x3f, sp: 0xff }); kit(st, 0, [], [6, 0x7a]); mb(st, 0, 0x14, c); mb(st, 0, 0x12, (c % 4)); });
    play(170, 1, keys(3), st => { base(st); item(st, 6, { cls: 0x80, sp: 0xff }); item(st, 0x7a, { cls: 0xc0, sp: 0xff }); item(st, 0x9d, { cls: 0x40, sp: 0xff }); kit(st, 0, [], [6, 0x7a, 0x9d]); mb(st, 0, 0x12, 2); });
    play(171, 1, keys(4), st => { base(st); item(st, 6, { sp: 1 }); item(st, 0x7a, { sp: 0x18, n: 3 }); item(st, 0x9d, { sp: 0 }); kit(st, 0, [], [6, 0x7a, 0x9d, 0xff]); });
    // speeds across the armour-class table
    for (const [i, spd] of [3, 5, 7, 8, 10, 13, 15, 17, 19, 21, 25, 30, 35, 40].entries())
      play(172 + i, 2, keys(1), st => { base(st); kit(st, 0, [], [0x7a]); mb(st, 0, 0x1e, spd); mb(st, 0, 0x3c, i % 4); });
    // remove: each kind, a cursed one, a full pack, an item lowering the stat it raised (and below 0)
    const rk = (n: number) => { const k: Mm1Cmd[] = [K(0x31, 3)]; for (let i = 0; i < n; i++) k.push(K(0x52), K(i % 2 ? 0x32 : 0x31)); k.push(K(0x52), K(0x39), K(E), K(E), K(E)); return k; };
    play(190, 1, rk(5), st => { base0(st); item(st, 0x7a, { sp: 0x18, n: 200 }); kit(st, 0, [5, 0x3e, 0x57, 0x7a, 0x9d, 0xb0], []); mb(st, 0, 0x3c, 1); });
    play(191, 1, rk(2), st => { base0(st); item(st, 5, { sp: 0xff }); item(st, 0x3e, { sp: 0x18, n: 2 }); kit(st, 0, [5, 0x3e], [6, 6, 6, 6, 6]); });
    play(192, 1, rk(2), st => { base0(st); kit(st, 0, [5, 0x3e], [6, 6, 6, 6, 6, 6]); });
  });
  it('T trade: the member pick, gems / gold / food typed (digits, Backspace, five digits, Esc), too little, too much food, an item, a full pack, a party of one', () => {
    const d = (s: string) => [...s].map(c => K(c.charCodeAt(0)));
    play(200, 1, [K(0x31, 3), K(0x54), K(0x39), K(0x30), K(0x32), K(0x58), K(0x31), ...d('12'), K(0x08), ...d('3a'), K(0x0d), K(0x54), K(0x32), K(0x32), ...d('99999'), K(0x31), K(0x08), ...d('12345'), K(0x0d),
      K(0x54), K(E), K(0x54), K(0x33), K(E), K(0x54), K(0x33), K(0x33), K(E), K(0x54), K(0x32), K(0x33), ...d('1'), K(0x0d), K(E), K(E)],
    st => { mb(st, 0, 0x31, 0x40); mb(st, 0, 0x32, 1); mb(st, 0, 0x39, 0x50); mb(st, 0, 0x3a, 0xc3); mb(st, 0, 0x3b, 1); mb(st, 0, 0x3e, 30); mb(st, 1, 0x3e, 20); mb(st, 1, 0x31, 0xff); mb(st, 1, 0x39, 0xff); mb(st, 1, 0x3a, 0xff); });
    play(201, 2, [K(0x32, 3), K(0x54), K(0x31), K(0x31), ...d('300'), K(0x0d), K(0x54), K(0x31), K(0x31), ...d('65535'), K(0x0d), K(0x54), K(0x31), K(0x32), ...d('70000'), K(0x0d),
      K(0x54), K(0x31), K(0x33), ...d('1'), K(0x0d), K(0x54), K(0x31), K(0x32), ...d('100000'), K(0x1b), K(E), K(E)],
    st => { mb(st, 1, 0x31, 0x2c); mb(st, 1, 0x32, 1); mb(st, 1, 0x39, 0x70); mb(st, 1, 0x3a, 0x11); mb(st, 1, 0x3b, 1); mb(st, 1, 0x3e, 0); });
    play(202, 3, [K(0x31, 3), K(0x54), K(0x32), K(0x34), K(0x58), K(0x42), K(0x54), K(0x33), K(0x34), K(0x41), K(0x54), K(0x32), K(0x34), K(E), K(E), K(E)],
      st => { kit(st, 0, [], [5, 6, 7]); kit(st, 2, [], [5, 5, 5, 5, 5, 5]); });
    play(203, { town: 1, party: [0] }, [K(0x31, 3), K(0x54), K(0x41), K(E)]);
    // a gem trade whose low byte carries (the game's add loses the carry), food to exactly 40 and past it
    play(204, 1, [K(0x31, 3), K(0x54), K(0x32), K(0x31), ...d('200'), K(0x0d), K(0x54), K(0x32), K(0x33), ...d('10'), K(0x0d), K(0x54), K(0x32), K(0x33), ...d('11'), K(0x0d), K(E)],
      st => { mb(st, 0, 0x31, 0xf0); mb(st, 0, 0x32, 3); mb(st, 1, 0x31, 0x80); mb(st, 1, 0x32, 0); mb(st, 0, 0x3e, 40); mb(st, 1, 0x3e, 30); });
  });
  it('U use: nothing to use, not worn, no charges, a stat item (its last charge), an item\'s spell (the cast path from 0x894F)', () => {
    const u = (st: Mm1State) => {
      item(st, 0x22, { sp: 0x5a, use: 0x18, v: 2 }); item(st, 0x23, { sp: 1, use: 0x19, v: 1 }); item(st, 0x18, { sp: 0x5a, use: 0xff, v: 0x32 }); item(st, 0x2d, { use: 0 }); item(st, 0x31, { sp: 1, use: 0xff, v: 3 });
      kit(st, 0, [0x22, 0x23, 0x31, 0x18], [0x22, 0x23, 0x18, 0x2d, 0x31], 1);
      mb(st, 0, 0x4d, 0);
    };
    play(210, 1, [K(0x31, 3), K(0x55), K(0x37), K(0x30), K(0x47), K(0x41), K(0x55), K(0x42), K(0x55), K(0x44), K(0x55), K(0x31), K(0x55), K(0x32), K(0x55), K(0x31), K(0x55), K(0x33), K(0x0d), K(E), K(0x55), K(0x34), K(0x0d), K(E), K(E), K(E)], u);
    play(211, 2, [K(0x31, 3), K(0x55), K(0x43), K(0x31), K(E), K(0x55), K(0x45), K(E), K(E)], u);
    play(212, 3, [K(0x31, 3), K(0x55), K(0x41), K(E), K(E)], st => { item(st, 0x23, { sp: 1, use: 0x19, v: 1 }); kit(st, 0, [], [0x23], 1); });
  });
  const caster = (sl: number, sp: number, gems: number) => (st: Mm1State) => { for (const i of [4, 5]) { mb(st, i, 0x30, sl); mb(st, i, 0x2b, sp); mb(st, i, 0x2c, 0); mb(st, i, 0x31, gems); mb(st, i, 0x32, 0); mb(st, i, 0x24, 9); } };
  const sweep = (who: number, L0: number, L1: number) => { const k: Mm1Cmd[] = []; for (let L = L0; L <= L1; L++) for (let n = 1; n <= (L >= 5 ? 5 : 8); n++) k.push(K(0x30 + who, n), K(0x43), K(0x30 + L), K(0x30 + n), K(0x0d), K(0x31), K(E), K(E), K(E)); return k; };
  it('C cast: no spells, Esc, levels and numbers out of range, too few spell points / gems, combat only, outdoors only, a target member, anti-magic, the handler (the image)', async () => {
    await tick();
    play(220, 1, [K(0x31, 3), K(0x43), K(E), K(0x35), K(0x43), K(0x39), K(0x32), K(0x31), K(0x39), K(0x30), K(E), K(0x43), K(0x31), K(E), K(E)], caster(1, 5, 0));
    play(223, 2, sweep(6, 1, 3), caster(3, 2, 0));
    play(225, 3, sweep(6, 2, 2), st => { caster(2, 99, 9)(st); st.mem.w8(0x3c10, st.mem.r8(0x3c10) | 2); });
    play(226, 1, [K(0x36, 3), K(0x43), K(0x31), K(0x31), K(0x0d)], st => { caster(1, 0, 0)(st); mb(st, 5, 0x2c, 1); });
  });
  it('C cast: every spell of one list to its handler (the image) or its refusal', async () => {
    await tick();
    play(221, 1, sweep(5, 1, 7), caster(7, 200, 50));
  });
  it('C cast: the other list, and outdoors', async () => {
    await tick();
    play(222, 1, sweep(6, 1, 7), caster(7, 200, 50));
    play(224, { screen: 20 }, sweep(5, 1, 4), caster(4, 60, 1));
  });
  it('a save at an item command\'s wait (one inside a subroutine: the typed amount) loads on both paths and plays on equally', () => {
    const { a, b } = play(230, 1, [K(0x31, 3), K(0x54), K(0x32), K(0x32), K(0x34)]);
    expect(a.event?.waitAt).toBe(ITEM_WAITS.num);
    expect(a.event?.mlRet).toEqual([0x81c6]);
    const sa = Mm1Engine.save(a), sb = Mm1Engine.save(b);
    const pairs: [Mm1State, Mm1State][] = [[Mm1Engine.restore(W(), sa), withImage(() => Mm1Engine.restore(W(), sb))], [Mm1Engine.restore(W(), sb), withImage(() => Mm1Engine.restore(W(), sb))]];
    for (const [x, y] of pairs) {
      for (const c of [K(0x35, 4), K(0x0d), K(0x55), K(E), K(E)]) {
        const ex = Mm1Engine.step(x, [c]), ey = withImage(() => Mm1Engine.step(y, [c]));
        expect(JSON.stringify(ex)).toBe(JSON.stringify(ey));
        expect(digest(x)).toEqual(digest(y));
      }
    }
  });
  it('null controls: one gem more on one side shows in memory after a gather; a lower-case answer at an item wait is the same memory three instructions later', () => {
    const g = (d: number) => { const st = Mm1Engine.newGame(W(), 240, { town: 1 }); mb(st, 1, 0x31, 5 + d); Mm1Engine.step(st, [K(0x31, 3), K(0x47), K(0x31)]); return st; };
    expect(digest(g(0)).ds).not.toBe(digest(g(1)).ds);
    const t = (k: number) => { const st = Mm1Engine.newGame(W(), 241, { town: 1 }); kit(st, 0, [], [5, 6]); Mm1Engine.step(st, [K(0x31, 3), K(0x44), K(k)]); return st; };
    const u = t(0x42), l = t(0x62);
    expect(digest(u).ds).toBe(digest(l).ds);
    expect(l.clip!.clock - u.clip!.clock).toBeGreaterThan(0);
  });
  it('every branch of the item commands was taken by the tests above (run the file whole)', () => {
    console.log('item branches', JSON.stringify(itemCover));
    for (const k of ['discard', 'discarded', 'gather', 'gatherFood', 'gatherGems', 'gatherGold', 'maxf', 'share', 'shareFood', 'shareGems', 'shareGold', 'equip', 'equipped',
      'eqFail7dc9', 'eqFail7dd7', 'eqFail7de5', 'eqFail7df3', 'eqFail7e01', 'eqFail7e0f', 'eqFail7e1d', 'eqFail7e2b', 'eqFail7e39', 'eqFail7e47', 'remove', 'removed', 'removeCursed',
      'removeFull', 'trade', 'whom', 'digit', 'tradeGems', 'tradeGold', 'tradeFood', 'tradeItem', 'tradeShort', 'tradeFull', 'use', 'useNone', 'useNotWorn', 'useEmpty', 'useStat',
      'useSpell', 'useSpent', 'cast', 'castNone', 'castNoSp', 'castNoGems', 'castCombat', 'castOutdoors', 'castTarget', 'castAntimagic', 'castHandler', 'ddal'])
      expect(itemCover[k] ?? 0, k).toBeGreaterThan(0);
  });
});
