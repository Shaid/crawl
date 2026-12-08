/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * `mm1-vector-word-byte` (game-rules 15.5): the committed vector files carry no byte of the user's files, and in particular no byte of a typed word,
 * the two-letter pair or the combination an overlay compares typed input with (nor DEMON's word).
 *
 * - Guard (no data needed): every committed vector file is scanned for a stored value (init, wpre, fin, a `code` snippet) at an address of the word
 *   data below. The addresses are constants read off the gate handlers' compare loops (game-rules table 15.1); the words themselves are never read here.
 *   A vector is checked against the ranges of the overlays it has in memory (`args.ov`, `args.loads`, `rs`), a vector without an overlay against all.
 * - With data: every scrubbed vector (init bytes `ri`, executed code `rc`) refills from the user's files with its hash; null controls: one flipped refill byte fails the hash, and refilled
 *   bytes all flipped make the overlay port disagree with the recorded runs.
 */
import { describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { loadCommitted } from './vectors.ts';
import { haveData, refill, refillSource, expand, ovr, RefillMismatch } from './retail.ts';
import { StrictMem } from '../rules-mem.ts';
import { DISPATCH } from '../ovr.ts';
import { runOverlay } from '../ovr-run.ts';

vi.setConfig({ testTimeout: 600000 });

/** stored word data of the typed-word / letter / combination gates: [overlay, DS start, length, CS offset of the 16-bit displacement (in the handler's
 *  compare or load instruction) that addresses it]. Lengths are the most the loop reads (typed-buffer bound + terminator). */
export const WORD_DATA: [string, number, number, number][] = [
  ['RWL1', 0xcb1d, 10, 0xf551],      // handler f4ed: f54f cmp al,[bx+disp], 9 compares + terminator
  ['AREAB2', 0xc9e7, 4, 0xf546],     // f4e0: f544 cmp al,[bx+disp], 4 compares
  ['AREAD4', 0xc983, 22, 0xf721],    // f698: f71f cmp al,[bx+disp], 22 compares
  ['CAVE7', 0xcbbc, 9, 0xf5b6],      // f4dd: f5b4 mov al,[bx+disp] to a terminator, 8 typed
  ['CAVE7', 0xcbc2, 2, 0xf709],      // f6f4: f708 mov al,[disp] (the two letters typed at other squares are stored here)
  ['CAVE8', 0xcb10, 9, 0xf523],      // f4e3: f521 cmp al,[bx+disp], 9 digits
  ['DEMON', 0xca52, 16, 0xf4ff],     // table-less f4a1: f4fd mov al,[bx+disp] to a terminator, 15 typed
  ['AREAE3', 0xca7d, 0x31, 0xf5bb],  // f56f: 7 words through the pointer table addressed at f5b9 (mov ax,[bx+disp])
  ['AREAB4', 0xc993, 0x26, 0xf71d],  // f6a3: 5 words through the pointer table addressed at f71b (mov ax,[bx+disp])
];
/** pointer tables of AREAE3 / AREAB4 (DS start, entries): every entry points into the word range above */
const WORD_TABLES: [string, number, number][] = [['AREAE3', 0xcaae, 7], ['AREAB4', 0xcabd, 5]];
/** the pair CAVE7 f6f4 compares the two stored letters with: `cmp al, imm8` (opcode 0x3C) at f70b / f712, immediate bytes at CS f70c / f713 */
export const WORD_CODE: [string, number, number][] = [['CAVE7', 0xf70c, 1], ['CAVE7', 0xf713, 1]];

const DIR = resolve('tools/mm1/rules_oracle/vectors');
const FILES = readdirSync(DIR).filter(f => f.endsWith('.json.gz')).map(f => f.replace(/\.json\.gz$/, '')).sort();
const read = (n: string) => JSON.parse(gunzipSync(readFileSync(resolve(DIR, `${n}.json.gz`))).toString('utf8'));
const keysOf = (x: any): number[] => {
  if (!x) return [];
  if (Array.isArray(x)) return x.flatMap(([a, h]: [number, string]) => Array.from({ length: h.length / 2 }, (_, i) => a + i));
  return Object.keys(x).map(Number);
};
const overlaysOf = (v: any): string[] => {
  const a = v.args && !Array.isArray(v.args) && typeof v.args === 'object' ? v.args : {};
  return [a.ov, ...(a.loads ?? []), v.rs?.[0]].filter(Boolean);
};

/** stored values of `v` at word-data addresses: [field, address] */
export function wordBytesIn(v: any): [string, number][] {
  const ovs = new Set(overlaysOf(v)), all = ovs.size === 0;
  const ds = new Set<number>(), cs = new Set<number>();
  for (const [o, s, n] of WORD_DATA) if (all || ovs.has(o)) for (let i = 0; i < n; i++) ds.add(s + i);
  for (const [o, s, n] of WORD_CODE) if (all || ovs.has(o)) for (let i = 0; i < n; i++) cs.add(s + i);
  const hits: [string, number][] = [];
  for (const f of ['init', 'wpre', 'fin']) for (const a of keysOf(v[f])) {
    if (ds.has(a)) hits.push([f, a]);
    if (a >= 0x10000 && cs.has(a - 0x10000)) hits.push([f, a]);
  }
  for (const [s, h] of Object.entries((v.code ?? {}) as Record<string, string>)) for (let i = 0; i < h.length / 2; i++) if (cs.has(Number(s) + i)) hits.push(['code', Number(s) + i]);
  return hits;
}

describe('mm1-vector-word-byte guard: no committed vector stores a byte of an overlay\'s typed-word / letter / combination data', () => {
  it('every committed MM1 vector file, every vector', () => {
    let n = 0;
    const bad: string[] = [];
    for (const f of FILES) for (const [i, v] of read(f).entries()) {
      if (!v || typeof v !== 'object' || !('init' in v)) continue;
      n++;
      for (const [fld, a] of wordBytesIn(v)) bad.push(`${f}[${i}] ${fld} ${a.toString(16)}`);
    }
    expect(n).toBeGreaterThan(5000);
    expect(bad).toEqual([]);
  });
  it('null control: a stored byte placed at a word address (packed or dict, init / wpre / code) is caught', () => {
    expect(wordBytesIn({ args: { ov: 'RWL1' }, init: { [String(0xcb1d + 3)]: 1 }, wpre: {}, fin: {} })).toHaveLength(1);
    expect(wordBytesIn({ args: [1], init: [[0xca50, '0102030405']], wpre: [], fin: [] })).toHaveLength(3);
    expect(wordBytesIn({ args: { ov: 'CAVE8' }, init: {}, wpre: { [String(0xcb18)]: 0 }, fin: {} })).toHaveLength(1);
    expect(wordBytesIn({ args: { ov: 'CAVE7' }, init: {}, wpre: {}, fin: {}, code: { [String(0xf70a)]: '000000' } })).toHaveLength(1);
    expect(wordBytesIn({ args: { ov: 'SORPIGAL' }, init: { [String(0xcb1d)]: 1 }, wpre: {}, fin: {} })).toHaveLength(0);
  });
  it.skipIf(!haveData)('the range constants are what the handlers address (displacements and table entries read from the user\'s overlays)', () => {
    const OVR_CODE = 0xf48f, w16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
    for (const [o, s, , ref] of WORD_DATA) {
      const disp = w16(ovr(o).code, ref - OVR_CODE);
      const tab = WORD_TABLES.find(t => t[0] === o);
      expect(disp, `${o} ${s.toString(16)}`).toBe(tab ? tab[1] : s);
    }
    for (const [o, t, n] of WORD_TABLES) {
      const [, s, len] = WORD_DATA.find(w => w[0] === o)!;
      for (let i = 0; i < n; i++) { const p = w16(ovr(o).data, t - 0xc940 + 2 * i); expect(p >= s && p < s + len, `${o} entry ${i}`).toBe(true); }
    }
    for (const [o, s] of WORD_CODE) expect(ovr(o).code[s - 1 - OVR_CODE], `${o} cmp al, imm8 at ${(s - 1).toString(16)}`).toBe(0x3c);
  });
});

describe.skipIf(!haveData)('scrubbed vectors refill from the user\'s files (retail.ts refill)', () => {
  const scrubbed = FILES.filter(f => { const V = read(f); return Array.isArray(V) && V.some((v: any) => v?.ri || v?.rc); });
  it('every scrubbed vector\'s refill bytes hash to its `rih` / `rch`; one flipped refill byte fails', () => {
    expect(scrubbed.length).toBeGreaterThan(60);
    let n = 0;
    for (const f of scrubbed) for (const v of loadCommitted(f)) {
      if (!v.ri && !v.rc) continue;
      n++;
      expect(() => refill(v), f).not.toThrow();
      const src = refillSource(v);
      const at = v.ri ? expand(v.ri)[(expand(v.ri).length / 2) | 0] : 0x10000 + v.rc[(v.rc.length / 2) | 0][0];
      expect(() => refill(v, { src: a => (a === at ? src(a) ^ 1 : src(a)) }), f).toThrow(RefillMismatch);
    }
    expect(n).toBeGreaterThan(4000);
  });
  it('null control: the overlay runs (ovcell) with every refilled byte flipped disagree with the game', () => {
    const run = (v: any) => {
      const m = new StrictMem(v.init, v.wpre);
      const r = runOverlay(m, v.code, DISPATCH, v.args.keys, v.args.kbk);
      return JSON.stringify([r.m.calls, r.stop, m.changes()]) === JSON.stringify([v.calls, v.out.stop, v.fin]);
    };
    let ok = 0, bad = 0;
    for (const v of loadCommitted('ovcell')) {
      if (run(refill(v))) ok++;
      try { const src = refillSource(v); if (!run(refill(v, { src: a => src(a) ^ 0xff, verify: false }))) bad++; } catch { bad++; }
    }
    expect(ok).toBe(loadCommitted('ovcell').length);
    expect(bad).toBeGreaterThan(0);
  });
});
