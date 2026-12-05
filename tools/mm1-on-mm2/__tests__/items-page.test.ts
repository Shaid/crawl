/**
 * MM1 on the MM2 engine, R4b `m1m2-items` (docs/mm1-on-mm2/design.md 8 R4b note): MM1's 21 overflow items own records 256..276 through the engine's optional
 * item page (hook H6 `Mm2World.xitems`; rules-mem `ItemPage`, cpu.ts `ITEM_SITES`). The table test runs without data; the rest need both titles' files and
 * skip cleanly otherwise. Assertions compare bytes and counts only (no names or text).
 *
 * The check pattern: a paged item in the world with the page must behave exactly as in a world without the page whose sibling record (the shared byte id) is
 * overwritten in memory by the paged item's own record ("as if it owned the id"); and, null control, differently from the world without the page (R4's fold).
 */
import { describe, it, expect } from 'vitest';
import { haveBoth, builtWorld } from '../node-files';
import { Mm2Engine, newGameState, itemName, itemRecord, type Mm2State, type Mm2Cmd, type Mm2Event } from '../../mm2/remake/engine';
import { runRoutine, runPicture } from '../../mm2/remake/screenrun';
import { XIT_BASE, type FlatMem } from '../../mm2/remake/image';
import { ITEM_SITES } from '../../mm2/cpu';
import { g } from '../../mm2/rules-mem';
import { charPtr } from '../../mm2/rules';
import { equipItem, unequipItem } from '../../mm2/rules3';
import { restock } from '../../mm2/rules8';
import { shopPrice } from '../../mm2/rules5';
import { MM1_ITEM_TO_MM2, MM1_CLASS, MM2_CLASS, ITEM_PAGE, mm2Item, wideId } from '../tables/items';
import { mm1ItemRec, mm2ItemRecord } from '../content';
import { M1m2Engine, worldFingerprint } from '../shell-entry';
import type { M1m2World } from '../world';

const have = haveBoth();
const A = g, TABLE = A(-16126);
let W: M1m2World | null = null, W0: M1m2World | null = null;
/** the world with the page, and the null control without it (R4's fold); both with MM2's roster for a party */
const world = () => (W ??= builtWorld({ roster: 'mm2' }));
const noPage = () => (W0 ??= builtWorld({ roster: 'mm2', itemPage: false }));
const run = (st: Mm2State, ...c: Mm2Cmd[]): Mm2Event[] => Mm2Engine.step(st, c);
const paged = (mm1: number) => ITEM_PAGE.find(p => p[0] === mm1)!;
/** item 256 + k's record in memory form (gold word big endian, as the overlay's loader leaves items.dat) */
const memRec = (w: M1m2World, k: number) => { const r = Uint8Array.from(w.xitems!.raw.subarray(k * 20, k * 20 + 20)); [r[18], r[19]] = [r[19], r[18]]; return r; };
/** a no-page state whose sibling record (the shared id) is overwritten by paged item `mm1`'s own record: the reference behaviour */
function asOwner(st: Mm2State, mm1: number) {
  const [, , wide] = paged(mm1), id = mm2Item(mm1).id;
  const r = memRec(world(), wide - 256);
  for (let i = 0; i < 20; i++) st.mem.w8(TABLE + 20 * id + i, r[i]);
}
/** member `i`'s record with MM1 item `mm1` in pack slot `slot` (charges = MM1's) and the equipped slots emptied */
function holding(st: Mm2State, i: number, mm1: number, slot = 0) {
  const m = st.mem, ch = charPtr(m, i), it = mm2Item(mm1);
  for (let s = 0; s < 6; s++) { m.w8(ch + 0x28 + s, 0); m.w8(ch + 0x2e + s, 0); m.w8(ch + 0x34 + s, 0); }
  m.w8(ch + 0x3a + slot, it.id); m.w8(ch + 0x46 + slot, it.flags); m.w8(ch + 0x40 + slot, mm1ItemRec(world().mm1.exe, mm1).charges);
  return ch;
}
const state = (w: M1m2World) => newGameState(w, 3, { screen: 0 });
/** a member who may use MM1 item `mm1` by its record's class mask */
const userOf = (st: Mm2State, mm1: number) => {
  const mask = itemRecord(world(), mm2Item(mm1).id, mm2Item(mm1).flags)[0x0d];
  const n = (st.mem.r16(A(-31066)) << 16) >> 16;
  for (let i = 0; i < n; i++) if (!(mask & (0x80 >> st.mem.r8(charPtr(st.mem, i) + 0x0f)))) return i;
  throw new Error('no member may use the item');
};

