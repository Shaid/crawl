/**
 * Black Crypt's adapter to the common game view (docs/remake-game-view-plan.md, phase 1a), on synthetic maps. The tests that press regions read the lists from the user's own
 * S_2 and skip without it; no rectangle, name or text of the game is written here.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { BcEngine, bcItemInfo, bcMap, type BcCmd, type BcState } from './engine';
import { MapBuilder, world } from './synth';
import { BcUi, pointIn, type DrawnHotspot, type UiOut } from './ui';
import { BcGameSource, type BcArt } from './game-view';
import { checkGameView } from '../../remake-ui/check';
import { mapFrame, mapTiles } from '../rules-picker';
import { allocObj, OBJ, CELL } from '../rules-spell9';
import { readRegionLists, type RegionLists, type RegionRect } from '../rules-input';

const S2 = resolve(__dirname, '../../../build/cache/blackcrypt/bcdft_s2_data.bin');
const lists: RegionLists | null = existsSync(S2) ? readRegionLists(new Uint8Array(readFileSync(S2))) : null;
const withLists = lists ? it : it.skip;
const CH = (k: number) => 0x1758 + 0xa8 * k;

function obj(st: BcState, f: { gfx?: number; cls?: number; use?: number; b7?: number; weight?: number; cap?: number; name?: number; w10?: number }): number {
  const a = st.sim.a, id = allocObj(a), o = OBJ(id);
  a.setW(o, f.gfx ?? 0x12); a.setW(o + 2, f.name ?? 0xffff); a.setB(o + 4, f.use ?? 0xff); a.setB(o + 5, f.cls ?? 0x15); a.setB(o + 6, 0); a.setB(o + 7, f.b7 ?? 0); a.setW(o + 8, f.weight ?? 1); a.setW(o + 0xa, 1);
  a.setW(o + 0xc, 0); a.setW(o + 0xe, f.cls === 0x13 ? 1000 : f.cls === 0x0e ? 100 : 0); a.setW(o + 0x10, f.w10 ?? 0); a.setW(o + 0x12, 0);
  return id;
}
/** a room with the Fighter carrying a sword-like item, a bag in container box 0 and something to eat */
function kitted(): { st: BcState; ring: number; bag: number; food: number } {
  const b = new MapBuilder().room(10, 10, 24, 14); b.cells = b.cells.map(c => (c | 0x0ff00000) >>> 0);   // every square unseen, as on the game's disk
  const st = BcEngine.newGame(world([b.build()]), 77, { pose: { x: 11, y: 11, facing: 1 } }), a = st.sim.a;
  for (let k = 0; k < 4; k++) { a.setW(CH(k) + 0x4e, 60); a.setW(CH(k) + 0x50, 60); for (const o of [0x52, 0x54, 0x56]) a.setW(CH(k) + o, 3000); }
  const bag = obj(st, { cls: 0x13, gfx: 0x13, b7: 0xfe, w10: 8, weight: 5 }), ring = obj(st, { cls: 0x01, gfx: 0x20, use: 0xf9, weight: 40, name: 0x8001 }), food = obj(st, { cls: 0x0e, gfx: 0x21, w10: 3, weight: 2, name: 0x8001 });
  a.setW(CH(0) + 0x3a, bag); a.setB(CH(0) + 0x44, 0xff); a.setW(CH(0) + 0x16 + 6, ring); a.setW(CH(0) + 0x16 + 4, food);
  return { st, ring, bag, food };
}
const hot: DrawnHotspot[] = [{ code: 0x64, depth: 1, lateral: 0, x: 150, y: 50, w: 12, h: 30 }];
const ART: BcArt = { itemNames: { 0x20: ['TEST BLADE'], 0x21: ['TEST LOAF', 'OTHER LOAF'] } };
interface Rig { st: BcState; ui: BcUi; log: BcCmd[]; out: UiOut[]; src: BcGameSource; tick(n?: number): void; ids: { ring: number; bag: number; food: number } }
function rig(o: { assist?: boolean; drawn?: DrawnHotspot[]; busy?: () => boolean } = {}): Rig {
  const { st, ...ids } = kitted(), ui = new BcUi({ lists, tickMs: 160 }), log: BcCmd[] = [], out: UiOut[] = [], queue: BcCmd[] = [];
  const src = new BcGameSource({ state: () => st, ui, drawn: () => o.drawn ?? [], send: u => { out.push(u); log.push(...u.cmds); queue.push(...u.cmds); }, busy: o.busy, assist: o.assist ?? false, art: ART });
  return { st, ui, log, out, src, ids, tick(n = 1) { for (let i = 0; i < n; i++) BcEngine.step(st, queue.splice(0)); } };
}
const bytes = (st: BcState) => Buffer.from(BcEngine.save(st)).toString('latin1');
const hex = (n: number) => n.toString(16).padStart(2, '0');

