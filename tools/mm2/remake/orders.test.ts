/**
 * The `round` shortcut's order feed (m1m2-order-target): orders go to the character they were given for (party table A4-31082 at the command), a group
 * letter past the prompt's range goes to its last letter, and a prompt is answered at most a few times before Esc. `orderFeedTest.legacy` runs the feed as
 * before the fix with a bounded loop (OrderLoop instead of the hang). Needs the user's files (skips without them).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { Mm2Engine, orderFeedTest, OrderLoop, type Mm2World, type Mm2State, type Mm2Cmd, type Mm2Event, type Order } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { charPtr } from '../rules';
import { g as A } from '../rules-mem';
type FlatMem = Mm2State['mem'];

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]): Mm2Event[] => Mm2Engine.step(st, c);
const strip = (ev: Mm2Event[]) => ev.map(({ tick: _t, ...e }) => e);
const wait: Order = { kind: 'wait' };
const ids = (st: Mm2State) => Array.from({ length: 6 }, (_, i) => st.mem.r16(A(-31082) + 2 * i));

/** keep two monsters (A4-30654 = 2, the other slots empty) */
function twoMonsters(m: FlatMem) {
  m.w8(A(-30654), 2); for (let s = 2; s < 11; s++) m.w8(A(-4574) + s, 0);
  if (m.r8(A(-1316)) > 2) m.w8(A(-1316), 2);
}
/** every monster's record casts verb 14 (rules16 v141B: juggles the party places) at the best chance the nibble table gives, with uses left */
function juggle(m: FlatMem) {
  const base = m.r32(A(-30658));
  let best = 0, bv = -1;
  for (let k = 0; k < 8; k++) { const v = m.r8(A(-29796) + 2 * k); if (v > bv) { bv = v; best = k; } }
  for (let s = 0; s < 11; s++) { const id = m.r8(A(-4574) + s); if (!id) continue; m.w8(base + id * 26 + 17, (best << 5) | 14); m.w8(A(-1283) + s, 9); }
}
type Prep = (m: FlatMem) => void;
/** a battle on screen 17 (party HP raised), `prep` applied to the memory and to the open round's start */
function battle(seed: number, ...prep: Prep[]): Uint8Array | null {
  const st = Mm2Engine.newGame(world(), seed);
  for (let k = 0; k < 6; k++) { const ch = charPtr(st.mem, k); for (const o of [0x5e, 0x60, 0x74]) st.mem.w16(ch + o, 250); }
  run(st, { kind: 'warp', screen: 17 }, { kind: 'encounter' });
  if (st.mode === 'prompt') run(st, { kind: 'prompt', choice: 'attack' });
  if (st.mode !== 'battle') return null;
  // the round opened up to its first question is taken back (as the debug cast does): the edited round plays from its start
  if (st.bk) { st.mem.win.set(st.bk.snap.win); st.bk = null; st.bwait = null; }
  for (const p of prep) p(st.mem);
  return Mm2Engine.save(st);
}
/** restore (the record edit is redone: monsters.dat may live outside the saved window) and play up to `rounds` rounds with `orders` */
function play(save: Uint8Array, orders: (Order | null)[] | ((st: Mm2State) => (Order | null)[]), legacy: boolean, rounds: number, ...prep: Prep[]) {
  const st = Mm2Engine.restore(world(), save);
  for (const p of prep) { p(st.mem); if (st.bk) p(st.bk.snap); }
  orderFeedTest.legacy = legacy; orderFeedTest.cap = 200; orderFeedTest.fired = 0;
  const ev: Mm2Event[] = [];
  let hung = false;
  try { for (let r = 0; r < rounds && st.mode === 'battle'; r++) ev.push(...run(st, { kind: 'round', orders: typeof orders === 'function' ? orders(st) : orders })); } catch (e) { if (!(e instanceof OrderLoop)) throw e; hung = true; }
  const fired = orderFeedTest.fired;
  orderFeedTest.legacy = false;
  return { st, ev, hung, fired };
}

afterEach(() => { orderFeedTest.legacy = false; orderFeedTest.cap = 10000; });

