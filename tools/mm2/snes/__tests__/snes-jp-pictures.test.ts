/**
 * MM2 Super Famicom (Japan): the picture codec port against the game's own decoder on the 65816 interpreter, the monster table and the palette rule.
 * Skips without the user's ROM; no retail bytes or text are stored. Made-up streams cover the codec shape without data.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { jpDecodeStream, jpPictureTiles, JP_MTF_TABLE } from '../jpcodec';
import { decodeJpPicture, readJpAsset, readJpMonsters, jpFrameSide, jpSizeClass, jpFramePixels, jpPoseRgba, jpSheetRgba, jpPalette, JP_ASSET_COUNT, type JpPicture } from '../jppictures';
import { decodeTile4 } from '../rom';

const file = resolve('data/mm2/snes-jp/Might and Magic - Book II (Japan).sfc');
const have = existsSync(file);

describe('MM2 JP picture codec (made-up stream, no data)', () => {
  it('a 1x1-tile stream of one colour run paints that colour; a stream cut short throws', () => {
    // MTF table: identity lists (made up). Stream: type 0, 1x1 tiles; colour rank 0 = bits "10"; run 64 = gamma c=6 (111111 0 000000)
    const rom = new Uint8Array(0x3000);
    for (let c = 0; c < 16; c++) for (let k = 0; k < 16; k++) rom[JP_MTF_TABLE + c * 16 + k] = (k + 1) & 15;
    const bits = '11' + '0'.repeat(0) + '1111110' + '000000';   // "1" "1": rank 1 -> colour 2; then run bits
    const bytes: number[] = [0, 1, 1];
    const s = bits.padEnd(Math.ceil(bits.length / 8) * 8, '0');
    for (let i = 0; i < s.length; i += 8) bytes.push(parseInt(s.slice(i, i + 8), 2));
    const stream = new Uint8Array([...bytes]);
    rom.set(stream, 0x100);
    const d = jpDecodeStream(rom, 0x100);
    expect([d.wt, d.ht, d.px.length]).toEqual([1, 1, 64]);
    expect(new Set(d.px)).toEqual(new Set([2]));
    expect(jpPictureTiles(d).length).toBe(32);

    const tail = new Uint8Array(0x3004); tail.set([0, 4, 4, 0xff], 0x3000);   // 4x4 tiles, but the ROM ends after one byte
    expect(() => jpDecodeStream(tail, 0x3000)).toThrow();
  });
});

describe.skipIf(!have)('MM2 JP pictures against the user ROM', () => {
  const rom = have ? new Uint8Array(readFileSync(file)) : new Uint8Array(0);
  const assets = () => Array.from({ length: JP_ASSET_COUNT }, (_, i) => i).filter(i => readJpAsset(rom, i).file >= 0);

  it('the TypeScript codec equals the game\'s decoder (run on the interpreter) byte for byte on every asset', () => {
    const list = assets();
    expect(list.length).toBe(88);
    for (const a of list) {
      const g = decodeJpPicture(rom, a)!, d = jpDecodeStream(rom, readJpAsset(rom, a).file), t = jpPictureTiles(d);
      expect(t.length).toBe(g.tiles.length);
      expect(Buffer.compare(Buffer.from(t), Buffer.from(g.tiles))).toBe(0);
    }
  }, 120_000);

  it('null control: a one-bit change of the stream, or a wrong initial context, no longer equals the game\'s output', () => {
    const a = 12, f = readJpAsset(rom, a).file, g = decodeJpPicture(rom, a)!;
    const flip = new Uint8Array(rom); flip[f + 6] ^= 0x10;
    let differs = false;
    try { differs = Buffer.compare(Buffer.from(jpPictureTiles(jpDecodeStream(flip, f))), Buffer.from(g.tiles)) !== 0; } catch { differs = true; }
    expect(differs).toBe(true);
    const ctx = new Uint8Array(rom); ctx[f] = (ctx[f] + 1) & 15;
    expect(Buffer.compare(Buffer.from(jpPictureTiles(jpDecodeStream(ctx, f))), Buffer.from(g.tiles))).not.toBe(0);
  });

  it('monster table: 138 records, each asset index names a decodable sheet whose size class matches its tile count', () => {
    const ms = readJpMonsters(rom);
    expect(ms.length).toBe(138);
    const seen = new Map<number, JpPicture>();
    for (const m of ms) {
      if (!seen.has(m.asset)) seen.set(m.asset, decodeJpPicture(rom, m.asset)!);
      const p = seen.get(m.asset)!;
      expect(p).not.toBeNull();
      // the game's frame width is 4 << class tiles ($1B:8341); the sheet holds 4 such square frames
      expect(jpFrameSide(p)).toBe(4 << m.sizeClass);
      expect(jpSizeClass(p)).toBe(m.sizeClass);
      expect(p.asset.wt * p.asset.ht).toBe(4 * (4 << m.sizeClass) ** 2);
      const r = jpPoseRgba(p, jpPalette(rom, m.palette), [0, 0, 0]);
      expect(r.w).toBeGreaterThan(0);
      expect(r.w).toBeLessThanOrEqual(8 * jpFrameSide(p));
    }
    expect(seen.size).toBe(76);
    expect(jpSheetRgba(seen.get(ms[0].asset)!, jpPalette(rom, ms[0].palette), [0, 0, 0]).w).toBe(128);
  }, 120_000);

  /** pixel-level continuity across the tile seams inside a frame: the share of seam pixel pairs where lit/clear differ */
  const seamMismatch = (frames: { w: number; px: Uint8Array }[]): number => {
    let bad = 0, n = 0;
    for (const f of frames) {
      for (let y = 0; y < f.w; y++) for (let x = 7; x < f.w - 1; x += 8) { n++; if ((f.px[y * f.w + x] > 0) !== (f.px[y * f.w + x + 1] > 0)) bad++; }
      for (let y = 7; y < f.w - 1; y += 8) for (let x = 0; x < f.w; x++) { n++; if ((f.px[y * f.w + x] > 0) !== (f.px[(y + 1) * f.w + x] > 0)) bad++; }
    }
    return bad / n;
  };

  it('frame layout oracle: sequential row-major square frames have far fewer seam breaks than the 16-wide grid reading, on every monster sheet (null control)', () => {
    const ms = readJpMonsters(rom), done = new Set<number>();
    let seqSum = 0, gridSum = 0, count = 0;
    for (const m of ms) {
      if (done.has(m.asset)) continue;
      done.add(m.asset);
      const p = decodeJpPicture(rom, m.asset)!, side = jpFrameSide(p), f = side * 8, W = p.asset.wt;
      const seq = [0, 1, 2, 3].map(k => jpFramePixels(p, k, side));
      // null control: the same frame size cut from the linear 16-wide tile grid (the superseded reading)
      const grid = [0, 1, 2, 3].map(k => {
        const px = new Uint8Array(f * f), gx = (k % (W / side)) * side, gy = Math.floor(k / (W / side)) * side;
        for (let ty = 0; ty < side; ty++) for (let tx = 0; tx < side; tx++) {
          const t = decodeTile4(p.tiles, ((gy + ty) * W + gx + tx) * 32);
          for (let i = 0; i < 64; i++) px[(ty * 8 + (i >> 3)) * f + tx * 8 + (i & 7)] = t[i];
        }
        return { w: f, px };
      });
      const s = seamMismatch(seq), g = seamMismatch(grid);
      expect(s).toBeLessThan(g);
      seqSum += s; gridSum += g; count++;
    }
    expect(count).toBe(76);
    expect(gridSum / seqSum).toBeGreaterThan(2);
  }, 120_000);
});
