/** AP1 item places and derived values against the game (vectors: amiga/oracle/records.py). Skips without data. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { clickSlot, derive, readItems, type Globals, type Member } from '../amiga/records.ts';

const MODULE = resolve('build/cache/abandonedplaces/module');
const VECTORS = resolve('tools/abandonedplaces/amiga/vectors/records.json.gz');

describe.skipIf(!existsSync(MODULE) || !existsSync(VECTORS))('AP1 records vs the game', () => {
  const load = () => ({
    module: new Uint8Array(readFileSync(MODULE)),
    cases: JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).cases as Record<string, any>[],
  });
  const run = (module: Uint8Array): number => {
    let bad = 0;
    // item codes of the game's lists are written as places in this pool (>= 0), others as -1 - code
    const pool = [...new Set([0x10d52, 0x10d59, 0x10d60, 0x10d68].flatMap((a) => {
      const out: number[] = [];
      for (let at = 0x20 + a; module[at] !== 0xff; at++) out.push(module[at]);
      return out;
    }))].sort((x, y) => x - y);
    const code = (n: number): number => (n >= 0 ? pool[n] : -1 - n);
    for (const raw of load().cases) {
      const v = { ...raw, slots: raw.slots.map((s: number[]) => [code(s[0]), s[1]]), extraA: code(raw.extraA), extraB: code(raw.extraB), held: code(raw.held) } as Record<string, any>;
      const c = { ...v, slots: v.slots.map((s: number[]) => [...s]), hitBonus: 0, defence: 0, damageBonus: 0, s5ae: 0, carried: 0, overloaded: 0, recovery: 0 } as unknown as Member;
      const g = { ...v } as unknown as Globals;
      if (v.op < 0) derive(module, c, g);
      else clickSlot(module, c, g, v.op);
      const out = [...c.slots.flat(), g.held, g.heldExtra, c.hitBonus, c.defence, c.damageBonus, c.s5ae, c.carried, c.overloaded, c.recovery];
      const b = Buffer.alloc(out.length * 2);
      out.forEach((n, i) => b.writeUInt16BE(n & 0xffff, 2 * i));
      if (createHash('sha1').update(b).digest('hex').slice(0, 12) !== v.hash) bad++;
    }
    return bad;
  };

  it('places, hand and derived values equal the game in every case', () => {
    expect(load().cases.length).toBe(600);
    expect(run(load().module)).toBe(0);
  });
  it('null control: with the weight table shifted by one word the values differ', () => {
    const { module } = load();
    module.copyWithin(0x20 + 0x15f0a, 0x20 + 0x15f0c, 0x20 + 0x16024);
    expect(run(module)).toBeGreaterThan(100);
  });
  it('140 items, every name ends within its 30-byte buffer', () => {
    const items = readItems(load().module);
    expect(items.length).toBe(140);
    for (const i of items) expect(i.name.length).toBeLessThan(30);
  });
});
