/** The DOS pictures standing in for the Amiga's: made-up bitmaps, and the user's extracted assets when present. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { amigaForm, amigaFrames, cellBitmap, columns, type Bitmap } from '../dos/bitmaps';
import { prepare } from '../paint';
import { blit, VgaPainter, type VgaArt } from '../dos/compose';
import { aligned, likeness } from '../dos/match';
import { frameCount } from '../dos/paint';
import { fileSetFromMap } from '../../remake/engine';
import { frameSheet, sheetName } from '../remake/draw';
import { makeMm3Engine, type Mm3State, type WorldJson } from '../remake/engine';
import { EXE } from './retail';

const block = (x: number, y: number, w: number, h: number, v = 1): Bitmap => ({ x, y, w, h, pix: new Int16Array(w * h).fill(v) });
const pal = [[0, 0, 0], [255, 255, 255]];

describe('MM3 VGA art, made-up bitmaps', () => {
  it('keeps the draw point for a plain picture and centres a moved one on the bottom line', () => {
    const amiga = block(50, 2, 10, 20), dos = block(44, 0, 16, 21);
    expect(aligned(amiga, dos, false)).toBe(dos);
    const at = aligned(amiga, dos, true);
    expect([at.x + at.w / 2, at.y + at.h]).toEqual([55, 22]);
  });
  it('rates the same picture 1 and a shifted one lower', () => {
    const a = block(0, 0, 4, 4);
    expect(likeness(a, a, { amiga: pal, dos: pal }).score).toBe(1);
    expect(likeness(a, block(2, 0, 4, 4), { amiga: pal, dos: pal }).overlap).toBeCloseTo(1 / 3);
  });
  it('cuts columns and clips a blit to the view window', () => {
    expect(columns(block(0, 0, 10, 2), 3, 5)).toMatchObject({ x: 3, w: 3, h: 2 });
    const rgba = new Uint8Array(64000 * 4);
    blit(rgba, block(0, 0, 320, 1), pal, 0, 0, true);
    const drawn = Array.from({ length: 320 }, (_, x) => rgba[4 * x + 3]).flatMap((v, x) => (v ? [x] : []));
    expect([drawn[0], drawn[drawn.length - 1], drawn.length]).toEqual([8, 223, 216]);
  });
});

describe('how an Amiga cell is stored', () => {
  /** a sheet of one 16 by `h` cell with the given body */
  const sheet = (h: number, body: number[]) => {
    const words = [1, 0, 10, 0, 0, 0, 0, h, 16, ...body], b = new Uint8Array(words.length * 2);
    words.forEach((w, i) => { b[2 * i] = w >> 8; b[2 * i + 1] = w; });
    return b;
  };
  it('tells a run-length cell from a raw one of the same size', () => {
    // 16 by 4, mask and five planes: 24 words either way
    const raw = Array.from({ length: 24 }, (_, i) => i + 1);
    expect(amigaForm(sheet(4, raw), 0)).toBe(0x8000);
    // 21 words copied and 3 skipped, with the count, the skip and the end mark as long as the raw cell
    const packed = [21, ...Array.from({ length: 21 }, (_, i) => i + 1), 0xffff - 3, 0xffff];
    expect(packed.length).toBe(24);
    expect(amigaForm(sheet(4, packed), 0)).toBe(0);
    // run lengths that make too few words are no picture of this size
    expect(amigaForm(sheet(4, [21, ...packed.slice(1, 22), 0xffff - 2, 0xffff]), 0)).toBe(0x8000);
  });
});

const A = 'public/assets/mm3/amiga/engine/sheets.json', D = 'public/assets/mm3/dosvga/engine/sheets.json', M = 'public/assets/mm3/dosvga/engine/map.json';

