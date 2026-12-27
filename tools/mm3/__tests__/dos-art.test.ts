/** The DOS pictures standing in for the Amiga's: made-up bitmaps, and the user's extracted assets when present. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { columns, type Bitmap } from '../dos/bitmaps';
import { blit, VgaPainter, type VgaArt } from '../dos/compose';
import { aligned, likeness } from '../dos/match';
import { frameCount } from '../dos/paint';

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
});
