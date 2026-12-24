/**
 * The shared inventory and map over Black Crypt (docs/remake-game-view-plan.md phases 1c, 1d) without a browser: the same moves through the original surface's input path
 * (`BcUi.pointer` at region centres) and through the shared screens (`SharedScreens.pointer` on the drawn scene) must give the same commands and the same save bytes.
 * Synthetic world; the region lists are the user's own and the tests skip without them.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { BcEngine, type BcCmd, type BcState } from './engine';
import { MapBuilder, world } from './synth';
import { BcUi, type UiOut } from './ui';
import { BcGameSource, tileNow } from './game-view';
import { SharedScreens } from '../../remake-ui/host';
import { WalkedMap } from '../../remake-ui/assist-map';
import { checkGameView } from '../../remake-ui/check';
import { revealAround } from '../rules-automap';
import { CELL } from '../rules-spell9';
import { mapTiles, mapFrame } from '../rules-picker';
import { allocObj, OBJ } from '../rules-spell9';
import { readRegionLists, type RegionLists } from '../rules-input';
import type { Region } from '../../remake-ui/kit/scene';

const S2 = resolve(__dirname, '../../../build/cache/blackcrypt/bcdft_s2_data.bin');
const lists: RegionLists | null = existsSync(S2) ? readRegionLists(new Uint8Array(readFileSync(S2))) : null;
vi.setConfig({ testTimeout: 60000 });   // whole saves are compared after every move
const suite = describe.skipIf(!lists);
const CH = (k: number) => 0x1758 + 0xa8 * k;

function game() {
  const b = new MapBuilder().room(10, 10, 24, 14); b.cells = b.cells.map(c => (c | 0x0ff00000) >>> 0);
  const st = BcEngine.newGame(world([b.build()]), 77, { pose: { x: 11, y: 11, facing: 1 } }), a = st.sim.a;
  const obj = (gfx: number, cls: number, o: { use?: number; weight?: number; b7?: number; wE?: number; w10?: number } = {}) => { const id = allocObj(a), p = OBJ(id); a.setW(p, gfx); a.setW(p + 2, 0xffff); a.setB(p + 4, o.use ?? 0xff); a.setB(p + 5, cls); a.setB(p + 6, 0); a.setB(p + 7, o.b7 ?? 0); a.setW(p + 8, o.weight ?? 5); a.setW(p + 0xa, 1); a.setW(p + 0xc, 0); a.setW(p + 0xe, o.wE ?? 0); a.setW(p + 0x10, o.w10 ?? 0); a.setW(p + 0x12, 0); return id; };
  for (let k = 0; k < 4; k++) { a.setW(CH(k) + 0x4e, 60); a.setW(CH(k) + 0x50, 60); for (const o of [0x52, 0x54, 0x56]) a.setW(CH(k) + o, 3000); }
  const bag = obj(0x13, 0x13, { b7: 0xfe, w10: 6, wE: 1000 }), blade = obj(0x20, 0x01, { weight: 40 }), food = obj(0x21, 0x0e, { wE: 100, w10: 3 }), helm = obj(0x22, 0x07), chest = obj(0x1a, 0x23, { w10: 8, wE: 1000 });
  a.setW(CH(0) + 0x3a, bag); a.setB(CH(0) + 0x44, 0xff); a.setW(CH(0) + 0x1c, blade); a.setW(CH(0) + 0x1a, food); a.setW(CH(1) + 0x1c, helm); a.setW(CH(1) + 0x1a, chest);
  return { st, blade, food, helm, chest };
}
interface Side { st: BcState; ui: BcUi; log: BcCmd[]; ids: ReturnType<typeof game>; tick(): void; queue: BcCmd[] }
function side(): Side & { send(o: UiOut): void } {
  const ids = game(), queue: BcCmd[] = [], log: BcCmd[] = [], st = ids.st;
  return { st, ids, queue, log, ui: new BcUi({ lists, tickMs: 160 }), send(o) { queue.push(...o.cmds); log.push(...o.cmds); }, tick() { BcEngine.step(st, queue.splice(0)); } };
}
/** the original surface: a press in the middle of a region (null = the right button on empty space) */
function original() {
  const s = side();
  return { ...s, press(id: number | null) { const v = BcEngine.view(s.st); if (id === null) s.send(s.ui.pointer(150, 60, 'right', v, [])); else { const r = s.ui.regionsNow([]).find(q => q.id === id)!; s.send(s.ui.pointer(r.x + (r.w >> 1), r.y + (r.h >> 1), 'left', v, [])); } s.tick(); }, key(k: string) { s.send(s.ui.key(k, BcEngine.view(s.st))!); s.tick(); } };
}
/** the shared screens, driven by the pointer on the scene last drawn */
function shared(o: { assist?: boolean; walked?: WalkedMap; /** a mouse; else a pen, which has the strike buttons as well */ mouse?: boolean } = {}) {
  const s = side(), src = new BcGameSource({ state: () => s.st, ui: s.ui, drawn: () => [], send: u => s.send(u), assist: !!o.assist, walked: o.walked }), scr = new SharedScreens(src); scr.assist = !!o.assist;
  let now = 0; const compose = () => scr.compose();
  const mid = (r: Region) => [r.x + r.w / 2, r.y + r.h / 2] as const, find = (id: string) => { compose(); const r = scr.core.scene.regions.find(q => q.id === id); if (!r) throw new Error(`no region ${id}`); return r; };
  const ev = (type: 'down' | 'up' | 'move', x: number, y: number, button: 'left' | 'right' = 'left') => { now += 16; return scr.pointer({ type, x, y, button, ...(o.mouse ? {} : { touch: true }) }, now); };
  scr.screen(); ev('move', 1, 1);
  return { ...s, src, scr, find, compose, ev,
    click(id: string) { const [x, y] = mid(find(id)); ev('move', x, y); ev('down', x, y); const out = ev('up', x, y); s.tick(); return out; },
    drag(from: string, to: string) { const a = mid(find(from)), b = mid(find(to)); ev('down', ...a); ev('move', ...b); ev('up', ...b); s.tick(); now += 160; compose(); scr.resume(now); s.tick(); },
    right() { ev('down', 480, 300, 'right'); s.tick(); }, key(k: string) { s.send(s.ui.key(k, BcEngine.view(s.st))!); s.tick(); } };
}
/** the save file's bytes */
const save = (s: { st: BcState }) => Buffer.from(BcEngine.save(s.st)).toString('latin1');
const R = (id: number) => `action:bc.r2.${id.toString(16).padStart(2, '0')}.left`, D = (id: number) => `drop:bc.r2.${id.toString(16).padStart(2, '0')}.left`;
/** bag open, blade into the bag, food out and eaten, the helm from the Cleric's hand onto the Fighter's head, pages, back */
const MOVES: (number | null)[] = [0x14, 0x0d, 0x1e, 0x0c, 0x11, 0x20, 0x01, 0x0d, 0x00, 0x0e, 0x06, 0x06, 0x1e, 0x0d, null];

