import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { blitTiles, drawItemShape, drawShape, fadeTable } from '../blit';

const path = join(__dirname, '../rules_oracle/vectors/blit.json.gz');
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const hash = (p: Uint8Array) => createHash('sha1').update(p).digest('hex');

interface Shape { w: number; h: number; table: string | null; data: string; x: number; y: number; win: number[]; mirror: boolean; shade: string | null; sw: number; sh: number; n: number; r: string }
interface Item extends Shape { shade: string; shadow: string; value: number | null; flags: number }
interface Monster extends Omit<Shape, 'mirror' | 'shade'> { flags: number; frame: string | null; shade: string; count: number; rows: string; ghost: string; shadow: string }
interface Tiles { words: number[]; tiles: string; base: string; lut: string; r: string }
interface Fade { pal: string; colour: number; ratio: number; table: string }

describe.skipIf(!existsSync(path))('Lands of Lore painting against the program', () => {
  const v = JSON.parse(gunzipSync(readFileSync(path)).toString()) as { shapes: Shape[]; tiles: Tiles[]; fade: Fade[]; items: Item[]; monsters: Monster[] };
  const shape = (s: Shape, dx = 0) => {
    const screen = new Uint8Array(64000);
    const [x, y, w, h] = s.win as [number, number, number, number];
    drawShape(screen, { width: s.w, height: s.h, table: s.table ? hex(s.table) : null, data: hex(s.data) }, s.x + dx, s.y,
      { x: x & 0xffff, y: y & 0xffff, w: w & 0xffff, h: h & 0xffff }, s.mirror, s.shade ? hex(s.shade) : null, s.sw, s.sh);
    return hash(screen);
  };
  const tiles = (t: Tiles, words: number[]) => {
    const raw = hex(t.tiles), base = hex(t.base), lut = hex(t.lut);
    const expanded = Array.from({ length: base.length }, (_, n) =>
      Uint8Array.from({ length: 64 }, (_, i) => lut[((raw[32 * n + (i >> 1)]! >> (i & 1 ? 0 : 4)) & 15) | base[n]!]!));
    const screen = new Uint8Array(64000).fill(7);
    blitTiles(screen, words, expanded);
    return hash(screen);
  };

  it('shape drawer', () => {
    expect(v.shapes.length).toBeGreaterThan(1000);
    expect(v.shapes.filter(s => shape(s) !== s.r).length).toBe(0);
    // null control: one column to the right changes what was painted
    const painted = v.shapes.filter(s => s.n);
    expect(painted.length).toBeGreaterThan(300);
    expect(painted.filter(s => shape(s, 1) === s.r).length).toBeLessThan(painted.length / 10);
  });
  it('items on the floor: centred, the darkening colour, the pick page', () => {
    const item = (s: Item, shadow: boolean, flip = !!(s.flags & 2)) => {
      const screen = new Uint8Array(64000).fill(9);
      const [x, y, w, h] = s.win as [number, number, number, number];
      drawItemShape(screen, { width: s.w, height: s.h, table: s.table ? hex(s.table) : null, data: hex(s.data) }, s.x, s.y,
        { x, y, w, h }, hex(s.shade), s.sw, s.sh, shadow ? hex(s.shadow) : null, s.value ?? undefined, !!(s.flags & 1), null, flip);
      return hash(screen);
    };
    expect(v.items.length).toBeGreaterThan(100);
    expect(v.items.filter(s => item(s, true) !== s.r).length).toBe(0);
    // null control: the upside-down ones drawn the right way up differ
    const turned = v.items.filter(s => s.n && s.flags & 2);
    console.log('upside down:', turned.length, 'right way up differs in', turned.filter(s => item(s, true, false) !== s.r).length);
    expect(turned.filter(s => item(s, true, false) === s.r).length).toBeLessThan(turned.length / 4);
    // null control: without the darkening some of the plain ones differ
    const plain = v.items.filter(s => s.n && s.value === null && s.table!.includes('ff'));
    expect(plain.filter(s => item(s, false) === s.r).length).toBeLessThan(plain.length / 2);
  });
  it('monsters: the flag words of their pass', () => {
    const draw = (s: Monster, twist: 'none' | 'ghost' | 'mirror' | 'frame') => {
      const screen = new Uint8Array(64000).fill(9);
      const [x, y, w, h] = s.win as [number, number, number, number];
      const rows = new Uint8Array(256 + 20 * 256);
      rows.set(hex(s.rows));
      for (let n = 0; n < 10; n++) rows.set(hex(s.ghost), 256 + 512 * n);
      const own = hex(s.frame && twist !== 'frame' ? s.frame : s.table!);
      const shape = { width: s.w, height: s.h, table: own, data: hex(s.data) };
      const ghost = { rows: s.flags & 0x1000 && twist !== 'ghost' ? rows : null, zero: !s.count };
      const shade = s.count ? hex(s.shade) : null, shadow = s.flags & 0x2000 ? hex(s.shadow) : null;
      const mirror = !!(s.flags & 1) !== (twist === 'mirror'), win = { x, y, w, h };
      if (s.flags & 0x20) drawItemShape(screen, shape, s.x, s.y, win, shade, s.sw, s.sh, shadow, undefined, mirror, ghost);
      else drawShape(screen, shape, s.x, s.y, win, mirror, shade, s.sw, s.sh, shadow, ghost);
      return hash(screen);
    };
    expect(v.monsters.length).toBeGreaterThan(150);
    expect(v.monsters.filter(s => draw(s, 'none') !== s.r).length).toBe(0);
    const seen = v.monsters.filter(s => s.n > 20);
    for (const [twist, among] of [['ghost', (s: Monster) => !!(s.flags & 0x1000)], ['mirror', () => true], ['frame', (s: Monster) => !!s.frame]] as const) {
      const these = seen.filter(among);
      expect(these.length).toBeGreaterThan(20);
      expect(these.filter(s => draw(s, twist) === s.r).length).toBeLessThan(these.length / 4);
    }
  });
  it('tile blitter', () => {
    expect(v.tiles.map(t => tiles(t, t.words))).toEqual(v.tiles.map(t => t.r));
    expect(v.tiles.filter(t => tiles(t, t.words.map(w => w & 0x7fff)) === t.r).length).toBe(0);
  });
  it('shade tables', () => {
    for (const f of v.fade) expect(Array.from(fadeTable(hex(f.pal), f.colour, f.ratio).subarray(0, 255))).toEqual(Array.from(hex(f.table)));
  });
});
