/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * Pass 6 (`mm1-remake-image-explore`, game-rules section 13): whole runs as the remake now composes the explore commands, recorded under Unicorn with
 * video, the engine's stub set and `loadmaze`'s file layer (units_explore.py `rtexplore`), replayed here strictly through `x86.ts` + the EGA model:
 * the main loop's key wait `wait1` 0x4CD9 (set 6: `wait_` CODE+0x4582 from the image, only `mykbhit` / `mygetch` stubbed, with the poll counts of
 * the script) reading an explore key into `inwait` (steps, refused steps, edge exits through `loadnext` -> `loadmaze` -> `loadtype` -> `resfrinn`, rest with its
 * question, search and the chest, bash, unlock), `draw` on a special cell (a handler's key going on into `inwait`), and the inn exit 0x64A0.
 * Strict as rtbattle.test.ts: DS reads / writes / write set, registers, stop, the call log, ports, `int`s, plane and back-buffer hashes. The bytes the
 * file layer writes (MAZEDATA record, overlay data) are compared as one SHA-1 (the vector holds no retail byte); the code segment follows the loads.
 * Null controls: the key script shifted by one; the poll counts shifted (the RNG reseed); a file layer that loads the maze record one screen off.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { load } from './vectors.ts';
import { replay, checkOne, haveData } from './rt-replay.ts';

vi.setConfig({ testTimeout: 600000 });

const have = haveData && existsSync('tools/mm1/rules_oracle/vectors/rtexplore.json.gz');
const haveName = have && existsSync('tools/mm1/rules_oracle/vectors/rtname.json.gz');

const tick = () => new Promise<void>(r => setImmediate(r));
const CHUNK = 10;

describe.skipIf(!have)('rtexplore: explore commands and screen loads from the image as the engine composes them (pass 6)', () => {
  const V = have ? load('rtexplore') : [];
  const C = Array.from({ length: Math.ceil(V.length / CHUNK) }, (_, i) => V.slice(i * CHUNK, (i + 1) * CHUNK));
  it('the vectors reach what they are for: a screen load, a refused step, the main loop\'s key wait, rest\'s question, the inn exit', () => {
    expect(V.length).toBeGreaterThanOrEqual(20);
    expect(V.some((v: any) => v.args.loads.length > 0 && v.args.kind === 'inwait')).toBe(true);    // an edge step through `loadnext`
    expect(V.some((v: any) => v.args.kind === 'innexit')).toBe(true);
    expect(V.some((v: any) => v.out.stop === 0x4cd9)).toBe(true);
    expect(V.some((v: any) => v.out.stop === 0xf45)).toBe(true);
    expect(V.some((v: any) => v.args.kind === 'inwait' && v.args.k0 === 0x52)).toBe(true);
    expect(V.some((v: any) => v.args.polls.some((p: number) => p > 1) && v.calls.some((c: any) => c[0] === 'mykbhit'))).toBe(true);
  });
  C.forEach((c, i) => it(`rtexplore ${i * CHUNK}..`, async () => { for (const v of c) { checkOne(v, 'rtexplore'); await tick(); } }));
  it('null controls: the key script shifted by one; the poll counts off by 7; the maze record of the next screen', async () => {
    let a = 0, b = 0, c = 0;
    for (const v of V.slice(0, 40)) {
      try { const r = replay(v, { keys: [0x4e, ...v.args.keys] }); if (r.vh !== v.video.vh || r.stop !== v.out.stop || JSON.stringify(r.x.calls) !== JSON.stringify(v.calls)) a++; } catch { a++; }
      try { const r = replay(v, { polls: v.args.polls.map((p: number) => p + 7) }); if (JSON.stringify(r.fin) !== JSON.stringify(v.fin)) c++; } catch { c++; }
      if (v.args.loads.length) { try { const r = replay(v, { mazeShift: 0x200 }); if (r.flh !== v.flh || r.vh !== v.video.vh) b++; } catch { b++; } }
      await tick();
    }
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(0); expect(c).toBeGreaterThan(0);
  });
});

/** the name line of `create` 0x5717 (pass 6, game-rules 13.5): the typed keys as `wait_` hands them over (a..z upper-cased), 0x20..0x7A stored, other
 *  keys ignored, Backspace clears the whole name and asks again, Enter ends a non-empty name, the 15th character ends it; Y commits through `writrost_` */
describe.skipIf(!haveName)('rtname: character creation with a typed name, from the image as the engine runs it (pass 6)', () => {
  const V = haveName ? load('rtname') : [];
  const C = Array.from({ length: Math.ceil(V.length / CHUNK) }, (_, i) => V.slice(i * CHUNK, (i + 1) * CHUNK));
  it('the vectors reach the name line\'s cases: lower case, Backspace, the length limit, a commit', () => {
    expect(V.length).toBeGreaterThanOrEqual(20);
    expect(V.some((v: any) => v.args.keys.includes(0x08))).toBe(true);
    expect(V.some((v: any) => v.args.keys.some((k: number) => k >= 0x61 && k <= 0x7a))).toBe(true);
    expect(V.some((v: any) => v.calls.some((c: any) => c[0] === 'writrost'))).toBe(true);
  });
  C.forEach((c, i) => it(`rtname ${i * CHUNK}..`, async () => { for (const v of c) { checkOne(v, 'rtname'); await tick(); } }));
  it('null control: `wait_` stubbed as in rounds 1-5 (the key handed over as typed, no upper-casing): a typed lower-case letter lands in the name as is', async () => {
    let a = 0, same = 0;
    for (const v of V) {
      if (!v.args.keys.some((k: number) => k >= 0x61 && k <= 0x7a)) continue;
      // the image's `wait_`: the same script with a..z typed in upper case gives the same name bytes; the old stub with lower case does not
      const up = replay(v, { keys: v.args.keys.map((k: number) => (k >= 0x61 && k <= 0x7a ? k - 0x20 : k)) });
      const name = (f: Record<string, number>) => JSON.stringify(Array.from({ length: 15 }, (_, i) => f[String(0x23ad + i)] ?? -1));
      if (name(up.fin) === name(v.fin)) same++;
      try { const r = replay(v, { rawWait: true }); if (name(r.fin) !== name(v.fin)) a++; } catch { a++; }   // a strict-memory stop = the run went elsewhere
      await tick();
    }
    expect(same).toBeGreaterThan(0);
    expect(a).toBeGreaterThan(0);
  });
});
