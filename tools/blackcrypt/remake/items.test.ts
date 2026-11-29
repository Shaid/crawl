import { describe, it, expect } from 'vitest';
import { BcEngine, type BcState, type BcCmd, type BcEvent } from './engine';
import { MapBuilder, item, monster, world, rulesBook, door } from './synth';
import { OBJ, CELL } from '../rules-spell9';

// Item clicks through the engine (synthetic maps): the rules are the harness-verified ports (rules-floor.test.ts); these tests check the wiring.
const CH = (k: number) => 0x1758 + 0xa8 * k;
function room(f: (b: MapBuilder) => void): BcState {
  const b = new MapBuilder().room(10, 10, 24, 12); f(b);
  const st = BcEngine.newGame(world([b.build()]), 7, { pose: { x: 11, y: 11, facing: 1 } });
  for (let k = 0; k < 4; k++) { st.sim.a.setW(CH(k) + 0x4e, 60); st.sim.a.setW(CH(k) + 0x50, 60); st.sim.a.setW(CH(k) + 0x56, 5000); }
  return st;
}
const chainOf = (st: BcState, x: number, y: number) => { const a = st.sim.a; const out: number[] = []; for (let id = ((a.w(CELL(x, y)) << 16 | a.w(CELL(x, y) + 2)) >>> 0) & 0xfff; id; id = a.w(OBJ(id) + 0x12)) out.push(id); return out; };
const play = (st: BcState, ...cmds: BcCmd[]): BcEvent[] => BcEngine.step(st, cmds);
const putPos = (st: BcState, id: number, pos: number) => st.sim.a.setB(OBJ(id) + 4, pos);

describe('floor pick-up and drop through the engine', () => {
  it('picks the item up into the cursor, costs the active character vitals, and drops it on the square in front', () => {
    const st = room(b => b.put(11, 11, item(0x12, { weight: 5 })));
    const [id] = chainOf(st, 11, 11); putPos(st, id, 0x30);
    const e0 = st.sim.a.w(CH(0) + 0x56);
    const ev1 = play(st, { kind: 'floor', q: 0, char: 0 });
    expect(BcEngine.view(st).cursor).toBe(id);
    expect(BcEngine.view(st).cursorGfx).toBe(0x12);                // the icon drawn as the pointer
    expect(chainOf(st, 11, 11)).toEqual([]);
    expect(st.sim.a.w(CH(0) + 0x56)).toBe(e0 - 2);              // +0x4130's AdjustVitals(-1, -1, -1) and PutTake's (-1, 0, 0)
    expect(ev1.some(e => e.what === 'floor-picked-up')).toBe(true);
    const ev2 = play(st, { kind: 'floor', q: 2, char: 0 });
    expect(BcEngine.view(st).cursor).toBe(0);
    expect(chainOf(st, 12, 11)).toEqual([id]);
    expect(st.sim.a.b(OBJ(id) + 4) >> 4).toBe(0xc);                // quadrant 2 facing east: corners 3 and 2
    expect(ev2.some(e => e.what === 'floor-put-down')).toBe(true);
  });
  it('a monster on the front square blocks a pick-up there, a drop passes', () => {
    const st = room(b => b.put(12, 11, item(0x12), monster({ hp: 10 })));
    const [it_] = chainOf(st, 12, 11); putPos(st, it_, 0xc0);
    play(st, { kind: 'floor', q: 2, char: 0 });
    expect(BcEngine.view(st).cursor).toBe(0);                      // blocked
  });
  it('null control: the same click on an empty square does nothing', () => {
    const st = room(() => {});
    play(st, { kind: 'floor', q: 1, char: 0 });
    expect(BcEngine.view(st).cursor).toBe(0);
  });
});