describe('MM1 on MM2, R4b: the item page tables', () => {
  it('every MM1 item maps to a distinct real record: its byte id, or its own record 256 + k (k in MM1 id order); paged pairs share a sibling\'s id', () => {
    const wide = Array.from({ length: 256 }, (_, i) => wideId(i));
    expect(new Set(wide.slice(1)).size).toBe(255);
    expect(wide[0]).toBe(0);
    const over = (c: keyof typeof MM1_CLASS) => Math.max(0, MM1_CLASS[c][1] - MM1_CLASS[c][0] + 1 - (MM2_CLASS[c][1] - MM2_CLASS[c][0] + 1));
    expect(ITEM_PAGE).toHaveLength((['A', 'R', 'B', 'D', 'C', 'M'] as const).reduce((a, c) => a + over(c), 0));
    ITEM_PAGE.forEach(([o, b, w], k) => {
      expect(w).toBe(256 + k);
      if (k) expect(o).toBeGreaterThan(ITEM_PAGE[k - 1][0]);
      expect(mm2Item(o).id).toBe(mm2Item(b).id);                     // the byte id stays in the class range (MM2's id-range rules apply)
      expect(mm2Item(o).flags).not.toBe(0xff);                        // never a cursed pair (the curse rewrites flags)
      expect(ITEM_PAGE.some(p => p[0] === b)).toBe(false);            // the sibling owns its id
    });
    // null control: the byte ids alone collide exactly on the paged items
    expect(new Set(MM1_ITEM_TO_MM2.slice(1).map(v => v & 0xff)).size).toBe(255 - ITEM_PAGE.length);
  });
});

