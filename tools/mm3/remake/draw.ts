/** The draw list painted into a 320x200 colour-index picture, item by item as the blitter `R+0x2398` walks it (`../paint.ts`). */
import { paintCell, prepare, type Cell } from '../paint.ts';
import type { Draw } from '../view.ts';
import { missileOf, SHEET } from '../view.ts';
import { sheetMark, type Mm3View } from './engine.ts';
import { BORDER, FRAME, faceFile } from '../frame.ts';
import type { FontJson } from './font.ts';

/** `sheets.json`: the palette, the picture files' own bytes and the program's size-reduction tables */
export interface SheetsJson {
  palette: [number, number, number][]; files: Record<string, string>; tables: string;
}
/** what the play screen needs besides: the program's five portrait names, the backdrop as colour indices, the two disk fonts */
export interface ScreenJson extends SheetsJson { faces: string[]; back: string; fonts: Record<'8' | '9', FontJson> }
export const CLEAR = 255;

const files = new WeakMap<SheetsJson, Map<string, Uint8Array>>();
const bytesOf = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));
function file(sheets: SheetsJson, name: string): Uint8Array | null {
  let cache = files.get(sheets);
  if (!cache) files.set(sheets, cache = new Map());
  let f = cache.get(name);
  const raw = sheets.files[name];
  if (!f && raw) cache.set(name, f = bytesOf(raw));
  return f ?? null;
}

/** which extracted file stands behind a sheet of the list */
export function sheetName(mark: number, v: Pick<Mm3View, 'series' | 'night' | 'pictures' | 'ground'>): string | null {
  const object = [0, 1, 2, 3, 4].find(i => sheetMark(0xc4a + 4 * i) === mark);
  if (object !== undefined) return v.pictures[object] || null;
  const monster = [0, 1, 2].find(i => sheetMark(0xc5e + 4 * i) === mark);
  if (monster !== undefined) return v.pictures[5 + monster] || null;
  if (mark === sheetMark(0xcaa)) return 'charpow.icn';
  if (missileOf(mark) >= 0) return `pow${missileOf(mark)}.icn`;
  if (mark === sheetMark(SHEET.sky)) return v.night ? 'night.vga' : 'day.vga';
  // outdoors the list names the ground pictures of the map's record (seven slots) and the water
  if (v.ground) {
    const i = mark === sheetMark(SHEET.water) ? 7 : [0, 1, 2, 3, 4, 5, 6].find(k => sheetMark(SHEET.wall1 + 4 * k) === mark) ?? -1;
    return v.ground[i] || null;
  }
  const n = [SHEET.wall1, SHEET.wall2, SHEET.wall3, SHEET.wall4].findIndex(s => sheetMark(s) === mark);
  return n < 0 ? null : `${v.series}wl${n + 1}.vga`;
}

/** paint the list; returns the items that named no picture */
export function paintView(screen: Uint8Array, sheets: SheetsJson, v: Pick<Mm3View, 'series' | 'night' | 'draws' | 'pictures' | 'ground'>): Draw[] {
  return paintList(screen, sheets, v.draws, d => sheetName(d.sheet, v));
}

/** which file stands behind a sheet of the control panel's and the party strip's lists */
export function frameSheet(mark: number, roster: readonly number[], faces: readonly string[]): string | null {
  for (let i = 0; i < 8; i++) if (mark === sheetMark(FRAME.portrait + 4 * i)) return faceFile(roster[i] ?? 0, faces);
  const names: [number, string][] = [[FRAME.dead, 'dse.fac'], [FRAME.protect, 'protect.icn'], [FRAME.restore, 'restore.icn'], [FRAME.bars, 'hpbars.icn'],
    [FRAME.global, 'global.icn'], [BORDER.gargoyle, 'gargoyle.brd'], [BORDER.grabber, 'grabber.brd'], [BORDER.bat, 'bat.brd'], [BORDER.gems, 'fecp.brd'], [FRAME.buttons, 'main.icn'], [FRAME.fight, 'combat.icn']];
  return names.find(([slot]) => mark === sheetMark(slot))?.[1] ?? null;
}

export function paintList(screen: Uint8Array, sheets: SheetsJson, list: readonly Draw[], nameOf: (d: Draw) => string | null): Draw[] {
  const missed: Draw[] = [], data = bytesOf(sheets.tables);
  // an item with flag bit 7 after a second run of the same file draws the cell prepared before it
  let last: Cell | null = null;
  for (const d of list) {
    const name = nameOf(d), bytes = name ? file(sheets, name) : null;
    if (!bytes) { missed.push(d); continue; }
    const cell: Cell | null = d.again && d.flags & 0x80 ? last : prepare(bytes, d.frame, d.flags, data);
    if (!cell) continue;
    last = cell;
    paintCell(screen, cell, d.x, d.y, d.flags);
  }
  return missed;
}
