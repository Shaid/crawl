/**
 * The Black Crypt input mapping (ui.ts) over the verified dispatcher (rules-input.ts), driven against the engine on synthetic maps: no DOM. The tests that need the
 * region lists read the user's own S_2 (build/cache/blackcrypt/bcdft_s2_data.bin) and skip cleanly without it; they locate regions by id from the list itself, so no
 * rectangle is written here.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BcEngine, type BcState, type BcEvent } from './engine';
import { MapBuilder, door, world } from './synth';
import { BcUi, frameHotspots, VIEWPORT, type DrawnHotspot } from './ui';
import { readRegionLists, type RegionLists, type RegionRect } from '../rules-input';

const here = dirname(fileURLToPath(import.meta.url));
const S2 = resolve(here, '../../../build/cache/blackcrypt/bcdft_s2_data.bin');
const lists: RegionLists | null = existsSync(S2) ? readRegionLists(new Uint8Array(readFileSync(S2))) : null;
const withLists = lists ? it : it.skip;

const CH = (k: number) => 0x1758 + 0xa8 * k;
/** corridor room (10..24, 10..12), party at (11, 11) facing east (+x) */
function corridor(f: (b: MapBuilder) => void = () => {}): BcState {
  const b = new MapBuilder().room(10, 10, 24, 12); f(b);
  const st = BcEngine.newGame(world([b.build()]), 77, { pose: { x: 11, y: 11, facing: 1 } });
  for (let k = 0; k < 4; k++) { st.sim.a.setW(CH(k) + 0x4e, 60); st.sim.a.setW(CH(k) + 0x50, 60); }
  return st;
}
const pose = (st: BcState) => BcEngine.view(st).pose;
const step = (st: BcState, cmds: Parameters<typeof BcEngine.step>[1]) => BcEngine.step(st, cmds);
const TICK = 160;
const centre = (r: RegionRect) => [r.x + Math.floor(r.w / 2), r.y + Math.floor(r.h / 2)] as const;
/** a door switch the view drew one square ahead (synthetic geometry, inside the viewport) */
const doorSwitch: DrawnHotspot = { code: 0x64, depth: 1, lateral: 0, x: 150, y: 50, w: 12, h: 30 };

describe('strafe: relative steps in the sim (MoveParty +0x16CC4(rel), dir = (facing + rel) & 3)', () => {
  it('left / right step sideways and keep the facing; back steps back', () => {
    const st = corridor();
    step(st, [{ kind: 'move', dir: 'left' }]); expect(pose(st)).toMatchObject({ x: 11, y: 12, facing: 1 });   // facing east, left = north (+y)
    step(st, [{ kind: 'move', dir: 'right' }]); expect(pose(st)).toMatchObject({ x: 11, y: 11, facing: 1 });
    step(st, [{ kind: 'move', dir: 'right' }]); expect(pose(st)).toMatchObject({ x: 11, y: 10, facing: 1 });
    step(st, [{ kind: 'move', dir: 'back' }]); expect(pose(st)).toMatchObject({ x: 10, y: 10, facing: 1 });
  });
  it('a side wall blocks the strafe (the wall bit of the step direction), and a strafe costs the same as a step', () => {
    const st = corridor(); step(st, [{ kind: 'move', dir: 'right' }]);   // y 10: the room's south wall is to the right now
    const ev = step(st, [{ kind: 'move', dir: 'right' }]);
    expect(pose(st)).toMatchObject({ x: 11, y: 10 }); expect(ev.some(e => e.what === 'blocked' && e.why === 'wall')).toBe(true);
    const a = corridor(), b = corridor();
    step(a, [{ kind: 'move', dir: 'forward' }]); step(b, [{ kind: 'move', dir: 'left' }]);
    expect(BcEngine.view(b).party.map(p => [p.food, p.water, p.energy])).toEqual(BcEngine.view(a).party.map(p => [p.food, p.water, p.energy]));
  });
  it('NULL CONTROL: forward is not a strafe', () => {
    const st = corridor(); step(st, [{ kind: 'move', dir: 'forward' }]); expect(pose(st)).toMatchObject({ x: 12, y: 11 });
  });
});