describe.skipIf(![A, D, M].every(p => existsSync(p)))('MM3 VGA art, the user\'s assets', () => {
  const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
  const bytes = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));
  const files = (o: Record<string, string>) => new Map(Object.entries(o).map(([k, v]) => [k, bytes(v)]));
  const art = (): VgaArt => {
    const a = json(A) as { palette: number[][]; tables: string; files: Record<string, string> }, d = json(D) as { palette: number[][]; patterns: number[]; files: Record<string, string> };
    return { amiga: { palette: a.palette, tables: bytes(a.tables), files: files(a.files) }, dos: { palette: d.palette, patterns: d.patterns, files: files(d.files) }, map: json(M) };
  };

  it('names a DOS frame that exists for every Amiga frame, and few files have none', () => {
    const { map, dos } = art();
    for (const [name, stands] of Object.entries(map)) for (const s of stands ?? []) expect(s.f).toBeLessThan(frameCount(dos.files.get(s.p ? `${name}#${s.p}` : name)!));
    expect(Object.values(map).filter(v => v === null).length).toBeLessThan(3);
  });

  it('takes the frames of a picture the DOS version holds in several files from more than one of them', () => {
    const { map, dos } = art();
    for (const name of ['train.out', 'guild.out']) {
      if (!dos.files.has(`${name}#1`)) continue;
      expect(new Set(map[name]!.map(s => s.p ?? 0)).size).toBeGreaterThan(1);
    }
  });

  it('paints a face in DOS colours, and in Amiga colours when the DOS file is taken away', () => {
    const full = art(), list = [{ sheet: 1, x: 10, y: 10, flags: 0, frame: 0 }], name = () => 'global.icn';
    const paint = (a: VgaArt) => {
      const rgba = new Uint8Array(64000 * 4), painter = new VgaPainter(a);
      expect(painter.paintList(rgba, list, name)).toEqual([]);
      return { rgba, fallbacks: [...painter.fallbacks] };
    };
    const vga = paint(full), amiga = paint({ ...full, dos: { ...full.dos, files: new Map() } });
    expect(vga.fallbacks).toEqual([]);
    expect(amiga.fallbacks).toEqual(['global.icn']);
    expect(Buffer.from(vga.rgba).equals(Buffer.from(amiga.rgba))).toBe(false);
  });

  it('leaves the ornament of the frame whole: the pass that draws the frame covers what the DOS scenery paints there', async () => {
    const world = 'public/assets/mm3/amiga/engine/world.json';
    if (!existsSync(EXE) || !existsSync(world)) return;
    const engine = makeMm3Engine(json(world) as WorldJson);
    const loaded = await engine.load(fileSetFromMap(new Map([['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]])), 'amiga');
    const state = engine.newGame(loaded, 1) as Mm3State;
    const all = art(), painter = new VgaPainter(all), faces = (json(A) as { faces: string[] }).faces;
    const sheet = all.amiga.files.get('global.icn')!;
    // the two strips of the frame over and under the view
    const strips = [[1, 8, 8], [24, 8, 119]].map(([f, x, y]) => { const b = cellBitmap(prepare(sheet, f!, amigaForm(sheet, f!)!, all.amiga.tables)!); return { b, x: x! + b.x, y: y! + b.y }; });
    const back = new Uint8Array(64000 * 4);
    all.dos.files.get('back.raw')!.forEach((v, i) => back.set([...all.dos.palette[v]!, 255], 4 * i));
    const lost = (rgba: Uint8Array) => {
      let n = 0;
      for (const { b, x, y } of strips) b.pix.forEach((v, i) => { const at = 4 * ((y + Math.floor(i / b.w)) * 320 + x + (i % b.w)); if (v >= 0 && [0, 1, 2].some(c => rgba[at + c] !== back[at + c])) n++; });
      return n;
    };
    const v = engine.view(state), rgba = back.slice();
    painter.paintList(rgba, v.draws, d => sheetName(d.sheet, v));
    // null control: without the pass the scenery stands over it
    expect(lost(rgba)).toBeGreaterThan(1000);
    painter.paintList(rgba, v.frame.border[0]!, d => frameSheet(d.sheet, v.frame.roster, faces));
    // what is left is the compass's own place
    expect(lost(rgba)).toBeLessThan(40);
  });

  it('reads no cell as raw that is run lengths of the right size', () => {
    let cells = 0, packed = 0;
    for (const [name, sheet] of art().amiga.files) {
      if (!/\.(vga|mon|fac|icn|pic|out|til|brd|sky)$/.test(name)) continue;
      for (let i = 0; i < amigaFrames(sheet); i++) { cells++; const f = amigaForm(sheet, i); expect(f, `${name} ${i}`).not.toBeNull(); if (f === 0) packed++; }
    }
    expect(cells).toBeGreaterThan(2000);
    expect(packed).toBeGreaterThan(100);
  });
});
