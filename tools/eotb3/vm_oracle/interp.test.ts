/**
 * tools/aesop/vm.ts against the shipped interpreter core (INTERP.EXE): made-up programs, recorded by gen_vectors.py.
 * No data files are needed.
 */
import { describe, expect, it } from 'vitest';
import { OPS, disassemble } from '../remake/disasm.ts';
import { loadVectors, replay, same, type Case } from './replay.ts';

const { opcodes, cases } = loadVectors();

/** replace one opcode by another of the same operand shape, at real instruction positions only */
const swap = (from: string, to: string, c: Case) => (code: Uint8Array): void => {
  const owner = c.classes.find(k => Buffer.from(k.code, 'base64').equals(code));
  if (!owner) return;
  for (const i of disassemble(code, Object.values(owner.handlers)).insns.values()) if (OPS[i.op] === from) code[i.at] = OPS.indexOf(to);
};

describe('AESOP/16 interpreter', () => {
  it('reaches every opcode but the debugger trap on the shipped core', () => {
    expect(opcodes.length).toBe(87);
    expect(OPS.filter(o => !opcodes.includes(o))).toEqual(['BRK']);
  });

  it('matches the shipped core on every case', () => {
    const differ = cases.filter(c => !same(c.expect, replay(c))).map(c => c.seed);
    expect(differ).toEqual([]);
    expect(cases.length).toBeGreaterThan(700);
    expect(cases.filter(c => c.expect.fault).length).toBeGreaterThan(0);
  });

  it('gives the same results when stopped, saved and resumed every few instructions', () => {
    expect(cases.filter(c => !same(c.expect, replay(c, undefined, 7))).map(c => c.seed)).toEqual([]);
  }, 120_000);

  it.each([['SUB', 'ADD'], ['LT', 'LE'], ['LSB', 'LSW'], ['AIS', 'CALL'], ['SHR', 'SHL'], ['LXBA', 'LXWA']])(
    'null control: %s run as %s is noticed', (from, to) => {
      const differ = cases.filter(c => !same(c.expect, replay(c, swap(from, to, c)))).length;
      expect(differ).toBeGreaterThan(0);
    });

  it('null control: results paired with the wrong case do not match', () => {
    const agree = cases.filter((c, i) => same(cases[(i + 1) % cases.length]!.expect, replay(c))).length;
    expect(agree).toBeLessThan(cases.length / 10);
  });
});
