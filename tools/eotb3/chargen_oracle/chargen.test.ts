/** remake/chargen.ts against CHGEN.EXE's routines (chargen.py): made-up tables, no game files needed. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { DS, Maker } from '../remake/chargen.ts';

type Pokes = [number, string][];
type Vectors = {
  seg: number;
  roll: { ch: number; pokes: Pokes; writes: Pokes }[];
  gear: { pokes: Pokes; writes: Pokes }[];
  menus: { kind: 'classes' | 'alignments'; arg: number; pokes: Pokes; menu: [number, number] }[];
  bounds: { pokes: Pokes; calls: [number, number, number[], boolean, number][] };
  files: { pokes: Pokes; data: string }[];
};
const v = JSON.parse(gunzipSync(readFileSync(new URL('./vectors/chargen.json.gz', import.meta.url))).toString()) as Vectors;

function maker(pokes: Pokes): Maker {
  const m = new Uint8Array(0x10000);
  for (const [o, h] of pokes) m.set(Buffer.from(h, 'hex'), o);
  return new Maker(m);
}
/** the made-up far tables lie in the data segment itself */
const far = (g: Maker) => (seg: number, off: number): number => { if (seg !== v.seg) throw new Error('a far segment not made up'); return g.u8(off); };
/** every byte the program wrote into a member's record or an item, against ours */
function matches(g: Maker, writes: Pokes): boolean {
  return writes.every(([o, h]) => {
    const want = Buffer.from(h, 'hex');
    return want.every((b, i) => o + i < DS.types || o + i === DS.seed || g.u8(o + i) === b);
  });
}
/** what we changed that the program did not */
function extra(g: Maker, before: Uint8Array, writes: Pokes): number {
  const written = new Set<number>();
  for (const [o, h] of writes) for (let i = 0; i < h.length / 2; i++) written.add(o + i);
  return g.m.reduce((n, b, i) => n + (b !== before[i] && !written.has(i) ? 1 : 0), 0);
}

function rolls(skew = 0): number {
  return v.roll.filter(c => {
    const g = maker(c.pokes), before = g.m.slice();
    if (skew) g.w32(DS.seed, g.u32(DS.seed) + skew);
    g.rollCharacter(c.ch, far(g));
    return !matches(g, c.writes) || extra(g, before, c.writes) > (skew ? 1e9 : 0);
  }).length;
}
function gear(skew = 0): number {
  return v.gear.filter(c => {
    const g = maker(c.pokes), before = g.m.slice();
    if (skew) g.w32(DS.seed, g.u32(DS.seed) + skew);
    g.startingGear(far(g)); g.firstSpells(); g.settle();
    return !matches(g, c.writes) || (!skew && extra(g, before, c.writes) > 0);
  }).length;
}

describe('EOB3 character maker', () => {
  it('rolls a character as the program does', () => { expect(rolls()).toBe(0); });
  it('gives the gear, spells and armour class as the program does', () => { expect(gear()).toBe(0); });
  it('offers the menu lines the program offers', () => {
    const bad = v.menus.filter(c => {
      const g = maker(c.pokes), mask = c.kind === 'classes' ? g.classesFor(c.arg) : g.alignmentsFor(c.arg);
      return mask !== c.menu[1];
    });
    expect(bad.length).toBe(0);
  });
  it('bounds hit points as the editor does', () => {
    const g = maker(v.bounds.pokes);
    expect(v.bounds.calls.filter(([cls, con, levels, most, want]) => g.hitBounds(cls, con, levels, most) !== want).length).toBe(0);
  });
  it('writes the party file\'s bytes', () => {
    expect(v.files.filter(f => Buffer.from(maker(f.pokes).partyFile()).toString('hex') !== f.data).length).toBe(0);
  });
  it('notices other dice (null control)', () => {
    expect(rolls(12345)).toBeGreaterThan(250);
    expect(gear(12345)).toBeGreaterThan(60);
  });
});