describe.skipIf(!have)('MM1 on MM2, R4b: the item page in the engine', () => {
  it('the world carries records 256.. built from each paged item\'s own MM1 record; every MM1 item reads a distinct record in memory; null control without the page', () => {
    const w = world(), mm2 = builtWorld({ content: 'mm2' });
    expect(w.xitems!.keys).toEqual(ITEM_PAGE.map(([o]) => MM1_ITEM_TO_MM2[o]));
    ITEM_PAGE.forEach(([o], k) => {
      const v = MM1_ITEM_TO_MM2[o], id = v & 0xff, fl = v >> 8;
      expect([...w.xitems!.raw.subarray(k * 20, k * 20 + 20)]).toEqual([...mm2ItemRecord(mm1ItemRec(w.mm1.exe, o), mm2.itemsRaw.subarray(id * 20, id * 20 + 20), fl & 0x3f)]);
    });
    const st = state(w), m = st.mem as FlatMem;
    const at = (mem: FlatMem, i: number) => { const it = mm2Item(i); return mem.xitem?.rec(it.id, it.flags) ?? TABLE + 20 * it.id; };
    const addrs = Array.from({ length: 255 }, (_, i) => at(m, i + 1));
    expect(new Set(addrs).size).toBe(255);
    ITEM_PAGE.forEach(([o], k) => {
      expect(at(m, o)).toBe(XIT_BASE + 20 * k);
      expect(Array.from({ length: 20 }, (_, i) => m.r8(at(m, o) + i))).toEqual([...memRec(w, k)]);
      expect(itemName(w, mm2Item(o).id, mm2Item(o).flags)).toBe(w.xitems!.names![k]);
    });
    // null control: no page on the memory; the paged items read their sibling's record (R4's fold)
    const m0 = state(noPage()).mem as FlatMem;
    expect(m0.xitem).toBeNull();
    expect(m0.xit.length).toBe(0);
    expect(new Set(Array.from({ length: 255 }, (_, i) => at(m0, i + 1))).size).toBe(255 - ITEM_PAGE.length);
  }, 120000);

  it('equip / unequip: the game\'s routines on the interpreter (CODE+0xF36C / 0xF270, page hooks) equal the ports; both act as if the item owned its id', () => {
    const w = world(), exe = w.exe!;
    expect(Object.keys(ITEM_SITES)).toHaveLength(11);
    let differs = 0;
    for (const [o] of ITEM_PAGE) {
      const st = state(w), i = 0, ch = holding(st, i, o);
      // into equipped slot 0 directly (the equip command's move), then equip_item(ch, 0)
      const m = st.mem;
      m.w8(ch + 0x28, m.r8(ch + 0x3a)); m.w8(ch + 0x34, m.r8(ch + 0x46)); m.w8(ch + 0x2e, m.r8(ch + 0x40));
      const cpu = m.clone(), port = m.clone();
      runRoutine(exe, cpu, 0xf36c, [[ch, 4], 0]);
      equipItem(port, ch, 0);
      expect([...cpu.win], `equip ${o}`).toEqual([...port.win]);
      // the reference: no page, the sibling record overwritten by the item's own
      const r0 = state(noPage()); holding(r0, i, o); asOwner(r0, o);
      const rm = r0.mem; rm.w8(ch + 0x28, rm.r8(ch + 0x3a)); rm.w8(ch + 0x34, rm.r8(ch + 0x46)); rm.w8(ch + 0x2e, rm.r8(ch + 0x40));
      const ref = rm.clone(); runRoutine(exe, ref, 0xf36c, [[ch, 4], 0]);
      for (const off of [0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x1f, 0x24, 0x4c, 0x4d, 0x4e, 0x4f, 0x6b, 0x6c, 0x6d, 0x6e, 0x6f, 0x70, 0x71]) expect(cpu.r8(ch + off), `equip ${o} +${off.toString(16)}`).toBe(ref.r8(ch + off));
      // null control: without the page (sibling's record)
      const n0 = state(noPage()); holding(n0, i, o);
      const nm = n0.mem; nm.w8(ch + 0x28, nm.r8(ch + 0x3a)); nm.w8(ch + 0x34, nm.r8(ch + 0x46)); nm.w8(ch + 0x2e, nm.r8(ch + 0x40));
      const nc = nm.clone(); runRoutine(exe, nc, 0xf36c, [[ch, 4], 0]);
      if ([0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x1f, 0x4c, 0x6c].some(off => nc.r8(ch + off) !== cpu.r8(ch + off))) differs++;
      // unequip on both
      const cu = cpu.clone(), pu = port.clone();
      runRoutine(exe, cu, 0xf270, [[ch, 4], 0]); unequipItem(pu, ch, 0);
      expect([...cu.win], `unequip ${o}`).toEqual([...pu.win]);
    }
    expect(differs).toBeGreaterThan(0);   // at least one paged item's own bonus / AC differs from its sibling's (R4 lost 3 constant bonuses)
  }, 300000);

  it('equip and use through the sheet (CODE+0x907A run whole on the interpreter): an overflow item\'s own class mask, bonus and use power apply', () => {
    // equip: MM1 item 86 (R4 lost its sibling's constant bonus): no stat change with the page, the sibling's +1 without it
    const o = 86, after = (w: M1m2World) => {
      const st = state(w), i = userOf(st, o), ch = holding(st, i, o);
      const before = st.mem.r8(ch + 0x6c);
      run(st, { kind: 'command', key: 0x31 + i });
      for (const k of [0x45, 0x41, 0x1b]) if (st.mode === 'command') run(st, { kind: 'cmdKey', key: k });
      expect(st.mode).toBe('explore');
      return { id: st.mem.r8(ch + 0x28), fl: st.mem.r8(ch + 0x34), stat: st.mem.r8(ch + 0x6c) - before, die: st.mem.r8(ch + 0x4c) };
    };
    const own = itemRecord(world(), mm2Item(o).id, mm2Item(o).flags), sib = noPage().itemsRaw.subarray(mm2Item(o).id * 20, mm2Item(o).id * 20 + 20);
    expect(own[0x0e]).not.toBe(sib[0x0e]);
    const p = after(world()), n = after(noPage());
    expect([p.id, p.fl]).toEqual([mm2Item(o).id, mm2Item(o).flags]);
    expect(p.die).toBe(own[0x10]);
    expect(p.stat).toBe(own[0x0e] >> 4 === 1 ? (own[0x0e] & 15) + (p.fl & 0x3f) : 0);
    expect(n.stat).toBe(sib[0x0e] >> 4 === 1 ? (sib[0x0e] & 15) + (n.fl & 0x3f) : 0);
    expect(p.stat).not.toBe(n.stat);

    // use (CODE+0xE94A): MM1 item 119 has its own use power (its sibling none): a charge is spent with the page; null control: no power, nothing spent
    const u = 119, use = (w: M1m2World) => {
      const st = state(w), i = userOf(st, u), ch = holding(st, i, u);
      run(st, { kind: 'command', key: 0x31 + i });
      for (const k of [0x55, 0x41]) if (st.mode === 'command') run(st, { kind: 'cmdKey', key: k });
      const mem = st.mode === 'command' ? Mm2Engine.view(st).command?.party?.[i].packItems.find(q => q.slot === 0)?.charges : st.mem.r8(ch + 0x40);
      return mem;
    };
    const ownU = itemRecord(world(), mm2Item(u).id, mm2Item(u).flags), sibU = noPage().itemsRaw.subarray(mm2Item(u).id * 20, mm2Item(u).id * 20 + 20);
    expect(ownU[0x0f]).not.toBe(0); expect(sibU[0x0f]).toBe(0);
    const c0 = mm1ItemRec(world().mm1.exe, u).charges;
    expect(use(world())).toBe(c0 - 1);
    expect(use(noPage())).toBe(c0);
  }, 300000);

  it('shop: the buyer\'s pack mirrored (port and CODE+0x1B646) points at the page records; prices and the sale are the item\'s own', () => {
    const w = world(), exe = w.exe!;
    const items = [128, 61, 124];   // R4 lost each one's own price
    const st = state(w), ch = charPtr(st.mem, 0);
    holding(st, 0, items[0], 0);
    items.forEach((o, s) => { const it = mm2Item(o); st.mem.w8(ch + 0x3a + s, it.id); st.mem.w8(ch + 0x46 + s, it.flags); st.mem.w8(ch + 0x40 + s, 0); });
    const m = st.mem;
    m.w32(A(-23102), ch); m.w16(A(-23248), 5);
    const port = m.clone(), cpu = m.clone();
    restock(port);
    runRoutine(exe, cpu, 0x1b646);
    for (let s = 0; s < 6; s++) expect(cpu.r32(A(-23046) + 4 * s), `slot ${s}`).toBe(port.r32(A(-23046) + 4 * s));
    items.forEach((o, s) => expect(port.r32(A(-23046) + 4 * s)).toBe(XIT_BASE + 20 * (paged(o)[2] - 256)));
    // the price of each slot = the reference's (the sibling record overwritten by the item's own), and differs from the fold's
    items.forEach((o, s) => {
      const r = state(noPage()), rc = charPtr(r.mem, 0); asOwner(r, o);
      const it = mm2Item(o); r.mem.w8(rc + 0x3a + s, it.id); r.mem.w8(rc + 0x46 + s, it.flags);
      r.mem.w32(A(-23102), rc); r.mem.w16(A(-23248), 5); restock(r.mem);
      const n = state(noPage()), nc = charPtr(n.mem, 0); n.mem.w8(nc + 0x3a + s, it.id); n.mem.w8(nc + 0x46 + s, it.flags);
      n.mem.w32(A(-23102), nc); n.mem.w16(A(-23248), 5); restock(n.mem);
      expect(shopPrice(port, s), `price ${o}`).toBe(shopPrice(r.mem, s));
      expect(shopPrice(port, s)).not.toBe(shopPrice(n.mem, s));
    });
    // a stock list (CODE+0x1C00E, lists 1 and 3 keyed by their plus bytes): port and interpreter agree, slot 0 reaches the page; list 2 (the day's plus) does not
    for (const mode of [1, 3, 2]) {
      const t = mode === 1 ? [-26862, -26832] : mode === 3 ? [-26802, -26772] : [-26682, -26682], it = mm2Item(61);
      const sm = state(w).mem;
      sm.w8(A(t[0]), it.id); if (mode !== 2) sm.w8(A(t[1]), it.flags);
      sm.w16(A(-23248), mode); sm.w32(A(-23102), charPtr(sm, 0));
      const p2 = sm.clone(), c2 = sm.clone();
      restock(p2, { flatStock: true }); runRoutine(exe, c2, 0x1c00e);
      for (let s = 0; s < 6; s++) expect(c2.r32(A(-23046) + 4 * s), `list ${mode} slot ${s}`).toBe(p2.r32(A(-23046) + 4 * s));
      expect(p2.r32(A(-23046))).toBe(mode === 2 ? TABLE + 20 * it.id : XIT_BASE + 20 * (paged(61)[2] - 256));
    }
    // the engine's sale (rules6 sellItem through the page pointer)
    const sale = (w2: M1m2World, owner: boolean) => {
      const s2 = state(w2); holding(s2, 0, items[0]); if (owner) asOwner(s2, items[0]);
      const ev = run(s2, { kind: 'shopSell', char: 0, slot: 0 });
      return ev.find(e => e.what === 'sold')?.gained as number | undefined;
    };
    const g1 = sale(w, false);
    expect(g1).toBeGreaterThan(0);
    expect(g1).toBe(sale(noPage(), true));
    expect(g1).not.toBe(sale(noPage(), false));
  }, 300000);

  it('loot: a paged item in the found buffer is handed over (CODE+0x1AB0C on the interpreter) with its own name; the view names it; saves round-trip', () => {
    const w = world(), exe = w.exe!, o = 128, it = mm2Item(o);
    const hand = (st: Mm2State) => {
      const m = st.mem;
      const n = (m.r16(A(-31066)) << 16) >> 16;
      for (let k = 0; k < n; k++) for (let s = 0; s < 6; s++) m.w8(charPtr(m, k) + 0x3a + s, 0);
      m.w8(A(-16156), it.id); m.w8(A(-16153), it.flags); m.w8(A(-16150), 0);
      const work = m.clone(), r = runPicture(exe, work, 0x1ab0c, [0], []);
      const text = r.ops.filter(op => op[0] === 'c' && op[1] === 'Text').map(op => (op as ['c', string, number[], number[]])[3]).flat();
      return { work, text };
    };
    const name = (u: Uint8Array) => [...u.subarray(0, 12)].filter(b => b !== 0x20);
    const contains = (hay: number[], needle: number[]) => hay.join(',').includes(needle.join(','));
    const ownName = name(itemRecord(w, it.id, it.flags)), sibName = name(noPage().itemsRaw.subarray(it.id * 20, it.id * 20 + 20));
    expect(ownName).not.toEqual(sibName);
    const p = hand(state(w)), n = hand(state(noPage()));
    expect(p.work.r8(charPtr(p.work, 0) + 0x3a)).toBe(it.id);
    expect(p.work.r8(charPtr(p.work, 0) + 0x46)).toBe(it.flags);
    expect(contains(p.text, ownName.slice(0, 4))).toBe(true);
    expect(contains(n.text, sibName.slice(0, 4))).toBe(true);
    expect(p.text).not.toEqual(n.text);
    // the item list CODE+0x3730 (the sheet's pack column 0x17) prints the own name
    const list = (st: Mm2State) => { const ch = holding(st, 0, o); return runPicture(exe, st.mem.clone(), 0x3730, [[ch, 4], 0x17], []).ops.filter(op => op[0] === 'c' && op[1] === 'Text').map(op => (op as ['c', string, number[], number[]])[3]).flat(); };
    expect(contains(list(state(w)), ownName.slice(0, 4))).toBe(true);
    expect(contains(list(state(noPage())), sibName.slice(0, 4))).toBe(true);
    // the view and a save: the pack item reads its own name before and after a restore under the same build
    const st = state(w); holding(st, 0, o);
    const before = Mm2Engine.view(st).party[0].packItems[0];
    expect(before.name).toBe(w.xitems!.names![paged(o)[2] - 256]);
    const back = M1m2Engine.restore(w, M1m2Engine.save(st)) as Mm2State;
    expect(Mm2Engine.view(back).party[0].packItems[0]).toEqual(before);
    expect((back.mem as FlatMem).xit.length).toBe(ITEM_PAGE.length * 20);
    expect(worldFingerprint(w)).toMatch(/^w5-/);
    expect(worldFingerprint(w)).not.toBe(worldFingerprint(noPage()));
  }, 300000);
});
