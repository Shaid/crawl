/**
 * R6-R8 (docs/remake-runtime-interpreter-inventory.md, phase M2): the ports in `lines.ts` against the game's routines on the 68000 interpreter (the oracle,
 * `screenrun.ts` `runPicture`), both replayed over the same synthetic start pages: every cell of both pages equal. States: new games on many screens and squares,
 * with and without the text layer's windows in memory (a command run leaves them). Plus the `gameover` vectors' picture at the key wait (rules20, page 0 hash),
 * and null controls. Needs the user's files; skips without them. No retail text is asserted.
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { runPicture } from './screenrun';
import { GfxPages, type GfxOp } from '../gfx-pages';
import { g as A, StrictMem } from '../rules-mem';
import { restCommand } from '../rules10';
import { charPtr } from '../rules';
import { startPages, unruns } from '../__tests__/picvec';
import { load } from '../__tests__/vectors';
import { hazardLine, blockedLine, searchLine, restLine, gameOverLine, gameOverScreen } from './lines';
import type { FlatMem } from './image';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const exe = () => world().exe!;

const picture = (ops: GfxOp[], seed: number) => { const p = new GfxPages(startPages(seed)); p.replay(ops); return JSON.stringify(p.pages); };
const same = (port: unknown, oracle: GfxOp[], seed: number) => picture(port as GfxOp[], seed) === picture(oracle, seed);
/** as `same` without page 0's party rows 19-22: the rest's own redraw of the party lines (CODE+0x19D3C's callers) is drawn by the views from the engine's state,
 * not from the line (screens.ts takes row 17 only) */
const sameButParty = (port: unknown, oracle: GfxOp[], seed: number) => {
  const cut = (ops: GfxOp[]) => { const p = new GfxPages(startPages(seed)); p.replay(ops); for (let r = 19; r <= 22; r++) p.pages[0][r] = []; return JSON.stringify(p.pages); };
  return cut(port as GfxOp[]) === cut(oracle);
};

/** engine memories: new games warped over screens and squares; every third one after a command run (its windows stay in memory) */
function states(n: number): FlatMem[] {
  const out: FlatMem[] = [];
  for (let i = 0; i < n; i++) {
    const st = Mm2Engine.newGame(world(), 100 + i) as Mm2State;
    Mm2Engine.step(st, [{ kind: 'warp', screen: 1 + (i * 7) % 25, x: (i * 5) % 16, y: (i * 3) % 16 }]);
    if (i % 3 === 2) { Mm2Engine.step(st, [{ kind: 'command', key: 'C' }]); Mm2Engine.step(st, [{ kind: 'cmdKey', key: 0x1b }]); }
    st.mem.w8(A(-31205), i % 2);
    out.push(st.mem.clone());
  }
  return out;
}

