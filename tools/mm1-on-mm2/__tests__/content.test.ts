/**
 * MM1 on the MM2 engine, round R4 "content" (docs/mm1-on-mm2/design.md 8 R4): monsters, items, the member bridge, town services, the new game and saves.
 * The table tests run without data; the rest need both titles' files (skip cleanly otherwise). Retail bytes are read at run time only; assertions hold
 * counts and equalities, never names or text.
 */
import { describe, it, expect } from 'vitest';
import { haveBoth, builtWorld } from '../node-files';
import { Mm2Engine, newGameState, type Mm2State, type Mm2Cmd, type Mm2Event } from '../../mm2/remake/engine';
import { decodeMonsterHp } from '../../mm2/monsters';
import { g } from '../../mm2/rules-mem';
import { MM1_ITEM_TO_MM2, MM1_CLASS, MM2_CLASS, ITEM_PAGE, MM1_SPELL_TO_MM2, mm2Item, mm1Item, mm2ClassMask, alignTag, type ItemClass } from '../tables/items';
import { MONSTER_SLOTS, MIRROR_0, mm2MonsterId, mm1IndexOfId, TOUCH_TO_EFFECT, ABILITY_TO_VERB, chanceTier, mm2Small } from '../tables/monsters';
import { condToMm1, condToMm2, readField, writeField, FIELD_ROWS, MM2_REC } from '../tables/fields';
import { mm1ItemRec, mm1MonsterRec, MM1_MONSTER_COUNT, mm2ItemRecord } from '../content';
import { BALANCE } from '../tables/balance';
import { filled, LOOT_CLASSES } from '../town';
import { serviceScript, SKILL_MOUNTAINEER, SKILL_PATHFINDER, GUILD_PRICE, SKILL_PRICE } from '../translate/services';
import { tokens } from '../translate/events';
import { mm1Blocked, type M1m2World } from '../world';
import { M1m2Engine, worldFingerprint } from '../shell-entry';

const have = haveBoth();
const A = g;
const PX = -31217, PY = -31216, FACE = -31153;
let W: M1m2World | null = null;
const world = () => (W ??= builtWorld());
const run = (st: Mm2State, ...c: Mm2Cmd[]): Mm2Event[] => Mm2Engine.step(st, c);
const classOfMm2 = (id: number) => (Object.entries(MM2_CLASS).find(([, [lo, hi]]) => id >= lo && id <= hi)?.[0] ?? null) as ItemClass | 'E' | null;