it('a new party starts at its own maxima: the five current stats equal the maximum bytes in the same order (the original\'s revive copies one over the other)', () => {
  for (const m of BcEngine.view(kitted().st).party) { expect(m.stats).toEqual(m.statsMax); expect(new Set(m.stats).size).toBeGreaterThan(1); }
});

describe('a press by region is the click (BcUi.press)', () => {
  withLists('every region of the mode 1, 2 and 3 lists, both buttons: same commands, same input state, same engine bytes as a mouse press inside it', () => {
    let pressed = 0; const covered = new Set<string>();
    for (const mode of [1, 2, 3]) for (const options of [0, 1]) {
      if (mode !== 1 && options) continue;
      const probe = rig(); probe.ui.st.mode = mode; probe.ui.st.options = options;
      for (const r of probe.ui.regionsNow(hot)) for (const [button, bit] of [['left', 0x20], ['right', 0x80]] as const) {
        if (!(r.mask & bit) || r.id === 0xff) { expect(probe.ui.press(r.id, button, BcEngine.view(probe.st), hot), `${mode}:${hex(r.id)}:${button}`).toBeNull(); expect(pointIn(probe.ui.regionsNow(hot), r.id, button)).toBeNull(); continue; }
        const twins = [rig(), rig()];
        for (const t of twins) { t.ui.st.mode = mode; t.ui.st.options = options; if (mode === 3) t.ui.st.sel = 1; }
        const at = pointIn(probe.ui.regionsNow(hot), r.id, button);
        const [p, q] = twins, o = q.ui.press(r.id, button, BcEngine.view(q.st), hot);
        // the point is the region's centre wherever the centre is its own; every region but the ones wholly covered has a point
        expect(at, `${mode}:${hex(r.id)}`).not.toBeNull();
        const m = p.ui.pointer(at!.x, at!.y, button, BcEngine.view(p.st), hot);
        expect(o).toEqual(m); expect(q.ui.st).toEqual(p.ui.st);
        BcEngine.step(p.st, m.cmds); BcEngine.step(q.st, o!.cmds);
        expect(bytes(q.st)).toBe(bytes(p.st));
        pressed++; if (m.cmds.length) covered.add(m.cmds[0].kind);
      }
    }
    expect(pressed).toBeGreaterThan(90);
    expect(covered.size).toBeGreaterThan(4);   // the loop is not comparing nothing with nothing
  }, 120_000);
  withLists('NULL CONTROL: a region that is not in the list now gives nothing and leaves the input state alone', () => {
    const t = rig(); t.ui.sync(BcEngine.view(t.st)); const before = JSON.stringify(t.ui.st), here = new Set(t.ui.regionsNow([]).map(r => r.id));
    const absent = Array.from({ length: 256 }, (_, i) => i).filter(i => !here.has(i) || i === 0xff); expect(absent).toContain(0x64); expect(absent.length).toBeGreaterThan(150);
    for (const id of absent) for (const b of ['left', 'right'] as const) expect(t.ui.press(id, b, BcEngine.view(t.st), []), hex(id)).toBeNull();
    expect(JSON.stringify(t.ui.st)).toBe(before);
  });
  it('the point is the first free one when the centre is covered, none when all of it is', () => {
    const R = (id: number, x: number, y: number, w: number, h: number): RegionRect => ({ id, x, y, w, h, mask: 0x20, a4: 0 });
    expect(pointIn([R(1, 4, 4, 4, 4), R(2, 0, 0, 12, 12)], 2, 'left')).toEqual({ x: 0, y: 0 });
    expect(pointIn([R(1, 0, 0, 12, 12), R(2, 4, 4, 4, 4)], 2, 'left')).toBeNull();
    expect(pointIn([R(1, 0, 0, 320, 200)], null, 'left')).toBeNull(); expect(pointIn([R(1, 0, 0, 320, 200)], null, 'right')).toEqual({ x: 0, y: 0 });
  });
});

