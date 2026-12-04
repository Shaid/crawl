/**
 * Game-rules 26 (polish round 2026-12-05) in the engine and on the remake's 68000 interpreter: the party line's number (26.1), M (26.2), where an encounter's
 * picture is drawn (26.3) and the screen palette (26.4). The routines run here are the game's own code from the user's executable; the tests skip without it.
 * No retail text is asserted.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Mm2Engine, viewPicture, type Mm2World, type Mm2State, type Mm2Cmd } from './engine';
import { retailFiles, haveRetail, RETAIL_DIR } from './node-files';
import { Machine, RP0, RP1 } from '../cpu';
import { engineInMem, imageOf } from './screenrun';
import { g } from '../rules-mem';
import { decodeImage32 } from '../image32';
import { parseAnm } from '../anm';
import { MONSTER_BOX, monsterBox, Mm2Presenter, loadAssets, type FetchData } from '../../mm-classic/mm2/presenter';

const have = haveRetail() && existsSync(resolve(RETAIL_DIR, 'fonts/mm2/8'));
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]) => Mm2Engine.step(st, c);
const disk = (n: string) => new Uint8Array(readFileSync(resolve(RETAIL_DIR, n)));
const fetchDisk: FetchData = async n => { const p = resolve(RETAIL_DIR, n); return existsSync(p) ? new Uint8Array(readFileSync(p)) : null; };

/** a machine over a copy of the engine's memory, with the picture routines' entries as sentinels and BltBitMap (CODE+0x25728) recorded */
function machine(st: Mm2State, sentinels: number[] = []) {
  const work = st.mem.clone(), hit: number[] = [], bm: number[][] = [], clips: number[][] = [];
  const mc = new Machine(imageOf(st.world.exe!), work, { key: () => { throw new Error('key'); }, calls: [], pages: null, onBlit: (h, c, x, y) => clips.push([h, c, x, y]) }, engineInMem(work));
  for (const s of sentinels) mc.stub(s, () => { hit.push(s); });
  const b = mc.cpu.bus;
  mc.stub(0x25728, (_, sp) => { bm.push(Array.from({ length: 8 }, (__, i) => b.r32(sp + 4 * i))); });
  return { mc, work, hit, bm, clips };
}
const PICTURE_ROUTINES = [0x0316e, 0x03266, 0x23a18, 0x23c8c];