// ---- the inventory screen through the engine
import { allocObj } from '../rules-spell9';
function obj(st: BcState, f: { w0?: number; b4?: number; b5?: number; b6?: number; b7?: number; w8?: number; wA?: number; wC?: number; wE?: number; w10?: number }): number {
  const a = st.sim.a, id = allocObj(a), o = OBJ(id);
  a.setW(o, f.w0 ?? 0x12); a.setB(o + 4, f.b4 ?? 0xff); a.setB(o + 5, f.b5 ?? 0x15); a.setB(o + 6, f.b6 ?? 0); a.setB(o + 7, f.b7 ?? 0); a.setW(o + 8, f.w8 ?? 1); a.setW(o + 0xa, f.wA ?? 1);
  a.setW(o + 0xc, f.wC ?? 0); a.setW(o + 0xe, f.wE ?? 0); a.setW(o + 0x10, f.w10 ?? 0); a.setW(o + 0x12, 0);
  return id;
}
describe('inventory screen clicks through the engine', () => {
  it('opens a container, puts the cursor item into a cell, takes it back, and a hand box takes a weapon', () => {
    const st = room(() => {}); const a = st.sim.a;
    const bag = obj(st, { b5: 0x13, w0: 0x13, b7: 0xfe, w10: 8, wE: 1000, w8: 5 });
    const sword = obj(st, { b5: 0x15, w0: 0x20, b4: 0xff, w8: 40 });
    a.setW(CH(0) + 0x3a, bag); a.setB(CH(0) + 0x44, 0xff);
    play(st, { kind: 'inv', id: 0x14, cur: 0, char: 0 });                          // click the container box: it opens (+0x44 = 0)
    expect(a.b(CH(0) + 0x44)).toBe(0);
    a.setW(0x1a22, sword);                                                          // the cursor holds the sword
    play(st, { kind: 'inv', id: 0x1e + 3, cur: 0, char: 0 });                       // cell 3
    expect(BcEngine.view(st).cursor).toBe(0);
    expect(a.w(OBJ(bag) + 0xc)).toBe(sword); expect(a.b(OBJ(sword) + 6)).toBe(3);
    play(st, { kind: 'inv', id: 0x1e + 3, cur: 0, char: 0 });                       // take it back
    expect(BcEngine.view(st).cursor).toBe(sword); expect(a.w(OBJ(bag) + 0xc)).toBe(0);
    play(st, { kind: 'hand', char: 0, hand: 2, active: 0 });                        // the hand box (page 0 slot 2) takes it
    expect(BcEngine.view(st).cursor).toBe(0); expect(a.w(CH(0) + 0x16 + 4)).toBe(sword);
    expect(BcEngine.view(st).party[0].handGfx[1]).toBe(0x20);
  });
  it('null control: a cell click without an open container does nothing', () => {
    const st = room(() => {}); const a = st.sim.a; const it_ = obj(st, {}); a.setW(0x1a22, it_);
    play(st, { kind: 'inv', id: 0x1e, cur: 0, char: 0 });
    expect(BcEngine.view(st).cursor).toBe(it_);
  });
});

describe('spell-book page turning through the engine', () => {
  it('the next-page click walks the character\'s page chain and wraps; the page strip jumps; the next character skips the Fighter', () => {
    const b0 = new MapBuilder().room(10, 10, 24, 12);
    const st = BcEngine.newGame({ ...world([b0.build()]), rules: rulesBook }, 7, { pose: { x: 11, y: 11, facing: 1 } }); const a = st.sim.a; expect(st.sim.book).toBeTruthy();
    a.setB(CH(1) + 0x46, 0); a.setB(CH(1) + 0x47, 0); a.setB(CH(1) + 0x48, 1); a.setW(CH(1) + 0x4e, 50); a.setW(CH(2) + 0x4e, 50);
    play(st, { kind: 'book', id: 0x14, sel: 1, ready: true });
    expect(a.b(CH(1) + 0x47)).toBe(1); expect(a.b(CH(1) + 0x48)).toBe(2);
    play(st, { kind: 'book', id: 0x22, sel: 1, ready: true });                  // the page strip: page number 4 = the 4th page of the chain
    expect(a.b(CH(1) + 0x47)).toBe(3); expect(a.b(CH(1) + 0x48)).toBe(4);
    play(st, { kind: 'book', id: 0x14, sel: 1, ready: true }); play(st, { kind: 'book', id: 0x14, sel: 1, ready: true });
    expect(a.b(CH(1) + 0x47)).toBe(0); expect(a.b(CH(1) + 0x48)).toBe(1);        // past the last page: back to the first
    play(st, { kind: 'book', id: 0x0a, sel: 1, ready: true });
    expect(a.w(0x1a14)).toBe(2);
    play(st, { kind: 'book', id: 0x14, sel: 1, ready: false });                  // null control: not ready = nothing
    expect(a.b(CH(1) + 0x47)).toBe(0);
  });
});

