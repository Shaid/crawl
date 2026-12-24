/** Shared by the view oracle test: seeded pose choice and the game-vs-port comparison. */
import type { GameView } from '../amiga/oracle.ts';
import { CELLS, LAYER, MAP_W, OPAQUE, type HgMap } from '../amiga/map.ts';
import { renderView, scanView, type HgDraw, type HgViewInputs } from '../amiga/view.ts';

export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `n` seeded poses on open (not opaque) interior cells; half of them on cells holding something. */
export function posesFor(m: HgMap, n: number, seed: number): Array<{ cell: number; facing: number }> {
  const open: number[] = [], busy: number[] = [];
  for (let i = LAYER; i < CELLS - LAYER; i++) {
    const x = i % MAP_W, y = Math.floor(i / MAP_W) % 23;
    if (x < 1 || y < 1 || x > 21 || y > 21 || m.cells[i]! & OPAQUE) continue;
    open.push(i);
    if (m.cells[i]! & 0x3c) busy.push(i);
  }
  const rnd = mulberry(seed);
  return Array.from({ length: n }, (_, k) => {
    const pool = k % 2 && busy.length ? busy : open;
    return { cell: pool[Math.floor(rnd() * pool.length)]!, facing: Math.floor(rnd() * 4) };
  });
}

export interface ViewDiff {
  /** Differing cells of the 67 after `scan_view`. */
  view: number;
  /** First differing draw, if any. */
  first?: { i: number; kind: string; game: string; port: string };
}

export function compare(inp: HgViewInputs, game: GameView, pose: { cell: number; facing: number }): ViewDiff {
  const port: HgDraw[] = [];
  renderView(inp, pose.cell, pose.facing, (d) => port.push(d));
  let view = 0;
  scanView(inp, pose.cell, pose.facing).forEach((v, i) => { if (v >>> 0 !== game.view[i]) view++; });
  const line = (bank: string, d: Omit<HgDraw, 'bank'>) =>
    `${bank} ${d.data.toString(16)} ${d.w}x${d.h} @${d.x},${d.y} f${+d.flip} p${(d.planes & 31).toString(16)} c${d.clipTop}-${d.clipBottom}`;
  // Empty 956-byte slots (monster figures not loaded) reach the draw routine with a 0 x 0 header.
  const a = game.draws.filter((d) => d.w || d.h).map((d) => line(d.bank, d));
  const b = port.map((d) => line(d.bank === inp.style ? 'style' : 'misc', d));
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    const g = a[i]?.split(' '), p = b[i]?.split(' ');
    const kind = !g || !p ? (g ? 'extra game draw' : 'extra port draw') : g.map((t, k) => (t !== p[k] ? ['bank', 'image', 'size', 'pos', 'flip', 'planes', 'clip'][k] : '')).filter(Boolean).join('+');
    return { view, first: { i, kind, game: a[i] ?? '-', port: b[i] ?? '-' } };
  }
  return { view };
}
