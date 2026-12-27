/** The window printer against the program's, on made-up text and widths (rules_oracle/rules26.py). */
import { describe, expect, it } from 'vitest';
import { printWindow, type PrintFont } from '../printer';
import { load } from './vectors';

interface V { text: string; win: [number, number, number, number, number]; widths: number[]; fonts: [number, number][]; start: 1 | 2; tight: boolean; runs: unknown[] }

describe('mm3 window printer', () => {
  const vectors = load('printer') as V[];
  const run = (v: V, o: { space?: number; wider?: number; tight?: boolean } = {}) => {
    const font = (i: number): PrintFont => ({ height: v.fonts[i]![0], baseline: v.fonts[i]![1], width: s => [...s].reduce((t, c) => t + (c === ' ' && o.space !== undefined ? o.space : v.widths[c.charCodeAt(0) - 32]!), 0) });
    const [x, y, w, h, pen] = v.win;
    return printWindow(v.text, { x, y, w: w + (o.wider ?? 0), h, pen }, { 1: font(0), 2: font(1) }, v.start, o.tight ?? v.tight);
  };
  const differing = (o?: Parameters<typeof run>[1], rows = vectors) => rows.filter(v => JSON.stringify(run(v, o)) !== JSON.stringify(v.runs)).length;

  it('breaks and places the lines where the program does', () => {
    expect(vectors.length).toBeGreaterThan(400);
    expect(differing()).toBe(0);
  });
  it('can fail', () => {
    expect(differing({ wider: 6 })).toBeGreaterThan(vectors.length / 3);
    expect(differing({ tight: false }, vectors.filter(v => v.tight))).toBeGreaterThan(50);
  });
});
