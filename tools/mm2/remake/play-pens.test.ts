/**
 * Regression (2026-12-08): with the shell's `?front=0` (engine new game without the front end) the pop-up windows of play (C options, E exchange, the sheet,
 * ...) drew a black box and hid the right panel's first letters under it. Cause: the two pen bytes the front end sets when the roster screen hands over a party
 * (OVL+0xF02: A4-31308 fill = 0x16, A4-31312 box / text = 0x12) were left at the DATA hunk's front-end pair (0x0E / 0x08), which are black in the areas'
 * palettes. The no-front-end start now sets the same pair (`front.ts` `playPens`), and a game saved with the old pair is repaired on restore. Retail-gated.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd } from './engine';
import { retailFiles, haveRetail, RETAIL_DIR } from './node-files';
import { g } from '../rules-mem';
import { GfxPages } from '../gfx-pages';
import { decodeImage32 } from '../image32';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]) => Mm2Engine.step(st, c);
const pens = (st: Mm2State) => [st.mem.r8(g(-31308)), st.mem.r8(g(-31312))];
/** the 12-bit palette word of pen `p` in the area picture the map loader loaded last (the screen palette of play, game-rules 26.4) */
function areaPen(st: Mm2State, p: number): number {
  const f = st.scrPal?.file; if (!f) throw new Error('no area picture');
  const nm = readdirSync(RETAIL_DIR).find(n => n.toLowerCase() === f)!;
  return decodeImage32(readFileSync(resolve(RETAIL_DIR, nm))).paletteWords[p];
}
/** the pens of the C pop-up's top-left border cell and an interior cell, from the command's drawing */
function popupCells(st: Mm2State) {
  run(st, { kind: 'command', key: 0x43 });
  expect(st.mode).toBe('command');
  const p = new GfxPages(); p.replay(Mm2Engine.view(st).command!.gfx!);
  const rows = (p as unknown as { pages: { fg: number; bg: number }[][][] }).pages[0];
  return { border: rows[3][9], inside: rows[5][12] };
}

describe.skipIf(!have)('MM2 engine: the pens of play on a start without the front end', () => {
  it('a new game without the front end has the pair the front end leaves (Z on the roster screen)', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
    expect(pens(st)).toEqual([0x16, 0x12]);
    // the same pair through the front end: 'town', the first member of the town, Z
    const f = Mm2Engine.newGame(world(), 3, { front: true }) as Mm2State;
    expect(pens(f)).toEqual([0x0e, 0x08]);   // the DATA hunk's pair while the front end runs (its own palette)
    run(f, { kind: 'menu', item: 'town' });
    const town = f.mem.r8(g(-31218));
    const here = Array.from({ length: 24 }, (_, k) => k).filter(k => (f.mem.r8(g(-10814) + 130 * k + 0x0b) & 0x7f) === town + 1);
    if (here.length) {
      for (const k of [here[0] + 1, 0x5a]) run(f, { kind: 'feKey', key: k });
      expect(f.mode).toBe('explore');
      expect(pens(f)).toEqual([0x16, 0x12]);
    }
  });

  it('the options pop-up draws in pens that are not black in the area palette (null control: the old pair is black there)', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
    const { border, inside } = popupCells(st);
    expect([border.fg, border.bg, inside.bg]).toEqual([0x12, 0x16, 0x16]);
    expect(areaPen(st, 0x12)).not.toBe(0); expect(areaPen(st, 0x16)).not.toBe(0);
    expect(areaPen(st, 0x12)).not.toBe(areaPen(st, 0x16));
    const old = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
    old.mem.w8(g(-31308), 0x0e); old.mem.w8(g(-31312), 0x08);
    const o = popupCells(old);
    expect([o.border.fg, o.inside.bg]).toEqual([0x08, 0x0e]);
    expect([areaPen(old, 0x08), areaPen(old, 0x0e)]).toEqual([0, 0]);
  });

  it('a game saved in play with the old pair is repaired on restore; a front-end save keeps the front end\'s pair', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
    st.mem.w8(g(-31308), 0x0e); st.mem.w8(g(-31312), 0x08);
    run(st, { kind: 'command', key: 0x43 });   // mid-command: the snapshot is repaired too
    st.xc!.snap.w8(g(-31308), 0x0e); st.xc!.snap.w8(g(-31312), 0x08);
    const b = Mm2Engine.restore(world(), Mm2Engine.save(st)) as Mm2State;
    expect(pens(b)).toEqual([0x16, 0x12]);
    expect([b.xc!.snap.r8(g(-31308)), b.xc!.snap.r8(g(-31312))]).toEqual([0x16, 0x12]);
    const f = Mm2Engine.newGame(world(), 3, { front: true }) as Mm2State;
    const fb = Mm2Engine.restore(world(), Mm2Engine.save(f)) as Mm2State;
    expect(pens(fb)).toEqual([0x0e, 0x08]);
  });
});
