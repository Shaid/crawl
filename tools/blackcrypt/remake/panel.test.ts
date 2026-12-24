/**
 * The adventure-screen panel (panel.ts): layout from region ids against the record indices the draw code uses (the user's own S_2 and generated layout; skipped without
 * them), and panel content from a View with a synthetic layout (no game data: made-up rectangles, frame names and colours).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { readRegionLists, A4_IN_S2 } from '../rules-input';
import { panelLayout, adventureOps, gradientWord, hpBarLen, fmtNum, iconFrame, COL, type AdvUiData, type PanelLayout, type PanelState, type DrawOp } from './panel';
import type { BcView } from './engine';

const S2 = 'build/cache/blackcrypt/bcdft_s2_data.bin';
const UI = 'public/assets/blackcrypt/amiga/data/adventure-ui.json';
const haveData = existsSync(S2) && existsSync(UI);

describe.skipIf(!haveData)('layout from the user\'s region lists (record index = what the draw code reads)', () => {
  const s2 = haveData ? new Uint8Array(readFileSync(S2)) : new Uint8Array(0);
  const lists = haveData ? readRegionLists(s2) : null!;
  const ui = haveData ? (JSON.parse(readFileSync(UI, 'utf8')) as AdvUiData) : null!;
  const L = haveData ? panelLayout(lists, ui) : null!;
  // the code indexes the mode-1 list at A4-0x7652 by 14-byte record: x / y words at +0 / +2
  const rec = (base: number, i: number) => { const o = A4_IN_S2 + base + 14 * i; return { x: (s2[o] << 8) | s2[o + 1], y: (s2[o + 2] << 8) | s2[o + 3] }; };
  it('portrait = record 0x11 + slot (+0x14956), name bar = record 4 + slot (+0x14B76)', () => {
    for (let s = 0; s < 4; s++) {
      expect({ x: L.portrait[s].x, y: L.portrait[s].y }).toEqual(rec(-0x7652, 0x11 + s));
      expect({ x: L.nameBar[s].x, y: L.nameBar[s].y }).toEqual(rec(-0x7652, 4 + s));
    }
  });
  it('hand box h of slot s = record 9 + 2 s + h (+0x14A3A)', () => {
    for (let s = 0; s < 4; s++) for (let h = 0; h < 2; h++) expect({ x: L.hands[s][h].x, y: L.hands[s][h].y }).toEqual(rec(-0x7652, 9 + 2 * s + h));
  });
  it('spell line i = record 3 + i of the list at A4-0x774E (+0xFF32)', () => {
    for (let i = 0; i < 5; i++) expect({ x: L.spellLines[i].x, y: L.spellLines[i].y }).toEqual(rec(-0x774e, 3 + i));
  });
  it('the generated layout carries every frame the panel names', () => {
    const names = new Set(Object.keys(ui.frames));
    for (const f of [ui.gem.frame, ui.arrows.frame, ui.options.frame, ui.marker.on, ui.marker.off, ...ui.skull.map(s => s.frame), ...ui.tabs.flat(), ...ui.status.icons, ui.status.bit6, ...ui.status.empty]) expect(names.has(f), f).toBe(true);
    expect(ui.strip).toHaveLength(16);
    expect(ui.iconLut).toHaveLength(236);
  });
});

// ---- content from a View, synthetic layout ----
const R = (x: number, y: number, w = 10, h = 10) => ({ x, y, w, h });
const fakeUi: AdvUiData = {
  frames: { T0: { slot: 4, w: 16, h: 11, x: 1, y: 2, flags: 0 }, T1: { slot: 4, w: 16, h: 11, x: 1, y: 2, flags: 0 }, T2: { slot: 4, w: 16, h: 11, x: 1, y: 2, flags: 0 } },
  stonePanel: { frame: 'stone', x: 1, y: 0 }, spellBook: { frame: 'book', x: 0, y: 100 }, strip: [{ frame: 's0', x: 0, y: 90 }],
  gem: { frame: 'gem', x: 5, y: 5 }, skull: [0, 1, 2, 3, 4].map(i => ({ frame: `sk${i}`, x: 6, y: 6 })), arrows: { frame: 'arr', x: 7, y: 7 }, options: { frame: 'opt', x: 8, y: 8 },
  marker: { off: 'mOff', on: 'mOn', pos: [0, 1, 2, 3].map(i => ({ x: i, y: 50 })) }, tabs: [['T0', 'T1', 'T2'], ['T0', 'T1', 'T2'], ['T0', 'T1', 'T2']],
  bookDivider: { y: 98, h: 2, rgb: [1, 2, 3] }, iconLut: Array.from({ length: 236 }, (_, i) => (i * 7) % 180), faces: ['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'],
  status: { icons: ['i0', 'i1', 'i2', 'i3', 'i4', 'i5'], bit6: 'i6', empty: ['e0', 'e4'], pos: [0, 1, 2, 3, 4].map(k => [0, 1, 2, 3, 4, 5].map(i => [10 * k + i, 60] as [number, number])) },
  gradient: { line0: 0, bands: [{ y: 20, c26: [0x001, 0x002], c27: [0xf00, 0xe00], c19: [0x0aa] }] },
};
const fakeL: PanelLayout = {
  ui: fakeUi, portrait: [0, 1, 2, 3].map(s => R(100 + 10 * s, 70)), nameBar: [0, 1, 2, 3].map(s => R(10 + 40 * s, 80, 50, 7)),
  hands: [0, 1, 2, 3].map(s => [R(200 + 30 * s, 70), R(215 + 30 * s, 70)] as [ReturnType<typeof R>, ReturnType<typeof R>]), spellLines: [0, 1, 2, 3, 4].map(i => R(150, 30 + 8 * i, 80, 8)), inv: null, book: null,
};
const char = (name: string, over: Partial<BcView['party'][number]> = {}): BcView['party'][number] => ({
  name, portrait: 3, page: 0, cls: 0, level: 2, xp: 0, hp: 20, maxHp: 40, food: 0, water: 0, energy: 0, alive: true, spells: [], hands: [0, 0], pack: [], ac: 7,
  slots: [0xff, 0xff, 0xff, 0xff, 0xff], busy: 0, handGfx: [0, 0], packGfx: [], status: 0, invPage: 0, openBox: 0xff, boxes: [0, 0, 0, 0, 0], boxGfx: [0, 0, 0, 0, 0], boxCap: 0, boxItems: [],
  hpWord: (over.hp ?? 20) & 0xffff, hurt: 0, hurtKind: 0, hurtDmg: 0, hits: [0, 0], stats: [], statsMax: [], weight: 0, disease: 0, poison: 0, ...over,
});
const view = (party: BcView['party'], over: Partial<BcView> = {}) => ({ party, held: 0, compass: false, pose: { map: 1, x: 0, y: 0, facing: 2 }, ...over }) as BcView;
const st = (over: Partial<PanelState> = {}): PanelState => ({ mode: 1, options: 0, sel: 1, cur: 0, active: 0, order: [0, 1, 2, 3], flash: null, ...over });
const texts = (ops: DrawOp[]) => ops.filter((o): o is Extract<DrawOp, { k: 'text' }> => o.k === 'text');
const sprites = (ops: DrawOp[]) => ops.filter((o): o is Extract<DrawOp, { k: 'sprite' }> => o.k === 'sprite');

describe('panel content from a View', () => {
  const party = [char('ANNA'), char('BORIS', { slots: [3, 0xff, 7, 0xff, 0xff] }), char('CY', { hp: 0, alive: false }), char('DEE')];
  const names = ['S0', 'S1', 'S2', 'HEAL', 'S4', 'S5', 'S6', 'LIGHT'];
  const ops = adventureOps(view(party), st(), fakeL, names);

  it('names centred on the name bar (x + 28 - 2 len, y + 1), LV width 2 at +15 / +18, AC width 3 at +37 / +18', () => {
    const t = texts(ops);
    expect(t).toContainEqual({ k: 'text', text: 'ANNA', x: 10 + 28 - 8, y: 81, colour: COL.name });
    expect(t).toContainEqual({ k: 'text', text: ' 2', x: 25, y: 98, colour: COL.text });
    expect(t).toContainEqual({ k: 'text', text: '  7', x: 47, y: 98, colour: COL.text });
  });
  it('HP bar: black 2x22 at (x - 4, y + 1), then the colour-0x1B part from the bottom', () => {
    const fills = ops.filter(o => o.k === 'fill');
    const len = hpBarLen(20, 40);
    expect(len).toBe(11);
    expect(fills).toContainEqual({ k: 'fill', x: 6, y: 81, w: 2, h: 22, colour: COL.black });
    expect(fills).toContainEqual({ k: 'fill', x: 6, y: 81 + 22 - len, w: 2, h: len, colour: COL.hp });
  });
  it('the spell lines of the spell-book character (sel), empties skipped, shadowed (+1, +2 in 0x15, then +1 row in 0x17)', () => {
    const t = texts(ops).filter(o => o.text === 'HEAL' || o.text === 'LIGHT');
    expect(t).toContainEqual({ k: 'text', text: 'HEAL', x: 150, y: 31, colour: COL.text });
    expect(t).toContainEqual({ k: 'text', text: 'HEAL', x: 151, y: 30, colour: COL.shadow });
    expect(t).toContainEqual({ k: 'text', text: 'LIGHT', x: 150, y: 47, colour: COL.text });
    expect(t).toHaveLength(6);
    expect(texts(adventureOps(view(party), st({ sel: 3 }), fakeL, names)).some(o => o.text === 'HEAL')).toBe(false);
  });
  it('a dead character gets face record 7 and no HP bar; the caster tab of a dead character is state 2', () => {
    expect(sprites(ops)).toContainEqual({ k: 'sprite', atlas: 'ui', frame: 'f7', x: 120, y: 70 });
    expect(ops.filter(o => o.k === 'fill' && o.x === 2 * 40 + 10 - 4)).toHaveLength(0);
  });
  it('active marker on the active slot only; the held party greys every hand box; an empty second hand shows icon 0', () => {
    const s = sprites(adventureOps(view(party, { held: 1 }), st({ active: 3 }), fakeL, names));
    expect(s.filter(o => o.frame === 'mOn')).toEqual([{ k: 'sprite', atlas: 'ui', frame: 'mOn', x: 3, y: 50 }]);
    expect(s.filter(o => o.frame === 'd23EB2')).toHaveLength(6);   // 3 living characters x 2 hands
    expect(s.filter(o => o.frame === 'item175')).toHaveLength(3);
  });
  it('hand icons through the gfx LUT; a busy hand (bit 2 - h) is greyed', () => {
    const p = [char('A', { hands: [5, 9], handGfx: [2, 3], busy: 1 }), char('B'), char('C'), char('D')];
    const s = sprites(adventureOps(view(p), st(), fakeL, names));
    expect(s).toContainEqual({ k: 'sprite', atlas: 'items', frame: iconFrame(fakeUi, 2), x: 200, y: 70 });
    expect(s).toContainEqual({ k: 'sprite', atlas: 'items', frame: iconFrame(fakeUi, 3), x: 215, y: 70 });
    expect(s.filter(o => o.frame === 'd23EB2').map(o => o.x)).toEqual([215]);
  });
  it('arrow pad vs options panel; skull without a compass, the facing letter with one', () => {
    expect(sprites(ops).some(o => o.frame === 'arr')).toBe(true);
    expect(sprites(adventureOps(view(party), st({ options: 1 }), fakeL, names)).some(o => o.frame === 'opt')).toBe(true);
    expect(sprites(ops).some(o => o.frame === 'sk4')).toBe(true);
    expect(sprites(adventureOps(view(party, { compass: true }), st(), fakeL, names)).some(o => o.frame === 'sk2')).toBe(true);
  });
  it('status icons: bit i -> icon i, else the empty box, bit 6 over position 5', () => {
    const p = [char('A', { status: 0x41 }), char('B'), char('C'), char('D')];
    const s = sprites(adventureOps(view(p), st(), fakeL, names)).filter(o => /^[ie]\d$/.test(o.frame) && o.y === 60 && o.x < 10);
    expect(s.map(o => o.frame).sort()).toEqual(['e0', 'e0', 'e0', 'e0', 'e0', 'i0', 'i6']);
  });
});

describe('small rules of the panel code', () => {
  it('the number formatter right-aligns with spaces (+0x28012)', () => { expect(fmtNum(1, 2)).toBe(' 1'); expect(fmtNum(12, 3)).toBe(' 12'); });
  it('HP bar length 1..22', () => { expect(hpBarLen(40, 40)).toBe(22); expect(hpBarLen(1, 40)).toBe(1); expect(hpBarLen(0, 0)).toBe(1); });
  it('mode-1 gradient: COLOR26 / 27 on every band row, COLOR19 on its first rows only, nothing else', () => {
    expect(gradientWord(fakeUi, 26, 21)).toBe(0x002); expect(gradientWord(fakeUi, 27, 20)).toBe(0xf00);
    expect(gradientWord(fakeUi, 19, 20)).toBe(0x0aa); expect(gradientWord(fakeUi, 19, 21)).toBeNull();
    expect(gradientWord(fakeUi, 26, 22)).toBeNull(); expect(gradientWord(fakeUi, 5, 20)).toBeNull();
  });
});
