/** The shared screens on a made-up title: what is drawn, what is a region, and that nothing the title did not offer is either. No game data. */
import { describe, it, expect } from 'vitest';
import { composeInventory, INV_H, INV_W, itemFacts } from './inventory';
import { composeFrame, FRAME_VIEW, type FrameSections } from './frame-eob';
import { composeMap, knownBounds, mapWindow, MAP_AREA, MAP_H, ZOOMS, type MapUi } from './automap';
import { WALKED_RULE } from '../assist-map';
import type { CharView, ContainerView, ItemView, ItemsView, MapCell, MapView, SlotView, UiAction } from '../model';
import { Scene, textW } from '../kit/scene';
import { Raster } from '../kit/raster';

const act = (id: string): UiAction => ({ id, cmd: null, keys: [], label: id });
const who = (id: number, over: Partial<CharView> = {}): CharView => ({ id, pos: id, name: `MEMBER ${id}`, cls: { id, text: 'Tester' }, level: 3, xp: 1234, hp: { key: 'hp', label: 'hit points', cur: 12, max: 40 }, gauges: [{ key: 'food', label: 'food', cur: 30, max: 100, coarse: true }],
  stats: [{ key: 'a', label: 'Strength', cur: 9, shift: 'low' }, { key: 'b', label: 'Dexterity', cur: 12 }], ac: 4, conditions: [{ key: 'poisoned', label: 'poisoned' }], alive: true, portrait: { atlas: 'p', frame: 'f', w: 32, h: 24 }, select: `pick.${id}`, ...over });
const it_ = (ref: string, over: Partial<ItemView> = {}): ItemView => ({ ref, kind: 1, name: null, category: 'weapon', icon: { atlas: 'i', frame: ref, w: 24, h: 24 }, ...over });
const slot = (id: string, role: string, item: ItemView | null = null): SlotView => ({ id, role, item, on: { primary: `s.${id}`, drop: `s.${id}`, ...(item ? { take: `s.${id}` } : {}) } });
function view(held: ItemView | null = null, extra: ContainerView[] = []) {
  const doll = ['head', 'hand.left', 'body', 'hand.right', 'legs', 'feet'].map(r => slot(r, r, r === 'hand.left' ? it_('blade') : null));
  const cells = Array.from({ length: 16 }, (_, i): SlotView => (i % 8 < 6 ? slot(`c${i}`, 'cell', i === 3 ? it_('apple', { category: 'food' }) : null) : { id: `c${i}`, role: 'cell', item: null, on: {}, blocked: 'this container ends here' }));
  const items: ItemsView = { held, close: 'back', containers: [{ id: 'doll', owner: 1, label: 'Worn', layout: { kind: 'doll', page: 0, pages: 3 }, flip: 'flip', slots: doll },
    { id: 'bags', owner: 1, label: 'Carried', layout: { kind: 'list' }, slots: [slot('b0', 'bag', it_('bag')), slot('b1', 'bag'), slot('b2', 'chest')] }, { id: 'cells', owner: 1, layout: { kind: 'grid', cols: 8 }, slots: cells }, { id: 'use', owner: 1, layout: { kind: 'list' }, slots: [slot('mouth', 'mouth'), slot('book', 'book')] }, ...extra] };
  const ids = new Set<string>(['back', 'flip', 'zone', ...[0, 1, 2, 3].map(k => `pick.${k}`), ...items.containers.flatMap(c => c.slots).flatMap(s => (s.on.primary ? [s.on.primary] : []))]);
  return { party: { members: [0, 1, 2, 3].map(k => who(k)), selected: 1 }, items, picture: { src: 'original', x: 0, y: 0, w: 208, h: 140, zones: [{ x: 10, y: 10, w: 40, h: 40, action: 'zone' }] }, actions: [...ids].map(act) };
}
const named = (s: Scene) => s.regions.map(r => r.id.replace(/^(action|drop):/, '')).filter(id => !id.startsWith('ui:'));
/** texts of one scene that leave the picture or lie on each other */
function textFaults(s: Scene): string[] {
  const box = s.ops.flatMap(o => (o.op === 'text' ? [{ t: o.text, x0: o.align === 'right' ? o.x - textW(o.text, o.size) : o.align === 'center' ? o.x - textW(o.text, o.size) / 2 : o.x, y0: o.y, w: textW(o.text, o.size), h: o.size }] : [])), out: string[] = [];
  box.forEach((a, i) => { if (a.x0 < 0 || a.y0 < 0 || a.x0 + a.w > s.w || a.y0 + a.h > s.h) out.push(`${a.t} leaves the picture`); for (const b of box.slice(i + 1)) if (a.x0 < b.x0 + b.w && b.x0 < a.x0 + a.w && a.y0 < b.y0 + b.h && b.y0 < a.y0 + a.h) out.push(`${a.t} / ${b.t}`); });
  return out;
}