describe('per-frame hotspots (17.3)', () => {
  it('door / lock at depth 1 take slot 0, alcove / plaque at depth 0 centre take the others; farther or side pieces are not clickable', () => {
    const hs = frameHotspots([
      { code: 0x64, depth: 2, lateral: 0, x: 120, y: 46, w: 8, h: 20 },
      { code: 0x69, depth: 0, lateral: 0, x: 48, y: 10, w: 100, h: 60 },
      { code: 0x6a, depth: 1, lateral: 0, x: 60, y: 30, w: 50, h: 30 },
      { code: 0x69, depth: 0, lateral: -1, x: 0, y: 10, w: 20, h: 60 },
      doorSwitch,
    ]);
    expect(hs.map(h => [h.slot, h.id])).toEqual([[0, 0x64], [1, 0x69]]);
  });
  it('a piece is clipped to the 208x140 viewport', () => {
    const [h] = frameHotspots([{ code: 0x64, depth: 1, lateral: 0, x: -8, y: 50, w: 16, h: 200 }]);
    expect(h).toMatchObject({ x: 0, w: 8, y: 50, h: VIEWPORT.h - 50 });
    // a switch drawn beside a door one column to the left (the door is not ahead) is not clickable: the game's condition is lateral 0
    expect(frameHotspots([{ code: 0x64, depth: 1, lateral: -1, x: 0, y: 50, w: 8, h: 25 }])).toEqual([]);
  });
});

describe('BcUi without region lists (hotspots only)', () => {
  it('a left click on a drawn door switch opens the door on the next tick; a click beside it does nothing', () => {
    const st = corridor(b => b.put(12, 11, door(0))); const ui = new BcUi({ lists: null, tickMs: TICK });
    const miss = ui.pointer(10, 10, 'left', BcEngine.view(st), [doorSwitch]); expect(miss.cmds).toEqual([]);
    const o = ui.pointer(155, 60, 'left', BcEngine.view(st), [doorSwitch]);
    expect(o.event).toMatchObject({ code: 2, id: 0x64 }); expect(o.cmds).toEqual([{ kind: 'openDoor', char: 0 }]);
    const ev = step(st, o.cmds); expect(ev.some((e: BcEvent) => e.what === 'door open')).toBe(true);
    expect(BcEngine.view(st).scene.find(c => c.depth === 1 && c.lateral === 0)!.structures[0].open).toBe(true);
  });
});

describe('BcUi keys (17.6)', () => {
  it('the cursor keys strafe and move, Del / Insert (Help) turn; other keys are not the game\'s', () => {
    const ui = new BcUi({ lists: null, tickMs: TICK }); const v = BcEngine.view(corridor());
    const k = (c: string) => { const o = ui.key(c, v); ui.advance(TICK, v); return o?.cmds; };
    expect(k('ArrowLeft')).toEqual([{ kind: 'move', dir: 'left' }]); expect(k('ArrowRight')).toEqual([{ kind: 'move', dir: 'right' }]);
    expect(k('ArrowUp')).toEqual([{ kind: 'move', dir: 'forward' }]); expect(k('ArrowDown')).toEqual([{ kind: 'move', dir: 'back' }]);
    expect(k('Delete')).toEqual([{ kind: 'turn', by: -1 }]); expect(k('Insert')).toEqual([{ kind: 'turn', by: 1 }]);
    expect(ui.key('KeyW', v)).toBeNull(); expect(ui.key('F6', v)).toBeNull();
    // F5: the overview, only with Wizard Sight on (+0xDC14)
    ui.advance(TICK * 3, v); expect(ui.key('F5', v)!.cmds).toEqual([]);
    ui.advance(TICK * 3, v); expect(ui.key('F5', { ...v, wizSight: 1 })!.cmds).toEqual([{ kind: 'automap' }]);
  });
  it('the key gate: a second press inside the timer waits in the ring and plays when timer 1 expires (one step per tick); OS auto-repeat is dropped', () => {
    const ui = new BcUi({ lists: null, tickMs: TICK }); const v = BcEngine.view(corridor());
    expect(ui.key('ArrowUp', v)!.cmds).toHaveLength(1); expect(ui.gated).toBe(true);
    expect(ui.key('ArrowUp', v)!.cmds).toHaveLength(0); expect(ui.queued).toBe(1);
    expect(ui.key('ArrowUp', v, true)!.cmds).toHaveLength(0); expect(ui.queued).toBe(1);   // repeat: swallowed, not queued
    expect(ui.advance(TICK / 2, v).cmds).toHaveLength(0);
    expect(ui.advance(TICK / 2, v).cmds).toEqual([{ kind: 'move', dir: 'forward' }]); expect(ui.queued).toBe(0);
    expect(ui.advance(TICK, v).cmds).toHaveLength(0); expect(ui.gated).toBe(false);
    for (let i = 0; i < 12; i++) ui.key('ArrowUp', v);
    expect(ui.queued).toBe(9);   // type-ahead: ring of 10, full at 9
  });
  it('held party: every game key but Esc is dead; Esc still reaches the game menu (17.5)', () => {
    const st = corridor(); st.sim.a.setW(0x1756, 20); const ui = new BcUi({ lists: null, tickMs: TICK }); const v = BcEngine.view(st);
    expect(v.held).toBe(20);
    expect(ui.key('ArrowUp', v)!.cmds).toEqual([]); expect(ui.key('F1', v)!.actions).toEqual([]);
    { const o = ui.key('Escape', v)!; expect(o.gameMenu).toBe(1); expect(o.cmds).toEqual([{ kind: 'gameMenu' }]); }
    const free = new BcUi({ lists: null, tickMs: TICK }); st.sim.a.setW(0x1756, 0);
    expect(free.key('ArrowUp', BcEngine.view(st))!.cmds).toHaveLength(1);   // NULL CONTROL: not held
  });
  it('F1-F4 open that character\'s inventory (a mode switch; the panel is not drawn)', () => {
    const ui = new BcUi({ lists: null, tickMs: TICK }); const v = BcEngine.view(corridor());
    const o = ui.key('F3', v)!; expect(o.actions).toEqual([{ kind: 'screen', screen: 'inventory' }]); expect(ui.st.cur).toBe(2); expect(ui.st.mode).toBe(2);
  });
});

