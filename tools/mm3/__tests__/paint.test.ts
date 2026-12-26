/**
 * The painter against the program's, by pixels, on made-up sheets (rules_oracle/paint.py). The scaled modes read the
 * program's tables, so the test needs the user's executable.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { paintCell, prepare } from '../paint';
import { paintView, type SheetsJson } from '../remake/draw';
import { dataHunkOf } from '../remake/data-hunk';
import { sheetMark } from '../remake/engine';
import { g, type Mem } from '../rules-mem';
import { drawList, LIST, missileMark, SHEET } from '../view';
import { EXE } from './retail';
import { load } from './vectors';

interface V { mode: string; sheet: string; x: number; y: number; flags: number; fill: number; sha: string }

describe.skipIf(!existsSync(EXE))('mm3 sprite painter', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const vectors = load('paint') as V[];
  const bad = (change: (v: V) => V = v => v) => {
    const out: Record<string, number> = {};
    for (const v of vectors) {
      const w = change(v);
      const screen = new Uint8Array(64000).fill(v.fill);
      const cell = prepare(new Uint8Array(Buffer.from(w.sheet, 'base64')), 0, w.flags, data);
      if (cell) paintCell(screen, cell, w.x, w.y, w.flags);
      if (createHash('sha1').update(screen).digest('hex').slice(0, 16) !== v.sha) out[v.mode] = (out[v.mode] ?? 0) + 1;
    }
    return out;
  };
  it('paints the same pixels in every mode', () => {
    expect(vectors.length).toBeGreaterThan(500);
    expect(new Set(vectors.map(v => v.mode)).size).toBe(6);
    expect(bad()).toEqual({});
  });
  it('tells wrong flags apart', () => {
    const total = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
    expect(total(bad(v => ({ ...v, flags: v.flags ^ 1 })))).toBeGreaterThan(200);
    expect(total(bad(v => ({ ...v, flags: v.flags & 0xff00 })))).toBeGreaterThan(50);
  });
});

/** made-up draw lists through the program's `R+0x2398` (`rules_oracle/paint.py lists`) */
describe('mm3 draw list painting', () => {
  interface L { list: string; sheets: string[]; sha: string }
  const lists = load('paintlists') as L[];
  const bad = (forget = false) => lists.filter(v => {
    const bytes = Buffer.from(v.list, 'base64');
    const byte = (a: number) => bytes[a - g(LIST)] ?? 0;
    const mem = { r8: byte, r16: (a: number) => (byte(a) << 8) | byte(a + 1), r32: (a: number) => ((byte(a) << 24) | (byte(a + 1) << 16) | (byte(a + 2) << 8) | byte(a + 3)) >>> 0 } as Mem;
    let draws = drawList(mem);
    // what a list without its empty headers would say: the same sheet as the item before
    if (forget) draws = draws.map((d, i) => ({ ...d, again: d.sheet === draws[i - 1]?.sheet }));
    const screen = new Uint8Array(64000);
    paintView(screen, { palette: [], tables: '', files: { a: v.sheets[0]!, b: v.sheets[1]! } }, { series: '', night: false, ground: null, draws, pictures: ['a', 'b'] });
    return createHash('sha1').update(screen).digest('hex').slice(0, 16) !== v.sha;
  }).length;
  it('redraws the last cell only where the program does, empty headers counted', () => {
    expect(lists.length).toBe(60);
    expect(bad()).toBe(0);
    expect(bad(true)).toBeGreaterThan(10);
  });
});

/** the user's views, composed and painted by the program (`rules_oracle/paint.py views`): hashes only, never committed */
const VIEWS = 'tools/mm3/rules_oracle/generated/paintviews.json';
const OUT_VIEWS = 'tools/mm3/rules_oracle/generated/outpaintviews.json';
const SHEETS = 'public/assets/mm3/amiga/engine/sheets.json';
interface Retail { missile?: [number, number] | null; pictures: string[]; objects: number[]; withObjects: number; series: string; night: number; withMonsters: number; engaged: number; monsters: number[]; splats: number; marks: Record<string, number>; ground: string[] | null; skyAt: number; list: string; sha: string }

