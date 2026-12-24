import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { framesOf, FxPlayer, gemFrames, flightFrames, flightOps, flightItem, runeOps, type EffectsJson } from './feedback-view';
import { effectGroup } from '../rules-rune';
import { adventureOps, type AdvUiData, type PanelLayout, type PanelState, type DrawOp } from './panel';
import type { FeedbackTables } from '../rules-feedback';
import type { BcView } from './engine';

// Synthetic tables (no retail data): the logic of the players and of the panel's feedback drawing. The call-by-call checks against the game are rules-feedback.test.ts.
const T: FeedbackTables = {
  gem: {
    // skull bytes from index 0, the gem's from index 2: pass 1 = 82, 90, 110 (0), pass 2 = 110, 81 (0)
    bytes: [82, 82, 82, 90, 110, 0, 110, 81, 0, 0, 0, 0], a3: 2, limit: 106,
    panels: [{ full: 0x210f6, tail: 0x2112e, x: 235, y: 108, tailX: 235, tailY: 133, row: 25, rows: 6 }, { full: 0x21112, tail: 0x21146, x: 239, y: 108, tailX: 239, tailY: 133, row: 25, rows: 6 }],
    gemDesc: 0x20a2e, gemX: 219, skullBase: 0x20a4a, skullX: 256,
  },
  flight: {
    path: Array.from({ length: 48 }, (_, i) => (i % 2 ? 50 - (i >> 2) : 150 - i)), throwDesc: [0x21b1c, 0x21bc4], throwHot: [8, 6, 8, 4, 8, 2, 8, 4, 8, 2, 8, 1],
    lut: Array.from({ length: 236 }, (_, i) => (i === 7 ? 0xff : i % 49)), floorDesc: 0x271b6, floorHot: Array.from({ length: 256 * 6 }, (_, i) => (i % 2 ? 3 : 10)), mirror: 207,
  },
  tomb: { pos: Array.from({ length: 48 }, (_, i) => 100 + i), art: [0x20cb2, 0x20cce] },
  splat: 0x20c96, faces: 0x2484a,
};

describe('the feedback players', () => {
  it('splits at the flips, drops the buffer copies, and holds each frame one vertical blank', () => {
    const fr = framesOf([{ f: 'blit', d: 1, x: 0, y: 0 }, { f: 'present' }, { f: 'copy' }, { f: 'present' }]);
    expect(fr).toEqual([[{ f: 'blit', d: 1, x: 0, y: 0 }], []]);
    const p = new FxPlayer(fr, 20);
    expect(p.advance(0)).toEqual(fr[0]); expect(p.advance(19)).toEqual(fr[0]); expect(p.advance(1)).toEqual([]); expect(p.advance(20)).toBeNull(); expect(p.done).toBe(true);
  });
  it('the gem slide: the pass panel, the gem down then up, the last frame keeps the panel of the frame before', () => {
    const f = gemFrames(T, 1, 4);
    expect(f.length).toBe(6);
    expect(f[0]).toEqual([{ f: 'blit', d: 0x21112, x: 239, y: 108 }, { f: 'blit', d: 0x20a2e, x: 219, y: 82 }, { f: 'blit', d: 0x20a4a + 4 * 28, x: 256, y: 82 }]);
    // y 110 >= the limit: only the panel's bottom rows
    expect(f[2][0]).toEqual({ f: 'blit', d: 0x21146, x: 239, y: 133, crop: { of: 0x21112, row: 25, rows: 6 } });
    // the second pass draws the other panel (options), its bottom rows first while the gem is low
    expect(f[3][0]).toMatchObject({ d: 0x2112e, crop: { of: 0x210f6 } });
    expect(f[4][0]).toMatchObject({ d: 0x210f6 });
    // the final frame: no panel of its own, the last one carried; the skull one row up
    expect(f[5]).toEqual([{ f: 'blit', d: 0x210f6, x: 235, y: 108 }, { f: 'blit', d: 0x20a2e, x: 219, y: 81 }, { f: 'blit', d: 0x20a4a + 4 * 28, x: 256, y: 109 }]);
    // null control: another skull state moves the skull 3 rows down and draws another record
    expect(gemFrames(T, 1, 0)[0][2]).toEqual({ f: 'blit', d: 0x20a4a, x: 256, y: 85 });
  });
  it('the flight: an arrow skips every other point and is drawn by the throwing-item sheet; any other item by the floor-item sheet', () => {
    const a = flightFrames(T, { kind: 0 }, 3, 1);
    expect(a.length).toBe(6 + 1);
    expect(flightOps(T, a[0])).toEqual([{ k: 'sprite', atlas: 'throw', frame: 'arrow_near_facing1', x: 150 - 8, y: 50 - 6 }]);
    expect(flightOps(T, a[2])[0]).toMatchObject({ frame: 'arrow_mid_facing1' });
    expect(flightOps(T, a[6])).toEqual([]);
    const d = flightFrames(T, { kind: 1 }, 1, 0);
    expect(d.length).toBe(4 + 1);
    expect(flightOps(T, d[0])).toEqual([{ k: 'sprite', atlas: 'throw', frame: 'dagger_near_facing0', x: 207 - 150 - 8, y: 50 - 4 }]);
    const g = flightFrames(T, { gfx: 51 }, 2, 1);
    expect(flightOps(T, g[0])).toEqual([{ k: 'sprite', atlas: 'floor', frame: 'floor02-d0', x: 140, y: 47 }]);
    expect(flightOps(T, g[4])[0]).toMatchObject({ frame: 'floor02-d1' });
    // a gfx without a floor graphic draws nothing in the remake
    expect(flightOps(T, flightFrames(T, { gfx: 7 }, 1, 1)[0])).toEqual([]);
    expect(flightItem({ kind: 0 })).toEqual({ kind: 0 }); expect(flightItem({ gfx: 9 })).toEqual({ gfx: 9 });
  });
});