describe('the shared inventory', () => {
  it('every region names a listed action, every slot offered has its region, and texts neither overlap nor leave the picture at any text size', () => {
    for (const textScale of [1, 1.25, 1.5]) for (const held of [null, it_('axe', { name: 'Made Up Axe', weight: 5, usableBy: [0, 1] })]) {
      const v = view(held), s = composeInventory(v, { hover: null, textScale }), ids = new Set(v.actions.map(a => a.id));
      expect(s.w).toBe(INV_W); expect(s.h).toBe(INV_H);
      expect(named(s).filter(id => !ids.has(id))).toEqual([]);
      for (const id of ids) expect(named(s), id).toContain(id);
      expect(textFaults(s)).toEqual([]);
      expect(s.regions.every(r => r.x >= 0 && r.y >= 0 && r.x + r.w <= INV_W && r.y + r.h <= INV_H)).toBe(true);
    }
  });
  it('NULL CONTROL: an action the title no longer lists has no region (the slot is drawn, a click does nothing)', () => {
    const v = view(); v.actions = v.actions.filter(a => a.id !== 's.c0' && a.id !== 'back');
    const ids = named(composeInventory(v, { hover: null })); expect(ids).not.toContain('s.c0'); expect(ids).not.toContain('back'); expect(ids).toContain('s.c1');
  });
  it('only a slot with an item and a one-press take starts a drag', () => {
    const v = view(), s = composeInventory(v, { hover: null }); expect(s.regions.filter(r => r.drag).map(r => r.id).sort()).toEqual(['action:s.b0', 'action:s.c3', 'action:s.hand.left']);
  });
  it('shows only what the model holds: no weights, users or names unless they are there', () => {
    const text = (s: Scene) => s.ops.flatMap(o => (o.op === 'text' ? [o.text] : [])).join('|');
    expect(text(composeInventory(view(it_('x')), { hover: null }))).not.toMatch(/Weight|For |Charges|Portions/);
    expect(itemFacts(it_('x', { weight: 7, count: 2, charges: 0, usableBy: [1] }), view().party.members)).toEqual(['Portions: 2', 'Charges: 0', 'Weight: 7', 'For MEMBER 1']);
  });
  it('a container of an unknown kind still gets rows, so nothing offered is lost', () => {
    const v = view(); v.items.containers = [{ id: 'odd', owner: 1, layout: { kind: 'list' }, slots: [slot('odd1', 'gizmo', it_('w'))] }]; v.actions.push(act('s.odd1'));
    expect(named(composeInventory(v, { hover: null }))).toContain('s.odd1');
  });
  it('the Node back end draws it (art by name, missing art is skipped)', () => {
    const asked = new Set<string>(), r = new Raster(INV_W, INV_H, src => { asked.add(src); return null; }).draw(composeInventory(view(), { hover: { x: 500, y: 200 } }));
    expect(asked).toContain('art:i/apple'); expect(asked).toContain('original'); expect(r.data.some(b => b !== 0)).toBe(true);
  });
});