describe('BcUi with the game\'s region lists (user S_2)', () => {
  const find = (l: RegionRect[], id: number) => l.find(r => r.id === id)!;
  withLists('a hotspot beats the floor quadrant under it; without the hotspot the floor quadrant answers', () => {
    const st = corridor(b => b.put(12, 11, door(0))); const ui = new BcUi({ lists, tickMs: TICK }); const v = BcEngine.view(st);
    const quad = find(lists!.mode1, 0x65); const [qx, qy] = centre(quad);
    const over: DrawnHotspot = { code: 0x64, depth: 1, lateral: 0, x: quad.x, y: quad.y, w: quad.w, h: quad.h };
    expect(ui.pointer(qx, qy, 'left', v, [over]).cmds).toEqual([{ kind: 'openDoor', char: 0 }]);
    const bare = ui.pointer(qx, qy, 'left', v, []);
    expect(bare.event).toMatchObject({ code: 2, id: 0x65 }); expect(bare.actions).toEqual([{ kind: 'floorItem', quadrant: 0 }]); expect(bare.cmds).toEqual([{ kind: 'floor', q: 0, char: 0 }]);
  });
  withLists('the arrow pad clicks are the six bound keys: strafe buttons step sideways through the same gate', () => {
    const st = corridor(); const ui = new BcUi({ lists, tickMs: TICK });
    const click = (id: number) => { const [x, y] = centre(find(lists!.mode1, id)); const o = ui.pointer(x, y, 'left', BcEngine.view(st), []); ui.advance(TICK, BcEngine.view(st)); return o.cmds; };
    expect([1, 2, 3, 4, 5, 6].map(click)).toEqual([
      [{ kind: 'move', dir: 'back' }], [{ kind: 'move', dir: 'forward' }], [{ kind: 'move', dir: 'left' }], [{ kind: 'move', dir: 'right' }], [{ kind: 'turn', by: -1 }], [{ kind: 'turn', by: 1 }],
    ]);
  });
  withLists('right-click on empty space opens the inventory, again goes back; region 8 / 9 toggle the options panel, 0x5A camps', () => {
    const st = corridor(); const ui = new BcUi({ lists, tickMs: TICK }); const v = () => BcEngine.view(st);
    const empty = lists!.mode1.some(r => (r.mask & 0x80) && r.x <= 150 && 150 < r.x + r.w && r.y <= 60 && 60 < r.y + r.h);
    expect(empty).toBe(false);
    expect(ui.pointer(150, 60, 'right', v(), []).actions).toEqual([{ kind: 'screen', screen: 'inventory' }]); expect(ui.st.mode).toBe(2);
    expect(ui.pointer(150, 60, 'right', v(), []).actions).toEqual([{ kind: 'screen', screen: 'adventure' }]); expect(ui.st.mode).toBe(1);
    const [ox, oy] = centre(find(lists!.mode1, 8));
    expect(ui.pointer(ox, oy, 'left', v(), []).actions).toEqual([{ kind: 'options', on: true }]); expect(ui.st.options).toBe(1);
    const [cx, cy] = centre(find(lists!.mode1Options, 0x5a));
    const camp = ui.pointer(cx, cy, 'left', v(), []); expect(camp.cmds).toEqual([{ kind: 'rest', on: true }]);
    const [bx, by] = centre(find(lists!.mode1Options, 9));
    expect(ui.pointer(bx, by, 'left', v(), []).actions).toEqual([{ kind: 'options', on: false }]); expect(ui.st.options).toBe(0);
  });
  withLists('held party: the options toggle and the game menu still answer, the arrow pad and the door hotspot do not (17.5)', () => {
    const st = corridor(b => b.put(12, 11, door(0))); st.sim.a.setW(0x1756, 9); const ui = new BcUi({ lists, tickMs: TICK }); const v = () => BcEngine.view(st);
    const [ax, ay] = centre(find(lists!.mode1, 2)); expect(ui.pointer(ax, ay, 'left', v(), []).cmds).toEqual([]);
    expect(ui.pointer(155, 60, 'left', v(), [doorSwitch]).cmds).toEqual([]);
    const [ox, oy] = centre(find(lists!.mode1, 8)); expect(ui.pointer(ox, oy, 'left', v(), []).actions).toEqual([{ kind: 'options', on: true }]);
    const [mx, my] = centre(find(lists!.mode1Options, 0x5b)); expect(ui.pointer(mx, my, 'left', v(), []).gameMenu).toBe(1);
    const [cx, cy] = centre(find(lists!.mode1Options, 0x5a)); expect(ui.pointer(cx, cy, 'left', v(), []).cmds).toEqual([]);   // camp is dead while held
  });
  withLists('pick reports the region id at a point (the surface\'s pick), with this frame\'s hotspots', () => {
    const ui = new BcUi({ lists, tickMs: TICK });
    expect(ui.pick(155, 60, [doorSwitch])).toBe(0x64);
    const [x, y] = centre(find(lists!.mode1, 0x65)); expect(ui.pick(x, y, [])).toBe(0x65);
  });
});

