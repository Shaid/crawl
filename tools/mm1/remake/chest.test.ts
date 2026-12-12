/**
 * The chest flow (chest.ts, P4 ninth piece) against the same engine running it from the image (`mm1Oracle.image`): S with a chest left by a battle, then the
 * menu's keys (force, disarm, detect, Esc, junk), the member pick (Esc, an unable member, digits past the party), the trap, the gold / gems / items handed
 * out, a full purse and a full pack, the death screen from the trap; command by command: events, memory, video, frames, the view, the key wait, the sound
 * clock relative to the start. Saves at the chest's waits load on both paths. Needs the user's files; skips without them.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Mm1Engine, type Mm1Cmd, type Mm1State } from './engine';
import { have, W, withImage, digest, K, play } from './ml-parity';
import { chestCover, CHEST_WAITS } from './chest';

beforeEach(() => new Promise<void>(r => setImmediate(r)));
vi.setConfig({ testTimeout: 900000 });

const each = (st: Mm1State, f: (c: number, i: number) => void) => { for (let i = 0; i < st.mem.r8(0x3bc0); i++) f(st.mem.r16(0x3ca8 + 2 * i), i); };
/** a chest: items, gold, gems, its level, the trap state (0 = to be rolled, 1 = trapped, 2 = not) */
function chest(o: { items?: number[]; gold?: number; gems?: number; level?: number; trap?: number }) {
  return (st: Mm1State) => {
    const m = st.mem, it = o.items ?? [];
    for (let i = 0; i < 3; i++) m.w8(0x3c7a + i, it[i] ?? 0);
    m.w8(0x3c7d, (o.gold ?? 0) & 0xff); m.w8(0x3c7e, ((o.gold ?? 0) >> 8) & 0xff); m.w8(0x3c7f, o.gems ?? 0);
    m.w8(0x3c79, o.level ?? 1); m.w8(0x3c78, o.trap ?? 0);
    if (!it.length && !o.gold && !o.gems) m.w8(0x3c7f, 1);
  };
}