describe.skipIf(!have)('message lines and the game-over window: ports = the routines (R6-R8)', () => {
  const S = () => states(24);
  it('hazard CODE+0x54F2 (0x121C), blocked CODE+0x5918(r), search CODE+0x4800, rest CODE+0x19E20: every cell of both pages', () => {
    const M = S(); let withWin = 0, n = 0; const outs = new Set<string>();
    M.forEach((m, i) => {
      if (m.r32(A(-31302))) withWin++;
      expect(same(hazardLine(m, exe()), runPicture(exe(), m.clone(), 0x54f2, [[0x10121c, 4]], []).ops, i), `hazard ${i}`).toBe(true);
      for (const r of [0, 1, 2, 3]) expect(same(blockedLine(m, exe(), r), runPicture(exe(), m.clone(), 0x5918, [r], []).ops, i), `blocked ${i} ${r}`).toBe(true);
      const s = m.clone(); for (const k of [0, 1, 2]) s.w8(A(-16156) + k, 0); s.w32(A(-16144), 0); s.w16(A(-16146), 0);
      expect(same(searchLine(s, exe()), runPicture(exe(), s.clone(), 0x4800, [], [], world().strdat).ops, i), `search ${i}`).toBe(true);
      for (const cell of [0, 8]) {
        const b = m.clone(); b.w8(A(-21974), (b.r8(A(-21974)) & ~8) | cell);
        const out = restCommand(b.clone(), { calls: [], key: () => 0x59 });
        if (out === 'ambush' || out === 'no') continue;
        const o = runPicture(exe(), b.clone(), 0x19e20, [], [0x59], world().strdat);
        expect(o.stop, `rest ${i}`).toBe('done');
        expect(sameButParty(restLine(b, exe(), out), o.ops, i), `rest ${i} ${out}`).toBe(true);
        n++; outs.add(out);
      }
    });
    expect(withWin).toBeGreaterThan(0); expect(withWin).toBeLessThan(M.length); expect(n).toBeGreaterThan(10);
    expect(outs.has('refused') && outs.has('rested')).toBe(true);
    console.log(`lines: ${M.length} states (${withWin} with windows), ${n} rests (${[...outs].join(', ')})`);
  }, 300_000);
  it('rest CODE+0x19E20 with hirelings the party cannot pay (\'unpaid\'): every cell of both pages but the party rows; engine line; null control', () => {
    // two hirelings (roster records 24 and 25, party places 7 and 8) asking more gold than the six characters hold (rules10 payHirelings: +102 of the record)
    const hire = (m: FlatMem, wage: number) => {
      const P = A(-31082); m.w16(P + 12, 24); m.w16(P + 14, 25); m.w16(A(-31066), 8);
      for (const i of [6, 7]) m.w32(charPtr(m, i) + 102, wage);
      m.w8(A(-21974), m.r8(A(-21974)) & ~8);
    };
    let n = 0, nullBroke = 0;
    S().forEach((m0, i) => {
      const b = m0.clone(); hire(b, 0x7fff0000 + i);
      const out = restCommand(b.clone(), { calls: [], key: () => 0x59 });
      expect(out, `rest ${i}`).toBe('unpaid');
      const o = runPicture(exe(), b.clone(), 0x19e20, [], [0x59], world().strdat);
      expect(o.stop, `rest ${i}`).toBe('done');
      expect(sameButParty(restLine(b, exe(), 'unpaid'), o.ops, i), `rest ${i} unpaid`).toBe(true);
      // null control: the rested line is not this picture
      if (!sameButParty(restLine(b, exe(), 'rested'), o.ops, i)) nullBroke++;
      n++;
    });
    expect(n).toBe(24); expect(nullBroke).toBe(24);
    // the engine's R reaches it and draws the same line
    const st = Mm2Engine.newGame(world(), 5) as Mm2State;
    Mm2Engine.step(st, [{ kind: 'warp', screen: 1, x: 8, y: 8 }]);
    hire(st.mem, 0x7fff0000);
    const before = st.mem.clone();
    const ev = Mm2Engine.step(st, [{ kind: 'rest' }]);
    expect((ev as { what: string; data?: { result?: string }; result?: string }[]).some(e => e.what === 'rest' && ((e as { result?: string }).result ?? e.data?.result) === 'unpaid')).toBe(true);
    const o = runPicture(exe(), before, 0x19e20, [], [0x59], world().strdat);
    expect(sameButParty(st.line, o.ops, 0)).toBe(true);
  }, 300_000);
  it('game over CODE+0x14106 up to its key wait: every cell of both pages', () => {
    S().forEach((m, i) => {
      const o = runPicture(exe(), m.clone(), 0x14106, [], [], undefined, 4_000_000);
      expect(o.stop).toBe('key');
      expect(same(gameOverLine(m, exe()), o.ops, i), `over ${i}`).toBe(true);
    });
  }, 300_000);
  it('the gameover vectors (rules20): the port\'s page 0 at the key wait is the recorded picture', () => {
    const V = load('gameover'); let k = 0;
    for (const v of V) {
      const m = new StrictMem(unruns(v.init), unruns(v.wpre));
      const scr = gameOverScreen(m, exe(), startPages(v.seed), true);
      const p = new GfxPages(scr.pages);
      expect(p.digest(0), `vector ${k++}`).toBe(v.pics[0]);
    }
    expect(k).toBeGreaterThan(10);
  });
  it('null controls: another message number, a box without its pen, a hazard string one byte on all disagree', () => {
    const M = states(6); let d = 0;
    M.forEach((m, i) => {
      if (!same(blockedLine(m, exe(), 1), runPicture(exe(), m.clone(), 0x5918, [2], []).ops, i)) d++;
      if (!same(hazardLine(m, exe(), 0x121d), runPicture(exe(), m.clone(), 0x54f2, [[0x10121c, 4]], []).ops, i)) d++;
      const b = m.clone(); b.w8(A(-31308), (b.r8(A(-31308)) + 1) & 0xff);
      if (!same(gameOverLine(b, exe()), runPicture(exe(), m.clone(), 0x14106, [], [], undefined, 4_000_000).ops, i)) d++;
    });
    expect(d).toBeGreaterThanOrEqual(15);
  });
});
