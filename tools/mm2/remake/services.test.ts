/**
 * The town services in the engine (rules8.ts, game-rules 17): opened by event opcode 0x0E inside the verified interpreter, or directly with the debug
 * `visit` command; keys wait in the 'service' mode and replay the routine from its snapshot; save / restore in the middle; the view's service screen.
 * Parity: the engine's bytes equal a direct `runService` (or `cellEvents` with the service run at its call) on a copy with the same keys. Retail-gated:
 * the user's own files are read at run time, no retail text or table is asserted (only relations between numbers the engine shows and pays).
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd, type Mm2Event } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { runService, type ServiceName } from '../rules8';
import { cellEvents } from '../rules7';
import { charPtr } from '../rules';
import { xpNeeded } from '../rules3';
import { modalKey, hudLines, Mm2Keys } from './keys';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]): Mm2Event[] => Mm2Engine.step(st, c);
const keysOf = (s: string) => [...s].map(c => (c === '~' ? 0x1b : c === '_' ? 0x20 : c.charCodeAt(0)));
const press = (st: Mm2State, s: string) => keysOf(s).flatMap(k => run(st, { kind: 'svcKey', key: k }));
const same = (a: Mm2State, b: { win: Uint8Array }) => Buffer.from(a.mem.win).equals(Buffer.from(b.win));
/** a direct run of the verified service on a copy, with the same keys (throws when the script runs out: the engine would then still wait) */
function direct(st: Mm2State, name: ServiceName, ks: number[]) {
  const copy = st.mem.clone(), q = [...ks];
  runService(copy, name, { calls: [], key: () => { if (!q.length) throw new Error('keys out'); return q.shift()!; } });
  return copy;
}

