import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buttonPlaces, drawText, openPrinter, parseFont, printText, unpackString, type Font } from '../text';

const path = join(__dirname, '../rules_oracle/vectors/text.json.gz');
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
type Op = (string | number)[];
interface Vectors {
  unpack: { firsts: string; seconds: string; raw: string; out: string }[];
  draw: { font: string; letter: number; line: number; text: string; colours: string; x: number; y: number; fg: number; bg: number; n: number; r: string }[];
  print: { height: number; maxWidth: number; widths: string; letter: number; line: number; win: number[]; asks: boolean; more: number; col: number; text: string; ops: Op[]; end: number[] }[];
  buttons: { win: number[]; n: number; step: number; y: number; x: number }[];
}

describe.skipIf(!existsSync(path))('Lands of Lore text against the program', () => {
  const v = JSON.parse(gunzipSync(readFileSync(path)).toString()) as Vectors;

  it('unpacking', () => {
    for (const u of v.unpack) expect(Buffer.from(unpackString(hex(u.raw), hex(u.firsts), hex(u.seconds))).toString('hex')).toBe(u.out);
  });

  it('glyphs', () => {
    const run = (d: Vectors['draw'][number], dx: number) => {
      const screen = new Uint8Array(64000);
      drawText(screen, parseFont(hex(d.font)), hex(d.text), d.x + dx, d.y, d.fg, d.bg, { letter: d.letter, line: d.line }, hex(d.colours));
      return createHash('sha1').update(screen).digest('hex');
    };
    expect(v.draw.filter(d => run(d, 0) !== d.r).length).toBe(0);
    const painted = v.draw.filter(d => d.n);
    expect(painted.filter(d => run(d, 1) === d.r).length).toBeLessThan(painted.length / 10);
  });

  const print = (c: Vectors['print'][number], extra = 0) => {
    const widths = hex(c.widths);
    const font = { height: c.height, maxWidth: c.maxWidth, width: (ch: number) => widths[ch] ?? 0 } as Font;
    const [x, y, w, h, fg, bg, curX, curLine] = c.win as [number, number, number, number, number, number, number, number];
    const p = openPrinter({ x, y, w, h, fg, bg, curX: curX + extra, curLine }, font, { letter: c.letter, line: c.line }, c.asks, c.more);
    p.col = c.col;
    const ops = printText(p, hex(c.text)).map(o => o.op === 'print'
      ? ['print', Buffer.from(o.text).toString('hex'), o.x & 0xffff, o.y & 0xffff, o.fg, o.bg] : [o.op]);
    return { ops, end: [p.x & 0xffff, p.line] };
  };
  it('line breaking and scrolling', () => {
    for (const c of v.print) expect(print(c)).toEqual({ ops: c.ops, end: c.end });
    // null control: starting 9 pixels further in breaks the lines elsewhere
    expect(v.print.filter(c => JSON.stringify(print(c, 9).ops) === JSON.stringify(c.ops)).length).toBe(0);
  });

  it('button places', () => {
    for (const b of v.buttons) {
      const [x, y, w, h] = b.win as [number, number, number, number];
      const places = buttonPlaces(b.n, { x, y, w, h });
      expect(places[0]).toEqual({ x: b.x, y: b.y });
      if (b.n > 1) expect(places[1]!.x).toBe((b.x + b.step) & 0xffff);
    }
  });
});