describe.skipIf(!have)('the chest flow as TypeScript equals the image run', () => {
  it('open by force, disarm and detect; Esc; junk keys; the trap rolled once per chest', () => {
    play(201, 1, [K(0x53, 20), K(0x30), K(0x34), K(0x58, 3), K(0x31, 2), K(0x31, 1), K(0x41, 2), K(0x1b)], chest({ items: [3, 40], gold: 1234, gems: 7, level: 1 }));
    play(202, 2, [K(0x53, 5), K(0x32, 2), K(0x32), K(0x1b, 1)], chest({ items: [90], gold: 65000, gems: 200, level: 4, trap: 1 }));
    play(203, 3, [K(0x53, 5), K(0x33, 2), K(0x31), K(0x33, 2), K(0x32), K(0x1b), K(0x1b, 3)], chest({ items: [1, 2, 3], level: 2, trap: 1 }));
    play(204, 1, [K(0x53, 9), K(0x1b, 2), K(0x56)], chest({ gold: 9, level: 0 }));
  });
  it('the member pick: Esc back to the menu, digits past the party, an unable member, a party of one', () => {
    play(205, 1, [K(0x53, 2), K(0x31, 2), K(0x1b), K(0x32), K(0x39), K(0x30), K(0x32, 1), K(0x31), K(0x1b), K(0x1b)], st => {
      chest({ gems: 3, level: 3, trap: 2 })(st);
      st.mem.w8(st.mem.r16(0x3ca8 + 2) + 0x3f, 0x40);
    });
    play(206, { town: 2, party: [0] }, [K(0x53, 4), K(0x33, 1), K(0x31), K(0x1b, 1)], chest({ items: [12], level: 5, trap: 1 }));
  });
  it('detect: classes that cannot, no spell points, a spell point borrowed from the high byte', () => {
    for (const [i, cls] of [2, 4, 1, 3].entries()) {
      play(210 + i, 1, [K(0x53, 3), K(0x33, 2), K(0x31), K(0x1b, 2), K(0x1b)], st => {
        chest({ items: [5], gems: 2, level: 2, trap: 1 })(st);
        const c = st.mem.r16(0x3ca8);
        st.mem.w8(c + 0x14, cls); st.mem.w8(c + 0x2b, i === 2 ? 0 : i); st.mem.w8(c + 0x2c, i === 3 ? 1 : 0);
      });
    }
  });
  it('disarm by skill (under 100, 100 and over), force by level, the trap sprung on the picker, the party killed by it', () => {
    for (const [i, sk] of [0, 50, 99, 100, 180, 255].entries()) {
      play(220 + i, 1 + (i % 3), [K(0x53, 3 + i), K(0x32, 2 + i), K(0x31), K(0x1b, 2)], st => {
        chest({ items: [7, 8], gold: 300 + i, gems: i, level: i + 1, trap: 1 })(st);
        each(st, c => st.mem.w8(c + 0x6c, sk));
      });
    }
    for (let i = 0; i < 6; i++) play(230 + i, 1 + (i % 3), [K(0x53, 3), K(0x31, 2 + i), K(0x31), K(0x1b, 2)], chest({ items: [9], level: 1 + 2 * i, trap: i % 2 ? 1 : 0 }));
    // the party at 1 hit point: the trap kills (the death screen)
    play(236, 2, [K(0x53, 3), K(0x31, 2), K(0x31), K(0x0d)], st => {
      chest({ items: [4], level: 12, trap: 1 })(st);
      each(st, c => { st.mem.w8(c + 0x33, 1); st.mem.w8(c + 0x34, 0); st.mem.w8(c + 0x6c, 0); });
    });
  });
  it('the loot: purses and gem bags full, packs full (the item lost), items with charges', () => {
    play(240, 1, [K(0x53, 3), K(0x31, 2), K(0x31)], st => {
      chest({ items: [30, 31, 32], gold: 60000, gems: 250, level: 1, trap: 2 })(st);
      each(st, c => { st.mem.w8(c + 0x3b, 0xff); st.mem.w8(c + 0x39, 0xf0); st.mem.w8(c + 0x3a, 0xff); st.mem.w8(c + 0x32, 0xff); st.mem.w8(c + 0x31, 0xf0); });
    });
    play(241, 2, [K(0x53, 3), K(0x32, 2), K(0x31)], st => {
      chest({ items: [50, 60, 70], gold: 5, level: 1, trap: 2 })(st);
      each(st, (c, i) => { for (let s = 0; s < 6; s++) st.mem.w8(c + 0x46 + s, i < 2 || s < 5 ? 1 + s : 0); });
    });
    play(248, 3, [K(0x53, 3), K(0x32, 2), K(0x31)], st => { chest({ items: [50, 0, 70], level: 1, trap: 2 })(st); each(st, c => { for (let s = 0; s < 6; s++) st.mem.w8(c + 0x46 + s, 9 + s); }); });
    // every item id class (charged items included: the charge is random(DS:0x3CEE))
    for (let k = 0; k < 6; k++) play(242 + k, 1 + (k % 3), [K(0x53, 1), K(0x31, 1), K(0x31)], chest({ items: [20 + 37 * k, 100 + 23 * k, 200 + 9 * k], gold: 1 + 999 * k, gems: k, level: k, trap: 2 }));
  });
  it('saves at the chest\'s menu and its member pick load on both paths and play on equally', () => {
    for (const [seed, keys] of [[250, [K(0x53, 3)]], [251, [K(0x53, 3), K(0x32, 1)]]] as [number, Mm1Cmd[]][]) {
      const { a, b } = play(seed, 1, keys, chest({ items: [11], gold: 77, level: 2, trap: 1 }));
      expect([CHEST_WAITS.menu, CHEST_WAITS.pick]).toContain(a.event?.waitAt);
      expect(a.event?.ml).toBeDefined();
      const sa = Mm1Engine.save(a), sb = Mm1Engine.save(b);
      const x = Mm1Engine.restore(W(), sa), y = withImage(() => Mm1Engine.restore(W(), sb));
      for (const c of [K(0x31, 2), K(0x31), K(0x1b), K(0x56)]) {
        const ex = Mm1Engine.step(x, [c]), ey = withImage(() => Mm1Engine.step(y, [c]));
        expect(JSON.stringify(ex)).toBe(JSON.stringify(ey));
        expect(digest(x)).toEqual(digest(y));
      }
    }
  });
  it('every branch of the chest flow was taken (run the file whole)', () => {
    console.log('chest branches', JSON.stringify(chestCover));
    for (const k of ['search', 'trapped', 'esc', 'force', 'disarm', 'detect', 'pickEsc', 'pickUnable', 'sprung', 'disarmed', 'disarmSkilled', 'detectClass', 'detectNoSp',
      'detectCast', 'detectMagic', 'detectTrap', 'open', 'goldFull', 'gems', 'gemsFull', 'item', 'itemLost', 'itemCharges'])
      expect(chestCover[k] ?? 0, k).toBeGreaterThan(0);
  });
  it('null control: the trap state forced the other way changes the run', () => {
    const a = Mm1Engine.newGame(W(), 260, { town: 1 }), b = Mm1Engine.newGame(W(), 260, { town: 1 });
    chest({ items: [3], level: 6, trap: 1 })(a); chest({ items: [3], level: 6, trap: 2 })(b);
    for (const c of [K(0x53, 2), K(0x31, 2), K(0x31)]) { Mm1Engine.step(a, [c]); Mm1Engine.step(b, [c]); }
    expect(digest(a)).not.toEqual(digest(b));
  });
});