describe.skipIf(!have)('MM2 round orders: by character, never re-sent forever (m1m2-order-target)', () => {
  it('hang 1: a cast order aimed past the group prompt\'s range loops before the fix, goes to the last letter after it', () => {
    // the Sorcerer (place 4) casts Flame Arrow (3) at group F with two groups: pickGroup's A..B range rejects F forever before the fix
    const orders: (Order | null)[] = [wait, wait, wait, wait, { kind: 'cast', spell: 3, target: 5 }, wait];
    let n = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const save = battle(seed, twoMonsters); if (!save) continue;
      const old = play(save, orders, true, 1, twoMonsters);
      expect(old.hung).toBe(true);
      const now = play(save, orders, false, 1, twoMonsters);
      expect(now.hung).toBe(false);
      expect(now.fired).toBeGreaterThan(0);
      expect(now.st.round).toBe(1);   // the round ended
      expect(now.ev.some(e => (e.what === 'cast' || e.what === 'cast-fizzled') && e.spell === 3)).toBe(true);
      n++;
    }
    expect(n).toBeGreaterThan(3);
  });

  it('null control for hang 1: a target in range plays the same round before and after the fix, nothing remapped', () => {
    const orders: (Order | null)[] = [wait, wait, wait, wait, { kind: 'cast', spell: 3, target: 1 }, wait];
    let n = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const save = battle(seed, twoMonsters); if (!save) continue;
      const old = play(save, orders, true, 1, twoMonsters), now = play(save, orders, false, 1, twoMonsters);
      expect(old.hung).toBe(false);
      expect(now.fired).toBe(0);
      expect(strip(now.ev)).toEqual(strip(old.ev));
      expect(Buffer.from(now.st.mem.win).equals(Buffer.from(old.st.mem.win))).toBe(true);
      n++;
    }
    expect(n).toBeGreaterThan(3);
  });

  it('hang 2: verb 14 moves the Sorcerer to the Cleric\'s place; before the fix it gets the heal order (a letter past the count), after it each keeps its own', () => {
    // place 3 (the Cleric) heals place 3 with First Aid (51); before the fix whoever is at place 3 gets [C, 1, 4], the Sorcerer's Flame Arrow at D
    // each round's orders are given as the player sees the party then (the places verb 14 left): the Cleric heals itself, everyone else waits
    let cleric = -1;
    const orders = (st: Mm2State): (Order | null)[] => ids(st).map(id => id === cleric ? { kind: 'cast', spell: 51, target: ids(st).indexOf(cleric) } : wait);
    let hangs = 0, n = 0;
    for (let seed = 1; seed <= 24; seed++) {
      const save = battle(seed, twoMonsters, juggle); if (!save) continue;
      cleric = ids(Mm2Engine.restore(world(), save))[3];
      const old = play(save, orders, true, 6, juggle), now = play(save, orders, false, 6, juggle);
      expect(now.hung).toBe(false);
      if (old.hung) { hangs++; expect(now.fired).toBeGreaterThan(0); }
      // after the fix the character at place 4 when the orders were given (the Sorcerer, ordered to wait) spends no spell points wherever verb 14 puts it
      const st0 = Mm2Engine.restore(world(), save), sorc = ids(st0)[4], sp0 = st0.mem.r16(charPtr(st0.mem, 4) + 0x58);
      const at = ids(now.st).indexOf(sorc);
      if (at >= 0) expect(now.st.mem.r16(charPtr(now.st.mem, at) + 0x58)).toBe(sp0);
      n++;
    }
    expect(n).toBeGreaterThan(10);
    expect(hangs).toBeGreaterThan(2);
  });

  it('regression: seeded battles where the fixed feed changes nothing replay byte for byte as before', () => {
    // attack orders, the Sorcerer's Flame Arrow at A, the Cleric's First Aid on place 0: the shortcut's ordinary use
    const orders: (Order | null)[] = [{ kind: 'attack' }, { kind: 'attack' }, { kind: 'shoot' }, { kind: 'cast', spell: 51, target: 0 }, { kind: 'cast', spell: 3, target: 0 }, { kind: 'attack' }];
    let same = 0, n = 0;
    for (let seed = 1; seed <= 16; seed++) {
      const save = battle(seed); if (!save) continue;
      n++;
      const now = play(save, orders, false, 8);
      if (now.fired) continue;
      const old = play(save, orders, true, 8);
      expect(old.hung).toBe(false);
      expect(strip(now.ev)).toEqual(strip(old.ev));
      expect(Buffer.from(now.st.mem.win).equals(Buffer.from(old.st.mem.win))).toBe(true);
      expect(now.st.mode).toBe(old.st.mode);
      same++;
    }
    expect(same).toBeGreaterThan(n / 2);
  });

  it('battleKey (the player\'s own keys) is untouched by the feed: the same keys play the same with the old and new feed', () => {
    let n = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const save = battle(seed); if (!save) continue;
      const out = [true, false].map(legacy => {
        const st = Mm2Engine.restore(world(), save);
        orderFeedTest.legacy = legacy;
        const ev: Mm2Event[] = [];
        for (let k = 0; k < 30 && st.mode === 'battle' && st.round < 2; k++) ev.push(...run(st, { kind: 'battleKey', key: k % 3 === 0 ? 'A' : 'B' }));
        orderFeedTest.legacy = false;
        return { ev: strip(ev), mem: Buffer.from(st.mem.win) };
      });
      expect(out[1].ev).toEqual(out[0].ev);
      expect(out[1].mem.equals(out[0].mem)).toBe(true);
      n++;
    }
    expect(n).toBeGreaterThan(3);
  });
});