describe('BcGameSource: the model', () => {
  it('without region lists: the party and the map are there, no inventory, no action but the keys (a shared screen stays off)', () => {
    const { st } = kitted(), ui = new BcUi({ lists: null, tickMs: 160 }), src = new BcGameSource({ state: () => st, ui, drawn: () => [], send: () => {}, assist: false });
    expect(src.ready).toBe(false); expect(src.party().members).toHaveLength(4); expect(checkGameView(src.snapshot())).toEqual([]);
    expect(src.actions().every(a => a.id.startsWith('bc.char.') || a.id === 'bc.inventory')).toBe(true);
  });
  withLists('snapshots are plain and complete: a new game, the inventory, a held item, an open container', () => {
    const t = rig(); expect(checkGameView(t.src.snapshot())).toEqual([]);
    expect(t.src.items()!.containers).toEqual([]);
    expect(t.src.perform('bc.char.0')).toBe(true); t.tick();
    expect(t.src.items()!.containers.map(c => c.id)).toEqual(['doll', 'bags', 'use']); expect(checkGameView(t.src.snapshot())).toEqual([]);
    expect(t.src.perform('bc.r2.14.left')).toBe(true); t.tick();       // the closed bag opens
    expect(t.src.items()!.containers.map(c => c.id)).toEqual(['doll', 'bags', 'cells', 'use']);
    expect(t.src.items()!.containers[1].slots[0]).toMatchObject({ open: true }); expect(t.src.items()!.held).toBeNull();
    expect(t.src.items()!.containers[2].slots).toHaveLength(16); expect(checkGameView(t.src.snapshot())).toEqual([]);
    expect(t.src.perform('bc.r2.0d.left')).toBe(true); t.tick();       // the item in the left hand box into the hand
    expect(t.src.items()!.held).toMatchObject({ ref: `obj:${t.ids.ring}`, category: 'weapon', name: 'Test Blade' });
    expect(t.src.items()!.containers.flatMap(c => c.slots).every(s => s.on.take === undefined)).toBe(true);   // a full hand starts no drag
    expect(checkGameView(t.src.snapshot())).toEqual([]);
  });
  withLists('the slots are the game\'s: every slot\'s action is one of its regions, and a move through the model changes the record the game would', () => {
    const t = rig(); t.src.perform('bc.char.0'); t.tick(); t.src.perform('bc.r2.14.left'); t.tick();
    const slot = (id: string) => t.src.items()!.containers.flatMap(c => c.slots).find(s => s.id === id)!;
    expect(slot('p0.s3').item?.ref).toBe(`obj:${t.ids.ring}`); expect(slot('p0.s3').role).toBe('hand.left'); expect(slot('p0.s2').item?.ref).toBe(`obj:${t.ids.food}`);
    t.src.perform(slot('p0.s3').on.take!); t.tick(); t.src.perform(slot('c0').on.drop!); t.tick();
    expect(slot('c0').item?.ref).toBe(`obj:${t.ids.ring}`); expect(slot('p0.s3').item).toBeNull(); expect(t.st.sim.a.w(CH(0) + 0x16 + 6)).toBe(0);
    // eating: the food from the other hand to the mouth
    const f0 = t.st.sim.a.w(CH(0) + 0x52); t.src.perform(slot('p0.s2').on.primary!); t.tick(); t.src.perform(slot('mouth').on.drop!); t.tick();
    expect(t.st.sim.a.w(CH(0) + 0x52)).toBeGreaterThan(f0);
  });
  withLists('perform: an unlisted action, a dropped input and the held party send nothing; the held party keeps the three regions of 17.5', () => {
    let busy = false; const t = rig({ busy: () => busy });
    expect(t.src.perform('bc.r2.1e.left')).toBe(false); expect(t.src.perform('nope')).toBe(false); busy = true; expect(t.src.perform('bc.char.1')).toBe(false); busy = false;
    expect(t.log).toEqual([]);
    t.st.sim.a.setW(0x1756, 5);
    const ids = t.src.actions().map(a => a.id); expect(ids.length).toBeGreaterThan(0); expect(ids.every(i => /^bc\.r1\.(08|09|5b)\./.test(i))).toBe(true);
    for (const id of ['bc.r1.02.left', 'bc.char.0', 'bc.inventory']) expect(t.src.perform(id)).toBe(false);
    // and the dispatcher itself refuses the press that the list left out
    expect(t.ui.press(2, 'left', BcEngine.view(t.st), [])!.cmds).toEqual([]);
  });
  withLists('the movement actions carry the game\'s keys, and key and region send the same command', () => {
    const t = rig(), f = t.src.actions().find(a => a.id === 'bc.r1.02.left')!; expect(f.keys).toHaveLength(1); expect(f.repeat).toBe(true);
    const u = rig(); expect(t.src.perform(f.id)).toBe(true); expect(u.ui.key(f.keys[0], BcEngine.view(u.st))!.cmds).toEqual(t.log); expect(t.log).toEqual([{ kind: 'move', dir: 'forward' }]);
  });
  withLists('the live view\'s zones are the game\'s regions inside the picture, the door switch included', () => {
    const t = rig({ drawn: hot }), z = t.src.picture()!.zones; expect(z.some(q => q.action === 'bc.r1.64.left')).toBe(true);
    expect(z.every(q => q.x >= 0 && q.y >= 0 && q.x + q.w <= 208 && q.y + q.h <= 140)).toBe(true);
    expect(rig().src.picture()!.zones.some(q => q.action === 'bc.r1.64.left')).toBe(false);
  });
});

