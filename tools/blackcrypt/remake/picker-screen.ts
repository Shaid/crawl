/**
 * The character picker (`+0x10852`) and the overview map pick (`+0x3B94`) as draw operations (pure: no DOM), over the adventure screen. Positions and art come from the
 * user's files at load: `data/adventure-ui.json` `picker` (scripts/extract_adventure_ui.py, read at the instructions), the mode-4 region list A4-0x7200 (the user's S_2), the
 * prompt's S_1 offsets (`rules-tables.json` `picker`, rules-tables.ts extractPickerText) resolved in `messages.json`. No text or art of the game is in this file.
 *
 * The picker's screen (game-rules 21.8, **code**): the side panel `+0x2364C` (clear to colour 0x36, two fill records, the plate (descriptor +0x20A2E at (219, 105)), the
 * descriptor +0x2369E at its own place, the blank-stone strip and the stone rows 78.. from row 11 (`+0x236BA(11)`)), the dark box (an S_2 fill record, A4-0x7C3C); per position
 * k (the list's records 0..3): a fill (x - 1, y - 1, 33, 26) in colour 0x16, the face of word A4+0x1A0C+2k (a character or 7 = the dead face), or for an item word (bit 15)
 * a colour-0 fill and the icon at (x + 3, y); a state byte without bit 1 gets the stipple at (x, y) and (x + 6, y); the prompt's three strings centred on x = 265 - 2 len
 * from y = 16 (13 / 9 when the first string is empty), 7 apart, two shadows in 0x15 at (x + 1, y - 1) / (x + 2, y - 1), the ink 0x18 at (x, y).
 * **hyp**: the faces 0..3 are drawn with the party's chosen portraits (as the panel does; the game's face records are runtime copies), the wipe `+0x2376C` is not drawn.
 *
 * The overview (**code** for the geometry, `rules-picker.ts` mapTiles, harness): one hires column = 4 low-res pixels, one interlaced row of 8 lines = 4 rows; the 8x8 auto-map
 * tiles are scaled to 4 x 4 here (**hyp**: the remake's 320 x 200 picture; the original runs its own hires interlaced screen at the same size, so only detail is lost), on
 * black (COLOR0 of the overview's copper list +0x1E886, the palette the tiles are cut in; the screen's other set-up calls are not traced). A left press answers with the square
 * under it (`mapPickAt`). The same screen opens for itself on F5 with Wizard Sight (+0xDC22) and on the Wizard Sight status icon (+0xE120): `BcSim` `automap`.
 */
import type { BcView } from './engine';
import { tile, type DrawOp, type PanelLayout, type AdvUiData } from './panel';
import type { MessageText } from './messages';
import { textFrom } from './scroll-menu';
import type { RegionRect } from '../rules-input';

export interface PickerData {
  clear: Fill; fills: Fill[]; plate: { frame: string; x: number; y: number }; own: string;
  stone: { row: number; stripRows: number; stoneFrom: number; stoneRows: number }; box: Fill;
  slot: { w: number; h: number; colour: number; iconDx: number; ghostDx: number };
  prompt: { y: number[]; step: number; shadow: number; ink: number };
}
interface Fill { x: number; y: number; w: number; h: number; colour: number }
/** `rules-tables.json` `picker`: S_1 offsets of the prompt and the verbs */
export interface PickerText { prompt: number; verbAt: number; routine: Record<string, number>; spell: Record<string, number>; line: Record<string, number>; effect: Record<string, number> }
export type AdvUiWithPicker = AdvUiData & { picker?: PickerData };

const GHOST = 'd23EB2';
const textAt = (t: MessageText, off: number) => textFrom(t, off);   // a verb may start inside a longer string
/** the prompt's three strings: the buffer's two fixed lines and the verb the routine copied to +0x20 */
export function promptLines(v: NonNullable<BcView['picker']>, pt: PickerText, t: MessageText): string[] {
  const l1 = textAt(t, pt.prompt), l2 = textAt(t, pt.prompt + l1.length + 1);
  const verbOff = (v.spell !== undefined ? pt.spell[v.spell] : undefined) ?? (v.line !== undefined ? pt.line[v.line] : undefined) ?? (v.effect !== undefined ? pt.effect[v.effect] : undefined) ?? pt.routine[v.routine];
  return [l1, l2, verbOff !== undefined ? textAt(t, verbOff) : ''];
}