describe.skipIf(!have)('game-rules 26 in the engine and on the interpreter', () => {
  it('26.3: the view redraw CODE+0x53A0 run from an encounter\'s state never reaches the picture routines; its blits are the area\'s .32 clips only', () => {
    let tried = 0;
    for (let seed = 1; seed < 12; seed++) {
      const st = Mm2Engine.newGame(world(), seed, {}) as Mm2State;
      run(st, { kind: 'encounter' });
      if (st.mode !== 'prompt' && st.mode !== 'battle') continue;
      const { mc, work, hit } = machine(st, PICTURE_ROUTINES);
      if (work.r32(g(-31234)) === 0) work.w32(g(-31234), 0x3c0000);   // the start-up's sky handle (any non-zero handle: no load happens here)
      work.w32(g(-1152), RP0); work.w32(g(-1004), RP1); work.w32(g(-1148), RP0);
      mc.call(0x53a0, [], 2_000_000);
      expect(hit).toEqual([]);
      const v = viewPicture(st)!;
      expect(v.blits.length).toBeGreaterThan(0);
      for (const b of v.blits) expect(b.file).toMatch(/\.32$/);
      tried++;
    }
    expect(tried).toBeGreaterThan(2);
    // null control: the animation call CODE+0x3266 itself reaches the driver's command 0x17 handler
    const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State;
    const { mc, hit } = machine(st, [0x23c8c]);
    mc.call(0x3266, [0, 0x40, 0x20], 200_000);
    expect(hit).toEqual([0x23c8c]);
  });

  it('26.3: CODE+0x3266 -> 0x23C8C with a picture loaded: the 96 x 96 box composed at (64, 40), the base frame as clip 1 at (70, 41) (+8 on screen), the box to (x, y + 8)', () => {
    for (const [x, y, battle] of [[0x40, 0x20, false], [0x10, 0x0c, true]] as const) {
      const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State;
      const { mc, work, bm, clips } = machine(st);
      work.w32(g(-1152), RP0); work.w32(g(-1004), RP1); work.w32(g(-1148), RP0);
      // a picture "loaded" in scratch memory: the save block A4-852 (its bitmap pointer first) and the animation A4-31230 (frames base, frame count)
      const b = mc.cpu.bus;
      work.w32(g(-852), 0x600000); b.w32(0x600000, 0x600100);
      work.w32(g(-31230), 0x600200); b.w32(0x600200, 0x600300); b.w16(0x600204, 4);
      mc.call(0x3266, [0, x, y], 2_000_000);
      const last = bm[bm.length - 1];
      // BltBitMap(src, sx, sy, dst, dx, dy, w, h): the work page's (64, 40) box to the display at (x, y + 8)
      expect(last.slice(1, 3)).toEqual([MONSTER_BOX.src.x, MONSTER_BOX.src.y]);
      expect(last.slice(4, 8)).toEqual([monsterBox(battle).x, monsterBox(battle).y, MONSTER_BOX.size, MONSTER_BOX.size]);
      expect(bm[0].slice(4, 8)).toEqual([MONSTER_BOX.src.x, MONSTER_BOX.src.y, MONSTER_BOX.size, MONSTER_BOX.size]);   // the saved view goes back first
      // the composed picture as clip 1 (CODE+0x2367C adds 8 to y): its top-left inside the box
      expect(clips.length).toBe(1);
      expect(clips[0].slice(1)).toEqual([1, MONSTER_BOX.src.x + MONSTER_BOX.inset.x, MONSTER_BOX.src.y + MONSTER_BOX.inset.y - 8]);
    }
    // the key reader's positions (CODE+0x97A6 / 0x97AC, battle mode CODE+0x97BA / 0x97C0): MOVE.W #imm,-29146(A4) / -29144(A4)
    const code = imageOf(world().exe!).code, w16 = (o: number) => (code[o] << 8) | code[o + 1];
    expect([w16(0x97a6 + 2), w16(0x97ac + 2), w16(0x97ba + 2), w16(0x97c0 + 2)]).toEqual([0x40, 0x20, 0x10, 0x0c]);
    // null control: the old centred placement is not the game's
    expect(8 + ((208 - 86) >> 1) + 8).not.toBe(MONSTER_BOX.src.y + MONSTER_BOX.inset.y);
  });

  it('26.4: the screen palette is the map loader\'s last loaded file, with an encounter picture\'s colours 0-17; kept by save / restore', async () => {
    const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State;
    expect(st.scrPal?.file).toMatch(/\.32$/);
    expect(st.scrPal?.anm).toBeNull();
    const a = await loadAssets(fetchDisk), p = new Mm2Presenter(a);
    p.screenWords(st); await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
    const fileWords = decodeImage32(disk(st.scrPal!.file!)).paletteWords;
    expect(p.screenWords(st)).toEqual(fileWords);
    // the area's pictures use colours 0-3 and 18-31 only; the text pens in play are 1, 2, 18, 22
    run(st, { kind: 'encounter' });
    if (st.mode === 'prompt' || st.mode === 'battle') {
      const pic = st.scrPal!.anm!;
      expect(pic).toBeGreaterThan(0);
      p.screenWords(st); for (let i = 0; i < 5 && !p.anm(pic); i++) await new Promise(r => setTimeout(r, 0));
      const anmWords = parseAnm(disk(`${String(pic).padStart(2, '0')}.anm`)).image.paletteWords;
      const w = p.screenWords(st)!;
      expect(w.slice(0, 18)).toEqual(anmWords.slice(0, 18));
      expect(w.slice(18)).toEqual(fileWords.slice(18, 32));
      const st2 = Mm2Engine.restore(world(), Mm2Engine.save(st));
      expect(st2.scrPal).toEqual(st.scrPal);
    }
  });

  it('26.4: a screen change of another area type loads its files and the record follows the last; one of the same type keeps the record (no load)', () => {
    const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State;
    const first = st.scrPal!.file;
    st.scrPal = { file: first, anm: 5 };   // as after an encounter
    let moved = 0;
    for (let s = 0; s < 60 && !moved; s++) {
      const before: Mm2State['scrPal'] = st.scrPal;
      run(st, { kind: 'warp', screen: s });
      if (st.scrPal !== before) { moved++; expect(st.scrPal!.anm).toBeNull(); expect(st.scrPal!.file).not.toBe(first); }
      else expect(st.scrPal).toEqual(before);
    }
    expect(moved).toBe(1);
  });

  it('26.4 null control: at the start square the per-file palettes (the old hyp) give some drawn clip other colours than the screen palette', () => {
    const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State;
    const screen = decodeImage32(disk(st.scrPal!.file!)).paletteWords;
    let differ = 0;
    for (const f of new Set(viewPicture(st)!.blits.map(b => b.file))) {
      const img = decodeImage32(disk(f)), used = new Set<number>();
      for (const fr of img.frames) for (const v of fr.indices) used.add(v);
      expect([...used].every(i => i < 4 || i >= 18)).toBe(true);   // the area pictures keep off colours 4-17 (the monster's)
      if ([...used].some(i => i > 0 && img.paletteWords[i] !== screen[i])) differ++;
    }
    expect(differ).toBeGreaterThan(0);
  });
});