describe('MM1 on MM2, R4: the integer tables', () => {
  it('items: every MM1 item lands in an MM2 id of its own class; the (id, flags) pairs are one to one and read back', () => {
    expect(MM1_ITEM_TO_MM2).toHaveLength(256);
    expect(new Set(MM1_ITEM_TO_MM2).size).toBe(256);
    for (const [c, [lo, hi]] of Object.entries(MM1_CLASS)) for (let i = lo; i <= hi; i++) expect(classOfMm2(mm2Item(i).id)).toBe(c);
    for (let i = 0; i < 256; i++) { const it = mm2Item(i); expect(mm1Item(it.id, it.flags)).toBe(i); }
    // the overflow per class is exactly what does not fit (R 25 / 23, B 35 / 26, D 35 / 28, C 15 / 12)
    const over = (c: keyof typeof MM1_CLASS) => Math.max(0, MM1_CLASS[c][1] - MM1_CLASS[c][0] + 1 - (MM2_CLASS[c][1] - MM2_CLASS[c][0] + 1));
    expect(ITEM_PAGE).toHaveLength((['A', 'R', 'B', 'D', 'C', 'M'] as const).reduce((a, c) => a + over(c), 0));
    // R4b: every paged item shares the MM2 id of an unpaged item of the same class (its own record is 256 + k: items-page.test.ts)
    const pagedSet = new Set(ITEM_PAGE.map(f => f[0]));
    for (const [o, b] of ITEM_PAGE) { expect(pagedSet.has(b)).toBe(false); expect(mm2Item(o).id).toBe(mm2Item(b).id); }
    expect(new Set(MM1_ITEM_TO_MM2.map(v => v & 0xff)).size).toBe(256 - ITEM_PAGE.length);
    // null control: an id map that drops the flags is not one to one
    expect(new Set(MM1_ITEM_TO_MM2.map(v => v & 0xff)).size).toBeLessThan(256);
  });
  it('items: class masks, alignment tags, spell powers', () => {
    expect(mm2ClassMask(0x20)).toBe(0x81);   // knight -> knight + barbarian
    expect(mm2ClassMask(0x01)).toBe(0x06);   // robber -> robber + ninja
    expect(mm2ClassMask(0x3f)).toBe(0xff);
    expect([0x00, 0x40, 0x80, 0xc0].map(alignTag)).toEqual([0, 0x80, 0x40, 0xc0]);
    expect(MM1_SPELL_TO_MM2).toHaveLength(94);
    const used = MM1_SPELL_TO_MM2.filter(v => v >= 0);
    expect(new Set(used).size).toBe(used.length);
    for (const v of used) expect(v).toBeLessThan(96);
  });
  it('monsters: tier = MM1 level, record = MM1 index; MM1\'s missing slots hold level-10 copies; record 0 has a mirror for fixed fights', () => {
    for (let i = 0; i < 0xc3; i++) { expect(MONSTER_SLOTS[i]).toBe(i); expect(MONSTER_SLOTS[i] >> 4).toBe(i >> 4); }
    for (let s = 0xc3; s <= 0xdf; s++) { expect(MONSTER_SLOTS[s] >> 4).toBe(9); expect(MONSTER_SLOTS[s] & 15).toBe(s & 15); }
    expect(MONSTER_SLOTS[MIRROR_0]).toBe(0);
    for (let s = 0xe2; s <= 0xe6; s++) expect(MONSTER_SLOTS[s]).toBe((s - 0xe2) * 16);
    for (let i = 0; i < 0xc3; i++) { const id = mm2MonsterId(i); expect(id).not.toBe(0); expect(MONSTER_SLOTS[id]).toBe(i); expect(mm1IndexOfId(id)).toBe(i); }
    expect(TOUCH_TO_EFFECT).toHaveLength(26); expect(ABILITY_TO_VERB).toHaveLength(33);
    for (const v of TOUCH_TO_EFFECT.slice(1)) expect(v >= 1 && v <= 30).toBe(true);
    expect([0, 9, 30, 60, 100].map(chanceTier)).toEqual([0, 1, 3, 4, 7]);
    expect(mm2Small(250)).toBe(0x20 | 24);
  });
  it('the member bridge: the condition bijection and the item pair are exact over every byte', () => {
    const seen = new Set<number>();
    for (let v = 0; v < 256; v++) { const w = condToMm2(v); seen.add(w); expect(condToMm1(w)).toBe(v); }
    expect(seen.size).toBe(256);
    expect([0xc0, 0xa0, 0xff, 0x40, 0x20, 0x10, 0x01].map(condToMm2)).toEqual([0x81, 0x82, 0xff, 0x40, 0x20, 0x08, 0x10]);
    const mem = new Uint8Array(MM2_REC), m = { r8: (a: number) => mem[a], w8: (a: number, v: number) => { mem[a] = v & 0xff; } };
    for (const row of FIELD_ROWS) for (const v of [0, 1, 0x3b, 0x80, 0xc0, 0xff]) { writeField(m, 0, row, v); expect(readField(m, 0, row)).toBe(v); }
    const itemRow = FIELD_ROWS.find(r => r[0] === 0x40)!;
    for (let v = 0; v < 256; v++) { writeField(m, 0, itemRow, v); expect(mem[0x34]).toBe(mm2Item(v).flags); expect(readField(m, 0, itemRow)).toBe(v); }
  });
  it('service scripts: token counts and skips land where MM2\'s own skill seller lands', () => {
    let k = 0;
    const text = () => k++;
    const g0 = serviceScript('guild', text, 0x04)!, mt = serviceScript('mountain', text, 1)!, pt = serviceScript('path', text, 1)!;
    // no 0xFF inside a script (segments are 0xFF-terminated in the record)
    for (const b of [g0, mt, pt]) expect(b.includes(0xff)).toBe(false);
    expect(tokens(g0)).toBeGreaterThan(0); expect(tokens(mt)).toBe(tokens(pt));
    // the skill sale: the shape of MM2's own (first skip 0x0A, writes of 0x0B / 0xB0 for the mountaineer)
    expect(mt.slice(9, 13)).toEqual([0x15, 0x09, 0x6d, 0x0f]);
    expect(mt.slice(15, 21)).toEqual([0x24, SKILL_PRICE & 0xff, SKILL_PRICE >> 8, 0x11, 0x0a, 0x18]);
    expect(mt[24]).toBe(SKILL_MOUNTAINEER); expect(pt[24]).toBe(SKILL_PATHFINDER);
    expect(g0.slice(6, 9)).toEqual([0x24, GUILD_PRICE & 0xff, GUILD_PRICE >> 8]);
    expect(serviceScript('guild', () => null, 1)).toBeNull();
    expect(serviceScript('guild', text, 0)).toBeNull();
  });
});

