/**
 * The first-person view against the retail `scan_view`, `blit_view` and bob-draw routines, over
 * the 41 real maps. Planted: the map file, its Style bank and Misc.gfx, the party cell and facing,
 * the draw window and screen. Stubbed: nothing. For the draw-list check the bob draw is replaced
 * by a recorder; for the pixel check the game's own draw routine runs and its blitter registers
 * are replayed by `blitter.ts`.
 */
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { readExeTables } from '../amiga/export-walker.ts';
import { parseGfxBank } from '../amiga/gfxbank.ts';
import { PLANE1_OFFSET, WATER_HERE, parseMap } from '../amiga/map.ts';
import { CHIP_OFFSET, DATA_DIR, PIXELS, hgAvailable, runPixels, runViews, unpacked } from '../amiga/oracle.ts';
import { renderView, type HgViewInputs, type HgViewTables } from '../amiga/view.ts';
import { replayBlits } from './blitter.ts';
import { compare, posesFor } from './view-helpers.ts';

/** The oracle runs synchronously; give the test runner a turn between maps. */
const breathe = () => new Promise((r) => setImmediate(r));

describe.skipIf(!hgAvailable())('Hired Guns first-person view vs the game', () => {
  let tables: HgViewTables;
  let misc: Uint8Array;
  let files: string[];
  beforeAll(() => {
    tables = readExeTables(unpacked('Hired Guns'));
    misc = unpacked('Game/Misc.gfx');
    files = readdirSync(resolve(DATA_DIR, 'Maps')).filter((f) => /^\d\d\.map$/.test(f)).sort();
  });

  const load = (f: string) => {
    const buf = unpacked(`Maps/${f}`);
    const map = parseMap(buf);
    const styleRel = `Styles/Style0${map.style}.gfx`;
    const style = unpacked(styleRel);
    const inp: HgViewInputs = { cells: map.cells, sky4: new Uint8Array(map.sky4.length), style: parseGfxBank(style), misc: parseGfxBank(misc), tables };
    return { map, style, inp, rel: { map: `Maps/${f}`, style: styleRel, misc: 'Game/Misc.gfx' } };
  };

  it('scan_view and every blit_view draw agree on 41 maps', async () => {
    expect(files.length).toBe(41);
    let poses = 0, draws = 0, wet = 0;
    for (const f of files) {
      await breathe();
      const { map, inp, rel } = load(f);
      const at = posesFor(map, 100, Number(f.slice(0, 2)));
      runViews(rel.map, PLANE1_OFFSET, rel.style, rel.misc, at).forEach((game, k) => {
        expect(game.stubs).toBe(0);
        expect(compare(inp, game, at[k]!), `${f} cell ${at[k]!.cell} facing ${at[k]!.facing}`).toEqual({ view: 0 });
        poses++; draws += game.draws.length;
        if (map.cells[at[k]!.cell]! & WATER_HERE) wet++;
      });
    }
    expect(poses).toBe(4100);
    expect(draws).toBeGreaterThan(90_000);
    expect(wet).toBeGreaterThan(40);
  }, 180_000);

  it('null control: another facing, or one shifted view_offsets entry, fails the comparison', () => {
    const { map, inp, rel } = load('01.map');
    const at = posesFor(map, 20, 1);
    const games = runViews(rel.map, PLANE1_OFFSET, rel.style, rel.misc, at);
    const turned = games.filter((g, k) => {
      const d = compare(inp, g, { cell: at[k]!.cell, facing: (at[k]!.facing + 1) % 4 });
      return d.view > 0 || d.first;
    });
    expect(turned.length).toBeGreaterThan(15);
    const viewBob = tables.viewBob.slice();
    viewBob[65] = viewBob[64]!;
    const bent = games.filter((g, k) => compare({ ...inp, tables: { ...tables, viewBob } }, g, at[k]!).first);
    expect(bent.length).toBeGreaterThan(0);
  });

  const pixels = (f: string, n: number, seed: number, wrong = false) => {
    const { map, style, inp, rel } = load(f);
    const at = posesFor(map, n, seed);
    const mem = new Uint8Array(0x200000);
    mem.set(misc, PIXELS.chip + CHIP_OFFSET.misc);
    mem.set(style, PIXELS.chip + CHIP_OFFSET.style);
    let differing = 0;
    runPixels(rel.map, PLANE1_OFFSET, rel.style, rel.misc, at).forEach((game, k) => {
      expect(game.stubs).toBe(0);
      mem.fill(0, PIXELS.screen, PIXELS.screen + 6 * PIXELS.plane);
      replayBlits(mem, game.writes);
      const port = renderView(inp, at[k]!.cell, (at[k]!.facing + (wrong ? 1 : 0)) % 4).index;
      for (let y = 0; y < 84; y++) for (let x = 0; x < 142; x++) {
        const sx = x + PIXELS.x;
        const o = PIXELS.screen + PIXELS.margin + (y + PIXELS.y) * PIXELS.row + (sx >> 3);
        let v = 0;
        for (let p = 0; p < 5; p++) v |= ((mem[o + p * PIXELS.plane]! >> (7 - (sx & 7))) & 1) << p;
        if (v !== port[y * 142 + x]) differing++;
      }
    });
    return differing;
  };

  it('the view is pixel-exact against the game drawing it (all 41 maps)', async () => {
    for (const f of files) {
      await breathe();
      expect(pixels(f, 20, 1000 + Number(f.slice(0, 2))), f).toBe(0);
    }
  }, 180_000);

  it('null control: the pixel comparison fails for the wrong facing', () => {
    expect(pixels('01.map', 4, 1001, true)).toBeGreaterThan(1000);
  });
});