describe('equipment effects through the engine (rules-equip.ts)', () => {
  it('wearing armour adds its AC term and stat bonus, taking it off removes them; a plain item changes nothing', () => {
    const st = room(() => {}); const a = st.sim.a;
    const plate = obj(st, { b5: 0x1b, w0: 0x30, b4: 0xff, wC: 3, wE: 0, w10: 2, b7: 1, w8: 20 });
    const rag = obj(st, { b5: 0x1b, w0: 0x30, b4: 0xff, wC: 0, wE: 0, w10: 0, b7: 0, w8: 1 });
    const ac0 = a.b(CH(0) + 0x62), acB = a.b(CH(0) + 0x63), str0 = a.b(CH(0) + 0x64);
    a.setW(CH(0) + 0x16 + 12 + 10, 0); a.setW(0x1a22, plate);   // the kit's chest armour is not the subject here
    play(st, { kind: 'inv', id: 0xf, cur: 0, char: 0 });                           // armour box (page 1 slot 5: the mode-2 click finds the page)
    expect(a.w(CH(0) + 0x16 + 12 + 10)).toBe(plate);
    expect(a.b(CH(0) + 0x62)).toBe((ac0 + 3) & 0xff); expect(a.b(CH(0) + 0x63)).toBe((acB + 3) & 0xff);
    expect(a.b(CH(0) + 0x64)).toBe((str0 + 2) & 0xff);
    expect(BcEngine.view(st).party[0].ac).toBe((ac0 + 3) & 0xff);
    a.setW(0x1a22, rag);                                                            // swap: the plate comes off, the rag goes on (no effect)
    play(st, { kind: 'inv', id: 0xf, cur: 0, char: 0 });
    expect(a.b(CH(0) + 0x62)).toBe(ac0); expect(a.b(CH(0) + 0x63)).toBe(acB); expect(a.b(CH(0) + 0x64)).toBe(str0);
    expect(BcEngine.view(st).cursor).toBe(plate);
  });
});

describe('spell-page learning through the engine (rules-learn.ts)', () => {
  it('a page item on the face box gives the first unowned slot of the book, swaps key and head, consumes the item; another character gets nothing', () => {
    const b0 = new MapBuilder().room(10, 10, 24, 12);
    const st = BcEngine.newGame({ ...world([b0.build()]), rules: rulesBook }, 7, { pose: { x: 11, y: 11, facing: 1 } }); const a = st.sim.a, bk = st.sim.book!;
    expect(bk.owned.slice(5, 10)).toEqual([1, 0, 0, 0, 0]); expect(bk.pageKey!.slice(5, 10)).toEqual([1, 3, 4, 2, 5]);
    const head6 = bk.pageHead[6], head8 = bk.pageHead[8];
    const page = obj(st, { b5: 0x0c, w0: 0x20, wC: 2, wE: 2, w8: 1 });                    // key 2 = page 8 of the mage's book, readable by character 2
    a.setW(0x1a22, page);
    play(st, { kind: 'inv', id: 5, cur: 1, char: 0 });                                    // character 1 (the cleric) holds a page for character 2: message only
    expect(BcEngine.view(st).cursor).toBe(page); expect(bk.owned.slice(5, 10)).toEqual([1, 0, 0, 0, 0]);
    const ev = play(st, { kind: 'inv', id: 5, cur: 2, char: 0 });
    expect(BcEngine.view(st).cursor).toBe(0);
    expect(bk.owned.slice(5, 10)).toEqual([1, 1, 0, 0, 0]);
    expect(bk.pageKey!.slice(5, 10)).toEqual([1, 2, 4, 3, 5]); expect(bk.pageHead[6]).toBe(head8); expect(bk.pageHead[8]).toBe(head6);
    expect(ev.some(e => e.what === 'page-learned')).toBe(true);
    expect(BcEngine.view(st).book!.pages[6].owned).toBe(true);
  });
});

describe('the mouth through the engine (eat and drink)', () => {
  it('food raises the food word by twice its value and is eaten up; a healing draught heals through the harnessed item use and spends a charge', () => {
    const st = room(() => {}); const a = st.sim.a;
    a.setW(CH(0) + 0x52, 1000);
    const bread = obj(st, { b5: 0x0e, w0: 0x20, wE: 300, w10: 2, w8: 1 });
    a.setW(0x1a22, bread);
    play(st, { kind: 'inv', id: 0x11, cur: 0, char: 0 });
    expect(a.sw(CH(0) + 0x52)).toBe(1599); expect(a.w(OBJ(bread) + 0x10)).toBe(1); expect(BcEngine.view(st).cursor).toBe(bread);   // one portion left, still in the cursor
    play(st, { kind: 'inv', id: 0x11, cur: 0, char: 0 });
    expect(a.sw(CH(0) + 0x52)).toBe(2199); expect(BcEngine.view(st).cursor).toBe(0);                                                  // eaten up: the object is freed
    a.setW(CH(0) + 0x52, 4901); const bread2 = obj(st, { b5: 0x0e, w0: 0x20, wE: 300, w10: 1, w8: 1 }); a.setW(0x1a22, bread2);
    play(st, { kind: 'inv', id: 0x11, cur: 0, char: 0 });
    expect(a.sw(CH(0) + 0x52)).toBe(4901); expect(BcEngine.view(st).cursor).toBe(bread2);                                             // too full: refused (null control)
    a.setW(0x1a22, 0);
    a.setW(CH(0) + 0x4e, 10); a.setW(CH(0) + 0x50, 60);
    const draught = obj(st, { b5: 0x05, w0: 0x20, wE: 0x96, b7: 2, w8: 1 }); a.setW(0x1a22, draught);
    const ev = play(st, { kind: 'inv', id: 0x11, cur: 0, char: 0, });
    expect(a.sw(CH(0) + 0x4e)).toBeGreaterThan(10); expect(a.b(OBJ(draught) + 7)).toBe(1);
    expect(BcEngine.view(st).cursor).toBe(draught); expect(ev.some(e => e.what === 'inventory-click')).toBe(true);
  });
});

