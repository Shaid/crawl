/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * Pass 7 (`mm1-ovr-code`, `mm1-rules-world`, game-rules section 15): the gated overlay handler code and the door traps, recorded whole under Unicorn
 * from the image with synthetic states that open each gate (units_gates.py `rtgate`, `rttrap`), replayed here strictly as the remake runs them: set 6
 * (`rtStubs`: video, `wait_` from the image with the poll counts, the file layer), entered at `draw` on the gated square or at the main loop's key
 * wait with B / U facing a door. Strict as rtexplore.test.ts (DS reads / writes / write set, registers, stop, call log, ports, `int`s, plane and
 * back-buffer hashes, the file layer's hash) plus a checkpoint at every key handed over (plane hash + state-footprint hash) and the hash of the init
 * bytes refilled from the user's files (no retail byte is in a vector).
 * The typed-word / combination gates are recorded on their wrong path only (made-up letters); no vector reaches a match path (checked below by address).
 * Null controls: the key script shifted by one; the refilled retail bytes from another screen's overlay; the poll counts shifted.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { load } from './vectors.ts';
import { replay, checkOne, haveData, retailByte } from './rt-replay.ts';

vi.setConfig({ testTimeout: 600000 });

const haveG = haveData && existsSync('tools/mm1/rules_oracle/vectors/rtgate.json.gz');
const haveT = haveData && existsSync('tools/mm1/rules_oracle/vectors/rttrap.json.gz');
const tick = () => new Promise<void>(r => setImmediate(r));
const CHUNK = 8;

/** the match paths of the typed-word gates and CAVE8's combination (units_gates.py `forbid`): no committed or generated run may reach one */
const FORBID: Record<string, number[]> = {
  'AREAE3:f56f': [0xf5d3, 0xf5d9], 'AREAB4:f6a3': [0xf73b, 0xf747], 'RWL1:f4ed': [0xf555, 0xf582], 'CAVE7:f4dd': [0xf5c8, 0xf5cc],
  'AREAB2:f4e0': [0xf54a, 0xf551], 'AREAD4:f698': [0xf725, 0xf72c], 'CAVE7:f6f4': [0xf716], 'CAVE8:f4e3': [0xf527, 0xf53f],
};

function nulls(V: any[]) {
  let keys = 0, retail = 0, flip = 0, cps = 0, n = 0;
  return (async () => {
    for (const v of V.slice(0, 24)) {
      n++;
      try { const r = replay(v, { keys: [0x4e, ...v.args.keys] }); if (r.vh !== v.video.vh || r.stop !== v.out.stop || JSON.stringify(r.x.calls) !== JSON.stringify(v.calls) || JSON.stringify(r.cp) !== JSON.stringify(v.cp)) keys++; } catch { keys++; }
      const other = v.args.ov === 'SORPIGAL' ? 'PORTSMIT' : 'SORPIGAL';
      try { const r = replay(v, { retail: a => retailByte(other, (v.args.screen + 1) % 55, a) }); if (r.rih !== v.rih) retail++; } catch { retail++; }
      try { const r = replay(v, { retail: a => retailByte(v.args.ov, v.args.screen, a) ^ 1 }); if (r.rih !== v.rih) flip++; } catch { flip++; }
      try { const r = replay(v, { polls: v.args.polls.map((p: number) => p + 7) }); if (JSON.stringify(r.cp) !== JSON.stringify(v.cp) || JSON.stringify(r.fin) !== JSON.stringify(v.fin)) cps++; } catch { cps++; }
      await tick();
    }
    return { keys, retail, flip, cps, n };
  })();
}

describe.skipIf(!haveG)('rtgate: the gated handler code from the image with the gates opened (pass 7)', () => {
  const V = haveG ? load('rtgate') : [];
  const C = Array.from({ length: Math.ceil(V.length / CHUNK) }, (_, i) => V.slice(i * CHUNK, (i + 1) * CHUNK));
  it('every openable gate has a vector reaching its handler\'s unreached code; the word / combination gates only their wrong path', () => {
    const by = new Set(V.map((v: any) => `${v.args.ov}:${v.args.handler.toString(16)}`));
    for (const h of ['AREAE1:f53d', 'AREAE2:f5f4', 'AREAC4:f586', 'AREAE4:f607', 'AREAA2:f660', 'AREAD4:f61c', 'AREAA3:f7a5', 'AREAA4:f627', 'WHITEW:f767',
      'BLACKRN:f710', 'BLACKRS:f718', 'AREAB3:f61f', 'SORPIGAL:f5e1', 'AREAD1:f5a1', 'AREAE1:f7a3', 'AREAD2:f60a', 'CAVE8:f4e3']) expect(by.has(h), h).toBe(true);
    expect(V.some((v: any) => v.args.goals.length > 0)).toBe(true);
    for (const v of V) {
      expect(v.cp.length, 'a checkpoint per key handed over').toBe(v.calls.filter((c: any) => c[0] === 'mygetch').length);
    }
  });
  C.forEach((c, i) => it(`rtgate ${i * CHUNK}..`, async () => { for (const v of c) { checkOne(v, 'rtgate'); await tick(); } }));
  it('no run of a typed-word / combination gate reaches its match path (the right word is never typed)', async () => {
    let n = 0;
    for (const v of V) {
      const f = FORBID[`${v.args.ov}:${v.args.handler.toString(16)}`];
      if (!f) continue;
      n++;
      expect(replay(v, { watch: f }).hits, `${v.args.ov} ${v.args.handler.toString(16)}`).toEqual([]);
      await tick();
    }
    expect(n).toBeGreaterThan(0);
  });
  it('null controls: the key script shifted by one; the retail bytes of another screen; the poll counts shifted (the RNG reseed at each key)', async () => {
    const r = await nulls(V);
    expect(r.keys).toBeGreaterThan(0); expect(r.retail).toBe(r.n); expect(r.flip).toBe(r.n); expect(r.cps).toBeGreaterThan(0);
  });
});

describe.skipIf(!haveT)('rttrap: door traps (bash / unlock -> trap 0x3749 -> trap effect 0x3D65) from the image (pass 7)', () => {
  const V = haveT ? load('rttrap') : [];
  const C = Array.from({ length: Math.ceil(V.length / CHUNK) }, (_, i) => V.slice(i * CHUNK, (i + 1) * CHUNK));
  it('the vectors spring traps from both commands', () => {
    expect(V.length).toBeGreaterThanOrEqual(20);
    for (const k of [0x42, 0x55]) expect(V.some((v: any) => v.args.k0 === k && v.args.sprung), `trap sprung by ${String.fromCharCode(k)}`).toBe(true);
  });
  C.forEach((c, i) => it(`rttrap ${i * CHUNK}..`, async () => { for (const v of c) { checkOne(v, 'rttrap'); await tick(); } }));
  it('null controls: the key script shifted by one; the retail bytes of another screen / flipped', async () => {
    const r = await nulls(V);
    // a door trap reads few screen bytes: another screen's files change the hash only where the run read them; every retail byte flipped always does
    expect(r.keys).toBeGreaterThan(0); expect(r.retail).toBeGreaterThan(0); expect(r.flip).toBe(r.n);
  });
});