suite('the shared inventory is the original\'s input', () => {
  it('fifteen moves by clicks: same commands, same save bytes as presses on the original screen, move by move', () => {
    const o = original(), s = shared(); o.key('F1'); s.key('F1'); expect(s.scr.screen()).toBe('inventory');
    let changed = 0, last = save(o);
    for (const id of MOVES) { o.press(id); if (id === null) s.right(); else s.click(R(id)); expect(s.log, String(id)).toEqual(o.log); const b = save(s); expect(b, String(id)).toBe(save(o)); if (b !== last) changed++; last = b; }
    expect(changed).toBeGreaterThan(8); expect(s.scr.screen()).toBe('frame'); expect(s.ui.st).toEqual(o.ui.st);
    expect(s.st.sim.a.w(CH(0) + 0x52)).toBeGreaterThan(3000);   // something was eaten
  });
  it('a drag is two presses: the same bytes as the two clicks', () => {
    const o = original(), s = shared(); for (const x of [o, s]) { x.key('F1'); } o.press(0x14); s.click(R(0x14));
    o.press(0x0d); o.press(0x21); s.drag(R(0x0d), D(0x21)); expect(s.log).toEqual(o.log); expect(save(s)).toBe(save(o));
    expect(BcEngine.view(s.st).party[0].boxItems).toEqual([expect.objectContaining({ id: s.ids.blade, cell: 3 })]);
    o.press(0x0c); o.press(0x11); s.drag(R(0x0c), D(0x11)); expect(save(s)).toBe(save(o));                     // food dragged onto the portrait
    o.press(0x21); expect(s.log.length).toBe(o.log.length - 1);
  });
  it('NULL CONTROLS: dropped on nothing, on itself or on a slot the game refuses, a drag changes no slot; refused = the item stays in hand, as after the clicks', () => {
    const s = shared(); s.key('F2'); const n = s.log.length;
    const a = s.find(R(0x0d)); s.ev('down', a.x + 9, a.y + 9); s.ev('move', 720, 598); s.ev('up', 720, 598); expect(s.log.length).toBe(n);
    s.ev('down', a.x + 9, a.y + 9); s.ev('move', a.x + 40, a.y + 40); s.ev('up', a.x + 40, a.y + 40); expect(s.log.length).toBe(n); expect(s.scr.plan.active).toBe(false);
    // the chest does not go into a small container box (+0x12128 refuses it): two presses, the box is unchanged and the chest is in hand
    s.drag(R(0x0c), D(0x14)); expect(s.st.sim.a.w(CH(1) + 0x3a)).toBe(0); expect(BcEngine.view(s.st).cursor).toBe(s.ids.chest); expect(s.log.length).toBe(n + 2);
    // while something is in hand no drag starts, and the click still works
    s.compose(); expect(s.scr.core.scene.regions.some(r => r.drag)).toBe(false); s.click(R(0x18)); expect(s.st.sim.a.w(CH(1) + 0x3a + 8)).toBe(s.ids.chest);
  });
  it('region audit at every step: each region names a listed action or is presentation; assist changes no command and no byte', () => {
    const p = shared(), q = shared({ assist: true }); p.key('F1'); q.key('F1');
    for (const id of MOVES.slice(0, -1) as number[]) for (const x of [p, q]) {
      x.click(R(id)); const s = x.compose(); if (!s) continue; const ids = new Set(x.src.actions().map(a => a.id));
      for (const r of s.regions) if (!r.id.startsWith('ui:')) expect(ids.has(r.id.replace(/^(action|drop):/, '')), r.id).toBe(true);
    }
    expect(q.log).toEqual(p.log); expect(save(q)).toBe(save(p));
  });
  it('the buttons around the screen send nothing to the game', () => {
    const s = shared(); s.key('F1'); const n = s.log.length;
    expect(s.click('ui:original')).toEqual({ original: true }); expect(s.click('ui:assist')).toEqual({ assist: true }); s.click('ui:why'); expect(s.log.length).toBe(n);
  });
});