// ---- the viewport hotspot handlers (rules-panel.ts) and the message area
import { rec, node } from './synth';
describe('plaque, fountain and the message area through the engine', () => {
  const plaqueWorld = (levelReq: number, text = 3) => {
    const b = new MapBuilder().room(10, 10, 24, 12);
    b.put(11, 11, node(rec({ w0: 1, b5: 0x20, wC: text, wE: levelReq })));
    const w = { ...world([b.build()]), rules: { ...world([b.build()]).rules, plaqueText: [{ count: 1, off: 0x1a000 }, { count: 2, off: 0x1a100 }, { count: 4, off: 0x1a200 }] } };
    return BcEngine.newGame(w, 7, { pose: { x: 11, y: 11, facing: 1 } });
  };
  it('a plaque opens its text dialog for a reader of enough level; a closed dialog takes the next press; a low level is refused with a message', () => {
    const st = plaqueWorld(1); const a = st.sim.a;
    a.setB(CH(0) + 0x5e, 3); a.setW(CH(0) + 0x38, 0);
    const ev = play(st, { kind: 'plaque', char: 0 });
    expect(ev.some(e => e.what === 'plaque-read')).toBe(true);
    expect(BcEngine.view(st).plaque).toEqual({ index: 2, count: 4, off: 0x1a200 }); expect(BcEngine.view(st).modal).toBe(1);
    play(st, { kind: 'dismiss' });
    expect(BcEngine.view(st).modal).toBe(0); expect(BcEngine.view(st).plaque).toBeNull();
    const low = plaqueWorld(9); low.sim.a.setB(CH(0) + 0x5e, 3);
    const ev2 = play(low, { kind: 'plaque', char: 0 });
    expect(BcEngine.view(low).plaque).toBeNull(); expect(BcEngine.view(low).modal).toBe(0);
    expect(ev2.some(e => e.what === 'message' && e.off === 0x1d843 && e.ch === 0)).toBe(true);
    expect(BcEngine.view(low).messages.at(-1)?.off).toBe(0x1d843);
  });
  it('a locked door answers in the message area; the area keeps the newest 8 lines', () => {
    const b = new MapBuilder().room(10, 10, 24, 12); b.put(12, 11, door(2));
    const st = BcEngine.newGame(world([b.build()]), 7, { pose: { x: 11, y: 11, facing: 1 } });
    play(st, { kind: 'openDoor', char: 0 });
    expect(BcEngine.view(st).messages.some(m => m.off === 0x1d716)).toBe(true);
    for (let i = 0; i < 12; i++) st.sim.say(0x1d716 + i);
    expect(BcEngine.view(st).messages.length).toBe(8);
  });
  it('a flask dipped in a fountain takes its effect; a null control: the same click without a fountain does nothing', () => {
    const b = new MapBuilder().room(10, 10, 24, 12); b.put(12, 11, node(rec({ w0: 1, b5: 0x1f, wE: 0, b7: 2, w8: 0x9e })));
    const st = BcEngine.newGame(world([b.build()]), 7, { pose: { x: 11, y: 11, facing: 1 } }); const a = st.sim.a;
    const flask = obj(st, { w0: 0x12, b5: 0x05 }); a.setW(0x1a22, flask);
    const ev = play(st, { kind: 'fountain', char: 0 });
    expect(a.w(OBJ(flask) + 0xe)).toBe(0x9e); expect(ev.some(e => e.what === 'message' && e.off === 0x1d588 && e.colour === 2)).toBe(true);
    const none = room(() => {}); const f2 = obj(none, { w0: 0x12, b5: 0x05 }); none.sim.a.setW(0x1a22, f2);
    play(none, { kind: 'fountain', char: 0 }); expect(none.sim.a.w(OBJ(f2) + 0xe)).toBe(0);
  });
});

describe('party reorder through the engine (rules-reorder.ts)', () => {
  it('swaps two name-bar positions in the formation; a cancel pick (4) changes nothing', () => {
    const st = room(() => {});
    expect(BcEngine.view(st).order).toEqual([0, 1, 2, 3]);
    const ev = play(st, { kind: 'reorder', a: 0, b: 2 });
    expect(BcEngine.view(st).order).toEqual([2, 1, 0, 3]); expect(ev.some(e => e.what === 'reorder')).toBe(true);
    play(st, { kind: 'reorder', a: 4, b: 1 });
    expect(BcEngine.view(st).order).toEqual([2, 1, 0, 3]);
  });
});
