/**
 * Inventory (mode 2) and spell book (mode 3) draw operations from a View on a synthetic layout (no game data: made-up rectangles and frame names), plus the ui.ts wiring
 * the screens need: caster tab -> A4+0x1A14, a spell-book row -> `memorise`, a spell line -> `cast` by the spell-book character (region lists from the user's S_2, skipped
 * without it).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { inventoryOps, spellBookOps, type AdvUiWithInv, type InvData } from './panel-screens';
import { panelOps, type DrawOp, type PanelLayout, type PanelState } from './panel';
import { BcUi } from './ui';
import { BcEngine, type BcView } from './engine';
import { MapBuilder, world } from './synth';
import { readRegionLists, type RegionLists } from '../rules-input';

const R = (x: number, y: number, w = 24, h = 24) => ({ x, y, w, h });
const inv: InvData = {
  clear: [{ x: 200, y: 0, w: 120, h: 140, colour: 54 }], fills: [], frames: [{ frame: 'fr', x: 1, y: 1 }], crest: { base: 'd20BD2', x: 210, y: 60 }, face: { x: 214, y: 5 },
  book: 'bk', tabFrames: [], tabMark: { frame: 'mark', x: [10, 20, 30, 40], y: 120 }, page: 'd20B7E', silhouettes: [[[0, 250, 5]], [[5, 250, 5]]], cells: [],
  ghost: Array.from({ length: 16 }, (_, i) => [100 + i, 150] as [number, number]), vitals: { x: 288, y: 70, h: 40, step: 8, frames: ['b0', 'b1', 'b2'], empty: 'bE' },
  armourLut: Array.from({ length: 236 }, (_, i) => i % 19), page2Icon: { x: 254, y: 35 }, chest: { x: 16, y: 174, frames: ['chest0', 'chest1'] },
};
const ui = {
  frames: { bk: { slot: 0, w: 48, h: 24, x: 213, y: 93, flags: 0 }, d20F36: { slot: 4, w: 80, h: 11, x: 222, y: 123, flags: 0 }, d20F6E: { slot: 4, w: 16, h: 11, x: 234, y: 123, flags: 0 } },
  stonePanel: { frame: 'stone', x: 208, y: 0 }, spellBook: { frame: 'book', x: 0, y: 144 }, strip: [], gem: { frame: 'g', x: 0, y: 0 }, skull: [], arrows: { frame: 'a', x: 0, y: 0 },
  options: { frame: 'o', x: 0, y: 0 }, marker: { off: 'm0', on: 'm1', pos: [] }, tabs: [['t0', 't1', 't2'], ['t0', 't1', 't2'], ['t0', 't1', 't2']], bookDivider: { y: 142, h: 2, rgb: [51, 51, 51] },
  iconLut: Array.from({ length: 236 }, (_, i) => i), faces: ['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'], status: { icons: [], bit6: '', empty: ['', ''], pos: [] },
  gradient: { line0: 40, bands: [] }, inv,
} as unknown as AdvUiWithInv;
const L: PanelLayout = {
  ui, portrait: [], nameBar: [], hands: [], spellLines: [0, 1, 2, 3, 4].map(i => R(222, 35 + 8 * i, 83, 8)),
  inv: { equip: [0, 1, 2, 3, 4].map(i => R(10 + 30 * i, 147)), pack: Array.from({ length: 16 }, (_, i) => R(110 + 25 * (i % 8), 148 + 25 * Math.floor(i / 8))), tabs: [0, 1, 2, 3].map(k => R(213 + 27 * k, 121, 23, 22)),
    boxes: Object.fromEntries([0xa, 0xb, 0xc, 0xd, 0xe].map((id, i) => [id, R(250, 10 + 20 * i)])) },
  book: { rows: [0, 1, 2, 3].map(i => R(75, 159 + 10 * i, 186, 10)), tabs: [], arrows: [] },
};
const char = (name: string, over: Partial<BcView['party'][number]> = {}): BcView['party'][number] => ({
  name, portrait: 3, page: 1, cls: 0, level: 1, xp: 0, hp: 30, maxHp: 60, food: 5000, water: 2500, energy: 10000, alive: true, spells: [], hands: [0, 0], pack: new Array(18).fill(0), ac: 7,
  slots: [0xff, 0xff, 0xff, 0xff, 0xff], busy: 0, handGfx: [0, 0], packGfx: new Array(18).fill(0), status: 0, invPage: 0, openBox: 0xff, boxes: [0, 0, 0, 0, 0], boxGfx: [0, 0, 0, 0, 0], boxCap: 0, boxItems: [],
  hpWord: (over.hp ?? 30) & 0xffff, hurt: 0, hurtKind: 0, hurtDmg: 0, hits: [0, 0], stats: [], statsMax: [], weight: 0, disease: 0, poison: 0, ...over,
});
const view = (party: BcView['party'], over: Partial<BcView> = {}) => ({ party, held: 0, compass: false, pose: { map: 1, x: 0, y: 0, facing: 0 }, book: null, ...over }) as BcView;
const st = (over: Partial<PanelState> = {}): PanelState => ({ mode: 2, options: 0, sel: 1, cur: 1, active: 0, order: [0, 1, 2, 3], flash: null, ...over });
const sprites = (ops: DrawOp[]) => ops.filter((o): o is Extract<DrawOp, { k: 'sprite' }> => o.k === 'sprite');
const four = () => [char('A'), char('B'), char('C'), char('D')];

describe('inventory (mode 2) from a View', () => {
  it('panelOps picks the screen by mode', () => {
    expect(panelOps(view(four()), st({ mode: 2 }), L, []).some(o => o.k === 'fill' && o.colour === 54)).toBe(true);
    expect(sprites(panelOps(view(four()), st({ mode: 3 }), L, [])).some(o => o.frame === 'book')).toBe(true);
  });
  it('crest and tab mark of the current character, book corner only for casters, page crest at its own dest by page', () => {
    const s = sprites(inventoryOps(view(four()), st({ cur: 2 }), L));
    expect(s).toContainEqual({ k: 'sprite', atlas: 'ui', frame: 'd20C0A', x: 210, y: 60 });   // base + 28 * 2
    expect(s).toContainEqual({ k: 'sprite', atlas: 'ui', frame: 'mark', x: 30, y: 120 });
    expect(s.some(o => o.frame === 'bk')).toBe(true);
    expect(sprites(inventoryOps(view(four()), st({ cur: 0 }), L)).some(o => o.frame === 'bk')).toBe(false);
  });
  it('page words in boxes 0xA-0xE; the empty right hand on page 0 is bank-1 icon 175; armour by LUT, the empty silhouette when bare', () => {
    const pack = new Array(18).fill(0), packGfx = new Array(18).fill(0);
    pack[6 + 0] = 40; packGfx[6 + 0] = 12; pack[6 + 5] = 41; packGfx[6 + 5] = 23;
    const p1 = sprites(inventoryOps(view([char('A'), char('B', { invPage: 1, pack, packGfx }), char('C'), char('D')]), st(), L));
    expect(p1).toContainEqual({ k: 'sprite', atlas: 'items', frame: 'item012', x: 250, y: 10 });
    expect(p1).toContainEqual({ k: 'sprite', atlas: 'armour', frame: 'armour04', x: 250, y: 33 });   // 23 % 19
    const p0 = sprites(inventoryOps(view(four()), st(), L));
    expect(p0).toContainEqual({ k: 'sprite', atlas: 'items', frame: 'item175', x: 250, y: 50 });
    expect(p0).toContainEqual({ k: 'sprite', atlas: 'armour', frame: 'armour00', x: 250, y: 33 });
  });
  it('containers: empty picture n + 1 of bank 1, the open one framed in 0x1A; its contents at their cells; 16 - capacity cells stippled', () => {
    const c = char('B', { boxes: [50, 0, 0, 0, 0], boxGfx: [30, 0, 0, 0, 0], openBox: 0, boxCap: 4, boxItems: [{ id: 51, gfx: 7, cell: 2 }] });
    const ops = inventoryOps(view([char('A'), c, char('C'), char('D')]), st(), L), s = sprites(ops);
    expect(ops).toContainEqual({ k: 'fill', x: 9, y: 146, w: 26, h: 26, colour: 0x1a });
    expect(s).toContainEqual({ k: 'sprite', atlas: 'items', frame: 'item030', x: 10, y: 147 });
    expect(s).toContainEqual({ k: 'sprite', atlas: 'items', frame: 'item177', x: 40, y: 147 });
    expect(s).toContainEqual({ k: 'sprite', atlas: 'items', frame: 'item007', x: 160, y: 148 });
    expect(s.filter(o => o.frame === 'd23EB2')).toHaveLength(12);
    expect(sprites(inventoryOps(view(four()), st(), L)).filter(o => o.frame === 'd23EB2')).toHaveLength(16);
  });
  it('vitals: HP %, energy / 100, (food + water) / 100 -> v * 2 / 5 filled rows from the bottom of 40', () => {
    const s = sprites(inventoryOps(view(four()), st(), L));
    expect(s.filter(o => o.frame === 'b0')).toHaveLength(20);   // 50 %
    expect(s.filter(o => o.frame === 'b1')).toHaveLength(40);   // 100
    expect(s.filter(o => o.frame === 'b2')).toHaveLength(30);   // 75
    expect(s.find(o => o.frame === 'b0')!.y).toBe(70 + 20);
  });
});

describe('spell book (mode 3) from a View', () => {
  it('book at its place, the open page\'s spells in the rows, the caster\'s memorised lines and the page numeral', () => {
    const book = { pages: [{ page: 0, owned: true, spells: [] }, { page: 1, owned: true, spells: [{ id: 2, level: 3, timer: 0 }] }] };
    const ops = spellBookOps(view(four(), { book }), st({ mode: 3, sel: 1 }), L, ['A', 'B', 'FIRE']);
    expect(ops).toContainEqual({ k: 'text', text: 'FIRE', x: 77, y: 161, colour: 1 });
    expect(sprites(ops)).toContainEqual({ k: 'sprite', atlas: 'ui', frame: 'd20F6E', x: 234, y: 123 });
    expect(sprites(ops)).toContainEqual({ k: 'sprite', atlas: 'ui', frame: 'book', x: 0, y: 144 });
  });
});

// ---- ui.ts wiring the screens need (the region lists from the user's S_2) ----
const S2 = 'build/cache/blackcrypt/bcdft_s2_data.bin';
const lists: RegionLists | null = existsSync(S2) ? readRegionLists(new Uint8Array(readFileSync(S2))) : null;
describe.skipIf(!lists)('ui.ts: caster tab, spell-book row, spell line', () => {
  const game = () => { const b = new MapBuilder().room(10, 10, 20, 12); return BcEngine.newGame(world([b.build()]), 5, { pose: { x: 11, y: 11, facing: 1 } }); };
  const centre = (l: RegionLists, list: keyof RegionLists, id: number) => { const r = l[list].find(q => q.id === id)!; return [r.x + 1, r.y + 1] as const; };
  it('starts on the first caster (A4+0x1A14 = 1); a tab click selects that caster', () => {
    const g = game(), u = new BcUi({ lists, tickMs: 160 });
    expect(u.panelState().sel).toBe(1);
    const [x, y] = centre(lists!, 'mode1', 0x49);
    u.pointer(x, y, 'left', BcEngine.view(g), []);
    expect(u.panelState().sel).toBe(3);
  });
  it('a row of the open spell book memorises for the current character; a spell line casts for the spell-book character', () => {
    const g = game(), u = new BcUi({ lists, tickMs: 160 });
    const [bx, by] = centre(lists!, 'mode1', 0x0e);
    u.pointer(bx, by, 'left', BcEngine.view(g), []);
    expect(u.st.mode).toBe(3);
    const [rx, ry] = centre(lists!, 'mode3', 1);
    expect(u.pointer(rx, ry, 'left', BcEngine.view(g), []).cmds).toEqual([{ kind: 'memorise', char: 1, row: 1 }]);
    u.st.mode = 1; u.st.cur = 0; u.st.sel = 2;
    const [lx, ly] = centre(lists!, 'mode1', 0x50);
    expect(u.pointer(lx, ly, 'left', BcEngine.view(g), []).cmds).toEqual([{ kind: 'cast', char: 2, slot: 0, ask: true }]);
  });
});