suite('the exploring screen in the Eye of the Beholder arrangement', () => {
  const A = (id: number, b = 'left') => `action:bc.r1.${id.toString(16).padStart(2, '0')}.${b}`, Dr = (id: number) => A(id).replace('action:', 'drop:');
  /** the same press on both: the original at the region's centre, the frame wherever it draws that action */
  const pair = () => {
    const o = side(), s = shared(); for (const x of [o, s]) for (let k = 1; k < 4; k++) x.st.sim.a.setB(CH(k) + 0x49, 13);   // a memorised line for each caster
    const orig = (id: number, button: 'left' | 'right' = 'left') => { const v = BcEngine.view(o.st), r = o.ui.regionsNow([]).find(q => q.id === id)!; o.send(o.ui.pointer(r.x + (r.w >> 1), r.y + (r.h >> 1), button, v, [])); o.tick(); };
    const both = (id: number, b: 'left' | 'right' = 'left') => { orig(id, b); s.click(A(id, b)); expect(s.log, `${id} ${b}`).toEqual(o.log); expect(save(s), `${id} ${b}`).toBe(save(o)); };
    /** time passes in both: the key gate and the busy hands run out */
    const pass = (n: number) => { for (let i = 0; i < n; i++) for (const x of [o, s]) { x.send(x.ui.advance(160, BcEngine.view(x.st))); x.tick(); } };
    return { o, s, orig, both, pass };
  };
  it('is the screen while exploring; every region and right button names a listed action, and every arrow, hand, name and spell line the game lists is there', () => {
    for (const assist of [false, true]) {
      const s = shared({ assist }); expect(s.scr.screen()).toBe('frame'); const c = s.compose()!, ids = new Set(s.src.actions().map(a => a.id)), on = new Set(c.regions.map(r => r.id));
      for (const r of c.regions) { if (!r.id.startsWith('ui:')) expect(ids.has(r.id.replace(/^(action|drop):/, '')), r.id).toBe(true); if (r.alt) expect(ids.has(r.alt), r.alt).toBe(true); }
      for (const id of [1, 2, 3, 4, 5, 6, 8, 0xe, 0xa, 0xb, 0xc, 0xd, 0xf, 0x10, 0x11, 0x12, 0x14, 0x15, 0x1e, 0x1f, 0x28, 0x29, 0x32, 0x33, 0x3c, 0x3d, 0x3e, 0x3f, 0x47, 0x48, 0x49, 0x65, 0x66, 0x67, 0x68]) expect(on.has(A(id)), id.toString(16)).toBe(true);
      for (const id of [0x3c, 0x3d, 0x3e, 0x3f]) expect(on.has(A(id, 'right'))).toBe(true);
      expect(checkGameView(s.src.snapshot())).toEqual([]);
    }
  });
  it('the arrows, the hands with either button, the names, who acts, the caster tabs and the options give the bytes of the presses on the original', () => {
    const { both, pass, s } = pair(), start = save(s);
    for (const id of [2, 6, 2, 5, 3, 4, 1]) { both(id); pass(3); }
    for (const [id, b] of [[0x14, 'left'], [0x1f, 'left'], [0x14, 'left'], [0x3c, 'left'], [0x3c, 'right'], [0x3d, 'left'], [0x3f, 'right'], [0x3e, 'left'], [0x10, 'left'], [0x65, 'left'], [0x65, 'left'], [0xa, 'left'], [0xc, 'left'], [0x14, 'left'], [0x3e, 'left'], [0x48, 'left'], [0x49, 'left'], [0x50, 'left'], [8, 'left'], [0x5a, 'left'], [0x5a, 'left'], [9, 'left'], [2, 'left']] as const) { both(id, b); pass(4); }
    expect(save(s)).not.toBe(start); expect(s.log.map(c => c.kind)).toEqual(expect.arrayContaining(['move', 'turn', 'hand', 'attack', 'reorder', 'cast', 'rest']));
  });
  it('with a mouse there is no strike button: the right button on the hand is the strike', () => {
    const m = shared({ mouse: true }), pen = shared(), ids = (s: typeof m) => { s.compose(); return s.scr.core.scene.regions.map(r => r.id); };
    expect(ids(m)).not.toContain(A(0x3c)); expect(ids(pen)).toContain(A(0x3c));
    const r = m.find(A(0x14)); m.ev('down', r.x + 9, r.y + 9, 'right'); m.tick(); expect(m.log.at(-1)).toMatchObject({ kind: 'attack' });
    m.ev('move', 20, 20); expect(ids(m)).not.toContain(A(0x3c));
  });
  it('the right button: on either hand it is the attack press, with Shift the magic of the weapon, on a face it opens the inventory, on nothing the current member\'s', () => {
    const { o, s, orig } = pair(), right = (id: string, shift = false) => { const r = s.find(id); s.scr.pointer({ type: 'down', x: r.x + 9, y: r.y + 9, button: 'right', shift }, 1); s.ev('up', r.x + 9, r.y + 9, 'right'); s.tick(); };
    for (const [hand, box, b] of [[0x14, 0x3c, 'left'], [0x15, 0x3c, 'left'], [0x29, 0x3e, 'left'], [0x15, 0x3c, 'right']] as const) { orig(box, b); right(A(hand), b === 'right'); expect(s.log).toEqual(o.log); expect(s.log.at(-1)).toMatchObject({ kind: 'attack' }); }
    const n = s.log.length; right('action:bc.char.2'); expect(s.scr.screen()).toBe('inventory'); expect(s.ui.st.cur).toBe(2); s.right(); expect(s.scr.screen()).toBe('frame'); expect(s.log.length).toBe(n);
    s.compose(); s.ev('down', 4, 4, 'right'); expect(s.scr.screen()).toBe('inventory');
  });
  it('a right click on either hand strikes: the hand is busy after it; NULL CONTROL: the box\'s right button does nothing with a plain weapon', () => {
    for (const [hand, shift, busy] of [[0x15, false, 1], [0x14, false, 1], [0x15, true, 0]] as const) {
      const s = shared({ mouse: true }), a = s.st.sim.a; a.setW(CH(0) + 0x1a, s.ids.blade); a.setW(CH(0) + 0x1c, 0);
      const r = s.find(A(hand)); s.scr.pointer({ type: 'down', x: r.x + 9, y: r.y + 9, button: 'right', shift }, 1); s.tick(); expect(a.b(CH(0) + 0x5f), `${hand} ${shift}`).toBe(busy);
    }
  });
  it('a press counts when the button goes down and once only; an item that can be dragged waits for the release', () => {
    const s = shared(), r = s.find(A(2)); s.ev('down', r.x + 5, r.y + 5); expect(s.log).toHaveLength(1); s.ev('up', r.x + 5, r.y + 5); expect(s.log).toHaveLength(1);
    s.tick(); const h = s.find(A(0x14)); s.ev('down', h.x + 5, h.y + 5); expect(s.log).toHaveLength(1); s.ev('up', h.x + 5, h.y + 5); expect(s.log).toHaveLength(2);
  });
  it('the tooltip of a part just pressed stays away until the pointer has left it', () => {
    const s = shared(), r = s.find(A(0x3c)), tip = () => s.compose()!.ops.some(o => o.op === 'text' && /^Strike$/.test(o.text)); s.ev('move', r.x + 3, r.y + 3); expect(tip()).toBe(true);
    s.ev('down', r.x + 3, r.y + 3); s.ev('up', r.x + 3, r.y + 3); s.ev('move', r.x + 4, r.y + 4); expect(tip()).toBe(false); s.ev('move', 300, 100); s.ev('move', r.x + 3, r.y + 3); expect(tip()).toBe(true);
  });
  it('a drag from hand to hand and onto the floor is the two presses', () => {
    const { o, s, orig } = pair(); orig(0x14); orig(0x33); s.drag(A(0x14), Dr(0x33)); expect(s.log).toEqual(o.log); expect(save(s)).toBe(save(o)); expect(BcEngine.view(s.st).party[3].hands[1]).toBe(s.ids.blade);
    orig(0x33); orig(0x65); s.drag(A(0x33), Dr(0x65)); expect(save(s)).toBe(save(o)); expect(BcEngine.view(s.st).party[3].hands[1]).toBe(0);
  });
  it('NULL CONTROLS: a dead member\'s hands and face take nothing; a held party leaves only the options; a greyed part sends nothing', () => {
    const s = shared(); s.st.sim.a.setW(CH(1) + 0x4e, 0); s.compose(); let ids = s.scr.core.scene.regions.map(r => r.id); for (const id of [A(0x1e), A(0x1f), A(0x3d), 'action:bc.char.1']) expect(ids).not.toContain(id); expect(ids).toContain(A(0x14));
    s.st.sim.a.setW(0x1756, 50); s.compose(); ids = s.scr.core.scene.regions.map(r => r.id).filter(i => /^(action|drop):/.test(i)); expect(ids).toEqual([A(8)]);
    const n = s.log.length; s.click('ui:why'); expect(s.log.length).toBe(n);
  });
  it('a plaque\'s text stays in the frame and one press takes it away; a question goes to the original', () => {
    const s = shared(); s.st.sim.plaque = { index: 0, count: 2, off: 0 } as never; s.st.sim.a.setB(0x1a26, 1); expect(s.scr.screen()).toBe('frame'); expect(s.src.actions().map(a => a.id)).toEqual(['bc.dismiss']); expect(checkGameView(s.src.snapshot())).toEqual([]);
    s.click('action:bc.dismiss'); expect(s.log.at(-1)).toMatchObject({ kind: 'dismiss' }); expect(BcEngine.view(s.st).modal).toBe(0); s.compose(); expect(s.find(A(2))).toBeTruthy();
    s.key('F1'); expect(s.scr.screen()).toBe('inventory');
  });
  it.each([5, 6, 7])('a long session, the frame against the original: 200 presses with the same bytes (seed %i)', first => {
    const { o, s, orig, pass } = pair(); let seed = first; const rnd = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, (seed >>> 16) % n), PAD = [1, 2, 3, 4, 5, 6, 2, 2, 0x3c, 0x3d, 0x3e, 0x3f, 0x14, 0x33, 0x65, 0x66, 0x10, 0x47];
    let pressed = 0;
    for (let i = 0; i < 200; i++) {
      const id = PAD[rnd(PAD.length)]; s.compose();
      if (s.scr.core.scene.regions.some(r => r.id === A(id))) { orig(id); s.click(A(id)); pressed++; } if (i % 3 === 0) pass(1 + rnd(3));
      if (i % 25 === 24) { expect(s.log, String(i)).toEqual(o.log); expect(save(s), String(i)).toBe(save(o)); }
    }
    expect(pressed).toBeGreaterThan(130); expect(s.ui.st).toEqual(o.ui.st);
  });
});