const cellsMap = (cells: MapCell[], over: Partial<MapView> = {}): MapView => ({ area: { id: 'a', label: null, w: 64, h: 64 }, geometry: 'cells', yUp: true, cells, party: { x: 12, y: 11, facing: 1 },
  knowledge: { source: 'game', persist: 'stored', rule: { id: 'r', text: 'A made-up rule.' }, recording: true, viewable: true }, close: 'shut', ...over });
const UI: MapUi = { hover: null, zoom: null, pan: { x: 0, y: 0 } };
const mapRegions = (s: Scene) => s.regions.filter(r => /^ui:map\./.test(r.id));

describe('the shared map', () => {
  const cells: MapCell[] = [[10, 10], [11, 10], [12, 10], [12, 11]].map(([x, y]) => ({ x, y, kind: 'floor', tile: 15, tip: 'floor' }));
  it('draws the known squares and no other; north is up; the whole known part fits', () => {
    const s = composeMap(cellsMap(cells), [act('shut')], UI), rs = mapRegions(s);
    expect(rs.map(r => r.id).sort()).toEqual(['ui:map.10.10', 'ui:map.11.10', 'ui:map.12.10', 'ui:map.12.11']);
    const at = (id: string) => rs.find(r => r.id === id)!; expect(at('ui:map.12.11').y).toBeLessThan(at('ui:map.12.10').y); expect(at('ui:map.12.10').x).toBeGreaterThan(at('ui:map.11.10').x);
    expect(rs.every(r => r.x >= MAP_AREA.x && r.y >= MAP_AREA.y && r.x + r.w <= MAP_AREA.x + MAP_AREA.w && r.y + r.h <= MAP_AREA.y + MAP_AREA.h)).toBe(true);
    expect(textFaults(s)).toEqual([]);
    const south = composeMap(cellsMap(cells, { yUp: false }), [act('shut')], UI).regions; expect(south.find(r => r.id === 'ui:map.12.11')!.y).toBeGreaterThan(south.find(r => r.id === 'ui:map.12.10')!.y);
  });
  it('a big map is fitted to the smallest zoom, then follows the party; zoom and pan move the window by whole squares', () => {
    const big = cellsMap(Array.from({ length: 64 * 64 }, (_, i): MapCell => ({ x: i % 64, y: i >> 6, kind: 'floor' })));
    expect(knownBounds(big)).toEqual({ x0: 0, y0: 0, x1: 63, y1: 63 }); const w = mapWindow(big, UI); expect(ZOOMS[w.zoom]).toBe(8); expect(w.cols).toBe(86);
    const z = mapWindow(big, { zoom: 3, pan: { x: 0, y: 0 } }), p = mapWindow(big, { zoom: 3, pan: { x: 2, y: -1 } }); expect(p.x - z.x).toBe(2); expect(p.y - z.y).toBe(-1);
    expect(z.x <= 12 && z.x + z.cols > 12 && z.y <= 11 && z.y + z.rows > 11).toBe(true);
  });
  it('an empty map says why and has no square; without the title\'s close action there is no way out drawn as live', () => {
    const m = cellsMap([], { party: null }); m.knowledge.empty = 'A made-up reason why there is nothing.'; const s = composeMap(m, [act('shut')], UI);
    expect(mapRegions(s)).toEqual([]); expect(s.ops.some(o => o.op === 'text' && /made-up reason/.test(o.text))).toBe(true); expect(s.regions.some(r => r.id === 'action:shut')).toBe(true); expect(textFaults(s)).toEqual([]);
    expect(composeMap(m, [], UI).regions.some(r => r.id.startsWith('action:'))).toBe(false);
  });
  it('walls between squares: an edge is drawn only when it is not open, and described', () => {
    const m = cellsMap([{ x: 3, y: 4, kind: 'floor', edges: ['wall', 'open', 'door', 'open'] }], { geometry: 'edges', area: { id: 'e', label: null, w: 16, h: 16 }, party: null });
    expect(mapRegions(composeMap(m, [], UI))[0].tip).toBe('square (3, 4): north wall, east open, south door, west open');
  });
  it('a walked map says it is assist at every text size, and has the buttons between the two maps only where the title has both and assist is on', () => {
    const text = (s: Scene) => s.ops.flatMap(o => (o.op === 'text' ? [o.text] : [])).join('|'), game = cellsMap(cells), walked = cellsMap(cells, { knowledge: { ...game.knowledge, source: 'assist-walked', viewable: false, rule: WALKED_RULE } });
    for (const textScale of [1, 1.25, 1.5]) for (const h of [MAP_H, 600]) {
      const s = composeMap(walked, [act('shut')], { ...UI, textScale, h, both: h === MAP_H, assist: true }); expect(s.h).toBe(h); expect(textFaults(s)).toEqual([]);
      expect(text(s)).toMatch(/Assist\|Squares walked while assist was on/); expect(text(s).replaceAll('|', ' ')).toMatch(/does not show this map/); expect(mapRegions(s)).toHaveLength(4); expect(mapRegions(s).every(r => r.y >= MAP_AREA.y + 40)).toBe(true);
    }
    const ids = (m: MapView, ui: Partial<MapUi>) => composeMap(m, [], { ...UI, ...ui }).regions.map(r => r.id).filter(id => /^ui:map-(game|walked)$/.test(id));
    expect(ids(game, { both: true, assist: true })).toEqual(['ui:map-game', 'ui:map-walked']); expect(ids(game, { both: true, assist: false })).toEqual([]); expect(ids(walked, { assist: true })).toEqual([]);
    expect(text(composeMap(game, [], { ...UI, both: true, assist: true }))).not.toMatch(/Squares walked/);   // NULL CONTROL: the game's own map does not carry the label
  });
});

