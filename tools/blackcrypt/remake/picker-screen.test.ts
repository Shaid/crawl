/**
 * The picker screen's draw ops (picker-screen.ts). Synthetic layout and strings: no data of the game here; the shipped layout block is checked when the user's assets exist.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickerOps, promptLines, mapOps, type PickerData, type PickerText } from './picker-screen';
import type { BcView } from './engine';
import type { PanelLayout } from './panel';

const here = dirname(fileURLToPath(import.meta.url));
const ADV = resolve(here, '../../../public/assets/blackcrypt/amiga/data/adventure-ui.json');
const shipped = existsSync(ADV) ? (JSON.parse(readFileSync(ADV, 'utf8')).picker as PickerData | undefined) : undefined;

const D: PickerData = {
  clear: { x: 208, y: 0, w: 112, h: 142, colour: 54 }, fills: [{ x: 1, y: 2, w: 3, h: 4, colour: 5 }], plate: { frame: 'P', x: 219, y: 105 }, own: 'O',
  stone: { row: 11, stripRows: 23, stoneFrom: 78, stoneRows: 63 }, box: { x: 229, y: 37, w: 69, h: 55, colour: 0 },
  slot: { w: 33, h: 26, colour: 22, iconDx: 3, ghostDx: 6 }, prompt: { y: [16, 13, 9], step: 7, shadow: 21, ink: 24 },
};
const L = { ui: { picker: D, frames: { O: { x: 257, y: 109 } }, stonePanel: { frame: 'S', x: 208 }, faces: ['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'DEAD'], iconLut: [] } } as unknown as PanelLayout;
const M4 = [[231, 39], [265, 39], [265, 66], [231, 66]].map(([x, y], id) => ({ x, y, w: 31, h: 24, id, mask: 32, a4: 0 }));
const PT: PickerText = { prompt: 100, verbAt: 0x20, routine: { [0x51de]: 300 }, spell: { 3: 200 }, line: {}, effect: {} };
const T = { strings: { 100: 'CLICK', 106: 'ON', 200: 'HEAL', 300: 'RESTORE' }, ink: [] };
const view = (p: Partial<NonNullable<BcView['picker']>>) => ({ party: [0, 1, 2, 3].map(k => ({ portrait: k })), picker: { kind: 'char', routine: 0x5070, states: [3, 3, 3, 0], faces: [0, 1, 2, 7], keyMode: 0, ...p } }) as unknown as BcView;

describe('picker screen', () => {
  it('the prompt: the two fixed lines, then the spell\'s verb, else the routine\'s own', () => {
    expect(promptLines(view({ spell: 3 }).picker!, PT, T)).toEqual(['CLICK', 'ON', 'HEAL']);
    expect(promptLines(view({ routine: 0x51de, spell: 7 }).picker!, PT, T)).toEqual(['CLICK', 'ON', 'RESTORE']);
  });
  it('per position: the slot fill, the face (a character\'s portrait, 7 = the dead face), the stipple on a state without bit 1; prompt centred, shadows then ink', () => {
    const ops = pickerOps(view({ spell: 3 }), L, M4, T, PT);
    expect(ops.filter(o => o.k === 'fill' && (o as { colour: unknown }).colour === 22).map(o => [(o as { x: number }).x, (o as { y: number }).y])).toEqual([[230, 38], [264, 38], [264, 65], [230, 65]]);
    expect(ops.some(o => o.k === 'sprite' && o.frame === 'DEAD' && o.x === 231 && o.y === 66)).toBe(true);
    expect(ops.filter(o => o.k === 'sprite' && o.frame === 'd23EB2').map(o => (o as { x: number }).x)).toEqual([231, 237]);
    const txt = ops.filter(o => o.k === 'text') as { text: string; x: number; y: number; colour: number }[];
    expect(txt.slice(0, 3).map(o => [o.x, o.y, o.colour])).toEqual([[256, 15, 21], [257, 15, 21], [255, 16, 24]]);
    expect(txt[8]).toMatchObject({ text: 'HEAL', x: 257, y: 30 });
  });
  it('the map overview: one 4 x 4 tile per square on black', () => {
    const v = { picker: { kind: 'map', tiles: [{ col: 10, row: 5, tile: 15 }] } } as unknown as BcView;
    expect(mapOps(v)[1]).toMatchObject({ atlas: 'automap', frame: 'tile15', x: 40, y: 20, dw: 4, dh: 4 });
  });
  (shipped ? it : it.skip)('the shipped layout block: the plate at (219, 105), slots 33 x 26 in colour 0x16, prompt rows 16 / 13 / 9 step 7', () => {
    expect(shipped!.plate).toMatchObject({ x: 219, y: 105 });
    expect(shipped!.slot).toMatchObject({ w: 33, h: 26, colour: 0x16, iconDx: 3, ghostDx: 6 });
    expect(shipped!.prompt).toEqual({ y: [16, 13, 9], step: 7, shadow: 0x15, ink: 0x18 });
  });
});