suite('the shared map is the original\'s overview', () => {
  const sight = (s: { st: BcState }) => { s.st.sim.a.setW(0x1e2a, 1); for (let i = 0; i < 5; i++) BcEngine.step(s.st, [{ kind: 'move', dir: 'forward' }]); };
  it('F5 opens it, the squares are the overview\'s, and a press on a square, on the button or the right button closes it with the bytes of an original press', () => {
    const o = original(); sight(o); o.key('F5'); o.press(null as never); if (BcEngine.view(o.st).picker) { o.send(o.ui.pointer(4, 4, 'left', BcEngine.view(o.st), [])); o.tick(); }
    expect(BcEngine.view(o.st).picker).toBeNull(); const want = save(o);
    for (const way of ['square', 'button', 'right'] as const) {
      const s = shared(); sight(s); s.key('F5'); expect(s.scr.screen()).toBe('map'); s.compose();
      const a = s.st.sim.a, tiles = mapTiles(a, mapFrame(a)).slice(0, -1), rs = s.scr.core.scene.regions.filter(r => r.id.startsWith('ui:map.')); expect(rs).toHaveLength(tiles.length);
      s.tick(); if (way === 'square') s.click(rs[3].id); else if (way === 'button') s.click('action:bc.map.close'); else s.right();
      expect(BcEngine.view(s.st).picker, way).toBeNull(); expect(s.scr.screen()).toBe('frame'); expect(s.log.at(-1)).toMatchObject({ kind: 'pickAnswer' });
      expect(save(s), way).toBe(want);
    }
  });
  it('zoom and a drag of the map are presentation: no command', () => {
    const s = shared(); sight(s); s.key('F5'); const n = s.log.length; s.compose();
    const x0 = s.scr.core.scene.regions.filter(r => r.id.startsWith('ui:map.')).map(r => [r.id, r.x, r.w] as const);
    s.click('ui:zoom-out'); s.compose(); const r1 = s.scr.core.scene.regions.find(r => r.id === x0[0][0])!; expect(r1.w).toBeLessThan(x0[0][2]);
    const [px, py] = [r1.x + r1.w / 2, r1.y + r1.h / 2]; s.ev('down', px, py); s.ev('move', px + 4 * r1.w, py); s.compose(); s.ev('up', px + 4 * r1.w, py); s.compose();
    expect(s.scr.core.scene.regions.find(r => r.id === x0[0][0])!.x).toBe(r1.x + 4 * r1.w); expect(s.log.length).toBe(n); expect(BcEngine.view(s.st).picker).not.toBeNull();
  });
  it('without Wizard Sight the map button is greyed and says why; with assist the recorded squares open beside the game, which gets no command', () => {
    const s = shared(); sight(s); s.st.sim.a.setW(0x1e2a, 0); s.key('F1'); const n = s.log.length; expect(s.find('ui:why').tip).toMatch(/only while/); s.click('ui:why'); expect(s.scr.screen()).toBe('inventory');
    s.scr.assist = s.src.assist = true; s.click('ui:map'); expect(s.scr.screen()).toBe('map'); s.compose(); expect(s.scr.core.scene.regions.filter(r => r.id.startsWith('ui:map.')).length).toBeGreaterThan(5);
    s.click('ui:map-close'); expect(s.scr.screen()).toBe('inventory'); expect(s.log.length).toBe(n);
  });
  it('TELEPORT\'s pick and the other questions stay the original\'s screen', () => {
    const s = shared(); sight(s); s.key('F5'); s.st.sim.picker = { ...s.st.sim.picker, routine: 0x6af0 } as never; expect(s.scr.screen()).toBeNull(); expect(s.compose()).toBeNull();
  });
});

