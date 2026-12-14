/**
 * The NPC module's script processor LAB_1848 and event triggers LAB_18A5 (game-rules section 23, pass 18): tools/wizardry6/npc-script.ts
 * against the game under Unicorn (oracle/npc.py script -> npc-script-vectors.json). Synthetic section-6 scripts and section-1 items made as
 * the run asked for them, a synthetic party, NPC record, level blocks and stackable-kind table; the talk unit's reply and LAB_1835's key
 * polls scripted. Compared: every byte written, the logged calls in order (section reads, presentation), the generator, the return word.
 * Null controls perturb the port. Full set: W6_NPC_SCRIPT=<file>.
 */
import { describe, expect, it } from 'vitest';
import type { Effect } from '../combat.ts';
import { runScript, eventTrigger, type ScriptIO } from '../npc-script.ts';
import { loadVectors, mismatches } from './vec-util.ts';

const V = loadVectors('W6_NPC_SCRIPT', 'npc-script-vectors.json');
const STACK = -31716;
/** Scripted (combat6.py): one per call, then the last */
const seq = (q: number[]) => { const a = [...q]; return () => (a.length > 1 ? a.shift()! : a[0]!); };

function run(v: any, m: any, rng: any, perturb = 0): { fx: Effect[]; ret: number } {
  const fx: Effect[] = [];
  const talk = seq(v.talk), polls: Record<string, () => number> = Object.fromEntries(Object.entries<number[]>(v.polls).map(([k, q]) => [k, seq(q)]));
  const io: ScriptIO = {
    read: (s, i) => Uint8Array.from(Buffer.from(v.sections[`${s}:${i}`] ?? '', 'hex')),
    talk: () => talk(),
    found: (id) => id < v.msgEnd,
    poll: (n) => polls[n]!(),
  };
  const c = { m, a4: v.a4, random: (n: number) => (perturb === 1 ? rng.random(n === 100 ? 99 : n === 8 ? 7 : n) : rng.random(n)) };
  if (perturb === 2) m.w16(v.a4 - 15306, Math.max(1, m.u16(v.a4 - 15306) - 1));
  const [who, a, ...rest] = v.args as number[];
  const ret = v.entry === 'script' ? runScript(c, io, fx, perturb === 3 ? (who + 1) % 6 : who!, a!)
    : eventTrigger(c, io, fx, perturb === 3 ? (who + 1) % 6 : who!, a!, rest[0]!, rest[1]!, rest[2]!);
  return { fx, ret };
}
const same = (v: any, r: any) => JSON.stringify(r.fx.fx) === JSON.stringify(v.effects) && (r.fx.ret & 0xffff) === v.ret;
const caseSet = (v: any) => {
  const out = new Set<number>();
  for (const [k, hx] of Object.entries<string>(v.sections)) if (k.startsWith('6:')) for (let e = 0; e < 8; e++) out.add(parseInt(hx.slice(8 * e + 6, 8 * e + 8), 16));
  return out;
};

describe.skipIf(V.length === 0)('NPC script processor LAB_1848 and event triggers LAB_18A5', () => {
  it('matches the game: writes, calls in order, generator, return word', () => {
    const bad: number[] = [];
    V.forEach((v, i) => { if (mismatches([v], (vv, m, r) => run(vv, m, r), undefined, same)) bad.push(i); });
    expect(bad).toEqual([]);
  }, 240_000);
  it('null controls: the generator, the party size, the member', () => {
    expect(mismatches(V, (v, m, r) => run(v, m, r, 1), undefined, same)).toBeGreaterThan(0);
    expect(mismatches(V, (v, m, r) => run(v, m, r, 2), undefined, same)).toBeGreaterThan(0);
    expect(mismatches(V, (v, m, r) => run(v, m, r, 3), undefined, same)).toBeGreaterThan(0);
  }, 240_000);
  it('covers every case 0..44 and one past the table, both entries, a meeting end, a fall-through return of 1', () => {
    const all = new Set<number>();
    for (const v of V) for (const k of caseSet(v)) all.add(k);
    for (let k = 0; k <= 44; k++) expect(all.has(k), `case ${k}`).toBe(true);
    expect([...all].some((k) => k >= 45)).toBe(true);
    expect(V.some((v) => v.entry === 'event') && V.some((v) => v.entry === 'script')).toBe(true);
    expect(V.some((v) => v.ret === 1)).toBe(true);
    const names = new Set(V.flatMap((v) => v.effects.map((e: any) => e[0])));
    for (const n of ['jt-32172', 'LAB_17B4', 'LAB_17B9', 'LAB_1764', 'LAB_1796', 'LAB_179C', 'LAB_17B7', 'LAB_1749', 'jt-32748', 'jt-32604', 'LAB_1831']) expect(names.has(n), n).toBe(true);
  });
  it('vectors hold no byte of the initialised DATA hunk (bar the synthetic table)', () => {
    for (const v of V) for (const [a, b] of Object.entries<number>(v.foot)) {
      const d = Number(a) - v.a4;
      if (d >= STACK && d < STACK + 256) expect(b).toBe(parseInt(v.stackTable.slice(2 * (d - STACK), 2 * (d - STACK) + 2), 16));
      else expect(d >= -32766 && d < -30374, `retail byte at A4${d}`).toBe(false);
    }
  });
});

// ---- census of the user's section-6 records (counts only; skipped without data/) ------------------------------------------------------------
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { SEC6 } from '../remake/image.ts';

const scen = resolve(RETAIL_DIR, 'scenario.dbs');
describe.skipIf(!existsSync(scen))('NPC scripts in the user\'s scenario.dbs (section 6 census)', () => {
  it('400 records; the live entries use 39 of the 45 cases, none past the table; 7, 13, 14, 26 and 28 are unused', () => {
    const f = new Uint8Array(readFileSync(scen));
    const used = new Map<number, number>();
    let full = 0;
    for (let r = 0; r < 400; r++) {
      let k = 0;
      for (; k < 8; k++) {
        const cs = f[SEC6.off + 32 * r + 4 * k + 3]!;
        if (cs === 0) break;
        used.set(cs, (used.get(cs) ?? 0) + 1);
      }
      if (k === 8) full++;
    }
    expect(used.size).toBe(39);
    expect(Math.max(...used.keys())).toBeLessThan(45);
    for (const k of [7, 13, 14, 26, 28]) expect(used.has(k)).toBe(false);
    expect(full).toBe(7);
    expect(SEC6.off + 400 * SEC6.size).toBe(0x27174);   // section 7 follows
  });
});