export function pickerOps(v: BcView, L: PanelLayout, mode4: readonly RegionRect[], t: MessageText | null, pt: PickerText | null): DrawOp[] {
  const ui = L.ui as AdvUiWithPicker, d = ui.picker, p = v.picker;
  if (!d || !p || p.kind !== 'char') return [];
  const ops: DrawOp[] = [], fill = (f: Fill) => ops.push({ k: 'fill', x: f.x, y: f.y, w: f.w, h: f.h, colour: f.colour });
  fill(d.clear); d.fills.forEach(fill);
  ops.push({ k: 'sprite', atlas: 'ui', frame: d.plate.frame, x: d.plate.x, y: d.plate.y });
  const own = ui.frames[d.own]; if (own) ops.push({ k: 'sprite', atlas: 'ui', frame: d.own, x: own.x, y: own.y });
  ops.push({ k: 'sprite', atlas: 'ui', frame: 'stone_strip', x: 208, y: d.stone.row });
  ops.push({ k: 'sprite', atlas: 'ui', frame: ui.stonePanel.frame, x: ui.stonePanel.x, y: d.stone.row + d.stone.stripRows, src: { x: 0, y: d.stone.stoneFrom, w: 112, h: d.stone.stoneRows } });
  fill(d.box);
  for (let k = 0; k < 4; k++) {
    const r = mode4[k]; if (!r) continue;
    const word = p.faces[k];
    fill({ x: r.x - 1, y: r.y - 1, w: d.slot.w, h: d.slot.h, colour: d.slot.colour });
    if (word < 0x8000) {
      const c = v.party[word];
      if (word < 4 && c) ops.push({ k: 'sprite', atlas: 'portraits', frame: tile(c.portrait), x: r.x, y: r.y });
      else if (ui.faces[word]) ops.push({ k: 'sprite', atlas: 'ui', frame: ui.faces[word], x: r.x, y: r.y });
    } else if (word & 0x7fff) {
      fill({ x: r.x - 1, y: r.y - 1, w: d.slot.w, h: d.slot.h, colour: 0 });
      ops.push({ k: 'sprite', atlas: 'items', frame: `item${String(ui.iconLut[word & 0xff] ?? 0).padStart(3, '0')}`, x: r.x + d.slot.iconDx, y: r.y });
    }
    if (!(p.states[k] & 2)) ops.push({ k: 'sprite', atlas: 'ui', frame: GHOST, x: r.x, y: r.y }, { k: 'sprite', atlas: 'ui', frame: GHOST, x: r.x + d.slot.ghostDx, y: r.y });
  }
  if (t && pt) {
    const lines = promptLines(p, pt, t);
    let y = lines[0] ? d.prompt.y[0] : lines[1] ? d.prompt.y[1] : d.prompt.y[2];   // +0x109CA: the first string's first byte, else the byte after it (the second string's first)
    for (const s of lines) {
      const x = 0xd8 + 0x31 - 2 * s.length;
      ops.push({ k: 'text', text: s, x: x + 1, y: y - 1, colour: d.prompt.shadow }, { k: 'text', text: s, x: x + 2, y: y - 1, colour: d.prompt.shadow }, { k: 'text', text: s, x, y, colour: d.prompt.ink });
      y += d.prompt.step;
    }
  }
  return ops;
}

/** the overview: black, the area's tiles (4 x 4 low-res per square), the party's arrow */
export function mapOps(v: BcView): DrawOp[] {
  const p = v.picker; if (!p || p.kind !== 'map' || !p.tiles) return [];
  const ops: DrawOp[] = [{ k: 'fill', x: 0, y: 0, w: 320, h: 200, colour: [0, 0, 0] }];
  for (const tl of p.tiles) ops.push({ k: 'sprite', atlas: 'automap', frame: `tile${String(tl.tile).padStart(2, '0')}`, x: tl.col * 4, y: tl.row * 4, dw: 4, dh: 4 });
  return ops;
}

export const PICKER_COVERAGE = [
  { area: 'character picker: loop, regions (S_2 A4-0x7200), set-up, cancel, the routines that open it', grade: 'harness', note: 'rules-picker.ts, vectors_picker.json.gz (setup / loop / cancel)' },
  { area: 'character picker screen: side panel, box, per-position fills / faces / icons / stipple, prompt placement and colours', grade: 'code', note: 'extract_adventure_ui.py picker block; faces with the chosen portraits hyp' },
  { area: 'map pick: frame, tiles, the click\'s square', grade: 'harness', note: 'rules-picker.ts mapFrame / mapTiles / mapPickAt (vectors_picker map); the screen itself (hires, other set-up) hyp' },
  { area: 'auto-map reveal (cell bits 20-27): RevealAroundParty / RevealWalls and their call points (step, relocations, door click, Wizard Sight item)', grade: 'harness', note: 'rules-automap.ts, vectors_automap.json.gz; game-rules 22' },
  { area: 'overview screen on F5 / the Wizard Sight status icon', grade: 'code', note: 'BcSim automap; the tiles drawn 4 x 4 (hyp)' },
] as const;