describe('BcUi sound requests of the dispatcher (game-rules 20.6)', () => {
  it('a key while the busy word A4+0x1A1A is set beeps (sfx 0) and empties the ring; null control: not busy, no beep', () => {
    const st = corridor(); st.sim.a.setW(0x1a1a, 7);
    const ui = new BcUi({ lists: null, tickMs: TICK }); const v = BcEngine.view(st); ui.sync(v);
    const o = ui.key('ArrowUp', v)!;
    expect(o.sfx).toEqual([0]);
    const free = new BcUi({ lists: null, tickMs: TICK }); st.sim.a.setW(0x1a1a, 0); const v2 = BcEngine.view(st); free.sync(v2);
    expect(free.key('ArrowUp', v2)!.sfx).toEqual([]);
  });
});

describe('BcUi: the scroll menu (screen mode 10, list A4-0x71AC)', () => {
  const find = (l: RegionRect[], id: number) => l.find(r => r.id === id)!;
  withLists('a weapon-box click sends attack { menu }; with the reader up the line regions send scrollPick, the bottom area leaves, a right press leaves; closing returns to mode 1', () => {
    const st = corridor(); const ui = new BcUi({ lists, tickMs: TICK });
    const scroll = 40; st.sim.object(scroll, { w0: 3, b5: 4, w8: 1, wC: 3, wE: 0, w10: 4, next: 0 }); st.sim.a.setB(-0x6e7a + 0x14 * scroll + 4, 0xf);   // usable by every class
    st.sim.a.setW(CH(1) + 0x1a, scroll);
    const [hx, hy] = centre(find(lists!.mode1, 0x3d));
    const o = ui.pointer(hx, hy, 'left', BcEngine.view(st), []);
    expect(o.cmds).toEqual([{ kind: 'attack', char: 1, hand: 0, menu: true, ask: true }]);
    step(st, o.cmds);
    const v = BcEngine.view(st);
    expect(v.reader).toMatchObject({ char: 1, item: scroll, lines: [0, 1], level: 4 });
    const [lx, ly] = centre(find(lists!.pickB, 1));
    expect(ui.pointer(lx, ly, 'left', v, []).cmds).toEqual([{ kind: 'scrollPick', line: 1, ask: true }]);
    expect(ui.st.mode).toBe(10);
    const [bx, by] = centre(find(lists!.pickB, 4));
    expect(ui.pointer(bx, by, 'left', v, []).cmds).toEqual([{ kind: 'scrollPick', line: 4, ask: true }]);
    expect(ui.pointer(lx, ly, 'right', v, []).cmds).toEqual([{ kind: 'scrollPick', line: 4, ask: true }]);
    step(st, [{ kind: 'scrollPick', line: 4 }]);
    ui.sync(BcEngine.view(st));
    expect(ui.st.mode).toBe(1);
  });
});