describe('hidden information', () => {
  withLists('assist off: weights, charges, portions, who can use an item and the names of items not in hand are absent; on: they are the record\'s', () => {
    const scan = (assist: boolean) => { const t = rig({ assist }); t.src.perform('bc.char.0'); t.tick(); return { t, json: JSON.stringify([t.src.items(), t.src.party(), t.src.map()]) }; };
    const off = scan(false), on = scan(true);
    for (const w of ['usableBy', 'weight', 'charges', '"count"', 'Test Blade']) { expect(off.json, w).not.toContain(w); if (w !== 'charges') expect(on.json, w).toContain(w); }
    const it = on.t.src.items()!.containers[0].slots[3].item!;
    expect(it.weight).toBe(40); expect(it.usableBy).toEqual(BcEngine.view(on.t.st).party.flatMap((p, k) => (0x9 & (1 << (p.cls & 15)) ? [k] : [])));   // the class-bit test of +0x12B8C on byte +4 = 0xF9
    expect(on.t.src.items()!.containers[0].slots[2].item).toMatchObject({ count: 3, name: null });   // two names share that picture: none is guessed
    expect(JSON.stringify([off.t.src.snapshot(), on.t.src.snapshot()])).not.toMatch(/monster/i);
    expect(bytes(on.t.st)).toBe(bytes(off.t.st));                                                    // the switch is view only
  });
  it('bcItemInfo reads the record; no item gives null', () => {
    const { st, food } = kitted(); expect(bcItemInfo(st, food)).toMatchObject({ gfx: 0x21, cls: 0x0e, w10: 3, weight: 2, usable: 15 }); expect(bcItemInfo(st, 0)).toBeNull();
  });
});

