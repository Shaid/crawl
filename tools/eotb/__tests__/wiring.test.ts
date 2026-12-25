/**
 * The rules the engine once dropped, each in a running game: what a port asks of its host reaches the rule that does it.
 * Every case fails if the engine's branch for that name is taken out.
 */
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeSolver } from '../remake/solver.ts';
import { drink } from '../use.ts';
import { special } from '../monsters.ts';
import { OPCODES } from '../script.ts';
import { A } from '../rules.ts';
import type { EotbState } from '../remake/engine.ts';

const dir = resolve(__dirname, '../../../data/eotb/dosvga');
const chr = (c: number) => A.chars + 0xf3 * c, ITEMS = 0x8dd0, FLYING = 0xdd2c;

describe.skipIf(!existsSync(resolve(dir, 'EOB.EXE')))('EOB1 host wiring', () => {
  const s = makeSolver(dir, 1), start = s.start();
  const fresh = (): EotbState => s.eng.restore(s.world, start);
  const idle = (st: EotbState, n: number) => { for (let i = 0; i < n; i++) s.eng.step(st, []); };
  /** the first thing a member carries, onto the pointer */
  const pickUp = (st: EotbState): number => {
    for (let slot = 0; slot < 27; slot++) if (st.g.u16(chr(0) + 0x77 + 2 * slot)) {
      s.eng.step(st, [{ kind: 'hand', char: 0, slot }]);
      return st.g.u16(0xfbce);
    }
    return 0;
  };
  /** the wall ahead made a switch that steps to its next picture, on a block that flying things work */
  const switchAhead = (st: EotbState) => {
    const g = st.g, ahead = g.step(g.u16(A.party), g.u16(A.dir)), side = g.u16(A.dir) ^ 2;
    const wall = Array.from({ length: 120 }, (_, w) => w).find(w => g.u8(A.wallSpecial + w) === 3 && !(g.u8(A.wallFlags + w) & 3))!;
    g.w8(g.block(ahead) + side, wall);
    g.w8(g.block(ahead) + 4, g.u8(g.block(ahead) + 4) | 0x80);
    g.w16(g.block(ahead) + 7, 0);
    return { wall, now: () => st.g.u8(st.g.block(ahead) + side) };
  };

  it('a thrown thing works a switch (wall.hit)', () => {
    const st = fresh(), sw = switchAhead(st);
    expect(pickUp(st)).toBeGreaterThan(0);
    s.eng.step(st, [{ kind: 'throw', side: 0 }]);
    idle(st, 40);
    expect(sw.now()).toBe(sw.wall + 1);
  });

  it('leaving a level brings things in flight to rest and drops poses (level.leave)', () => {
    const st = fresh(), g = st.g, level = g.u16(A.level), block = g.u16(A.party);
    const item = pickUp(st);
    s.eng.step(st, [{ kind: 'throw', side: 0 }]);
    expect(g.u8(FLYING)).toBe(1);
    g.w8(A.monsters + 0xa, 1);
    /** the script's instruction EC: to that level, square and facing */
    const go = (to: number) => {
      const bytes = [0, to, block & 0xff, block >> 8, 0xff];
      let at = 0;
      const u8 = () => bytes[at++]!;
      OPCODES[0xff - 0xec]!(st.g, { u8, s8: u8, u16: () => u8() | u8() << 8 } as never);
    };
    go(2);
    expect(g.u8(FLYING)).toBe(0);
    go(level);
    expect(g.u8(A.monsters + 0xa)).toBe(0);
    expect(g.u8(ITEMS + 14 * item + 5)).toBeLessThan(4);
  });

  it('a cure strikes out the clock it names (timer.drop)', () => {
    const st = fresh(), g = st.g, c = chr(0);
    const slot = [0, 1].find(h => g.u16(c + 0x77 + 2 * h))!;
    g.w8(ITEMS + 14 * g.u16(c + 0x77 + 2 * slot) + 13, 8);        // the eighth potion
    g.w8(c + 0xd5, -34 & 0xff);
    g.w32(c + 0xad, g.u32(A.clock) + 1000);
    drink(g, 0, slot);
    expect([g.u8(c + 0xd5), g.u32(c + 0xad)]).toEqual([0, 0]);
  });

  it('an attack ends invisibility (char.unhide)', () => {
    const st = fresh(), c = chr(0);
    st.g.w16(c + 0xe3, st.g.u16(c + 0xe3) | 4);
    s.eng.step(st, [{ kind: 'use', char: 0, hand: 0 }]);
    expect(st.g.u16(c + 0xe3) & 4).toBe(0);
  });

  it('a monster that announces its spell is heard (text.show)', () => {
    const st = fresh(), g = st.g, m = A.monsters, type = 0x1a3b + 27 * 17;
    g.w8(m, 17);
    g.w16(m + 2, g.step(g.u16(A.party), g.u16(A.dir)));
    g.w8(m + 5, g.u16(A.dir) ^ 2);
    g.w8(m + 0x18, 0);
    g.w8(m + 0x19, 1);
    g.w8(type + 0xe, g.u8(type + 0xe) | 0x40);
    let said = '';
    for (let i = 0x332f; g.u8(i); i++) said += String.fromCharCode(g.u8(i));
    st.events.length = 0;
    expect(special(g, m)).toBe(1);
    const lines = st.events.flatMap(e => e.type === 'message' ? [e.text] : []);
    expect(lines.some(l => l.length > 10 && said.includes(l))).toBe(true);
  });
});