describe.skipIf(!have)('MM1 on MM2, R4: content on the user\'s files', () => {
  it('every MM1 monster record is the MM2 record of its slot (HP, attacks, uses, touch, undead, AC); null control: MM2\'s own buffer', () => {
    const w = world(), mm2 = builtWorld({ content: 'mm2' });
    let differs = 0;
    for (let s = 0; s < 256; s++) {
      const idx = MONSTER_SLOTS[s], r = w.monstersRaw.subarray(s * 26, s * 26 + 26);
      if (idx < 0) { expect([...r]).toEqual([...mm2.monstersRaw.subarray(s * 26, s * 26 + 26)]); continue; }
      const m = mm1MonsterRec(w.mm1.exe, idx);
      expect(idx).toBeLessThan(MM1_MONSTER_COUNT);
      const hp = decodeMonsterHp(r[0x0e]), want = Math.max(1, (m.hp * 4.5 * (BALANCE.bands[idx >> 4]?.hp ?? 100)) / 100);   // R5: the band's calibration factor (band 12 has none: identity)
      expect(Math.abs(hp - want)).toBeLessThanOrEqual(Math.max(1, want * 0.1));
      expect((r[0x14] & 15) + 1).toBe(Math.max(1, Math.min(16, m.attacks)));
      expect(r[0x12] & 0x1f).toBe(m.touch & 0x80 ? 0 : TOUCH_TO_EFFECT[m.touch]);
      expect(!!(r[0x12] & 0x80)).toBe(m.undead);
      expect(r[0x15]).toBe(mm2.monstersRaw[s * 26 + 0x15]);   // the picture stays MM2's (no art before review)
      for (let i = 0; i < 14; i++) expect(r[i] & 0x7f).toBe((m.name[i] || 0x20) & 0x7f);
      if ([...r].some((b, i) => b !== mm2.monstersRaw[s * 26 + i])) differs++;
    }
    expect(differs).toBeGreaterThan(190);
    expect(w.monsterNames[0xe0]).toBe(w.monsterNames[0]);
  }, 60000);
  it('every MM1 item is the MM2 record of its id (class mask, damage / AC, price, power); unused MM2 ids keep MM2\'s records', () => {
    const w = world(), mm2 = builtWorld({ content: 'mm2' });
    const owned = new Set(MM1_ITEM_TO_MM2.map(v => v & 0xff));
    for (let id = 0; id < 256; id++) if (!owned.has(id)) expect([...w.itemsRaw.subarray(id * 20, id * 20 + 20)]).toEqual([...mm2.itemsRaw.subarray(id * 20, id * 20 + 20)]);
    const pagedSet = new Set(ITEM_PAGE.map(f => f[0]));
    for (let i = 1; i < 256; i++) {
      if (pagedSet.has(i)) continue;   // paged items own records 256+ (items-page.test.ts)
      const r = mm1ItemRec(w.mm1.exe, i), { id, flags } = mm2Item(i), rec = w.itemsRaw.subarray(id * 20, id * 20 + 20);
      expect(rec[0x0d]).toBe(mm2ClassMask(r.disable));
      expect(rec[0x12] | (rec[0x13] << 8)).toBe(r.cost);
      expect([...rec]).toEqual([...mm2ItemRecord(r, mm2.itemsRaw.subarray(id * 20, id * 20 + 20), flags === 0xff ? 0 : flags & 0x3f)]);
      if (r.cls !== 'M') expect(rec[0x0e]).not.toBe(0xf0);   // only misc items may be unequippable
    }
  }, 60000);
  it('loot rows roll only ids MM1 fills; the helm row is never picked; Fly and Nature\'s Gate name MM1 overland screens', () => {
    const w = world(), c = w.content!;
    const owned = new Set(MM1_ITEM_TO_MM2.map(v => v & 0xff));
    LOOT_CLASSES.forEach((cl, k) => {
      if (cl === 'E') return;
      const [base, ...ranges] = c.loot[k];
      for (const r of ranges) { expect(r).toBeLessThanOrEqual(filled(cl)); for (let d = 1; d <= r; d++) expect(owned.has(base + d)).toBe(true); }
    });
    for (const s of c.fly) expect(s >= 14 && s <= 33).toBe(true);
    for (const [s] of c.gate) expect(s >= 14 && s <= 33).toBe(true);
    expect(c.townScreens).toEqual([0, 1, 2, 3, 4]);
  });
  it('the guild square: Y, the pool pays 500, every member gets the town\'s guild bit and MM2\'s guild opens; the skill square teaches one member', () => {
    const w = builtWorld({ roster: 'mm2' }), ev = w.ext.events!;
    // a guild beside each of the five inns; the two skill teachers in Sorpigal (screen 0) only (the user's choice)
    expect(ev.services.filter(x => x.kind === 'guild').map(x => x.screen).sort()).toEqual([0, 1, 2, 3, 4]);
    expect(ev.services.filter(x => x.kind !== 'guild').map(x => `${x.kind}@${x.screen}`).sort()).toEqual(['mountain@0', 'path@0']);
    for (const kind of ['guild', 'mountain'] as const) {
      const sv = ev.services.find(x => x.screen === 0 && x.kind === kind)!;
      // a neighbour square MM1 can step from onto the service square
      const sc = w.mm1.screens[0];
      let from: [number, number, number] | null = null;
      for (let f = 0; f < 4 && !from; f++) {
        const x = (sv.cell & 15) - [0, 1, 0, -1][f], y = (sv.cell >> 4) - [1, 0, -1, 0][f];
        if (x >= 0 && x < 16 && y >= 0 && y < 16 && !mm1Blocked(sc, (y << 4) | x, f)) from = [x, y, f];
      }
      expect(from).not.toBeNull();
      const st = newGameState(w, 3, { screen: 0, x: from![0], y: from![1], facing: from![2], equipAll: false });
      const m = st.mem, n = (m.r16(A(-31066)) << 16) >> 16, rec = (k: number) => A(-10814) + 130 * m.r16(A(-31082) + 2 * k);
      for (let k = 0; k < n; k++) { m.w32(rec(k) + 0x66, 1000); m.w8(rec(k) + 0x79, 0); m.w8(rec(k) + 0x50, 0); m.w8(rec(k) + 0x26, 0); }
      expect(m.r8(A(FACE))).toBe([0x4e, 0x45, 0x53, 0x57][from![2]]);
      run(st, { kind: 'move', dir: 'forward' });
      expect([m.r8(A(PX)), m.r8(A(PY))]).toEqual([sv.cell & 15, sv.cell >> 4]);
      expect(`${kind} ${st.mode}`).toBe(`${kind} event`);
      run(st, { kind: 'answer', key: 0x59 });
      const gold = Array.from({ length: n }, (_, k) => m.r32(rec(k) + 0x66)).reduce((a, b) => a + b, 0);
      if (kind === 'guild') {
        expect(gold).toBe(1000 * n - GUILD_PRICE);
        for (let k = 0; k < n; k++) expect(m.r8(rec(k) + 0x79) & m.r8(A(-26281))).not.toBe(0);
        expect(st.mode).toBe('service');
      } else {
        run(st, { kind: 'answer', key: 0x31 });
        expect(Array.from({ length: n }, (_, k) => m.r32(rec(k) + 0x66)).reduce((a, b) => a + b, 0)).toBe(1000 * n - SKILL_PRICE);
        expect(m.r8(rec(0) + 0x50) & 15).toBe(SKILL_MOUNTAINEER);
        for (let k = 1; k < n; k++) expect(m.r8(rec(k) + 0x50)).toBe(0);
      }
    }
  }, 60000);
  it('a new game: MM2\'s front end makes characters (8 classes), the roster screen sets out from Sorpigal, the party walks and fights', () => {
    const w = world();
    expect(w.rosterRaw.every(b => b === 0)).toBe(true);
    const st = M1m2Engine.newGame(w, 5, { front: true }) as Mm2State;
    expect(st.mode).toBe('front');
    run(st, { kind: 'menu', item: 'create' });
    const ks: number[] = [];
    for (let r = 0; r < 2; r++) { ks.push(0x0d); for (let c = 0; c < 8; c++) ks.push(0x31 + c, 0x31, 0x31, 0x31, 0x41 + r, 0x42 + c, 0x0d); }
    ks.push(0x1b);
    for (const k of ks) run(st, { kind: 'feKey', key: k });
    const made = Array.from({ length: 24 }, (_, k) => k).filter(k => st.mem.r8(A(-10814) + 130 * k + 0x0b) === 1);
    expect(made.length).toBeGreaterThan(0);
    const classes = new Set(made.map(k => st.mem.r8(A(-10814) + 130 * k + 0x0f)));
    expect(classes.size).toBeGreaterThan(1);
    if (st.mode === 'front' && Mm2Engine.view(st).front?.screen !== 'title') run(st, { kind: 'feKey', key: 0x1b });
    run(st, { kind: 'menu', item: 'town' });
    expect(Mm2Engine.view(st).front?.screen).toBe('roster');
    for (const k of made.slice(0, 6)) run(st, { kind: 'feKey', key: k + 1 });
    run(st, { kind: 'feKey', key: 0x5a });
    expect(st.mode).toBe('explore');
    const v = Mm2Engine.view(st);
    expect(v.pose.screen).toBe(0);
    expect(v.party.length).toBe(Math.min(6, made.length));
    expect([v.pose.x, v.pose.y]).toEqual([8, 3]);   // Sorpigal's inn exit (tools/mm1/remake/image.ts TOWN_STARTS)
    // walk: a few steps forward / turns, some refused by walls
    let moved = 0;
    for (let i = 0; i < 12; i++) {
      const before = `${Mm2Engine.view(st).pose.x},${Mm2Engine.view(st).pose.y}`;
      run(st, { kind: 'move', dir: 'forward' });
      if (`${Mm2Engine.view(st).pose.x},${Mm2Engine.view(st).pose.y}` !== before) moved++; else run(st, { kind: 'turn', by: 1 });
      // the invented squares beside the inn ask Y / N: no
      for (let n = 0; n < 3 && (st.mode as string) === 'event'; n++) run(st, { kind: 'answer', key: 0x4e });
      if ((st.mode as string) !== 'explore') break;
    }
    expect(moved).toBeGreaterThan(0);
    // fight: meet monsters of Sorpigal's tier; every one is an MM1 record (slot < 0xC3 or a level-10 copy)
    let st2 = st;
    for (let seed = 0; seed < 20; seed++) {
      st2 = M1m2Engine.restore(w, M1m2Engine.save(st)) as Mm2State;
            run(st2, { kind: 'encounter' });
      if (st2.mode === 'prompt') run(st2, { kind: 'prompt', choice: 'attack' });
      if (st2.mode === 'battle') break;
    }
    expect(st2.mode).toBe('battle');
    for (const q of Mm2Engine.view(st2).battle!.monsters) expect(MONSTER_SLOTS[q.id]).toBeGreaterThanOrEqual(0);
    for (let r = 0; r < 60 && st2.mode === 'battle'; r++) run(st2, { kind: 'round' });
    expect(['explore', 'battle', 'over', 'chest', 'event']).toContain(st2.mode);
  }, 120000);
  it('saves round-trip with the extension state and the world fingerprint; another world build refuses the save', () => {
    const w = world();
    const st = newGameState(w, 9, { screen: 0, equipAll: false });
    st.ext![5] = 0x5a;
    const b = M1m2Engine.save(st), o = JSON.parse(new TextDecoder().decode(b));
    expect(o.m1m2).toBe(worldFingerprint(w));
    const back = M1m2Engine.restore(w, b) as Mm2State;
    expect(back.ext![5]).toBe(0x5a);
    expect(Buffer.from(M1m2Engine.save(back)).equals(Buffer.from(b))).toBe(true);
    const other = builtWorld({ content: 'mm2' });
    expect(worldFingerprint(other)).not.toBe(worldFingerprint(w));
    expect(() => M1m2Engine.restore(other, b)).toThrow(/another world build/);
  }, 60000);
});