describe('the exploring screen', () => {
  const frameView = (over: Partial<FrameSections['frame']> = {}, held: ItemView | null = null): FrameSections => {
    const v = view(held), hands = (k: number): CharView['hands'] => [0, 1].map(h => ({ slot: `h${h}`, busy: k === 2, item: h ? null : it_(`w${k}`), on: { drop: `h.${k}.${h}`, use: `u.${k}.${h}`, ...(h || held ? {} : { take: `h.${k}.${h}` }) }, ...(k === 1 ? { hit: 12 } : {}) }));
    v.party.members = [0, 1, 2, 3].map(k => who(k, { hands: hands(k), active: k === 0, activate: `act.${k}`, move: `mv.${k}`, ...(k === 3 ? { hurt: { amount: 17 } } : {}), badges: [{ key: 'b', label: 'a spell' }] }));
    const frame: FrameSections['frame'] = { rows: [[0, 1], [3, 2]], pad: { on: { forward: 'f', back: 'b', left: 'l', right: 'r', turnLeft: 'tl', turnRight: 'tr' }, pressed: 'forward' }, menu: { label: 'Camp', action: 'camp' }, facing: 1, inventory: 'inv',
      list: { tabs: [{ label: 'One', on: true, action: 't1' }, { label: 'Two', on: false, action: 't2' }], rows: [{ label: 'Made Up Spell', action: 'sp0' }, { label: null }], open: { label: 'Spell book', action: 'book' } }, ...over };
    const ids = ['zone', 'f', 'b', 'l', 'r', 'tl', 'tr', 'camp', 'inv', 't1', 't2', 'sp0', 'book', 'shut', 'c1', ...[0, 1, 2, 3].flatMap(k => [`pick.${k}`, `act.${k}`, `mv.${k}`, `h.${k}.0`, `h.${k}.1`, `u.${k}.0`, `u.${k}.1`])];
    return { ...v, items: { containers: [], held }, actions: ids.map(act), frame };
  };
  it('every region names a listed action, everything offered has its place, and texts neither overlap nor leave the picture at any text size', () => {
    for (const textScale of [1, 1.25, 1.5]) for (const touch of [false, true]) for (const held of [null, it_('axe')]) {
      const v = frameView({}, held), s = composeFrame(v, { hover: null, textScale, touch, map: { region: 'ui:map', tip: 'map' } }), ids = new Set(v.actions.map(a => a.id));
      expect(named(s).filter(id => !ids.has(id))).toEqual([]); for (const id of ids) if (!['inv', 'shut', 'c1'].includes(id) && (touch || !id.startsWith('u.'))) expect(named(s), id).toContain(id);
      // the strike: the right button on the hand, and a button of its own only for a finger or a pen
      for (const k of [0, 1, 2, 3]) for (const h of [0, 1]) { expect(s.regions.find(r => r.id === `action:h.${k}.${h}`)!.alt).toBe(`u.${k}.${h}`); expect(named(s).includes(`u.${k}.${h}`)).toBe(touch); }
      expect(s.regions.every(r => r.x >= 0 && r.y >= 0 && r.x + r.w <= INV_W && r.y + r.h <= INV_H && (!r.alt || ids.has(r.alt)))).toBe(true); expect(textFaults(s)).toEqual([]);
    }
  });
  it('the arrangement: the view at the left at a whole scale, two columns at the right with the front row on top, the pad under the view', () => {
    const s = composeFrame(frameView(), { hover: null }), r = (id: string) => s.regions.find(q => q.id === `action:${id}`)!, pic = s.ops.find(o => o.op === 'image' && o.src === 'original') as { dw: number; dh: number };
    expect([pic.dw / 208, pic.dh / 140]).toEqual([3, 3]); for (const k of [0, 1, 2, 3]) expect(r(`h.${k}.0`).x).toBeGreaterThan(FRAME_VIEW.x + FRAME_VIEW.w);
    expect(r('h.0.0').x).toBeLessThan(r('h.1.0').x); expect(r('h.3.0').x).toBe(r('h.0.0').x); expect(r('h.3.0').y).toBeGreaterThan(r('h.0.0').y); expect(r('h.0.1').y).toBeGreaterThan(r('h.0.0').y); expect(r('f').y).toBeGreaterThan(FRAME_VIEW.y + FRAME_VIEW.h);
  });
  it('the right button on a hand is that hand\'s use; NULL CONTROL: what is not listed has no region, and absent parts are not drawn', () => {
    const v = frameView(); expect(composeFrame(v, { hover: null }).regions.find(r => r.id === 'action:h.0.1')!.alt).toBe('u.0.1');
    v.actions = v.actions.filter(a => a.id !== 'f' && a.id !== 'u.0.0'); const ids = named(composeFrame(v, { hover: null })); expect(ids).not.toContain('f'); expect(ids).not.toContain('u.0.0'); expect(ids).toContain('b');
    const bare = composeFrame({ party: { members: [who(0)], selected: null }, items: null, picture: null, actions: [], frame: { rows: [[0]] } }, { hover: null }); expect(named(bare)).toEqual([]); expect(bare.ops.some(o => o.op === 'text' && o.text === 'N')).toBe(false);
  });
  it('choices take the pad\'s place, and a text the title puts up takes the list\'s', () => {
    const s = composeFrame(frameView({ pad: undefined, choices: [{ label: 'Rest', action: 'c1' }, { label: 'Leave' }], notice: { src: 'original', x: 217, y: 28, w: 92, h: 52, close: 'shut' } }), { hover: null }), ids = named(s);
    expect(ids).toContain('c1'); expect(ids).toContain('shut'); expect(ids).not.toContain('f'); expect(ids).not.toContain('sp0');
  });
});
