/**
 * `mm1-start-nontown` (docs/mm1/TODO.md, remake round 5): where the game puts the party on a screen that is not a town. The game has no start field
 * (data-structure.md "Start positions"); a non-town screen is entered by an edge exit (the other coordinate kept: no single square) or by a special
 * cell's teleport / stairs, whose destination is in the harness event table (`rules_oracle/ovr-events.json.gz`, `ovr_events.py`: every handler of the
 * 54 table overlays run from the game's bytes, the `loadnext` arguments and the square written to DS:0x3C38 / 0x3C39 recorded).
 *
 * A screen's start here is one of those recorded arrivals (harness), chosen by a convention (code): the square reached from the most different
 * source screens, then the lowest row, then the lowest column. Handlers whose destinations are register-computed (more than two destination screens,
 * or a square outside 0..15: the fuzz feeds them any value) are left out; a "keep position" destination (`ENF1` <-> `ENF2`, the `PP*`, `QVL*`,
 * `RWL*`, `UDRAG*` stairs) arrives on the source cell's own square. Screens reached only through edges have no start (the walker keeps its
 * first-open-cell heuristic; the remake starts on the screen's first open square). Facing is not part of a destination (a teleport keeps the facing).
 *
 * `MM1_STARTS` is the table the derivation gives (numbers only), committed so the browser needs no event table; `__tests__/starts.test.ts`
 * re-derives it from the committed event table.
 */

export interface Mm1Start { x: number; y: number; from: string[] }

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness event table is dynamic JSON */
/** the starts from the harness event table (`ovr-events.json.gz`, keyed by overlay name) */
/** `keepWild` (null control): keep the register-computed teleporters (any destination on the grid) */
export function deriveStarts(events: Record<string, any>, keepWild = false): Record<number, Mm1Start> {
  const arr = new Map<number, Map<string, Set<string>>>();
  const add = (screen: number, x: number, y: number, src: string) => {
    if (!arr.has(screen)) arr.set(screen, new Map());
    const m = arr.get(screen)!, k = `${x},${y}`;
    if (!m.has(k)) m.set(k, new Set());
    m.get(k)!.add(src);
  };
  for (const [src, o] of Object.entries(events)) {
    for (const [hn, h] of Object.entries<any>(o.handlers ?? {})) {
      const ds = (h.dests ?? []).filter((d: any) => d.screen !== null && d.screen !== undefined && d.slug);
      const screens = new Set(ds.filter((d: any) => !d.keepPosition).map((d: any) => d.screen));
      const wild = !keepWild && screens.size > 2 || ds.some((d: any) => !d.keepPosition && !(d.x >= 0 && d.x < 16 && d.y >= 0 && d.y < 16));
      if (wild && !keepWild) continue;
      for (const d of ds) {
        if (String(d.slug).toUpperCase() === src) continue;
        if (!d.keepPosition && !(d.x >= 0 && d.x < 16 && d.y >= 0 && d.y < 16)) continue;
        if (!d.keepPosition) { add(d.screen, d.x, d.y, src); continue; }
        // keep position: the square of each source cell whose handler this is (cell = 16 y + x)
        for (const [cell, f] of Object.entries<any>(o.cells ?? {})) if (Object.values(f).some(v => typeof v === 'number' && v.toString(16) === hn)) add(d.screen, Number(cell) & 15, Number(cell) >> 4, src);
      }
    }
  }
  const out: Record<number, Mm1Start> = {};
  for (const [screen, m] of [...arr].sort((a, b) => a[0] - b[0])) {
    const best = [...m].map(([k, s]) => { const [x, y] = k.split(',').map(Number); return { x, y, from: [...s].sort() }; })
      .sort((a, b) => b.from.length - a.from.length || a.y - b.y || a.x - b.x)[0];
    out[screen] = best;
  }
  return out;
}

/** the derivation's result (screen index -> square and the source overlays it is reached from) */
export const MM1_STARTS: Record<number, Mm1Start> = {
  0: { x: 8, y: 5, from: ['AREAB3', 'ASTRAL', 'CAVE7', 'DEMON', 'RWL2'] },
  1: { x: 0, y: 15, from: ['CAVE3'] },
  2: { x: 8, y: 15, from: ['AREAD4'] },
  3: { x: 14, y: 0, from: ['CAVE5'] },
  4: { x: 0, y: 7, from: ['AREAB1'] },
  5: { x: 14, y: 0, from: ['SORPIGAL'] },
  6: { x: 7, y: 0, from: ['AREAC2'] },
  7: { x: 7, y: 0, from: ['CAVE2'] },
  8: { x: 0, y: 7, from: ['ERLIQUIN'] },
  9: { x: 14, y: 0, from: ['DUSK'] },
  10: { x: 15, y: 0, from: ['AREAB3'] },
  11: { x: 7, y: 5, from: ['AREAC4'] },
  12: { x: 8, y: 8, from: ['AREAD3'] },
  13: { x: 8, y: 0, from: ['AREAB2'] },
  14: { x: 7, y: 15, from: ['DOOM'] },
  18: { x: 13, y: 1, from: ['ERLIQUIN'] },
  19: { x: 8, y: 4, from: ['CAVE9'] },
  20: { x: 14, y: 2, from: ['ENF1'] },
  23: { x: 10, y: 10, from: ['SORPIGAL'] },
  25: { x: 7, y: 2, from: ['CAVE7'] },
  28: { x: 7, y: 13, from: ['CAVE8'] },
  29: { x: 7, y: 7, from: ['ALGARY'] },
  30: { x: 9, y: 11, from: ['DUSK'] },
  32: { x: 4, y: 7, from: ['ALAMAR'] },
  33: { x: 10, y: 5, from: ['PP1'] },
  34: { x: 7, y: 0, from: ['AREAA1'] },
  35: { x: 7, y: 15, from: ['AREAB1'] },
  36: { x: 0, y: 7, from: ['AREAB1'] },
  37: { x: 2, y: 2, from: ['AREAB1'] },
  38: { x: 0, y: 6, from: ['QVL1'] },
  39: { x: 7, y: 1, from: ['AREAB2'] },
  40: { x: 8, y: 1, from: ['RWL1'] },
  41: { x: 1, y: 12, from: ['ENF2'] },
  42: { x: 1, y: 12, from: ['ENF1'] },
  43: { x: 15, y: 8, from: ['AREAB3'] },
  44: { x: 4, y: 10, from: ['UDRAG1'] },
  45: { x: 0, y: 0, from: ['CAVE5'] },
  46: { x: 4, y: 14, from: ['UDRAG1'] },
  47: { x: 7, y: 4, from: ['BLACKRS'] },
  48: { x: 6, y: 0, from: ['ALAMAR'] },
  49: { x: 0, y: 7, from: ['AREAE3'] },
  50: { x: 0, y: 0, from: ['AREAE4'] },
  51: { x: 0, y: 3, from: ['PP3'] },
  52: { x: 0, y: 3, from: ['PP2'] },
  53: { x: 12, y: 4, from: ['AREAC4'] },
  54: { x: 7, y: 0, from: ['AREAE3'] },
};