describe('BcUi: the character picker (list A4-0x7200) and the map pick', () => {
  const find = (l: RegionRect[], id: number) => l.find(r => r.id === id)!;
  withLists('a picker spell cast opens the picker; a portrait answers its position, a dead one is not pickable, a right press cancels, region clicks wait while held', () => {
    const st = corridor(); const ui = new BcUi({ lists, tickMs: TICK });
    for (let k = 0; k < 4; k++) st.sim.a.setW(CH(k) + 0x4e, 5);
    st.sim.a.setW(CH(3) + 0x4e, 0);                                         // position 3 dead
    st.sim.a.setB(CH(1) + 0x49, 3);                                         // HEALING I
    step(st, [{ kind: 'cast', char: 1, slot: 0, ask: true }]);
    const v = BcEngine.view(st);
    expect(v.picker).toMatchObject({ kind: 'char', spell: 3, states: [3, 3, 3, 0] });
    const press = (id: number, b: 'left' | 'right' = 'left') => { const [x, y] = centre(find(lists!.mode4, id)); return ui.pointer(x, y, b, BcEngine.view(st), []).cmds; };
    expect(press(3)).toEqual([]);
    expect(press(2)).toEqual([{ kind: 'pickAnswer', pick: 2 }]);
    expect(press(4)).toEqual([{ kind: 'pickAnswer', pick: 4 }]);
    expect(press(0, 'right')).toEqual([{ kind: 'pickAnswer', pick: 4 }]);
    st.sim.a.setW(0x1756, 9);
    expect(press(2)).toEqual([]);
    st.sim.a.setW(0x1756, 0);
    step(st, [{ kind: 'pickAnswer', pick: 2 }]);
    expect(BcEngine.view(st).picker).toBeNull();
    ui.sync(BcEngine.view(st)); expect(ui.st.mode).toBe(1);
  });
  it('the map pick answers the square under a left press (mapPickAt)', () => {
    const st = corridor(); const ui = new BcUi({ lists, tickMs: TICK });
    st.sim.a.setB(CH(1) + 0x49, 18); st.sim.a.setW(0x1e2a, 1);
    step(st, [{ kind: 'cast', char: 1, slot: 0, ask: true }]);
    const v = BcEngine.view(st), f = v.picker!.frame!;
    expect(v.picker!.kind).toBe('map');
    const x = (14 - f.x0 + f.ox) * 4 + 1, y = (f.oy - (11 - f.y0)) * 4 + 1;   // the square (14, 11) on the overview
    expect(ui.pointer(x, y, 'left', v, []).cmds).toEqual([{ kind: 'pickAnswer', map: (14 << 8) | 11 }]);
  });
});

describe('the configured keys (Configuration.Dat bytes 0..5, game-rules 31.4)', () => {
  it('a reconfigured key is a game key, the default one no longer is; Esc and F1-F5 always are', () => {
    const ui = new BcUi({ lists: null, tickMs: 160, keys: [0x21, 0x11, 0x20, 0x22, 0x10, 0x12] });
    expect(['KeyW', 'KeyS', 'Escape', 'F1', 'F5'].map(k => ui.isGameKey(k))).toEqual([true, true, true, true, true]);
    expect(['ArrowUp', 'Delete', 'Insert', 'KeyZ', 'F6'].map(k => ui.isGameKey(k))).toEqual([false, false, false, false, false]);
    expect(new BcUi({ lists: null, tickMs: 160 }).isGameKey('ArrowUp')).toBe(true);
  });
});