describe.skipIf(!have)('MM2 engine: town services (retail files)', () => {
  it('Middlegate: the second step north opens the temple door; Y enters, the view shows the costs and the keys; Esc leaves', () => {
    const st = Mm2Engine.newGame(world(), 1);
    run(st, { kind: 'move', dir: 'forward' });
    const e2 = run(st, { kind: 'move', dir: 'forward' });
    expect(st.mode).toBe('service');
    expect(e2.some(e => e.what === 'service-open' && e.service === 'temple')).toBe(true);
    let v = Mm2Engine.view(st);
    expect(v.service!.name).toBe('temple'); expect(v.service!.screen).toBe('door');
    expect(v.service!.keys.map(k => k.key)).toEqual(['Y', 'N']);
    expect(run(st, { kind: 'move', dir: 'forward' })[0].what).toBe('refused');   // nothing else while the service waits
    press(st, 'Y');
    v = Mm2Engine.view(st);
    expect(v.service!.screen).toBe('temple');
    expect(v.service!.member).toBe(0);
    const t = v.service!.temple as { heal: number; donate: number; spells: unknown[] };
    expect(t.heal).toBe(0);                    // a fresh party: nothing to heal
    expect(t.donate).toBeGreaterThan(0);
    expect(t.spells.length).toBe(3);
    expect(hudLines(v, new Mm2Keys(), []).join('\n')).toMatch(/TEMPLE: temple/);
    const out = press(st, '~');
    expect(st.mode).toBe('explore');
    expect(out.some(e => e.what === 'service-close')).toBe(true);
    expect(Mm2Engine.view(st).service).toBeNull();
    expect(Mm2Engine.view(st).messages.some(mm => /leaves the temple/.test(mm.text))).toBe(true);
  });

  it('the temple heals for the price it shows: gold paid, HP back, through the event and equal to the verified routine at its call', () => {
    const st = Mm2Engine.newGame(world(), 2);
    run(st, { kind: 'move', dir: 'forward' });
    const ch = charPtr(st.mem, 0);
    st.mem.w16(ch + 0x5e, 3); st.mem.w32(ch + 0x66, 5000);   // wounded, with gold
    const ks = keysOf('YA_~');
    run(st, { kind: 'move', dir: 'forward' });
    expect(st.mode).toBe('service');
    expect(Mm2Engine.view(st).service!.name).toBe('temple');
    const before = st.ev!.snap.clone();
    press(st, 'Y');
    const heal = (Mm2Engine.view(st).service!.temple as { heal: number }).heal;
    expect(heal).toBeGreaterThan(0);
    press(st, 'A');
    expect(Mm2Engine.view(st).service!.message?.n).toBe(0x10);
    press(st, '_~');
    expect(st.mode).toBe('explore');
    expect(st.mem.r16(ch + 0x5e)).toBe(st.mem.r16(ch + 0x60));
    expect(st.mem.r32(ch + 0x66)).toBe(5000 - heal);
    // parity: the verified interpreter from the same snapshot, the service at its call
    const ref = before.clone(); const q2 = [...ks];
    cellEvents(ref, { calls: [], key: () => { throw new Error('key'); }, line: () => { throw new Error('line'); }, battle: () => null, abort253: () => 1,
      onCall: n => { if (n === 'svc4') runService(ref, 'temple', { calls: [], key: () => q2.shift()! }); } });
    expect(q2.length).toBe(0);
    expect(same(st, ref)).toBe(true);
    // null control: one key less (no heal) leaves other bytes
    const ref2 = before.clone(); const q3 = keysOf('Y~');
    cellEvents(ref2, { calls: [], key: () => { throw new Error('key'); }, line: () => { throw new Error('line'); }, battle: () => null, abort253: () => 1,
      onCall: n => { if (n === 'svc4') runService(ref2, 'temple', { calls: [], key: () => q3.shift()! }); } });
    expect(same(st, ref2)).toBe(false);
  });

  for (const [name, script] of [['training', 'YT_~'], ['temple', 'YCD_2~'], ['guild', 'YA_~'], ['shop', 'YAA_~E_A_~~'], ['inn', 'Y']] as [ServiceName, string][]) {
    it(`visit ${name}: the engine's bytes equal the verified routine with the same keys (and a different script does not)`, () => {
      const st = Mm2Engine.newGame(world(), 5);
      for (let k = 0; k < 6; k++) { const ch = charPtr(st.mem, k); st.mem.w32(ch + 0x66, 20000); if (name === 'training') st.mem.w32(ch + 0x62, xpNeeded(st.mem, ch)); }
      const ks = keysOf(script);
      const ref = direct(st, name, ks);
      run(st, { kind: 'visit', service: name });
      for (const k of ks) { expect(st.mode).toBe('service'); run(st, { kind: 'svcKey', key: k }); }
      if (name === 'inn') {
        // the sign-in hands over to the front end's roster screen (game-rules 19.2): the memory it opens on is the service's result
        expect(st.mode).toBe('front'); expect(st.fe!.screen).toBe('inn');
        expect(Buffer.from(st.fe!.snap.win).equals(Buffer.from(ref.win))).toBe(true);
      } else {
        expect(st.mode).toBe('explore');
        expect(same(st, ref)).toBe(true);
      }
      const alt = direct(Mm2Engine.newGame(world(), 5), name, keysOf('N'));
      expect(Buffer.from(alt.win).equals(Buffer.from(ref.win))).toBe(false);
    });
  }

  it('training through the service: an eligible member trains for the cost the screen showed', () => {
    const st = Mm2Engine.newGame(world(), 6);
    const ch = charPtr(st.mem, 0);
    st.mem.w32(ch + 0x62, xpNeeded(st.mem, ch)); st.mem.w32(ch + 0x66, 50000);
    const lv = st.mem.r8(ch + 0x20);
    run(st, { kind: 'visit', service: 'training' });
    press(st, 'Y');
    const tr = Mm2Engine.view(st).service!.training!;
    expect(tr.eligible).toBe(true);
    press(st, 'T_');
    expect(st.mem.r8(ch + 0x20)).toBe(lv + 1);
    expect(st.mem.r32(ch + 0x66)).toBe(50000 - tr.cost!);
    // null control: one experience point short is not eligible and T does nothing
    const s2 = Mm2Engine.newGame(world(), 6);
    const c2 = charPtr(s2.mem, 0);
    s2.mem.w32(c2 + 0x62, xpNeeded(s2.mem, c2) - 1); s2.mem.w32(c2 + 0x66, 50000);
    run(s2, { kind: 'visit', service: 'training' }); press(s2, 'Y');
    expect(Mm2Engine.view(s2).service!.training!.eligible).toBe(false);
    press(s2, 'T');
    expect(s2.mem.r8(c2 + 0x20)).toBe(lv);
  });

  it('the blacksmith: a list shows prices; buying pays the shown price and puts the item in the pack; selling pays it back', () => {
    const st = Mm2Engine.newGame(world(), 7);
    const ch = charPtr(st.mem, 0);
    st.mem.w32(ch + 0x66, 60000);
    run(st, { kind: 'visit', service: 'shop' });
    press(st, 'YA');
    const s = Mm2Engine.view(st).service!;
    expect(s.screen).toBe('shop-list');
    const j = s.shop!.stock.findIndex(q => q.id && q.price > 0 && q.price <= 60000);
    expect(j).toBeGreaterThanOrEqual(0);
    const item = s.shop!.stock[j];
    const free = [0, 1, 2, 3, 4, 5].find(k => st.mem.r8(ch + 0x3a + k) === 0)!;
    press(st, 'ABCDEF'[j]);
    expect(Mm2Engine.view(st).service!.message?.text).toBe('bought');
    expect(st.mem.r32(ch + 0x66)).toBe(60000 - item.price);
    expect(st.mem.r8(ch + 0x3a + free)).toBe(item.id);
    press(st, '_~E');
    const sell = Mm2Engine.view(st).service!.shop!;
    expect(sell.list).toBe('sell');
    expect(sell.stock[free].id).toBe(item.id);
    const gold = st.mem.r32(ch + 0x66);
    press(st, 'ABCDEF'[free]);
    expect(st.mem.r32(ch + 0x66)).toBe(gold + sell.stock[free].price);
    press(st, '_~~');
    expect(st.mode).toBe('explore');
  });

  it('save and restore in the middle of a service plays on identically', () => {
    const st = Mm2Engine.newGame(world(), 8);
    for (let k = 0; k < 6; k++) st.mem.w32(charPtr(st.mem, k) + 0x66, 9000);
    run(st, { kind: 'visit', service: 'shop' });
    press(st, 'YB');
    const b = Mm2Engine.restore(world(), Mm2Engine.save(st));
    expect(b.mode).toBe('service');
    expect(Mm2Engine.view(b).service).toEqual(Mm2Engine.view(st).service);
    for (const s of [st, b]) press(s, 'A_2A_~~');
    expect(Buffer.from(b.mem.win).equals(Buffer.from(st.mem.win))).toBe(true);
    expect(b.mode).toBe('explore');
  });

  it('keys: in a service every letter, digit, Space and Esc goes to it; the member view has stats, conditions and item ids', () => {
    const st = Mm2Engine.newGame(world(), 9);
    run(st, { kind: 'visit', service: 'guild' });
    const v = Mm2Engine.view(st);
    expect(modalKey('KeyA', v)).toEqual({ kind: 'svcKey', key: 0x41 });
    expect(modalKey('Digit3', v)).toEqual({ kind: 'svcKey', key: 0x33 });
    expect(modalKey('Escape', v)).toEqual({ kind: 'svcKey', key: 0x1b });
    expect(modalKey('ArrowUp', v)).toBeNull();
    const p = v.party[0];
    expect(p.stats.cur.length).toBe(7); expect(p.stats.base.length).toBe(7);
    expect(p.equippedItems.length + p.packItems.length).toBeGreaterThan(0);
    expect(p.equippedItems.every(i => i.id > 0 && typeof i.name === 'string')).toBe(true);
    expect(p.conds).toEqual([]);
    expect(p.age).toBeGreaterThan(0);
  });
});
