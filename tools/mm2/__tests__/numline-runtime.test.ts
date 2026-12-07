/**
 * The run-time typed-number reader (`numline.ts` `typedRead`, the port; docs/remake-runtime-interpreter-inventory.md R2) against the routine CODE+0x3EE0 on the
 * 68000 interpreter (the oracle) at every key of every `numline` vector: after each prefix of the key script both say the same thing (still waiting with every
 * key taken, or ended with the same keys taken and the same value). Null control: a port that ignores Backspace disagrees somewhere.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { load } from './vectors.ts';
import { have, playPic } from './picvec.ts';
import { typedRead, typedNumber } from '../numline.ts';

const avail = existsSync(resolve('tools/mm2/rules_oracle/generated/numline.json')) || existsSync(resolve('tools/mm2/rules_oracle/vectors/numline.json.gz'));

/** the routine over the first `p` keys: waiting (every key taken) or ended (keys taken, D0) */
function oracle(v: any, p: number): { done: boolean; used: number; value: number } {
  const r = playPic({ ...v, keys: v.keys.slice(0, p) }, 'numline');
  if (r.err && /key script exhausted/.test(String(r.err))) return { done: false, used: p, value: 0 };
  if (r.err) throw r.err;
  return { done: true, used: p - r.left, value: r.ret & 0xffff };
}

describe.skipIf(!have || !avail)('run-time reader = CODE+0x3EE0 at every key (R2)', () => {
  it('every prefix of every numline vector', () => {
    const V = load('numline');
    let n = 0, bad: unknown[] = [];
    for (const v of V) for (let p = 0; p <= v.keys.length; p++) {
      const o = oracle(v, p), t = typedRead(v.arg, v.keys.slice(0, p));
      n++;
      if (o.done !== t.done || o.used !== t.used || (o.done && o.value !== t.value)) bad.push({ keys: v.keys.slice(0, p), arg: v.arg, o, t });
    }
    expect(bad.slice(0, 3)).toEqual([]);
    expect(n).toBeGreaterThan(V.length);
    console.log(`numline runtime: ${V.length} vectors, ${n} prefixes`);
  }, 120_000);
  it('null control: Backspace ignored disagrees with the routine', () => {
    const V = load('numline').filter((v: any) => v.keys.includes(0x08) || v.keys.includes(0xf0));
    const nb = (keys: number[], max: number) => typedNumber(keys.map(k => (k === 8 || k === 0xf0 ? 0x41 : k)), max);
    expect(V.filter((v: any) => { const o = oracle(v, v.keys.length), t = nb(v.keys, v.arg); return t.done !== o.done || t.value !== o.value; }).length).toBeGreaterThan(0);
  });
});
