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
import { drawList, LIST, SHEET } from '../view';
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

/** the user's views, composed and painted by the program (`rules_oracle/paint.py views`): hashes only, never committed */
const VIEWS = 'tools/mm3/rules_oracle/generated/paintviews.json';
const SHEETS = 'public/assets/mm3/amiga/engine/sheets.json';
interface Retail { pictures: string[]; objects: number[]; withObjects: number; series: string; night: number; marks: Record<string, number>; skyAt: number; list: string; sha: string }

describe.skipIf(!existsSync(VIEWS) || !existsSync(SHEETS))("mm3 painter on the user's views", () => {
  it('paints what the program paints', () => {
    const views = JSON.parse(readFileSync(VIEWS, 'utf8')) as Retail[];
    const sheets = JSON.parse(readFileSync(SHEETS, 'utf8')) as SheetsJson;
    let bad = 0, blank = 0, mirrored = 0;
    for (const v of views) {
      const list = Buffer.from(v.list, 'base64');
      const byte = (a: number) => list[a - g(LIST)] ?? 0;
      const mem = { r8: byte, r16: (a: number) => (byte(a) << 8) | byte(a + 1), r32: (a: number) => ((byte(a) << 24) | (byte(a + 1) << 16) | (byte(a + 2) << 8) | byte(a + 3)) >>> 0 } as Mem;
      // the program's file addresses, named as the engine's marks
      const marks = new Map<number, number>([...(v.objects ?? []).map((at, i): [number, number] => [at, sheetMark(0xc4a + 4 * i)]), ...Object.entries(v.marks).map(([d, at]): [number, number] => [at, sheetMark(Number(d))]), [v.skyAt, sheetMark(SHEET.sky)]]);
      const draws = drawList(mem).map(d => ({ ...d, sheet: marks.get(d.sheet) ?? 0 }));
      mirrored += draws.filter(d => d.flags & 1).length;
      const screen = new Uint8Array(64000).fill(255);
      expect(paintView(screen, sheets, { series: v.series, night: v.night !== 0, draws, pictures: v.pictures })).toEqual([]);
      if (screen.every(c => c === 255)) blank++;
      for (let i = 0; i < screen.length; i++) if (screen[i] === 255) screen[i] = 0;
      if (createHash('sha1').update(screen).digest('hex').slice(0, 16) !== v.sha) bad++;
    }
    expect(views.length).toBeGreaterThan(300);
    expect(mirrored).toBeGreaterThan(100);
    expect(views.filter(v => v.withObjects > 0).length).toBeGreaterThan(200);
    expect({ bad, blank }).toEqual({ bad: 0, blank: 0 });
  });
});