// the panel: the strip's feedback (hurt face and number, hit splat and number, tombstone and dead face, the gem frame)
const R = (x: number, y: number, w = 24, h = 24) => ({ x, y, w, h });
const ui = {
  frames: {}, stonePanel: { frame: 'stone', x: 208, y: 0 }, spellBook: { frame: 'book', x: 0, y: 144 }, strip: [],
  gem: { frame: 'gem', x: 219, y: 81 }, skull: [0, 1, 2, 3, 4].map(i => ({ frame: `sk${i}`, x: 256, y: 84 })), arrows: { frame: 'arr', x: 239, y: 108 }, options: { frame: 'opt', x: 235, y: 108 },
  marker: { off: 'mOff', on: 'mOn', pos: [0, 1, 2, 3].map(i => ({ x: i, y: 50 })) }, tabs: [['T0', 'T1', 'T2'], ['T0', 'T1', 'T2'], ['T0', 'T1', 'T2']],
  bookDivider: { y: 98, h: 2, rgb: [1, 2, 3] }, iconLut: new Array(236).fill(0), faces: ['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'],
  status: { icons: ['i0', 'i1', 'i2', 'i3', 'i4', 'i5'], bit6: 'i6', empty: ['e0', 'e4'], pos: [0, 1, 2, 3, 4].map(() => [0, 1, 2, 3, 4, 5].map(i => [i, 60] as [number, number])) },
  gradient: { line0: 0, bands: [] },
} as unknown as AdvUiData;
const L: PanelLayout = {
  ui, portrait: [R(127, 146), R(161, 146), R(161, 173), R(127, 173)], nameBar: [R(10, 150, 50, 7), R(250, 150, 50, 7), R(250, 177, 50, 7), R(10, 177, 50, 7)],
  hands: [0, 1, 2, 3].map(s => [R(72 + 100 * (s & 1), 146), R(97 + 100 * (s & 1), 146)] as [ReturnType<typeof R>, ReturnType<typeof R>]), spellLines: [0, 1, 2, 3, 4].map(i => R(222, 30 + 8 * i, 80, 8)),
  inv: null, book: null, fx: T,
};
const char = (name: string, over: Partial<BcView['party'][number]> = {}): BcView['party'][number] => ({
  name, portrait: 3, page: 0, cls: 0, level: 2, xp: 0, hp: 20, maxHp: 40, food: 0, water: 0, energy: 0, alive: true, spells: [], hands: [0, 0], pack: [], ac: 7,
  slots: [0xff, 0xff, 0xff, 0xff, 0xff], busy: 0, handGfx: [0, 0], packGfx: [], status: 0, invPage: 0, openBox: 0xff, boxes: [0, 0, 0, 0, 0], boxGfx: [0, 0, 0, 0, 0], boxCap: 0, boxItems: [],
  hpWord: (over.hp ?? 20) & 0xffff, hurt: 0, hurtKind: 0, hurtDmg: 0, hits: [0, 0], stats: [], statsMax: [], weight: 0, disease: 0, poison: 0, ...over,
});
const view = (party: BcView['party']) => ({ party, held: 0, compass: false, pose: { map: 1, x: 0, y: 0, facing: 2 } }) as BcView;
const st = (over: Partial<PanelState> = {}): PanelState => ({ mode: 1, options: 0, sel: 1, cur: 0, active: 0, order: [0, 1, 2, 3], flash: null, ...over });
const has = (ops: DrawOp[], o: Partial<DrawOp>) => ops.some(op => Object.entries(o).every(([k, v]) => (op as Record<string, unknown>)[k] === v));

