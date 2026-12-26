/** The colour marks and the three operand-less script commands against the game's code (oracle/text.py). */
import { describe, expect, it } from 'vitest';
import { newVmState } from '../../gatewaytothesavagefrontier/vm.ts';
import { flagsOf, marked, newRunner, penColour, PEN_MARK, pump, type RunnerHost } from '../remake/script.ts';
import vectors from '../vectors/text.json';

const host: RunnerHost = { monsters: { cha: () => undefined, itm: () => undefined, spc: () => undefined }, block: () => undefined, loadMap: () => {}, entered: () => {}, move: () => {}, sync: () => {}, note: () => {} };

describe('script text and waits', () => {
  it('takes a mark where the game does, with its colour', () => {
    for (const m of vectors.marks) {
      // the routine looks at the start of its text only
      const out = marked(m.text.slice(0, 2), 10);
      const took = out.text.length < 1 + Math.min(2, m.text.length);
      expect(took || (m.text.length === 2 && out.text.length === 2)).toBe(!!m.hit);
      if (m.hit) expect([out.pen, penColour(out.pen)]).toEqual([m.stored, m.pen]);
      else expect(out.text.slice(1)).toBe(m.text.slice(0, 2));
    }
  });

  it('shows the marks as colour changes, not as text', () => {
    expect(marked('a%Fb', 10).text).toBe([String.fromCharCode(PEN_MARK + 10), 'a', String.fromCharCode(PEN_MARK + 15), 'b'].join(''));
  });

  it('waits, asks and stops where the game does', () => {
    for (const c of vectors.commands) {
      const r = newRunner(1);
      r.mem.script.set([c.op], 0x100);
      r.vm = newVmState(0x8100);
      r.lines = ['x'];
      const vm = r.vm!;
      pump(r, host);
      if (c.op === 0x1d) expect([r.wait?.kind, vm.pc]).toEqual(['key', c.pc]);
      if (c.op === 0x22) expect([r.wait?.kind, vm.pc]).toEqual(['ask', c.pc]);
      if (c.op === 0x23) expect([r.wait, r.vm, r.lines]).toEqual([null, null, []]);
    }
    // the question ends in a comparison of the answer with Y, the fight in one of its outcome with 0
    const compared = (op: number) => vectors.commands.filter((c) => c.op === op).map((c) => c.calls.find((x) => x[0] === 'compare'));
    expect(compared(0x22)).toEqual([['compare', 0x59, 0x59], ['compare', 0x4e, 0x59]]);
    expect(compared(0x24)).toEqual([['compare', 0, 0], ['compare', 1, 0]]);
    expect(flagsOf(0x4e, 0x59)).toEqual([false, true, true, false, true, false]);
  });
});
