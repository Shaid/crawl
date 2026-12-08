/**
 * Inventory phase M5 at the engine level: the 3D view the engine draws (`viewPicture`, the port `viewdraw.ts` via explore-run `runView`) against the game's
 * own routine CODE+0x53A0 run on the 68000 interpreter (test oracle) over the same memory, after every step of walks on towns, dungeons and the overland, with
 * the light on and off and by day and night: clip blits (handle, clip, x, y), the cell picture of both pages, host calls, every byte of the memory, D0.
 * Null control: the interpreter's run with the direction mask A4-21976 turned differs. Also: the engine imports no interpreter module (guard test).
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, viewPicture, type Mm2World, type Mm2State, type Mm2Cmd } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { runView } from './explore-run';
import { runPicture } from './screenrun';
import { GfxPages, type GfxOp } from '../gfx-pages';
import { g } from '../rules-mem';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]) => Mm2Engine.step(st, c);
const pic = (ops: GfxOp[]) => { const p = new GfxPages(); p.replay(ops); return [p.rows(0), p.rows(1)]; };
function* rnd(seed: number) { let x = seed >>> 0 || 1; for (;;) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; yield x; } }

/** both ways on copies of the engine's memory (the sky handle fixed up as `viewPicture` does) */
function both(st: Mm2State, mask?: boolean) {
  const base = st.mem.clone();
  if (base.r32(g(-31234)) === 0) base.w32(g(-31234), (0x3c0000 + base.r32(g(-30774)) - 0x100000) >>> 0);
  const a = base.clone(), b = base.clone();
  if (mask) { const M = [0x03, 0x0c, 0x30, 0xc0]; b.w8(g(-21976), M[(M.indexOf(b.r8(g(-21976))) + 1) & 3]); }
  const p = runView(world().exe!, a);
  const q = runPicture(world().exe!, b, 0x53a0, [], [], undefined, 2_000_000, { blits: true });
  return { p, q, a, b };
}

describe.skipIf(!have)('M5: the engine\'s view is the game\'s CODE+0x53A0 on every step of a walk', () => {
  it('towns, dungeons, the overland; light on / off; day / night', () => {
    const r = rnd(7);
    let views = 0, dark = 0, night = 0, over = 0, nullBroke = 0;
    for (const screen of [0, 1, 2, 5, 10, 13, 20, 23, 30, 33, 41, 44, 50, 59]) {
      const st = Mm2Engine.newGame(world(), 1, { screen }) as Mm2State;
      run(st, { kind: 'warp', screen });
      for (let k = 0; k < 24; k++) {
        const v = r.next().value! % 6;
        run(st, v < 3 ? { kind: 'move', dir: 'forward' } as Mm2Cmd : { kind: 'turn', by: v === 3 ? -1 : 1 } as Mm2Cmd);
        if (st.mode !== 'explore') { st.mode = 'explore'; st.bk = null; st.prompt = null; st.ev = null; }
        st.mem.w8(g(-31147), k % 3 === 0 ? 0 : 5);
        st.mem.w16(g(-31156), k & 4 ? 0x90 : 0x10);
        const { p, q, a, b } = both(st);
        const tag = `screen ${st.screen} (${st.mem.r8(g(-31217))}, ${st.mem.r8(g(-31216))}) step ${k}`;
        expect(q.stop, tag).toBe('done');
        expect(p.blits, tag).toEqual(q.blits);
        expect(p.calls, tag).toEqual(q.calls);
        expect(pic(p.ops), tag).toEqual(pic(q.ops));
        expect(p.ret & 0xffff, tag).toBe((q.ret ?? 0) & 0xffff);
        expect(Buffer.from(a.win).equals(Buffer.from(b.win)), `${tag}: memory`).toBe(true);
        views++;
        if (a.r8(g(-31201))) dark++;
        if (p.calls.some(c => c[0] === 'pixel')) night++;
        if (a.r8(g(-31202))) over++;
        // null control: the direction mask A4-21976 turned in the interpreter's memory
        const n = both(st, true);
        if (JSON.stringify(n.p.blits) !== JSON.stringify(n.q.blits) || JSON.stringify(n.p.calls) !== JSON.stringify(n.q.calls)) nullBroke++;
        // the engine's own entry point gives the same files
        expect(viewPicture(st)!.blits.length, tag).toBe(p.blits.filter(x => x[0] >= 0x3c0000 && x[0] < 0x400000).length);
      }
    }
    expect(views).toBeGreaterThan(300);
    expect(dark).toBeGreaterThan(5); expect(night).toBeGreaterThan(5); expect(over).toBeGreaterThan(5);
    expect(nullBroke).toBeGreaterThan(views * 0.2);
  }, 300_000);
});