describe('the panel draws the feedback from the View', () => {
  const party = [char('ANNA'), char('BO', { hurt: 1, hurtKind: 6, hurtDmg: 17 }), char('CY', { hp: 0, alive: false }), char('DEE', { hands: [5, 0], hits: [23, 0] })];
  const ops = adventureOps(view(party), st(), L, []);
  it('a hurt character shows face record `kind` and the damage at (x + 1, y + 17), colour 15 for kind 6', () => {
    expect(has(ops, { k: 'sprite', frame: 'd248F2', x: 161, y: 146 })).toBe(true);
    expect(has(ops, { k: 'text', text: '17', x: 162, y: 163, colour: 15 })).toBe(true);
    expect(has(ops, { k: 'sprite', atlas: 'portraits', x: 161, y: 146 })).toBe(false);
  });
  it('a hit word shows the splat and the number at (x + 9, y + 9) in colour 5 in that hand box', () => {
    expect(has(ops, { k: 'sprite', frame: 'd20C96', x: 172, y: 146 })).toBe(true);
    expect(has(ops, { k: 'text', text: '23', x: 181, y: 155, colour: 5 })).toBe(true);
    const hidden = adventureOps(view(party), st({ hideHits: true }), L, []);
    expect(has(hidden, { k: 'sprite', frame: 'd20C96' })).toBe(false);
  });
  it('a dead character gets the tombstone (fills in 0 and 0x1A, the sarcophagus) and face record 7, no portrait', () => {
    expect(has(ops, { k: 'fill', x: 124, y: 125, w: 0x77, h: 0x1a, colour: 0 })).toBe(true);
    expect(has(ops, { k: 'fill', x: 126, y: 127, w: 0x75, h: 0x18, colour: 0x1a })).toBe(true);
    expect(has(ops, { k: 'sprite', frame: 'd20CB2', x: 128, y: 129 })).toBe(true);
    expect(has(ops, { k: 'sprite', frame: 'd2490E', x: 161, y: 173 })).toBe(true);
    expect(has(ops, { k: 'text', text: 'CY', x: 161 + 0x28 - 4 + 0x2c, y: 173 + 14, colour: 0x14 })).toBe(true);
  });
  it('null control: an unhurt, unhit, living party shows portraits and no splat', () => {
    const calm = adventureOps(view([char('A'), char('B'), char('C'), char('D')]), st(), L, []);
    expect(calm.filter(o => o.k === 'sprite' && o.atlas === 'portraits')).toHaveLength(4);
    expect(has(calm, { frame: 'd20C96' })).toBe(false); expect(has(calm, { k: 'fill', colour: 0x1a })).toBe(false);
  });
  it('the gem frame replaces the gem, the skull and the pad', () => {
    const fr = gemFrames(T, 1, 4)[2];
    const g = adventureOps(view(party), st({ gemFrame: fr }), L, []);
    expect(has(g, { frame: 'gem' })).toBe(false); expect(has(g, { frame: 'arr' })).toBe(false);
    expect(has(g, { frame: 'd20A2E', x: 219, y: 110 })).toBe(true);
    expect(g.find(o => o.k === 'sprite' && o.frame === 'd21112')).toMatchObject({ x: 239, y: 133, src: { x: 0, y: 25, w: 64, h: 6 } });
  });
});

describe('the glyph\'s rune as draw operations (game-rules 27)', () => {
  const E = { effects: [{ index: 2, groups: [[{ gfkRecord: 14, gfkFrame: 1, x: 96, y: 13 }, { gfkRecord: 3, gfkFrame: 0, x: 300, y: 2 }], [{ gfkRecord: 1, gfkFrame: 2, x: 0, y: 0 }]] }] };
  it('every record of the group as a BCSPEED sprite at its screen position, in record order', () => {
    expect(runeOps(E, [{ effect: 2, group: 0 }])).toEqual([
      { k: 'sprite', atlas: 'bcspeed', frame: 'gfk14_f1', x: 96, y: 13 }, { k: 'sprite', atlas: 'bcspeed', frame: 'gfk03_f0', x: 300 & 0xff, y: 2 }]);
  });
  it('null controls: no effects file, another group, a group past the last: nothing or other sprites', () => {
    expect(runeOps(null, [{ effect: 2, group: 0 }])).toEqual([]);
    expect(runeOps(E, [{ effect: 2, group: 1 }])[0]).toMatchObject({ frame: 'gfk01_f2' });
    expect(runeOps(E, [{ effect: 2, group: 5 }])).toEqual([]);
  });
  const effPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../public/assets/blackcrypt/amiga/data/bcspeed-effects.json');
  const bcdfa = resolve(dirname(fileURLToPath(import.meta.url)), '../../../data/blackcrypt/amiga/bcdfa');
  const s1 = resolve(dirname(fileURLToPath(import.meta.url)), '../../../build/cache/blackcrypt/bcdft_decompressed.bin');
  it.skipIf(!existsSync(effPath) || !existsSync(bcdfa) || !existsSync(s1))('the exported groups are the runs PlayEffect walks (effects 1-4, every group)', () => {
    const J = JSON.parse(readFileSync(effPath, 'utf8')) as EffectsJson;
    const bank = new Uint8Array(readFileSync(bcdfa)).subarray(0x15f8d, 0x15f8d + 20195), S = readFileSync(s1);
    for (let k = 1; k <= 4; k++) {
      const e = J.effects.find(x => x.index === k)!;
      e.groups.forEach((g, gi) => expect(g.map(p => [p.x, p.y, p.gfkRecord, p.gfkFrame]), `${k}/${gi}`).toEqual(effectGroup(bank, S.readUInt32BE(0x2598a + 4 * k), gi)));
    }
  });
});