suite('the walked map (assist)', () => {
  const store = () => { const m = new Map<string, string>(); return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), remove: (k: string) => void m.delete(k) }; };
  type S = ReturnType<typeof shared>;
  const walk = (s: S, dirs: ('forward' | 'left' | 'right' | 'back')[]) => { for (const dir of dirs) { s.send({ cmds: [{ kind: 'move', dir }], notes: [], sfx: [] } as unknown as UiOut); s.tick(); s.src.record(); } };
  const PATH = ['forward', 'forward', 'left', 'forward', 'right', 'right', 'back'] as const, at = (s: S) => { const p = BcEngine.view(s.st).pose; return `${p.x},${p.y}`; }, walked = (s: S) => (s.src.walked()?.cells ?? []).map(c => `${c.x},${c.y}`).sort();
  it('assist on and off: the same commands and the same save bytes while walking, looking at both maps and closing them; the tiles in the game\'s memory stay unseen', () => {
    const on = shared({ assist: true, walked: new WalkedMap(store(), 'g') }), off = shared({ walked: new WalkedMap(store(), 'g') }), seen = new Set<string>();
    for (const s of [on, off]) s.src.record(); seen.add(at(on));
    for (const d of PATH) { walk(on, [d]); walk(off, [d]); seen.add(at(on)); }
    expect(seen.size).toBeGreaterThan(4); expect(walked(on)).toEqual([...seen].sort());
    for (const s of [on, off]) s.key('F1');
    on.click('ui:map'); on.compose(); expect(on.scr.core.scene.regions.filter(r => r.id.startsWith('ui:map.'))).toHaveLength(seen.size);   // nothing recorded by the game: the walked map first
    on.click('ui:map-game'); on.compose(); expect(on.scr.core.scene.regions.filter(r => r.id.startsWith('ui:map.'))).toHaveLength(0); on.click('ui:map-walked'); on.click('ui:map-close');
    for (let i = 0; i < 4; i++) off.tick();   // a click here lets a tick pass; the other game waits as long
    expect(on.log).toEqual(off.log); expect(save(on)).toBe(save(off)); expect(checkGameView(on.src.snapshot())).toEqual([]);
  });
  it('with assist off nothing is noted, the model has no walked map and no button leads to one; switched off again, the squares stay out of sight', () => {
    const w = new WalkedMap(store(), 'g'), s = shared({ walked: w }); walk(s, [...PATH]); expect(w.squares('bc.1')).toEqual([]); expect(s.src.walked()).toBeNull(); expect('walked' in s.src.snapshot()).toBe(false);
    s.src.assist = s.scr.assist = true; expect(s.src.walked()!.cells).toEqual([]); expect(s.src.walked()!.knowledge.empty).toMatch(/earlier steps are not known/); walk(s, ['forward']); expect(walked(s)).toHaveLength(1);
    s.key('F1'); s.click('ui:map'); expect(s.click('ui:assist')).toEqual({ assist: false }); s.src.assist = s.scr.assist = false;
    expect(s.scr.screen()).toBe('inventory'); s.compose(); expect(s.scr.core.scene.regions.some(r => /^ui:map/.test(r.id))).toBe(false); expect(JSON.stringify(s.src.snapshot())).not.toContain('assist-walked');
  });
  it('beside the game\'s own map under Wizard Sight: two maps, never mixed; closing the walked one is the game\'s own close', () => {
    const s = shared({ assist: true, walked: new WalkedMap(store(), 'g') }); s.src.record(); s.st.sim.a.setW(0x1e2a, 1); walk(s, ['forward', 'forward', 'forward']);
    s.key('F5'); const n = () => { s.compose(); return s.scr.core.scene.regions.filter(r => r.id.startsWith('ui:map.')).length; }, game = n(); expect(game).toBeGreaterThan(8);
    s.click('ui:map-walked'); expect(n()).toBe(4); expect(s.src.map()!.cells).toHaveLength(game); s.click('ui:map-game'); expect(n()).toBe(game); s.click('ui:map-walked'); s.tick(); s.click('action:bc.map.close');
    expect(BcEngine.view(s.st).picker).toBeNull(); expect(s.log.at(-1)).toMatchObject({ kind: 'pickAnswer' });
  });
  it('a square is drawn as the game\'s own reveal would mark it now, without writing to the game; a jump notes only where it lands', () => {
    const s = shared({ assist: true, walked: new WalkedMap(store(), 'g') }), a = s.st.sim.a, before = save(s); s.src.record();
    const { x, y } = BcEngine.view(s.st).pose, id = allocObj(a), p = OBJ(id), tile = () => tileNow(a, x + 4, y + 2); expect(tile()).toBe(0x0f); expect(before).not.toBe('');
    a.setW(p, 1); a.setB(p + 5, 0x14); a.setW(CELL(x + 4, y + 2) + 2, (a.w(CELL(x + 4, y + 2) + 2) & 0xf000) | id); expect(tile()).toBe(8);   // a pit that was not there before: drawn as it is now
    a.setW(0x1742, x + 4); a.setW(0x1740, y + 2); const bytes = save(s); s.src.record(); expect(walked(s)).toEqual([`${x},${y}`, `${x + 4},${y + 2}`].sort()); expect(s.src.walked()!.cells.map(c => c.kind).sort()).toEqual(['feature', 'floor']);
    expect(save(s)).toBe(bytes); a.setW(0x1e2a, 1); revealAround(a); expect(s.src.map()!.cells.find(c => c.x === x + 4 && c.y === y + 2)!.tile).toBe(8);   // the same answer as the game's
  });
  it('a reload keeps the game\'s squares; another game starts with none', () => {
    const kv = store(), s = shared({ assist: true, walked: new WalkedMap(kv, 'g1') }); walk(s, ['forward', 'forward']);
    expect(walked(shared({ assist: true, walked: new WalkedMap(kv, 'g1') }))).toEqual(walked(s)); expect(walked(s)).toHaveLength(2); expect(walked(shared({ assist: true, walked: new WalkedMap(kv, 'g2') }))).toEqual([]);
  });
});