/** one recorded view painted by the port */
function paint(sheets: SheetsJson, v: Retail, ground?: string[]) {
  const list = Buffer.from(v.list, 'base64');
  const byte = (a: number) => list[a - g(LIST)] ?? 0;
  const mem = { r8: byte, r16: (a: number) => (byte(a) << 8) | byte(a + 1), r32: (a: number) => ((byte(a) << 24) | (byte(a + 1) << 16) | (byte(a + 2) << 8) | byte(a + 3)) >>> 0 } as Mem;
  // the program's file addresses, named as the engine's marks
  const marks = new Map<number, number>([...(v.objects ?? []).map((at, i): [number, number] => [at, sheetMark(0xc4a + 4 * i)]), ...Object.entries(v.marks).map(([d, at]): [number, number] => [at, sheetMark(Number(d))]), [v.skyAt, sheetMark(SHEET.sky)], ...v.monsters.map((at, i): [number, number] => [at, sheetMark(0xc5e + 4 * i)]), [v.splats, sheetMark(0xcaa)], ...(v.missile ? [[v.missile[0], missileMark(v.missile[1])] as [number, number]] : [])]);
  const draws = drawList(mem).map(d => ({ ...d, sheet: marks.get(d.sheet) ?? 0 }));
  const screen = new Uint8Array(64000).fill(255);
  // a picture the program's disk does not hold under the table's name is left out by both
  const missed = paintView(screen, sheets, { series: v.series, night: v.night !== 0, draws, pictures: v.pictures, ground: ground ?? null }).filter(d => d.sheet);
  const blank = screen.every(c => c === 255);
  for (let i = 0; i < screen.length; i++) if (screen[i] === 255) screen[i] = 0;
  return { missed, blank, mirrored: draws.filter(d => d.flags & 1).length, sha: createHash('sha1').update(screen).digest('hex').slice(0, 16) };
}

describe.skipIf(!existsSync(VIEWS) || !existsSync(SHEETS))("mm3 painter on the user's views", () => {
  it('paints what the program paints', () => {
    const views = JSON.parse(readFileSync(VIEWS, 'utf8')) as Retail[];
    const sheets = JSON.parse(readFileSync(SHEETS, 'utf8')) as SheetsJson;
    let bad = 0, blank = 0, mirrored = 0;
    for (const v of views) {
      const r = paint(sheets, v, v.ground ?? undefined);
      mirrored += r.mirrored;
      expect(r.missed).toEqual([]);
      if (r.blank) blank++;
      if (r.sha !== v.sha) bad++;
    }
    expect(views.length).toBeGreaterThan(300);
    expect(mirrored).toBeGreaterThan(100);
    expect(views.filter(v => v.withObjects > 0).length).toBeGreaterThan(200);
    expect(views.filter(v => v.withMonsters > 0).length).toBeGreaterThan(400);
    expect(views.filter(v => v.engaged > 0).length).toBeGreaterThan(100);
    expect({ bad, blank }).toEqual({ bad: 0, blank: 0 });
  });
});

describe.skipIf(!existsSync(OUT_VIEWS) || !existsSync(SHEETS))("mm3 painter on the user's outdoor views", () => {
  it('paints what the program paints', () => {
    const views = JSON.parse(readFileSync(OUT_VIEWS, 'utf8')) as Retail[];
    const sheets = JSON.parse(readFileSync(SHEETS, 'utf8')) as SheetsJson;
    const bad = (names: (g: string[]) => string[]) => views.filter(v => paint(sheets, v, names(v.ground!)).sha !== v.sha).length;
    expect(views.length).toBeGreaterThan(300);
    expect(views.filter(v => v.withObjects > 0).length).toBeGreaterThan(50);
    expect(views.filter(v => v.withMonsters > 0).length).toBeGreaterThan(50);
    expect(bad(g => g)).toBe(0);
    // null control: the ground pictures in the wrong slots
    expect(bad(g => [...g.slice(1, 7), g[0]!, g[7]!])).toBeGreaterThan(views.length / 2);
  });
});

/** the same views with missiles in flight (`paint.py missileviews` / `missileoutviews`): hashes only, never committed */
for (const [name, file] of [['indoor', 'tools/mm3/rules_oracle/generated/missilepaintviews.json'], ['outdoor', 'tools/mm3/rules_oracle/generated/missileoutpaintviews.json']] as const) {
  describe.skipIf(!existsSync(file) || !existsSync(SHEETS))(`mm3 painter on ${name} views with missiles`, () => {
    it('paints what the program paints', () => {
      const views = JSON.parse(readFileSync(file, 'utf8')) as Retail[];
      const sheets = JSON.parse(readFileSync(SHEETS, 'utf8')) as SheetsJson;
      const drawn = views.filter(v => [...Buffer.from(v.list, 'base64')].length > 0 && v.missile);
      const results = drawn.map(v => ({ r: paint(sheets, v, v.ground ?? undefined), v }));
      expect(results.filter(x => x.r.sha !== x.v.sha).length).toBe(0);
      // null control: the missiles left out
      const bare = results.filter(x => paint(sheets, { ...x.v, missile: null }, x.v.ground ?? undefined).sha !== x.v.sha).length;
      expect(views.length).toBeGreaterThan(200);
      expect(bare).toBeGreaterThan(views.length / 2);
    });
  });
}
