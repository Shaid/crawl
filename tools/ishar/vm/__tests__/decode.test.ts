/** The static walk on a made-up script, and over the user's Ishar scripts when they are there. */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { walk } from '../decode.ts';
import { census } from '../census.ts';
import { Vm } from '../index.ts';

describe('script walk', () => {
  // header (unused here), then: 0x1f with a byte operand; a branch over one byte; the byte; return
  const made = Uint8Array.from([0x1f, 0x00, 0x07, 0x12, 0x01, 0xff, 0x11]);

  it('follows both sides of a branch and reports what it cannot read', () => {
    const w = walk(made, [0]);
    expect([...w.used.keys()].sort()).toEqual([0x11, 0x12, 0x1f]);
    expect([...w.failures.keys()]).toEqual(['opcode ff']);
    expect(walk(made, [1]).used.has(0x1f)).toBe(false);
  });

  const dir = resolve('data/ishar/amigaaga');
  it.skipIf(!existsSync(dir))('walks every Ishar script and finds only implemented opcodes', () => {
    const c = census(dir);
    expect(c.scripts).toBeGreaterThan(90);
    expect(c.failures.size).toBe(0);
    expect([...c.used.keys()].filter(o => !Vm.ops[o])).toEqual([]);
    // null control: started one byte late the walk gives up many paths
    expect([...c.shifted.values()].reduce((a, b) => a + b, 0)).toBeGreaterThan(50);
  }, 60_000);
});