describe('the map section', () => {
  const walk = (st: BcState, n: number) => { for (let i = 0; i < n; i++) BcEngine.step(st, [{ kind: 'move', dir: 'forward' }]); };
  it('without Wizard Sight: ten steps record nothing, the map is closed and says why', () => {
    const t = rig(); walk(t.st, 10); const m = t.src.map()!;
    expect(m.cells).toEqual([]); expect(m.party).toBeNull(); expect(m.knowledge).toMatchObject({ recording: false, viewable: false, source: 'game', persist: 'stored' }); expect(m.knowledge.empty).toBeTruthy(); expect(m.knowledge.open).toBeUndefined();
    expect(t.src.knowledge()).toEqual(m.knowledge);
  });
  it('with it: the cells are the overview\'s tiles, square for square; when it ends they leave the model, and assist alone keeps showing them', () => {
    const t = rig(), a = t.st.sim.a; a.setW(0x1e2a, 1);
    expect(t.src.map()!.cells).toEqual([]);                                                          // cast, no step yet: nothing recorded (the inside-out frame)
    expect(t.src.map()!.knowledge.empty).toMatch(/walks/);
    walk(t.st, 6); const m = t.src.map()!, f = mapFrame(a), raw = mapTiles(a, f).slice(0, -1);
    expect(m.knowledge).toMatchObject({ recording: true, viewable: true, open: 'bc.map' }); expect(m.cells.length).toBeGreaterThan(10); expect(m.cells).toHaveLength(raw.length);
    // against the memory, not the routine: every recorded square of the area and only those
    const want = new Set<string>(); for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const v = ((a.w(CELL(x, y)) << 16) | a.w(CELL(x, y) + 2)) >>> 0; if (((v >>> 20) & 0xff) !== 0xff && ((v >>> 16) & 15) === bcMap(t.st).area) want.add(`${x},${y},${(v >>> 20) & 0xff}`); }
    expect(new Set(m.cells.map(c => `${c.x},${c.y},${c.tile}`))).toEqual(want);
    expect(m.party).toEqual({ x: a.w(0x1742), y: a.w(0x1740), facing: 1 });
    a.setW(0x1e2a, 0); expect(t.src.map()!.cells).toEqual([]);
    t.src.assist = true; expect(t.src.map()!.cells).toHaveLength(raw.length); expect(t.src.map()!.knowledge.viewable).toBe(false);
  });
  withLists('the overview is up: the one action closes it as a press does; TELEPORT\'s pick is a question the shared screens leave alone', () => {
    const t = rig(), a = t.st.sim.a; a.setW(0x1e2a, 1); walk(t.st, 3);
    expect(t.src.perform('bc.map')).toBe(true); t.tick(); expect(t.src.wait()).toEqual({ kind: 'key', id: 'map' }); expect(t.src.map()!.close).toBe('bc.map.close');
    expect(t.src.actions().map(x => x.id)).toEqual(['bc.map.close']); expect(checkGameView(t.src.snapshot())).toEqual([]);
    const clock = t.st.sim.a.w(0x1752); t.tick(5); expect(t.st.sim.a.w(0x1752)).toBe(clock);          // the world stands still
    expect(t.src.perform('bc.map.close')).toBe(true); expect(t.log.at(-1)).toMatchObject({ kind: 'pickAnswer' }); t.tick(); expect(t.src.wait()).toBeNull();
    t.st.sim.picker = { ...t.st.sim.picker, kind: 'map', routine: 0x6af0 } as never;
    expect(t.src.wait()).toEqual({ kind: 'choice', id: 'teleport' }); expect(t.src.actions()).toEqual([]); expect(t.src.map()!.close).toBeUndefined();
  });
});
